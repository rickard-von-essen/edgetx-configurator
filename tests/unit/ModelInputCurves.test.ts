import { describe, expect, it } from "vitest";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../src/domain/edgetx/nativeYaml";
import { validateModelDraftEditorEdits } from "../../src/features/models/modelInputs";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";

const profileId = POCKET_2_12_4.id;
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const row = (curve: string, channel = 0) =>
    `  - mode: 3\n    chn: ${channel}\n    srcRaw: Ail\n    weight: 100\n    curve: ${curve}\n`;
const model = (rows = row("{type: \"1\", value: '0', future: {raw: 00100}}")) =>
    `semver: 2.12.4\nheader: {name: Trainer}\nopaque: "café λ"\nexpoData:\n${rows}tail: retained\n`;
const draft = (text = model()) => createInputCurveDraft(encode(text), { profileId });

describe("source-backed existing Inputs curve RAM pairs", () => {
    it("patches only two captured scalar tokens and restores exact CRLF/Unicode/unknown/quoted originals", () => {
        const original = model().replaceAll("\n", "\r\n");
        const current = draft(original);
        current.set(0, { type: 0, value: -30 });
        expect(decode(current.draftBytes())).toBe(
            original.replace('type: "1"', "type: 0").replace("value: '0'", "value: -30"),
        );
        current.set(0, { type: 1, value: 0 });
        expect(decode(current.draftBytes())).toBe(original);
        expect(current.state().dirty).toBe(false);
        current.undo();
        expect(current.state().rows[0]?.pair).toEqual({ type: 0, value: -30 });
        current.redo();
        current.originalBytes().fill(0);
        current.draftBytes().fill(0);
        expect(decode(current.originalBytes())).toBe(original);
        current.reset();
        expect(decode(current.draftBytes())).toBe(original);
    });
    it("supports block and flow mappings without inserting or serializing other data", () => {
        const original = model(row("\n      value: 0 # keep comment\n      unknown: keep\n      type: 1"));
        const current = draft(original);
        current.set(0, { type: 2, value: 3 });
        expect(decode(current.draftBytes())).toBe(
            original.replace("value: 0", "value: 3").replace("type: 1", "type: 2"),
        );
        const flow = model().replace(
            "expoData:\n" + row("{type: \"1\", value: '0', future: {raw: 00100}}"),
            "expoData: [{mode: 3, chn: 0, srcRaw: Ail, weight: 100, curve: {type: 1, value: 0}}]\n",
        );
        const flowDraft = draft(flow);
        flowDraft.set(0, { type: 1, value: 25 });
        expect(decode(flowDraft.draftBytes())).toBe(flow.replace("value: 0", "value: 25"));
    });
    it("accepts numeric Diff/Expo endpoints and all built-in codes, rejecting invalid pairs atomically", () => {
        const current = draft();
        for (const type of [0, 1]) for (const value of [-100, 100, 0]) current.set(0, { type, value });
        for (let value = 0; value <= 6; value++) current.set(0, { type: 2, value });
        const state = current.state();
        for (const pair of [
            { type: 3, value: 1 },
            { type: -1, value: 0 },
            { type: 0.5, value: 1 },
            { type: 0, value: -101 },
            { type: 1, value: 101 },
            { type: 1, value: NaN },
            { type: 1, value: 0.5 },
            { type: 2, value: -1 },
            { type: 2, value: 7 },
        ])
            expect(() => current.set(0, pair)).toThrow("explicit");
        for (const index of [-1, 64, 0.5, NaN])
            expect(() => current.set(index, { type: 1, value: 25 })).toThrow("editable");
        expect(current.state()).toBe(state);
    });
    it("keeps missing/source/custom/unknown/multiline pairs per-row read-only without regressing other rows", () => {
        const original = model(
            row("{type: 1, value: 0}") +
                [
                    "{type: 1, value: Ail}",
                    "{type: 3, value: 1}",
                    "{type: 9, value: 0}",
                    "{type: 1}",
                    "{}",
                    "{type: 1, value: 101}",
                    "\n      type: 1\n      value: |-\n        0",
                ]
                    .map((curve) => row(curve))
                    .join(""),
        );
        const current = draft(original);
        expect(current.state().rows.filter((item) => item.pair)).toHaveLength(1);
        for (let index = 1; index < current.state().rows.length; index++)
            expect(() => current.set(index, { type: 1, value: 25 })).toThrow("editable");
        current.set(0, { type: 1, value: 25 });
        expect(decode(current.draftBytes())).toBe(original.replace("value: 0", "value: 25"));
        expect(inspectNativeYaml(encode(original), { profileId }).mode).toBe("verification-only");
    });
    it("bounds immutable history, preserves rejected/no-op redo and resets even after baseline eviction", () => {
        const current = draft();
        for (let index = 0; index < 120; index++) current.set(0, { type: 1, value: index % 2 ? 2 : 1 });
        expect(current.state()).toMatchObject({ undoSteps: 100, discardedUndoSteps: 20 });
        current.undo();
        const state = current.state();
        expect(current.set(0, state.rows[0]!.pair!)).toBe(false);
        expect(() => current.set(0, { type: 2, value: 100 })).toThrow();
        expect(current.state()).toBe(state);
        expect(current.redo()).toBe(true);
        expect(Object.isFrozen(current.state().rows[0]?.pair)).toBe(true);
        current.undo();
        current.set(0, { type: 0, value: -30 });
        expect(current.redo()).toBe(false);
        current.reset();
        expect(decode(current.draftBytes())).toBe(model());
        expect(current.state()).toMatchObject({ dirty: false, undoSteps: 0, redoSteps: 0, discardedUndoSteps: 0 });
    });
    it("rejects unsupported profile/context/shape and preflights actual UTF-8 candidate size", () => {
        for (const text of [
            model().replace("2.12.4", "2.13.0"),
            model().replace("mode: 3", "mode: 0"),
            model().replace("srcRaw: Ail", "srcRaw: I0"),
            model(row("{type: 1, value: 0}", 1) + row("{type: 1, value: 0}", 0)),
            model().replace('type: "1"', 'type: &a "1"'),
            model().replace('type: "1"', 'type: !str "1"'),
            model().replace("value: '0'", "value: '0', value: 1"),
        ])
            expect(() => draft(text)).toThrow();
        expect(() => createInputCurveDraft(encode(model()), { profileId: "" })).toThrow("qualified");
        const base = model();
        const full = base + "# " + "x".repeat(NATIVE_YAML_LIMITS.bytes - encode(base).length - 3) + "\n";
        const current = draft(full);
        expect(encode(full)).toHaveLength(NATIVE_YAML_LIMITS.bytes);
        const state = current.state();
        expect(() => current.set(0, { type: 1, value: -100 })).toThrow("1 MiB");
        expect(current.state()).toBe(state);
        expect(() => draft(full + "x")).toThrow("1 MiB");
    });
    it("keeps scalar NativeEdit ownership separate from complete source-bound curve plans", () => {
        const original = inspectNativeYaml(encode(model()), { profileId });
        const edits = [{ path: ["expoData", 0, "curve", "value"], value: 25 }];
        expect(() => original.field(edits[0]!.path)).toThrow();
        expect(() => original.companionVerificationCandidate(edits)).toThrow();
        expect(() => validateModelDraftEditorEdits(original, edits, profileId)).toThrow("unowned");
        expect(draft()).not.toHaveProperty("commit");
        expect(Array.from(draft().project(draft().plan()))).toEqual(Array.from(encode(model())));
    });
    it("reconstructs complete ordered final pair plans from immutable source after resets and discarded history", () => {
        const original = model(row("{type: 1, value: 0}") + row("{type: 0, value: 0}", 1));
        const current = draft(original);
        current.set(0, { type: 2, value: 3 });
        current.set(1, { type: 0, value: -30 });
        const plan = current.plan();
        const expected = current.draftBytes();
        expect(plan.changes).toEqual([
            { index: 0, type: 2, value: 3 },
            { index: 1, type: 0, value: -30 },
        ]);
        expect(Object.isFrozen(plan.changes[0])).toBe(true);
        expect(Array.from(draft(original).project(plan))).toEqual(Array.from(expected));
        current.reset();
        expect(Array.from(current.project(plan))).toEqual(Array.from(expected));
        current.set(0, { type: 1, value: 25 });
        current.undo();
        current.set(1, { type: 2, value: 6 });
        for (let index = 0; index < 120; index++) current.set(0, { type: 1, value: index % 2 });
        expect(current.state().discardedUndoSteps).toBeGreaterThan(0);
        expect(Array.from(current.project(current.plan()))).toEqual(Array.from(current.draftBytes()));
        current.reset();
        expect(current.plan().changes).toEqual([]);
        expect(Array.from(current.project(plan))).toEqual(Array.from(expected));
        plan.originalBytes.fill(0);
        expect(() => current.project(plan)).toThrow("exact captured original");
        expect(decode(current.originalBytes())).toBe(original);
    });
    it("rejects stale, missing, custom, invalid, duplicate and unordered plan entries without partial projection", () => {
        const original = model(
            row("{type: 1, value: 0}") + row("{type: 1, value: 0}", 1) + row("{type: 3, value: 1}", 2),
        );
        const current = draft(original);
        const plan = current.plan();
        for (const changes of [
            [{ index: 2, type: 1, value: 25 }],
            [{ index: 64, type: 1, value: 25 }],
            [{ index: -1, type: 1, value: 25 }],
            [{ index: 0.5, type: 1, value: 25 }],
            [{ index: NaN, type: 1, value: 25 }],
            [{ index: 0, type: 3, value: 1 }],
            [{ index: 0, type: 2, value: 7 }],
            [{ index: 0, type: 1, value: 101 }],
            [
                { index: 0, type: 1, value: 25 },
                { index: 0, type: 0, value: -30 },
            ],
            [
                { index: 1, type: 1, value: 25 },
                { index: 0, type: 0, value: -30 },
            ],
            Array.from({ length: 4 }, (_, index) => ({ index, type: 1, value: 25 })),
        ])
            expect(() => current.project({ ...plan, changes })).toThrow();
        const stale = { ...plan, originalBytes: encode(original.replace("Trainer", "Changed")) };
        expect(() => current.project(stale)).toThrow("exact captured original");
        expect(current.state()).toMatchObject({ dirty: false, undoSteps: 0 });
        expect(decode(current.draftBytes())).toBe(original);
    });
    it("edits the real native corpus and preserves every nonselected curve token", () => {
        const original = modelApplyFixtureBytes("MODELS/model07.yml");
        const current = createInputCurveDraft(original, { profileId });
        expect(current.state().rows).toHaveLength(4);
        current.set(0, { type: 1, value: 25 });
        const text = decode(original);
        const curveStart = text.indexOf("curve:", text.indexOf("expoData:"));
        const valueStart = text.indexOf("value: 0", curveStart);
        expect(decode(current.draftBytes())).toBe(
            text.slice(0, valueStart) + text.slice(valueStart).replace("value: 0", "value: 25"),
        );
        current.undo();
        expect(Array.from(current.draftBytes())).toEqual(Array.from(original));
    });
});
