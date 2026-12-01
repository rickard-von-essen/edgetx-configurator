import { Zip, ZipPassThrough } from "fflate";
import { name as appName, version as appVersion } from "../../../package.json";
import { WORKSPACE_LIMITS } from "../workspaces/workspace";
import type { RawWorkspace } from "../workspaces/workspace";
import { checkCaptureCancellation, readBlobBytes } from "../../services/storage/snapshot";
import { backupFilenameIssue, backupInventory, portableName } from "./inventory";
import type { BackupScope } from "./inventory";
import { inspectBackupProfile } from "./profileConfidence";
import type { ProfileConfidence } from "./profileConfidence";

export const BACKUP_FORMAT = "edgetx-configurator-backup";
export const BACKUP_FORMAT_VERSION = 1;

export interface BackupLimits {
    readonly maxTotalBytes: number;
    readonly maxFileBytes: number;
    readonly maxEntries: number;
    readonly maxPathBytes: number;
    readonly maxManifestBytes: number;
    readonly maxArchiveBytes: number;
}

const maxPathBytes = 4096;
const maxManifestBytes = 16 * 1024 * 1024;
export const BACKUP_LIMITS: BackupLimits = Object.freeze({
    maxTotalBytes: WORKSPACE_LIMITS.maxTotalBytes,
    maxFileBytes: WORKSPACE_LIMITS.maxFileBytes,
    maxEntries: WORKSPACE_LIMITS.maxEntries,
    maxPathBytes,
    maxManifestBytes,
    maxArchiveBytes:
        WORKSPACE_LIMITS.maxTotalBytes +
        maxManifestBytes +
        (WORKSPACE_LIMITS.maxEntries + 2) * (128 + 2 * (maxPathBytes + 8)),
});

export type BackupManifestEntry =
    | { readonly kind: "directory"; readonly path: string }
    | {
          readonly kind: "file";
          readonly path: string;
          readonly size: number;
          readonly sha256: string;
          readonly lastModified?: number;
      };

export interface BackupExcludedEntry {
    readonly kind: "file" | "directory";
    readonly path: string;
    readonly reason: string;
}

export interface BackupManifest {
    readonly format: typeof BACKUP_FORMAT;
    readonly formatVersion: typeof BACKUP_FORMAT_VERSION;
    readonly createdAt: string;
    readonly generator: { readonly name: string; readonly version: string };
    readonly scope: BackupScope;
    readonly source: {
        readonly kind: "directory";
        readonly name: string;
        readonly coverage: "selected-directory-tree";
        readonly captureStartedAt: string;
        readonly captureFinishedAt: string;
        readonly contentValidation: "not-run";
        readonly hardwareIdentity: "unverified";
    };
    readonly profile: ProfileConfidence & { readonly selectedProfileId: string | null };
    readonly integrity: { readonly algorithm: "SHA-256"; readonly authenticity: "unverified" };
    readonly payloadBytes: number;
    readonly entries: readonly BackupManifestEntry[];
    readonly excludedEntries: readonly BackupExcludedEntry[];
}

export interface GeneratedBackup {
    readonly filename: string;
    readonly blob: Blob;
    readonly manifest: BackupManifest;
}

export interface BackupProgress {
    readonly processedEntries: number;
    readonly totalEntries: number;
    readonly payloadBytes: number;
    readonly currentPath: string;
}

interface BackupOptions {
    readonly scope: BackupScope;
    readonly filename: string;
    readonly outsideSource: boolean;
    readonly selectedProfileId?: string;
    readonly signal?: AbortSignal;
    readonly onProgress?: (progress: BackupProgress) => void;
    readonly limits?: Partial<BackupLimits>;
}

const encoder = new TextEncoder();

export function checkedBackupLimits(overrides?: Partial<BackupLimits>): BackupLimits {
    const limits = { ...BACKUP_LIMITS, ...overrides };
    for (const key of Object.keys(BACKUP_LIMITS) as (keyof BackupLimits)[]) {
        if (!Number.isSafeInteger(limits[key]) || limits[key] < 0 || limits[key] > BACKUP_LIMITS[key]) {
            throw new RangeError(`Invalid backup limit: ${key}. Limits may only be lowered.`);
        }
    }
    return limits;
}

export function validateBackupPath(path: string, limits: BackupLimits) {
    const bytes = encoder.encode(path);
    if (
        !path ||
        bytes.length > limits.maxPathBytes ||
        new TextDecoder().decode(bytes) !== path ||
        path.includes("\\") ||
        path.includes(":") ||
        path.split("/").some((segment) => !segment || segment === "." || segment === "..") ||
        [...path].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    ) {
        throw new Error(
            `The backup cannot safely preserve the relative path "${path}". Path limit: ${limits.maxPathBytes} UTF-8 bytes.`,
        );
    }
}

export async function generateBackup(workspace: RawWorkspace, options: BackupOptions): Promise<GeneratedBackup> {
    checkCaptureCancellation(options.signal);
    const inventory = backupInventory(workspace, options.scope);
    if (inventory.blockers.length) throw new Error(inventory.blockers.join(" "));
    const filenameIssue = backupFilenameIssue(workspace, options.filename);
    if (filenameIssue) throw new Error(filenameIssue);
    if (!options.outsideSource)
        throw new Error("Confirm that the backup will be retained outside the source and radio/SD card.");
    if (typeof globalThis.crypto?.subtle?.digest !== "function") {
        throw new Error("SHA-256 is unavailable. Open the app on HTTPS or localhost in a supported browser.");
    }

    const limits = checkedBackupLimits(options.limits);
    if (workspace.entries.length > limits.maxEntries || inventory.capturedBytes > limits.maxTotalBytes) {
        throw new Error("The selection exceeds the backup entry or payload limit. No archive was created.");
    }
    if (encoder.encode(workspace.source.name).length > limits.maxPathBytes) {
        throw new Error("The source directory name exceeds the backup metadata limit.");
    }
    const paths = new Map<string, "file" | "directory">();
    for (const entry of workspace.entries) {
        validateBackupPath(entry.path, limits);
        const key = portableName(entry.path);
        if (paths.has(key) || entry.diagnostics.length)
            throw new Error(`Ambiguous or incomplete source entry: "${entry.path}".`);
        paths.set(key, entry.kind);
        const depth = entry.path.split("/").length - (entry.kind === "file" ? 1 : 0);
        if (depth > WORKSPACE_LIMITS.maxDirectoryDepth)
            throw new Error("The selection exceeds the backup directory-depth limit.");
    }
    for (const entry of workspace.entries) {
        let path = portableName(entry.path);
        for (let slash = path.lastIndexOf("/"); slash >= 0; slash = path.lastIndexOf("/")) {
            path = path.slice(0, slash);
            if (paths.get(path) !== "directory") throw new Error(`Missing or conflicting source directory: "${path}".`);
        }
    }

    const profile = await inspectBackupProfile(workspace, options.selectedProfileId, options.signal);
    const entries: BackupManifestEntry[] = [];
    const excludedEntries: BackupExcludedEntry[] = [];
    const manifest: BackupManifest = {
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        createdAt: new Date().toISOString(),
        generator: Object.freeze({ name: appName, version: appVersion }),
        scope: options.scope,
        source: Object.freeze({
            kind: "directory",
            name: workspace.source.name,
            coverage: "selected-directory-tree",
            captureStartedAt: workspace.startedAt,
            captureFinishedAt: workspace.finishedAt,
            contentValidation: "not-run",
            hardwareIdentity: "unverified",
        }),
        profile: Object.freeze({ ...profile, selectedProfileId: options.selectedProfileId || null }),
        integrity: Object.freeze({ algorithm: "SHA-256", authenticity: "unverified" }),
        payloadBytes: inventory.capturedBytes,
        entries,
        excludedEntries,
    };
    let metadataBytes = encoder.encode(JSON.stringify(manifest)).length;
    function reserveMetadata(entry: BackupManifestEntry | BackupExcludedEntry) {
        metadataBytes += encoder.encode(JSON.stringify(entry)).length + 1;
        if (metadataBytes > limits.maxManifestBytes) throw new Error("The backup manifest exceeds its metadata limit.");
    }
    if (metadataBytes > limits.maxManifestBytes) throw new Error("The backup manifest exceeds its metadata limit.");
    for (const row of inventory.rows) {
        const entry = row.entry;
        if (!row.included) {
            const excluded = Object.freeze({ kind: entry.kind, path: entry.path, reason: row.reason });
            reserveMetadata(excluded);
            excludedEntries.push(excluded);
        } else if (entry.kind === "directory") {
            const directory = Object.freeze({ kind: entry.kind, path: entry.path });
            reserveMetadata(directory);
            entries.push(directory);
        } else {
            if (
                !entry.data ||
                entry.size === null ||
                entry.data.size !== entry.size ||
                entry.size > limits.maxFileBytes
            ) {
                throw new Error(`File bytes are missing or outside backup limits: "${entry.path}".`);
            }
            if (entry.lastModified !== undefined && !Number.isSafeInteger(entry.lastModified)) {
                throw new Error(`Invalid captured modification time: "${entry.path}".`);
            }
            const file = {
                kind: entry.kind,
                path: entry.path,
                size: entry.size,
                sha256: "0".repeat(64),
                ...(entry.lastModified === undefined ? {} : { lastModified: entry.lastModified }),
            };
            reserveMetadata(file);
            entries.push(file);
        }
    }

    const parts: Blob[] = [];
    let archiveBytes = 0;
    let finished = false;
    const zip = new Zip((error, data, final) => {
        checkCaptureCancellation(options.signal);
        if (error) throw error;
        archiveBytes += data.byteLength;
        if (archiveBytes > limits.maxArchiveBytes) throw new Error("The generated archive exceeds its output limit.");
        if (data.byteLength) parts.push(new Blob([data]));
        finished = final;
    });
    function add(path: string, bytes: Uint8Array, directory = false) {
        const file = new ZipPassThrough(path);
        if (directory) file.attrs = 0x10;
        zip.add(file);
        file.push(bytes, true);
    }
    let payloadBytes = 0;
    try {
        add("payload/", new Uint8Array(), true);
        for (const [index, entry] of inventory.includedEntries.entries()) {
            checkCaptureCancellation(options.signal);
            if (entry.kind === "directory") {
                add(`payload/${entry.path}/`, new Uint8Array(), true);
            } else {
                if (!entry.data) throw new Error(`Missing captured bytes: "${entry.path}".`);
                const bytes = await readBlobBytes(entry.data, options.signal);
                const hash = await crypto.subtle.digest("SHA-256", bytes);
                checkCaptureCancellation(options.signal);
                const metadata = entries[index];
                if (metadata?.kind !== "file") throw new Error("The backup manifest does not match its payload.");
                const sha256 = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
                entries[index] = Object.freeze({ ...metadata, sha256 });
                add(`payload/${entry.path}`, new Uint8Array(bytes));
                payloadBytes += bytes.byteLength;
            }
            options.onProgress?.({
                processedEntries: index + 1,
                totalEntries: inventory.includedEntries.length,
                payloadBytes,
                currentPath: entry.path,
            });
            if ((index + 1) % 64 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        checkCaptureCancellation(options.signal);
        const metadata = encoder.encode(JSON.stringify(manifest));
        if (metadata.length > limits.maxManifestBytes)
            throw new Error("The backup manifest exceeds its metadata limit.");
        add("manifest.json", metadata);
        zip.end();
        checkCaptureCancellation(options.signal);
        if (!finished || payloadBytes !== manifest.payloadBytes)
            throw new Error("The backup archive did not finish completely.");
        Object.freeze(entries);
        Object.freeze(excludedEntries);
        return Object.freeze({
            filename: options.filename,
            blob: new Blob(parts, { type: "application/zip" }),
            manifest: Object.freeze(manifest),
        });
    } finally {
        zip.terminate();
        parts.length = 0;
    }
}
