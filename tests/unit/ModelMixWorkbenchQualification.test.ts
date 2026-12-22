import { describe, expect, it } from "vitest";
import { compareEmptyMixesQualification } from "../../src/features/models/modelMixWorkbenchQualification";

const encode = (text: string) => new Uint8Array(new TextEncoder().encode(text));
const model =
    "semver: 2.12.4\nheader: {name: Trainer}\nexpoData:\n  - {mode: 3, chn: 0, srcRaw: Ail, weight: 100}\nopaque: retained\n";
const expected = model + "mixData: []\n";

describe("comparison-only empty Mixes serialization", () => {
    it("admits only the omitted empty collection while comparing the entire remaining model", () => {
        expect(() => compareEmptyMixesQualification(encode(expected), encode(model))).not.toThrow();
        for (const changed of [
            model.replace("Trainer", "Changed"),
            model.replace("weight: 100", "weight: 75"),
            model.replace("opaque: retained\n", ""),
            model + "extra: added\n",
            model.replace("opaque: retained", "opaque: [retained]"),
            model.replace("2.12.4", "2.11.0"),
        ])
            expect(() => compareEmptyMixesQualification(encode(expected), encode(changed))).toThrow();
    });
    it("rejects nonempty, absent, null, malformed and still-present collection shapes", () => {
        for (const before of [
            model,
            model + "mixData:\n",
            model + "mixData: {}\n",
            model + "mixData: [{destCh: 0, srcRaw: I0, weight: 100}]\n",
            expected + "mixData: []\n",
        ])
            expect(() => compareEmptyMixesQualification(encode(before), encode(model))).toThrow();
        for (const after of [
            expected,
            model + "mixData:\n",
            model + "mixData: {}\n",
            model + "mixData: [{destCh: 0, srcRaw: I0, weight: 100}]\n",
            model + "opaque: duplicate\n",
        ])
            expect(() => compareEmptyMixesQualification(encode(expected), encode(after))).toThrow();
        expect(() => compareEmptyMixesQualification(new Uint8Array(1024 * 1024 + 1), encode(model))).toThrow("1 MiB");
        expect(() => compareEmptyMixesQualification(encode(expected), new Uint8Array(1024 * 1024 + 1))).toThrow(
            "1 MiB",
        );
    });
});
