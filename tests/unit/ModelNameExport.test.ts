import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelNameExportBytes, prepareModelNameExport } from "../../src/features/models/modelNameExport";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { memoryFile } from "./helpers/memoryStorage";

const profileId = POCKET_2_12_4.id;
const options = { filename: "model07.yml", profileId, name: "NameTest" };
const equalBytes = (a: Uint8Array, b: Uint8Array) => expect(Array.from(a)).toEqual(Array.from(b));
function fixture(path: string) {
    return readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4", path));
}
async function captured() {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Model",
        files: [memoryFile("model07.yml", [new Uint8Array(fixture("native/MODELS/model07.yml"))])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing model");
    return file;
}
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("restricted native model-name export core", () => {
    it.each(["native/MODELS/model07.yml", "companion/MODELS/model07.yml", "cases/unknown-field.yml"])(
        "changes only the existing name token in %s, retaining every unrelated byte and filename",
        (path) => {
            const original = fixture(path);
            const before = Buffer.from(original);
            const prepared = createModelNameExportBytes(original, options);
            const text = new TextDecoder().decode(original);
            const expected = text.replace(/(^[ \t]+name: )(?:"Trainer"|Trainer)(\r?)$/m, '$1"NameTest"$2');
            expect(expected).not.toBe(text);
            equalBytes(prepared.bytes, new TextEncoder().encode(expected));
            equalBytes(original, before);
            expect(prepared).toMatchObject({
                filename: "model07.yml",
                filenameIndex: 7,
                originalName: "Trainer",
                name: "NameTest",
                noOp: false,
            });
            expect(inspectNativeYaml(prepared.bytes, { profileId }).scalarText(["header", "name"])).toBe("NameTest");
        },
    );

    it("retains no-op bytes exactly, preserves filename case and accepts both index zero and the declared two-digit boundary", () => {
        const original = fixture("native/MODELS/model07.yml");
        for (const filename of ["model00.yml", "MODEL07.YML", "model99.yml"]) {
            const prepared = createModelNameExportBytes(original, { ...options, filename, name: "Trainer" });
            equalBytes(prepared.bytes, original);
            expect(prepared.noOp).toBe(true);
            expect(prepared.filename).toBe(filename);
        }
    });

    it("exports one atomic name/timer/Inputs command while preserving every other captured byte", () => {
        const original = Buffer.from(
            fixture("native/MODELS/model07.yml").toString() +
                "\r\ntimers:\r\n  0:\r\n    start: 0030\r\n    value: -7\r\n",
        );
        const edits = [
            { path: ["timers", 0, "start"], value: 90 },
            { path: ["expoData", 0, "srcRaw"], value: "Ele" },
            { path: ["expoData", 0, "weight"], value: 75 },
            { path: ["expoData", 0, "offset"], value: -10 },
            { path: ["expoData", 0, "swtch"], value: "SB0" },
            { path: ["expoData", 0, "flightModes"], value: "001000000" },
        ];
        const output = createModelNameExportBytes(original, { ...options, edits });
        const text = original.toString();
        const start = text.indexOf("expoData:");
        const expected =
            text.slice(0, start).replace('name: "Trainer"', 'name: "NameTest"') +
            text
                .slice(start)
                .replace('srcRaw: "Ail"', 'srcRaw: "Ele"')
                .replace("weight: 100", "weight: 75")
                .replace("offset: 0", "offset: -10")
                .replace('swtch: "NONE"', 'swtch: "SB0"')
                .replace("flightModes: 000000000", 'flightModes: "001000000"')
                .replace("start: 0030", "start: 90");
        equalBytes(output.bytes, new TextEncoder().encode(expected));
        expect(original.toString()).toBe(text);
        expect(() =>
            createModelNameExportBytes(original, {
                ...options,
                edits: [...edits, { path: ["expoData", 1, "weight"], value: 101 }],
            }),
        ).toThrow("within +/-100");
    });

    it.each(["model7.yml", "model100.yml", "model07.yaml", "../model07.yml", "RADIO/radio.yml"])(
        "refuses unsupported native identity %s without renaming or inventing a slot",
        (filename) =>
            expect(() =>
                createModelNameExportBytes(fixture("native/MODELS/model07.yml"), { ...options, filename }),
            ).toThrow("never invents"),
    );

    it.each(["TooLongModel", "caf\u00e9", "line\nbreak"])("rejects invalid name %s rather than truncating", (name) =>
        expect(() => createModelNameExportBytes(fixture("native/MODELS/model07.yml"), { ...options, name })).toThrow(),
    );

    it("enforces explicit supported model qualification and accepts the ten-character boundary without modifying RF data", () => {
        const original = fixture("native/MODELS/model07.yml");
        expect(() => createModelNameExportBytes(original, { ...options, profileId: "" })).toThrow(
            "qualified pinned model",
        );
        expect(() => createModelNameExportBytes(fixture("native/RADIO/radio.yml"), options)).toThrow(
            "qualified pinned model",
        );
        expect(() => createModelNameExportBytes(fixture("cases/unsupported-version.yml"), options)).toThrow(
            "qualified pinned model",
        );
        const prepared = createModelNameExportBytes(original, { ...options, name: "TenChars10" });
        expect(inspectNativeYaml(prepared.bytes, { profileId }).field(["header", "name"]).value).toBe("TenChars10");
    });

    it("prepares a raw immutable YAML blob with independent original/output digests, never a backup or Companion container", async () => {
        const file = await captured();
        const prepared = await prepareModelNameExport(file, options);
        const bytes = new Uint8Array(await readBlobBytes(prepared.blob));
        equalBytes(bytes, createModelNameExportBytes(fixture("native/MODELS/model07.yml"), options).bytes);
        expect(prepared.originalSha256).toBe(
            createHash("sha256").update(fixture("native/MODELS/model07.yml")).digest("hex"),
        );
        expect(prepared.outputSha256).toBe(createHash("sha256").update(bytes).digest("hex"));
        expect(prepared.blob.type).toBe("application/yaml");
        expect(prepared.filename).toBe(file.name);
        const noOp = await prepareModelNameExport(file, { profileId, name: "Trainer" });
        expect(noOp.outputSha256).toBe(noOp.originalSha256);
    });

    it("rejects incomplete or inconsistent captured metadata and never publishes an output on cancellation/read/hash failure", async () => {
        const file = await captured();
        await expect(prepareModelNameExport({ ...file, data: null }, options)).rejects.toThrow("captured model bytes");
        await expect(prepareModelNameExport({ ...file, size: 0 }, options)).rejects.toThrow("captured model bytes");
        await expect(prepareModelNameExport({ ...file, path: "MODELS/other.yml" }, options)).rejects.toThrow(
            "do not agree",
        );
        const abort = new AbortController();
        abort.abort();
        await expect(prepareModelNameExport(file, { ...options, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(() => {
            throw new Error("Captured read failed");
        });
        await expect(prepareModelNameExport(file, options)).rejects.toThrow("Captured read failed");
        vi.restoreAllMocks();
        vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("Hash failed"));
        await expect(prepareModelNameExport(file, options)).rejects.toThrow("Hash failed");
    });

    it("stops after the active digest when cancellation arrives during hashing", async () => {
        const file = await captured();
        const abort = new AbortController();
        const digest = crypto.subtle.digest.bind(crypto.subtle);
        const hashing = vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, bytes) => {
            const result = await digest(algorithm, bytes);
            abort.abort();
            return result;
        });
        await expect(prepareModelNameExport(file, { ...options, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        expect(hashing).toHaveBeenCalledOnce();
    });

    it("reports unavailable SHA-256 rather than returning an unverified export", async () => {
        const file = await captured();
        vi.stubGlobal("crypto", {});
        await expect(prepareModelNameExport(file, options)).rejects.toMatchObject({
            code: "model-export-unsupported",
        });
    });
});
