import { describe, expect, it } from "vitest";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../src/domain/edgetx/profile";
import {
    inspectInputReferenceImpact,
    inspectModelInputReferences,
} from "../../src/features/models/modelInputReferences";

const head = "semver: 2.12.4\nheader:\n  name: Trainer\n";
const line = (channel = "0", source = "Ail", weight = "100", mode = "3") =>
    `  - chn: ${channel}\n    mode: ${mode}\n    srcRaw: ${JSON.stringify(source)}\n    weight: ${JSON.stringify(weight)}\n`;
function inspect(text: string, profileId: string = profile.id) {
    const document = inspectNativeYaml(new TextEncoder().encode(text), { profileId });
    return { document, inventory: inspectModelInputReferences(document, profileId) };
}

describe("read-only recognized Inputs references", () => {
    it("matches native index identity and inversion across repeated definitions and source-valued fields", () => {
        const original =
            head +
            "expoData:\n" +
            line("0", "Ail", "I31") +
            line("0", "Ele", "!I0") +
            line("31", "Thr") +
            'mixData:\n  - srcRaw: "!I0"\n    weight: I0\n    offset: "!I31"\n  - srcRaw: ch(0)\n    weight: gv(0)\n    offset: -00100\n' +
            "inputNames:\n  0: I31\nlogicalSw:\n  0:\n    val1: I0\nfuture:\n  srcRaw: I0\n";
        const { document, inventory } = inspect(original);
        expect(inventory.contextQualified).toBe(true);
        expect(inventory.definitions.map((row) => row.indexZeroBased)).toEqual([0, 0, 31]);
        expect(inventory.references).toEqual([
            { path: ["expoData", 0, "weight"], raw: "I31", indexZeroBased: 31, inverted: false },
            { path: ["expoData", 1, "weight"], raw: "!I0", indexZeroBased: 0, inverted: true },
            { path: ["mixData", 0, "srcRaw"], raw: "!I0", indexZeroBased: 0, inverted: true },
            { path: ["mixData", 0, "weight"], raw: "I0", indexZeroBased: 0, inverted: false },
            { path: ["mixData", 0, "offset"], raw: "!I31", indexZeroBased: 31, inverted: true },
        ]);
        const impact = inspectInputReferenceImpact(inventory, 0);
        expect(impact.definitions).toHaveLength(2);
        expect(impact.references).toHaveLength(3);
        expect(inspectInputReferenceImpact(inventory, 30).references).toEqual([]);
        expect(inventory.unresolved).toEqual([]);
        expect(inventory.notices.join(" ")).toContain("Coverage is partial");
        expect(inventory.notices.join(" ")).toContain("logical-switch operands");
        expect(new TextDecoder().decode(document.originalBytes())).toBe(original);
        expect(Object.isFrozen(inventory.references[0]!.path)).toBe(true);
        expect(Object.isFrozen(impact.references)).toBe(true);
    });
    it("retains unknown and context-excluded source tokens without false references or implicit definitions", () => {
        const raw = "<b>" + "z".repeat(300);
        const { inventory } = inspect(
            head +
                "expoData:\n" +
                line("0", "I0") +
                line("01", "Ail") +
                line("31", "Thr", "100", "0") +
                `mixData:\n  - srcRaw: I01\n    weight: I32\n    offset: ${raw}\n`,
        );
        expect(inventory.definitions).toEqual([]);
        expect(inventory.references).toEqual([]);
        expect(inventory.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: ["expoData", 0, "srcRaw"],
                    raw: "I0",
                    reason: expect.stringContaining("excluded"),
                }),
                expect.objectContaining({ path: ["mixData", 0, "offset"], raw }),
            ]),
        );
        expect(inventory.unresolved.filter((row) => row.path[2] === "chn")).toHaveLength(3);
    });
    it.each([
        [head + "mixData:\n  - srcRaw: I0\n", ""],
        [head.replace("2.12.4", "2.13.0") + "mixData:\n  - srcRaw: I0\n", profile.id],
        ["semver: 2.12.4\nboard: pocket\nmixData:\n  - srcRaw: I0\n", profile.id],
        [head + "alias: &a I0\nvalue: *a\n", profile.id],
    ])("does not map unsupported profile, version, kind or structure", (text, profileId) => {
        const { inventory } = inspect(text, profileId);
        expect(inventory.contextQualified).toBe(false);
        expect(inventory.references).toEqual([]);
        expect(inventory.definitions).toEqual([]);
        expect(inventory.notices.join(" ")).toContain("Unqualified context");
        expect(() => inspectInputReferenceImpact(inventory, 0)).toThrow("explicit qualified");
    });
    it("rejects map and oversized collections and exposes non-scalar known paths", () => {
        const { inventory } = inspect(
            head + "expoData:\n  - chn: [0]\n    srcRaw: [I0]\nmixData:\n  0:\n    srcRaw: I0\n",
        );
        expect(inventory.references).toEqual([]);
        expect(inventory.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: ["expoData", 0, "chn"], raw: undefined }),
                expect.objectContaining({ path: ["expoData", 0, "srcRaw"], raw: undefined }),
                expect.objectContaining({ path: ["mixData", "0", "srcRaw"], raw: "I0" }),
            ]),
        );
        expect(inventory.notices.join(" ")).toContain("mixData is absent or not a bounded");
        const tooMany = inspect(head + "mixData:\n" + "  - srcRaw: I0\n".repeat(65)).inventory;
        expect(tooMany.references).toEqual([]);
        expect(tooMany.notices.join(" ")).toContain("not a bounded ordered sequence");
    });
    it("keeps captured rows at the scalar cap and does not classify hidden source-like tokens", () => {
        const { inventory } = inspect(
            head +
                "mixData:\n  - srcRaw: I0\n    curve:\n      type: 1\n      value: I0\n" +
                "future:\n" +
                Array.from({ length: 501 }, (_, index) => `  key${index}: I0\n`).join("") +
                "expoData:\n" +
                line(),
        );
        expect(inventory.scalarLimitReached).toBe(true);
        expect(inventory.references).toHaveLength(1);
        expect(inventory.definitions).toEqual([]);
        expect(inventory.notices.join(" ")).toContain("first 500 scalar fields");
        expect(inventory.notices.join(" ")).toContain("curve source parameters");
    });
    it("rejects invalid impact selections and never infers empty collections", () => {
        const { inventory } = inspect(head);
        for (const index of [-1, 32, 0.5, NaN, Infinity])
            expect(() => inspectInputReferenceImpact(inventory, index)).toThrow("zero-based Pocket Input");
        expect(inspectInputReferenceImpact(inventory, 0).definitions).toEqual([]);
        expect(inventory.notices.join(" ")).toContain("no empty/default collection");
    });
});
