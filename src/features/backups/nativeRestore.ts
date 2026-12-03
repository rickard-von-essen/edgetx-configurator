import { BACKUP_LIMITS } from "./archive";
import type { BackupManifestEntry } from "./archive";
import type { VerifiedBackup } from "./inspection";
import { validateRestorePayload } from "./extraction";
import { portableName } from "./inventory";
import type { RestoreDirectoryHandle, RestoreFileHandle, RestoreWriter } from "../../services/storage/destination";
import { readBlobBytes } from "../../services/storage/snapshot";

export interface RestoreEntryReport {
    readonly path: string;
    readonly kind: "file" | "directory";
    state: "pending" | "touched" | "verified" | "failed";
}

export interface RestoreReport {
    readonly folderName: string;
    readonly parentName: string;
    outcome: "verified" | "cancelled" | "failed";
    folderState: "not-created" | "creation-attempted" | "created";
    readonly entries: RestoreEntryReport[];
    failure?: { readonly stage: string; readonly path: string; readonly message: string };
    abortFailure?: string;
}

export function newRestoreFolderName(): string {
    return `edgetx-offline-${crypto.randomUUID()}`;
}

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function namedError(error: unknown, name: string): boolean {
    return typeof error === "object" && error !== null && "name" in error && error.name === name;
}

export async function restoreNative(
    backup: VerifiedBackup,
    parent: RestoreDirectoryHandle,
    folderName: string,
    options: {
        readonly signal?: AbortSignal;
        readonly onProgress?: (path: string, completed: number, total: number) => void;
    } = {},
): Promise<RestoreReport> {
    const report: RestoreReport = {
        parentName: parent.name,
        folderName,
        outcome: "failed",
        folderState: "not-created",
        entries: [],
    };
    let stage = "preflight";
    let path = "";
    let writer: RestoreWriter | undefined;
    let currentEntry: RestoreEntryReport | undefined;
    const directories = new Map<string, RestoreDirectoryHandle>();
    const files = new Map<string, RestoreFileHandle>();
    const rows = new Map<string, RestoreEntryReport>();
    function check() {
        if (options.signal?.aborted) throw new DOMException("Offline restoration cancelled.", "AbortError");
    }
    async function absent(directory: RestoreDirectoryHandle, name: string) {
        check();
        try {
            await directory.getDirectoryHandle(name);
        } catch (error) {
            // A file at this name produces TypeMismatchError, which is also a conflict.
            if (namedError(error, "NotFoundError")) {
                check();
                return;
            }
            throw error;
        }
        throw new Error(`Destination conflict: "${name}" already exists. Nothing may be reused or overwritten.`);
    }
    async function empty(directory: RestoreDirectoryHandle) {
        for await (const entry of directory.values()) {
            check();
            throw new Error(`New folder is not empty: "${entry.name}". Stop using this destination.`);
        }
        check();
    }
    async function directoryFor(entryPath: string) {
        const parts = entryPath.split("/");
        parts.pop();
        let directory = directories.get("")!;
        let traversed = "";
        for (const part of parts) {
            traversed = traversed ? `${traversed}/${part}` : part;
            const expected = directories.get(traversed);
            const found = await directory.getDirectoryHandle(part);
            check();
            if (!expected || found.name !== part || !(await found.isSameEntry(expected))) {
                throw new Error(`Destination directory changed: "${traversed}".`);
            }
            directory = found;
        }
        return directory;
    }
    async function sameRoot() {
        const root = directories.get("")!;
        const found = await parent.getDirectoryHandle(folderName);
        check();
        if (found.name !== folderName || !(await found.isSameEntry(root))) {
            throw new Error("The new working folder was replaced or renamed.");
        }
    }
    async function readback(handle: RestoreFileHandle, entry: Extract<BackupManifestEntry, { kind: "file" }>) {
        check();
        const blob = await handle.getFile();
        if (blob.size !== entry.size) throw new Error(`Readback size mismatch: "${entry.path}".`);
        const digest = await crypto.subtle.digest("SHA-256", await readBlobBytes(blob, options.signal));
        check();
        const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        if (hash !== entry.sha256) throw new Error(`Readback SHA-256 mismatch: "${entry.path}".`);
    }
    try {
        check();
        validateRestorePayload(backup);
        if (!/^edgetx-offline-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(folderName)) {
            throw new Error("Review a newly generated offline folder name before starting.");
        }
        if (typeof crypto.subtle?.digest !== "function") throw new Error("SHA-256 readback is unavailable.");
        for (const { entry } of backup.entries) {
            const row: RestoreEntryReport = { path: entry.path, kind: entry.kind, state: "pending" };
            rows.set(entry.path, row);
            report.entries.push(row);
        }
        let parentEntries = 0;
        for await (const entry of parent.values()) {
            check();
            if (++parentEntries > BACKUP_LIMITS.maxEntries)
                throw new Error("Parent folder enumeration limit exceeded.");
            if (portableName(entry.name) === portableName(folderName)) {
                throw new Error("The reviewed new folder name already exists, including a case/Unicode alias.");
            }
        }
        await absent(parent, folderName);
        check();
        stage = "create-folder";
        path = folderName;
        report.folderState = "creation-attempted";
        const root = await parent.getDirectoryHandle(folderName, { create: true });
        report.folderState = "created";
        check();
        if (root.name !== folderName || (await root.isSameEntry(parent))) {
            throw new Error("The created folder has an unexpected name or aliases its parent.");
        }
        directories.set("", root);
        await empty(root);
        const ordered = [...backup.entries].sort((a, b) => {
            if (a.entry.kind !== b.entry.kind) return a.entry.kind === "directory" ? -1 : 1;
            return a.entry.path.split("/").length - b.entry.path.split("/").length;
        });
        let completed = 0;
        for (const { entry, data } of ordered) {
            check();
            currentEntry = rows.get(entry.path)!;
            path = entry.path;
            stage = "conflict-check";
            await sameRoot();
            const directory = await directoryFor(entry.path);
            const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
            await absent(directory, name);
            check();
            currentEntry.state = "touched";
            if (entry.kind === "directory") {
                stage = "create-directory";
                const child = await directory.getDirectoryHandle(name, { create: true });
                check();
                if (child.name !== name || (await child.isSameEntry(directory))) {
                    throw new Error("A new directory has an unexpected name or aliases its parent.");
                }
                directories.set(entry.path, child);
                await empty(child);
            } else {
                stage = "create-file";
                const file = await directory.getFileHandle(name, { create: true });
                files.set(entry.path, file);
                check();
                if (file.name !== name || (await file.getFile()).size !== 0) {
                    throw new Error("The new file is not empty or its name changed. It will not be overwritten.");
                }
                stage = "open-writer";
                writer = await file.createWritable({ keepExistingData: false });
                check();
                stage = "write";
                await writer.write(data!);
                check();
                stage = "close";
                await writer.close();
                writer = undefined;
                check();
                stage = "readback";
                await readback(file, entry);
                currentEntry.state = "verified";
            }
            currentEntry = undefined;
            options.onProgress?.(entry.path, ++completed, ordered.length);
            if (completed % 32 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        currentEntry = undefined;
        stage = "verify-tree";
        path = folderName;
        await sameRoot();
        const expected = new Map(backup.entries.map(({ entry }) => [entry.path, entry]));
        let seen = 0;
        async function verifyTree(directory: RestoreDirectoryHandle, prefix: string) {
            for await (const handle of directory.values()) {
                check();
                path = prefix ? `${prefix}/${handle.name}` : handle.name;
                if (++seen > backup.entries.length) throw new Error("Unexpected destination entries appeared.");
                const entry = expected.get(path);
                if (!entry || entry.kind !== handle.kind) throw new Error(`Unexpected destination entry: "${path}".`);
                expected.delete(path);
                currentEntry = rows.get(path)!;
                const owned = entry.kind === "directory" ? directories.get(path) : files.get(path);
                if (!owned || !(await handle.isSameEntry(owned))) {
                    throw new Error(`Destination entry was replaced: "${path}".`);
                }
                if (entry.kind === "directory" && handle.kind === "directory") {
                    await verifyTree(handle, path);
                } else if (entry.kind === "file" && handle.kind === "file") {
                    await readback(handle, entry);
                }
                rows.get(entry.path)!.state = "verified";
                currentEntry = undefined;
            }
            check();
        }
        await verifyTree(root, "");
        if (expected.size) {
            path = expected.keys().next().value!;
            currentEntry = rows.get(path);
            throw new Error(`Missing destination entry: "${path}".`);
        }
        await sameRoot();
        check();
        report.outcome = "verified";
    } catch (error) {
        report.outcome = options.signal?.aborted || namedError(error, "AbortError") ? "cancelled" : "failed";
        report.failure = { stage, path, message: message(error) };
        if (currentEntry && currentEntry.state !== "pending") currentEntry.state = "failed";
        if (writer) {
            try {
                await writer.abort();
            } catch (abortError) {
                report.abortFailure = message(abortError);
            }
        }
    }
    return report;
}
