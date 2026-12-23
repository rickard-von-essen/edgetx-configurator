import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { zipSync, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelLifecycle } from "../../src/features/models/modelLifecycle";
import { openEtxDocument, originalEtx } from "../../src/features/companion/document";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { pocketDefaultBytes, POCKET_DEFAULT_SOURCE } from "../../src/domain/edgetx/pocketDefault";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { inspectRadioChecksum, replaceRadioChecksum } from "../../src/domain/edgetx/checksum";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { modelExportSha256 } from "../../src/features/models/modelNameExport";
import { createModelDraft } from "../../src/features/models/modelDraft";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";
import { createModelOutputsDraft } from "../../src/features/models/modelOutputs";
import type { ModelOutputsPlan } from "../../src/features/models/modelOutputs";
import * as snapshot from "../../src/services/storage/snapshot";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const profileId = POCKET_2_12_4.id;
const fixture = (path: string) =>
    new Uint8Array(
        readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/companion", path)),
    );
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const read = async (blob: Blob) => new Uint8Array(await readBlobBytes(blob));
const review = { reviewed: true };
const edit = { ...review, name: "NEW" };
async function setup(extra: Record<string, Uint8Array> = {}, radio = fixture("RADIO/radio.yml")) {
    const workspace = await openEtxDocument(
        new Blob([
            zipSync(
                {
                    "RADIO/radio.yml": radio,
                    "MODELS/model07.yml": fixture("MODELS/model07.yml"),
                    "MODELS/trainer.txt": encode("Checklist\r\n"),
                    "OPAQUE/data.bin": new Uint8Array([0, 255]),
                    "EMPTY/": new Uint8Array(),
                    ...extra,
                },
                { level: 6 },
            ),
        ]),
        "models.etx",
    );
    return { workspace, draft: await createModelLifecycle(workspace, profileId) };
}
const exportReview = { ...review, offlineAcknowledged: true };

describe("qualified Pocket default", () => {
    it("keeps the actual Companion capture, four AETR defaults and omitted RF declarations", async () => {
        const bytes = pocketDefaultBytes();
        expect(await modelExportSha256(bytes)).toBe(POCKET_DEFAULT_SOURCE.modelSha256);
        expect(bytes.length).toBe(3402);
        const doc = inspectNativeYaml(bytes, { profileId });
        expect(doc.mode).toBe("verification-only");
        expect(doc.childKeys(["mixData"])).toHaveLength(4);
        expect(doc.childKeys(["expoData"])).toHaveLength(4);
        expect(doc.childKeys(["moduleData"])).toBeUndefined();
        expect(doc.childKeys(["header", "modelId"])).toBeUndefined();
        bytes[0] = 0;
        expect(pocketDefaultBytes()[0]).not.toBe(0);
    });
    it("blocks an unmatched default channel-order context", async () => {
        const radio = replaceRadioChecksum(
            encode(decode(fixture("RADIO/radio.yml")).replace("templateSetup: 21", "templateSetup: 0")),
        );
        const { draft } = await setup({}, radio);
        await expect(draft.create(0, edit)).rejects.toThrow("channel-order");
        expect(draft.state().undoSteps).toBe(0);
    });
});

describe("immutable native collection lifecycle", () => {
    it("commits the whole evicted-history Outputs plan against exact CURRENT renamed/moved/notes/Input/Mix bytes in one reversible frame", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        const sourceId = draft.state().workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt")!.id;
        await draft.create(0, { ...review, name: "Default" });
        await draft.edit(id, {
            ...review,
            name: "Renamed",
            edits: [{ path: ["expoData", 0, "weight"], value: 75 }],
            notes: { sourceId, text: "Reviewed\n" },
        });
        await draft.move(id, 3, review);
        const mixes = createMixDraft(await read(draft.state().models.find((model) => model.id === id)!.file.data!), {
            profileId,
        });
        mixes.apply([{ path: ["mixData", 0, "weight"], value: 65 }]);
        await draft.editMixes(id, { ...review, plan: mixes.plan() });
        const before = draft.state();
        const current = before.models.find((model) => model.id === id)!;
        const currentBytes = await read(current.file.data!);
        const beforeMembers = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        const outputs = createModelOutputsDraft(currentBytes, { profileId });
        outputs.apply({
            extendedLimits: 1,
            rows: [
                { kind: "materialize", channel: 0 },
                { kind: "materialize", channel: 31 },
            ],
        });
        outputs.apply({
            rows: [
                { kind: "update", channel: 0, values: { max: 250, name: "Ail", revert: 1 } },
                { kind: "update", channel: 31, values: { offset: -1, ppmCenter: 1, name: "End" } },
            ],
        });
        for (let offset = 1; offset <= 105; offset++) outputs.update(0, { offset });
        expect(outputs.state().undoSteps).toBe(100);
        expect(outputs.state().discardedUndoSteps).toBeGreaterThan(0);
        const plan = outputs.plan();
        expect(plan.changes.map((change) => change.channel)).toEqual([0, 31]);
        const stale = createModelOutputsDraft(fixture("MODELS/model07.yml"), { profileId });
        stale.materialize(0);
        await expect(draft.editOutputs(id, { ...review, plan: stale.plan() })).rejects.toThrow();
        expect(draft.state()).toEqual(before);
        expect(await draft.editOutputs(id, { ...review, plan })).toBe(true);
        expect(draft.state().undoSteps).toBe(before.undoSteps + 1);
        expect(draft.state().activeId).toBe(id);
        expect(draft.state().models.find((model) => model.id === id)).toMatchObject({
            id,
            slot: 3,
            name: "Renamed",
            file: { path: "MODELS/model03.yml", name: "model03.yml" },
        });
        const afterMembers = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        expect(Array.from(afterMembers[current.file.path]!)).toEqual(Array.from(outputs.draftBytes()));
        for (const [path, bytes] of Object.entries(beforeMembers))
            if (path !== current.file.path) expect(Array.from(afterMembers[path]!)).toEqual(Array.from(bytes));
        const document = inspectNativeYaml(afterMembers[current.file.path]!, { profileId });
        expect(document.scalarText(["expoData", 0, "weight"])).toBe("75");
        expect(document.scalarText(["mixData", 0, "weight"])).toBe("65");
        expect(document.scalarText(["extendedLimits"])).toBe("1");
        expect(document.scalarText(["limitData", 31, "name"])).toBe("End");
        expect(decode(afterMembers["MODELS/renamed.txt"]!)).toBe("Reviewed\r\n");
        expect(draft.state().dirty).toBe(true);
        draft.undo();
        expect(Array.from(await read(draft.state().models.find((model) => model.id === id)!.file.data!))).toEqual(
            Array.from(currentBytes),
        );
        expect(draft.state().undoSteps).toBe(before.undoSteps);
        expect(draft.state().models.some((model) => model.slot === 0)).toBe(true);
        draft.redo();
        expect(Array.from(await read(draft.state().models.find((model) => model.id === id)!.file.data!))).toEqual(
            Array.from(outputs.draftBytes()),
        );
    });
    it("rejects unreviewed/foreign/stale/forged Outputs plans and unknown identities without consuming redo; exact no-op remains clean", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        await draft.move(id, 3, review);
        draft.undo();
        const before = draft.state();
        const bytes = await read(before.models.find((model) => model.id === id)!.file.data!);
        const outputs = createModelOutputsDraft(bytes, { profileId });
        outputs.materialize(0);
        outputs.update(0, { name: "Ail", offset: 10 });
        const plan = outputs.plan();
        const invalidPlans = [
            { ...plan, profileId: "unknown" },
            { ...plan, originalBytes: encode(decode(bytes).replace("Trainer", "Other")) },
            { ...plan, changes: [...plan.changes, ...plan.changes] },
            { ...plan, changes: [{ ...plan.changes[0]!, values: { ...plan.changes[0]!.values, curve: 1 } }] },
            { ...plan, changes: [{ ...plan.changes[0]!, values: { ...plan.changes[0]!.values, name: "ABCDE" } }] },
            { ...plan, changes: [{ ...plan.changes[0]!, values: { ...plan.changes[0]!.values, offset: "GV1" } }] },
            { ...plan, replacementBytes: outputs.draftBytes() },
        ];
        for (const invalid of invalidPlans) {
            await expect(
                draft.editOutputs(id, { ...review, plan: invalid as unknown as ModelOutputsPlan }),
            ).rejects.toThrow();
            expect(draft.state()).toEqual(before);
        }
        for (const reviewed of [false, "true" as unknown as boolean]) {
            await expect(draft.editOutputs(id, { reviewed, plan })).rejects.toThrow("review");
            expect(draft.state()).toEqual(before);
        }
        await expect(draft.editOutputs(99999, { ...review, plan })).rejects.toThrow("existing model identity");
        const abort = new AbortController();
        abort.abort();
        await expect(draft.editOutputs(id, { ...review, plan, signal: abort.signal })).rejects.toMatchObject({
            kind: "cancelled",
        });
        expect(draft.state()).toEqual(before);
        expect(
            await draft.editOutputs(id, { ...review, plan: createModelOutputsDraft(bytes, { profileId }).plan() }),
        ).toBe(false);
        expect(draft.state()).toEqual(before);
        expect(draft.state().redoSteps).toBe(1);
        expect(draft.state().dirty).toBe(false);
        draft.redo();
        expect(draft.state().models.find((model) => model.id === id)?.slot).toBe(3);
    });
    it("retains Outputs redo and all exact current bytes on in-flight cancellation and blocks competing collection/history/export operations", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        await draft.move(id, 3, review);
        draft.undo();
        const before = draft.state();
        const bytes = await read(before.models.find((model) => model.id === id)!.file.data!);
        const outputs = createModelOutputsDraft(bytes, { profileId });
        outputs.materialize(31);
        outputs.update(31, { name: "End" });
        const capture = vi.spyOn(snapshot, "readBlobBytes").mockImplementationOnce(
            (_blob, signal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new Error("Current model capture cancelled.")));
                }),
        );
        const abort = new AbortController();
        const operation = draft.editOutputs(id, { ...review, plan: outputs.plan(), signal: abort.signal });
        await expect(draft.editOutputs(id, { ...review, plan: outputs.plan() })).rejects.toThrow("already in progress");
        expect(() => draft.undo()).toThrow("in progress");
        expect(() => draft.redo()).toThrow("in progress");
        await expect(draft.prepareExport(exportReview)).rejects.toThrow("in progress");
        abort.abort();
        await expect(operation).rejects.toThrow("cancelled");
        expect(draft.state()).toEqual(before);
        capture.mockRestore();
        expect(await draft.editOutputs(id, { ...review, plan: outputs.plan() })).toBe(true);
        expect(draft.state().undoSteps).toBe(1);
        expect(draft.state().redoSteps).toBe(0);
        expect(Array.from(await read(draft.state().models.find((model) => model.id === id)!.file.data!))).toEqual(
            Array.from(outputs.draftBytes()),
        );
    });
    it("commits complete workbench origins and values against the current model with empty deletion and reversible preservation", async () => {
        const { draft, workspace } = await setup();
        const id = draft.state().activeId;
        const old = createMixWorkbench(fixture("MODELS/model07.yml"), { profileId }).plan();
        await draft.create(0, edit);
        await draft.edit(id, { reviewed: true, name: "Renamed" });
        const current = draft.state().models.find((item) => item.id === id)!;
        const workbench = createMixWorkbench(await read(current.file.data!), { profileId });
        workbench.setTrim(0, 1);
        workbench.setTiming(1, "delay", { precision: 1, up: 250, down: 1 });
        workbench.duplicate(1);
        workbench.assign(4, 31, "move");
        const before = draft.state();
        await expect(draft.editMixWorkbench(id, { reviewed: false, plan: workbench.plan() })).rejects.toThrow("review");
        await expect(draft.editMixWorkbench(id, { ...review, plan: old })).rejects.toThrow("exact captured original");
        const abort = new AbortController();
        abort.abort();
        await expect(
            draft.editMixWorkbench(id, { ...review, plan: workbench.plan(), signal: abort.signal }),
        ).rejects.toThrow("cancelled");
        expect(draft.state()).toEqual(before);
        await draft.editMixWorkbench(id, { ...review, plan: workbench.plan() });
        const members = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        expect(Array.from(members["MODELS/model07.yml"]!)).toEqual(Array.from(workbench.draftBytes()));
        expect(Array.from(members["RADIO/radio.yml"]!)).toEqual(Array.from(fixture("RADIO/radio.yml")));
        expect(decode(members["MODELS/trainer.txt"]!)).toBe("Checklist\r\n");
        expect(Array.from(members["OPAQUE/data.bin"]!)).toEqual([0, 255]);
        await expect(draft.editMixWorkbench(id, { ...review, plan: workbench.plan() })).rejects.toThrow(
            "exact captured original",
        );
        await draft.undo();
        const noOp = createMixWorkbench(await read(draft.state().models.find((item) => item.id === id)!.file.data!), {
            profileId,
        }).plan();
        expect(await draft.editMixWorkbench(id, { ...review, plan: noOp })).toBe(false);
        expect(draft.state().redoSteps).toBe(1);
        await draft.redo();
        const all = createMixWorkbench(await read(draft.state().models.find((item) => item.id === id)!.file.data!), {
            profileId,
        });
        for (const row of all.state().rows) all.remove(row.id);
        await draft.editMixWorkbench(id, { ...review, plan: all.plan() });
        const empty = await read(draft.state().models.find((item) => item.id === id)!.file.data!);
        expect(inspectNativeYaml(empty, { profileId }).childKeys(["mixData"])).toEqual([]);
        await draft.undo();
        expect(draft.state().models).toHaveLength(2);
        await draft.reset();
        expect(Array.from(await read((await draft.prepareExport(exportReview)).blob))).toEqual(
            Array.from(await read(originalEtx(workspace).original)),
        );
    });
    it("commits complete current-source Mixes plans reversibly without losing earlier frames names notes assets or radio", async () => {
        const { draft, workspace } = await setup();
        const id = draft.state().activeId;
        await draft.create(0, edit);
        await draft.edit(id, { reviewed: true, name: "Renamed" });
        const current = draft.state().models.find((item) => item.id === id)!;
        const currentBytes = await read(current.file.data!);
        const mixes = createMixDraft(currentBytes, { profileId });
        mixes.apply([
            { path: ["mixData", 0, "weight"], value: 75 },
            { path: ["mixData", 1, "mltpx"], value: "MUL" },
        ]);
        await expect(draft.editMixes(id, { reviewed: false, plan: mixes.plan() })).rejects.toThrow("review");
        const abort = new AbortController();
        abort.abort();
        await expect(
            draft.editMixes(id, { ...review, plan: mixes.plan(), signal: abort.signal }),
        ).rejects.toMatchObject({ kind: "cancelled" });
        const old = createMixDraft(fixture("MODELS/model07.yml"), { profileId }).plan();
        await expect(draft.editMixes(id, { ...review, plan: old })).rejects.toThrow("exact captured original");
        expect(draft.state().undoSteps).toBe(2);
        await draft.editMixes(id, { ...review, plan: mixes.plan() });
        const members = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        expect(Array.from(members["MODELS/model07.yml"]!)).toEqual(Array.from(mixes.draftBytes()));
        const original = unzipSync(await read(originalEtx(workspace).original));
        for (const [path, bytes] of Object.entries(original))
            if (path !== "MODELS/model07.yml") expect(Array.from(members[path]!)).toEqual(Array.from(bytes));
        expect(draft.state().models.some((item) => item.slot === 0)).toBe(true);
        expect(draft.state().models.find((item) => item.id === id)?.name).toBe("Renamed");
        await expect(draft.editMixes(id, { ...review, plan: mixes.plan() })).rejects.toThrow("exact captured original");
        draft.undo();
        expect(draft.state().redoSteps).toBe(1);
        const noOp = createMixDraft(currentBytes, { profileId }).plan();
        expect(await draft.editMixes(id, { ...review, plan: noOp })).toBe(false);
        expect(draft.state().redoSteps).toBe(1);
        draft.redo();
        expect(draft.state().undoSteps).toBe(3);
        draft.reset();
        expect((await draft.prepareExport(exportReview)).blob).toBe(originalEtx(workspace).original);
    });
    it("commits complete insertions reversibly, preserves earlier commands and rejects stale/unreviewed plans", async () => {
        const { draft, workspace } = await setup();
        const id = draft.state().activeId;
        const insertions = createInputInsertionDraft(fixture("MODELS/model07.yml"), { profileId });
        insertions.append(3, "Ail");
        insertions.append(0, "Ele");
        await draft.create(0, edit);
        await expect(draft.insertInputLines(id, { reviewed: false, plan: insertions.plan() })).rejects.toThrow(
            "review",
        );
        const abort = new AbortController();
        abort.abort();
        await expect(
            draft.insertInputLines(id, { ...review, plan: insertions.plan(), signal: abort.signal }),
        ).rejects.toMatchObject({ kind: "cancelled" });
        expect(draft.state().undoSteps).toBe(1);
        await draft.insertInputLines(id, { ...review, plan: insertions.plan() });
        const members = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        expect(Array.from(members["MODELS/model07.yml"]!)).toEqual(Array.from(insertions.draftBytes()));
        const original = unzipSync(await read(originalEtx(workspace).original));
        for (const [path, bytes] of Object.entries(original))
            if (path !== "MODELS/model07.yml") expect(Array.from(members[path]!)).toEqual(Array.from(bytes));
        expect(draft.state().models.some((model) => model.slot === 0)).toBe(true);
        await expect(draft.insertInputLines(id, { ...review, plan: insertions.plan() })).rejects.toThrow(
            "exact captured original",
        );
        expect(draft.state().undoSteps).toBe(2);
        draft.undo();
        expect(draft.state().models.some((model) => model.slot === 0)).toBe(true);
        expect(
            Array.from(unzipSync(await read((await draft.prepareExport(exportReview)).blob))["MODELS/model07.yml"]!),
        ).toEqual(Array.from(fixture("MODELS/model07.yml")));
        expect(draft.state().redoSteps).toBe(1);
        const noOp = createInputInsertionDraft(fixture("MODELS/model07.yml"), { profileId }).plan();
        expect(await draft.insertInputLines(id, { ...review, plan: noOp })).toBe(false);
        expect(draft.state().redoSteps).toBe(1);
        draft.redo();
        expect(draft.state().undoSteps).toBe(2);
        draft.reset();
        expect(draft.state().undoSteps).toBe(0);
        expect((await draft.prepareExport(exportReview)).blob).toBe(originalEtx(workspace).original);
    });
    it("commits complete source-bound curves reversibly, preserves prior frames and rejects stale/unreviewed plans", async () => {
        const { draft, workspace } = await setup();
        const id = draft.state().activeId;
        const curves = createInputCurveDraft(fixture("MODELS/model07.yml"), { profileId });
        curves.set(0, { type: 2, value: 3 });
        curves.set(1, { type: 0, value: -30 });
        await draft.create(0, edit);
        await expect(draft.editInputCurves(id, { reviewed: false, plan: curves.plan() })).rejects.toThrow("review");
        expect(draft.state().undoSteps).toBe(1);
        await draft.editInputCurves(id, { ...review, plan: curves.plan() });
        const members = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        expect(Array.from(members["MODELS/model07.yml"]!)).toEqual(Array.from(curves.draftBytes()));
        const original = unzipSync(await read(originalEtx(workspace).original));
        for (const [path, bytes] of Object.entries(original))
            if (path !== "MODELS/model07.yml") expect(Array.from(members[path]!)).toEqual(Array.from(bytes));
        expect(draft.state().models.some((model) => model.slot === 0)).toBe(true);
        await expect(draft.editInputCurves(id, { ...review, plan: curves.plan() })).rejects.toThrow(
            "exact captured original",
        );
        expect(draft.state().undoSteps).toBe(2);
        draft.undo();
        expect(draft.state().models.some((model) => model.slot === 0)).toBe(true);
        expect(
            Array.from(unzipSync(await read((await draft.prepareExport(exportReview)).blob))["MODELS/model07.yml"]!),
        ).toEqual(Array.from(fixture("MODELS/model07.yml")));
        draft.redo();
        expect(draft.state().undoSteps).toBe(2);
        const current = draft.state().models.find((model) => model.id === id)!;
        const noOp = createInputCurveDraft(await read(current.file.data!), { profileId }).plan();
        await draft.editInputCurves(id, { ...review, plan: noOp });
        expect(draft.state().undoSteps).toBe(2);
    });
    it("commits source-bound structural plans once, preserving earlier collection commands and rejecting stale reapplication", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        const lines = createInputLineDraft(fixture("MODELS/model07.yml"), { profileId });
        lines.duplicate(0);
        lines.moveToChannel(lines.state().rows[1]!.id, 1);
        await draft.create(0, edit);
        await expect(draft.editInputLines(id, { reviewed: false, plan: lines.plan() })).rejects.toThrow("review");
        expect(draft.state().undoSteps).toBe(1);
        await draft.editInputLines(id, { ...review, plan: lines.plan() });
        const members = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        expect(members["MODELS/model07.yml"]).toEqual(lines.draftBytes());
        expect(members["RADIO/radio.yml"]).toEqual(fixture("RADIO/radio.yml"));
        expect(decode(members["MODELS/trainer.txt"]!)).toBe("Checklist\r\n");
        expect(draft.state().models.some((model) => model.slot === 0)).toBe(true);
        await expect(draft.editInputLines(id, { ...review, plan: lines.plan() })).rejects.toThrow(
            "exact captured original",
        );
        expect(draft.state().undoSteps).toBe(2);
        expect(unzipSync(await read((await draft.prepareExport(exportReview)).blob))["MODELS/model07.yml"]).toEqual(
            lines.draftBytes(),
        );
        draft.undo();
        expect(draft.state().models.some((model) => model.slot === 0)).toBe(true);
        expect(unzipSync(await read((await draft.prepareExport(exportReview)).blob))["MODELS/model07.yml"]).toEqual(
            fixture("MODELS/model07.yml"),
        );
        draft.redo();
        expect(draft.state().undoSteps).toBe(2);
    });

    it("commits name/timer/Inputs and notes atomically with reversible collection history and unchanged other members", async () => {
        const originalModel = encode(
            decode(fixture("MODELS/model07.yml")) + "\ntimers:\n  0:\n    start: 30\n    value: -7\n",
        );
        const { draft, workspace } = await setup({ "MODELS/model07.yml": originalModel });
        const id = draft.state().activeId;
        const sourceId = workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt")!.id;
        const edits = [
            { path: ["expoData", 0, "srcRaw"], value: "Ele" },
            { path: ["expoData", 0, "weight"], value: 75 },
            { path: ["expoData", 0, "flightModes"], value: "001000000" },
            { path: ["timers", 0, "start"], value: 90 },
        ];
        const options = { ...review, name: "InputTest", edits, notes: { sourceId, text: "Updated\n" } };
        await expect(
            draft.edit(id, { ...options, edits: [{ path: ["expoData", 0, "weight"], value: 101 }] }),
        ).rejects.toThrow("within +/-100");
        expect(draft.state().undoSteps).toBe(0);
        const expected = createModelDraft(originalModel, { profileId, historyLimit: 100 });
        expected.apply([{ path: ["header", "name"], value: options.name }, ...edits]);
        await draft.edit(id, options);
        expect(draft.state().undoSteps).toBe(1);
        expect(draft.state().activeId).toBe(id);
        const members = unzipSync(await read((await draft.prepareExport(exportReview)).blob));
        expect(members["MODELS/model07.yml"]).toEqual(expected.draftBytes());
        expect(decode(members["MODELS/inputtest.txt"]!)).toBe("Updated\r\n");
        const original = unzipSync(await read(originalEtx(workspace).original));
        for (const [path, bytes] of Object.entries(original))
            if (path !== "MODELS/model07.yml") expect(members[path]).toEqual(bytes);
        expect(draft.undo()).toBe(true);
        expect((await draft.prepareExport(exportReview)).blob).toBe(originalEtx(workspace).original);
        expect(draft.redo()).toBe(true);
        expect(unzipSync(await read((await draft.prepareExport(exportReview)).blob))["MODELS/model07.yml"]).toEqual(
            expected.draftBytes(),
        );
    });

    it("requires genuine archive provenance, valid initial active membership and sixty-slot organization", async () => {
        const { workspace } = await setup();
        await expect(createModelLifecycle({ ...workspace }, profileId)).rejects.toThrow("verified");
        await expect(setup({ "MODELS/model60.yml": pocketDefaultBytes() })).rejects.toThrow("0 through 59");
        const radio = replaceRadioChecksum(
            encode(decode(fixture("RADIO/radio.yml")).replace("currModel: 7", "currModel: 0")),
        );
        await expect(setup({}, radio)).rejects.toThrow("Initial currModel");
    });
    it("creates boundary slots, rejects occupied/out-of-range and unreviewed commands without history", async () => {
        const { draft } = await setup();
        await draft.create(0, edit);
        await draft.create(59, { ...edit, name: "LAST" });
        expect(draft.state().models.map((model) => model.slot)).toEqual([7, 0, 59]);
        for (const slot of [-1, 60, 0.5, 7]) await expect(draft.create(slot, edit)).rejects.toThrow(/slots|occupied/u);
        await expect(draft.move(draft.state().models[0]!.id, 1, { reviewed: false })).rejects.toThrow("review");
        expect(draft.state().undoSteps).toBe(2);
        expect(Object.isFrozen(draft.state().models)).toBe(true);
        expect(Object.isFrozen(draft.state().models[0])).toBe(true);
    });
    it("rejects implicit/explicit directory and file-parent collisions at empty slots", async () => {
        const extras: Record<string, Uint8Array>[] = [
            { "MODELS/model00.yml/child": encode("x") },
            { "MODELS/model00.yml/": encode("") },
        ];
        for (const extra of extras) {
            const { draft } = await setup(extra);
            await expect(draft.create(0, edit)).rejects.toThrow(/parent|collision/u);
            expect(draft.state().dirty).toBe(false);
        }
    });
    it("moves active identity and patches only numeric currModel and CRC; round trip returns the exact archive", async () => {
        const { draft, workspace } = await setup();
        const id = draft.state().activeId;
        const originalModel = draft.state().models[0]!.file.data;
        await draft.move(id, 59, review);
        expect(draft.state().activeId).toBe(id);
        expect(draft.state().models[0]!.file.data).toBe(originalModel);
        const output = await draft.prepareExport(exportReview);
        const members = unzipSync(await read(output.blob));
        const radio = members["RADIO/radio.yml"]!;
        expect(decode(radio).split("\n").slice(1).join("\n")).toBe(
            decode(fixture("RADIO/radio.yml")).split("\n").slice(1).join("\n").replace("currModel: 7", "currModel: 59"),
        );
        const crc = inspectRadioChecksum(radio)!;
        expect(crc.declared).toBe(crc.computed);
        expect(members["MODELS/model07.yml"]).toBeUndefined();
        expect(members["MODELS/model59.yml"]).toEqual(fixture("MODELS/model07.yml"));
        expect(Array.from(members["MODELS/trainer.txt"]!)).toEqual(Array.from(encode("Checklist\r\n")));
        expect(Array.from(members["OPAQUE/data.bin"]!)).toEqual([0, 255]);
        expect(Array.from(members["EMPTY/"]!)).toEqual([]);
        expect(draft.state().dirty).toBe(true);
        await draft.move(id, 7, review);
        const reverted = await draft.prepareExport(exportReview);
        expect(reverted.blob).toBe(originalEtx(workspace).original);
        expect(reverted.noOp).toBe(true);
    });
    it("blocks last-model deletion and requires explicit active replacement, retaining notes", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        await expect(draft.remove(id, undefined, review)).rejects.toThrow("last");
        await draft.create(0, edit);
        await expect(draft.remove(id, undefined, review)).rejects.toThrow("replacement");
        const replacement = draft.state().models.find((model) => model.slot === 0)!.id;
        await draft.remove(id, replacement, review);
        expect(draft.state().activeId).toBe(replacement);
        expect(draft.state().workspace.entries.some((entry) => entry.path === "MODELS/trainer.txt")).toBe(true);
        expect(draft.undo()).toBe(true);
        expect(draft.state().activeId).toBe(id);
        expect(draft.redo()).toBe(true);
    });
    it("copies/imports qualified models without arbitrary RF rewrites, reports possible receiver conflicts", async () => {
        const rf = encode(
            decode(pocketDefaultBytes()) + "\nmoduleData:\n  0:\n    type: TYPE_CROSSFIRE\n    modelId: 3\n",
        );
        const { draft } = await setup();
        await draft.importModel(new Blob([rf]), 0, edit);
        const model = draft.state().models.find((item) => item.slot === 0)!;
        await draft.duplicate(model.id, 1, { ...edit, name: "COPY" });
        expect(draft.state().warnings.join(" ")).toContain("Potential RF identity conflict");
        expect(decode(await read(draft.state().models.find((item) => item.slot === 1)!.file.data!))).toContain(
            "modelId: 3",
        );
        await expect(draft.importModel(new Blob(["bad: yaml"]), 2, edit)).rejects.toThrow("Unqualified");
        await expect(draft.importModel(new Blob([new Uint8Array(1024 * 1024 + 1)]), 2, edit)).rejects.toThrow("1 MiB");
        await expect(
            draft.edit(model.id, { ...edit, edits: [{ path: ["moduleData", "0", "modelId"], value: 4 }] }),
        ).rejects.toThrow();
        expect(draft.state().undoSteps).toBe(2);
    });
    it("edits through the existing whitelist and explicitly copies notes without deleting the source", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        const sourceId = draft.state().workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt")!.id;
        await draft.edit(id, { ...edit, notes: { sourceId, text: "Checklist" } });
        expect(draft.state().workspace.entries.some((entry) => entry.path === "MODELS/trainer.txt")).toBe(true);
        expect(draft.state().workspace.entries.some((entry) => entry.path === "MODELS/new.txt")).toBe(true);
        expect(draft.state().models[0]!.name).toBe("NEW");
        draft.undo();
        expect(draft.state().dirty).toBe(false);
        expect(draft.state().workspace.entries.some((entry) => entry.path === "MODELS/new.txt")).toBe(false);
    });
    it("copies notes for duplication only to a free checked association, never replaces the original", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        const sourceId = draft.state().workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt")!.id;
        await expect(
            draft.duplicate(id, 0, { ...review, name: "Trainer", notes: { sourceId, text: "Changed" } }),
        ).rejects.toThrow("already exists");
        expect(draft.state().undoSteps).toBe(0);
        await draft.duplicate(id, 0, { ...edit, notes: { sourceId, text: "Checklist" } });
        const original = draft.state().workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt");
        if (original?.kind !== "file" || !original.data) throw new Error("Missing original notes");
        expect(decode(await read(original.data))).toBe("Checklist\r\n");
        expect(draft.state().workspace.entries.some((entry) => entry.path === "MODELS/new.txt")).toBe(true);
        const { draft: collision } = await setup({ "MODELS/new.txt/child": encode("x") });
        await expect(
            collision.duplicate(collision.state().activeId, 0, { ...edit, notes: { sourceId, text: "Checklist" } }),
        ).rejects.toThrow(/directory|parent/u);
    });
    it("keeps cancellation and overlapping commands atomic without creating a redo branch", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        await draft.move(id, 0, review);
        draft.undo();
        const controller = new AbortController();
        const command = draft.create(1, { ...edit, signal: controller.signal });
        const overlapping = draft.move(id, 2, review);
        expect(() => draft.undo()).toThrow("in progress");
        controller.abort();
        await expect(overlapping).rejects.toThrow("already in progress");
        await expect(command).rejects.toThrow();
        expect(draft.state().undoSteps).toBe(0);
        expect(draft.state().redoSteps).toBe(1);
        expect(draft.state().models.map((model) => model.slot)).toEqual([7]);
    });
    it("does not consume history for no-ops/rejected commands and bounds undo/redo with baseline reset", async () => {
        const { draft } = await setup();
        const id = draft.state().activeId;
        expect(await draft.setActive(id, review)).toBe(false);
        expect(await draft.move(id, 7, review)).toBe(false);
        for (let index = 0; index < 102; index++) await draft.move(id, index % 2 ? 7 : 0, review);
        expect(draft.state().undoSteps).toBe(100);
        expect(draft.state().discardedUndoSteps).toBe(2);
        draft.undo();
        await expect(draft.move(id, 60, review)).rejects.toThrow();
        expect(draft.state().redoSteps).toBe(1);
        draft.reset();
        expect(draft.state().dirty).toBe(false);
        expect(draft.state().undoSteps).toBe(0);
        expect(draft.state().discardedUndoSteps).toBe(0);
    });
    it("requires independent export acknowledgement, rejects cancellation and keeps the draft dirty after generation", async () => {
        const { draft } = await setup();
        await draft.create(0, edit);
        await expect(draft.prepareExport({ ...review, offlineAcknowledged: false })).rejects.toThrow("destination");
        const controller = new AbortController();
        controller.abort();
        await expect(draft.move(draft.state().activeId, 1, { ...review, signal: controller.signal })).rejects.toThrow();
        await expect(draft.prepareExport({ ...exportReview, signal: controller.signal })).rejects.toThrow();
        const output = await draft.prepareExport(exportReview);
        expect(output.sha256).not.toBe(output.originalSha256);
        expect(draft.state().dirty).toBe(true);
        expect(draft.state().undoSteps).toBe(1);
    });
});
