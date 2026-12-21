import { describe, expect, it } from "vitest";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import type { NativeEdit } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { validateModelDraftEditorEdits } from "../../src/features/models/modelInputs";
import { createModelNameExportBytes } from "../../src/features/models/modelNameExport";

const profileId = POCKET_2_12_4.id;
const encode = (text: string) => new Uint8Array(new TextEncoder().encode(text));
const head = "semver: 2.12.4\r\nheader: {name: Trainer}\r\n";
const row = (channel = 0) =>
    `  - {destCh: ${channel}, srcRaw: "I0", weight: 00100, offset: 0, swtch: "NONE", flightModes: 000000000, mltpx: ADD, carryTrim: 2, delayUp: 17, speedDown: 23, curve: {type: 3, value: 9}, name: preserved, opaque: [one, two]} # retained\r\n`;
const original = head + "mixData:\r\n" + row(3) + row(1) + "unknown: retained\r\n";
const edit = (key: string, value: string | number, index: string | number = 0): NativeEdit => ({
    path: ["mixData", index, key],
    value,
});
const create = (text = original, historyLimit = 100) => createMixDraft(encode(text), { profileId, historyLimit });

describe("bounded existing Mixes RAM fields", () => {
    it("changes only six existing scalar spans, retaining CRLF, channel/order, timings, curves and unknown data", () => {
        const draft = create();
        expect(draft.state().rows.map((item) => item.channel)).toEqual(["3", "1"]);
        expect(draft.state().rows.every((item) => item.editable)).toBe(true);
        expect(draft.state().rows[0]!.preserved).toEqual(
            expect.arrayContaining([
                { name: "delayUp", raw: "17" },
                { name: "curve.type", raw: "3" },
            ]),
        );
        draft.apply([
            edit("srcRaw", "!I31"),
            edit("weight", 500),
            edit("offset", -500),
            edit("swtch", "!SB0"),
            edit("flightModes", "100000001"),
            edit("mltpx", "REPL"),
        ]);
        const expected =
            head +
            "mixData:\r\n" +
            row(3)
                .replace('"I0"', '"!I31"')
                .replace("00100", "500")
                .replace("offset: 0", "offset: -500")
                .replace('"NONE"', '"!SB0"')
                .replace("000000000", '"100000001"')
                .replace("mltpx: ADD", 'mltpx: "REPL"') +
            row(1) +
            "unknown: retained\r\n";
        expect(draft.draftBytes()).toEqual(encode(expected));
        expect(draft.originalBytes()).toEqual(encode(original));
        expect(draft.state()).toMatchObject({ dirty: true, undoSteps: 1, redoSteps: 0 });
        draft.undo();
        expect(draft.draftBytes()).toEqual(encode(original));
        draft.redo();
        expect(draft.draftBytes()).toEqual(encode(expected));
        draft.reset();
        expect(draft.draftBytes()).toEqual(encode(original));
        expect(draft.state()).toMatchObject({ dirty: false, undoSteps: 0, redoSteps: 0 });
    });
    it("rejects invalid commands atomically without dropping pending redo and preserves semantic no-op spelling", () => {
        const draft = create();
        expect(draft.apply([edit("weight", 100), edit("srcRaw", "I0")])).toBe(false);
        expect(draft.draftBytes()).toEqual(encode(original));
        draft.apply([edit("weight", 75)]);
        draft.undo();
        const before = draft.state();
        for (const invalid of [
            edit("weight", 501),
            edit("offset", -501),
            edit("weight", "100"),
            edit("offset", "NONE"),
            edit("srcRaw", "NONE"),
            edit("srcRaw", ""),
            edit("srcRaw", "script(0)"),
            edit("swtch", "SA1"),
            edit("flightModes", "0000"),
            edit("flightModes", "00000000x"),
            edit("mltpx", "MULTIPLY"),
            edit("mltpx", 0),
            edit("destCh", 1),
            edit("delayUp", 1),
            edit("carryTrim", 0),
            edit("weight", 75, "00"),
            edit("weight", 75, 64),
            { path: ["mixData", 0, "curve", "value"], value: 2 },
            { path: ["header", "name"], value: "Changed" },
        ]) {
            expect(() => draft.apply([edit("offset", 7), invalid])).toThrow();
            expect(draft.state()).toEqual(before);
            expect(draft.draftBytes()).toEqual(encode(original));
        }
        expect(draft.apply([edit("weight", 100)])).toBe(false);
        expect(draft.state()).toEqual(before);
        expect(draft.redo()).toBe(true);
        expect(draft.state().rows[0]!.fields.find((field) => field.key === "weight")?.raw).toBe("75");
        draft.apply([edit("weight", 100)]);
        expect(draft.draftBytes()).toEqual(encode(original));
    });
    it("retains virtual Inputs and qualified source-valued percentages without evaluating availability or applying side effects", () => {
        const draft = create();
        draft.apply([edit("weight", "gv(0)"), edit("offset", "!I0"), edit("mltpx", "MUL")]);
        expect(draft.state().rows[0]!.fields.map((field) => field.raw)).toEqual([
            "I0",
            "gv(0)",
            "!I0",
            "NONE",
            "000000000",
            "MUL",
        ]);
        expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(draft.draftBytes())).toContain(
            "carryTrim: 2, delayUp: 17",
        );
        const copy = draft.draftBytes();
        copy.fill(0);
        expect(draft.state().dirty).toBe(true);
        expect(draft.draftBytes()[0]).not.toBe(0);
    });
    it("rejects unqualified versions, radio documents and missing/map/oversized/nonmapping Mixes shapes", () => {
        expect(() => createMixDraft(encode(original), { profileId: "" })).toThrow("explicitly qualified Pocket");
        for (const text of [
            "\uFEFF" + original,
            original.replace("2.12.4", "2.11.0"),
            "semver: 2.12.4\r\nboard: pocket\r\nmixData: []\r\n",
            head,
            head + "mixData: []\r\n",
            head + "mixData: {0: {destCh: 0, srcRaw: I0, weight: 100}}\r\n",
            head + "mixData:\r\n" + row().repeat(65),
            head + "mixData: [opaque]\r\n",
            head + "mixData: [[I0, 100]]\r\n",
            head + "mixData: [{}]\r\n",
            original + "mixData: []\r\n",
            original + "opaque: " + "x".repeat(1024 * 1024),
            original.replace("destCh: 3", "destCh: 32"),
            original.replace('"I0"', '"telemetry(0)"'),
            original.replace("weight: 00100", "weight: 501"),
            original.replace("mltpx: ADD", "mltpx: UNKNOWN"),
        ])
            expect(() => create(text)).toThrow();
        expect(create(head + "mixData:\r\n" + row().repeat(64)).state().rows).toHaveLength(64);
    });
    it("keeps missing/non-scalar/unknown/inactive fields read-only without blocking a separate qualified line or inserting defaults", () => {
        for (const broken of [
            row().replace("destCh: 0", "destCh: 00"),
            row().replace("destCh: 0, ", ""),
            row().replace('srcRaw: "I0", ', ""),
            row().replace('"I0"', '"NONE"'),
            row().replace("weight: 00100", "weight: NONE"),
            row().replace("offset: 0", "offset: [0]"),
        ]) {
            const text = head + "mixData:\r\n" + broken + row(1);
            const draft = create(text);
            expect(draft.state().rows[0]!.editable).toBe(false);
            expect(() => draft.apply([edit("weight", 75)])).toThrow("read-only");
            expect(draft.draftBytes()).toEqual(encode(text));
            expect(draft.apply([edit("weight", 75, 1)])).toBe(true);
        }
        const missing = create(original.replace("offset: 0, ", ""));
        expect(missing.state().rows[0]!.editable).toBe(true);
        expect(() => missing.apply([edit("offset", 1)])).toThrow("Absent mix fields");
        expect(missing.apply([edit("weight", 75)])).toBe(true);
    });
    it("bounds history and never extends the existing model export whitelist", () => {
        const draft = create(original, 2);
        for (const value of [90, 80, 70]) draft.apply([edit("weight", value)]);
        expect(draft.state()).toMatchObject({ undoSteps: 2, discardedUndoSteps: 1 });
        draft.undo();
        draft.apply([edit("weight", 60)]);
        expect(draft.state().redoSteps).toBe(0);
        draft.reset();
        expect(draft.draftBytes()).toEqual(encode(original));
        const native = inspectNativeYaml(encode(original), { profileId });
        expect(() => validateModelDraftEditorEdits(native, [edit("weight", 75)], profileId)).toThrow("Only existing");
        expect(() =>
            createModelNameExportBytes(encode(original), {
                profileId,
                filename: "model07.yml",
                name: "Trainer",
                edits: [edit("weight", 75)],
            }),
        ).toThrow("Only existing");
    });
    it("projects every final field across lines after bounded history, redo discard and reset without mutation", () => {
        const draft = create(original, 1);
        draft.apply([edit("mltpx", "MUL", 1), edit("offset", -12)]);
        draft.apply([edit("weight", 75), edit("srcRaw", "!I1")]);
        draft.apply([edit("flightModes", "100000001"), edit("swtch", "!SB0", 1)]);
        const bytes = draft.draftBytes();
        const state = draft.state();
        const plan = draft.plan();
        expect(plan.edits.map((item) => item.path)).toEqual([
            ["mixData", 0, "srcRaw"],
            ["mixData", 0, "weight"],
            ["mixData", 0, "offset"],
            ["mixData", 0, "flightModes"],
            ["mixData", 1, "swtch"],
            ["mixData", 1, "mltpx"],
        ]);
        expect(state.discardedUndoSteps).toBe(2);
        expect(draft.project(plan)).toEqual(bytes);
        expect(draft.state()).toEqual(state);
        draft.undo();
        draft.apply([edit("weight", 60)]);
        expect(draft.state().redoSteps).toBe(0);
        const changed = draft.draftBytes();
        expect(draft.project(plan)).toEqual(bytes);
        expect(draft.draftBytes()).toEqual(changed);
        draft.reset();
        expect(draft.project(plan)).toEqual(bytes);
        expect(draft.state().dirty).toBe(false);
        expect(create().project(plan)).toEqual(bytes);
    });
    it("keeps plans defensive and restores original spelling through no-op, undo and final revert", () => {
        const draft = create();
        expect(draft.project(draft.plan())).toEqual(encode(original));
        draft.apply([edit("weight", 75)]);
        const plan = draft.plan();
        plan.originalBytes.fill(0);
        expect(() => draft.project(plan)).toThrow("exact captured original");
        expect(draft.originalBytes()).toEqual(encode(original));
        draft.apply([edit("weight", 100)]);
        expect(draft.plan().edits).toEqual([]);
        expect(draft.project(draft.plan())).toEqual(encode(original));
        draft.undo();
        expect(draft.project(draft.plan())).toEqual(draft.draftBytes());
        draft.redo();
        expect(draft.project(draft.plan())).toEqual(encode(original));
    });
    it("rejects stale, duplicate, unordered, unowned, invalid and absent plan fields without mutating history", () => {
        const draft = create();
        draft.apply([edit("weight", 75)]);
        draft.undo();
        const state = draft.state();
        for (const edits of [
            [edit("weight", 75), edit("weight", 60)],
            [edit("offset", 7), edit("srcRaw", "!I1")],
            [edit("weight", 75, "0")],
            [edit("weight", 75, -1)],
            [edit("weight", 75, 64)],
            [edit("destCh", 1)],
            [edit("delayUp", 1)],
            [edit("weight", 501)],
            [edit("weight", "75")],
            [edit("srcRaw", "NONE")],
            [edit("flightModes", "0000")],
        ]) {
            expect(() => draft.project({ originalBytes: draft.originalBytes(), edits })).toThrow();
            expect(draft.state()).toEqual(state);
            expect(draft.draftBytes()).toEqual(encode(original));
        }
        expect(() => draft.project({ originalBytes: encode(original + "\r\n"), edits: [] })).toThrow(
            "exact captured original",
        );
        const missing = create(original.replace("offset: 0, ", ""));
        expect(() => missing.project({ originalBytes: missing.originalBytes(), edits: [edit("offset", 1)] })).toThrow(
            "Absent mix fields",
        );
        const inactive = create(original.replace('"I0"', '"NONE"'));
        expect(() =>
            inactive.project({ originalBytes: inactive.originalBytes(), edits: [edit("weight", 75)] }),
        ).toThrow("read-only");
        expect(draft.redo()).toBe(true);
    });
    it("preflights the complete projected UTF-8 model size", () => {
        const base = original + "opaque: ";
        const text = base + "x".repeat(1024 * 1024 - encode(base).length);
        const draft = create(text);
        expect(() =>
            draft.project({ originalBytes: draft.originalBytes(), edits: [edit("srcRaw", "ch(31)")] }),
        ).toThrow("The edited bytes failed native qualification checks.");
        expect(draft.state().dirty).toBe(false);
        expect(draft.draftBytes()).toEqual(encode(text));
    });
});
