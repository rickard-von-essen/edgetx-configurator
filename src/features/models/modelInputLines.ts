import { CST, isMap, isScalar, isSeq, parseDocument } from "yaml";
import { encodeField, fieldRule, NativeCodecError } from "../../domain/edgetx/fields";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { inspectModelInputs } from "./modelInputs";
import type { ModelInputLine } from "./modelInputs";

export const INPUT_LINE_HISTORY_LIMIT = 100;
export const INPUT_LINE_EXPORT_GATE =
    "Only validated source-bound copies/order/deletions and moves among already captured input channels have separately reviewed offline model/Companion output and RAM collection ownership. Names, radio settings, notes and channel IDs/references remain unchanged. Broader editing and source/radio writes remain disabled.";
export const INPUT_CHANNEL_EXPORT_GATE =
    "Channel output requires the complete source-bound captured-origin/channel plan and separate output or collection review; no partial output may omit a channel change. New channels, reference renumbering, curve editing and source/radio writes remain disabled.";

export interface InputLinePlan {
    readonly originalBytes: Uint8Array;
    readonly origins: readonly number[];
    readonly channels?: readonly number[];
}

export interface InputLineState {
    readonly revision: number;
    readonly dirty: boolean;
    readonly outputQualified: boolean;
    readonly undoSteps: number;
    readonly redoSteps: number;
    readonly discardedUndoSteps: number;
    readonly bytes: number;
    readonly operations: readonly string[];
    readonly rows: readonly (ModelInputLine & {
        readonly id: number;
        readonly originIndex: number;
        readonly canDuplicate: boolean;
        readonly canMoveUp: boolean;
        readonly canMoveDown: boolean;
        readonly canDelete: boolean;
    })[];
}
export interface InputLineDraft {
    state(): InputLineState;
    originalBytes(): Uint8Array<ArrayBuffer>;
    draftBytes(): Uint8Array<ArrayBuffer>;
    plan(): InputLinePlan;
    project(plan: InputLinePlan): Uint8Array<ArrayBuffer>;
    duplicate(id: number): boolean;
    move(id: number, direction: "up" | "down"): boolean;
    moveToChannel(id: number, channel: number): boolean;
    remove(id: number): boolean;
    undo(): boolean;
    redo(): boolean;
    reset(): boolean;
}
interface Line {
    readonly id: number;
    readonly originIndex: number;
    readonly channel: string;
    readonly fragment: string;
    readonly bytes: number;
    readonly channelStart: number;
    readonly channelEnd: number;
}
interface Frame {
    readonly lines: readonly Line[];
    readonly label: string;
}
const sameBytes = (a: Uint8Array, b: Uint8Array) =>
    a.length === b.length && a.every((byte, index) => byte === b[index]);

export function createInputLineDraft(bytes: Uint8Array, options: { readonly profileId: string }): InputLineDraft {
    const { profileId } = options;
    if (bytes.byteLength > NATIVE_YAML_LIMITS.bytes)
        throw new NativeCodecError("input-lines-limit", "Line drafts require captured model bytes of at most 1 MiB.");
    function inspect(candidate: Uint8Array) {
        const document = inspectNativeYaml(candidate, { profileId });
        if (document.kind !== "model" || document.mode !== "verification-only")
            throw new NativeCodecError(
                "input-lines-unqualified",
                `An explicitly qualified Pocket model is required. ${document.diagnostics.map((issue) => issue.message).join(" ")}`.trim(),
            );
        const context = inspectModelInputs(document, profileId);
        if (!context.editable)
            throw new NativeCodecError("input-lines-context", context.issues.join(" "), ["expoData"]);
        return context;
    }
    const original = new Uint8Array(bytes);
    const context = inspect(original);
    const text = new TextDecoder().decode(original);
    const document = parseDocument(text, {
        schema: "failsafe",
        version: "1.2",
        stringKeys: true,
        keepSourceTokens: true,
        uniqueKeys: false,
    });
    const sequence = document.get("expoData", true);
    if (!isSeq(sequence) || sequence.srcToken?.type !== "block-seq" || !sequence.range)
        throw new NativeCodecError(
            "input-lines-shape",
            "Line operations require a captured block sequence; flow or ambiguous shapes remain read-only.",
            ["expoData"],
        );
    const token = sequence.srcToken;
    const firstOffset = token.items[0]?.start[0]?.offset;
    if (firstOffset === undefined || token.items.length !== context.rows.length)
        throw new NativeCodecError("input-lines-shape", "The captured line boundaries are incomplete.", ["expoData"]);
    const start = text.lastIndexOf("\n", firstOffset - 1) + 1;
    const indentation = text.slice(start, firstOffset);
    if (!/^ *$/u.test(indentation) || indentation.length !== token.indent)
        throw new NativeCodecError("input-lines-shape", "The captured sequence indentation is unsupported.", [
            "expoData",
        ]);
    const prefix = text.slice(0, start);
    const tail = text.slice(sequence.range[2]);
    const encoder = new TextEncoder();
    const initialLines = Object.freeze(
        token.items.map((item, index): Line => {
            const fragment =
                (index === 0 ? indentation : "") +
                CST.stringify({ type: "block-seq", offset: token.offset, indent: token.indent, items: [item] });
            if (
                item.value?.type !== "block-map" ||
                !fragment.startsWith(`${indentation}-`) ||
                !/\r?\n$/u.test(fragment)
            )
                throw new NativeCodecError(
                    "input-lines-shape",
                    "Each line requires a consistently indented block mapping with a terminating newline; ambiguous leading trivia remains read-only.",
                    ["expoData", index],
                );
            const node = sequence.items[index];
            const channel = isMap(node) ? node.get("chn", true) : undefined;
            const fragmentStart = index === 0 ? start : item.start[0]?.offset;
            if (
                !isScalar(channel) ||
                !channel.range ||
                fragmentStart === undefined ||
                channel.range[0] < fragmentStart ||
                channel.range[1] > fragmentStart + fragment.length
            )
                throw new NativeCodecError("input-lines-shape", "The captured channel scalar range is unavailable.", [
                    "expoData",
                    index,
                    "chn",
                ]);
            return Object.freeze({
                id: index,
                originIndex: index,
                channel: context.rows[index]!.channel!,
                fragment,
                bytes: encoder.encode(fragment).length,
                channelStart: channel.range[0] - fragmentStart,
                channelEnd: channel.range[1] - fragmentStart,
            });
        }),
    );
    if (prefix + initialLines.map((line) => line.fragment).join("") + tail !== text)
        throw new NativeCodecError("input-lines-shape", "Captured line fragments do not preserve the exact source.", [
            "expoData",
        ]);
    const fixedBytes = encoder.encode(prefix).length + encoder.encode(tail).length;
    const initial = Object.freeze({ lines: initialLines, label: "" });
    let frames: readonly Frame[] = [initial];
    let cursor = 0;
    let nextId = initialLines.length;
    let revision = 0;
    let discardedUndoSteps = 0;
    let currentBytes = original;
    let currentContext = context;
    const current = () => frames[cursor]!;

    function prepare(lines: readonly Line[]) {
        if (
            !lines.length ||
            lines.length > POCKET_2_12_4.inputLineCount ||
            fixedBytes + lines.reduce((sum, line) => sum + line.bytes, 0) > NATIVE_YAML_LIMITS.bytes
        )
            throw new NativeCodecError(
                "input-lines-limit",
                "The candidate exceeds 1 MiB or 1..64 existing line bounds.",
            );
        const candidate = encoder.encode(prefix + lines.map((line) => line.fragment).join("") + tail);
        const context = inspect(candidate);
        if (
            context.rows.length !== lines.length ||
            context.rows.some((row, index) => row.channel !== lines[index]!.channel)
        )
            throw new NativeCodecError(
                "input-lines-boundary",
                "Captured fragments changed the expected line boundaries or channels.",
            );
        return { candidate, context };
    }
    function retarget(line: Line, channel: number): Line {
        const rule = fieldRule("model", ["expoData", line.originIndex, "chn"]);
        if (!rule) throw new NativeCodecError("input-channel-rule", "The pinned channel codec is unavailable.");
        const encoded = encodeField(rule, channel, ["expoData", line.originIndex, "chn"]).token;
        const target = String(channel);
        if (!initialLines.some((item) => item.channel === target))
            throw new NativeCodecError(
                "input-channel-target",
                "Choose an already captured input channel; no new channel or reference is inferred.",
            );
        const origin = initialLines[line.originIndex]!;
        const scalar =
            target === origin.channel ? origin.fragment.slice(origin.channelStart, origin.channelEnd) : encoded;
        const fragment =
            origin.fragment.slice(0, origin.channelStart) + scalar + origin.fragment.slice(origin.channelEnd);
        return Object.freeze({
            ...line,
            channel: target,
            fragment,
            bytes: encoder.encode(fragment).length,
            channelEnd: origin.channelStart + scalar.length,
        });
    }
    function project(plan: InputLinePlan) {
        if (
            !plan ||
            !(plan.originalBytes instanceof Uint8Array) ||
            !Array.isArray(plan.origins) ||
            !sameBytes(original, plan.originalBytes)
        )
            throw new NativeCodecError(
                "input-lines-stale-plan",
                "The line plan does not match the exact captured original. Reopen and review the draft.",
            );
        if (!plan.origins.length || plan.origins.length > POCKET_2_12_4.inputLineCount)
            throw new NativeCodecError("input-lines-limit", "Origin plans require 1..64 existing line entries.");
        if (
            plan.channels !== undefined &&
            (!Array.isArray(plan.channels) || plan.channels.length !== plan.origins.length)
        )
            throw new NativeCodecError(
                "input-channel-plan",
                "Explicit channel plans require exactly one captured target per origin entry.",
            );
        const lines = plan.origins.map((origin, index) => {
            if (!Number.isSafeInteger(origin) || origin < 0 || origin >= initialLines.length)
                throw new NativeCodecError(
                    "input-lines-origin",
                    "Only existing captured line origins can be copied or reordered.",
                );
            const line = initialLines[origin]!;
            return plan.channels === undefined ? line : retarget(line, plan.channels[index]!);
        });
        const channels = new Set(lines.map((line) => line.channel));
        if (initialLines.some((line) => !channels.has(line.channel)))
            throw new NativeCodecError(
                "input-lines-last-channel",
                "A channel's last line cannot be deleted; references are not remapped.",
            );
        if (lines.some((line, index) => index > 0 && Number(line.channel) < Number(lines[index - 1]!.channel)))
            throw new NativeCodecError(
                "input-lines-channel",
                "Plans must retain nondecreasing captured channel order.",
            );
        return prepare(lines).candidate;
    }
    function snapshot(): InputLineState {
        const lines = current().lines;
        return Object.freeze({
            revision,
            dirty: !sameBytes(original, currentBytes),
            outputQualified: lines.every((line) => line.fragment === retarget(line, Number(line.channel)).fragment),
            undoSteps: cursor,
            redoSteps: frames.length - 1 - cursor,
            discardedUndoSteps,
            bytes: currentBytes.length,
            operations: Object.freeze(frames.slice(1, cursor + 1).map((frame) => frame.label)),
            rows: Object.freeze(
                currentContext.rows.map((row, index) =>
                    Object.freeze({
                        ...row,
                        id: lines[index]!.id,
                        originIndex: lines[index]!.originIndex,
                        canDuplicate:
                            lines.length < POCKET_2_12_4.inputLineCount &&
                            currentBytes.length + lines[index]!.bytes <= NATIVE_YAML_LIMITS.bytes,
                        canMoveUp: index > 0 && lines[index - 1]!.channel === row.channel,
                        canMoveDown: lines[index + 1]?.channel === row.channel,
                        canDelete: lines.filter((line) => line.channel === row.channel).length > 1,
                    }),
                ),
            ),
        });
    }
    let state = snapshot();
    function selected(id: number) {
        const index = current().lines.findIndex((line) => line.id === id);
        if (!Number.isSafeInteger(id) || index < 0)
            throw new NativeCodecError("input-lines-selection", "Select an existing line in the current RAM draft.");
        return index;
    }
    function commit(lines: readonly Line[], label: string) {
        const checked = prepare(lines);
        if (sameBytes(currentBytes, checked.candidate)) return false;
        const next = [...frames.slice(0, cursor + 1), Object.freeze({ lines: Object.freeze([...lines]), label })];
        if (next.length > INPUT_LINE_HISTORY_LIMIT + 1) {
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
    }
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
            if (!state.outputQualified)
                throw new NativeCodecError("input-channel-export-gate", INPUT_CHANNEL_EXPORT_GATE);
            const lines = current().lines;
            const plan = Object.freeze({
                originalBytes: new Uint8Array(original),
                origins: Object.freeze(lines.map((line) => line.originIndex)),
                ...(lines.some((line) => line.channel !== initialLines[line.originIndex]!.channel)
                    ? { channels: Object.freeze(lines.map((line) => Number(line.channel))) }
                    : {}),
            });
            if (!sameBytes(currentBytes, project(plan)))
                throw new NativeCodecError("input-channel-export-gate", INPUT_CHANNEL_EXPORT_GATE);
            return plan;
        },
        project,
        duplicate(id: number) {
            const index = selected(id);
            const lines = [...current().lines];
            lines.splice(index + 1, 0, Object.freeze({ ...lines[index]!, id: nextId }));
            const changed = commit(lines, `Duplicate line ${index} within captured channel ${lines[index]!.channel}`);
            if (changed) nextId++;
            return changed;
        },
        move(id: number, direction: "up" | "down") {
            const index = selected(id);
            if (direction !== "up" && direction !== "down")
                throw new NativeCodecError("input-lines-direction", "Only explicit up/down moves are supported.");
            const target = index + (direction === "up" ? -1 : 1);
            const lines = [...current().lines];
            if (!lines[target] || lines[target]!.channel !== lines[index]!.channel)
                throw new NativeCodecError("input-lines-channel", "Moves cannot cross captured channel boundaries.");
            [lines[index], lines[target]] = [lines[target]!, lines[index]!];
            return commit(lines, `Move line ${index} ${direction} within captured channel ${lines[index]!.channel}`);
        },
        moveToChannel(id: number, channel: number) {
            const index = selected(id);
            const line = current().lines[index]!;
            const moved = retarget(line, channel);
            const target = moved.channel;
            if (line.channel === target) return false;
            if (current().lines.filter((item) => item.channel === line.channel).length < 2)
                throw new NativeCodecError(
                    "input-lines-last-channel",
                    "The original channel must retain a line; references are not remapped.",
                );
            const lines = current().lines.filter((item) => item.id !== id);
            const after = lines.findLastIndex((item) => item.channel === target);
            if (after < 0)
                throw new NativeCodecError("input-channel-target", "The captured target channel is unavailable.");
            const next = [...lines];
            next.splice(after + 1, 0, moved);
            return commit(next, `Move line ${index} to captured channel ${channel}; keep existing references`);
        },
        remove(id: number) {
            const index = selected(id);
            const line = current().lines[index]!;
            if (current().lines.filter((item) => item.channel === line.channel).length < 2)
                throw new NativeCodecError(
                    "input-lines-last-channel",
                    "A channel's last line cannot be deleted; references are not remapped.",
                );
            return commit(
                current().lines.filter((item) => item.id !== id),
                `Delete line ${index}; retain channel ${line.channel}`,
            );
        },
        undo: () => history(cursor - 1),
        redo: () => history(cursor + 1),
        reset() {
            if (frames.length === 1 && !state.dirty && !discardedUndoSteps) return false;
            frames = [initial];
            cursor = 0;
            nextId = initialLines.length;
            discardedUndoSteps = 0;
            currentBytes = original;
            currentContext = context;
            revision++;
            state = snapshot();
            return true;
        },
    });
}
