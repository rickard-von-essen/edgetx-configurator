import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRadioPreferencesDraft } from "../../src/features/radio/radioPreferences";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { replaceRadioChecksum } from "../../src/domain/edgetx/checksum";
import { protectedRadioContext } from "../../src/domain/edgetx/radioSettings";
import { applyRadio, modelApplyFixtureBytes, modelApplyProfileId } from "./helpers/modelApplyFixtures";
import { readBlobBytes } from "../../src/services/storage/snapshot";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());
describe("protected radio preference RAM drafts", () => {
    it("changes only existing volume/CRC while retaining calibration, hardware, active references and opaque bytes exactly", async () => {
        const bytes = new Uint8Array(
            await readBlobBytes(applyRadio((text) => text + "futurePreference:\n  raw: '00100'\n")),
        );
        const original = new TextDecoder().decode(bytes);
        const draft = await createRadioPreferencesDraft(bytes, modelApplyProfileId);
        expect(draft.state()).toMatchObject({ volume: 3, originalVolume: 3, dirty: false });
        draft.apply(4);
        const expected = replaceRadioChecksum(
            new TextEncoder().encode(original.replace("speakerVolume: 3", "speakerVolume: 4")),
        );
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(expected));
        const candidate = inspectNativeYaml(draft.draftBytes(), { profileId: modelApplyProfileId });
        expect(candidate.mode).toBe("verification-only");
        expect(candidate.scalarText(["currModel"])).toBe("7");
        expect(candidate.scalarText(["calib", "LH", "mid"])).toBe("1024");
        expect(candidate.scalarText(["futurePreference", "raw"])).toBe("00100");
        expect(await protectedRadioContext(candidate)).toBe(draft.state().protectedSha256);
        expect(Array.from(draft.originalBytes())).toEqual(Array.from(bytes));
    });
    it("preserves no-op and rejected redo branches, original spelling and bounded undo history", async () => {
        const bytes = modelApplyFixtureBytes("RADIO/radio.yml");
        const draft = await createRadioPreferencesDraft(bytes, modelApplyProfileId);
        expect(draft.apply(3)).toBe(false);
        expect(draft.state().undoSteps).toBe(0);
        draft.apply(4);
        draft.apply(5);
        draft.undo();
        const state = draft.state();
        expect(() => draft.apply(12)).toThrow();
        expect(draft.apply(4)).toBe(false);
        expect(draft.state()).toEqual(state);
        draft.redo();
        expect(draft.state().volume).toBe(5);
        draft.apply(3);
        expect(draft.state().dirty).toBe(false);
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(bytes));
        for (let index = 0; index < 105; index++) draft.apply(index % 2 ? 4 : 5);
        expect(draft.state().undoSteps).toBe(100);
        expect(draft.state().discardedUndoSteps).toBeGreaterThan(0);
        draft.reset();
        expect(draft.state()).toMatchObject({
            volume: 3,
            dirty: false,
            undoSteps: 0,
            redoSteps: 0,
            discardedUndoSteps: 0,
        });
        const exposed = draft.draftBytes();
        exposed.fill(0);
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(bytes));
    });
    it("rejects unsupported, corrupt, missing or incomplete protected settings and aborted loading without defaults", async () => {
        const bytes = modelApplyFixtureBytes("RADIO/radio.yml");
        await expect(createRadioPreferencesDraft(bytes, "")).rejects.toThrow("Explicit Pocket");
        await expect(
            createRadioPreferencesDraft(
                new TextEncoder().encode("board: pocket\nsemver: 2.12.4\n"),
                modelApplyProfileId,
            ),
        ).rejects.toThrow("Unqualified");
        for (const change of [
            (text: string) => text.replace(/^speakerVolume:.*(?:\r?\n|$)/mu, ""),
            (text: string) => text.replace(/^ownerRegistrationID:.*(?:\r?\n|$)/mu, ""),
        ])
            await expect(
                createRadioPreferencesDraft(
                    new Uint8Array(await readBlobBytes(applyRadio(change))),
                    modelApplyProfileId,
                ),
            ).rejects.toThrow();
        const abort = new AbortController();
        abort.abort();
        await expect(createRadioPreferencesDraft(bytes, modelApplyProfileId, abort.signal)).rejects.toThrow();
    });
});
