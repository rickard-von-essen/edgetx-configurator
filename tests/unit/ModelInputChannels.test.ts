import { describe, expect, it } from "vitest";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";

const profileId = POCKET_2_12_4.id;
const bytes = () => modelApplyFixtureBytes("MODELS/model07.yml");
const decode = (value: Uint8Array) => new TextDecoder().decode(value);
describe("guarded captured-channel RAM movement", () => {
    it("changes only the selected channel token/order, gates output, and restores exact qualified fragments on return/undo", () => {
        const original = bytes();
        const draft = createInputLineDraft(original, { profileId });
        draft.duplicate(0);
        const duplicate = draft.draftBytes();
        const copy = draft.state().rows[1]!.id;
        draft.moveToChannel(copy, 1);
        expect(draft.state().rows.map((row) => row.channel)).toEqual(["0", "1", "1", "2", "3"]);
        expect(draft.state().outputQualified).toBe(false);
        expect(() => draft.plan()).toThrow("no partial output");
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
        expect(draft.state().outputQualified).toBe(false);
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
    it("restores quoted original channel spelling and refuses stale or changed-channel plan projection", () => {
        const original = new TextEncoder().encode(decode(bytes()).replace("chn: 0", 'chn: "0"'));
        const draft = createInputLineDraft(original, { profileId });
        draft.duplicate(0);
        const baseline = draft.draftBytes();
        const copy = draft.state().rows[1]!.id;
        draft.moveToChannel(copy, 1);
        expect(() => draft.plan()).toThrow("RAM-only");
        draft.moveToChannel(copy, 0);
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(baseline));
        expect(Array.from(draft.project(draft.plan()))).toEqual(Array.from(baseline));
    });
});
