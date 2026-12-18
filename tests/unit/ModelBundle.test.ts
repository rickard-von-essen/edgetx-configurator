import { createHash, webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unzipSync } from "fflate";
import { prepareModelBundle } from "../../src/features/models/modelBundle";
import { notesBundlePath } from "../../src/features/models/modelNotes";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const model =
    "semver: 2.12.4\r\nheader:\r\n  name: Old Plane\r\ntimers:\r\n  0:\r\n    start: 0030\r\n    value: -7\r\nfuture: 00100\r\n";
const notes = "Original\r\n\\up <b>literal</b>\r\n";
const profileId = POCKET_2_12_4.id;
async function captured(extra: string[] = [], sourceModel = model) {
    const workspace = await captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("MODELS", [
                    { kind: "file", file: memoryFile("model07.yml", [sourceModel]) },
                    { kind: "file", file: memoryFile("Old_Plane.txt", [notes]) },
                    ...extra.map((name) => ({ kind: "file" as const, file: memoryFile(name, ["other"]) })),
                ]),
            },
        ]),
    });
    const file = workspace.entries.find((entry) => entry.name === "model07.yml");
    const source = workspace.entries.find((entry) => entry.name === "Old_Plane.txt");
    if (file?.kind !== "file" || source?.kind !== "file") throw new Error("Missing test source");
    return { workspace, file, source };
}
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("reviewed two-file model/notes bundle", () => {
    it("includes applied existing Inputs and selected notes together, never a partial model output", async () => {
        const original = new TextDecoder()
            .decode(modelApplyFixtureBytes("MODELS/model07.yml"))
            .replace('name: "Trainer"', 'name: "Old Plane"');
        const { workspace, file, source } = await captured([], original);
        const options = {
            profileId,
            name: "New Plane",
            edits: [
                { path: ["expoData", 0, "srcRaw"], value: "Ele" },
                { path: ["expoData", 0, "weight"], value: 75 },
            ],
            notes: { sourceId: source.id, text: "Changed\nnotes\n" },
        };
        const result = await prepareModelBundle(workspace, file, options);
        const members = unzipSync(new Uint8Array(await readBlobBytes(result.blob)));
        const start = original.indexOf("expoData:");
        expect(new TextDecoder().decode(members["MODELS/model07.yml"])).toBe(
            original.slice(0, start).replace('name: "Old Plane"', 'name: "New Plane"') +
                original.slice(start).replace('srcRaw: "Ail"', 'srcRaw: "Ele"').replace("weight: 100", "weight: 75"),
        );
        expect(new TextDecoder().decode(members["MODELS/New_Plane.txt"])).toBe("Changed\r\nnotes\r\n");
        await expect(
            prepareModelBundle(workspace, file, {
                ...options,
                edits: [{ path: ["expoData", 0, "weight"], value: 101 }],
            }),
        ).rejects.toThrow("within +/-100");
        expect(new TextDecoder().decode(await readBlobBytes(file.data!))).toBe(original);
        expect(new TextDecoder().decode(await readBlobBytes(source.data!))).toBe(notes);
    });

    it("reconstructs only permitted commands and selected text with exact paths, digests and no original mutation", async () => {
        const { workspace, file, source } = await captured();
        const result = await prepareModelBundle(workspace, file, {
            profileId,
            name: "New Plane",
            edits: [{ path: ["timers", 0, "start"], value: 60 }],
            notes: { sourceId: source.id, text: "Changed\n\\up <b>literal</b>\n" },
        });
        const bytes = new Uint8Array(await readBlobBytes(result.blob));
        const members = unzipSync(bytes);
        expect(Object.keys(members)).toEqual(["MODELS/model07.yml", "MODELS/New_Plane.txt"]);
        expect(new TextDecoder().decode(members["MODELS/model07.yml"])).toBe(
            model.replace("name: Old Plane", 'name: "New Plane"').replace("start: 0030", "start: 60"),
        );
        expect(new TextDecoder().decode(members["MODELS/New_Plane.txt"])).toBe("Changed\r\n\\up <b>literal</b>\r\n");
        expect(result.sha256).toBe(hash(bytes));
        expect(result.notesSha256).toBe(hash(members["MODELS/New_Plane.txt"]!));
        expect(result.model.outputSha256).toBe(hash(members["MODELS/model07.yml"]!));
        expect(new TextDecoder().decode(await readBlobBytes(file.data!))).toBe(model);
        expect(new TextDecoder().decode(await readBlobBytes(source.data!))).toBe(notes);
    });

    it("preserves explicitly chosen ambiguous original notes and exact no-op bytes without choosing a lookup priority", async () => {
        const { workspace, file, source } = await captured(["Old Plane.txt"]);
        const result = await prepareModelBundle(workspace, file, {
            profileId,
            name: "Old Plane",
            edits: [],
            notes: { sourceId: source.id, text: notes.replaceAll("\r\n", "\n") },
        });
        const members = unzipSync(new Uint8Array(await readBlobBytes(result.blob)));
        expect(new TextDecoder().decode(members["MODELS/Old_Plane.txt"])).toBe(notes);
        expect(new TextDecoder().decode(members["MODELS/model07.yml"])).toBe(model);
    });

    it.each(["New_Plane.txt", "NEW_PLANE.TXT", "New Plane.txt"])("blocks captured target/alias %s", async (name) => {
        const { workspace, file, source } = await captured([name]);
        await expect(
            prepareModelBundle(workspace, file, {
                profileId,
                name: "New Plane",
                edits: [],
                notes: { sourceId: source.id, text: "Do not overwrite" },
            }),
        ).rejects.toThrow("Association copy is blocked");
    });

    it("creates an explicitly empty new file but rejects localized defaults, nonportable names and arbitrary source IDs", async () => {
        const { workspace, file } = await captured();
        const result = await prepareModelBundle(workspace, file, {
            profileId,
            name: "New Plane",
            edits: [],
            notes: { sourceId: undefined, text: "" },
        });
        const members = unzipSync(new Uint8Array(await readBlobBytes(result.blob)));
        expect(members["MODELS/New_Plane.txt"]?.length).toBe(0);
        expect(() => notesBundlePath(workspace, "Old Plane", "", { sourceId: undefined, text: "" })).toThrow(
            "localized",
        );
        expect(() => notesBundlePath(workspace, "Old Plane", "CON", { sourceId: undefined, text: "" })).toThrow(
            "portable",
        );
        await expect(
            prepareModelBundle(workspace, file, {
                profileId,
                name: "New Plane",
                edits: [],
                notes: { sourceId: file.id, text: "" },
            }),
        ).rejects.toThrow("explicit original-name notes source");
    });

    it("rejects cancellation, missing capture, unsupported notes, non-editor commands and hash failure without publishing a ZIP", async () => {
        const { workspace, file, source } = await captured();
        const options = { profileId, name: "New Plane", edits: [], notes: { sourceId: source.id, text: "" } };
        const abort = new AbortController();
        abort.abort();
        await expect(prepareModelBundle(workspace, file, { ...options, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        await expect(prepareModelBundle({ ...workspace, entries: [] }, file, options)).rejects.toThrow("not in this");
        await expect(
            prepareModelBundle(workspace, file, { ...options, edits: [{ path: ["timers", 0, "value"], value: 0 }] }),
        ).rejects.toThrow("never runtime");
        const broken = { ...source, data: null };
        await expect(
            prepareModelBundle(
                { ...workspace, entries: workspace.entries.map((entry) => (entry === source ? broken : entry)) },
                file,
                options,
            ),
        ).rejects.toThrow("not complete");
        await expect(
            prepareModelBundle(workspace, file, { ...options, notes: { sourceId: source.id, text: "x".repeat(2049) } }),
        ).rejects.toThrow("2048-byte");
        vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("Hash failure"));
        await expect(prepareModelBundle(workspace, file, options)).rejects.toThrow("Hash failure");
    });
});
