import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { encodeField, fieldRule, NativeCodecError } from "../../domain/edgetx/fields";
import { nativeReferenceView } from "../../domain/edgetx/referenceOptions";
import type { NativeDocument, NativeEdit } from "../../domain/edgetx/nativeYaml";
import { isModelEditorPath, validateModelEditorEdits } from "./modelTimers";

export const INPUT_EXPORT_GATE_REASON =
    "Inputs edits are RAM-only pending matching Companion 2.12.4 qualification. Native model/bundle/Companion export and collection commits are disabled; no partial output may omit Inputs edits.";
export const INPUT_FIELDS = Object.freeze([
    { key: "srcRaw", label: "Source (pinned Inputs context)", editor: "source" },
    { key: "weight", label: "Weight (-100..100 percent or qualified native source)", editor: "percent" },
    { key: "offset", label: "Offset (-100..100 percent or qualified native source)", editor: "percent" },
    { key: "swtch", label: "Activation switch (native token)", editor: "switch" },
    { key: "flightModes", label: "Disabled flight modes (nine bits; first bit is FM0)", editor: "mask" },
] as const);
type InputView = Pick<NativeDocument, "field" | "scalarText" | "childKeys">;
export interface ModelInputLine {
    readonly index: number;
    readonly channel: string | undefined;
    readonly fields: readonly ((typeof INPUT_FIELDS)[number] & {
        readonly raw: string | undefined;
        readonly inputKey: string;
    })[];
    readonly preserved: readonly { readonly name: string; readonly raw: string | undefined }[];
}
export interface ModelInputsView {
    readonly rows: readonly ModelInputLine[];
    readonly issues: readonly string[];
    readonly editable: boolean;
}
export const inputFieldKey = (index: number, field: string) => `${index}.${field}`;
export function inspectModelInputs(document: InputView, profileId: string): ModelInputsView {
    const keys = document.childKeys(["expoData"]);
    const issues: string[] = [];
    if (profileId !== POCKET_2_12_4.id)
        issues.push("Explicit Pocket ELRS / v2.12.4 context is required for Inputs editing.");
    if (
        !keys?.length ||
        keys.length > POCKET_2_12_4.inputLineCount ||
        keys.some((key, index) => typeof key !== "number" || key !== index)
    ) {
        issues.push(
            "Only an existing ordered native expoData sequence of 1..64 lines is editable. Missing, map, oversized or ambiguous collections stay read-only; no insertion or normalization.",
        );
        return Object.freeze({ rows: Object.freeze([]), issues: Object.freeze(issues), editable: false });
    }
    let previousChannel: number | undefined;
    const rows = keys.map((_, index): ModelInputLine => {
        const path = ["expoData", index] as const;
        const channel = document.scalarText([...path, "chn"]);
        const mode = document.scalarText([...path, "mode"]);
        if (
            channel === undefined ||
            !/^(0|[1-9]\d*)$/u.test(channel) ||
            Number(channel) >= POCKET_2_12_4.inputCount ||
            (previousChannel !== undefined && Number(channel) < previousChannel)
        )
            issues.push(
                `Input line ${index}: existing channel must be 0..31 in captured nondecreasing order; no remapping or sorting.`,
            );
        if (channel !== undefined && /^(0|[1-9]\d*)$/u.test(channel)) previousChannel = Number(channel);
        if (mode === undefined || !/^[1-3]$/u.test(mode))
            issues.push(`Input line ${index}: missing/unsupported active mode; no default or inactive-line creation.`);
        const source = document.scalarText([...path, "srcRaw"]);
        if (source === undefined || !nativeReferenceView("source", profileId, source, "input-source").available)
            issues.push(`Input line ${index}: source is missing or outside the qualified Inputs context.`);
        const fields = INPUT_FIELDS.map((field) => {
            const raw = document.scalarText([...path, field.key]);
            if (raw !== undefined) {
                try {
                    document.field([...path, field.key]);
                } catch (error) {
                    if (!(error instanceof NativeCodecError)) throw error;
                    issues.push(
                        `Input line ${index}: ${field.key} is not a qualified existing field: ${error.message}`,
                    );
                }
            }
            if (
                raw !== undefined &&
                field.editor === "percent" &&
                !/^-?\d+$/u.test(raw) &&
                !nativeReferenceView("source", profileId, raw, "input-percent").available
            )
                issues.push(`Input line ${index}: ${field.key} source is unqualified; no NONE/default fallback.`);
            return Object.freeze({ ...field, raw, inputKey: inputFieldKey(index, field.key) });
        });
        const preserved = [
            ["mode", ["mode"]],
            ["scale", ["scale"]],
            ["trimSource", ["trimSource"]],
            ["curve.type", ["curve", "type"]],
            ["curve.value", ["curve", "value"]],
            ["name", ["name"]],
        ] as const;
        return Object.freeze({
            index,
            channel,
            fields: Object.freeze(fields),
            preserved: Object.freeze(
                preserved.map(([name, tail]) =>
                    Object.freeze({
                        name,
                        raw: document.scalarText([...path, ...tail]),
                    }),
                ),
            ),
        });
    });
    return Object.freeze({ rows: Object.freeze(rows), issues: Object.freeze(issues), editable: !issues.length });
}
export function isInputEditorPath(path: NativeEdit["path"]): boolean {
    return (
        path.length === 3 &&
        path[0] === "expoData" &&
        /^(0|[1-9]\d*)$/u.test(String(path[1])) &&
        Number(path[1]) < POCKET_2_12_4.inputLineCount &&
        INPUT_FIELDS.some((field) => field.key === path[2])
    );
}
export function inputEditorValue(field: string, text: string): string | number {
    return (field === "weight" || field === "offset") && /^-?\d+$/u.test(text) ? Number(text) : text;
}
export function validateInputEditorEdits(original: NativeDocument, edits: readonly NativeEdit[], profileId: string) {
    if (!edits.length) return;
    if (
        original.kind !== "model" ||
        original.mode !== "verification-only" ||
        original.version !== POCKET_2_12_4.version
    )
        throw new NativeCodecError(
            "input-editor-unqualified",
            "An explicitly qualified original Pocket model is required.",
        );
    const context = inspectModelInputs(original, profileId);
    if (!context.editable) throw new NativeCodecError("input-editor-structure", context.issues.join(" "));
    for (const edit of edits) {
        if (!isInputEditorPath(edit.path) || !context.rows[Number(edit.path[1])])
            throw new NativeCodecError(
                "input-editor-unowned",
                "Only existing source/weight/offset/switch/flight-mode scalars can change; channels, order, curves, trim and scale are preserved.",
                edit.path,
            );
        const rule = fieldRule("model", edit.path);
        if (!rule || original.scalarText(edit.path) === undefined)
            throw new NativeCodecError("input-editor-missing", "Absent input fields are not inserted.", edit.path);
        encodeField(rule, edit.value, edit.path);
        const field = String(edit.path[2]);
        if (
            (field === "srcRaw" || ((field === "weight" || field === "offset") && typeof edit.value === "string")) &&
            !nativeReferenceView(
                "source",
                profileId,
                String(edit.value),
                field === "srcRaw" ? "input-source" : "input-percent",
            ).available
        )
            throw new NativeCodecError(
                "input-editor-source",
                "Source is outside the pinned Inputs context; no NONE, virtual-input or unqualified mapping fallback.",
                edit.path,
            );
    }
}
export function validateModelDraftEditorEdits(
    original: NativeDocument,
    edits: readonly NativeEdit[],
    profileId: string,
) {
    for (const edit of edits)
        if (!isInputEditorPath(edit.path) && !isModelEditorPath(edit.path))
            throw new NativeCodecError(
                "model-draft-unowned",
                "Only existing name/timer/Inputs editor paths can change in this RAM UI.",
                edit.path,
            );
    const seen = new Set<string>();
    for (const edit of edits) {
        const key = JSON.stringify(edit.path.map(String));
        if (seen.has(key))
            throw new NativeCodecError("duplicate-edit", "Each field may be edited only once.", edit.path);
        seen.add(key);
    }
    validateModelEditorEdits(
        original,
        edits.filter((edit) => !isInputEditorPath(edit.path)),
    );
    validateInputEditorEdits(
        original,
        edits.filter((edit) => isInputEditorPath(edit.path)),
        profileId,
    );
}
