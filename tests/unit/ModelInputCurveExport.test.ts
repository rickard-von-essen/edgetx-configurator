import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
import { createInputCurveExportBytes, prepareInputCurveExport } from "../../src/features/models/modelInputCurveExport";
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
    const draft = createInputCurveDraft(original(), { profileId });
    draft.set(0, { type: 2, value: 3 });
    draft.set(1, { type: 0, value: -30 });
    return { draft, profileId, filename: "model07.yml", plan: draft.plan() };
}
describe("source-reconstructed existing curve output", () => {
    it("includes all final curve pairs and preserves names/filename/original captured bytes", async () => {
        const { draft, ...options } = configuration();
        const result = createInputCurveExportBytes(original(), options);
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
            name: "Curves",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const prepared = await prepareInputCurveExport(file, options);
        expect(Array.from(new Uint8Array(await readBlobBytes(prepared.blob)))).toEqual(Array.from(draft.draftBytes()));
        expect(Array.from(new Uint8Array(await readBlobBytes(file.data!)))).toEqual(Array.from(original()));
        expect(prepared.outputSha256).not.toBe(prepared.originalSha256);
    });
    it("retains exact no-op bytes and rejects stale source, unsupported filename/profile and forged plans", () => {
        const options = configuration();
        options.draft.reset();
        const result = createInputCurveExportBytes(original(), { ...options, plan: options.draft.plan() });
        expect(result.noOp).toBe(true);
        expect(Array.from(result.bytes)).toEqual(Array.from(original()));
        const changed = new TextEncoder().encode(new TextDecoder().decode(original()).replace("Trainer", "Changed"));
        expect(() => createInputCurveExportBytes(changed, options)).toThrow("exact captured original");
        expect(() => createInputCurveExportBytes(original(), { ...options, filename: "model7.yml" })).toThrow(
            "existing",
        );
        expect(() => createInputCurveExportBytes(original(), { ...options, profileId: "" })).toThrow("qualified");
        expect(() =>
            createInputCurveExportBytes(original(), {
                ...options,
                plan: { ...options.plan, changes: [{ index: 0, type: 3, value: 1 }] },
            }),
        ).toThrow("explicit");
    });
    it("surfaces capture/cancellation/hash failures without publishing replacement data", async () => {
        const options = configuration();
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Curves",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const abort = new AbortController();
        abort.abort();
        await expect(prepareInputCurveExport(file, { ...options, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        await expect(prepareInputCurveExport({ ...file, data: null }, options)).rejects.toThrow("captured");
        vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("Hash failed"));
        await expect(prepareInputCurveExport(file, options)).rejects.toThrow("Hash failed");
    });
});
