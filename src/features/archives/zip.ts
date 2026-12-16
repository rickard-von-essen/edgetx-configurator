import { checkCaptureCancellation } from "../../services/storage/snapshot";
import { crc32, readArchiveRange } from "../backups/zipInspection";
import { portableName } from "../backups/inventory";

export const ZIP_LIMITS = Object.freeze({
    archiveBytes: 64 * 1024 * 1024,
    totalBytes: 256 * 1024 * 1024,
    memberBytes: 64 * 1024 * 1024,
    entries: 20_000,
    metadataBytes: 8 * 1024 * 1024,
    pathBytes: 4096,
});
export type ZipLimits = { readonly [Key in keyof typeof ZIP_LIMITS]: number };
export interface ZipMember {
    readonly path: string;
    readonly directory: boolean;
    readonly size: number;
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
    readonly extraBytes: Uint8Array<ArrayBuffer>;
    offset: number;
}
export class ZipError extends Error {}
const fail = (message: string): never => {
    throw new ZipError(message);
};
const view = (bytes: Uint8Array<ArrayBuffer>) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function zipPath(path: string, limits: ZipLimits = ZIP_LIMITS) {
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

export function checkedZipLimits(overrides: Partial<ZipLimits> = {}): ZipLimits {
    const limits = { ...ZIP_LIMITS, ...overrides };
    for (const key of Object.keys(ZIP_LIMITS) as (keyof ZipLimits)[]) {
        if (!Number.isSafeInteger(limits[key]) || limits[key] < 0 || limits[key] > ZIP_LIMITS[key])
            fail(`invalid ${key} limit; limits may only be lowered.`);
    }
    return limits;
}

function unixExtras(bytes: Uint8Array<ArrayBuffer>, central: boolean): Map<number, Uint8Array<ArrayBuffer>> {
    if (bytes.length > 64) fail("over-limit ZIP extra fields.");
    const result = new Map<number, Uint8Array<ArrayBuffer>>();
    for (let cursor = 0; cursor < bytes.length;) {
        if (cursor + 4 > bytes.length) fail("truncated ZIP extra field.");
        const id = view(bytes).getUint16(cursor, true);
        const size = view(bytes).getUint16(cursor + 2, true);
        cursor += 4;
        if (cursor + size > bytes.length || result.has(id)) fail("truncated or duplicate ZIP extra field.");
        const data = bytes.slice(cursor, cursor + size);
        if (id === 0x5455) {
            if (![1, 3].includes(data[0] ?? 0) || data.length !== (central || data[0] === 1 ? 5 : 9))
                fail("unsupported extended timestamp ZIP extra field.");
        } else if (id === 0x7875) {
            const uid = data[1] ?? 0;
            const gid = data[2 + uid] ?? 0;
            if (data[0] !== 1 || uid < 1 || uid > 4 || gid < 1 || gid > 4 || data.length !== 3 + uid + gid)
                fail("unsupported Unix UID/GID ZIP extra field.");
        } else fail("unsupported ZIP extra field.");
        result.set(id, data);
        cursor += size;
    }
    return result;
}
function compareExtras(central: Uint8Array<ArrayBuffer>, local: Uint8Array<ArrayBuffer>) {
    const a = unixExtras(central, true);
    const b = unixExtras(local, false);
    if (a.size !== b.size) fail("local and central ZIP extra fields disagree.");
    for (const [id, data] of a) {
        const other = b.get(id);
        const compared = id === 0x5455 ? data.subarray(0, 5) : data;
        if (!other || compared.some((byte, index) => byte !== other[index]))
            fail("local and central ZIP extra fields disagree.");
    }
}
async function headers(
    blob: Blob,
    limits: ZipLimits,
    signal: AbortSignal | undefined,
    policy: { unixExtras: boolean; comments: boolean },
): Promise<Header[]> {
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
    if (!policy.comments && footer.getUint16(end + 20, true)) fail("ZIP comments are unsupported.");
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
            (!policy.unixExtras && extraLength) ||
            (!policy.comments && commentLength) ||
            central.getUint16(cursor + 34, true) ||
            [size, compressed, local].includes(0xffffffff)
        )
            fail("only unencrypted stored/deflate ZIP32 without extra fields is supported.");
        if (
            !nameLength ||
            nameLength > limits.pathBytes + 1 ||
            cursor + 46 + nameLength + extraLength + commentLength > centralSize
        )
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
        zipPath(path, limits);
        const extraBytes = bytes.slice(cursor + 46 + nameLength, cursor + 46 + nameLength + extraLength);
        if (policy.unixExtras) unixExtras(extraBytes, true);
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
        result.push({
            path,
            directory,
            size,
            compressed,
            crc,
            method,
            flags,
            version,
            local,
            nameBytes,
            extraBytes,
            offset: 0,
        });
        cursor += 46 + nameLength + extraLength + commentLength;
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
            (!policy.unixExtras && local.getUint16(28, true))
        )
            fail("local and central headers disagree.");
        const name = await readArchiveRange(blob, entry.local + 30, entry.nameBytes.length, signal);
        if (name.some((byte, position) => byte !== entry.nameBytes[position]))
            fail("local and central names disagree.");
        const extra = await readArchiveRange(blob, entry.local + 30 + name.length, local.getUint16(28, true), signal);
        if (policy.unixExtras) compareExtras(entry.extraBytes, extra);
        entry.offset = entry.local + 30 + name.length + extra.length;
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

export async function openZip(
    blob: Blob,
    options: { signal?: AbortSignal; limits?: Partial<ZipLimits>; unixExtras?: boolean; comments?: boolean } = {},
) {
    const limits = checkedZipLimits(options.limits);
    const entries = await headers(blob, limits, options.signal, {
        unixExtras: options.unixExtras ?? false,
        comments: options.comments ?? false,
    });
    checkCaptureCancellation(options.signal);
    const sources = new Map<ZipMember, Header>();
    const members = Object.freeze(
        entries.map((entry) => {
            const member: ZipMember = Object.freeze({ path: entry.path, size: entry.size, directory: entry.directory });
            sources.set(member, entry);
            return member;
        }),
    );
    return Object.freeze({
        members,
        async read(member: ZipMember, readOptions: { signal?: AbortSignal; maxBytes?: number } = {}): Promise<Blob> {
            checkCaptureCancellation(readOptions.signal);
            const max = readOptions.maxBytes ?? limits.memberBytes;
            if (!Number.isSafeInteger(max) || max < 0 || max > limits.memberBytes)
                fail("invalid selected member limit.");
            const entry = sources.get(member);
            if (!entry) return fail("select a real member from this ZIP index.");
            if (entry.size > max) fail("selected member exceeds its byte limit.");
            return expand(blob, entry, readOptions.signal);
        },
    });
}
