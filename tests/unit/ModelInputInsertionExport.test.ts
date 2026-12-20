import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import {
    createInputInsertionExportBytes,
    prepareInputInsertionExport,
} from "../../src/features/models/modelInputInsertionExport";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { memoryFile } from "./helpers/memoryStorage";
import { readBlobBytes } from "../../src/services/storage/snapshot";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const profileId = POCKET_2_12_4.id;
const original = () => modelApplyFixtureBytes("MODELS/model07.yml");
function configuration() {
    const draft = createInputInsertionDraft(original(), { profileId });
    draft.append(3, "Ail");
    draft.append(0, "Ele");
    draft.append(0, "Thr");
    return { draft, profileId, filename: "model07.yml", plan: draft.plan() };
}
describe("source-reconstructed complete insertion output", () => {
    it("includes every final insertion and retains originals, name, filename and capture", async () => {
        const { draft, ...options } = configuration();
        const result = createInputInsertionExportBytes(original(), options);
        expect(Array.from(result.bytes)).toEqual(Array.from(draft.draftBytes()));
        expect(result).toMatchObject({
            originalName: "Trainer",
            name: "Trainer",
            filename: "model07.yml",
            filenameIndex: 7,
            noOp: false,
        });
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Insertions",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const prepared = await prepareInputInsertionExport(file, options);
        expect(Array.from(new Uint8Array(await readBlobBytes(prepared.blob)))).toEqual(Array.from(draft.draftBytes()));
        expect(Array.from(new Uint8Array(await readBlobBytes(file.data!)))).toEqual(Array.from(original()));
        expect(prepared.outputSha256).not.toBe(prepared.originalSha256);
    });
    it("keeps no-op byte-exact and rejects stale source, unsupported filename/profile and forged insertions", () => {
        const options = configuration();
        options.draft.reset();
        const result = createInputInsertionExportBytes(original(), { ...options, plan: options.draft.plan() });
        expect(result.noOp).toBe(true);
        expect(Array.from(result.bytes)).toEqual(Array.from(original()));
        const changed = new TextEncoder().encode(new TextDecoder().decode(original()).replace("Trainer", "Changed"));
        expect(() => createInputInsertionExportBytes(changed, options)).toThrow("exact captured original");
        expect(() => createInputInsertionExportBytes(original(), { ...options, filename: "model7.yml" })).toThrow(
            "existing",
        );
        expect(() => createInputInsertionExportBytes(original(), { ...options, profileId: "" })).toThrow("qualified");
        expect(() =>
            createInputInsertionExportBytes(original(), {
                ...options,
                plan: { ...options.plan, insertions: [{ channel: 4, source: "Ele" }] },
            }),
        ).toThrow("captured");
        expect(() =>
            createInputInsertionExportBytes(original(), {
                ...options,
                plan: { ...options.plan, insertions: [{ channel: 0, source: "NONE" }] },
            }),
        ).toThrow("qualified Inputs source");
    });
    it("surfaces capture, cancellation and digest failures without replacement output", async () => {
        const options = configuration();
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Insertions",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const abort = new AbortController();
        abort.abort();
        await expect(prepareInputInsertionExport(file, { ...options, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        await expect(prepareInputInsertionExport({ ...file, data: null }, options)).rejects.toThrow("captured");
        vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("Hash failed"));
        await expect(prepareInputInsertionExport(file, options)).rejects.toThrow("Hash failed");
    });
});
