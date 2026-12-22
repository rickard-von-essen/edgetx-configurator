import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";
import {
    createMixWorkbenchExportBytes,
    prepareMixWorkbenchExport,
} from "../../src/features/models/modelMixWorkbenchExport";
import { createMixExportBytes, prepareMixExport } from "../../src/features/models/modelMixExport";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { memoryFile } from "./helpers/memoryStorage";
import { readBlobBytes } from "../../src/services/storage/snapshot";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const profileId = "pocket-elrs-2.12.4";
const original = () => modelApplyFixtureBytes("MODELS/model07.yml");
function configuration() {
    const draft = createMixDraft(original(), { profileId, historyLimit: 1 });
    draft.apply([{ path: ["mixData", 0, "weight"], value: 75 }]);
    draft.apply([{ path: ["mixData", 1, "mltpx"], value: "MUL" }]);
    return { draft, profileId, filename: "model07.yml", plan: draft.plan() };
}
describe("complete source-bound Mixes native output", () => {
    it("exports every ordered origin channel trim and timing value and preserves exact no-op and empty deletion", async () => {
        const draft = createMixWorkbench(original(), { profileId });
        const options = { profileId, filename: "model07.yml", plan: draft.plan() };
        expect(createMixWorkbenchExportBytes(original(), options).noOp).toBe(true);
        draft.setTrim(0, 1);
        draft.setTiming(0, "delay", { precision: 1, up: 250, down: 1 });
        draft.duplicate(0);
        draft.assign(4, 31, "move");
        draft.remove(1);
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Mixes",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const result = await prepareMixWorkbenchExport(file, { profileId, plan: draft.plan() });
        expect(result).toMatchObject({ filename: "model07.yml", filenameIndex: 7, name: "Trainer", noOp: false });
        expect(Array.from(new Uint8Array(await readBlobBytes(result.blob)))).toEqual(Array.from(draft.draftBytes()));
        expect(result.outputSha256).not.toBe(result.originalSha256);
        for (const row of draft.state().rows) draft.remove(row.id);
        expect(Array.from(createMixWorkbenchExportBytes(original(), { ...options, plan: draft.plan() }).bytes)).toEqual(
            Array.from(draft.draftBytes()),
        );
        const abort = new AbortController();
        abort.abort();
        await expect(
            prepareMixWorkbenchExport(file, { profileId, plan: draft.plan(), signal: abort.signal }),
        ).rejects.toMatchObject({ kind: "cancelled" });
        await expect(
            prepareMixWorkbenchExport({ ...file, data: null }, { profileId, plan: draft.plan() }),
        ).rejects.toThrow("captured");
        expect(() => createMixWorkbenchExportBytes(original(), { ...options, filename: "model7.yml" })).toThrow(
            "existing",
        );
        expect(() => createMixWorkbenchExportBytes(original(), { ...options, profileId: "" })).toThrow(
            "Explicit Pocket",
        );
        const stale = { ...options.plan, originalBytes: new Uint8Array(options.plan.originalBytes) };
        stale.originalBytes[0] = 0;
        expect(() => createMixWorkbenchExportBytes(original(), { ...options, plan: stale })).toThrow(
            "exact captured original",
        );
        expect(() => Reflect.apply(createMixWorkbenchExportBytes, undefined, [original(), configuration()])).toThrow();
        expect(Array.from(new Uint8Array(await readBlobBytes(file.data!)))).toEqual(Array.from(original()));
    });
    it("includes every final field across discarded history and preserves source name filename and unowned bytes", async () => {
        const { draft, ...options } = configuration();
        const result = createMixExportBytes(original(), options);
        expect(Array.from(result.bytes)).toEqual(Array.from(draft.draftBytes()));
        expect(result).toMatchObject({
            filename: "model07.yml",
            filenameIndex: 7,
            name: "Trainer",
            originalName: "Trainer",
            noOp: false,
        });
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Mixes",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const prepared = await prepareMixExport(file, options);
        expect(Array.from(new Uint8Array(await readBlobBytes(prepared.blob)))).toEqual(Array.from(draft.draftBytes()));
        expect(Array.from(new Uint8Array(await readBlobBytes(file.data!)))).toEqual(Array.from(original()));
        expect(prepared.outputSha256).not.toBe(prepared.originalSha256);
    });
    it("retains exact no-op spelling and rejects foreign certificates invalid fields and unsupported filenames or profiles", () => {
        const { draft, ...options } = configuration();
        draft.reset();
        const noOp = createMixExportBytes(original(), { ...options, plan: draft.plan() });
        expect(noOp.noOp).toBe(true);
        expect(Array.from(noOp.bytes)).toEqual(Array.from(original()));
        const changed = new TextEncoder().encode(new TextDecoder().decode(original()).replace("Trainer", "Changed"));
        expect(() => createMixExportBytes(changed, options)).toThrow("exact captured original");
        expect(() => createMixExportBytes(original(), { ...options, filename: "model7.yml" })).toThrow("existing");
        expect(() => createMixExportBytes(original(), { ...options, profileId: "" })).toThrow("qualified");
        for (const edit of [
            { path: ["header", "name"], value: "Changed" },
            { path: ["mixData", 0, "destCh"], value: 1 },
            { path: ["mixData", 0, "weight"], value: 501 },
        ])
            expect(() =>
                createMixExportBytes(original(), { ...options, plan: { ...options.plan, edits: [edit] } }),
            ).toThrow();
    });
    it("surfaces capture path cancellation and digest failures", async () => {
        const options = configuration();
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Mixes",
            files: [memoryFile("model07.yml", [original()])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing source");
        const abort = new AbortController();
        abort.abort();
        await expect(prepareMixExport(file, { ...options, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        await expect(prepareMixExport({ ...file, data: null }, options)).rejects.toThrow("captured");
        await expect(prepareMixExport({ ...file, name: "model08.yml" }, options)).rejects.toThrow("path and filename");
        vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("Hash failed"));
        await expect(prepareMixExport(file, options)).rejects.toThrow("Hash failed");
    });
});
