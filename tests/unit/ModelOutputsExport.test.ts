import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelOutputsDraft } from "../../src/features/models/modelOutputs";
import { createOutputsExportBytes, prepareOutputsExport } from "../../src/features/models/modelOutputsExport";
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
const equalBytes = (left: Uint8Array, right: Uint8Array) => expect(Array.from(left)).toEqual(Array.from(right));

function configuration() {
    const draft = createModelOutputsDraft(original(), { profileId });
    draft.materialize(0);
    draft.update(0, { name: "C04", offset: 37, ppmCenter: 17, revert: 1, symetrical: 1 });
    draft.materialize(31);
    draft.update(31, { name: "LAST", offset: 1 });
    draft.apply({
        extendedLimits: 1,
        rows: [
            { kind: "update", channel: 0, values: { min: -500, max: 500 } },
            { kind: "update", channel: 31, values: { min: -250, max: 300 } },
        ],
    });
    return { draft, profileId, filename: "model07.yml", plan: draft.plan() };
}

async function capture() {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Outputs",
        files: [memoryFile("model07.yml", [original()])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing source");
    return file;
}

describe("complete source-bound Outputs native export", () => {
    it("reconstructs every final materialized channel and global flag after history eviction without changing the model name", () => {
        const { draft, ...options } = configuration();
        for (let index = 0; index < 105; index++) draft.update(0, { offset: index });
        expect(draft.state().discardedUndoSteps).toBeGreaterThan(0);
        const result = createOutputsExportBytes(original(), { ...options, plan: draft.plan() });
        equalBytes(result.bytes, draft.draftBytes());
        expect(result).toMatchObject({
            filename: "model07.yml",
            filenameIndex: 7,
            originalName: "Trainer",
            name: "Trainer",
            noOp: false,
        });
        expect(draft.plan().changes.map((change) => change.channel)).toEqual([0, 31]);
        expect(draft.plan().extendedLimits).toBe(1);
        equalBytes(
            createOutputsExportBytes(original(), { ...options, plan: draft.plan() }).bytes,
            createModelOutputsDraft(original(), { profileId }).project(draft.plan()),
        );
    });

    it("retains exact no-op bytes and rejects stale source profiles filenames and replacement-shaped plans", () => {
        const { draft, ...options } = configuration();
        draft.reset();
        const result = createOutputsExportBytes(original(), { ...options, plan: draft.plan() });
        expect(result.noOp).toBe(true);
        equalBytes(result.bytes, original());
        result.bytes[0] = 0;
        equalBytes(draft.draftBytes(), original());
        const stale = configuration().plan;
        stale.originalBytes[0] = 0;
        expect(() => createOutputsExportBytes(original(), { ...options, plan: stale })).toThrow();
        expect(() =>
            createOutputsExportBytes(original(), { ...options, filename: "model7.yml", plan: draft.plan() }),
        ).toThrow("existing");
        expect(() => createOutputsExportBytes(original(), { ...options, profileId: "", plan: draft.plan() })).toThrow();
        expect(() =>
            Reflect.apply(createOutputsExportBytes, undefined, [
                original(),
                { ...options, plan: { ...draft.plan(), replacementBytes: configuration().draft.draftBytes() } },
            ]),
        ).toThrow();
        const source = new TextEncoder().encode(new TextDecoder().decode(original()).replace("Trainer", "Changed"));
        expect(() => createOutputsExportBytes(source, options)).toThrow();
    });

    it("prepares complete reviewed bytes and hashes from the captured source while preserving the captured model", async () => {
        const { draft, ...options } = configuration();
        const file = await capture();
        const result = await prepareOutputsExport(file, options);
        equalBytes(new Uint8Array(await readBlobBytes(result.blob)), draft.draftBytes());
        equalBytes(new Uint8Array(await readBlobBytes(file.data!)), original());
        expect(result).toMatchObject({
            filename: "model07.yml",
            filenameIndex: 7,
            originalPath: file.path,
            originalName: "Trainer",
            name: "Trainer",
            noOp: false,
        });
        expect(result.outputSha256).not.toBe(result.originalSha256);
        expect(draft.state().dirty).toBe(true);
        draft.reset();
        const noOp = await prepareOutputsExport(file, { ...options, plan: draft.plan() });
        expect(noOp.noOp).toBe(true);
        expect(noOp.outputSha256).toBe(noOp.originalSha256);
        equalBytes(new Uint8Array(await readBlobBytes(noOp.blob)), original());
    });

    it("surfaces capture path digest and cancellation failures without publishing or changing the draft", async () => {
        const options = configuration();
        const file = await capture();
        const before = options.draft.draftBytes();
        const cancelled = new AbortController();
        cancelled.abort();
        await expect(prepareOutputsExport(file, { ...options, signal: cancelled.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        await expect(prepareOutputsExport({ ...file, data: null }, options)).rejects.toThrow("captured");
        await expect(prepareOutputsExport({ ...file, name: "model08.yml" }, options)).rejects.toThrow(
            "path and filename",
        );
        const late = new AbortController();
        const digest = crypto.subtle.digest.bind(crypto.subtle);
        vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(async (algorithm, data) => {
            const result = await digest(algorithm, data);
            late.abort();
            return result;
        });
        await expect(prepareOutputsExport(file, { ...options, signal: late.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        vi.spyOn(crypto.subtle, "digest").mockRejectedValueOnce(new Error("Hash failed"));
        await expect(prepareOutputsExport(file, options)).rejects.toThrow("Hash failed");
        equalBytes(options.draft.draftBytes(), before);
        equalBytes(new Uint8Array(await readBlobBytes(file.data!)), original());
    });
});
