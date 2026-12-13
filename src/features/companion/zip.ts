import { checkCaptureCancellation } from "../../services/storage/snapshot";
import { crc32, readArchiveRange } from "../backups/zipInspection";
import { portableName } from "../backups/inventory";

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
interface Header {
    readonly path: string;
    readonly directory: boolean;
    readonly size: number;
    readonly compressed: number;
    readonly crc: number;
    readonly method: number;
    readonly flags: number;
    readonly version: number;
    readonly local: number;
    readonly nameBytes: Uint8Array<ArrayBuffer>;
    offset: number;
}
const fail = (message: string): never => {
    throw new Error(`Companion ZIP: ${message}`);
};
const view = (bytes: Uint8Array<ArrayBuffer>) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function etxPath(path: string, limits: EtxLimits = ETX_LIMITS) {
    const segments = path.split("/");
    if (
        !path ||
        new TextEncoder().encode(path).length > limits.pathBytes ||
        segments.length > 64 ||
        segments.some(
            (segment) =>
                !segment ||
                segment === "." ||
                segment === ".." ||
                /[ .]$/u.test(segment) ||
                /[/\\<>:"|?*]/u.test(segment) ||
                [...segment].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
                /^(con|prn|aux|nul|conin\$|conout\$|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment) ||
                new TextEncoder().encode(segment).length > 255,
        )
    )
        fail("unsafe, nonportable or over-limit member path.");
}

export function checkedEtxLimits(overrides: Partial<EtxLimits> = {}): EtxLimits {
    const limits = { ...ETX_LIMITS, ...overrides };
    for (const key of Object.keys(ETX_LIMITS) as (keyof EtxLimits)[]) {
        if (!Number.isSafeInteger(limits[key]) || limits[key] < 0 || limits[key] > ETX_LIMITS[key])
            fail(`invalid ${key} limit; limits may only be lowered.`);
    }
    return limits;
}

async function headers(blob: Blob, limits: EtxLimits, signal?: AbortSignal): Promise<Header[]> {
    if (blob.size > limits.archiveBytes) fail("input exceeds the archive limit.");
    if (blob.size < 22) fail("not a complete ZIP32 archive.");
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
    if (end < 0) fail("missing end record, truncation or trailing bytes.");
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
    )
        fail("multi-disk and ZIP64 archives are unsupported.");
    if (count > limits.entries || centralSize > limits.metadataBytes) fail("entry or central metadata limit exceeded.");
    if (centralOffset + centralSize !== tailOffset + end) fail("central directory bounds disagree.");
    const bytes = await readArchiveRange(blob, centralOffset, centralSize, signal);
    const central = view(bytes);
    const result: Header[] = [];
    const paths = new Map<string, boolean>();
    let cursor = 0;
    let total = 0;
    for (let index = 0; index < count; index++) {
        checkCaptureCancellation(signal);
        if (cursor + 46 > bytes.length || central.getUint32(cursor, true) !== 0x02014b50)
            fail("invalid central entry.");
        const version = central.getUint16(cursor + 6, true);
        const flags = central.getUint16(cursor + 8, true);
        const method = central.getUint16(cursor + 10, true);
        const crc = central.getUint32(cursor + 16, true);
        const compressed = central.getUint32(cursor + 20, true);
        const size = central.getUint32(cursor + 24, true);
        const nameLength = central.getUint16(cursor + 28, true);
        const extraLength = central.getUint16(cursor + 30, true);
        const commentLength = central.getUint16(cursor + 32, true);
        const attrs = central.getUint32(cursor + 38, true);
        const local = central.getUint32(cursor + 42, true);
        if (
            ![10, 20].includes(version) ||
            ![0, 8].includes(method) ||
            flags & ~(method === 8 ? 0x80e : 0x808) ||
            extraLength ||
            central.getUint16(cursor + 34, true) ||
            [size, compressed, local].includes(0xffffffff)
        )
            fail("only unencrypted stored/deflate ZIP32 without extra fields is supported.");
        if (!nameLength || nameLength > limits.pathBytes + 1 || cursor + 46 + nameLength + commentLength > centralSize)
            fail("invalid or over-limit member name.");
        const nameBytes = bytes.slice(cursor + 46, cursor + 46 + nameLength);
        if (!(flags & 0x800) && nameBytes.some((byte) => byte > 127)) fail("non-UTF-8 member names are unsupported.");
        let name: string;
        try {
            name = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(nameBytes);
        } catch {
            return fail("invalid UTF-8 member name.");
        }
        const directory = name.endsWith("/");
        const path = directory ? name.slice(0, -1) : name;
        etxPath(path, limits);
        const kind = (attrs >>> 16) & 0xf000;
        if ((kind && kind !== (directory ? 0x4000 : 0x8000)) || attrs & 8 || (!directory && attrs & 0x10))
            fail("links, special files or conflicting directory attributes.");
        const key = portableName(path);
        if (paths.has(key)) fail("duplicate, case-folded or Unicode-normalized path collision.");
        paths.set(key, directory);
        if ((method === 0 && compressed !== size) || (directory && (size !== 0 || crc !== 0)))
            fail("invalid stored size or directory payload.");
        total += size;
        if (size > limits.memberBytes || total > limits.totalBytes) fail("expanded member or total limit exceeded.");
        result.push({ path, directory, size, compressed, crc, method, flags, version, local, nameBytes, offset: 0 });
        cursor += 46 + nameLength + commentLength;
    }
    if (cursor !== centralSize) fail("unexpected central data.");
    for (const entry of result) {
        const parts = portableName(entry.path).split("/");
        parts.pop();
        while (parts.length) {
            if (paths.get(parts.join("/")) === false) fail("a file conflicts with a member's parent directory.");
            parts.pop();
        }
    }
    let localCursor = 0;
    for (const entry of [...result].sort((a, b) => a.local - b.local)) {
        if (entry.local !== localCursor) fail("overlapping, hidden or missing local entries.");
        const local = view(await readArchiveRange(blob, entry.local, 30, signal));
        if (
            local.getUint32(0, true) !== 0x04034b50 ||
            local.getUint16(4, true) !== entry.version ||
            local.getUint16(6, true) !== entry.flags ||
            local.getUint16(8, true) !== entry.method ||
            local.getUint16(26, true) !== entry.nameBytes.length ||
            local.getUint16(28, true)
        )
            fail("local and central headers disagree.");
        const name = await readArchiveRange(blob, entry.local + 30, entry.nameBytes.length, signal);
        if (name.some((byte, position) => byte !== entry.nameBytes[position]))
            fail("local and central names disagree.");
        entry.offset = entry.local + 30 + name.length;
        localCursor = entry.offset + entry.compressed;
        if (localCursor > centralOffset) fail("member overlaps central directory.");
        if (entry.flags & 8) {
            if (local.getUint32(14, true) || local.getUint32(18, true) || local.getUint32(22, true))
                fail("streaming local header has nonzero sizes/checksum.");
            const descriptor = view(await readArchiveRange(blob, localCursor, 16, signal));
            if (
                descriptor.getUint32(0, true) !== 0x08074b50 ||
                descriptor.getUint32(4, true) !== entry.crc ||
                descriptor.getUint32(8, true) !== entry.compressed ||
                descriptor.getUint32(12, true) !== entry.size
            )
                fail("invalid signed data descriptor.");
            localCursor += 16;
        } else if (
            local.getUint32(14, true) !== entry.crc ||
            local.getUint32(18, true) !== entry.compressed ||
            local.getUint32(22, true) !== entry.size
        )
            fail("local and central sizes/checksum disagree.");
        if (localCursor > centralOffset) fail("descriptor overlaps central directory.");
    }
    if (localCursor !== centralOffset) fail("unexpected local data.");
    return result;
}

async function expand(blob: Blob, entry: Header, signal?: AbortSignal): Promise<Blob> {
    if (entry.method === 0) {
        const bytes = await readArchiveRange(blob, entry.offset, entry.size, signal);
        if (crc32(bytes) !== entry.crc) fail(`CRC mismatch: ${entry.path}.`);
        return new Blob([bytes]);
    }
    if (typeof DecompressionStream !== "function")
        fail("this browser cannot stream raw DEFLATE; use a current supported browser.");
    let offset = 0;
    const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
        async pull(controller) {
            checkCaptureCancellation(signal);
            if (offset === entry.compressed) return controller.close();
            const size = Math.min(16384, entry.compressed - offset);
            controller.enqueue(await readArchiveRange(blob, entry.offset + offset, size, signal));
            offset += size;
        },
    });
    const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const parts: Blob[] = [];
    let size = 0;
    try {
        while (true) {
            checkCaptureCancellation(signal);
            const chunk = await reader.read();
            checkCaptureCancellation(signal);
            if (chunk.done) break;
            size += chunk.value.length;
            if (size > entry.size) fail(`actual expansion exceeds declared size: ${entry.path}.`);
            parts.push(new Blob([chunk.value]));
        }
    } finally {
        await reader.cancel();
        reader.releaseLock();
    }
    if (size !== entry.size) fail(`truncated expansion: ${entry.path}.`);
    const data = new Blob(parts);
    if (crc32(await readArchiveRange(data, 0, size, signal)) !== entry.crc) fail(`CRC mismatch: ${entry.path}.`);
    return data;
}

export async function inspectEtxZip(
    blob: Blob,
    options: { signal?: AbortSignal; limits?: Partial<EtxLimits>; onProgress?: (path: string) => void } = {},
): Promise<readonly EtxMember[]> {
    const entries = await headers(blob, checkedEtxLimits(options.limits), options.signal);
    const members: EtxMember[] = [];
    for (const entry of entries) {
        checkCaptureCancellation(options.signal);
        const data = await expand(blob, entry, options.signal);
        members.push(Object.freeze({ path: entry.path, directory: entry.directory, data }));
        options.onProgress?.(entry.path);
        if (members.length % 64 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    checkCaptureCancellation(options.signal);
    return Object.freeze(members);
}
