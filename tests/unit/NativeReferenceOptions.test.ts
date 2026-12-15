import { describe, expect, it } from "vitest";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import {
    inspectNativeReferenceScalars,
    nativeReferenceChoices,
    nativeReferenceView,
    selectNativeReference,
} from "../../src/domain/edgetx/referenceOptions";

const profileId = POCKET_2_12_4.id;
describe("qualified native reference options", () => {
    it("uses pinned Inputs source filters without changing generic or percent-source contexts", () => {
        const inputs = nativeReferenceChoices("source", profileId, "Ail", "input-source")
            .filter((choice) => choice.available)
            .map((choice) => choice.raw);
        expect(inputs).not.toContain("NONE");
        expect(inputs).not.toContain("I0");
        expect(inputs).not.toContain("!I31");
        expect(inputs).toEqual(expect.arrayContaining(["Ele", "gv(0)", "ch(0)", "tr(0)", "SA", "ls(1)"]));
        expect(selectNativeReference("source", profileId, "Ail", "I0").available).toBe(true);
        expect(() => selectNativeReference("source", profileId, "Ail", "I0", "input-source")).toThrow(
            "declared available",
        );
        expect(selectNativeReference("source", profileId, "gv(0)", "I0", "input-percent").available).toBe(true);
        expect(() => selectNativeReference("source", profileId, "gv(0)", "NONE", "input-percent")).toThrow();
    });
    it("offers only declared Pocket controls/positions and bounded index families without generic-radio defaults", () => {
        const sources = nativeReferenceChoices("source", profileId, "NONE").map((choice) => choice.raw);
        const switches = nativeReferenceChoices("switch", profileId, "NONE").map((choice) => choice.raw);
        expect(sources).toEqual(
            expect.arrayContaining(["!P1", "!SA", "I0", "!I31", "ch(31)", "tr(15)", "gv(8)", "ls(64)"]),
        );
        expect(switches).toEqual(expect.arrayContaining(["SA0", "!SA2", "SB1", "!SC1", "L64", "!FM8"]));
        for (const raw of ["I32", "I01", "ch(32)", "tr(16)", "gv(9)", "ls(0)", "S1", "!NONE", "!MAX"])
            expect(sources).not.toContain(raw);
        for (const raw of ["SA1", "SD1", "SE1", "SF0", "SB3", "L0", "L65", "FM9", "!NONE"])
            expect(switches).not.toContain(raw);
    });
    it.each([
        ["source", "!I31", { kind: "input", indexZeroBased: 31, inverted: true }, "Input 32"],
        ["source", "ch(31)", { kind: "channel", indexZeroBased: 31 }, "Channel 32"],
        ["source", "!tr(15)", { kind: "trainer-channel", indexZeroBased: 15, inverted: true }, "Trainer channel 16"],
        ["source", "gv(8)", { kind: "global-variable", indexZeroBased: 8 }, "GV 9"],
        ["source", "!ls(64)", { kind: "logical-switch-source", numberOneBased: 64, inverted: true }, "L64"],
        ["switch", "!SB1", { kind: "physical-switch", positionZeroBased: 1, inverted: true }, "position 1"],
        ["switch", "!L64", { kind: "logical-switch", numberOneBased: 64, inverted: true }, "L64"],
        ["switch", "FM8", { kind: "flight-mode", indexZeroBased: 8 }, "Flight mode 8"],
    ] as const)(
        "selects %s %s with its native index/inversion meaning and explicit label",
        (kind, raw, reference, label) => {
            const selected = selectNativeReference(kind, profileId, "NONE", raw);
            expect(selected.raw).toBe(raw);
            expect(selected.reference).toMatchObject(reference);
            expect(selected.label).toContain(label);
            expect(selected.unit).toBe(kind === "source" ? "native-source" : "native-switch");
        },
    );
    it("retains unavailable/current raw references without selecting NONE or guessing unsupported families", () => {
        const raw = "telemetry-future(001)";
        const options = nativeReferenceChoices("source", profileId, raw);
        expect(options[0]).toMatchObject({ raw, available: false, reference: { kind: "unknown", raw } });
        expect(options[0]!.label).toContain("Unavailable raw token");
        expect(() => selectNativeReference("source", profileId, raw, raw)).toThrow("unknown raw values");
        expect(() => selectNativeReference("switch", profileId, "NONE", "SA1")).toThrow("declared available");
        expect(() => selectNativeReference("source", profileId, "NONE", "SB1")).toThrow("declared available");
        const unverified = nativeReferenceChoices("source", "", "I0");
        expect(unverified.map((choice) => choice.raw)).toEqual(["I0"]);
        expect(unverified[0]!.available).toBe(false);
        expect(() => selectNativeReference("source", "", "I0", "NONE")).toThrow("Explicit Pocket");
    });
    it("keeps an existing legacy spelling byte-exact until an explicit different choice", () => {
        const legacy = "\\!SB0";
        const options = nativeReferenceChoices("switch", profileId, legacy);
        expect(options[0]).toMatchObject({ raw: legacy, available: true });
        expect(selectNativeReference("switch", profileId, legacy, legacy).raw).toBe(legacy);
        expect(nativeReferenceView("switch", profileId, legacy).reference).toMatchObject({
            kind: "physical-switch",
            control: "SB",
            positionZeroBased: 0,
            inverted: true,
        });
        expect(selectNativeReference("switch", profileId, legacy, "!SC1").raw).toBe("!SC1");
    });
    it("inspects actual raw source/switch and curve/telemetry fields without inventing mappings or units", () => {
        const scalars = [
            { path: ["mixData", 0, "srcRaw"], text: "!I0" },
            { path: ["mixData", 0, "weight"], text: "gv(8)" },
            { path: ["mixData", 0, "offset"], text: "0" },
            { path: ["timers", 0, "swtch"], text: "\\!SB0" },
            { path: ["mixData", 0, "curve", "value"], text: "0007" },
            { path: ["telemetrySensors", 0, "unit"], text: "future-unit" },
        ];
        const rows = inspectNativeReferenceScalars("model", scalars, profileId);
        expect(rows).toHaveLength(5);
        expect(rows[0]).toMatchObject({ raw: "!I0", kind: "source", available: true, unit: "native-source" });
        expect(rows[1]).toMatchObject({ raw: "gv(8)", unit: "percent-reference" });
        expect(rows[2]).toMatchObject({ raw: "\\!SB0", kind: "switch", available: true });
        expect(rows[3]).toMatchObject({ raw: "0007", kind: "curve", unit: "unqualified", available: false });
        expect(rows[4]).toMatchObject({ raw: "future-unit", kind: "telemetry", unit: "unqualified", available: false });
        expect(rows[3]!.description).toContain("without an ID or unit mapping");
        expect(inspectNativeReferenceScalars("model", scalars, "")[0]).toMatchObject({
            raw: "!I0",
            available: false,
            unit: "unqualified",
        });
        expect(scalars[4]!.text).toBe("0007");
    });
});
