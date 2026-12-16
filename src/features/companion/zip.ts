import { checkCaptureCancellation } from "../../services/storage/snapshot";
import { openZip, zipPath, ZipError } from "../archives/zip";

export const ETX_LIMITS = Object.freeze({
    archiveBytes: 64 * 1024 * 1024,
    totalBytes: 128 * 1024 * 1024,
    memberBytes: 64 * 1024 * 1024,
    entries: 20_000,
    metadataBytes: 8 * 1024 * 1024,
    pathBytes: 4096,
    outputBytes: 64 * 1024 * 1024,
});
export type EtxLimits = { readonly [Key in keyof typeof ETX_LIMITS]: number };
export interface EtxMember {
    readonly path: string;
    readonly directory: boolean;
    readonly data: Blob;
}
function companionError(error: unknown): never {
    if (error instanceof ZipError) throw new Error(`Companion ZIP: ${error.message}`, { cause: error });
    throw error;
}
export function etxPath(path: string, limits: EtxLimits = ETX_LIMITS) {
    try {
        zipPath(path, limits);
    } catch (error) {
        companionError(error);
    }
}
export function checkedEtxLimits(overrides: Partial<EtxLimits> = {}): EtxLimits {
    const limits = { ...ETX_LIMITS, ...overrides };
    for (const key of Object.keys(ETX_LIMITS) as (keyof EtxLimits)[]) {
        if (!Number.isSafeInteger(limits[key]) || limits[key] < 0 || limits[key] > ETX_LIMITS[key])
            throw new Error(`Companion ZIP: invalid ${key} limit; limits may only be lowered.`);
    }
    return limits;
}
export async function inspectEtxZip(
    blob: Blob,
    options: { signal?: AbortSignal; limits?: Partial<EtxLimits>; onProgress?: (path: string) => void } = {},
): Promise<readonly EtxMember[]> {
    try {
        const index = await openZip(blob, {
            limits: checkedEtxLimits(options.limits),
            signal: options.signal,
            comments: true,
        });
        const members: EtxMember[] = [];
        for (const member of index.members) {
            checkCaptureCancellation(options.signal);
            const data = await index.read(member, { signal: options.signal });
            members.push(Object.freeze({ path: member.path, directory: member.directory, data }));
            options.onProgress?.(member.path);
            if (members.length % 64 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        checkCaptureCancellation(options.signal);
        return Object.freeze(members);
    } catch (error) {
        return companionError(error);
    }
}
