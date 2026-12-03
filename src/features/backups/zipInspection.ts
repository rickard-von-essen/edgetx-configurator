import { readBlobBytes, checkCaptureCancellation } from "../../services/storage/snapshot";
import { validateBackupPath } from "./archive";
import type { BackupLimits } from "./archive";
import { portableName } from "./inventory";
import { BackupInspectionError } from "./inspectionError";

export interface StoredZipEntry {
    readonly name: string;
    readonly size: number;
    readonly crc32: number;
    readonly offset: number;
    readonly directory: boolean;
}

function invalid(message: string): never {
    throw new BackupInspectionError("invalid", message);
}
function unsupported(message: string): never {
    throw new BackupInspectionError("unsupported", message);
}

export async function readArchiveRange(
    blob: Blob,
    start: number,
    size: number,
    signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
    checkCaptureCancellation(signal);
    if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(size) ||
        start < 0 ||
        size < 0 ||
        start + size > blob.size
    ) {
        invalid("Truncated or out-of-range ZIP data.");
    }
    return new Uint8Array(await readBlobBytes(blob.slice(start, start + size), signal));
}

function view(bytes: Uint8Array<ArrayBuffer>) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function zipName(bytes: Uint8Array<ArrayBuffer>, flags: number) {
    if (!(flags & 0x800) && bytes.some((byte) => byte > 127)) unsupported("Non-UTF-8 ZIP names are unsupported.");
    try {
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
        return invalid("A ZIP entry name is not valid UTF-8.");
    }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
});

export function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    return (crc ^ 0xffffffff) >>> 0;
}

export async function inspectStoredZip(
    blob: Blob,
    limits: BackupLimits,
    signal?: AbortSignal,
): Promise<readonly StoredZipEntry[]> {
    if (blob.size > limits.maxArchiveBytes)
        throw new BackupInspectionError("limit", "Archive exceeds the inspection size limit.");
    if (blob.size < 22) invalid("The selected file is not a complete ZIP archive.");
    const tailOffset = Math.max(0, blob.size - 65557);
    const tail = await readArchiveRange(blob, tailOffset, blob.size - tailOffset, signal);
    const footer = view(tail);
    let end = -1;
    for (let cursor = tail.length - 22; cursor >= 0; cursor--) {
        if (
            footer.getUint32(cursor, true) === 0x06054b50 &&
            cursor + 22 + footer.getUint16(cursor + 20, true) === tail.length
        ) {
            end = cursor;
            break;
        }
    }
    if (end < 0) invalid("ZIP end record is missing, truncated or followed by unexpected bytes.");
    if (footer.getUint16(end + 20, true)) unsupported("ZIP archive comments are unsupported.");
    const count = footer.getUint16(end + 10, true);
    const centralSize = footer.getUint32(end + 12, true);
    const centralOffset = footer.getUint32(end + 16, true);
    if (
        footer.getUint16(end + 4, true) ||
        footer.getUint16(end + 6, true) ||
        footer.getUint16(end + 8, true) !== count ||
        count === 0xffff ||
        centralSize === 0xffffffff ||
        centralOffset === 0xffffffff
    ) {
        unsupported("Multi-disk and ZIP64 archives are unsupported.");
    }
    if (count > limits.maxEntries + 2 || centralSize > limits.maxManifestBytes + (limits.maxEntries + 2) * 64) {
        throw new BackupInspectionError("limit", "ZIP directory exceeds the inspection metadata or entry limit.");
    }
    if (centralOffset + centralSize !== tailOffset + end) invalid("ZIP directory bounds do not match the end record.");
    const centralBytes = await readArchiveRange(blob, centralOffset, centralSize, signal);
    const central = view(centralBytes);
    const entries: StoredZipEntry[] = [];
    const names = new Set<string>();
    let cursor = 0;
    let localCursor = 0;
    let payloadBytes = 0;
    for (let index = 0; index < count; index++) {
        checkCaptureCancellation(signal);
        if (cursor + 46 > centralSize || central.getUint32(cursor, true) !== 0x02014b50)
            invalid("Invalid ZIP directory entry.");
        const flags = central.getUint16(cursor + 8, true);
        const method = central.getUint16(cursor + 10, true);
        const crc = central.getUint32(cursor + 16, true);
        const compressed = central.getUint32(cursor + 20, true);
        const size = central.getUint32(cursor + 24, true);
        const nameLength = central.getUint16(cursor + 28, true);
        const extraLength = central.getUint16(cursor + 30, true);
        const commentLength = central.getUint16(cursor + 32, true);
        const attrs = central.getUint32(cursor + 38, true);
        const localOffset = central.getUint32(cursor + 42, true);
        if (
            ![10, 20].includes(central.getUint16(cursor + 6, true)) ||
            method !== 0 ||
            flags & ~0x808 ||
            extraLength ||
            commentLength ||
            central.getUint16(cursor + 34, true)
        ) {
            unsupported("Only stored, unencrypted ZIP32 entries without extra fields or comments are supported.");
        }
        if (!nameLength || nameLength > limits.maxPathBytes + 9 || cursor + 46 + nameLength > centralSize) {
            invalid("Invalid or over-limit ZIP entry name.");
        }
        if (compressed !== size) invalid("Stored ZIP entry has conflicting compressed/uncompressed sizes.");
        const nameBytes = centralBytes.subarray(cursor + 46, cursor + 46 + nameLength);
        const name = zipName(nameBytes, flags);
        const directory = name.endsWith("/");
        const kindBits = (attrs >>> 16) & 0xf000;
        if ((kindBits && kindBits !== (directory ? 0x4000 : 0x8000)) || attrs & 8 || (!directory && attrs & 0x10)) {
            invalid("Links, special files and conflicting ZIP directory attributes are not allowed.");
        }
        if (name !== "manifest.json" && name !== "payload/") {
            if (!name.startsWith("payload/")) invalid("Unexpected entry outside the manifest/payload namespace.");
            try {
                validateBackupPath(name.slice(8, directory ? -1 : undefined), limits);
            } catch {
                invalid("An archive path is unsafe or exceeds the supported path limit.");
            }
        }
        const key = portableName(directory ? name.slice(0, -1) : name);
        if (names.has(key)) invalid("Duplicate, case-folded or Unicode-normalized ZIP path collision.");
        names.add(key);
        if (directory && (size !== 0 || crc !== 0)) invalid("A ZIP directory contains file data.");
        if (size > (name === "manifest.json" ? limits.maxManifestBytes : limits.maxFileBytes)) {
            throw new BackupInspectionError("limit", "A ZIP entry exceeds its file or manifest size limit.");
        }
        if (name !== "manifest.json") payloadBytes += size;
        if (payloadBytes > limits.maxTotalBytes)
            throw new BackupInspectionError("limit", "ZIP payload exceeds the inspection budget.");
        if (localOffset !== localCursor)
            invalid("Overlapping, hidden or reordered ZIP local entries are not supported.");
        const header = view(await readArchiveRange(blob, localOffset, 30, signal));
        if (
            header.getUint32(0, true) !== 0x04034b50 ||
            header.getUint16(4, true) !== central.getUint16(cursor + 6, true) ||
            header.getUint16(6, true) !== flags ||
            header.getUint16(8, true) !== method ||
            header.getUint16(26, true) !== nameLength ||
            header.getUint16(28, true)
        )
            invalid("ZIP local and central headers disagree.");
        // Earlier B02 exports can differ in generation timestamps; original times are in the manifest.
        const localName = await readArchiveRange(blob, localOffset + 30, nameLength, signal);
        if (localName.some((byte, position) => byte !== nameBytes[position]))
            invalid("ZIP local and central names disagree.");
        const dataOffset = localOffset + 30 + nameLength;
        localCursor = dataOffset + size;
        if (flags & 8) {
            if (header.getUint32(14, true) || header.getUint32(18, true) || header.getUint32(22, true)) {
                invalid("Unexpected sizes in a streaming ZIP local header.");
            }
            const descriptor = view(await readArchiveRange(blob, localCursor, 16, signal));
            if (
                descriptor.getUint32(0, true) !== 0x08074b50 ||
                descriptor.getUint32(4, true) !== crc ||
                descriptor.getUint32(8, true) !== size ||
                descriptor.getUint32(12, true) !== size
            )
                invalid("Invalid ZIP data descriptor.");
            localCursor += 16;
        } else if (
            header.getUint32(14, true) !== crc ||
            header.getUint32(18, true) !== size ||
            header.getUint32(22, true) !== size
        ) {
            invalid("ZIP local and central checksums/sizes disagree.");
        }
        if (localCursor > centralOffset) invalid("ZIP payload overlaps the central directory.");
        entries.push(Object.freeze({ name, size, crc32: crc, offset: dataOffset, directory }));
        cursor += 46 + nameLength;
    }
    if (cursor !== centralSize || localCursor !== centralOffset) invalid("Unexpected ZIP directory or local data.");
    if (!names.has("manifest.json"))
        throw new BackupInspectionError(
            "not-backup",
            "This ZIP is not a Configurator backup. Companion .etx documents are not backup containers.",
        );
    if (!names.has("payload")) invalid("The backup payload root is missing.");
    return Object.freeze(entries);
}
