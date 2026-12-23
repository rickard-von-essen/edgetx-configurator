import { isMap, isScalar, parseDocument } from "yaml";
import { NativeCodecError } from "../../domain/edgetx/fields";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../domain/edgetx/profile";

export const MODEL_OUTPUTS_HISTORY_LIMIT = 100;
export const MODEL_OUTPUTS_GATE =
    "Qualified source-bound Pocket ELRS 2.12.4 Outputs: all 16 actual canonical Companion reexports and separate Pocket/Companion opening/display checks passed. Complete existing literal/None rows and explicit default-row materialization support separately reviewed offline native/ETX output and collection apply. Incomplete rows, GVars, non-ASCII names and nonzero custom curves remain read-only, not invalid radio data. No source/radio writes, hardware qualification, calibration, automatic defaults, curve objects or simulation. Extended-limit changes validate all captured numeric values and reject without explicit corrections: deliberately stricter than native flag-only toggling and Companion clamping.";

export interface ModelOutputValues {
    readonly min: number;
    readonly max: number;
    readonly revert: 0 | 1;
    readonly offset: number;
    readonly ppmCenter: number;
    readonly symetrical: 0 | 1;
    readonly name: string;
    readonly curve: number;
}
export const MODEL_OUTPUT_DEFAULTS: Readonly<ModelOutputValues> = Object.freeze({
    min: 0,
    max: 0,
    revert: 0,
    offset: 0,
    ppmCenter: 0,
    symetrical: 0,
    name: "",
    curve: 0,
});
export interface ModelOutputRow {
    readonly channel: number;
    readonly present: boolean;
    readonly created: boolean;
    readonly editable: boolean;
    readonly canMaterialize: boolean;
    readonly values: Readonly<ModelOutputValues> | undefined;
    readonly raw: Readonly<Partial<Record<keyof ModelOutputValues, string>>>;
    readonly issues: readonly string[];
}
export interface ModelOutputsView {
    readonly qualified: boolean;
    readonly extendedLimits: 0 | 1 | undefined;
    readonly canSetExtendedLimits: boolean;
    readonly curveOptions: readonly number[];
    readonly rows: readonly ModelOutputRow[];
    readonly issues: readonly string[];
}
export type ModelOutputRowCommand =
    | { readonly kind: "set"; readonly channel: number; readonly values: Readonly<ModelOutputValues> }
    | {
          readonly kind: "update";
          readonly channel: number;
          readonly values: Readonly<Partial<ModelOutputValues>>;
      }
    | { readonly kind: "materialize"; readonly channel: number };
export interface ModelOutputsCommand {
    readonly extendedLimits?: 0 | 1;
    readonly rows: readonly ModelOutputRowCommand[];
}
export interface ModelOutputsPlan {
    readonly originalBytes: Uint8Array;
    readonly profileId: string;
    readonly extendedLimits?: 0 | 1;
    readonly changes: readonly {
        readonly channel: number;
        readonly kind: "existing" | "materialized";
        readonly values: Readonly<ModelOutputValues>;
    }[];
}
export interface ModelOutputsState extends ModelOutputsView {
    readonly revision: number;
    readonly dirty: boolean;
    readonly bytes: number;
    readonly undoSteps: number;
    readonly redoSteps: number;
    readonly discardedUndoSteps: number;
    readonly operations: readonly string[];
}
export interface ModelOutputsEditorSnapshot {
    readonly state: ModelOutputsState | undefined;
    readonly plan: ModelOutputsPlan | undefined;
    readonly pending: boolean;
}
export interface ModelOutputsDraft {
    state(): ModelOutputsState;
    originalBytes(): Uint8Array<ArrayBuffer>;
    draftBytes(): Uint8Array<ArrayBuffer>;
    plan(): ModelOutputsPlan;
    project(plan: ModelOutputsPlan): Uint8Array<ArrayBuffer>;
    review(): readonly string[];
    apply(command: ModelOutputsCommand): boolean;
    set(channel: number, values: Readonly<ModelOutputValues>): boolean;
    update(channel: number, values: Readonly<Partial<ModelOutputValues>>): boolean;
    materialize(channel: number): boolean;
    setExtendedLimits(value: 0 | 1): boolean;
    undo(): boolean;
    redo(): boolean;
    reset(): boolean;
}

const keys = ["min", "max", "revert", "offset", "ppmCenter", "symetrical", "name", "curve"] as const;
type Key = (typeof keys)[number];
type NumericKey = "min" | "max" | "offset" | "ppmCenter";
type PercentKey = "min" | "max" | "offset";
interface Span {
    readonly start: number;
    readonly end: number;
    readonly token: string;
}
interface CapturedRow {
    readonly row: ModelOutputRow;
    readonly spans: Readonly<Partial<Record<Key, Span>>>;
    readonly numeric: Readonly<Partial<Record<NumericKey, number>>>;
    readonly start: number | undefined;
}
interface Source {
    readonly original: Uint8Array<ArrayBuffer>;
    readonly text: string;
    readonly nativeQualified: boolean;
    readonly qualified: boolean;
    readonly extendedLimits: 0 | 1 | undefined;
    readonly flagSpan: Span | undefined;
    readonly rows: readonly CapturedRow[];
    readonly issues: readonly string[];
    readonly containerMissing: boolean;
    readonly finalInsertion: number | undefined;
    readonly indentation: string;
    readonly newline: string;
}
interface Frame {
    readonly extendedLimits: 0 | 1 | undefined;
    readonly values: readonly (Readonly<ModelOutputValues> | undefined)[];
    readonly label: string;
}
const encoder = new TextEncoder();
const numericKeys = ["min", "max", "offset", "ppmCenter"] as const;
const isBytes = (value: unknown): value is Uint8Array =>
    ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === "[object Uint8Array]";
const sameBytes = (a: Uint8Array, b: Uint8Array) =>
    a.length === b.length && a.every((byte, index) => byte === b[index]);
const sameValues = (a: ModelOutputValues, b: ModelOutputValues) => keys.every((key) => a[key] === b[key]);
const fail = (code: string, message: string, channel?: number): never => {
    throw new NativeCodecError(`model-outputs-${code}`, message, channel === undefined ? [] : ["limitData", channel]);
};
const literal = (raw: string | undefined) =>
    raw !== undefined && /^-?\d+$/u.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined;
const bit = (raw: string | undefined): 0 | 1 | undefined => (raw === "0" ? 0 : raw === "1" ? 1 : undefined);
const bounds = (key: NumericKey, extended: 0 | 1): readonly [number, number] =>
    key === "min"
        ? [extended ? -500 : 0, 1000]
        : key === "max"
          ? [-1000, extended ? 500 : 0]
          : key === "offset"
            ? [-1000, 1000]
            : [-500, 500];
function inBounds(key: NumericKey, value: number | undefined, extended: 0 | 1): value is number {
    const [min, max] = bounds(key, extended);
    return value !== undefined && Number.isSafeInteger(value) && value >= min && value <= max;
}
function record(value: unknown, allowed: readonly string[], required: readonly string[], label: string) {
    if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    )
        return fail("type", `${label} must be an ordinary record.`);
    for (const key of Reflect.ownKeys(value)) {
        if (
            typeof key !== "string" ||
            !allowed.includes(key) ||
            !Object.getOwnPropertyDescriptor(value, key)?.enumerable ||
            !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, "value")
        )
            return fail("unowned", `${label} contains an unknown or non-data property.`);
    }
    if (required.some((key) => !Object.hasOwn(value, key)))
        return fail("missing", `${label} is missing required properties.`);
    return value as Readonly<Record<string, unknown>>;
}
function array(value: unknown, label: string): readonly unknown[] {
    if (
        !Array.isArray(value) ||
        Object.getPrototypeOf(value) !== Array.prototype ||
        value.length > profile.outputCount ||
        Reflect.ownKeys(value).length !== value.length + 1
    )
        return fail("array", `${label} must be a dense ordinary array of at most 32 entries.`);
    for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value"))
            return fail("array", `${label} cannot contain holes or accessors.`);
    }
    return value;
}
function channelValue(value: unknown): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value >= profile.outputCount)
        return fail("channel", "Select an explicit zero-based Output channel 0..31.");
    return value === 0 ? 0 : value;
}
function flagValue(value: unknown): 0 | 1 {
    if (value !== 0 && value !== 1) return fail("flag", "Extended limits requires the explicit native number 0 or 1.");
    return value;
}
function valueRecord(value: unknown, complete: boolean) {
    const input = record(value, keys, complete ? keys : [], "Output values");
    for (const key of Object.keys(input)) {
        const item = input[key];
        if (key === "name") {
            if (typeof item !== "string" || item.length > 4 || !/^[ A-Za-z0-9_.,-]*$/u.test(item))
                return fail("name", "Output names require 0..4 allowed ASCII characters without truncation.");
        } else if (typeof item !== "number" || !Number.isSafeInteger(item)) {
            return fail("type", "Output numeric fields require native signed decimal integers, never coercion.");
        } else if ((key === "revert" || key === "symetrical") && item !== 0 && item !== 1) {
            return fail("bit", "Reversal and symetrical require native 0 or 1.");
        } else if (key === "curve" && item !== 0) {
            return fail(
                "curve",
                "Only curve 0 is qualified. Signed custom references require separately qualified existing curve slots; no inferred identity or curve objects.",
            );
        }
    }
    return input;
}
function values(value: unknown, extended: 0 | 1): Readonly<ModelOutputValues> {
    const input = valueRecord(value, true);
    for (const key of numericKeys) {
        const item = input[key];
        if (typeof item !== "number" || !inBounds(key, item, extended)) {
            const [min, max] = bounds(key, extended);
            return fail("range", `${key} requires native ${min}..${max} with extendedLimits ${extended}.`);
        }
    }
    return Object.freeze({
        min: input.min as number,
        max: input.max as number,
        revert: input.revert as 0 | 1,
        offset: input.offset as number,
        ppmCenter: input.ppmCenter as number,
        symetrical: input.symetrical as 0 | 1,
        name: input.name as string,
        curve: input.curve as number,
    });
}

function percentField(field: PercentKey) {
    if (field !== "min" && field !== "max" && field !== "offset")
        return fail("percent-field", "Choose min, max or offset native percent units.");
    return field === "min" ? -1000 : field === "max" ? 1000 : 0;
}
export function outputPercentText(field: PercentKey, nativeValue: number): string {
    const bias = percentField(field);
    if (!inBounds(field, nativeValue, 1)) return fail("range", "The native percent value is outside its bounds.");
    const tenths = nativeValue + bias;
    return `${tenths < 0 ? "-" : ""}${Math.floor(Math.abs(tenths) / 10)}.${Math.abs(tenths) % 10}`;
}
export function outputPercentNative(field: PercentKey, text: string): number {
    const bias = percentField(field);
    if (typeof text !== "string" || !/^-?(0|[1-9]\d*)(?:\.\d)?$/u.test(text))
        return fail("percent-text", "Use explicit decimal percent text with at most one decimal place.");
    const negative = text.startsWith("-");
    const [whole, fraction = "0"] = (negative ? text.slice(1) : text).split(".");
    const tenths = Number(whole) * 10 + Number(fraction);
    const native = (negative ? -tenths : tenths) - bias;
    if (!Number.isSafeInteger(tenths) || !inBounds(field, native, 1))
        return fail("range", "The percent value is outside its native bounds.");
    return native === 0 ? 0 : native;
}
export function outputCenterMicroseconds(nativeValue: number): number {
    if (!inBounds("ppmCenter", nativeValue, 0)) return fail("range", "Native ppmCenter requires -500..500.");
    return 1500 + nativeValue;
}
export function outputCenterNative(microseconds: number): number {
    if (
        typeof microseconds !== "number" ||
        !Number.isSafeInteger(microseconds) ||
        microseconds < 1000 ||
        microseconds > 2000
    )
        return fail("range", "Center requires integer microseconds 1000..2000.");
    return microseconds - 1500;
}

function capture(bytes: Uint8Array, profileId: string): Source {
    const native = inspectNativeYaml(bytes, { profileId });
    const original = native.originalBytes();
    const nativeQualified = native.kind === "model" && native.mode === "verification-only";
    const issues = native.diagnostics.map((item) => item.message);
    if (native.kind !== "model") issues.push("Outputs require a native model, never radio settings.");
    const text = nativeQualified ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(original) : "";
    if (nativeQualified && !sameBytes(original, encoder.encode(text)))
        return fail("source", "The exact original UTF-8 bytes cannot be reconstructed.");
    const yaml = nativeQualified
        ? parseDocument(text, {
              schema: "failsafe",
              version: "1.2",
              stringKeys: true,
              keepSourceTokens: true,
              uniqueKeys: false,
          })
        : undefined;
    const root = yaml?.contents;
    const flag = isMap(root) ? root.get("extendedLimits", true) : undefined;
    const extendedLimits = isScalar(flag) && typeof flag.value === "string" ? bit(flag.value) : undefined;
    const scalarSpan = (node: unknown): Span | undefined => {
        if (
            !isScalar(node) ||
            !node.range ||
            typeof node.value !== "string" ||
            node.type === "BLOCK_LITERAL" ||
            node.type === "BLOCK_FOLDED" ||
            /[\r\n]/u.test(text.slice(node.range[0], node.range[1]))
        )
            return undefined;
        return Object.freeze({
            start: node.range[0],
            end: node.range[1],
            token: text.slice(node.range[0], node.range[1]),
        });
    };
    const flagSpan = scalarSpan(flag);
    if (nativeQualified && (extendedLimits === undefined || !flagSpan))
        issues.push("An existing single-line extendedLimits 0/1 scalar is required; no default flag is inserted.");
    const containerMissing = isMap(root) && !root.has("limitData");
    const container = isMap(root) ? root.get("limitData", true) : undefined;
    let structure = nativeQualified && isMap(root) && root.srcToken?.type === "block-map" && root.srcToken.indent === 0;
    let indentation = "  ";
    let finalInsertion: number | undefined;
    const captured = new Map<number, CapturedRow>();
    if (!structure && nativeQualified)
        issues.push("Outputs require an existing zero-indented block-mapping model root.");
    if (containerMissing) {
        if (text.endsWith("\n")) {
            finalInsertion = text.length;
        } else if (isMap(root) && root.srcToken?.type === "block-map") {
            const last = root.items.at(-1)?.key;
            if (isScalar(last) && last.range) {
                const keyStart = text.lastIndexOf("\n", last.range[0] - 1) + 1;
                const firstToken = root.srcToken.items.at(-1)?.start[0]?.offset ?? keyStart;
                const start = text.lastIndexOf("\n", firstToken - 1) + 1;
                // Insert before the retained root fragment; never repair the original EOF.
                if (text[start - 1] === "\n" && text.slice(keyStart, last.range[0]) === "") finalInsertion = start;
            }
        }
    } else {
        if (
            !isMap(container) ||
            !container.items.length ||
            container.srcToken?.type !== "block-map" ||
            !container.range ||
            container.items.length > profile.outputCount
        ) {
            structure = false;
            if (nativeQualified)
                issues.push(
                    "limitData must be absent or a nonempty ascending sparse block mapping of block rows. Empty, null, sequence and flow containers remain read-only.",
                );
        } else {
            indentation = " ".repeat(container.srcToken.indent);
            finalInsertion = container.range[2];
            let previous = -1;
            container.items.forEach((pair, index) => {
                const key = isScalar(pair.key) && typeof pair.key.value === "string" ? pair.key.value : undefined;
                const channel = key !== undefined && /^(0|[1-9]\d*)$/u.test(key) ? Number(key) : undefined;
                const node = pair.value;
                if (
                    channel === undefined ||
                    channel <= previous ||
                    channel >= profile.outputCount ||
                    !isMap(node) ||
                    node.srcToken?.type !== "block-map" ||
                    !isScalar(pair.key) ||
                    !pair.key.range
                ) {
                    structure = false;
                    issues.push("Output keys must be unique canonical slots 0..31 in ascending block-row order.");
                    return;
                }
                previous = channel;
                const keyStart = text.lastIndexOf("\n", pair.key.range[0] - 1) + 1;
                const token = container.srcToken?.type === "block-map" ? container.srcToken.items[index] : undefined;
                let start = token?.start[0]?.offset ?? keyStart;
                start = text.lastIndexOf("\n", start - 1) + 1;
                if (index === 0) {
                    while (start > 0) {
                        const preceding = text.lastIndexOf("\n", start - 2) + 1;
                        const line = text.slice(preceding, start).replace(/\r?\n$/u, "");
                        if (!/^ *$/u.test(line) && !line.startsWith(`${indentation}#`)) break;
                        start = preceding;
                    }
                }
                if (text.slice(keyStart, pair.key.range[0]) !== indentation) {
                    structure = false;
                    issues.push("Output channel indentation must match its captured block mapping.");
                }
                const raw: Partial<Record<Key, string>> = {};
                const spans: Partial<Record<Key, Span>> = {};
                const numeric: Partial<Record<NumericKey, number>> = {};
                for (const field of keys) {
                    const scalar = node.get(field, true);
                    if (isScalar(scalar) && typeof scalar.value === "string") raw[field] = scalar.value;
                    const span = scalarSpan(scalar);
                    if (span) spans[field] = span;
                }
                for (const field of numericKeys) {
                    const value = literal(raw[field]);
                    if (value !== undefined && spans[field]) numeric[field] = value;
                }
                const rowIssues: string[] = [];
                for (const field of keys) {
                    if (raw[field] === undefined || !spans[field])
                        rowIssues.push(`${field}: missing or unsupported existing scalar; no field defaults inserted.`);
                }
                for (const field of numericKeys) {
                    if (extendedLimits === undefined || !inBounds(field, numeric[field], extendedLimits))
                        rowIssues.push(`${field}: unqualified literal/range; GVars remain opaque read-only.`);
                }
                if (bit(raw.revert) === undefined || bit(raw.symetrical) === undefined)
                    rowIssues.push("revert and symetrical require existing native 0/1 scalars.");
                const nameNode = node.get("name", true);
                if (
                    raw.name === undefined ||
                    raw.name.length > 4 ||
                    !/^[ A-Za-z0-9_.,-]*$/u.test(raw.name) ||
                    (isScalar(nameNode) && nameNode.type === "PLAIN" && /^null$/iu.test(raw.name))
                )
                    rowIssues.push("name: non-ASCII, oversized or unsupported names are preserved read-only.");
                if (literal(raw.curve) !== 0)
                    rowIssues.push(
                        "curve: only literal 0 is qualified. Signed nonzero custom slots remain read-only; negative means f(-x), not -f(x), independently of reversal.",
                    );
                const complete =
                    !rowIssues.length && extendedLimits !== undefined
                        ? values(
                              {
                                  ...numeric,
                                  revert: bit(raw.revert),
                                  symetrical: bit(raw.symetrical),
                                  name: raw.name,
                                  curve: 0,
                              },
                              extendedLimits,
                          )
                        : undefined;
                captured.set(
                    channel,
                    Object.freeze({
                        row: Object.freeze({
                            channel,
                            present: true,
                            created: false,
                            editable: Boolean(complete),
                            canMaterialize: false,
                            values: complete,
                            raw: Object.freeze(raw),
                            issues: Object.freeze(rowIssues),
                        }),
                        spans: Object.freeze(spans),
                        numeric: Object.freeze(numeric),
                        start,
                    }),
                );
            });
        }
    }
    const qualified = Boolean(structure && extendedLimits !== undefined && flagSpan);
    const newline = text.match(/\r?\n/u)?.[0] ?? "\n";
    const rows = Object.freeze(
        Array.from({ length: profile.outputCount }, (_, channel): CapturedRow => {
            const existing = captured.get(channel);
            const before = [...captured.entries()].find(([slot]) => slot > channel)?.[1].start;
            const boundary = before ?? finalInsertion;
            const canMaterialize = Boolean(qualified && boundary !== undefined && text[boundary - 1] === "\n");
            if (existing)
                return Object.freeze({
                    ...existing,
                    row: Object.freeze({ ...existing.row, editable: qualified && existing.row.editable }),
                });
            return Object.freeze({
                row: Object.freeze({
                    channel,
                    present: false,
                    created: false,
                    editable: false,
                    canMaterialize,
                    values: undefined,
                    raw: Object.freeze({}),
                    issues: Object.freeze(["Omitted channel: no automatic row/default insertion."]),
                }),
                spans: Object.freeze({}),
                numeric: Object.freeze({}),
                start: undefined,
            });
        }),
    );
    return Object.freeze({
        original,
        text,
        nativeQualified,
        qualified,
        extendedLimits,
        flagSpan,
        rows,
        issues: Object.freeze(issues),
        containerMissing,
        finalInsertion,
        indentation,
        newline,
    });
}
function numericQualified(source: Source, frame: Frame): boolean {
    const extended = frame.extendedLimits;
    return (
        extended !== undefined &&
        source.rows.every((item, channel) => {
            const row = frame.values[channel];
            return (
                (!item.row.present && !row) ||
                numericKeys.every((key) => inBounds(key, row?.[key] ?? item.numeric[key], extended))
            );
        })
    );
}
function view(source: Source, frame: Frame): ModelOutputsView {
    return Object.freeze({
        qualified: source.qualified,
        extendedLimits: frame.extendedLimits,
        canSetExtendedLimits: source.qualified && numericQualified(source, frame),
        curveOptions: Object.freeze([0]),
        issues: source.issues,
        rows: Object.freeze(
            source.rows.map((item, channel) => {
                const current = frame.values[channel];
                return Object.freeze({
                    ...item.row,
                    present: item.row.present || Boolean(current),
                    created: !item.row.present && Boolean(current),
                    editable: source.qualified && Boolean(current),
                    canMaterialize: item.row.canMaterialize && !current,
                    values: current,
                    raw: current
                        ? Object.freeze(
                              Object.fromEntries(
                                  keys.map((key) => [
                                      key,
                                      item.row.values?.[key] === current[key]
                                          ? item.row.raw[key]
                                          : String(current[key]),
                                  ]),
                              ),
                          )
                        : item.row.raw,
                    issues: current ? Object.freeze([]) : item.row.issues,
                });
            }),
        ),
    });
}
function initialFrame(source: Source): Frame {
    return Object.freeze({
        extendedLimits: source.extendedLimits,
        values: Object.freeze(source.rows.map((item) => item.row.values)),
        label: "",
    });
}
export function inspectModelOutputs(bytes: Uint8Array, options: { readonly profileId: string }): ModelOutputsView {
    const input = record(options, ["profileId"], ["profileId"], "Outputs profile options");
    if (!isBytes(bytes) || typeof input.profileId !== "string")
        return fail("type", "Captured bytes and an explicit profile identifier are required.");
    const source = capture(bytes, input.profileId);
    return view(source, initialFrame(source));
}

export function createModelOutputsDraft(bytes: Uint8Array, options: { readonly profileId: string }): ModelOutputsDraft {
    const input = record(options, ["profileId"], ["profileId"], "Outputs profile options");
    if (!isBytes(bytes) || typeof input.profileId !== "string")
        return fail("type", "Captured bytes and an explicit profile identifier are required.");
    const source = capture(bytes, input.profileId);
    if (!source.nativeQualified)
        return fail("source", `An explicitly qualified original Pocket model is required. ${source.issues.join(" ")}`);
    const initial = initialFrame(source);
    let frames: readonly Frame[] = [initial];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;
    let currentBytes = source.original;
    const current = () => frames[cursor]!;
    const requireQualified = () => {
        if (!source.qualified) return fail("context", source.issues.join(" "));
    };
    function prepare(frame: Frame): Uint8Array<ArrayBuffer> {
        requireQualified();
        const extended = flagValue(frame.extendedLimits);
        if (extended !== source.extendedLimits && !numericQualified(source, frame))
            return fail(
                "extended-range",
                "The final extended-limit state must qualify ALL captured numeric values. Supply complete explicit endpoint corrections in the same command; no clamping or GVar/default inference.",
            );
        const patches: (Span & { readonly token: string })[] = [];
        const insertions = new Map<number, string[]>();
        if (extended !== source.extendedLimits) patches.push({ ...source.flagSpan!, token: String(extended) });
        frame.values.forEach((row, channel) => {
            if (!row) return;
            const checked = values(row, extended);
            const origin = source.rows[channel]!;
            if (origin.row.present) {
                if (!origin.row.values) return fail("selection", "Select a complete qualified existing row.", channel);
                for (const key of keys) {
                    if (origin.row.values[key] === checked[key]) continue;
                    const span = origin.spans[key];
                    if (!span)
                        return fail("missing", "Existing missing fields cannot be inserted or repaired.", channel);
                    patches.push({
                        ...span,
                        token: key === "name" ? JSON.stringify(checked[key]) : String(checked[key]),
                    });
                }
            } else {
                if (!origin.row.canMaterialize)
                    return fail("boundary", "Explicit materialization requires a qualified newline boundary.", channel);
                const next = source.rows.find((item) => item.row.channel > channel && item.row.present);
                const at = next?.start ?? source.finalInsertion!;
                const fragment =
                    `${source.indentation}${channel}:${source.newline}` +
                    keys
                        .map(
                            (key) =>
                                `${source.indentation}  ${key}: ${key === "name" ? JSON.stringify(checked[key]) : String(checked[key])}${source.newline}`,
                        )
                        .join("");
                const fragments = insertions.get(at) ?? [];
                fragments.push(fragment);
                insertions.set(at, fragments);
            }
        });
        for (const [at, fragments] of insertions)
            patches.push({
                start: at,
                end: at,
                token: (source.containerMissing ? `limitData:${source.newline}` : "") + fragments.join(""),
            });
        patches.sort((a, b) => b.start - a.start);
        let text = source.text;
        let boundary = text.length;
        for (const patch of patches) {
            if (patch.end > boundary || patch.start < 0 || patch.end < patch.start)
                return fail("boundary", "Captured scalar/insertion ranges overlap or escape the original.");
            text = text.slice(0, patch.start) + patch.token + text.slice(patch.end);
            boundary = patch.start;
        }
        const candidate = encoder.encode(text);
        if (candidate.byteLength > NATIVE_YAML_LIMITS.bytes)
            return fail("limit", "The complete Outputs RAM candidate exceeds 1 MiB.");
        const checked = capture(candidate, profile.id);
        if (
            !checked.qualified ||
            checked.extendedLimits !== extended ||
            checked.rows.some(
                (item, channel) =>
                    item.row.present !== (source.rows[channel]!.row.present || Boolean(frame.values[channel])) ||
                    (frame.values[channel] &&
                        (!item.row.values || !sameValues(item.row.values, frame.values[channel]!))),
            )
        )
            return fail("candidate", "The exact candidate changed its expected Outputs fields or channel boundaries.");
        return candidate;
    }
    function snapshot(): ModelOutputsState {
        return Object.freeze({
            ...view(source, current()),
            revision,
            dirty: !sameBytes(source.original, currentBytes),
            bytes: currentBytes.length,
            undoSteps: cursor,
            redoSteps: frames.length - 1 - cursor,
            discardedUndoSteps,
            operations: Object.freeze(frames.slice(1, cursor + 1).map((frame) => frame.label)),
        });
    }
    let state = snapshot();
    function project(plan: ModelOutputsPlan): Uint8Array<ArrayBuffer> {
        const proposed = record(
            plan,
            ["originalBytes", "profileId", "extendedLimits", "changes"],
            ["originalBytes", "profileId", "changes"],
            "Outputs plan",
        );
        if (
            !isBytes(proposed.originalBytes) ||
            !sameBytes(source.original, proposed.originalBytes) ||
            proposed.profileId !== profile.id
        )
            return fail("stale-plan", "The plan must match the exact original source bytes and qualified profile.");
        const changes = array(proposed.changes, "Outputs plan changes");
        const extended = Object.hasOwn(proposed, "extendedLimits")
            ? flagValue(proposed.extendedLimits)
            : initial.extendedLimits;
        if (Object.hasOwn(proposed, "extendedLimits") && extended === initial.extendedLimits)
            return fail("plan", "Plans contain only final root flag differences from the original.");
        const planned = [...initial.values];
        let previous = -1;
        for (const change of changes) {
            const item = record(change, ["channel", "kind", "values"], ["channel", "kind", "values"], "Output change");
            const channel = channelValue(item.channel);
            if (channel <= previous) return fail("plan-order", "Plan channels must be unique and strictly ascending.");
            previous = channel;
            const origin = source.rows[channel]!;
            if (item.kind !== (origin.row.present ? "existing" : "materialized"))
                return fail(
                    "provenance",
                    "Every change must retain its exact captured/materialized provenance.",
                    channel,
                );
            if (origin.row.present && !origin.row.values)
                return fail("selection", "Read-only captured rows cannot be repaired by a plan.", channel);
            const checked = values(item.values, flagValue(extended));
            if (origin.row.values && sameValues(checked, origin.row.values))
                return fail("plan", "Plans contain only semantically changed existing rows.", channel);
            planned[channel] = checked;
        }
        return prepare(Object.freeze({ extendedLimits: extended, values: Object.freeze(planned), label: "" }));
    }
    function plan(): ModelOutputsPlan {
        const frame = current();
        const result: ModelOutputsPlan = Object.freeze({
            originalBytes: new Uint8Array(source.original),
            profileId: profile.id,
            ...(frame.extendedLimits !== initial.extendedLimits ? { extendedLimits: frame.extendedLimits } : {}),
            changes: Object.freeze(
                frame.values.flatMap((row, channel) => {
                    const before = initial.values[channel];
                    return row && (!before || !sameValues(row, before))
                        ? [
                              Object.freeze({
                                  channel,
                                  kind: before ? ("existing" as const) : ("materialized" as const),
                                  values: Object.freeze({ ...row }),
                              }),
                          ]
                        : [];
                }),
            ),
        });
        if (!sameBytes(currentBytes, project(result)))
            return fail("plan-boundary", "The complete source-bound plan must reproduce every current RAM byte.");
        return result;
    }
    function commit(frame: Frame): boolean {
        const candidate = prepare(frame);
        if (sameBytes(currentBytes, candidate)) return false;
        const next = [...frames.slice(0, cursor + 1), frame];
        if (next.length > MODEL_OUTPUTS_HISTORY_LIMIT + 1) {
            next.shift();
            discardedUndoSteps++;
        }
        frames = next;
        cursor = frames.length - 1;
        currentBytes = candidate;
        revision++;
        state = snapshot();
        return true;
    }
    function apply(command: ModelOutputsCommand): boolean {
        requireQualified();
        const input = record(command, ["extendedLimits", "rows"], ["rows"], "Outputs command");
        const commands = array(input.rows, "Output row commands");
        const extended = Object.hasOwn(input, "extendedLimits")
            ? flagValue(input.extendedLimits)
            : flagValue(current().extendedLimits);
        const next = [...current().values];
        const seen = new Set<number>();
        const labels: string[] = [];
        if (Object.hasOwn(input, "extendedLimits")) labels.push(`Extended limits ${extended}; no automatic clamping`);
        for (const command of commands) {
            const item = record(command, ["kind", "channel", "values"], ["kind", "channel"], "Output row command");
            const channel = channelValue(item.channel);
            if (seen.has(channel)) return fail("duplicate", "Each channel may appear only once per command.", channel);
            seen.add(channel);
            const before = next[channel];
            if (item.kind === "materialize") {
                if (Object.hasOwn(item, "values"))
                    return fail("unowned", "Default materialization accepts only kind and channel.", channel);
                if (source.rows[channel]!.row.present || before)
                    return fail("selection", "Materialize only an explicitly selected omitted channel.", channel);
                if (!source.rows[channel]!.row.canMaterialize)
                    return fail("boundary", "Materialization requires a qualified newline boundary.", channel);
                next[channel] = values(MODEL_OUTPUT_DEFAULTS, extended);
                labels.push(`CH${channel + 1}: explicitly materialize all eight Companion-default fields`);
            } else if (item.kind === "set" || item.kind === "update") {
                if (!before) return fail("selection", "Select a complete editable current RAM row.", channel);
                if (!Object.hasOwn(item, "values")) return fail("missing", "A row command requires values.", channel);
                const supplied = valueRecord(item.values, item.kind === "set");
                next[channel] = values(item.kind === "set" ? supplied : { ...before, ...supplied }, extended);
                labels.push(`CH${channel + 1}: ${item.kind} reviewed native values`);
            } else {
                return fail("command", "Choose explicit set, update or materialize.", channel);
            }
        }
        return commit(
            Object.freeze({ extendedLimits: extended, values: Object.freeze(next), label: labels.join("; ") }),
        );
    }
    function history(next: number): boolean {
        if (next < 0 || next >= frames.length) return false;
        const candidate = prepare(frames[next]!);
        cursor = next;
        currentBytes = candidate;
        revision++;
        state = snapshot();
        return true;
    }
    return Object.freeze<ModelOutputsDraft>({
        state: () => state,
        originalBytes: () => new Uint8Array(source.original),
        draftBytes: () => new Uint8Array(currentBytes),
        plan,
        project,
        review() {
            const proposed = plan();
            const lines: string[] = [];
            if (proposed.extendedLimits !== undefined)
                lines.push(
                    `Extended limits: ${initial.extendedLimits} → ${proposed.extendedLimits}; all captured numeric values validated, no implicit clamping (stricter than native flag-only toggling and Companion clamping).`,
                );
            for (const change of proposed.changes) {
                const before = initial.values[change.channel];
                const fields = keys
                    .filter((key) => !before || before[key] !== change.values[key])
                    .map((key) => {
                        const value = change.values[key];
                        const display =
                            key === "min" || key === "max" || key === "offset"
                                ? `${outputPercentText(key, change.values[key])}% (native ${value})`
                                : key === "ppmCenter"
                                  ? `${outputCenterMicroseconds(change.values.ppmCenter)} µs (native ${value})`
                                  : key === "name"
                                    ? JSON.stringify(value)
                                    : String(value);
                        return `${key}: ${before ? `${JSON.stringify(before[key])} → ` : ""}${display}`;
                    });
                lines.push(
                    `CH${change.channel + 1}${change.kind === "materialized" ? " explicitly materialized complete eight-field row" : ""}: ${fields.join(", ")}`,
                );
            }
            return Object.freeze(lines);
        },
        apply,
        set: (channel, values) => apply({ rows: [{ kind: "set", channel, values }] }),
        update: (channel, values) => apply({ rows: [{ kind: "update", channel, values }] }),
        materialize: (channel) => apply({ rows: [{ kind: "materialize", channel }] }),
        setExtendedLimits: (extendedLimits) => apply({ extendedLimits, rows: [] }),
        undo: () => history(cursor - 1),
        redo: () => history(cursor + 1),
        reset() {
            if (frames.length === 1 && !state.dirty && !discardedUndoSteps) return false;
            frames = [initial];
            cursor = 0;
            discardedUndoSteps = 0;
            currentBytes = source.original;
            revision++;
            state = snapshot();
            return true;
        },
    });
}
