import { BACKUP_LIMITS } from "./archive";
import { requireVerifiedBackup } from "./inspection";
import type { VerifiedBackup } from "./inspection";
import { storedZip } from "./storedZip";
import { checkCaptureCancellation, readBlobBytes } from "../../services/storage/snapshot";

export function validateRestorePath(path: string): void {
    if (
        path
            .split("/")
            .some(
                (segment) =>
                    /[<>:"|?*]/u.test(segment) ||
                    /[ .]$/u.test(segment) ||
                    /^(con|prn|aux|nul|conin\$|conout\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/iu.test(
                        segment,
                    ) ||
                    new TextEncoder().encode(segment).length > 255,
            )
    )
        throw new Error(
            `The extraction path "${path}" is not portable. Keep the original backup; no entries were renamed or dropped.`,
        );
}

export function validateRestorePayload(backup: VerifiedBackup): void {
    requireVerifiedBackup(backup);
    for (const { entry, data } of backup.entries) {
        validateRestorePath(entry.path);
        if (entry.kind === "file" && (!data || data.size !== entry.size)) {
            throw new Error(`Missing verified bytes for "${entry.path}".`);
        }
    }
}

export async function generateExtractionZip(
    backup: VerifiedBackup,
    options: {
        readonly signal?: AbortSignal;
        readonly onProgress?: (progress: {
            readonly entries: number;
            readonly total: number;
            readonly path: string;
        }) => void;
    } = {},
): Promise<Blob> {
    checkCaptureCancellation(options.signal);
    validateRestorePayload(backup);
    const zip = storedZip(BACKUP_LIMITS.maxArchiveBytes, options.signal);
    try {
        for (const [index, { entry, data }] of backup.entries.entries()) {
            checkCaptureCancellation(options.signal);
            if (entry.kind === "directory") {
                zip.add(`${entry.path}/`, new Uint8Array(), true);
            } else {
                if (!data || data.size !== entry.size) throw new Error(`Missing verified bytes for "${entry.path}".`);
                zip.add(entry.path, new Uint8Array(await readBlobBytes(data, options.signal)));
            }
            options.onProgress?.({ entries: index + 1, total: backup.entries.length, path: entry.path });
            if ((index + 1) % 64 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        return zip.finish();
    } finally {
        zip.dispose();
    }
}
