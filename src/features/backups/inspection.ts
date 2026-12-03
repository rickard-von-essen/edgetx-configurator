import { checkedBackupLimits } from "./archive";
import type { BackupLimits, BackupManifest, BackupManifestEntry } from "./archive";
import { inspectStoredZip, readArchiveRange, crc32 } from "./zipInspection";
import { inspectManifest } from "./manifestInspection";
import { BackupInspectionError } from "./inspectionError";
import { checkCaptureCancellation } from "../../services/storage/snapshot";

export interface VerifiedBackupEntry {
    readonly entry: BackupManifestEntry;
    readonly data: Blob | null;
}
export interface VerifiedBackup {
    readonly manifest: BackupManifest;
    readonly entries: readonly VerifiedBackupEntry[];
    readonly verifiedAt: string;
    readonly integrity: "verified";
    readonly authenticity: "unverified";
}
const inspectedBackups = new WeakSet<VerifiedBackup>();

export function requireVerifiedBackup(backup: VerifiedBackup): void {
    if (!inspectedBackups.has(backup)) {
        throw new BackupInspectionError(
            "invalid",
            "Inspect and verify the backup in this session before preparing restore output.",
        );
    }
}
interface InspectionOptions {
    readonly signal?: AbortSignal;
    readonly limits?: Partial<BackupLimits>;
    readonly onProgress?: (progress: {
        readonly verifiedEntries: number;
        readonly totalEntries: number;
        readonly currentPath: string;
    }) => void;
}

export async function inspectBackup(blob: Blob, options: InspectionOptions = {}): Promise<VerifiedBackup> {
    const limits = checkedBackupLimits(options.limits);
    const signal = options.signal;
    checkCaptureCancellation(signal);
    if (typeof globalThis.crypto?.subtle?.digest !== "function") {
        throw new BackupInspectionError(
            "unsupported",
            "SHA-256 is unavailable. Use HTTPS or localhost in a supported browser.",
        );
    }
    const zip = await inspectStoredZip(blob, limits, signal);
    const metadata = zip.find((entry) => entry.name === "manifest.json");
    if (!metadata || metadata.directory)
        throw new BackupInspectionError("invalid", "A regular manifest.json entry is required.");
    const bytes = await readArchiveRange(blob, metadata.offset, metadata.size, signal);
    if (crc32(bytes) !== metadata.crc32) throw new BackupInspectionError("invalid", "Manifest ZIP checksum failed.");
    const manifest = inspectManifest(bytes, limits);
    if (zip.length !== manifest.entries.length + 2)
        throw new BackupInspectionError("invalid", "ZIP contents do not match the manifest inventory.");
    const members = new Map(zip.map((entry) => [entry.name, entry]));
    const verified: VerifiedBackupEntry[] = [];
    for (const entry of manifest.entries) {
        checkCaptureCancellation(signal);
        const member = members.get(`payload/${entry.path}${entry.kind === "directory" ? "/" : ""}`);
        if (!member || member.directory !== (entry.kind === "directory")) {
            throw new BackupInspectionError(
                "invalid",
                "A manifest entry is missing or has the wrong kind in the ZIP payload.",
            );
        }
        let data: Blob | null = null;
        if (entry.kind === "file") {
            if (member.size !== entry.size)
                throw new BackupInspectionError("invalid", "ZIP file size does not match its manifest entry.");
            const payload = await readArchiveRange(blob, member.offset, member.size, signal);
            if (crc32(payload) !== member.crc32)
                throw new BackupInspectionError("invalid", `ZIP checksum failed for "${entry.path}".`);
            const hash = await crypto.subtle.digest("SHA-256", payload);
            checkCaptureCancellation(signal);
            const digest = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
            if (digest !== entry.sha256)
                throw new BackupInspectionError("invalid", `SHA-256 verification failed for "${entry.path}".`);
            data = new Blob([payload]);
        }
        verified.push(Object.freeze({ entry, data }));
        options.onProgress?.({
            verifiedEntries: verified.length,
            totalEntries: manifest.entries.length,
            currentPath: entry.path,
        });
        if (verified.length % 64 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    checkCaptureCancellation(signal);
    const result = Object.freeze({
        manifest,
        entries: Object.freeze(verified),
        verifiedAt: new Date().toISOString(),
        integrity: "verified",
        authenticity: "unverified",
    });
    inspectedBackups.add(result);
    return result;
}
