import type { NativePath } from "../../domain/edgetx/fields";
import { fieldRule } from "../../domain/edgetx/fields";
import type { NativeDocument } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../domain/edgetx/profile";
import { nativeReferenceView } from "../../domain/edgetx/referenceOptions";

export interface InputDefinitionLocation {
    readonly path: NativePath;
    readonly raw: string;
    readonly indexZeroBased: number;
}
export interface InputReferenceLocation extends InputDefinitionLocation {
    readonly inverted: boolean;
    readonly operandOneBased?: 1 | 2 | 3;
    readonly operandRaw?: string;
    readonly functionRaw?: string;
    readonly curveTypeRaw?: "0" | "1";
    readonly specialFunction?: {
        readonly functionRaw: "VOLUME" | "BACKLIGHT" | "PLAY_VALUE" | "ADJUST_GVAR";
        readonly modeRaw?: "Src" | "SrcRaw";
    };
}
export interface UnresolvedInputLocation {
    readonly path: NativePath;
    readonly raw: string | undefined;
    readonly reason: string;
}
export interface ModelInputReferenceInventory {
    readonly contextQualified: boolean;
    readonly scalarLimitReached: boolean;
    readonly definitions: readonly InputDefinitionLocation[];
    readonly references: readonly InputReferenceLocation[];
    readonly unresolved: readonly UnresolvedInputLocation[];
    readonly notices: readonly string[];
}

const logicalSourceOperandCounts: Readonly<Record<string, 0 | 1 | 2>> = Object.freeze({
    FUNC_VEQUAL: 1,
    FUNC_VALMOSTEQUAL: 1,
    FUNC_VPOS: 1,
    FUNC_VNEG: 1,
    FUNC_APOS: 1,
    FUNC_ANEG: 1,
    FUNC_DIFFEGREATER: 1,
    FUNC_ADIFFEGREATER: 1,
    FUNC_EQUAL: 2,
    FUNC_GREATER: 2,
    FUNC_LESS: 2,
    FUNC_NONE: 0,
    FUNC_AND: 0,
    FUNC_OR: 0,
    FUNC_XOR: 0,
    FUNC_EDGE: 0,
    FUNC_TIMER: 0,
    FUNC_STICKY: 0,
});

export function inspectModelInputReferences(
    document: NativeDocument,
    profileId?: string,
    scalars = document.readOnlyScalars(501),
): ModelInputReferenceInventory {
    const contextQualified =
        document.structurallyReadable &&
        document.kind === "model" &&
        document.version === profile.version &&
        profileId === profile.id;
    const definitions: InputDefinitionLocation[] = [];
    const references: InputReferenceLocation[] = [];
    const unresolved: UnresolvedInputLocation[] = [];
    const notices = [
        "Coverage is partial, never a complete reference-update or renumbering plan. Counts describe captured original data, not a pending or applied RAM draft.",
        "Only active expoData channel declarations, existing C01 srcRaw/weight/offset paths and canonical Diff/Expo curve source parameters in expoData/mixData, plus pinned source operands in logicalSw.def and qualified model customFn.def contexts, are recognized. Input names, other curve/function contexts, unknown logical-switch functions, heli, telemetry, scripts and all other fields remain unclassified.",
        "Logical-switch source operands are counted individually at the original def scalar path with a one-based operand number. Switch/threshold/timer operands and andsw are never mapped as Input sources; no logical function, threshold, timing or firmware behavior is evaluated.",
        "Curve source parameters require explicit canonical type 0 (Diff) or 1 (Expo). Bare numeric values are retained without decoding Input IDs; function/custom/unknown curve contexts stay unclassified. No source-valued curve, GVar, threshold or firmware behavior is evaluated or graphed.",
        "Model special-function references require complete explicit VOLUME/BACKLIGHT/PLAY_VALUE definitions or ADJUST_GVAR Src/SrcRaw mode. Other actions/modes, numeric IDs, switch/enable/repeat operands and global/radio functions remain unclassified; no function, script, switch state, flag or hardware behavior is executed/evaluated.",
        "Missing definitions or zero recognized references do not prove an unused Input, complete coverage, or physical/model availability. No source/radio writes or data changes are enabled.",
    ];
    const reject = (path: NativePath, raw: string | undefined, reason: string) =>
        unresolved.push(Object.freeze({ path: Object.freeze([...path]), raw, reason }));
    if (!contextQualified)
        notices.push(
            "Unqualified context: a structurally readable model, pinned v2.12.4 version and explicitly selected Pocket ELRS profile are required. Raw locations remain unmapped.",
        );
    if (scalars.length > 500)
        notices.push("Only the first 500 scalar fields are inspected; additional original data is retained.");
    const collections = new Map<string, boolean>();
    for (const [name, maximum] of [
        ["expoData", profile.inputLineCount],
        ["mixData", profile.mixCount],
    ] as const) {
        const keys = document.childKeys([name]);
        const supported =
            keys !== undefined &&
            keys.length <= maximum &&
            keys.every(
                (key, index) =>
                    typeof key === "number" &&
                    key === index &&
                    document.childKeys([name, key])?.every((field) => typeof field === "string"),
            );
        collections.set(name, supported);
        if (!supported)
            notices.push(
                `${name} is absent or not a bounded ordered sequence of mappings; its locations are not qualified and no empty/default collection is inferred.`,
            );
        if (!supported || !contextQualified) continue;
        for (const key of keys ?? []) {
            for (const field of name === "expoData"
                ? ["srcRaw", "weight", "offset", "chn"]
                : ["srcRaw", "weight", "offset"]) {
                if (
                    document.childKeys([name, key])?.includes(field) &&
                    document.scalarText([name, key, field]) === undefined
                )
                    reject([name, key, field], undefined, "Non-scalar known-path field remains unclassified.");
            }
            if (document.childKeys([name, key])?.includes("curve")) {
                const curvePath = [name, key, "curve"];
                const curveKeys = document.childKeys(curvePath);
                if (!curveKeys || curveKeys.some((field) => typeof field !== "string"))
                    reject(
                        curvePath,
                        document.scalarText(curvePath),
                        "Curve metadata is not a mapping; no parameter defaults are inferred.",
                    );
                else
                    for (const field of ["type", "value"])
                        if (document.scalarText([...curvePath, field]) === undefined)
                            reject(
                                [...curvePath, field],
                                undefined,
                                "Missing/non-scalar curve parameter remains unclassified; no default is inferred.",
                            );
            }
        }
    }
    const logicalKeys = document.childKeys(["logicalSw"]);
    const logicalSupported =
        logicalKeys !== undefined &&
        logicalKeys.length <= profile.logicalSwitchCount &&
        logicalKeys.every(
            (key) =>
                typeof key === "string" &&
                /^(0|[1-9]\d*)$/u.test(key) &&
                Number(key) < profile.logicalSwitchCount &&
                document.childKeys(["logicalSw", key])?.every((field) => typeof field === "string"),
        );
    if (!logicalSupported)
        notices.push(
            "logicalSw is absent or not a bounded canonical zero-based mapping; no logical-switch references or defaults are inferred from it.",
        );
    else
        for (const key of logicalKeys ?? []) {
            for (const field of ["func", "def"]) {
                if (
                    document.scalarText(["logicalSw", key, field]) === undefined &&
                    !(field === "def" && document.scalarText(["logicalSw", key, "func"]) === "FUNC_NONE")
                )
                    reject(
                        ["logicalSw", key, field],
                        undefined,
                        "Missing/non-scalar logical-switch field remains unclassified; no default is inferred.",
                    );
            }
        }
    const specialKeys = document.childKeys(["customFn"]);
    const specialSupported =
        specialKeys !== undefined &&
        specialKeys.length <= profile.specialFunctionCount &&
        specialKeys.every(
            (key) =>
                typeof key === "string" &&
                /^(0|[1-9]\d*)$/u.test(key) &&
                Number(key) < profile.specialFunctionCount &&
                document.childKeys(["customFn", key])?.every((field) => typeof field === "string"),
        );
    if (!specialSupported)
        notices.push(
            "customFn is absent or not a bounded canonical zero-based model mapping; no special-function references/defaults are inferred.",
        );
    else
        for (const key of specialKeys ?? [])
            for (const field of ["func", "def"])
                if (document.scalarText(["customFn", key, field]) === undefined)
                    reject(
                        ["customFn", key, field],
                        undefined,
                        "Missing/non-scalar special-function field remains unclassified; no default is inferred.",
                    );
    for (const scalar of scalars.slice(0, 500)) {
        const { path, text: raw } = scalar;
        const [container, row, field] = path;
        if (path.length === 3 && container === "customFn" && row !== undefined && field === "def") {
            if (!contextQualified || !specialSupported) {
                reject(
                    path,
                    raw,
                    "Special-function definition has unqualified model context or collection; raw operands are not mapped.",
                );
                continue;
            }
            const functionRaw = document.scalarText([container, row, "func"]);
            const operands = raw.split(",");
            let sourceIndex: 0 | 2;
            let specialFunction: NonNullable<InputReferenceLocation["specialFunction"]>;
            if (functionRaw === "VOLUME" || functionRaw === "BACKLIGHT" || functionRaw === "PLAY_VALUE") {
                if (operands.length !== (functionRaw === "PLAY_VALUE" ? 3 : 2) || /[\r\n]/u.test(raw)) {
                    reject(
                        path,
                        raw,
                        "Complete explicit source/enable/repeat arity is required; legacy omissions, malformed or Lua/comma-bearing definitions remain raw without defaults.",
                    );
                    continue;
                }
                sourceIndex = 0;
                specialFunction = Object.freeze({ functionRaw });
            } else if (functionRaw === "ADJUST_GVAR") {
                const [targetRaw, modeRaw] = operands;
                if (
                    operands.length !== 4 ||
                    /[\r\n]/u.test(raw) ||
                    targetRaw === undefined ||
                    !/^(0|[1-9]\d*)$/u.test(targetRaw) ||
                    Number(targetRaw) >= profile.gvarCount
                ) {
                    reject(
                        path,
                        raw,
                        "Adjust-GVar requires an explicit target index 0..8 and four single-line operands; no target/mode/default is inferred.",
                    );
                    continue;
                }
                if (modeRaw !== "Src" && modeRaw !== "SrcRaw") {
                    reject(
                        path,
                        raw,
                        "Only explicit Src/SrcRaw modes qualify Input-source parameters; Cst/IncDec/GVar or unknown modes remain unclassified.",
                    );
                    continue;
                }
                sourceIndex = 2;
                specialFunction = Object.freeze({ functionRaw, modeRaw });
            } else {
                if (functionRaw !== undefined)
                    reject(
                        [container, row, "func"],
                        functionRaw,
                        "Function is outside the qualified special-function Input-source subset; no action/enum mapping is inferred.",
                    );
                reject(
                    path,
                    raw,
                    "Missing/unqualified special-function source context; other action parameters remain raw.",
                );
                continue;
            }
            const problems: string[] = [];
            const enabled = operands[sourceIndex + 1];
            if (enabled !== "0" && enabled !== "1")
                problems.push("Enable operand is not explicit 0/1 and is never an Input source; no flag is defaulted.");
            const repeat = operands[2];
            if (
                functionRaw === "PLAY_VALUE" &&
                (repeat === undefined || (repeat !== "1x" && repeat !== "!1x" && !/^-?\d+$/u.test(repeat)))
            )
                problems.push(
                    "Repeat operand is unqualified and is never an Input source; no repeat/enable default is inferred.",
                );
            const operandRaw = operands[sourceIndex];
            if (operandRaw === undefined) {
                reject(
                    path,
                    raw,
                    "Missing special-function source operand remains unclassified; no default is inferred.",
                );
                continue;
            }
            const choice = nativeReferenceView("source", profileId, operandRaw);
            if (choice.reference.kind === "unknown") problems.push(choice.reference.reason);
            else if (choice.reference.kind === "input")
                references.push(
                    Object.freeze({
                        path: Object.freeze([...path]),
                        raw,
                        indexZeroBased: choice.reference.indexZeroBased,
                        inverted: choice.reference.inverted,
                        operandOneBased: sourceIndex === 0 ? 1 : 3,
                        operandRaw,
                        specialFunction,
                    }),
                );
            if (problems.length) reject(path, raw, problems.join(" "));
            continue;
        }
        if (
            path.length === 4 &&
            (container === "expoData" || container === "mixData") &&
            row !== undefined &&
            field === "curve" &&
            path[3] === "value"
        ) {
            if (/^-?\d+$/u.test(raw)) continue;
            if (!contextQualified || !collections.get(container)) {
                reject(
                    path,
                    raw,
                    "Curve source parameter has unqualified context or collection; raw value is not mapped.",
                );
                continue;
            }
            const curveTypeRaw = document.scalarText([container, row, "curve", "type"]);
            if (curveTypeRaw !== "0" && curveTypeRaw !== "1") {
                if (curveTypeRaw !== undefined)
                    reject(
                        [container, row, "curve", "type"],
                        curveTypeRaw,
                        "Only canonical Diff 0 / Expo 1 types qualify source-parameter references.",
                    );
                reject(
                    path,
                    raw,
                    "Function/custom/missing/unknown curve context remains unclassified; no Input reference is inferred.",
                );
                continue;
            }
            const choice = nativeReferenceView("source", profileId, raw);
            if (choice.reference.kind === "unknown") reject(path, raw, choice.reference.reason);
            else if (choice.reference.kind === "none")
                reject(
                    path,
                    raw,
                    "NONE is ambiguous with literal zero in pinned source-number parameters; no reference/default is inferred.",
                );
            else if (choice.reference.kind === "input")
                references.push(
                    Object.freeze({
                        path: Object.freeze([...path]),
                        raw,
                        indexZeroBased: choice.reference.indexZeroBased,
                        inverted: choice.reference.inverted,
                        curveTypeRaw,
                    }),
                );
            continue;
        }
        if (path.length === 3 && container === "logicalSw" && row !== undefined && field === "def") {
            if (!contextQualified || !logicalSupported) {
                reject(
                    path,
                    raw,
                    "Logical-switch definition has unqualified context or collection; raw operands are not mapped.",
                );
                continue;
            }
            const functionRaw = document.scalarText([container, row, "func"]);
            const count =
                functionRaw !== undefined && Object.hasOwn(logicalSourceOperandCounts, functionRaw)
                    ? logicalSourceOperandCounts[functionRaw]
                    : undefined;
            if (count === undefined) {
                if (functionRaw !== undefined)
                    reject(
                        [container, row, "func"],
                        functionRaw,
                        "Unknown pinned native logical-switch function; no operand family is guessed.",
                    );
                reject(path, raw, "Missing/unknown pinned logical-switch function; raw operands remain unclassified.");
                continue;
            }
            if (count === 0) continue;
            const operands = raw.split(",");
            if (operands.length !== 2 || /[\r\n]/u.test(raw)) {
                reject(
                    path,
                    raw,
                    "Only two explicit single-line operands are inspected; malformed, Lua/comma-bearing or other unsupported definitions remain raw.",
                );
                continue;
            }
            const problems: string[] = [];
            const threshold = operands[1];
            if (count === 1 && (threshold === undefined || !/^-?\d+$/u.test(threshold)))
                problems.push("Threshold operand is not a numeric literal and is never mapped as an Input source.");
            for (const [index, operandRaw] of operands.entries()) {
                if (index >= count) break;
                const choice = nativeReferenceView("source", profileId, operandRaw);
                if (choice.reference.kind === "unknown")
                    problems.push(`Source operand ${index + 1}: ${choice.reference.reason}`);
                else if (choice.reference.kind === "input")
                    references.push(
                        Object.freeze({
                            path: Object.freeze([...path]),
                            raw,
                            indexZeroBased: choice.reference.indexZeroBased,
                            inverted: choice.reference.inverted,
                            operandOneBased: index === 0 ? 1 : 2,
                            operandRaw,
                            functionRaw,
                        }),
                    );
            }
            if (problems.length) reject(path, raw, problems.join(" "));
            continue;
        }
        if (path.length === 3 && container === "expoData" && row !== undefined && field === "chn") {
            const mode = document.scalarText([container, row, "mode"]);
            const source = document.scalarText([container, row, "srcRaw"]);
            if (
                contextQualified &&
                collections.get(container) &&
                /^(0|[1-9]\d*)$/u.test(raw) &&
                Number(raw) < profile.inputCount &&
                mode !== undefined &&
                /^[1-3]$/u.test(mode) &&
                source !== undefined &&
                nativeReferenceView("source", profileId, source, "input-source").available
            )
                definitions.push(Object.freeze({ path: Object.freeze([...path]), raw, indexZeroBased: Number(raw) }));
            else
                reject(
                    path,
                    raw,
                    "Channel declaration requires qualified context/sequence, canonical channel index and explicit active mode/Inputs source; no definition is inferred.",
                );
            continue;
        }
        const rule = fieldRule("model", path);
        if (rule?.kind !== "source" && rule?.kind !== "percent") continue;
        if (rule.kind === "percent" && /^-?\d+$/u.test(raw)) continue;
        if (!contextQualified || !collections.get(String(container))) {
            reject(path, raw, "Source-like field has unqualified context or collection; raw token is not mapped.");
            continue;
        }
        const choice = nativeReferenceView(
            "source",
            profileId,
            raw,
            container === "expoData" ? (field === "srcRaw" ? "input-source" : "input-percent") : "generic",
        );
        if (choice.reference.kind === "unknown") reject(path, raw, choice.reference.reason);
        else if (choice.reference.kind === "input")
            references.push(
                Object.freeze({
                    path: Object.freeze([...path]),
                    raw,
                    indexZeroBased: choice.reference.indexZeroBased,
                    inverted: choice.reference.inverted,
                }),
            );
    }
    return Object.freeze({
        contextQualified,
        scalarLimitReached: scalars.length > 500,
        definitions: Object.freeze(definitions),
        references: Object.freeze(references),
        unresolved: Object.freeze(unresolved),
        notices: Object.freeze(notices),
    });
}

export function inspectInputReferenceImpact(inventory: ModelInputReferenceInventory, indexZeroBased: number) {
    if (
        !inventory.contextQualified ||
        !Number.isSafeInteger(indexZeroBased) ||
        indexZeroBased < 0 ||
        indexZeroBased >= profile.inputCount
    )
        throw new Error("Select an explicit qualified zero-based Pocket Input index from 0 through 31.");
    return Object.freeze({
        indexZeroBased,
        definitions: Object.freeze(inventory.definitions.filter((row) => row.indexZeroBased === indexZeroBased)),
        references: Object.freeze(inventory.references.filter((row) => row.indexZeroBased === indexZeroBased)),
    });
}
