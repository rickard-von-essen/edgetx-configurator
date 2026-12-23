import { describe, expect, it } from "vitest";
import {
    createModelOutputsDraft,
    inspectModelOutputs,
    MODEL_OUTPUT_DEFAULTS,
    MODEL_OUTPUTS_GATE,
    outputCenterMicroseconds,
    outputCenterNative,
    outputPercentNative,
    outputPercentText,
} from "../../src/features/models/modelOutputs";
import type { ModelOutputsCommand, ModelOutputsPlan, ModelOutputValues } from "../../src/features/models/modelOutputs";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../src/domain/edgetx/profile";

const target = { profileId: profile.id };
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const row = (channel: number, patch: Partial<ModelOutputValues> = {}) => {
    const values = { ...MODEL_OUTPUT_DEFAULTS, name: `C${channel}`, ...patch };
    return (
        `  ${channel}:\n` +
        Object.entries(values)
            .map(([key, value]) => `    ${key}: ${typeof value === "string" ? JSON.stringify(value) : value}\n`)
            .join("")
    );
};
const head = "semver: 2.12.4\nheader: {name: Trainer}\nextendedLimits: 0 # preserve flag\n";
const model = (rows = row(2) + row(5), extended = 0) =>
    head.replace("extendedLimits: 0", `extendedLimits: ${extended}`) +
    `opaque: {text: "café λ", bits: 00100}\nlimitData: # preserve container\n${rows}tail: keep\n`;
const draft = (text = model()) => createModelOutputsDraft(encode(text), target);
const bytesEqual = (a: Uint8Array, b: Uint8Array) => expect([...a]).toEqual([...b]);
const command = (value: unknown) => value as ModelOutputsCommand;
const plan = (value: unknown) => value as ModelOutputsPlan;

describe("qualified Outputs and exact native units", () => {
    it("reads 32 sparse slots without inferring rows, fields or curve objects", () => {
        const view = inspectModelOutputs(encode(model()), target);
        expect(view).toMatchObject({ qualified: true, extendedLimits: 0, canSetExtendedLimits: true });
        expect(view.rows).toHaveLength(32);
        expect(view.rows.filter((row) => row.present).map((row) => row.channel)).toEqual([2, 5]);
        expect(view.rows[2]).toMatchObject({
            present: true,
            editable: true,
            created: false,
            values: { ...MODEL_OUTPUT_DEFAULTS, name: "C2" },
        });
        expect(view.rows[0]).toMatchObject({
            present: false,
            editable: false,
            canMaterialize: true,
            values: undefined,
        });
        expect(view.curveOptions).toEqual([0]);
        expect(inspectNativeYaml(encode(model()), target).field.bind(null, ["limitData", 2, "min"])).toThrow("opaque");
        expect(MODEL_OUTPUTS_GATE).toContain("stricter");
    });

    it("converts endpoint biases, independent subtrim and integer center without floating rounding", () => {
        expect(outputPercentText("min", 0)).toBe("-100.0");
        expect(outputPercentText("max", 0)).toBe("100.0");
        expect(outputPercentText("min", -500)).toBe("-150.0");
        expect(outputPercentText("max", 500)).toBe("150.0");
        expect(outputPercentText("offset", -1)).toBe("-0.1");
        expect(outputPercentNative("min", "-99.9")).toBe(1);
        expect(outputPercentNative("max", "99.9")).toBe(-1);
        expect(outputPercentNative("offset", "-0.1")).toBe(-1);
        expect(outputPercentNative("offset", "-0.0")).toBe(0);
        for (const field of ["min", "max", "offset"] as const) {
            const samples =
                field === "min" ? [-500, 0, 1, 1000] : field === "max" ? [-1000, -1, 0, 500] : [-1000, -1, 0, 1000];
            for (const value of samples)
                expect(outputPercentNative(field, outputPercentText(field, value))).toBe(value);
        }
        for (const text of [
            "1.01",
            "1e2",
            " 1",
            "1 ",
            "0x10",
            "+1",
            "NaN",
            "Infinity",
            "001",
            "",
            "9999999999999999999",
        ])
            expect(() => outputPercentNative("offset", text)).toThrow();
        for (const value of [-501, 501, 0.1, NaN, Infinity]) expect(() => outputCenterMicroseconds(value)).toThrow();
        expect(outputCenterMicroseconds(-500)).toBe(1000);
        expect(outputCenterMicroseconds(500)).toBe(2000);
        expect(outputCenterNative(1501)).toBe(1);
        for (const value of [999, 2001, 1500.5, NaN]) expect(() => outputCenterNative(value)).toThrow();
        const current = draft(model(row(2, { min: 900, max: -900, offset: 200, ppmCenter: 500 })));
        expect(current.update(2, { offset: 1000 })).toBe(true);
        expect(current.set(2, { ...MODEL_OUTPUT_DEFAULTS, min: 1000, max: -1000, offset: -1000 })).toBe(true);
    });

    it("retains incomplete/GVar/non-ASCII/nonzero curve rows read-only while editing qualified neighbors", () => {
        const rows =
            row(0) +
            row(1).replace("    max: 0\n", "") +
            row(2).replace("min: 0", "min: GV1") +
            row(3).replace("max: 0", "max: -GV9") +
            row(4).replace("offset: 0", "offset: GV2") +
            row(5, { name: "café" }) +
            row(6, { curve: -32 }) +
            row(7).replace('name: "C7"', "name: |-\n      C7") +
            row(8).replace("min: 0", "min: 0.1") +
            row(9).replace("min: 0", "min: 0x10") +
            row(10).replace("offset: 0", "offset: 999999999999999999999");
        const text = model(rows);
        const current = draft(text);
        expect(
            current
                .state()
                .rows.filter((row) => row.editable)
                .map((row) => row.channel),
        ).toEqual([0]);
        for (let channel = 1; channel <= 10; channel++) {
            expect(current.state().rows[channel]?.issues.length).toBeGreaterThan(0);
            expect(() => current.set(channel, MODEL_OUTPUT_DEFAULTS)).toThrow("editable");
        }
        expect(current.state().rows[2]?.raw.min).toBe("GV1");
        expect(current.state().rows[6]?.raw.curve).toBe("-32");
        expect(current.state().rows[1]?.values).toBeUndefined();
        current.update(0, { offset: 17 });
        expect(decode(current.draftBytes())).toBe(text.replace("    offset: 0\n", "    offset: 17\n"));
        expect(current.state().canSetExtendedLimits).toBe(false);
        expect(() => current.setExtendedLimits(1)).toThrow("ALL");
        expect(inspectNativeYaml(current.draftBytes(), target).mode).toBe("verification-only");
    });

    it("rejects foreign sources and closes mutation for unsupported flags/containers without normalization", () => {
        const malformed = [
            model()
                .split("\n")
                .map((line) => (line ? `  ${line}` : line))
                .join("\n"),
            model().replace("extendedLimits: 0", "extendedLimits: GV1"),
            model().replace("extendedLimits: 0 # preserve flag\n", ""),
            model().replace("extendedLimits: 0", "extendedLimits: 2"),
            model().replace("limitData: # preserve container\n" + row(2) + row(5), "limitData: {}\n"),
            model().replace("limitData: # preserve container\n" + row(2) + row(5), "limitData:\n"),
            model().replace("limitData: # preserve container\n" + row(2) + row(5), "limitData: [{min: 0}]\n"),
            model(row(5) + row(2)),
            model(row(32)),
            model().replace("  2:\n", "  02:\n"),
            model().replace("  2:\n" + row(2).split("\n").slice(1).join("\n"), "  2: {min: 0}\n"),
            model().replace("limitData: # preserve container\n" + row(2) + row(5), "limitData: {2: {min: 0}}\n"),
        ];
        for (const text of malformed) {
            const current = draft(text);
            expect(current.state().qualified).toBe(false);
            expect(current.state().issues.length).toBeGreaterThan(0);
            const before = current.state();
            expect(() => current.materialize(0)).toThrow();
            expect(() => current.setExtendedLimits(1)).toThrow();
            expect(current.state()).toBe(before);
            expect(decode(current.originalBytes())).toBe(text);
        }
        for (const text of [
            model(row(2) + row(2)),
            model().replace("    min: 0\n", "    min: 0\n    min: 1\n"),
            model() + "future: &x value\nother: *x\n",
            model().replace("semver: 2.12.4", "semver: 2.13.0"),
            "invalid: [\n",
        ]) {
            expect(inspectModelOutputs(encode(text), target).qualified).toBe(false);
            expect(() => draft(text)).toThrow("original Pocket");
        }
        expect(inspectModelOutputs(encode(model()), { profileId: "foreign" }).qualified).toBe(false);
        expect(() => createModelOutputsDraft(encode(model()), { profileId: "foreign" })).toThrow();
        expect(() => createModelOutputsDraft(new Uint8Array([255, 0, 128]), target)).toThrow();
        expect(() => createModelOutputsDraft(new Uint8Array(NATIVE_YAML_LIMITS.bytes + 1), target)).toThrow();
    });
});

describe("source-bound Outputs patches, materialization and atomic final limits", () => {
    it("patches only owned scalar tokens, restoring quoted spellings and preserving CRLF/comments/unknown fragments", () => {
        const text = model(
            row(2)
                .replace("min: 0", "min: '000'")
                .replace("max: 0", 'max: "0" # max note')
                .replace("offset: 0", "offset: -0 # offset note")
                .replace("    curve: 0\n", '    curve: 0\n    future: {text: "🚀", bits: 00100}\n') + row(5),
        ).replaceAll("\n", "\r\n");
        const original = encode(text);
        const current = createModelOutputsDraft(original, target);
        original.fill(0);
        expect(current.update(2, { min: 900, max: -900, offset: 200, name: "A_,." })).toBe(true);
        expect(decode(current.draftBytes())).toBe(
            text
                .replace("min: '000'", "min: 900")
                .replace('max: "0"', "max: -900")
                .replace("offset: -0", "offset: 200")
                .replace('name: "C2"', 'name: "A_,."'),
        );
        current.update(2, { min: 0, max: 0, offset: 0, name: "C2" });
        expect(decode(current.draftBytes())).toBe(text);
        expect(current.state().dirty).toBe(false);
        expect(current.plan().changes).toEqual([]);
        current.undo();
        current.originalBytes().fill(0);
        current.draftBytes().fill(0);
        const leaked = current.plan();
        leaked.originalBytes.fill(0);
        expect(decode(current.originalBytes())).toBe(text);
        expect(Object.isFrozen(current.state().rows[2]?.values)).toBe(true);
        expect(Object.isFrozen(current.state().rows[2]?.raw)).toBe(true);
        expect(Object.isFrozen(current.plan().changes[0]?.values)).toBe(true);
        const supplied = { offset: 3 };
        current.update(5, supplied);
        supplied.offset = 7;
        expect(current.state().rows[5]?.values?.offset).toBe(3);
        expect(current).not.toHaveProperty("export");
        expect(current).not.toHaveProperty("commit");
        expect(current).not.toHaveProperty("collection");
        current.reset();
        expect(decode(current.draftBytes())).toBe(text);
    });

    it("explicitly inserts first/middle/last sparse default rows without disturbing retained row comments", () => {
        const rows = "  # first row\n" + row(2) + "  # second row\n" + row(5);
        const text = model(rows).replaceAll("\n", "\r\n");
        const current = draft(text);
        current.apply({
            rows: [
                { kind: "materialize", channel: 31 },
                { kind: "materialize", channel: 0 },
                { kind: "materialize", channel: 4 },
            ],
        });
        expect(current.state().undoSteps).toBe(1);
        expect(
            current
                .state()
                .rows.filter((row) => row.present)
                .map((row) => row.channel),
        ).toEqual([0, 2, 4, 5, 31]);
        expect(current.state().rows[0]).toMatchObject({
            created: true,
            editable: true,
            values: MODEL_OUTPUT_DEFAULTS,
        });
        const inserted = (channel: number) => row(channel, { name: "" }).replaceAll("\n", "\r\n");
        let projected = decode(current.draftBytes());
        expect(projected).toContain(inserted(0) + "  # first row\r\n" + row(2).replaceAll("\n", "\r\n"));
        expect(projected).toContain(inserted(4) + "  # second row\r\n" + row(5).replaceAll("\n", "\r\n"));
        expect(projected).toContain(inserted(31) + "tail: keep\r\n");
        for (const channel of [0, 4, 31]) projected = projected.replace(inserted(channel), "");
        expect(projected).toBe(text);
        current.apply({ rows: [{ kind: "update", channel: 0, values: { name: "New", offset: 1 } }] });
        expect(current.plan().changes.map((change) => [change.channel, change.kind])).toEqual([
            [0, "materialized"],
            [4, "materialized"],
            [31, "materialized"],
        ]);
        const fresh = draft(text);
        bytesEqual(fresh.project(current.plan()), current.draftBytes());
        expect(fresh.state().dirty).toBe(false);
        expect(current.review().join("\n")).toContain("materialized complete eight-field");
        current.undo();
        current.undo();
        expect(decode(current.draftBytes())).toBe(text);
        current.redo();
        expect(current.state().rows[31]?.created).toBe(true);
    });

    it("appends a missing container only on an explicit newline-qualified command and respects UTF-8 byte bounds", () => {
        const text = head + '# unowned ending 🚀\nfuture: {text: "café λ"}\n';
        const current = draft(text);
        expect(current.state().rows.every((row) => !row.present && row.canMaterialize)).toBe(true);
        expect(current.update.bind(null, 0, { name: "New" })).toThrow("editable");
        current.apply({
            rows: [
                { kind: "materialize", channel: 31 },
                { kind: "materialize", channel: 0 },
            ],
        });
        expect(decode(current.draftBytes())).toBe(text + "limitData:\n" + row(0, { name: "" }) + row(31, { name: "" }));
        current.update(31, { name: "Last", offset: -1 });
        bytesEqual(draft(text).project(current.plan()), current.draftBytes());
        expect(current.plan().changes[1]?.values).toMatchObject({ name: "Last", offset: -1 });
        const noFinalNewline = text.slice(0, -1);
        const atRootBoundary = draft(noFinalNewline);
        atRootBoundary.materialize(0);
        expect(decode(atRootBoundary.draftBytes())).toBe(
            head + "limitData:\n" + row(0, { name: "" }) + '# unowned ending 🚀\nfuture: {text: "café λ"}',
        );
        expect(decode(atRootBoundary.draftBytes()).endsWith("\n")).toBe(false);
        const explicitFinalKey = draft(head + "? future\n: retained");
        expect(explicitFinalKey.state().rows[0]?.canMaterialize).toBe(false);
        expect(() => explicitFinalKey.materialize(0)).toThrow("boundary");
        const padded = text + "# " + "x".repeat(NATIVE_YAML_LIMITS.bytes - encode(text).length - 3) + "\n";
        const full = draft(padded);
        const before = full.state();
        expect(() => full.materialize(0)).toThrow("1 MiB");
        expect(full.state()).toBe(before);
        expect(decode(full.originalBytes())).toBe(padded);
    });

    it("qualifies the captured native fixture and retains every source byte outside explicit CH1/CH32 materialization", () => {
        const original = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/native/MODELS/model07.yml"),
        );
        const current = createModelOutputsDraft(original, target);
        expect(current.state()).toMatchObject({ qualified: true, extendedLimits: 0 });
        expect(current.state().rows[0]?.canMaterialize).toBe(true);
        expect(current.state().rows[31]?.canMaterialize).toBe(true);
        current.apply({
            rows: [
                { kind: "materialize", channel: 0 },
                { kind: "materialize", channel: 31 },
            ],
        });
        current.apply({
            rows: [
                { kind: "update", channel: 0, values: { name: "Ail", offset: 1 } },
                { kind: "update", channel: 31, values: { name: "Last", offset: -1 } },
            ],
        });
        expect(decode(current.draftBytes()).startsWith(decode(original))).toBe(true);
        bytesEqual(createModelOutputsDraft(original, target).project(current.plan()), current.draftBytes());
        bytesEqual(current.originalBytes(), original);
    });

    it("materializes genuine Companion ETX channels at a root boundary without changing its missing EOF newline", () => {
        const archive = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/companion/pocket.etx"),
        );
        const original = unzipSync(archive)["MODELS/model07.yml"]!;
        expect(original).toBeDefined();
        expect(decode(original).endsWith("\n")).toBe(false);
        const current = createModelOutputsDraft(original, target);
        expect(current.state().qualified).toBe(true);
        expect(current.state().rows[0]?.canMaterialize).toBe(true);
        expect(current.state().rows[31]?.canMaterialize).toBe(true);
        current.apply({
            extendedLimits: 1,
            rows: [
                { kind: "materialize", channel: 0 },
                { kind: "materialize", channel: 31 },
            ],
        });
        current.apply({
            rows: [
                { kind: "update", channel: 0, values: { name: "Ail", min: -1, offset: 1 } },
                { kind: "update", channel: 31, values: { name: "Last", max: 1, offset: -1 } },
            ],
        });
        const projected = decode(current.draftBytes());
        const originalText = decode(original);
        const originalLastLine = originalText.slice(originalText.lastIndexOf("\n") + 1);
        expect(projected.endsWith(originalLastLine)).toBe(true);
        const start = projected.indexOf("limitData:");
        const end = projected.lastIndexOf(originalLastLine);
        expect(start).toBeGreaterThan(0);
        expect(end).toBeGreaterThan(start);
        const withoutRows = projected.slice(0, start) + projected.slice(end);
        expect(withoutRows.replace("extendedLimits: 1", "extendedLimits: 0")).toBe(originalText);
        bytesEqual(createModelOutputsDraft(original, target).project(current.plan()), current.draftBytes());
        bytesEqual(current.originalBytes(), original);
        current.reset();
        bytesEqual(current.draftBytes(), original);
    });

    it("sets extended limits and complete corrections atomically with no offset/endpoint or center coupling", () => {
        const text = model(row(2, { min: -500, max: 500, offset: 1000, ppmCenter: -500 }) + row(5, { min: -1 }), 1);
        const current = draft(text);
        const before = current.state();
        expect(() => current.setExtendedLimits(0)).toThrow("ALL");
        expect(() =>
            current.apply({ extendedLimits: 0, rows: [{ kind: "update", channel: 2, values: { min: 0, max: 0 } }] }),
        ).toThrow("ALL");
        expect(current.state()).toBe(before);
        current.apply({
            extendedLimits: 0,
            rows: [
                {
                    kind: "set",
                    channel: 2,
                    values: { ...MODEL_OUTPUT_DEFAULTS, min: 900, max: -900, offset: 200, ppmCenter: -500 },
                },
                { kind: "update", channel: 5, values: { min: 0 } },
            ],
        });
        expect(current.state().undoSteps).toBe(1);
        expect(current.state().extendedLimits).toBe(0);
        expect(current.state().rows[2]?.values).toMatchObject({ min: 900, max: -900, offset: 200, ppmCenter: -500 });
        expect(current.plan()).toMatchObject({ extendedLimits: 0, changes: [{ channel: 2 }, { channel: 5 }] });
        bytesEqual(draft(text).project(current.plan()), current.draftBytes());
        expect(current.review().join("\n")).toContain("no implicit clamping");
        current.undo();
        expect(decode(current.draftBytes())).toBe(text);
        current.redo();
        current.setExtendedLimits(1);
        current.update(2, { min: -500, max: 500 });
        expect(current.state().rows[2]?.values).toMatchObject({ min: -500, max: 500 });
        const opaque = draft(model(row(2, { min: -1, curve: -1 }) + row(5), 1));
        expect(() => opaque.setExtendedLimits(0)).toThrow("ALL");
        const safeOpaque = draft(model(row(2, { curve: -1, name: "café" }) + row(5), 1));
        safeOpaque.setExtendedLimits(0);
        expect(safeOpaque.state().rows[2]?.raw.curve).toBe("-1");
        expect(decode(safeOpaque.draftBytes())).toBe(
            decode(safeOpaque.originalBytes()).replace("extendedLimits: 1", "extendedLimits: 0"),
        );
    });
});

describe("strict commands, immutable bounded history and complete pure plans", () => {
    it("rejects malformed/types/ranges/duplicates without changing RAM, redo or revisions", () => {
        const current = draft();
        current.update(2, { offset: 1 });
        current.update(2, { offset: 2 });
        current.undo();
        const before = current.state();
        const badCommands: unknown[] = [
            { rows: [{ kind: "update", channel: 2, values: { offset: "1" } }] },
            { rows: [{ kind: "update", channel: 2, values: { offset: undefined } }] },
            { rows: [{ kind: "update", channel: 2, values: { min: -1 } }] },
            { rows: [{ kind: "update", channel: 2, values: { max: 1 } }] },
            { rows: [{ kind: "update", channel: 2, values: { offset: 1001 } }] },
            { rows: [{ kind: "update", channel: 2, values: { ppmCenter: -501 } }] },
            { rows: [{ kind: "update", channel: 2, values: { curve: -1 } }] },
            { rows: [{ kind: "update", channel: 2, values: { revert: true } }] },
            { rows: [{ kind: "update", channel: 2, values: { symetrical: 2 } }] },
            { rows: [{ kind: "update", channel: 2, values: { offset: NaN } }] },
            { rows: [{ kind: "update", channel: 2, values: { offset: 0.1 } }] },
            { rows: [{ kind: "update", channel: 2, values: { name: "ABCDE" } }] },
            { rows: [{ kind: "update", channel: 2, values: { name: "café" } }] },
            { rows: [{ kind: "update", channel: 2, values: { future: 1 } }] },
            { rows: [{ kind: "set", channel: 2, values: { offset: 1 } }] },
            { rows: [{ kind: "materialize", channel: 2 }] },
            { rows: [{ kind: "materialize", channel: 0, values: MODEL_OUTPUT_DEFAULTS }] },
            { rows: [{ kind: "unknown", channel: 2 }] },
            { rows: [{ kind: "update", channel: "2", values: {} }] },
            { rows: [{ kind: "update", channel: -1, values: {} }] },
            { rows: [{ kind: "update", channel: 32, values: {} }] },
            { rows: [{ kind: "update", channel: 2.5, values: {} }] },
            {
                rows: [
                    { kind: "update", channel: 2, values: {} },
                    { kind: "update", channel: 2, values: {} },
                ],
            },
            {
                rows: [
                    { kind: "update", channel: 2, values: {} },
                    { kind: "update", channel: 5, values: { offset: 1001 } },
                ],
            },
            { rows: [], extendedLimits: "1" },
            { rows: [], extendedLimits: undefined },
            { rows: [], future: 1 },
            { rows: new Array<unknown>(1) },
            { rows: null },
        ];
        const accessor = Object.defineProperty({}, "offset", { enumerable: true, get: () => 1 });
        badCommands.push({ rows: [{ kind: "update", channel: 2, values: accessor }] });
        for (const bad of badCommands) {
            expect(() => current.apply(command(bad))).toThrow();
            expect(current.state()).toBe(before);
        }
        expect(current.update(2, { offset: 1 })).toBe(false);
        expect(current.apply({ rows: [] })).toBe(false);
        expect(current.state()).toBe(before);
        expect(current.redo()).toBe(true);
        expect(current.state().rows[2]?.values?.offset).toBe(2);
    });

    it("projects complete final root/materialized/early-row changes on fresh drafts after history eviction", () => {
        const text = model();
        const current = draft(text);
        current.setExtendedLimits(1);
        current.update(2, { min: -250, max: 250, name: "Earl" });
        current.materialize(0);
        current.update(0, { name: "New", offset: 17 });
        for (let index = 0; index < 120; index++) current.update(5, { offset: index % 2 ? 2 : 1 });
        expect(current.state()).toMatchObject({ undoSteps: 100, discardedUndoSteps: 24 });
        const proposed = current.plan();
        expect(proposed).toMatchObject({
            profileId: profile.id,
            extendedLimits: 1,
            changes: [
                { channel: 0, kind: "materialized", values: { offset: 17, name: "New" } },
                { channel: 2, kind: "existing", values: { min: -250, max: 250, name: "Earl" } },
                { channel: 5, kind: "existing", values: { offset: 2 } },
            ],
        });
        const fresh = draft(text);
        bytesEqual(fresh.project(proposed), current.draftBytes());
        expect(fresh.state()).toMatchObject({ dirty: false, revision: 0, undoSteps: 0 });
        expect(fresh.plan().changes).toEqual([]);
        expect(current.review()).toHaveLength(4);
        for (let index = 0; index < 100; index++) expect(current.undo()).toBe(true);
        expect(current.undo()).toBe(false);
        expect(current.state().dirty).toBe(true);
        bytesEqual(draft(text).project(current.plan()), current.draftBytes());
        current.redo();
        const retained = current.state();
        expect(current.update(5, { offset: current.state().rows[5]!.values!.offset })).toBe(false);
        expect(current.state()).toBe(retained);
        current.reset();
        expect(current.state()).toMatchObject({ dirty: false, undoSteps: 0, redoSteps: 0, discardedUndoSteps: 0 });
        expect(current.review()).toEqual([]);
        expect(decode(current.draftBytes())).toBe(text);
        expect(current.reset()).toBe(false);
    });

    it("rejects stale/foreign/unowned/partial/provenance/order plans but never requires current RAM equality", () => {
        const current = draft();
        current.apply({ extendedLimits: 1, rows: [{ kind: "update", channel: 2, values: { min: -1 } }] });
        current.materialize(0);
        current.update(0, { offset: 1 });
        const proposed = current.plan();
        const fresh = draft();
        fresh.update(5, { offset: 9 });
        const before = fresh.state();
        bytesEqual(fresh.project(proposed), current.draftBytes());
        expect(fresh.state()).toBe(before);
        const partial = { ...proposed.changes[0], values: { offset: 1 } };
        const badPlans: unknown[] = [
            { ...proposed, originalBytes: encode(model() + "# changed source\n") },
            { ...proposed, profileId: "foreign" },
            { ...proposed, extendedLimits: "1" },
            { ...proposed, extendedLimits: 0 },
            { ...proposed, future: true },
            { ...proposed, replacementBytes: current.draftBytes() },
            { ...proposed, changes: [partial] },
            { ...proposed, changes: [{ ...proposed.changes[0], kind: "existing" }] },
            { ...proposed, changes: [{ ...proposed.changes[1], kind: "materialized" }] },
            { ...proposed, changes: [...proposed.changes].reverse() },
            { ...proposed, changes: [proposed.changes[0], proposed.changes[0]] },
            { ...proposed, changes: [{ ...proposed.changes[0], channel: -1 }] },
            { ...proposed, changes: [{ ...proposed.changes[0], channel: 32 }] },
            { ...proposed, changes: [{ ...proposed.changes[0], future: 1 }] },
            { ...proposed, changes: [{ ...proposed.changes[0], values: { ...MODEL_OUTPUT_DEFAULTS, curve: 1 } }] },
            { ...proposed, changes: new Array<unknown>(1) },
            { ...proposed, changes: undefined },
        ];
        for (const bad of badPlans) {
            expect(() => fresh.project(plan(bad))).toThrow();
            expect(fresh.state()).toBe(before);
        }
        expect(() =>
            draft(model(row(2).replace("max: 0", "max: GV1"))).project(
                plan({
                    originalBytes: encode(model(row(2).replace("max: 0", "max: GV1"))),
                    profileId: profile.id,
                    changes: [{ channel: 2, kind: "existing", values: MODEL_OUTPUT_DEFAULTS }],
                }),
            ),
        ).toThrow("Read-only");
        const reverted = draft();
        reverted.update(2, { offset: 1 });
        reverted.update(2, { offset: 0 });
        expect(reverted.plan().changes).toEqual([]);
        reverted.undo();
        bytesEqual(draft().project(reverted.plan()), reverted.draftBytes());
        reverted.redo();
        expect(reverted.plan().changes).toEqual([]);
    });
});
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
