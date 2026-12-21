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
            "inputNames:\n  0: I31\nlogicalSw:\n  0:\n    func: FUNC_AND\n    def: I0,I0\nfuture:\n  srcRaw: I0\n";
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
        expect(inventory.notices.join(" ")).toContain("unknown logical-switch functions");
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
        expect(inventory.references).toHaveLength(2);
        expect(inventory.references[1]).toMatchObject({
            path: ["mixData", 0, "curve", "value"],
            raw: "I0",
            curveTypeRaw: "1",
        });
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
    it.each([
        "FUNC_VEQUAL",
        "FUNC_VALMOSTEQUAL",
        "FUNC_VPOS",
        "FUNC_VNEG",
        "FUNC_APOS",
        "FUNC_ANEG",
        "FUNC_DIFFEGREATER",
        "FUNC_ADIFFEGREATER",
    ])("maps only the declared source operand of %s and retains the raw threshold", (func) => {
        const raw = "!I31,-00100";
        const { inventory, document } = inspect(
            head + `logicalSw:\n  63:\n    func: ${func}\n    def: ${JSON.stringify(raw)}\n    andsw: I0\n`,
        );
        expect(inventory.references).toEqual([
            {
                path: ["logicalSw", "63", "def"],
                raw,
                indexZeroBased: 31,
                inverted: true,
                operandOneBased: 1,
                operandRaw: "!I31",
                functionRaw: func,
            },
        ]);
        expect(inventory.unresolved).toEqual([]);
        expect(inspectInputReferenceImpact(inventory, 31).references).toHaveLength(1);
        expect(document.scalarText(["logicalSw", "63", "def"])).toBe(raw);
    });
    it.each(["FUNC_EQUAL", "FUNC_GREATER", "FUNC_LESS"])(
        "keeps both source operands of %s distinct at one scalar path",
        (func) => {
            const raw = "I0,!I0";
            const { inventory } = inspect(
                head + `logicalSw:\n  0:\n    func: ${func}\n    def: ${JSON.stringify(raw)}\n`,
            );
            expect(
                inventory.references.map((row) => [
                    row.path,
                    row.raw,
                    row.operandOneBased,
                    row.operandRaw,
                    row.inverted,
                ]),
            ).toEqual([
                [["logicalSw", "0", "def"], raw, 1, "I0", false],
                [["logicalSw", "0", "def"], raw, 2, "!I0", true],
            ]);
            expect(inspectInputReferenceImpact(inventory, 0).references).toHaveLength(2);
        },
    );
    it.each(["FUNC_NONE", "FUNC_AND", "FUNC_OR", "FUNC_XOR", "FUNC_STICKY", "FUNC_EDGE", "FUNC_TIMER"])(
        "does not guess Input identities from non-source %s operands",
        (func) => {
            expect(
                inspect(head + `logicalSw:\n  0:\n    func: ${func}\n    def: I0,I31\n    andsw: I0\n`).inventory
                    .references,
            ).toEqual([]);
        },
    );
    it("keeps malformed/unknown families and unsupported source operands visibly partial without guessing Lua splits", () => {
        const { inventory } = inspect(
            head +
                "logicalSw:\n  0:\n    func: FUNC_VPOS\n    def: I0,I31\n  1:\n    func: FUNC_EQUAL\n    def: I31,future(0)\n  2:\n    func: FUNC_NEQUAL\n    def: I0,I31\n  3:\n    func: FUNC_EQUAL\n    def: lua(0,0),I0\n  4:\n    func: constructor\n    def: I0,I31\n  5:\n    func: FUNC_EQUAL\n    def: I0\n",
        );
        expect(inventory.references.map((row) => [row.path[1], row.operandRaw])).toEqual([
            ["0", "I0"],
            ["1", "I31"],
        ]);
        expect(inventory.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: ["logicalSw", "0", "def"],
                    raw: "I0,I31",
                    reason: expect.stringContaining("Threshold operand"),
                }),
                expect.objectContaining({
                    path: ["logicalSw", "1", "def"],
                    reason: expect.stringContaining("Source operand 2"),
                }),
                expect.objectContaining({ path: ["logicalSw", "2", "func"], raw: "FUNC_NEQUAL" }),
                expect.objectContaining({ path: ["logicalSw", "3", "def"], raw: "lua(0,0),I0" }),
                expect.objectContaining({ path: ["logicalSw", "4", "func"], raw: "constructor" }),
                expect.objectContaining({ path: ["logicalSw", "5", "def"], raw: "I0" }),
            ]),
        );
    });
    it("requires canonical logical mapping slots, explicit function/def scalars and matching bounded context", () => {
        const row = "    func: FUNC_EQUAL\n    def: I0,I31\n";
        for (const key of ["01", "64"]) {
            const data = inspect(head + `logicalSw:\n  ${key}:\n${row}`).inventory;
            expect(data.references).toEqual([]);
            expect(data.notices.join(" ")).toContain("bounded canonical zero-based mapping");
        }
        expect(inspect(head + "logicalSw:\n  - func: FUNC_EQUAL\n    def: I0,I31\n").inventory.references).toEqual([]);
        const missing = inspect(
            head +
                "logicalSw:\n  0:\n    func: [FUNC_EQUAL]\n    def: I0,I31\n  1:\n    func: FUNC_EQUAL\n    def: [I0,I31]\n  2:\n    func: FUNC_VPOS\n",
        ).inventory;
        expect(missing.references).toEqual([]);
        expect(missing.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: ["logicalSw", "0", "func"], raw: undefined }),
                expect.objectContaining({ path: ["logicalSw", "1", "def"], raw: undefined }),
                expect.objectContaining({ path: ["logicalSw", "2", "def"], raw: undefined }),
            ]),
        );
        expect(inspect(head + "logicalSw:\n  0:\n" + row, "").inventory.references).toEqual([]);
        const capped = inspect(
            head +
                Array.from({ length: 501 }, (_, index) => `future${index}: keep\n`).join("") +
                "logicalSw:\n  0:\n" +
                row,
        ).inventory;
        expect(capped.scalarLimitReached).toBe(true);
        expect(capped.references).toEqual([]);
    });
    it.each([
        ["expoData", "0"],
        ["expoData", "1"],
        ["mixData", "0"],
        ["mixData", "1"],
    ])(
        "recognizes only canonical %s Diff/Expo source parameters with exact raw identity (type %s)",
        (container, curveTypeRaw) => {
            const original =
                head +
                `${container}:\n  - curve: {type: ${curveTypeRaw}, value: I0}\n  - curve: {type: ${curveTypeRaw}, value: "!I31"}\n`;
            const { inventory, document } = inspect(original);
            expect(inventory.references).toEqual([
                { path: [container, 0, "curve", "value"], raw: "I0", indexZeroBased: 0, inverted: false, curveTypeRaw },
                {
                    path: [container, 1, "curve", "value"],
                    raw: "!I31",
                    indexZeroBased: 31,
                    inverted: true,
                    curveTypeRaw,
                },
            ]);
            expect(inventory.unresolved).toEqual([]);
            expect(inspectInputReferenceImpact(inventory, 0).references).toHaveLength(1);
            expect(new TextDecoder().decode(document.originalBytes())).toBe(original);
        },
    );
    it("keeps numeric, function/custom, unavailable and ambiguous curve parameters unclassified without source defaults", () => {
        const curves = [
            "{type: 0, value: -00100}",
            "{type: 1, value: 65537}",
            "{type: 0, value: gv(0)}",
            "{type: 1, value: Ail}",
            "{type: 2, value: I0}",
            "{type: 3, value: I31}",
            "{type: 01, value: I0}",
            "{type: -0, value: I0}",
            "{type: 1, value: NONE}",
            "{type: 0, value: I32}",
            "{type: 1, value: I01}",
            "{type: 0, value: future(0)}",
            '{type: 1, value: "I0\\n"}',
            "{type: 0, value: 1.5}",
            "{value: I0}",
        ];
        const { inventory } = inspect(head + "mixData:\n" + curves.map((curve) => `  - curve: ${curve}\n`).join(""));
        expect(inventory.references).toEqual([]);
        expect(inventory.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: ["mixData", 4, "curve", "type"], raw: "2" }),
                expect.objectContaining({ path: ["mixData", 5, "curve", "type"], raw: "3" }),
                expect.objectContaining({ path: ["mixData", 6, "curve", "type"], raw: "01" }),
                expect.objectContaining({ path: ["mixData", 7, "curve", "type"], raw: "-0" }),
                expect.objectContaining({
                    path: ["mixData", 8, "curve", "value"],
                    raw: "NONE",
                    reason: expect.stringContaining("ambiguous with literal zero"),
                }),
                expect.objectContaining({ path: ["mixData", 9, "curve", "value"], raw: "I32" }),
                expect.objectContaining({ path: ["mixData", 14, "curve", "type"], raw: undefined }),
            ]),
        );
        expect(inventory.notices.join(" ")).toContain("Bare numeric values are retained without decoding Input IDs");
    });
    it("requires explicit curve metadata shape and matching bounded context without hiding retained raw data", () => {
        const { inventory } = inspect(
            head +
                "expoData:\n  - curve: I0\n  - curve: {type: [1], value: I0}\n  - curve: {type: 0, value: [I0]}\n  - curve: {type: 1}\n",
        );
        expect(inventory.references).toEqual([]);
        expect(inventory.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: ["expoData", 0, "curve"], raw: "I0" }),
                expect.objectContaining({ path: ["expoData", 1, "curve", "type"], raw: undefined }),
                expect.objectContaining({ path: ["expoData", 2, "curve", "value"], raw: undefined }),
                expect.objectContaining({ path: ["expoData", 3, "curve", "value"], raw: undefined }),
            ]),
        );
        const raw = head + "mixData:\n  - curve: {type: 1, value: I0}\n";
        expect(inspect(raw, "").inventory.references).toEqual([]);
        expect(inspect(raw.replace("2.12.4", "2.13.0")).inventory.references).toEqual([]);
        const mapping = inspect(head + "mixData:\n  0:\n    curve: {type: 1, value: I0}\n").inventory;
        expect(mapping.references).toEqual([]);
        expect(mapping.unresolved).toContainEqual(
            expect.objectContaining({ path: ["mixData", "0", "curve", "value"], raw: "I0" }),
        );
        const capped = inspect(
            head +
                Array.from({ length: 501 }, (_, index) => `future${index}: keep\n`).join("") +
                "mixData:\n  - curve: {type: 1, value: I0}\n",
        ).inventory;
        expect(capped.scalarLimitReached).toBe(true);
        expect(capped.references).toEqual([]);
    });
    it.each([
        ["VOLUME", undefined, 1],
        ["BACKLIGHT", undefined, 1],
        ["PLAY_VALUE", undefined, 1],
        ["ADJUST_GVAR", "Src", 3],
        ["ADJUST_GVAR", "SrcRaw", 3],
    ] as const)(
        "recognizes only declared %s special-function source parameters (%s)",
        (functionRaw, modeRaw, operandOneBased) => {
            const definition = (source: string) =>
                modeRaw ? `8,${modeRaw},${source},1` : `${source},1${functionRaw === "PLAY_VALUE" ? ",!1x" : ""}`;
            const original =
                head +
                `customFn:\n  0:\n    func: ${functionRaw}\n    def: ${JSON.stringify(definition("I0"))}\n  63:\n    func: ${functionRaw}\n    def: ${JSON.stringify(definition("!I31"))}\n`;
            const { inventory, document } = inspect(original);
            expect(inventory.references).toEqual([
                {
                    path: ["customFn", "0", "def"],
                    raw: definition("I0"),
                    indexZeroBased: 0,
                    inverted: false,
                    operandOneBased,
                    operandRaw: "I0",
                    specialFunction: modeRaw ? { functionRaw, modeRaw } : { functionRaw },
                },
                {
                    path: ["customFn", "63", "def"],
                    raw: definition("!I31"),
                    indexZeroBased: 31,
                    inverted: true,
                    operandOneBased,
                    operandRaw: "!I31",
                    specialFunction: modeRaw ? { functionRaw, modeRaw } : { functionRaw },
                },
            ]);
            expect(inventory.unresolved).toEqual([]);
            expect(inspectInputReferenceImpact(inventory, 31).references).toHaveLength(1);
            expect(new TextDecoder().decode(document.originalBytes())).toBe(original);
        },
    );
    it("keeps other actions, modes and numeric targets unclassified without guessing Input references", () => {
        const rows = [
            ["OVERRIDE_CHANNEL", "I0,I31,1"],
            ["PLAY_SCRIPT", "I0,1,On"],
            ["RESET", "I0,1"],
            ["ADJUST_GVAR", "0,Cst,I0,1"],
            ["ADJUST_GVAR", "0,IncDec,I0,1"],
            ["ADJUST_GVAR", "0,GVar,I0,1"],
            ["ADJUST_GVAR", "0,src,I0,1"],
            ["ADJUST_GVAR", "9,Src,I0,1"],
            ["ADJUST_GVAR", "01,Src,I0,1"],
            ["FUNC_VOLUME", "I0,1"],
            ["constructor", "I0,1"],
            ["VOLUME", "65537,1"],
            ["VOLUME", "NONE,1"],
            ["VOLUME", "Ail,1"],
            ["ADJUST_GVAR", "0,Src,gv(0),1"],
        ];
        const { inventory } = inspect(
            head +
                "customFn:\n" +
                rows
                    .map(([func, def], index) => `  ${index}:\n    func: ${func}\n    def: ${JSON.stringify(def)}\n`)
                    .join(""),
        );
        expect(inventory.references).toEqual([]);
        expect(inventory.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: ["customFn", "0", "func"], raw: "OVERRIDE_CHANNEL" }),
                expect.objectContaining({ path: ["customFn", "3", "def"], raw: "0,Cst,I0,1" }),
                expect.objectContaining({ path: ["customFn", "5", "def"], raw: "0,GVar,I0,1" }),
                expect.objectContaining({
                    path: ["customFn", "7", "def"],
                    reason: expect.stringContaining("target index 0..8"),
                }),
                expect.objectContaining({ path: ["customFn", "10", "func"], raw: "constructor" }),
                expect.objectContaining({ path: ["customFn", "11", "def"], raw: "65537,1" }),
            ]),
        );
    });
    it("does not substitute enable/repeat defaults or split unsupported Lua definitions", () => {
        const rows = [
            ["VOLUME", "I0,I31"],
            ["PLAY_VALUE", "I31,1,I0"],
            ["ADJUST_GVAR", "0,Src,I0,I31"],
            ["VOLUME", "I0"],
            ["PLAY_VALUE", "I0,1x"],
            ["VOLUME", "lua(0,0),1"],
            ["PLAY_VALUE", "lua(0,0),1,1x"],
            ["ADJUST_GVAR", "0,Src,lua(0,0),1"],
            ["BACKLIGHT", "I0,1\n"],
            ["PLAY_VALUE", "I01,1,1x"],
        ];
        const { inventory } = inspect(
            head +
                "customFn:\n" +
                rows
                    .map(([func, def], index) => `  ${index}:\n    func: ${func}\n    def: ${JSON.stringify(def)}\n`)
                    .join(""),
        );
        expect(inventory.references.map((row) => [row.path[1], row.operandRaw])).toEqual([
            ["0", "I0"],
            ["1", "I31"],
            ["2", "I0"],
        ]);
        expect(inventory.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: ["customFn", "0", "def"],
                    reason: expect.stringContaining("Enable operand"),
                }),
                expect.objectContaining({
                    path: ["customFn", "1", "def"],
                    reason: expect.stringContaining("Repeat operand"),
                }),
                expect.objectContaining({
                    path: ["customFn", "4", "def"],
                    reason: expect.stringContaining("legacy omissions"),
                }),
                expect.objectContaining({ path: ["customFn", "6", "def"], raw: "lua(0,0),1,1x" }),
            ]),
        );
        expect(inventory.notices.join(" ")).toContain("no function, script, switch state, flag or hardware behavior");
    });
    it("requires canonical model slots, explicit function/def scalars and matching context at the scalar cap", () => {
        const row = "    func: VOLUME\n    def: I0,1\n";
        for (const key of ["01", "64"]) {
            const data = inspect(head + `customFn:\n  ${key}:\n${row}`).inventory;
            expect(data.references).toEqual([]);
            expect(data.notices.join(" ")).toContain("bounded canonical zero-based model mapping");
        }
        expect(inspect(head + "customFn:\n  - func: VOLUME\n    def: I0,1\n").inventory.references).toEqual([]);
        const missing = inspect(
            head +
                "customFn:\n  0:\n    func: [VOLUME]\n    def: I0,1\n  1:\n    func: VOLUME\n    def: [I0,1]\n  2:\n    func: VOLUME\n",
        ).inventory;
        expect(missing.references).toEqual([]);
        expect(missing.unresolved).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: ["customFn", "0", "func"], raw: undefined }),
                expect.objectContaining({ path: ["customFn", "1", "def"], raw: undefined }),
                expect.objectContaining({ path: ["customFn", "2", "def"], raw: undefined }),
            ]),
        );
        expect(inspect(head + "customFn:\n  0:\n" + row, "").inventory.references).toEqual([]);
        expect(inspect(head.replace("2.12.4", "2.13.0") + "customFn:\n  0:\n" + row).inventory.references).toEqual([]);
        expect(inspect("semver: 2.12.4\nboard: pocket\ncustomFn:\n  0:\n" + row).inventory.references).toEqual([]);
        const capped = inspect(
            head +
                Array.from({ length: 501 }, (_, index) => `future${index}: keep\n`).join("") +
                "customFn:\n  0:\n" +
                row,
        ).inventory;
        expect(capped.scalarLimitReached).toBe(true);
        expect(capped.references).toEqual([]);
    });
});
