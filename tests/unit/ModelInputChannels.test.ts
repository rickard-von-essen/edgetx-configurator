import { describe, expect, it } from "vitest";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";

const profileId = POCKET_2_12_4.id;
const bytes = () => modelApplyFixtureBytes("MODELS/model07.yml");
const decode = (value: Uint8Array) => new TextDecoder().decode(value);
describe("guarded captured-channel RAM movement", () => {
    it("changes only the selected channel token/order and projects exact output on move/return/undo", () => {
        const original = bytes();
        const draft = createInputLineDraft(original, { profileId });
        draft.duplicate(0);
        const duplicate = draft.draftBytes();
        const copy = draft.state().rows[1]!.id;
        draft.moveToChannel(copy, 1);
        expect(draft.state().rows.map((row) => row.channel)).toEqual(["0", "1", "1", "2", "3"]);
        expect(draft.state().outputQualified).toBe(true);
        expect(draft.plan()).toMatchObject({ origins: [0, 1, 0, 2, 3], channels: [0, 1, 1, 2, 3] });
        expect(Array.from(draft.project(draft.plan()))).toEqual(Array.from(draft.draftBytes()));
        const text = decode(duplicate);
        const start = text.indexOf(" -\r\n", text.indexOf("expoData:"));
        const copyStart = text.indexOf(" -\r\n", start + 4);
        const targetStart = text.indexOf(" -\r\n", copyStart + 4);
        const targetEnd = text.indexOf(" -\r\n", targetStart + 4);
        const copyText = text.slice(copyStart, targetStart).replace("chn: 0", "chn: 1");
        expect(decode(draft.draftBytes())).toBe(
            text.slice(0, copyStart) + text.slice(targetStart, targetEnd) + copyText + text.slice(targetEnd),
        );
        draft.moveToChannel(copy, 0);
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(duplicate));
        expect(draft.state().outputQualified).toBe(true);
        draft.undo();
        expect(draft.state().outputQualified).toBe(true);
        expect(Array.from(draft.project(draft.plan()))).toEqual(Array.from(draft.draftBytes()));
        draft.redo();
        expect(draft.state().outputQualified).toBe(true);
        expect(Array.from(draft.originalBytes())).toEqual(Array.from(original));
    });
    it("rejects new/invalid channels and last-channel removal atomically, retaining no-op/redo behavior", () => {
        const draft = createInputLineDraft(bytes(), { profileId });
        for (const target of [-1, 32, 0.5, NaN, 31]) expect(() => draft.moveToChannel(0, target)).toThrow();
        expect(() => draft.moveToChannel(0, 1)).toThrow("retain a line");
        const clean = draft.state();
        expect(draft.moveToChannel(0, 0)).toBe(false);
        expect(draft.state()).toBe(clean);
        draft.duplicate(0);
        draft.undo();
        const state = draft.state();
        expect(draft.moveToChannel(0, 0)).toBe(false);
        expect(draft.state()).toBe(state);
        expect(state.redoSteps).toBe(1);
    });
    it("restores quoted original channel spelling and projects repeated channel changes from exact origins", () => {
        const original = new TextEncoder().encode(decode(bytes()).replace("chn: 0", 'chn: "0"'));
        const draft = createInputLineDraft(original, { profileId });
        draft.duplicate(0);
        const baseline = draft.draftBytes();
        const copy = draft.state().rows[1]!.id;
        draft.moveToChannel(copy, 1);
        expect(Array.from(draft.project(draft.plan()))).toEqual(Array.from(draft.draftBytes()));
        draft.moveToChannel(copy, 3);
        expect(Array.from(draft.project(draft.plan()))).toEqual(Array.from(draft.draftBytes()));
        const plan = draft.plan();
        plan.originalBytes.fill(0);
        expect(() => draft.project(plan)).toThrow("exact captured original");
        draft.moveToChannel(copy, 0);
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(baseline));
        expect(Array.from(draft.project(draft.plan()))).toEqual(Array.from(baseline));
        expect(draft.plan().channels).toBeUndefined();
    });
    it("rejects missing, invalid, new, unordered or channel-dropping targets without partial projections", () => {
        const draft = createInputLineDraft(bytes(), { profileId });
        draft.duplicate(0);
        draft.moveToChannel(draft.state().rows[1]!.id, 1);
        const plan = draft.plan();
        for (const channels of [
            [],
            [0, 1, 1, 2],
            [0, 1, 1, 2, 3, 3],
            [0, 1, NaN, 2, 3],
            [0, 1, 0.5, 2, 3],
            [0, 1, -1, 2, 3],
            [0, 1, 32, 2, 3],
            [0, 1, 31, 2, 3],
            [0, 1, 0, 2, 3],
            [0, 1, 1, 2, 2],
        ])
            expect(() => draft.project({ ...plan, channels })).toThrow();
        expect(() => draft.project({ ...plan, origins: [0, 1, 4, 2, 3] })).toThrow("captured line origins");
        expect(Array.from(draft.project(draft.plan()))).toEqual(Array.from(draft.draftBytes()));
        expect(draft.state().undoSteps).toBe(2);
    });
    it("preserves source-plan immutability, redo branches and bounded history after channel movement", () => {
        const draft = createInputLineDraft(bytes(), { profileId });
        draft.duplicate(0);
        const copy = draft.state().rows[1]!.id;
        for (let index = 0; index < 120; index++) draft.moveToChannel(copy, index % 2 ? 0 : 1);
        draft.moveToChannel(copy, 1);
        const expected = draft.draftBytes();
        const plan = draft.plan();
        expect(Object.isFrozen(plan.channels)).toBe(true);
        expect(draft.state().discardedUndoSteps).toBeGreaterThan(0);
        draft.undo();
        draft.duplicate(0);
        expect(Array.from(draft.project(plan))).toEqual(Array.from(expected));
        draft.reset();
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(bytes()));
        expect(Array.from(draft.project(plan))).toEqual(Array.from(expected));
    });
});
