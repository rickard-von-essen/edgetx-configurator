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
        "Only active expoData channel declarations and existing C01 srcRaw/weight/offset paths in expoData/mixData are recognized. Input names, curve source parameters, logical-switch operands, special functions, heli, telemetry, scripts and all other fields remain unclassified.",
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
        }
    }
    for (const scalar of scalars.slice(0, 500)) {
        const { path, text: raw } = scalar;
        const [container, row, field] = path;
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
