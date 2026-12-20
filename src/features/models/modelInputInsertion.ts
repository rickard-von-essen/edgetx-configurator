import { encodeField, fieldRule, NativeCodecError } from "../../domain/edgetx/fields";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { nativeReferenceView } from "../../domain/edgetx/referenceOptions";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { captureInputLineSource } from "./modelInputLineSource";
import { inspectModelInputs } from "./modelInputs";
import type { ModelInputLine } from "./modelInputs";

export const INPUT_INSERTION_HISTORY_LIMIT = 100;
export const INPUT_INSERTION_GATE =
    "Only complete source-bound Companion-default insertions into captured channels have separately reviewed offline model/Companion output and reversible RAM collection ownership. No new channels, input-name/reference renumbering, custom curves or simulation. Source/radio writes and broader editing remain disabled.";
export const INPUT_INSERTION_DEFAULTS = Object.freeze({
    scale: 0,
    mode: 3,
    weight: 100,
    offset: 0,
    swtch: "NONE",
    flightModes: "000000000",
    curve: Object.freeze({ type: 0, value: 0 }),
    trimSource: 0,
    name: "",
});
type Line = {
    readonly fragment: string;
    readonly bytes: number;
    readonly channel: string;
} & ({ readonly originIndex: number } | { readonly originIndex: undefined; readonly source: string });
export interface InputInsertionPlan {
    readonly originalBytes: Uint8Array;
    readonly insertions: readonly {
        readonly channel: number;
        readonly source: string;
    }[];
}
interface Frame {
    readonly lines: readonly Line[];
    readonly label: string;
}
export interface InputInsertionState {
    readonly revision: number;
    readonly dirty: boolean;
    readonly bytes: number;
    readonly undoSteps: number;
    readonly redoSteps: number;
    readonly discardedUndoSteps: number;
    readonly operations: readonly string[];
    readonly channels: readonly string[];
    readonly rows: readonly (ModelInputLine & {
        readonly originIndex: number | undefined;
        readonly created: boolean;
    })[];
}
export interface InputInsertionDraft {
    state(): InputInsertionState;
    originalBytes(): Uint8Array<ArrayBuffer>;
    draftBytes(): Uint8Array<ArrayBuffer>;
    plan(): InputInsertionPlan;
    project(plan: InputInsertionPlan): Uint8Array<ArrayBuffer>;
    append(channel: number, source: string): boolean;
    undo(): boolean;
    redo(): boolean;
    reset(): boolean;
}
const equalBytes = (a: Uint8Array, b: Uint8Array) =>
    a.length === b.length && a.every((byte, index) => byte === b[index]);

export function createInputInsertionDraft(
    bytes: Uint8Array,
    { profileId }: { readonly profileId: string },
): InputInsertionDraft {
    if (bytes.byteLength > NATIVE_YAML_LIMITS.bytes)
        throw new NativeCodecError(
            "input-insertion-limit",
            "Insertion drafts require captured model bytes within 1 MiB.",
        );
    const original = new Uint8Array(bytes);
    function inspect(candidate: Uint8Array) {
        const document = inspectNativeYaml(candidate, { profileId });
        if (document.kind !== "model" || document.mode !== "verification-only")
            throw new NativeCodecError(
                "input-insertion-unqualified",
                `An explicitly qualified Pocket model is required. ${document.diagnostics.map((issue) => issue.message).join(" ")}`,
            );
        const context = inspectModelInputs(document, profileId);
        if (!context.editable)
            throw new NativeCodecError("input-insertion-context", context.issues.join(" "), ["expoData"]);
        return context;
    }
    const context = inspect(original);
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(original);
    const encoder = new TextEncoder();
    if (!equalBytes(original, encoder.encode(text)))
        throw new NativeCodecError("input-insertion-source", "The exact captured text cannot be reconstructed.");
    const captured = captureInputLineSource(text, context.rows);
    const channels = Object.freeze([...new Set(captured.lines.map((line) => line.channel))]);
    const initial: Frame = Object.freeze({
        lines: Object.freeze(
            captured.lines.map(({ fragment, bytes, channel, originIndex }) =>
                Object.freeze({ fragment, bytes, channel, originIndex }),
            ),
        ),
        label: "",
    });
    let frames: readonly Frame[] = [initial];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;
    let currentBytes = original;
    let currentContext = context;
    const current = () => frames[cursor]!;
    function prepare(lines: readonly Line[]) {
        if (
            !lines.length ||
            lines.length > POCKET_2_12_4.inputLineCount ||
            captured.fixedBytes + lines.reduce((sum, line) => sum + line.bytes, 0) > NATIVE_YAML_LIMITS.bytes
        )
            throw new NativeCodecError(
                "input-insertion-limit",
                "The candidate exceeds 1 MiB or 1..64 Inputs line bounds.",
            );
        const candidate = encoder.encode(captured.prefix + lines.map((line) => line.fragment).join("") + captured.tail);
        const checked = inspect(candidate);
        if (
            checked.rows.length !== lines.length ||
            checked.rows.some((row, index) => row.channel !== lines[index]!.channel)
        )
            throw new NativeCodecError(
                "input-insertion-boundary",
                "The retained fragments changed Inputs boundaries or channels.",
            );
        return { candidate, context: checked };
    }
    function makeLine(channel: number, source: string): Line {
        if (!Number.isSafeInteger(channel) || !channels.includes(String(channel)))
            throw new NativeCodecError(
                "input-insertion-channel",
                "Choose an already captured input channel; no new channel or reference is inferred.",
            );
        if (typeof source !== "string" || !nativeReferenceView("source", profileId, source, "input-source").available)
            throw new NativeCodecError(
                "input-insertion-source",
                "Choose an explicit qualified Inputs source; no NONE, virtual Input or unknown-source fallback.",
            );
        const channelRule = fieldRule("model", ["expoData", 0, "chn"]);
        const sourceRule = fieldRule("model", ["expoData", 0, "srcRaw"]);
        if (!channelRule || !sourceRule)
            throw new NativeCodecError("input-insertion-rule", "The pinned channel/source codecs are unavailable.");
        const channelToken = encodeField(channelRule, channel, ["expoData", 0, "chn"]).token;
        const sourceToken = encodeField(sourceRule, source, ["expoData", 0, "srcRaw"]).token;
        const defaults = INPUT_INSERTION_DEFAULTS;
        const fields = [
            `mode: ${defaults.mode}`,
            `chn: ${channelToken}`,
            `srcRaw: ${sourceToken}`,
            `scale: ${defaults.scale}`,
            `swtch: ${JSON.stringify(defaults.swtch)}`,
            `flightModes: ${JSON.stringify(defaults.flightModes)}`,
            `weight: ${defaults.weight}`,
            `offset: ${defaults.offset}`,
            `curve: {type: ${defaults.curve.type}, value: ${defaults.curve.value}}`,
            `trimSource: ${defaults.trimSource}`,
            `name: ${JSON.stringify(defaults.name)}`,
        ];
        const fragment =
            `${captured.indentation}-${captured.newline}` +
            fields.map((field) => `${captured.indentation}  ${field}${captured.newline}`).join("");
        return Object.freeze({
            fragment,
            bytes: encoder.encode(fragment).length,
            channel: String(channel),
            originIndex: undefined,
            source,
        });
    }
    function project(plan: InputInsertionPlan) {
        if (
            !plan ||
            !(plan.originalBytes instanceof Uint8Array) ||
            !equalBytes(original, plan.originalBytes) ||
            !Array.isArray(plan.insertions)
        )
            throw new NativeCodecError(
                "input-insertion-stale-plan",
                "The insertion plan does not match the exact captured original. Reopen and review the draft.",
            );
        if (plan.insertions.length > POCKET_2_12_4.inputLineCount - initial.lines.length)
            throw new NativeCodecError("input-insertion-limit", "Insertion plans must retain 1..64 Inputs lines.");
        const lines = [...initial.lines];
        let previous = -1;
        for (const insertion of plan.insertions) {
            if (!insertion)
                throw new NativeCodecError(
                    "input-insertion-plan",
                    "Every insertion requires a captured channel and explicit qualified source.",
                );
            const line = makeLine(insertion.channel, insertion.source);
            if (insertion.channel < previous)
                throw new NativeCodecError(
                    "input-insertion-plan-order",
                    "Insertions must retain nondecreasing captured channel order.",
                );
            previous = insertion.channel;
            const after = lines.findLastIndex((item) => item.channel === line.channel);
            lines.splice(after + 1, 0, line);
        }
        return prepare(lines).candidate;
    }
    function snapshot(): InputInsertionState {
        return Object.freeze({
            revision,
            dirty: !equalBytes(original, currentBytes),
            bytes: currentBytes.length,
            undoSteps: cursor,
            redoSteps: frames.length - 1 - cursor,
            discardedUndoSteps,
            channels,
            operations: Object.freeze(frames.slice(1, cursor + 1).map((frame) => frame.label)),
            rows: Object.freeze(
                currentContext.rows.map((row, index) =>
                    Object.freeze({
                        ...row,
                        originIndex: current().lines[index]!.originIndex,
                        created: current().lines[index]!.originIndex === undefined,
                    }),
                ),
            ),
        });
    }
    let state = snapshot();
    function history(next: number) {
        if (next < 0 || next >= frames.length) return false;
        const checked = prepare(frames[next]!.lines);
        cursor = next;
        currentBytes = checked.candidate;
        currentContext = checked.context;
        revision++;
        state = snapshot();
        return true;
    }
    return Object.freeze({
        state: () => state,
        originalBytes: () => new Uint8Array(original),
        draftBytes: () => new Uint8Array(currentBytes),
        plan() {
            const plan = Object.freeze({
                originalBytes: new Uint8Array(original),
                insertions: Object.freeze(
                    current().lines.flatMap((line) =>
                        line.originIndex === undefined
                            ? [Object.freeze({ channel: Number(line.channel), source: line.source })]
                            : [],
                    ),
                ),
            });
            if (!equalBytes(currentBytes, project(plan)))
                throw new NativeCodecError(
                    "input-insertion-plan-boundary",
                    "The insertion plan must reproduce the complete RAM draft.",
                );
            return plan;
        },
        project,
        append(channel: number, source: string) {
            const line = makeLine(channel, source);
            const after = current().lines.findLastIndex((item) => item.channel === line.channel);
            const lines = [...current().lines];
            lines.splice(after + 1, 0, line);
            const checked = prepare(lines);
            const next = [
                ...frames.slice(0, cursor + 1),
                Object.freeze({
                    lines: Object.freeze(lines),
                    label: `Append Companion default line to captured channel ${channel}; explicit source ${source}`,
                }),
            ];
            if (next.length > INPUT_INSERTION_HISTORY_LIMIT + 1) {
                next.shift();
                discardedUndoSteps++;
            }
            frames = next;
            cursor = frames.length - 1;
            currentBytes = checked.candidate;
            currentContext = checked.context;
            revision++;
            state = snapshot();
            return true;
        },
        undo: () => history(cursor - 1),
        redo: () => history(cursor + 1),
        reset() {
            if (frames.length === 1 && !state.dirty && !discardedUndoSteps) return false;
            frames = [initial];
            cursor = 0;
            discardedUndoSteps = 0;
            currentBytes = original;
            currentContext = context;
            revision++;
            state = snapshot();
            return true;
        },
    });
}
