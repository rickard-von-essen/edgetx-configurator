import { captureWorkspace, WORKSPACE_LIMITS } from "../../features/workspaces/workspace";
import { BACKUP_LIMITS } from "../../features/backups/archive";
import { portableName } from "../../features/backups/inventory";
import { RECOVERY_LIMITS, recoveryEventName, inspectRecoveryEvent } from "../../features/operations/operations";
import type {
    FileOperation,
    OperationTarget,
    RecoveryCheckpoint,
    RecoveryStore,
} from "../../features/operations/operations";
import { directoryFromHandle } from "./browser";
import type { RestoreDirectoryHandle, RestoreFileHandle, RestoreWriter } from "./destination";
import { checkCaptureCancellation, readBlobBytes, snapshotBlob } from "./snapshot";
import { sha256Blob } from "./digest";
import { parseBoundedJson } from "./boundedJson";

export interface RecoveryDirectoryHandle extends RestoreDirectoryHandle {
    values(): AsyncIterable<RecoveryDirectoryHandle | RestoreFileHandle>;
    getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<RecoveryDirectoryHandle>;
    removeEntry(name: string, options: { recursive: false }): Promise<void>;
    resolve(handle: RecoveryDirectoryHandle | RestoreFileHandle): Promise<string[] | null>;
}
export interface RecoveryHost {
    readonly isSecureContext: boolean;
    readonly indexedDB: IDBFactory;
    readonly locks: LockManager;
}
const defaultHost = (): RecoveryHost => ({
    isSecureContext: window.isSecureContext,
    indexedDB: window.indexedDB,
    locks: navigator.locks,
});
export const RECOVERY_DATABASE_NAME = "edgetx-r01-recovery";
const bindingStoreName = "bindings";
const hashPattern = /^[0-9a-f]{64}$/u;
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const nativeTargets = new WeakMap<OperationTarget, RecoveryDirectoryHandle>();
function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}
class RecoveryIoError extends Error {
    readonly name: string;
    constructor(
        readonly stage: string,
        error: unknown,
        readonly recoveryLocation?: string,
        readonly abortFailure?: string,
    ) {
        super(message(error), { cause: error });
        this.name = error instanceof Error ? error.name : "RecoveryIoError";
    }
}
function directory(value: unknown): value is RecoveryDirectoryHandle {
    return (
        typeof value === "object" &&
        value !== null &&
        "kind" in value &&
        value.kind === "directory" &&
        "name" in value &&
        typeof value.name === "string" &&
        "values" in value &&
        typeof value.values === "function" &&
        "getDirectoryHandle" in value &&
        typeof value.getDirectoryHandle === "function" &&
        "getFileHandle" in value &&
        typeof value.getFileHandle === "function" &&
        "isSameEntry" in value &&
        typeof value.isSameEntry === "function" &&
        "removeEntry" in value &&
        typeof value.removeEntry === "function" &&
        "resolve" in value &&
        typeof value.resolve === "function"
    );
}
function file(value: unknown): value is RestoreFileHandle {
    return (
        typeof value === "object" &&
        value !== null &&
        "kind" in value &&
        value.kind === "file" &&
        "name" in value &&
        typeof value.name === "string" &&
        "getFile" in value &&
        typeof value.getFile === "function" &&
        "isSameEntry" in value &&
        typeof value.isSameEntry === "function" &&
        "createWritable" in value &&
        typeof value.createWritable === "function"
    );
}
function capability(host: RecoveryHost) {
    if (
        !host.isSecureContext ||
        !host.indexedDB ||
        typeof host.indexedDB.open !== "function" ||
        !host.locks ||
        typeof host.locks.request !== "function"
    )
        throw new Error(
            "The unreleased native recovery adapter requires a secure context, IndexedDB and Web Locks. No in-memory fallback.",
        );
}
async function find(parent: RecoveryDirectoryHandle, name: string, signal?: AbortSignal) {
    let found: RecoveryDirectoryHandle | RestoreFileHandle | null = null;
    let count = 0;
    for await (const entry of parent.values()) {
        checkCaptureCancellation(signal);
        if (++count > WORKSPACE_LIMITS.maxEntries) throw new Error("Directory enumeration limit exceeded.");
        if (portableName(entry.name) !== portableName(name)) continue;
        if (found || entry.name !== name) throw new Error(`File/directory/case/Unicode alias conflict: ${name}.`);
        found = entry;
    }
    return found;
}
function sameFingerprint(operation: FileOperation, blob: Blob | null, hash: string | null) {
    return operation.before === null
        ? blob === null
        : blob !== null && blob.size === operation.before.size && hash === operation.before.sha256;
}
export function createNativeOperationTarget(root: unknown, host: RecoveryHost = defaultHost()): OperationTarget {
    capability(host);
    if (!directory(root)) throw new Error("A supporting native target directory handle is required.");
    const nativeRoot: RecoveryDirectoryHandle = root;
    let directories = new Map<string, RecoveryDirectoryHandle>([["", nativeRoot]]);
    let files = new Map<string, RestoreFileHandle>();
    async function parentFor(path: string, signal?: AbortSignal) {
        const parts = path.split("/");
        parts.pop();
        let parent = nativeRoot;
        let prefix = "";
        for (const part of parts) {
            prefix = prefix ? `${prefix}/${part}` : part;
            const found = await find(parent, part, signal);
            const owned = directories.get(prefix);
            if (!directory(found) || !owned || !(await found.isSameEntry(owned)))
                throw new Error(`Target parent directory is absent, changed or aliased: ${prefix}.`);
            parent = found;
        }
        checkCaptureCancellation(signal);
        return parent;
    }
    async function read(path: string, signal?: AbortSignal) {
        const parent = await parentFor(path, signal);
        const name = path.slice(path.lastIndexOf("/") + 1);
        const found = await find(parent, name, signal);
        if (found === null) return { parent, name, handle: null, blob: null };
        if (!file(found)) throw new Error(`A directory cannot be mutated as a file: ${path}.`);
        const owned = files.get(path);
        if (owned && !(await found.isSameEntry(owned))) throw new Error(`Target file identity changed: ${path}.`);
        const source = await found.getFile();
        if (source.size > BACKUP_LIMITS.maxFileBytes) throw new Error(`Target file limit exceeded: ${path}.`);
        const blob = await snapshotBlob(source, signal);
        return { parent, name, handle: found, blob };
    }
    const target: OperationTarget = Object.freeze({
        name: nativeRoot.name,
        async capture(signal?: AbortSignal) {
            const capturedDirectories = new Map<string, RecoveryDirectoryHandle>([["", nativeRoot]]);
            const capturedFiles = new Map<string, RestoreFileHandle>();
            const source = directoryFromHandle(nativeRoot, (entry, path) => {
                if (directory(entry)) capturedDirectories.set(path, entry);
                else if (file(entry)) capturedFiles.set(path, entry);
                else throw new Error(`Unsupported native target handle: ${path}.`);
            });
            const workspace = await captureWorkspace({ kind: "directory", directory: source }, { signal });
            directories = capturedDirectories;
            files = capturedFiles;
            return workspace;
        },
        async readFile(path: string, signal?: AbortSignal) {
            return (await read(path, signal)).blob;
        },
        async applyFile(operation: FileOperation, payload: Blob | null, signal?: AbortSignal) {
            let writer: RestoreWriter | undefined;
            let stage = "target-preflight";
            try {
                checkCaptureCancellation(signal);
                const current = await read(operation.path, signal);
                if (
                    !sameFingerprint(
                        operation,
                        current.blob,
                        current.blob ? await sha256Blob(current.blob, signal) : null,
                    )
                )
                    throw new Error(`Target baseline changed immediately before mutation: ${operation.path}.`);
                if (operation.kind === "delete") {
                    if (!current.handle) throw new Error("A known existing file is required for deletion.");
                    const again = await find(current.parent, current.name, signal);
                    if (!file(again) || !(await again.isSameEntry(current.handle)))
                        throw new Error("Target kind/identity changed before file deletion.");
                    checkCaptureCancellation(signal);
                    stage = "delete-file";
                    await current.parent.removeEntry(current.name, { recursive: false });
                    files.delete(operation.path);
                    checkCaptureCancellation(signal);
                    return;
                }
                if (
                    !payload ||
                    !operation.after ||
                    payload.size !== operation.after.size ||
                    (await sha256Blob(payload, signal)) !== operation.after.sha256
                )
                    throw new Error("Verified replacement bytes are required.");
                stage = "create-or-open-file";
                const handle = current.handle ?? (await current.parent.getFileHandle(current.name, { create: true }));
                if (handle.name !== current.name || (!current.handle && (await handle.getFile()).size !== 0))
                    throw new Error("The new target file is not empty or its name changed; no overwrite is inferred.");
                const again = await find(current.parent, current.name, signal);
                if (!file(again) || !(await again.isSameEntry(handle)))
                    throw new Error("Target file changed before opening its writer.");
                files.set(operation.path, handle);
                checkCaptureCancellation(signal);
                stage = "open-target-writer";
                writer = await handle.createWritable({ keepExistingData: false });
                checkCaptureCancellation(signal);
                stage = "write-target-file";
                await writer.write(payload);
                checkCaptureCancellation(signal);
                stage = "close-target-writer";
                await writer.close();
                writer = undefined;
                checkCaptureCancellation(signal);
            } catch (error) {
                let abortFailure: string | undefined;
                if (writer) {
                    try {
                        await writer.abort();
                    } catch (abortError) {
                        abortFailure = message(abortError);
                    }
                }
                throw new RecoveryIoError(stage, error, undefined, abortFailure);
            }
        },
        async exclusive<T>(action: () => Promise<T>): Promise<T> {
            return host.locks.request(
                "edgetx-r01-file-operation",
                { mode: "exclusive", ifAvailable: true },
                async (lock) => {
                    if (!lock) throw new Error("Another operation is running in this browser origin.");
                    return action();
                },
            );
        },
    });
    nativeTargets.set(target, nativeRoot);
    return target;
}

interface Binding {
    readonly version: 1;
    readonly id: string;
    readonly target: RecoveryDirectoryHandle;
    readonly parent: RecoveryDirectoryHandle;
    readonly root: RecoveryDirectoryHandle;
    readonly folderName: string;
    readonly planSha256: string;
    readonly sequence: number;
    readonly sha256: string | null;
    readonly journalBytes: number;
    readonly complete: boolean;
}
function binding(value: unknown): Binding {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new Error("Recovery handle bindings are missing or cleared; resumption is blocked.");
    const item = value as Record<string, unknown>;
    const fields = [
        "version",
        "id",
        "target",
        "parent",
        "root",
        "folderName",
        "planSha256",
        "sequence",
        "sha256",
        "journalBytes",
        "complete",
    ];
    if (
        Object.keys(item).length !== fields.length ||
        fields.some((key) => !Object.hasOwn(item, key)) ||
        item.version !== 1 ||
        typeof item.id !== "string" ||
        !idPattern.test(item.id) ||
        item.folderName !== `edgetx-recovery-${item.id}` ||
        !directory(item.target) ||
        !directory(item.parent) ||
        !directory(item.root) ||
        typeof item.planSha256 !== "string" ||
        !hashPattern.test(item.planSha256) ||
        typeof item.sequence !== "number" ||
        !Number.isSafeInteger(item.sequence) ||
        item.sequence < -1 ||
        item.sequence >= RECOVERY_LIMITS.events ||
        (item.sha256 !== null && (typeof item.sha256 !== "string" || !hashPattern.test(item.sha256))) ||
        (item.sequence === -1) !== (item.sha256 === null) ||
        typeof item.journalBytes !== "number" ||
        !Number.isSafeInteger(item.journalBytes) ||
        item.journalBytes < 0 ||
        item.journalBytes > RECOVERY_LIMITS.journalBytes ||
        typeof item.complete !== "boolean"
    )
        throw new Error("Unsupported/corrupt recovery binding schema.");
    return {
        version: 1,
        id: item.id,
        target: item.target,
        parent: item.parent,
        root: item.root,
        folderName: item.folderName,
        planSha256: item.planSha256,
        sequence: item.sequence,
        sha256: item.sha256,
        journalBytes: item.journalBytes,
        complete: item.complete,
    };
}
function checkpointOf(value: Binding): RecoveryCheckpoint {
    return Object.freeze({
        planSha256: value.planSha256,
        sequence: value.sequence,
        sha256: value.sha256,
        journalBytes: value.journalBytes,
    });
}
function matches(a: RecoveryCheckpoint, b: RecoveryCheckpoint) {
    return (
        a.planSha256 === b.planSha256 &&
        a.sequence === b.sequence &&
        a.sha256 === b.sha256 &&
        a.journalBytes === b.journalBytes
    );
}
async function database(host: RecoveryHost) {
    return new Promise<IDBDatabase>((resolve, reject) => {
        const request = host.indexedDB.open(RECOVERY_DATABASE_NAME, 1);
        let settled = false;
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(bindingStoreName))
                request.result.createObjectStore(bindingStoreName, { keyPath: "id" });
        };
        request.onblocked = () => {
            settled = true;
            reject(new Error("Recovery binding database upgrade is blocked by another page."));
        };
        request.onerror = () => {
            settled = true;
            reject(request.error ?? new Error("Recovery binding database could not be opened."));
        };
        request.onsuccess = () => {
            if (settled) request.result.close();
            else {
                settled = true;
                const db = request.result;
                if (db.version !== 1 || !db.objectStoreNames.contains(bindingStoreName)) {
                    db.close();
                    reject(new Error("Unsupported recovery binding database schema."));
                    return;
                }
                const store = db.transaction(bindingStoreName, "readonly").objectStore(bindingStoreName);
                if (store.keyPath !== "id" || store.autoIncrement) {
                    db.close();
                    reject(new Error("Unsupported recovery binding key schema."));
                    return;
                }
                db.onversionchange = () => db.close();
                resolve(db);
            }
        };
    });
}
async function transaction<T>(
    host: RecoveryHost,
    mode: IDBTransactionMode,
    requestFor: (store: IDBObjectStore) => IDBRequest<T>,
) {
    const db = await database(host);
    try {
        return await new Promise<T>((resolve, reject) => {
            const tx = db.transaction(bindingStoreName, mode);
            const request = requestFor(tx.objectStore(bindingStoreName));
            let result: { ready: false } | { ready: true; value: T } = { ready: false };
            request.onsuccess = () => {
                result = { ready: true, value: request.result };
            };
            request.onerror = () => reject(request.error ?? new Error("Recovery binding request failed."));
            tx.onabort = () => reject(tx.error ?? new Error("Recovery binding transaction aborted."));
            tx.onerror = () => reject(tx.error ?? new Error("Recovery binding transaction failed."));
            tx.oncomplete = () => {
                if (result.ready) resolve(result.value);
                else reject(new Error("Recovery transaction completed without a request result."));
            };
        });
    } finally {
        db.close();
    }
}
async function getBinding(host: RecoveryHost, id: string) {
    const value = binding(await transaction(host, "readonly", (store) => store.get(id)));
    if (value.id !== id) throw new Error("Recovery binding session identity mismatch.");
    return value;
}
async function listBindings(host: RecoveryHost) {
    const value = await transaction(host, "readonly", (store) => store.getAll(undefined, RECOVERY_LIMITS.sessions + 1));
    if (!Array.isArray(value) || value.length > RECOVERY_LIMITS.sessions)
        throw new Error("Recovery session inventory limit exceeded.");
    return value.map(binding);
}
async function updateBinding(host: RecoveryHost, id: string, expected: RecoveryCheckpoint, next: Binding) {
    const db = await database(host);
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(bindingStoreName, "readwrite");
            const store = tx.objectStore(bindingStoreName);
            const request = store.get(id);
            let failure: Error | undefined;
            request.onsuccess = () => {
                try {
                    if (!matches(checkpointOf(binding(request.result)), expected))
                        throw new Error("Recovery checkpoint changed before journal commit.");
                    store.put(next);
                } catch (error) {
                    failure = error instanceof Error ? error : new Error(String(error));
                    tx.abort();
                }
            };
            request.onerror = () => reject(request.error ?? new Error("Recovery checkpoint read failed."));
            tx.onabort = () => reject(failure ?? tx.error ?? new Error("Recovery checkpoint transaction aborted."));
            tx.onerror = () => reject(tx.error ?? new Error("Recovery checkpoint transaction failed."));
            tx.oncomplete = () => resolve();
        });
    } finally {
        db.close();
    }
}
function artifactName(name: string) {
    if (!/^(?:original\.zip|plan\.json|payload-\d{5}\.bin|journal-\d{6}\.json)$/u.test(name))
        throw new Error("Only fixed recovery artifact filenames are supported.");
}
function maximumFor(name: string) {
    return name === "original.zip"
        ? BACKUP_LIMITS.maxArchiveBytes
        : name === "plan.json"
          ? RECOVERY_LIMITS.metadataBytes
          : name.startsWith("payload-")
            ? BACKUP_LIMITS.maxFileBytes
            : RECOVERY_LIMITS.eventBytes;
}
async function storeFor(
    id: string,
    target: OperationTarget,
    parent: RecoveryDirectoryHandle,
    root: RecoveryDirectoryHandle,
    host: RecoveryHost,
    existing?: Binding,
): Promise<RecoveryStore> {
    const targetHandle = nativeTargets.get(target);
    if (!targetHandle) throw new Error("A genuine native target adapter is required.");
    const boundTarget: RecoveryDirectoryHandle = targetHandle;
    const folderName = `edgetx-recovery-${id}`;
    const location = `${parent.name}/${folderName}`;
    async function sameRoot(signal?: AbortSignal) {
        const current = await find(parent, folderName, signal);
        if (!directory(current) || !(await current.isSameEntry(root)))
            throw new Error("The recovery folder was replaced, moved or aliased.");
    }
    async function bound(signal?: AbortSignal) {
        checkCaptureCancellation(signal);
        const value = await getBinding(host, id);
        if (
            !(await value.target.isSameEntry(boundTarget)) ||
            !(await value.parent.isSameEntry(parent)) ||
            !(await value.root.isSameEntry(root))
        )
            throw new Error("Recovery target/folder handle binding changed.");
        await sameRoot(signal);
        return value;
    }
    async function read(name: string, maximum: number, signal?: AbortSignal) {
        artifactName(name);
        if (!Number.isSafeInteger(maximum) || maximum < 0 || maximum > maximumFor(name))
            throw new Error("Invalid recovery read limit.");
        await sameRoot(signal);
        const found = await findArtifact(name, signal);
        const source = await found.getFile();
        if (source.size > maximum) throw new Error(`Recovery artifact exceeds its read limit: ${name}.`);
        return snapshotBlob(source, signal);
    }
    async function findArtifact(name: string, signal?: AbortSignal) {
        let found: RestoreFileHandle | null = null;
        let count = 0;
        for await (const entry of root.values()) {
            checkCaptureCancellation(signal);
            if (++count > RECOVERY_LIMITS.operations + RECOVERY_LIMITS.events + 2)
                throw new Error("Recovery artifact inventory limit exceeded.");
            if (portableName(entry.name) !== portableName(name)) continue;
            if (found || entry.name !== name || !file(entry))
                throw new Error("Recovery artifact path/type/alias conflict.");
            found = entry;
        }
        if (!found) throw new Error(`Missing recovery artifact: ${name}.`);
        return found;
    }
    async function writeNew(name: string, blob: Blob, signal?: AbortSignal) {
        artifactName(name);
        if (blob.size > maximumFor(name)) throw new Error(`Recovery artifact limit exceeded: ${name}.`);
        let writer: RestoreWriter | undefined;
        let stage = "recovery-conflict-check";
        try {
            await sameRoot(signal);
            let count = 0;
            for await (const entry of root.values()) {
                checkCaptureCancellation(signal);
                if (++count > RECOVERY_LIMITS.operations + RECOVERY_LIMITS.events + 2)
                    throw new Error("Recovery artifact count limit exceeded.");
                if (portableName(entry.name) === portableName(name))
                    throw new Error(
                        "Recovery artifacts are append-only; existing files/directories are never overwritten.",
                    );
            }
            checkCaptureCancellation(signal);
            stage = "create-recovery-artifact";
            const handle = await root.getFileHandle(name, { create: true });
            if (handle.name !== name || (await handle.getFile()).size !== 0)
                throw new Error("The recovery artifact is not a new empty file.");
            const again = await findArtifact(name, signal);
            if (!(await again.isSameEntry(handle))) throw new Error("Recovery artifact identity changed.");
            stage = "open-recovery-writer";
            writer = await handle.createWritable({ keepExistingData: false });
            checkCaptureCancellation(signal);
            stage = "write-recovery-artifact";
            await writer.write(blob);
            checkCaptureCancellation(signal);
            stage = "close-recovery-writer";
            await writer.close();
            writer = undefined;
            checkCaptureCancellation(signal);
            stage = "verify-recovery-artifact";
            const actual = await read(name, maximumFor(name), signal);
            if (actual.size !== blob.size || (await sha256Blob(actual, signal)) !== (await sha256Blob(blob, signal)))
                throw new Error("Recovery artifact readback mismatch.");
        } catch (error) {
            let abortFailure: string | undefined;
            if (writer) {
                try {
                    await writer.abort();
                } catch (abortError) {
                    abortFailure = message(abortError);
                }
            }
            throw new RecoveryIoError(stage, error, location, abortFailure);
        }
    }
    if (existing) await bound();
    return Object.freeze({
        location,
        async retainArtifact(name: string, blob: Blob, signal?: AbortSignal) {
            if (name.startsWith("journal-")) throw new Error("Journal events require a bound checkpoint.");
            return writeNew(name, blob, signal);
        },
        readArtifact: read,
        async listArtifacts(signal?: AbortSignal) {
            await sameRoot(signal);
            const names: string[] = [];
            for await (const entry of root.values()) {
                checkCaptureCancellation(signal);
                if (names.length >= RECOVERY_LIMITS.operations + RECOVERY_LIMITS.events + 2)
                    throw new Error("Recovery inventory limit exceeded.");
                if (entry.kind !== "file")
                    throw new Error("Unexpected recovery directory; no cleanup or ownership is inferred.");
                names.push(entry.name);
            }
            return Object.freeze(names);
        },
        async anchorPlan(planSha256: string, signal?: AbortSignal) {
            if (
                !hashPattern.test(planSha256) ||
                (await sha256Blob(await read("plan.json", RECOVERY_LIMITS.metadataBytes, signal), signal)) !==
                    planSha256
            )
                throw new Error("Retained plan hash mismatch.");
            checkCaptureCancellation(signal);
            const value: Binding = {
                version: 1,
                id,
                target: boundTarget,
                parent,
                root,
                folderName,
                planSha256,
                sequence: -1,
                sha256: null,
                journalBytes: 0,
                complete: false,
            };
            await transaction(host, "readwrite", (store) => store.add(value));
            const actual = await bound(signal);
            if (!matches(checkpointOf(value), checkpointOf(actual)))
                throw new Error("Initial recovery binding readback failed.");
        },
        async checkpoint(signal?: AbortSignal) {
            return checkpointOf(await bound(signal));
        },
        async appendEvent(blob: Blob, expected: RecoveryCheckpoint, signal?: AbortSignal) {
            const value = await bound(signal);
            if (!matches(expected, checkpointOf(value))) throw new Error("Journal checkpoint changed.");
            const sequence = expected.sequence + 1;
            if (
                blob.size > RECOVERY_LIMITS.eventBytes ||
                sequence >= RECOVERY_LIMITS.events ||
                expected.journalBytes + blob.size > RECOVERY_LIMITS.journalBytes
            )
                throw new Error("Recovery journal limit exceeded.");
            const text = new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer());
            const parsed = inspectRecoveryEvent(parseBoundedJson(text, 128, 12));
            if (parsed.sequence !== sequence || parsed.previousSha256 !== expected.sha256)
                throw new Error("Journal event does not match its retained checkpoint.");
            await writeNew(recoveryEventName(sequence), blob, signal);
            const sha256 = await sha256Blob(blob, signal);
            checkCaptureCancellation(signal);
            const next: Binding = {
                ...value,
                sequence,
                sha256,
                journalBytes: expected.journalBytes + blob.size,
                complete: parsed.kind === "complete",
            };
            await updateBinding(host, id, expected, next);
            const actual = await bound(signal);
            if (!matches(checkpointOf(next), checkpointOf(actual))) throw new Error("Journal binding readback failed.");
        },
        async assertTarget(candidate: OperationTarget, signal?: AbortSignal) {
            const handle = nativeTargets.get(candidate);
            const value = await bound(signal);
            if (!handle || !(await handle.isSameEntry(value.target)))
                throw new Error("Explicitly reselect the same bound target; names/hashes alone do not prove identity.");
        },
    });
}
export async function createOfflineRecoveryStore(
    target: OperationTarget,
    parent: unknown,
    id: string,
    signal?: AbortSignal,
    host: RecoveryHost = defaultHost(),
): Promise<RecoveryStore> {
    capability(host);
    const targetHandle = nativeTargets.get(target);
    if (!targetHandle || !directory(parent) || !idPattern.test(id))
        throw new Error("Supporting target/recovery handles and a fresh session ID are required.");
    checkCaptureCancellation(signal);
    if ((await targetHandle.resolve(parent)) !== null || (await parent.resolve(targetHandle)) !== null)
        throw new Error("Recovery storage must be separate from the target, not equal, inside it or its ancestor.");
    for (const value of await listBindings(host)) {
        checkCaptureCancellation(signal);
        if (value.sequence >= 0 && (await value.target.isSameEntry(targetHandle))) {
            if (!value.complete)
                throw new Error(
                    "An unfinished recovery exists for this target. Inspect it explicitly; do not start a new mutation.",
                );
            const ownedRoot = await value.parent.getDirectoryHandle(value.folderName);
            if (ownedRoot.name !== value.folderName || !(await ownedRoot.isSameEntry(value.root)))
                throw new Error("Completed recovery folder identity changed; no new mutation is allowed.");
            const tail = await ownedRoot.getFileHandle(recoveryEventName(value.sequence));
            const bytes = await tail.getFile();
            if (bytes.size > RECOVERY_LIMITS.eventBytes || (await sha256Blob(bytes, signal)) !== value.sha256)
                throw new Error("Completed recovery checkpoint changed; no new mutation is allowed.");
            const event = inspectRecoveryEvent(
                parseBoundedJson(
                    new TextDecoder("utf-8", { fatal: true }).decode(await readBlobBytes(bytes, signal)),
                    128,
                    12,
                ),
            );
            if (event.kind !== "complete" || event.sequence !== value.sequence || event.sequence < 3)
                throw new Error(
                    "An unfinished or unverified recovery journal exists; a cached completion flag is not trusted.",
                );
        }
    }
    const folderName = `edgetx-recovery-${id}`;
    const location = `${parent.name}/${folderName}`;
    if (await find(parent, folderName, signal))
        throw new Error("The recovery folder name already exists; no reuse or overwrite.");
    let stage = "create-recovery-folder";
    try {
        checkCaptureCancellation(signal);
        const root = await parent.getDirectoryHandle(folderName, { create: true });
        if (
            root.name !== folderName ||
            (await root.isSameEntry(parent)) ||
            (await root.isSameEntry(targetHandle)) ||
            (await root.resolve(targetHandle)) !== null ||
            (await targetHandle.resolve(root)) !== null
        )
            throw new Error("Recovery folder identity/containment is unsafe.");
        stage = "verify-new-recovery-folder";
        for await (const entry of root.values()) throw new Error(`New recovery folder is not empty: ${entry.name}.`);
        return storeFor(id, target, parent, root, host);
    } catch (error) {
        throw new RecoveryIoError(stage, error, location);
    }
}
export async function openOfflineRecoveryStore(
    id: string,
    target: OperationTarget,
    parent: unknown,
    signal?: AbortSignal,
    host: RecoveryHost = defaultHost(),
): Promise<RecoveryStore> {
    capability(host);
    if (!idPattern.test(id) || !directory(parent))
        throw new Error("Explicit recovery session/parent selection is required.");
    const value = await getBinding(host, id);
    const handle = nativeTargets.get(target);
    if (!handle || !(await handle.isSameEntry(value.target)) || !(await parent.isSameEntry(value.parent)))
        throw new Error(
            "Reselect the same bound target and recovery parent; missing/changed bindings block resumption.",
        );
    checkCaptureCancellation(signal);
    return storeFor(id, target, parent, value.root, host, value);
}

async function requireSyntheticRestoreTarget(
    target: OperationTarget,
    recoveryParent: unknown,
    kind: "model" | "settings",
    signal?: AbortSignal,
) {
    const handle = nativeTargets.get(target);
    if (!handle || !directory(recoveryParent))
        throw new Error("Synthetic restore execution requires genuine native handles.");
    const origin = await navigator.storage.getDirectory();
    const targetPath = await origin.resolve(handle);
    const recoveryPath = await origin.resolve(recoveryParent);
    if (
        !targetPath ||
        !recoveryPath ||
        targetPath.length !== 2 ||
        recoveryPath.length !== 2 ||
        targetPath[0] !== recoveryPath[0] ||
        !(
            kind === "model"
                ? /^r02-test-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u
                : /^r03-test-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u
        ).test(targetPath[0]!) ||
        targetPath[1] !== "target" ||
        recoveryPath[1] !== "recovery"
    )
        throw new Error(
            `${kind === "model" ? "Model" : "Settings"} execution is test-only in a dedicated new origin-private ${kind === "model" ? "r02" : "r03"}-test-UUID target/recovery pair. OS/radio targets are blocked.`,
        );
    checkCaptureCancellation(signal);
}

export function requireSyntheticModelTarget(target: OperationTarget, recoveryParent: unknown, signal?: AbortSignal) {
    return requireSyntheticRestoreTarget(target, recoveryParent, "model", signal);
}
export function requireSyntheticSettingsTarget(target: OperationTarget, recoveryParent: unknown, signal?: AbortSignal) {
    return requireSyntheticRestoreTarget(target, recoveryParent, "settings", signal);
}
