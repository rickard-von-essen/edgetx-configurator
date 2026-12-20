import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { NativeCodecError } from "../../domain/edgetx/fields";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { inspectModelInputs } from "./modelInputs";

export const INPUT_CURVE_HISTORY_LIMIT = 100;
export const INPUT_CURVE_GATE =
    "Only validated source-bound existing literal Inputs curve pairs have separately reviewed offline model/Companion output and reversible RAM collection ownership. Custom points/graphs, reference renumbering and source/radio writes remain disabled.";
export const INPUT_CURVE_TYPES = Object.freeze([
    { value: 0, label: "Diff" },
    { value: 1, label: "Expo" },
    { value: 2, label: "Built-in function" },
]);
export const INPUT_CURVE_FUNCTIONS = Object.freeze(["None / identity", "x>0", "x<0", "|x|", "f>0", "f<0", "|f|"]);
export interface InputCurvePair {
    readonly type: number;
    readonly value: number;
}
export interface InputCurveChange extends InputCurvePair {
    readonly index: number;
}
export interface InputCurvePlan {
    readonly originalBytes: Uint8Array;
    readonly changes: readonly InputCurveChange[];
}
export interface InputCurveRow {
    readonly index: number;
    readonly channel: string;
    readonly rawType: string | undefined;
    readonly rawValue: string | undefined;
    readonly pair: InputCurvePair | undefined;
    readonly issue: string | undefined;
}
export interface InputCurveState {
    readonly revision: number;
    readonly dirty: boolean;
    readonly bytes: number;
    readonly undoSteps: number;
    readonly redoSteps: number;
    readonly discardedUndoSteps: number;
    readonly operations: readonly string[];
    readonly rows: readonly InputCurveRow[];
}
export interface InputCurveDraft {
    state(): InputCurveState;
    originalBytes(): Uint8Array<ArrayBuffer>;
    draftBytes(): Uint8Array<ArrayBuffer>;
    plan(): InputCurvePlan;
    project(plan: InputCurvePlan): Uint8Array<ArrayBuffer>;
    set(index: number, pair: InputCurvePair): boolean;
    undo(): boolean;
    redo(): boolean;
    reset(): boolean;
}
interface Span {
    readonly start: number;
    readonly end: number;
    readonly token: string;
}
interface Captured {
    readonly row: InputCurveRow;
    readonly spans: readonly Span[] | undefined;
}
interface Frame {
    readonly pairs: readonly (InputCurvePair | undefined)[];
    readonly label: string;
}
const equalBytes = (a: Uint8Array, b: Uint8Array) =>
    a.length === b.length && a.every((byte, index) => byte === b[index]);
const literal = (raw: string | undefined) =>
    raw !== undefined && /^-?(0|[1-9]\d*)$/u.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined;
export function isSupportedInputCurvePair(pair: InputCurvePair): boolean {
    return (
        Boolean(pair) &&
        Number.isSafeInteger(pair.type) &&
        Number.isSafeInteger(pair.value) &&
        (pair.type === 0 || pair.type === 1
            ? pair.value >= -100 && pair.value <= 100
            : pair.type === 2 && pair.value >= 0 && pair.value <= 6)
    );
}

export function createInputCurveDraft(
    bytes: Uint8Array,
    { profileId }: { readonly profileId: string },
): InputCurveDraft {
    if (bytes.byteLength > NATIVE_YAML_LIMITS.bytes)
        throw new NativeCodecError("input-curves-limit", "Curve drafts require captured model bytes within 1 MiB.");
    const original = new Uint8Array(bytes);
    function inspect(candidate: Uint8Array) {
        const document = inspectNativeYaml(candidate, { profileId });
        if (document.kind !== "model" || document.mode !== "verification-only")
            throw new NativeCodecError(
                "input-curves-unqualified",
                `An explicitly qualified Pocket model is required. ${document.diagnostics.map((issue) => issue.message).join(" ")}`,
            );
        const context = inspectModelInputs(document, profileId);
        if (!context.editable)
            throw new NativeCodecError("input-curves-context", context.issues.join(" "), ["expoData"]);
        return { document, context };
    }
    const baseline = inspect(original);
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(original);
    const encoder = new TextEncoder();
    if (!equalBytes(original, encoder.encode(text)))
        throw new NativeCodecError("input-curves-source", "The exact captured text cannot be reconstructed.");
    const yaml = parseDocument(text, {
        schema: "failsafe",
        version: "1.2",
        stringKeys: true,
        keepSourceTokens: true,
        uniqueKeys: false,
    });
    const sequence = yaml.get("expoData", true);
    if (!isSeq(sequence))
        throw new NativeCodecError("input-curves-shape", "Existing Inputs sequence boundaries are required.");
    const captured: readonly Captured[] = Object.freeze(
        baseline.context.rows.map((line) => {
            const node = sequence.items[line.index];
            const curve = isMap(node) ? node.get("curve", true) : undefined;
            const nodes = isMap(curve) ? [curve.get("type", true), curve.get("value", true)] : [];
            const rawType = baseline.document.scalarText(["expoData", line.index, "curve", "type"]);
            const rawValue = baseline.document.scalarText(["expoData", line.index, "curve", "value"]);
            const type = literal(rawType);
            const value = literal(rawValue);
            const pair =
                type !== undefined && value !== undefined && isSupportedInputCurvePair({ type, value })
                    ? Object.freeze({ type, value })
                    : undefined;
            const spans: Span[] = [];
            for (const scalar of nodes) {
                if (
                    !isScalar(scalar) ||
                    !scalar.range ||
                    scalar.type === "BLOCK_LITERAL" ||
                    scalar.type === "BLOCK_FOLDED" ||
                    /[\r\n]/u.test(text.slice(scalar.range[0], scalar.range[1]))
                )
                    break;
                spans.push(
                    Object.freeze({
                        start: scalar.range[0],
                        end: scalar.range[1],
                        token: text.slice(scalar.range[0], scalar.range[1]),
                    }),
                );
            }
            const available = Boolean(pair && spans.length === 2);
            return Object.freeze({
                row: Object.freeze({
                    index: line.index,
                    channel: line.channel!,
                    rawType,
                    rawValue,
                    pair: available ? pair : undefined,
                    issue: available
                        ? undefined
                        : "Read-only: both existing single-line scalar parameters must be literal Diff/Expo -100..100 or built-in function 0..6. Missing, source, custom and unknown forms are retained without defaults.",
                }),
                spans: available ? Object.freeze(spans) : undefined,
            });
        }),
    );
    const initial: Frame = Object.freeze({
        pairs: Object.freeze(captured.map((item) => item.row.pair)),
        label: "",
    });
    let frames: readonly Frame[] = [initial];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;
    let currentBytes = original;
    const current = () => frames[cursor]!;
    function prepare(pairs: Frame["pairs"]) {
        const patches: { start: number; end: number; token: string }[] = [];
        let size = original.length;
        pairs.forEach((pair, index) => {
            const item = captured[index]!;
            if (!pair || !item.spans || !item.row.pair) return;
            [pair.type, pair.value].forEach((value, part) => {
                const span = item.spans![part]!;
                const baselineValue = part === 0 ? item.row.pair!.type : item.row.pair!.value;
                const token = value === baselineValue ? span.token : String(value);
                size += encoder.encode(token).length - encoder.encode(span.token).length;
                patches.push({ ...span, token });
            });
        });
        if (size > NATIVE_YAML_LIMITS.bytes)
            throw new NativeCodecError("input-curves-limit", "The RAM curve candidate exceeds 1 MiB.");
        patches.sort((a, b) => b.start - a.start);
        let candidateText = text;
        for (const patch of patches)
            candidateText = candidateText.slice(0, patch.start) + patch.token + candidateText.slice(patch.end);
        const candidate = encoder.encode(candidateText);
        const checked = inspect(candidate);
        if (
            candidate.length !== size ||
            checked.context.rows.length !== captured.length ||
            checked.context.rows.some((row, index) => row.channel !== captured[index]!.row.channel) ||
            pairs.some(
                (pair, index) =>
                    pair &&
                    (literal(checked.document.scalarText(["expoData", index, "curve", "type"])) !== pair.type ||
                        literal(checked.document.scalarText(["expoData", index, "curve", "value"])) !== pair.value),
            )
        )
            throw new NativeCodecError("input-curves-boundary", "The exact curve pair or Inputs context changed.");
        return candidate;
    }
    function snapshot(): InputCurveState {
        return Object.freeze({
            revision,
            dirty: !equalBytes(original, currentBytes),
            bytes: currentBytes.length,
            undoSteps: cursor,
            redoSteps: frames.length - 1 - cursor,
            discardedUndoSteps,
            operations: Object.freeze(frames.slice(1, cursor + 1).map((frame) => frame.label)),
            rows: Object.freeze(
                captured.map((item, index) => {
                    const pair = current().pairs[index];
                    return Object.freeze({
                        ...item.row,
                        pair,
                        rawType: pair && pair.type !== item.row.pair?.type ? String(pair.type) : item.row.rawType,
                        rawValue: pair && pair.value !== item.row.pair?.value ? String(pair.value) : item.row.rawValue,
                    });
                }),
            ),
        });
    }
    let state = snapshot();
    function project(plan: InputCurvePlan) {
        if (
            !plan ||
            !(plan.originalBytes instanceof Uint8Array) ||
            !equalBytes(original, plan.originalBytes) ||
            !Array.isArray(plan.changes)
        )
            throw new NativeCodecError(
                "input-curves-stale-plan",
                "The curve plan does not match the exact captured original. Reopen and review the draft.",
            );
        if (plan.changes.length > captured.length)
            throw new NativeCodecError("input-curves-plan-limit", "A plan cannot exceed the captured curve row count.");
        const pairs = [...initial.pairs];
        let previous = -1;
        for (const change of plan.changes) {
            if (
                !change ||
                !Number.isSafeInteger(change.index) ||
                change.index <= previous ||
                !captured[change.index]?.row.pair
            )
                throw new NativeCodecError(
                    "input-curves-plan-index",
                    "Only existing editable curve indices in strictly increasing order may appear once in a plan.",
                );
            if (!isSupportedInputCurvePair(change))
                throw new NativeCodecError(
                    "input-curves-plan-pair",
                    "Every planned pair must be an explicit Diff/Expo literal -100..100 or built-in function 0..6.",
                );
            previous = change.index;
            pairs[change.index] = Object.freeze({ type: change.type, value: change.value });
        }
        return prepare(pairs);
    }
    function history(next: number) {
        if (next < 0 || next >= frames.length) return false;
        const candidate = prepare(frames[next]!.pairs);
        cursor = next;
        currentBytes = candidate;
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
                changes: Object.freeze(
                    current().pairs.flatMap((pair, index) => {
                        const baseline = initial.pairs[index];
                        return pair && (pair.type !== baseline?.type || pair.value !== baseline?.value)
                            ? [Object.freeze({ index, type: pair.type, value: pair.value })]
                            : [];
                    }),
                ),
            });
            if (!equalBytes(currentBytes, project(plan)))
                throw new NativeCodecError(
                    "input-curves-plan-boundary",
                    "The plan must reproduce the complete RAM draft.",
                );
            return plan;
        },
        project,
        set(index: number, pair: InputCurvePair) {
            if (!Number.isSafeInteger(index) || !captured[index]?.row.pair)
                throw new NativeCodecError("input-curves-selection", "Select an existing editable curve pair.");
            if (!pair || !isSupportedInputCurvePair(pair))
                throw new NativeCodecError(
                    "input-curves-pair",
                    "Choose an explicit Diff/Expo literal -100..100 or built-in function 0..6 pair.",
                );
            const pairs = [...current().pairs];
            pairs[index] = Object.freeze({ type: pair.type, value: pair.value });
            const candidate = prepare(pairs);
            if (equalBytes(candidate, currentBytes)) return false;
            const next = [
                ...frames.slice(0, cursor + 1),
                Object.freeze({
                    pairs: Object.freeze(pairs),
                    label: `Line ${index}: type ${pair.type}, value ${pair.value}`,
                }),
            ];
            if (next.length > INPUT_CURVE_HISTORY_LIMIT + 1) {
                next.shift();
                discardedUndoSteps++;
            }
            frames = next;
            cursor = frames.length - 1;
            currentBytes = candidate;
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
            revision++;
            state = snapshot();
            return true;
        },
    });
}
