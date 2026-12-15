import { POCKET_2_12_4 as profile } from "./profile";
import { decodeSourceReference, decodeSwitchReference } from "./references";
import type { SourceReference, SwitchReference } from "./references";
import { fieldRule } from "./fields";
import type { NativeKind, NativePath } from "./fields";

export type NativeReferenceKind = "source" | "switch";
export type NativeReferenceUsage = "generic" | "input-source" | "input-percent";
export interface NativeReferenceChoice {
    readonly raw: string;
    readonly label: string;
    readonly group: string;
    readonly reference: SourceReference | SwitchReference;
    readonly available: boolean;
    readonly unit: "native-source" | "native-switch";
}
export interface NativeReferenceInspection {
    readonly path: NativePath;
    readonly raw: string;
    readonly kind: NativeReferenceKind | "curve" | "telemetry";
    readonly description: string;
    readonly unit: "native-source" | "native-switch" | "percent-reference" | "unqualified";
    readonly available: boolean;
}

function describe(reference: SourceReference | SwitchReference): { label: string; group: string } {
    const inverted = "inverted" in reference && reference.inverted ? "NOT " : "";
    switch (reference.kind) {
        case "unknown":
            return {
                label: `Unavailable raw token: ${reference.raw || "(empty)"}. ${reference.reason}`,
                group: "Current unavailable value",
            };
        case "none":
            return { label: "NONE (explicit no reference)", group: "Constants" };
        case "constant":
            return { label: `${reference.raw} (constant ${reference.percent} percent)`, group: "Constants" };
        case "control":
            return { label: `${inverted}${reference.control} (native ${reference.raw})`, group: "Controls" };
        case "switch-source":
            return {
                label: `${inverted}${reference.control} switch source (native ${reference.raw})`,
                group: "Switch sources",
            };
        case "input":
        case "channel":
        case "trainer-channel":
        case "global-variable": {
            const names = {
                input: ["Input", "Inputs"],
                channel: ["Channel", "Output channels"],
                "trainer-channel": ["Trainer channel", "Trainer channels"],
                "global-variable": ["GV", "Global variables"],
            } as const;
            const [name, group] = names[reference.kind];
            return {
                label: `${inverted}${name} ${reference.indexZeroBased + 1} (native ${reference.raw}; zero-based index ${reference.indexZeroBased})`,
                group,
            };
        }
        case "logical-switch-source":
        case "logical-switch":
            return {
                label: `${inverted}L${reference.numberOneBased} (native ${reference.raw}; one-based logical number ${reference.numberOneBased})`,
                group: "Logical switches",
            };
        case "physical-switch":
            return {
                label: `${inverted}${reference.control} position ${reference.positionZeroBased} (native ${reference.raw}; zero-based position)`,
                group: "Physical switches",
            };
        case "flight-mode":
            return {
                label: `${inverted}Flight mode ${reference.indexZeroBased} (native ${reference.raw}; zero-based index)`,
                group: "Flight modes",
            };
    }
}

export function nativeReferenceView(
    kind: NativeReferenceKind,
    profileId: string | undefined,
    raw: string,
    usage: NativeReferenceUsage = "generic",
): NativeReferenceChoice {
    let reference: SourceReference | SwitchReference =
        profileId === profile.id
            ? kind === "source"
                ? decodeSourceReference(raw)
                : decodeSwitchReference(raw)
            : Object.freeze({
                  kind: "unknown",
                  raw,
                  reason: "Explicit Pocket ELRS / v2.12.4 reference context is required; no mapping is inferred.",
              });
    if (
        usage !== "generic" &&
        (kind !== "source" || reference.kind === "none" || (usage === "input-source" && reference.kind === "input"))
    )
        reference = Object.freeze({
            kind: "unknown",
            raw,
            reason: "Reference is excluded from the pinned Inputs source context; no default is substituted.",
        });
    return Object.freeze({
        raw,
        ...describe(reference),
        reference,
        available: reference.kind !== "unknown",
        unit: kind === "source" ? "native-source" : "native-switch",
    });
}

const catalogs = new Map<string, readonly NativeReferenceChoice[]>();
function declaredChoices(kind: NativeReferenceKind, usage: NativeReferenceUsage): readonly NativeReferenceChoice[] {
    const key = `${kind}:${usage}`;
    const cached = catalogs.get(key);
    if (cached) return cached;
    const tokens = ["NONE"];
    const signed = (raw: string) => tokens.push(raw, `!${raw}`);
    const indexed = (count: number, token: (index: number) => string) => {
        for (let index = 0; index < count; index++) signed(token(index));
    };
    if (kind === "source") {
        tokens.push("MIN", "MAX");
        for (const control of profile.controls) signed(control);
        for (const control of profile.switches) signed(control);
        indexed(profile.inputCount, (index) => `I${index}`);
        indexed(profile.outputCount, (index) => `ch(${index})`);
        indexed(profile.trainerChannelCount, (index) => `tr(${index})`);
        indexed(profile.gvarCount, (index) => `gv(${index})`);
        indexed(profile.logicalSwitchCount, (index) => `ls(${index + 1})`);
    } else {
        for (const control of profile.switches)
            for (const position of profile.threePositionSwitches.includes(control) ? [0, 1, 2] : [0, 2])
                signed(`${control}${position}`);
        indexed(profile.logicalSwitchCount, (index) => `L${index + 1}`);
        indexed(profile.flightModeCount, (index) => `FM${index}`);
    }
    const choices = Object.freeze(
        tokens
            .map((raw) => {
                const choice = nativeReferenceView(kind, profile.id, raw, usage);
                if (!choice.available && usage === "generic")
                    throw new Error(`Invalid profile-declared ${kind} token: ${raw}.`);
                return choice;
            })
            .filter((choice) => choice.available),
    );
    catalogs.set(key, choices);
    return choices;
}

export function nativeReferenceChoices(
    kind: NativeReferenceKind,
    profileId: string | undefined,
    currentRaw: string,
    usage: NativeReferenceUsage = "generic",
) {
    const current = nativeReferenceView(kind, profileId, currentRaw, usage);
    if (profileId !== profile.id) return Object.freeze([current]);
    const declared = declaredChoices(kind, usage);
    if (declared.some((choice) => choice.raw === currentRaw)) return declared;
    return Object.freeze([current, ...declared]);
}

export function selectNativeReference(
    kind: NativeReferenceKind,
    profileId: string | undefined,
    currentRaw: string,
    selectedRaw: string,
    usage: NativeReferenceUsage = "generic",
): NativeReferenceChoice {
    if (profileId !== profile.id) throw new Error("Explicit Pocket reference context is required before selection.");
    const selected = nativeReferenceChoices(kind, profileId, currentRaw, usage).find(
        (choice) => choice.raw === selectedRaw,
    );
    if (!selected?.available)
        throw new Error("Select a declared available native reference; unknown raw values are not replaced by NONE.");
    return selected;
}

export function inspectNativeReferenceScalars(
    kind: NativeKind,
    scalars: readonly { readonly path: NativePath; readonly text: string }[],
    profileId?: string,
): readonly NativeReferenceInspection[] {
    if (kind !== "model") return Object.freeze([]);
    const rows: NativeReferenceInspection[] = [];
    for (const scalar of scalars.slice(0, 500)) {
        const rule = fieldRule(kind, scalar.path);
        let family: NativeReferenceInspection["kind"] | undefined;
        if (rule?.kind === "source" || (rule?.kind === "percent" && !/^-?\d+$/u.test(scalar.text))) family = "source";
        else if (rule?.kind === "switch") family = "switch";
        else if (scalar.path.includes("curve") || ["curves", "curveData"].includes(String(scalar.path[0])))
            family = "curve";
        else if (["telemetry", "telemetrySensors", "frsky", "telemetryProtocol"].includes(String(scalar.path[0])))
            family = "telemetry";
        if (!family) continue;
        const choice =
            family === "source" || family === "switch"
                ? nativeReferenceView(family, profileId, scalar.text)
                : undefined;
        rows.push(
            Object.freeze({
                path: Object.freeze([...scalar.path]),
                raw: scalar.text,
                kind: family,
                description:
                    choice?.label ??
                    `Unqualified ${family} metadata; raw value retained without an ID or unit mapping.`,
                unit: choice?.available
                    ? rule?.kind === "percent"
                        ? "percent-reference"
                        : choice.unit
                    : "unqualified",
                available: choice?.available ?? false,
            }),
        );
    }
    return Object.freeze(rows);
}
