import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { createInputLineExportBytes, prepareInputLineExport } from "../../src/features/models/modelInputLineExport";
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
const options = () => {
    const draft = createInputLineDraft(original(), { profileId });
    draft.duplicate(0);
    return { draft, profileId, filename: "model07.yml", plan: draft.plan() };
};
describe("source-reconstructed same-channel native output", () => {
    it("exports captured-target channel assignments without omitting the move or changing any other captured bytes", () => {
        const { draft, ...configuration } = options();
        draft.moveToChannel(draft.state().rows[1]!.id, 1);
        const result = createInputLineExportBytes(original(), { ...configuration, plan: draft.plan() });
        expect(Array.from(result.bytes)).toEqual(Array.from(draft.draftBytes()));
        expect(result.noOp).toBe(false);
        expect(result.name).toBe("Trainer");
        expect(draft.plan().channels).toEqual([0, 1, 1, 2, 3]);
        expect(() =>
            createInputLineExportBytes(original(), {
                ...configuration,
                plan: { ...draft.plan(), channels: [0, 1, 0, 2, 3] },
            }),
        ).toThrow("channel order");
    });
    it("includes all structural changes with exact model bytes, unchanged name/filename and original capture", async () => {
        const { draft, ...configuration } = options();
        const result = createInputLineExportBytes(original(), configuration);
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
            name: "Source",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const prepared = await prepareInputLineExport(file, configuration);
        expect(new Uint8Array(await readBlobBytes(prepared.blob))).toEqual(draft.draftBytes());
        expect(new Uint8Array(await readBlobBytes(file.data!))).toEqual(original());
        expect(prepared.outputSha256).not.toBe(prepared.originalSha256);
    });
    it("retains exact no-op bytes and rejects stale source, unsupported filename/profile or forged origin plans", () => {
        const configuration = options();
        configuration.draft.remove(configuration.draft.state().rows[1]!.id);
        const result = createInputLineExportBytes(original(), { ...configuration, plan: configuration.draft.plan() });
        expect(result.noOp).toBe(true);
        expect(Array.from(result.bytes)).toEqual(Array.from(original()));
        const changed = new TextEncoder().encode(new TextDecoder().decode(original()).replace("Trainer", "Changed"));
        expect(() => createInputLineExportBytes(changed, configuration)).toThrow("exact captured original");
        expect(() => createInputLineExportBytes(original(), { ...configuration, filename: "model7.yml" })).toThrow(
            "existing",
        );
        expect(() => createInputLineExportBytes(original(), { ...configuration, profileId: "" })).toThrow("qualified");
        expect(() =>
            createInputLineExportBytes(original(), { ...configuration, plan: { ...configuration.plan, origins: [0] } }),
        ).toThrow("last line");
    });
    it("surfaces capture/cancellation/hash failures without publishing replacement data", async () => {
        const configuration = options();
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Source",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const abort = new AbortController();
        abort.abort();
        await expect(prepareInputLineExport(file, { ...configuration, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        await expect(prepareInputLineExport({ ...file, data: null }, configuration)).rejects.toThrow("captured");
        vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("Hash failed"));
        await expect(prepareInputLineExport(file, configuration)).rejects.toThrow("Hash failed");
    });
});
