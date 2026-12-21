import { encodeField, fieldRule, NativeCodecError } from "../../domain/edgetx/fields";
import { nativeReferenceView } from "../../domain/edgetx/referenceOptions";
import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../domain/edgetx/profile";
import { createModelDraft } from "./modelDraft";
import type { DraftState, ModelDraft } from "./modelDraft";

export const MIX_FIELDS = Object.freeze([
    { key: "srcRaw", label: "Mix source (native token)", editor: "source" },
    { key: "weight", label: "Mix weight (-500..500 percent or native source)", editor: "percent" },
    { key: "offset", label: "Mix offset (-500..500 percent or native source)", editor: "percent" },
    { key: "swtch", label: "Mix activation switch (native token)", editor: "switch" },
    { key: "flightModes", label: "Mix disabled flight modes (nine bits; FM0 first)", editor: "mask" },
    { key: "mltpx", label: "Mix multiplex (native enum)", editor: "enum" },
] as const);
export const MIX_GATE =
    "Existing Mixes fields are editable in RAM only. Model/Companion export, collection commits, reference updates, simulation and source/radio writes remain disabled.";
export interface MixRow {
    readonly index: number;
    readonly channel: string | undefined;
    readonly editable: boolean;
    readonly issues: readonly string[];
    readonly fields: readonly ((typeof MIX_FIELDS)[number] & { readonly raw: string | undefined })[];
    readonly preserved: readonly { readonly name: string; readonly raw: string | undefined }[];
}
export interface MixDraftState extends DraftState {
    readonly rows: readonly MixRow[];
}
export interface MixDraft {
    state(): MixDraftState;
    originalBytes(): Uint8Array<ArrayBuffer>;
    draftBytes(): Uint8Array<ArrayBuffer>;
    apply(edits: readonly NativeEdit[]): boolean;
    undo(): boolean;
    redo(): boolean;
    reset(): boolean;
}

function rows(draft: ModelDraft): readonly MixRow[] {
    const keys = draft.childKeys(["mixData"]);
    if (
        !keys?.length ||
        keys.length > profile.mixCount ||
        keys.some((key, index) => typeof key !== "number" || key !== index) ||
        keys.some((index) => {
            const children = draft.childKeys(["mixData", index]);
            return !children?.length || children.some((key) => typeof key !== "string");
        })
    )
        throw new NativeCodecError(
            "mixes-shape",
            "Only an existing ordered native mixData sequence of 1..64 nonempty mappings is supported; no insertion or normalization.",
            ["mixData"],
        );
    return Object.freeze(
        keys.map((_, index): MixRow => {
            const path = ["mixData", index] as const;
            const issues: string[] = [];
            const channel = draft.scalarText([...path, "destCh"]);
            if (channel === undefined || !/^(0|[1-9]\d*)$/u.test(channel) || Number(channel) >= profile.outputCount)
                issues.push("A captured canonical output channel 0..31 is required; no channel default or sorting.");
            const children = draft.childKeys(path)!;
            const fields = MIX_FIELDS.map((field) => {
                const fieldPath = [...path, field.key];
                const raw = draft.scalarText(fieldPath);
                if (raw === undefined && children.includes(field.key))
                    issues.push(`${field.key} is not an existing scalar; no repair or default.`);
                if (raw !== undefined) {
                    try {
                        const value = draft.field(fieldPath);
                        if (
                            (value.kind === "source" || value.kind === "percent") &&
                            typeof value.value !== "number" &&
                            value.value.kind === "none"
                        )
                            issues.push(`${field.key}: NONE is not an active mix source or percent reference.`);
                    } catch (error) {
                        if (!(error instanceof NativeCodecError)) throw error;
                        issues.push(`${field.key}: ${error.message}`);
                    }
                }
                return Object.freeze({ ...field, raw });
            });
            const source = draft.scalarText([...path, "srcRaw"]);
            if (
                source === undefined ||
                !nativeReferenceView("source", profile.id, source).available ||
                nativeReferenceView("source", profile.id, source).reference.kind === "none"
            )
                issues.push(
                    "An existing qualified non-NONE mix source is required; empty/unknown lines stay read-only.",
                );
            const preserved = [
                ["carryTrim", ["carryTrim"]],
                ["mixWarn", ["mixWarn"]],
                ["delayPrec", ["delayPrec"]],
                ["speedPrec", ["speedPrec"]],
                ["delayUp", ["delayUp"]],
                ["delayDown", ["delayDown"]],
                ["speedUp", ["speedUp"]],
                ["speedDown", ["speedDown"]],
                ["curve.type", ["curve", "type"]],
                ["curve.value", ["curve", "value"]],
                ["name", ["name"]],
            ] as const;
            return Object.freeze({
                index,
                channel,
                editable: !issues.length,
                issues: Object.freeze(issues),
                fields: Object.freeze(fields),
                preserved: Object.freeze(
                    preserved.map(([name, tail]) => Object.freeze({ name, raw: draft.scalarText([...path, ...tail]) })),
                ),
            });
        }),
    );
}

export function createMixDraft(
    bytes: Uint8Array,
    options: { readonly profileId: string; readonly historyLimit?: number },
): MixDraft {
    if (options.profileId !== profile.id)
        throw new NativeCodecError("mixes-profile", "An explicitly qualified Pocket ELRS / v2.12.4 model is required.");
    const draft = createModelDraft(bytes, { profileId: options.profileId, historyLimit: options.historyLimit ?? 100 });
    rows(draft);
    return Object.freeze({
        state: () => Object.freeze({ ...draft.state(), rows: rows(draft) }),
        originalBytes: () => draft.originalBytes(),
        draftBytes: () => draft.draftBytes(),
        apply(edits: readonly NativeEdit[]) {
            const current = rows(draft);
            for (const edit of edits) {
                if (
                    edit.path.length !== 3 ||
                    edit.path[0] !== "mixData" ||
                    !/^(0|[1-9]\d*)$/u.test(String(edit.path[1])) ||
                    !MIX_FIELDS.some((field) => field.key === edit.path[2])
                )
                    throw new NativeCodecError(
                        "mixes-unowned",
                        "Only existing Mixes source/weight/offset/switch/flight-mode/multiplex fields can change.",
                        edit.path,
                    );
                const row = current[Number(edit.path[1])];
                if (!row?.editable)
                    throw new NativeCodecError(
                        "mixes-readonly",
                        `This captured mix line is unavailable or read-only. ${row?.issues.join(" ") ?? ""}`,
                        edit.path,
                    );
                const rule = fieldRule("model", edit.path);
                if (!rule || draft.scalarText(edit.path) === undefined)
                    throw new NativeCodecError("mixes-missing", "Absent mix fields are not inserted.", edit.path);
                const value = encodeField(rule, edit.value, edit.path).decoded;
                if (
                    (value.kind === "source" || value.kind === "percent") &&
                    typeof value.value !== "number" &&
                    value.value.kind === "none"
                )
                    throw new NativeCodecError(
                        "mixes-source",
                        "NONE is not an active mix source or percent reference; no default is substituted.",
                        edit.path,
                    );
            }
            return draft.apply(edits);
        },
        undo: () => draft.undo(),
        redo: () => draft.redo(),
        reset: () => draft.reset(),
    });
}
