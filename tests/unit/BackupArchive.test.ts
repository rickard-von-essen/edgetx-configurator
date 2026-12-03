import { createHash, webcrypto } from "node:crypto";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateBackup } from "../../src/features/backups/archive";
import type { BackupLimits, BackupManifest } from "../../src/features/backups/archive";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function source() {
    const binary = memoryFile("custom.bin", [new Uint8Array([0, 255, 1, 128])]);
    const workspace = await captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("RADIO", [
                    { kind: "file", file: memoryFile("radio.yml", ["malformed: ["]) },
                    { kind: "file", file: memoryFile("unknown.dat", ["opaque\r\n"]) },
                ]),
            },
            {
                kind: "directory",
                directory: memoryDirectory("MODELS", [
                    { kind: "directory", directory: memoryDirectory("EMPTY", []) },
                    { kind: "file", file: memoryFile("notes.txt", ["test notes\n"]) },
                ]),
            },
            { kind: "directory", directory: memoryDirectory("SCRIPTS", [{ kind: "file", file: binary }]) },
            { kind: "file", file: memoryFile("empty.dat", []) },
            { kind: "file", file: memoryFile("manifest.json", ['{"original":true}']) },
            { kind: "file", file: memoryFile("edgetx.sdcard.version", ["2.12"]) },
        ]),
    });
    return { workspace, binary };
}

const options = { scope: "full", filename: "new-backup.zip", outsideSource: true } as const;

describe("lossless versioned backup export", () => {
    it("reopens every original file/directory and independently verifies every SHA-256 digest", async () => {
        const { workspace, binary } = await source();
        const liveRead = vi.spyOn(binary, "getBlob");
        const archive = await generateBackup(workspace, options);
        const payload = unzipSync(new Uint8Array(await readBlobBytes(archive.blob)));
        const manifest: BackupManifest = JSON.parse(new TextDecoder().decode(payload["manifest.json"]));

        expect(liveRead).not.toHaveBeenCalled();
        expect(manifest).toMatchObject({
            format: "edgetx-configurator-backup",
            formatVersion: 1,
            scope: "full",
            source: {
                coverage: "selected-directory-tree",
                hardwareIdentity: "unverified",
                contentValidation: "not-run",
            },
            profile: { level: "unknown", selectedProfileId: null },
            integrity: { algorithm: "SHA-256", authenticity: "unverified" },
            excludedEntries: [],
        });
        expect(Object.keys(payload).sort()).toEqual(
            [
                "manifest.json",
                "payload/",
                ...workspace.entries.map((entry) => `payload/${entry.path}${entry.kind === "directory" ? "/" : ""}`),
            ].sort(),
        );
        for (const entry of manifest.entries) {
            const bytes = payload[`payload/${entry.path}${entry.kind === "directory" ? "/" : ""}`];
            expect(bytes).toBeDefined();
            if (!bytes) throw new Error("Missing archived entry");
            if (entry.kind === "file") {
                const original = workspace.entries.find((item) => item.path === entry.path);
                if (original?.kind !== "file" || !original.data) throw new Error("Missing fixture bytes");
                expect(bytes).toEqual(new Uint8Array(await readBlobBytes(original.data)));
                expect(entry.size).toBe(bytes?.length);
                expect(entry.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
            } else {
                expect(bytes).toHaveLength(0);
            }
        }
        expect(new TextDecoder().decode(payload["payload/manifest.json"])).toBe('{"original":true}');
        expect(payload["payload/empty.dat"]).toHaveLength(0);
        expect(archive.manifest.payloadBytes).toBe(workspace.capturedBytes);
        expect(archive.blob.type).toBe("application/zip");
    });

    it("preserves unknown configuration bytes and records every excluded path outside the payload namespace", async () => {
        const { workspace } = await source();
        const archive = await generateBackup(workspace, { ...options, scope: "configuration" });
        const payload = unzipSync(new Uint8Array(await readBlobBytes(archive.blob)));
        expect(archive.manifest.excludedEntries.map((entry) => entry.path)).toEqual([
            "SCRIPTS",
            "SCRIPTS/custom.bin",
            "empty.dat",
            "manifest.json",
        ]);
        expect(payload["payload/RADIO/unknown.dat"]).toBeDefined();
        expect(payload["payload/MODELS/EMPTY/"]).toHaveLength(0);
        expect(payload["payload/SCRIPTS/custom.bin"]).toBeUndefined();
        expect(archive.manifest.entries.some((entry) => entry.path === "RADIO/radio.yml")).toBe(true);
    });

    it("does not publish a partial archive after cancellation", async () => {
        const { workspace } = await source();
        const controller = new AbortController();
        await expect(
            generateBackup(workspace, {
                ...options,
                signal: controller.signal,
                onProgress(progress) {
                    if (progress.payloadBytes) controller.abort();
                },
            }),
        ).rejects.toMatchObject({ kind: "cancelled" });
    });

    it("keeps local and central ZIP generation times consistent when generation spans clock boundaries", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
        try {
            const { workspace } = await source();
            const archive = await generateBackup(workspace, {
                ...options,
                onProgress() {
                    vi.setSystemTime(Date.now() + 5000);
                },
            });
            const bytes = await readBlobBytes(archive.blob);
            const view = new DataView(bytes);
            let central = view.getUint32(bytes.byteLength - 6, true);
            const count = view.getUint16(bytes.byteLength - 12, true);
            for (let index = 0; index < count; index++) {
                const local = view.getUint32(central + 42, true);
                expect(view.getUint32(local + 10, true)).toBe(view.getUint32(central + 12, true));
                central +=
                    46 +
                    view.getUint16(central + 28, true) +
                    view.getUint16(central + 30, true) +
                    view.getUint16(central + 32, true);
            }
        } finally {
            vi.useRealTimers();
        }
    });

    const bounds: [Partial<BackupLimits>, RegExp][] = [
        [{ maxTotalBytes: 1 }, /payload limit/],
        [{ maxEntries: 1 }, /entry or payload limit/],
        [{ maxFileBytes: 1 }, /File bytes/],
        [{ maxPathBytes: 8 }, /relative path/],
        [{ maxManifestBytes: 100 }, /metadata limit/],
        [{ maxArchiveBytes: 32 }, /output limit/],
    ];
    it.each(bounds)("rejects exceeded export bounds %j without producing a success result", async (limits, message) => {
        const { workspace } = await source();
        await expect(generateBackup(workspace, { ...options, limits })).rejects.toThrow(message);
    });

    it("blocks incomplete sources, known output-name collisions, and missing retention acknowledgement", async () => {
        const { workspace } = await source();
        await expect(generateBackup({ ...workspace, status: "incomplete" }, options)).rejects.toThrow("incomplete");
        await expect(generateBackup(workspace, { ...options, filename: "manifest.json" })).rejects.toThrow("Use .zip");
        const named = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [{ kind: "file", file: memoryFile("NEW-BACKUP.ZIP", []) }]),
        });
        await expect(generateBackup(named, options)).rejects.toThrow("matches a recorded source");
        await expect(generateBackup(workspace, { ...options, outsideSource: false })).rejects.toThrow(
            "outside the source",
        );
    });

    it("rejects unsafe or missing-parent paths rather than rebasing them", async () => {
        const workspace = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [{ kind: "file", file: memoryFile("file.dat", []) }]),
        });
        const entry = workspace.entries[0];
        if (!entry) throw new Error("Missing fixture entry");
        await expect(
            generateBackup({ ...workspace, entries: [{ ...entry, path: "../file.dat" }] }, options),
        ).rejects.toThrow("relative path");
        await expect(
            generateBackup({ ...workspace, entries: [{ ...entry, path: "missing/file.dat" }] }, options),
        ).rejects.toThrow("Missing or conflicting");
        await expect(
            generateBackup({ ...workspace, entries: [{ ...entry, path: "C:file.dat" }] }, options),
        ).rejects.toThrow("relative path");
    });

    it("reports unavailable hashing and byte-read failures explicitly", async () => {
        const { workspace } = await source();
        vi.stubGlobal("crypto", {});
        await expect(generateBackup(workspace, options)).rejects.toThrow("SHA-256 is unavailable");
        vi.stubGlobal("crypto", webcrypto);
        vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(() => {
            throw new Error("Read failed");
        });
        await expect(generateBackup(workspace, options)).rejects.toThrow("Read failed");
    });
});
