import { CST, isMap, isScalar, isSeq, parseDocument } from "yaml";
import { NativeCodecError } from "../../domain/edgetx/fields";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../domain/edgetx/profile";
import { createMixDraft } from "./modelMixes";
import type { MixRow } from "./modelMixes";

export const MIX_WORKBENCH_GATE =
    "Only independently reviewed complete source-bound Mixes workbench plans have offline model/Companion output and reversible RAM collection ownership. No source/radio writes, default insertion, reference renumbering or simulation.";
const keys = ["destCh", "carryTrim", "delayPrec", "delayUp", "delayDown", "speedPrec", "speedUp", "speedDown"] as const;
type Key = (typeof keys)[number];
export interface MixTiming {
    readonly precision: number;
    readonly up: number;
    readonly down: number;
}
export interface MixWorkbenchPlan {
    readonly originalBytes: Uint8Array;
    readonly lines: readonly {
        readonly originIndex: number;
        readonly channel: number;
        readonly trim?: number;
        readonly delay?: MixTiming;
        readonly speed?: MixTiming;
    }[];
}
export interface MixWorkbenchRow extends MixRow {
    readonly id: number;
    readonly originIndex: number;
    readonly trim: number | undefined;
    readonly delay: MixTiming | undefined;
    readonly speed: MixTiming | undefined;
    readonly canDuplicate: boolean;
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
}
export interface MixWorkbenchState {
    readonly revision: number;
    readonly dirty: boolean;
    readonly undoSteps: number;
    readonly redoSteps: number;
    readonly discardedUndoSteps: number;
    readonly bytes: number;
    readonly operations: readonly string[];
    readonly rows: readonly MixWorkbenchRow[];
}
export interface MixWorkbench {
    state(): MixWorkbenchState;
    originalBytes(): Uint8Array<ArrayBuffer>;
    draftBytes(): Uint8Array<ArrayBuffer>;
    plan(): MixWorkbenchPlan;
    project(plan: MixWorkbenchPlan): Uint8Array<ArrayBuffer>;
    setTrim(id: number, value: number): boolean;
    setTiming(id: number, kind: "delay" | "speed", value: MixTiming): boolean;
    duplicate(id: number): boolean;
    move(id: number, direction: "up" | "down"): boolean;
    assign(id: number, channel: number, action: "copy" | "move"): boolean;
    remove(id: number): boolean;
    undo(): boolean;
    redo(): boolean;
    reset(): boolean;
}
interface Span {
    readonly start: number;
    readonly end: number;
    readonly value: string;
}
interface Origin {
    readonly fragment: string;
    readonly spans: Readonly<Partial<Record<Key, Span>>>;
}
interface Line {
    readonly id: number;
    readonly originIndex: number;
    readonly values: Readonly<Partial<Record<Key, number>>>;
}
interface Frame {
    readonly lines: readonly Line[];
    readonly label: string;
}
const encoder = new TextEncoder();
const sameBytes = (a: Uint8Array, b: Uint8Array) =>
    a.length === b.length && a.every((byte, index) => byte === b[index]);
const integer = (raw: string | undefined, maximum: number) =>
    raw !== undefined && /^(0|[1-9]\d*)$/u.test(raw) && Number(raw) <= maximum ? Number(raw) : undefined;
const sameTiming = (a: MixTiming | undefined, b: MixTiming | undefined) =>
    a?.precision === b?.precision && a?.up === b?.up && a?.down === b?.down;
const fail = (code: string, message: string): never => {
    throw new NativeCodecError(`mix-workbench-${code}`, message, ["mixData"]);
};

function capture(text: string, count: number) {
    const document = parseDocument(text, {
        schema: "failsafe",
        version: "1.2",
        stringKeys: true,
        keepSourceTokens: true,
        uniqueKeys: false,
    });
    const sequence = document.get("mixData", true);
    if (!isSeq(sequence) || sequence.srcToken?.type !== "block-seq" || !sequence.range)
        return fail("shape", "Ordered operations require an existing block sequence of block mappings.");
    const token = sequence.srcToken;
    const first = token.items[0]?.start[0]?.offset;
    if (first === undefined || token.items.length !== count)
        return fail("shape", "The captured Mixes line boundaries are incomplete.");
    const start = text.lastIndexOf("\n", first - 1) + 1;
    const indentation = text.slice(start, first);
    if (!/^ *$/u.test(indentation) || indentation.length !== token.indent)
        return fail("shape", "Ambiguous Mixes indentation remains read-only.");
    const origins = Object.freeze(
        token.items.map((item, index): Origin => {
            const fragment =
                (index === 0 ? indentation : "") +
                CST.stringify({ type: "block-seq", offset: token.offset, indent: token.indent, items: [item] });
            if (
                item.value?.type !== "block-map" ||
                !fragment.startsWith(`${indentation}-`) ||
                !/\r?\n$/u.test(fragment)
            )
                return fail(
                    "shape",
                    "Each Mixes line requires a consistently indented block mapping and final newline.",
                );
            const node = sequence.items[index];
            const fragmentStart = index === 0 ? start : item.start[0]?.offset;
            if (!isMap(node) || fragmentStart === undefined)
                return fail("shape", "Captured Mixes mapping ranges are unavailable.");
            const spans: Partial<Record<Key, Span>> = {};
            for (const key of keys) {
                const scalar = node.get(key, true);
                if (!isScalar(scalar) || !scalar.range || typeof scalar.value !== "string") continue;
                const [begin, end] = scalar.range;
                if (begin < fragmentStart || end > fragmentStart + fragment.length)
                    return fail("shape", "A captured scalar escapes its Mixes line.");
                spans[key] = Object.freeze({
                    start: begin - fragmentStart,
                    end: end - fragmentStart,
                    value: scalar.value,
                });
            }
            return Object.freeze({ fragment, spans: Object.freeze(spans) });
        }),
    );
    const prefix = text.slice(0, start);
    const tail = text.slice(sequence.range[2]);
    if (prefix + origins.map((origin) => origin.fragment).join("") + tail !== text)
        return fail("shape", "Captured Mixes fragments must preserve the exact original bytes.");
    return {
        origins,
        prefix,
        tail,
        empty: indentation + "[]" + (/\r\n$/u.test(origins[0]!.fragment) ? "\r\n" : "\n"),
        fixedBytes: encoder.encode(prefix).length + encoder.encode(tail).length,
    };
}

export function createMixWorkbench(bytes: Uint8Array, options: { readonly profileId: string }): MixWorkbench {
    if (options.profileId !== profile.id || bytes.byteLength > NATIVE_YAML_LIMITS.bytes)
        return fail("profile", "Explicit Pocket ELRS / v2.12.4 model bytes within 1 MiB are required.");
    function inspect(candidate: Uint8Array): readonly MixRow[] {
        const document = inspectNativeYaml(candidate, { profileId: profile.id });
        if (document.kind !== "model" || document.mode !== "verification-only")
            return fail(
                "context",
                `Native model qualification failed. ${document.diagnostics.map((issue) => issue.message).join(" ")}`,
            );
        const children = document.childKeys(["mixData"]);
        if (!children) return fail("shape", "An existing mixData sequence is required.");
        if (!children.length) return Object.freeze([]);
        const rows = createMixDraft(candidate, { profileId: profile.id }).state().rows;
        if (rows.some((row) => !row.editable))
            return fail(
                "context",
                "Every captured line requires a qualified active source, destination and existing field context.",
            );
        if (rows.some((row, index) => index > 0 && Number(row.channel) < Number(rows[index - 1]!.channel)))
            return fail("order", "Captured destinations must already be in nondecreasing order; no automatic sorting.");
        return rows;
    }
    const original = new Uint8Array(bytes);
    const initialRows = inspect(original);
    if (!initialRows.length)
        return fail("shape", "Start with 1..64 captured active Mixes lines; no default insertion.");
    const source = capture(new TextDecoder().decode(original), initialRows.length);
    const initial: Frame = Object.freeze({
        label: "",
        lines: Object.freeze(
            initialRows.map((_, index) => Object.freeze({ id: index, originIndex: index, values: Object.freeze({}) })),
        ),
    });
    let frames: readonly Frame[] = [initial];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;
    let nextId = initialRows.length;
    let currentBytes = original;
    let currentRows = initialRows;
    const current = () => frames[cursor]!;
    const channel = (line: Line) => line.values.destCh ?? Number(initialRows[line.originIndex]!.channel);
    function fragment(line: Line) {
        const origin = source.origins[line.originIndex]!;
        let text = origin.fragment;
        const replacements = keys
            .filter((key) => line.values[key] !== undefined)
            .map((key) => {
                const span = origin.spans[key];
                if (!span) return fail("missing", "Absent or non-scalar Mixes fields cannot be inserted or repaired.");
                const value = line.values[key]!;
                return {
                    ...span,
                    token: Number(span.value) === value ? origin.fragment.slice(span.start, span.end) : String(value),
                };
            })
            .sort((a, b) => b.start - a.start);
        for (const span of replacements) text = text.slice(0, span.start) + span.token + text.slice(span.end);
        return text;
    }
    function prepare(lines: readonly Line[]) {
        if (lines.length > profile.mixCount) return fail("limit", "At most 64 Mixes lines may exist.");
        const fragments = lines.map(fragment);
        const bodyBytes = lines.length
            ? fragments.reduce((size, text) => size + encoder.encode(text).length, 0)
            : encoder.encode(source.empty).length;
        if (source.fixedBytes + bodyBytes > NATIVE_YAML_LIMITS.bytes)
            return fail("limit", "The RAM candidate exceeds 1 MiB.");
        const body = lines.length ? fragments.join("") : source.empty;
        const candidate = encoder.encode(source.prefix + body + source.tail);
        const rows = inspect(candidate);
        if (rows.length !== lines.length || rows.some((row, index) => Number(row.channel) !== channel(lines[index]!)))
            return fail("boundary", "The candidate changed its expected line boundaries or destination channels.");
        return { candidate, rows };
    }
    function timing(row: MixRow, kind: "delay" | "speed"): MixTiming | undefined {
        const raw = (key: string) => row.preserved.find((field) => field.name === key)?.raw;
        const precision = integer(raw(`${kind}Prec`), 1);
        const up = integer(raw(`${kind}Up`), 250);
        const down = integer(raw(`${kind}Down`), 250);
        return precision === undefined || up === undefined || down === undefined
            ? undefined
            : Object.freeze({ precision, up, down });
    }
    const trimValue = (row: MixRow) => integer(row.preserved.find((field) => field.name === "carryTrim")?.raw, 1);
    function trimValues(row: MixRow, value: number): Partial<Record<Key, number>> {
        if (trimValue(row) === undefined || !Number.isInteger(value) || value < 0 || value > 1)
            return fail("trim", "Only an existing qualified trim scalar accepts 0 (Yes) or 1 (No).");
        return { carryTrim: value };
    }
    function timingValues(row: MixRow, kind: "delay" | "speed", value: MixTiming): Partial<Record<Key, number>> {
        if (
            (kind !== "delay" && kind !== "speed") ||
            !timing(row, kind) ||
            !value ||
            typeof value !== "object" ||
            Object.keys(value).some((key) => !["precision", "up", "down"].includes(key)) ||
            !Number.isInteger(value.precision) ||
            value.precision < 0 ||
            value.precision > 1 ||
            !Number.isInteger(value.up) ||
            value.up < 0 ||
            value.up > 250 ||
            !Number.isInteger(value.down) ||
            value.down < 0 ||
            value.down > 250
        )
            return fail(
                "timing",
                "An existing complete timing group requires precision 0/1 and both raw values 0..250.",
            );
        return { [`${kind}Prec`]: value.precision, [`${kind}Up`]: value.up, [`${kind}Down`]: value.down };
    }
    function project(plan: MixWorkbenchPlan) {
        if (
            !plan ||
            !(plan.originalBytes instanceof Uint8Array) ||
            !sameBytes(original, plan.originalBytes) ||
            !Array.isArray(plan.lines) ||
            Object.keys(plan).some((key) => key !== "originalBytes" && key !== "lines")
        )
            return fail("stale-plan", "A complete Mixes workbench plan must match the exact captured original bytes.");
        if (plan.lines.length > profile.mixCount) return fail("limit", "At most 64 Mixes lines may exist.");
        const lines: Line[] = [];
        for (let index = 0; index < plan.lines.length; index++) {
            const entry = plan.lines[index];
            if (
                !entry ||
                typeof entry !== "object" ||
                Object.keys(entry).some((key) => !["originIndex", "channel", "trim", "delay", "speed"].includes(key)) ||
                !Number.isSafeInteger(entry.originIndex) ||
                entry.originIndex < 0 ||
                !initialRows[entry.originIndex] ||
                !Number.isSafeInteger(entry.channel) ||
                entry.channel < 0 ||
                entry.channel >= profile.outputCount
            )
                return fail(
                    "plan-line",
                    "Every planned line requires an existing numeric origin, destination 0..31 and only owned trim/timing values.",
                );
            const origin = initialRows[entry.originIndex]!;
            lines.push(
                Object.freeze({
                    id: index,
                    originIndex: entry.originIndex,
                    values: Object.freeze({
                        destCh: entry.channel,
                        ...(entry.trim === undefined ? {} : trimValues(origin, entry.trim)),
                        ...(entry.delay === undefined ? {} : timingValues(origin, "delay", entry.delay)),
                        ...(entry.speed === undefined ? {} : timingValues(origin, "speed", entry.speed)),
                    }),
                }),
            );
        }
        return prepare(lines).candidate;
    }
    function snapshot(): MixWorkbenchState {
        return Object.freeze({
            revision,
            dirty: !sameBytes(original, currentBytes),
            undoSteps: cursor,
            redoSteps: frames.length - 1 - cursor,
            discardedUndoSteps,
            bytes: currentBytes.length,
            operations: Object.freeze(frames.slice(1, cursor + 1).map((frame) => frame.label)),
            rows: Object.freeze(
                currentRows.map((row, index) => {
                    const line = current().lines[index]!;
                    return Object.freeze({
                        ...row,
                        id: line.id,
                        originIndex: line.originIndex,
                        trim: trimValue(row),
                        delay: timing(row, "delay"),
                        speed: timing(row, "speed"),
                        canDuplicate:
                            currentRows.length < profile.mixCount &&
                            currentBytes.length + encoder.encode(fragment(line)).length <= NATIVE_YAML_LIMITS.bytes,
                        canMoveUp:
                            (index > 0 && currentRows[index - 1]!.channel === row.channel) || Number(row.channel) > 0,
                        canMoveDown:
                            currentRows[index + 1]?.channel === row.channel ||
                            Number(row.channel) < profile.outputCount - 1,
                    });
                }),
            ),
        });
    }
    let state = snapshot();
    function selected(id: number) {
        const index = current().lines.findIndex((line) => line.id === id);
        if (!Number.isSafeInteger(id) || index < 0) return fail("selection", "Select an existing current RAM line.");
        return index;
    }
    function commit(lines: readonly Line[], label: string) {
        const checked = prepare(lines);
        if (sameBytes(currentBytes, checked.candidate)) return false;
        const next = [...frames.slice(0, cursor + 1), Object.freeze({ lines: Object.freeze([...lines]), label })];
        if (next.length > 101) {
            next.shift();
            discardedUndoSteps++;
        }
        frames = next;
        cursor = frames.length - 1;
        currentBytes = checked.candidate;
        currentRows = checked.rows;
        revision++;
        state = snapshot();
        return true;
    }
    function replace(index: number, values: Partial<Record<Key, number>>, label: string) {
        const lines = [...current().lines];
        const line = lines[index]!;
        lines[index] = Object.freeze({ ...line, values: Object.freeze({ ...line.values, ...values }) });
        return commit(lines, label);
    }
    function history(target: number) {
        if (target < 0 || target >= frames.length) return false;
        const checked = prepare(frames[target]!.lines);
        cursor = target;
        currentBytes = checked.candidate;
        currentRows = checked.rows;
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
                lines: Object.freeze(
                    current().lines.map((line, index) => {
                        const before = initialRows[line.originIndex]!;
                        const after = state.rows[index]!;
                        return Object.freeze({
                            originIndex: line.originIndex,
                            channel: channel(line),
                            ...(after.trim !== undefined && after.trim !== trimValue(before)
                                ? { trim: after.trim }
                                : {}),
                            ...(after.delay && !sameTiming(after.delay, timing(before, "delay"))
                                ? { delay: after.delay }
                                : {}),
                            ...(after.speed && !sameTiming(after.speed, timing(before, "speed"))
                                ? { speed: after.speed }
                                : {}),
                        });
                    }),
                ),
            });
            if (!sameBytes(currentBytes, project(plan)))
                return fail(
                    "plan-boundary",
                    "The source-bound plan must reproduce the complete current RAM Mixes model.",
                );
            return plan;
        },
        project,
        setTrim(id, value) {
            const index = selected(id);
            return replace(
                index,
                trimValues(currentRows[index]!, value),
                `Set line ${index} trim to ${value === 0 ? "Yes" : "No"}`,
            );
        },
        setTiming(id, kind, value) {
            const index = selected(id);
            const values = timingValues(currentRows[index]!, kind, value);
            return replace(
                index,
                values,
                `Set line ${index} ${kind}: precision ${value.precision}, up ${value.up}, down ${value.down} raw ticks`,
            );
        },
        duplicate(id) {
            const index = selected(id);
            const lines = [...current().lines];
            lines.splice(index + 1, 0, Object.freeze({ ...lines[index]!, id: nextId }));
            const changed = commit(lines, `Duplicate line ${index} after itself; preserve complete captured metadata`);
            if (changed) nextId++;
            return changed;
        },
        move(id, direction) {
            const index = selected(id);
            if (direction !== "up" && direction !== "down") return fail("direction", "Choose explicit up or down.");
            const lines = [...current().lines];
            const line = lines[index]!;
            const step = direction === "up" ? -1 : 1;
            const target = index + step;
            if (lines[target] && channel(lines[target]!) === channel(line)) {
                [lines[index], lines[target]] = [lines[target]!, line];
                return commit(lines, `Swap line ${index} ${direction} within channel ${channel(line)}`);
            }
            const destination = channel(line) + step;
            if (destination < 0 || destination >= profile.outputCount) return false;
            return replace(
                index,
                { destCh: destination },
                `Move line ${index} ${direction} to channel ${destination}; do not swap across channels`,
            );
        },
        assign(id, destination, action) {
            const index = selected(id);
            if (
                !Number.isSafeInteger(destination) ||
                destination < 0 ||
                destination >= profile.outputCount ||
                (action !== "copy" && action !== "move")
            )
                return fail("target", "Choose explicit copy/move and a native destination channel 0..31.");
            const line = current().lines[index]!;
            if (action === "move" && destination === channel(line)) return false;
            const assigned = Object.freeze({
                ...line,
                id: action === "copy" ? nextId : line.id,
                values: Object.freeze({ ...line.values, destCh: destination }),
            });
            const lines = current().lines.filter((item) => action === "copy" || item.id !== id);
            const target = lines.findIndex((item) => channel(item) > destination);
            const next = [...lines];
            next.splice(target < 0 ? lines.length : target, 0, assigned);
            const changed = commit(
                next,
                `${action === "copy" ? "Copy" : "Move"} line ${index} to end of channel ${destination}`,
            );
            if (changed && action === "copy") nextId++;
            return changed;
        },
        remove(id) {
            const index = selected(id);
            return commit(
                current().lines.filter((line) => line.id !== id),
                `Delete line ${index}; do not renumber channel references`,
            );
        },
        undo: () => history(cursor - 1),
        redo: () => history(cursor + 1),
        reset() {
            if (frames.length === 1 && !state.dirty && !discardedUndoSteps) return false;
            frames = [initial];
            cursor = 0;
            nextId = initialRows.length;
            discardedUndoSteps = 0;
            currentBytes = original;
            currentRows = initialRows;
            revision++;
            state = snapshot();
            return true;
        },
    } satisfies MixWorkbench);
}
