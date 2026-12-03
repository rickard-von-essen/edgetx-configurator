import { createHash, webcrypto } from "node:crypto";
import { Zip, ZipPassThrough, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectBackup } from "../../src/features/backups/inspection";
import { generateBackup, BACKUP_LIMITS } from "../../src/features/backups/archive";
import type { BackupLimits } from "../../src/features/backups/archive";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const encoder = new TextEncoder();
const binary = new Uint8Array([0, 255, 13, 10, 128]);

function fixture() {
    const manifest = {
        format: "edgetx-configurator-backup",
        formatVersion: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        generator: { name: "test", version: "1.0.0" },
        scope: "full",
        source: {
            kind: "directory",
            name: "SD",
            coverage: "selected-directory-tree",
            captureStartedAt: "2026-01-01T00:00:00.000Z",
            captureFinishedAt: "2026-01-01T00:00:00.000Z",
            contentValidation: "not-run",
            hardwareIdentity: "unverified",
        },
        profile: {
            level: "unknown",
            message: "Untrusted archived text",
            hardwareIdentity: "unverified",
            selectedProfileId: null,
        },
        integrity: { algorithm: "SHA-256", authenticity: "unverified" },
        payloadBytes: binary.length,
        entries: [
            { kind: "directory", path: "EMPTY" },
            { kind: "file", path: "zero", size: 0, sha256: createHash("sha256").update("").digest("hex") },
            {
                kind: "file",
                path: "raw.bin",
                size: binary.length,
                sha256: createHash("sha256").update(binary).digest("hex"),
            },
        ],
        excludedEntries: [],
    };
    const files: Record<string, Uint8Array> = {
        "payload/": new Uint8Array(),
        "payload/EMPTY/": new Uint8Array(),
        "payload/zero": new Uint8Array(),
        "payload/raw.bin": binary,
        "manifest.json": encoder.encode(JSON.stringify(manifest)),
    };
    return { manifest, files };
}
function pack(files: Record<string, Uint8Array>) {
    return zipSync(files, { level: 0 });
}
function blob(bytes: Uint8Array) {
    return new Blob([new Uint8Array(bytes)]);
}
function changedManifest(change: (manifest: ReturnType<typeof fixture>["manifest"]) => void) {
    const { manifest, files } = fixture();
    change(manifest);
    files["manifest.json"] = encoder.encode(JSON.stringify(manifest));
    return blob(pack(files));
}
function centralOffsets(bytes: Uint8Array): number[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let cursor = view.getUint32(bytes.length - 6, true);
    const count = view.getUint16(bytes.length - 12, true);
    const offsets: number[] = [];
    for (let index = 0; index < count; index++) {
        offsets.push(cursor);
        cursor +=
            46 +
            view.getUint16(cursor + 28, true) +
            view.getUint16(cursor + 30, true) +
            view.getUint16(cursor + 32, true);
    }
    return offsets;
}

describe("bounded read-only Configurator backup inspection", () => {
    it("round-trips the actual B02 exporter without altering raw bytes, unknown content or empty directories", async () => {
        const workspace = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                {
                    kind: "directory",
                    directory: memoryDirectory("MODELS", [
                        { kind: "directory", directory: memoryDirectory("EMPTY", []) },
                        { kind: "file", file: memoryFile("notes-\u00e5.txt", ["notes\r\n"]) },
                    ]),
                },
                { kind: "file", file: memoryFile("manifest.json", ["malformed: ["]) },
                { kind: "file", file: memoryFile("raw.bin", [binary]) },
            ]),
        });
        for (const scope of ["full", "configuration"] as const) {
            const generated = await generateBackup(workspace, { scope, filename: "backup.zip", outsideSource: true });
            const result = await inspectBackup(generated.blob);
            expect(result.manifest).toEqual(generated.manifest);
            expect(result.integrity).toBe("verified");
            expect(result.authenticity).toBe("unverified");
            expect(result.entries).toHaveLength(generated.manifest.entries.length);
            for (const { entry, data } of result.entries) {
                if (entry.kind === "directory") expect(data).toBeNull();
                else {
                    if (!data) throw new Error("Missing verified payload");
                    expect(
                        createHash("sha256")
                            .update(new Uint8Array(await readBlobBytes(data)))
                            .digest("hex"),
                    ).toBe(entry.sha256);
                }
            }
            expect(Object.isFrozen(result.manifest.entries)).toBe(true);
        }
    });

    it("rejects a changed payload even when the attacker recomputes its ZIP CRC", async () => {
        const { files } = fixture();
        files["payload/raw.bin"] = new Uint8Array([1, 2, 3, 4, 5]);
        await expect(inspectBackup(blob(pack(files)))).rejects.toThrow("SHA-256");
    });

    it("accepts legacy B02 generation-time differences without treating ZIP timestamps as payload integrity", async () => {
        const bytes = pack(fixture().files);
        const central = centralOffsets(bytes)[0]!;
        const view = new DataView(bytes.buffer);
        view.setUint32(central + 12, view.getUint32(central + 12, true) ^ 1, true);
        expect((await inspectBackup(blob(bytes))).integrity).toBe("verified");
    });

    it("rejects ZIP checksum corruption, truncation and trailing bytes", async () => {
        const bytes = pack(fixture().files);
        const corrupt = new Uint8Array(bytes);
        const central = centralOffsets(corrupt);
        const view = new DataView(corrupt.buffer);
        const fileCentral = central[3]!;
        const local = view.getUint32(fileCentral + 42, true);
        corrupt[local + 30 + view.getUint16(local + 26, true)] ^= 1;
        await expect(inspectBackup(blob(corrupt))).rejects.toThrow("checksum");
        await expect(inspectBackup(blob(bytes.slice(0, -1)))).rejects.toThrow("end record");
        await expect(inspectBackup(new Blob([new Uint8Array(bytes), new Uint8Array([1])]))).rejects.toThrow(
            "end record",
        );
    });

    it.each(["../escape", "/absolute", "C:/escape", "note:stream", "bad\\path"])(
        "rejects unsafe ZIP paths %s",
        async (path) => {
            const { files } = fixture();
            files[`payload/${path}`] = new Uint8Array();
            await expect(inspectBackup(blob(pack(files)))).rejects.toThrow("path");
        },
    );

    it.each(["payload/RAW.BIN", "payload/raw.bin/", "payload/\u00e5", "payload/a\u030a"])(
        "rejects case, type or Unicode path aliases %s",
        async (name) => {
            const { files } = fixture();
            files["payload/\u00e5"] = new Uint8Array();
            const chunks: Blob[] = [];
            const zip = new Zip((error, bytes) => {
                if (error) throw error;
                chunks.push(new Blob([bytes]));
            });
            for (const [path, data] of [...Object.entries(files), [name, new Uint8Array()] as const]) {
                const file = new ZipPassThrough(path);
                zip.add(file);
                file.push(data, true);
            }
            zip.end();
            await expect(inspectBackup(new Blob(chunks))).rejects.toThrow("collision");
        },
    );

    it("requires exact manifest membership, original parent paths, sizes and nonoverlapping scope/exclusions", async () => {
        const { files } = fixture();
        files["payload/unlisted"] = new Uint8Array();
        await expect(inspectBackup(blob(pack(files)))).rejects.toThrow("inventory");
        await expect(
            inspectBackup(
                changedManifest((manifest) => {
                    manifest.entries[2]!.path = "missing/file";
                }),
            ),
        ).rejects.toThrow("parent");
        await expect(
            inspectBackup(
                changedManifest((manifest) => {
                    manifest.entries[2]!.size = 4;
                    manifest.payloadBytes = 4;
                }),
            ),
        ).rejects.toThrow("size");
        await expect(
            inspectBackup(
                changedManifest((manifest) => {
                    manifest.payloadBytes++;
                }),
            ),
        ).rejects.toThrow("payload size");
        await expect(
            inspectBackup(
                changedManifest((manifest) => {
                    manifest.scope = "configuration";
                }),
            ),
        ).rejects.toThrow("scope");
        await expect(
            inspectBackup(
                changedManifest((manifest) => {
                    manifest.entries[2]!.path = "ZERO";
                }),
            ),
        ).rejects.toThrow("aliased");
    });

    it("rejects duplicate JSON keys, escaped aliases, deeply nested metadata and unknown schema/version", async () => {
        const { files } = fixture();
        const original = new TextDecoder().decode(files["manifest.json"]);
        for (const duplicate of ['"scope":"configuration",', '"sco\\u0070e":"full",']) {
            files["manifest.json"] = encoder.encode(original.replace('{"format"', `{${duplicate}"format"`));
            await expect(inspectBackup(blob(pack(files)))).rejects.toThrow("duplicate JSON");
        }
        files["manifest.json"] = encoder.encode("[".repeat(15) + "0" + "]".repeat(15));
        await expect(inspectBackup(blob(pack(files)))).rejects.toMatchObject({ kind: "limit" });
        await expect(
            inspectBackup(
                changedManifest((manifest) => {
                    manifest.formatVersion = 2;
                }),
            ),
        ).rejects.toMatchObject({ kind: "unsupported" });
        files["manifest.json"] = encoder.encode(original.replace('{"format"', '{"futureOption":true,"format"'));
        await expect(inspectBackup(blob(pack(files)))).rejects.toMatchObject({ kind: "unsupported" });
    });

    it("does not mistake a Companion document or arbitrary ZIP for a Configurator backup", async () => {
        await expect(
            inspectBackup(
                blob(
                    zipSync({ "RADIO/radio.yml": encoder.encode("radio"), "MODELS/model01.yml": binary }, { level: 0 }),
                ),
            ),
        ).rejects.toMatchObject({ kind: "invalid" });
        await expect(inspectBackup(blob(zipSync({ "radio.yml": binary }, { level: 0 })))).rejects.toThrow("namespace");
        await expect(
            inspectBackup(
                changedManifest((manifest) => {
                    manifest.format = "something-else";
                }),
            ),
        ).rejects.toMatchObject({ kind: "not-backup" });
    });

    it("rejects compressed content before expansion, ZIP64/encryption, links and mismatched local headers", async () => {
        await expect(inspectBackup(blob(zipSync(fixture().files, { level: 6 })))).rejects.toMatchObject({
            kind: "unsupported",
        });
        const changes: [number, number, number][] = [
            [6, 2, 45],
            [8, 2, 1],
            [38, 4, 0xa0000000],
            [42, 4, 1],
        ];
        for (const [field, width, value] of changes) {
            const bytes = pack(fixture().files);
            const central = centralOffsets(bytes)[0]!;
            const view = new DataView(bytes.buffer);
            if (width === 2) view.setUint16(central + field, value, true);
            else view.setUint32(central + field, value, true);
            await expect(inspectBackup(blob(bytes))).rejects.toBeInstanceOf(Error);
        }
        const bytes = pack(fixture().files);
        bytes[30] ^= 1;
        await expect(inspectBackup(blob(bytes))).rejects.toThrow("names disagree");
    });

    it.each([
        { maxArchiveBytes: 16 },
        { maxManifestBytes: 32 },
        { maxEntries: 1 },
        { maxFileBytes: 1 },
        { maxTotalBytes: 1 },
        { maxPathBytes: 1 },
    ] satisfies Partial<BackupLimits>[])("rejects limits %j before publishing any preview", async (limits) => {
        await expect(inspectBackup(blob(pack(fixture().files)), { limits })).rejects.toBeInstanceOf(Error);
    });

    it("rejects oversized declared payloads before reading file data and leaves no partial result on cancellation", async () => {
        const bytes = pack(fixture().files);
        const central = centralOffsets(bytes)[3]!;
        const view = new DataView(bytes.buffer);
        view.setUint32(central + 20, BACKUP_LIMITS.maxFileBytes + 1, true);
        view.setUint32(central + 24, BACKUP_LIMITS.maxFileBytes + 1, true);
        await expect(inspectBackup(blob(bytes))).rejects.toMatchObject({ kind: "limit" });
        const controller = new AbortController();
        await expect(
            inspectBackup(blob(pack(fixture().files)), {
                signal: controller.signal,
                onProgress() {
                    controller.abort();
                },
            }),
        ).rejects.toMatchObject({ kind: "cancelled" });
    });

    it("reports unavailable SHA-256 and source byte-read failures", async () => {
        vi.stubGlobal("crypto", {});
        await expect(inspectBackup(blob(pack(fixture().files)))).rejects.toMatchObject({ kind: "unsupported" });
        vi.stubGlobal("crypto", webcrypto);
        vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(() => {
            throw new Error("Source disappeared");
        });
        await expect(inspectBackup(blob(pack(fixture().files)))).rejects.toThrow("Source disappeared");
    });
});
