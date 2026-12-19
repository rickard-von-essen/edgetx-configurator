import { describe, expect, it } from "vitest";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";

const profileId = POCKET_2_12_4.id;
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
const line = (source: string, channel: number) =>
    `  - mode: 3\n    chn: ${channel}\n    srcRaw: ${source}\n    weight: 75\n    curve: {type: 3, value: 1}\n    future: {text: "café λ"}\n`;
const original =
    "semver: 2.12.4\nheader: {name: Trainer}\nexpoData:\n" +
    line("Ail", 0) +
    line("Ele", 0) +
    line("Thr", 1) +
    "inputNames: {0: {val: Ail}, 1: {val: Thr}}\nunknown: {retained: 00100}\n";
const draft = (text = original) => createInputInsertionDraft(encode(text), { profileId });

describe("bounded source-backed Companion default insertion in RAM", () => {
    it("inserts only a new explicit-source default fragment while preserving every original CRLF/UTF-8 byte", () => {
        const text = original.replaceAll("\n", "\r\n");
        const current = draft(text);
        current.append(0, "Thr");
        const result = decode(current.draftBytes());
        const start = result.indexOf("  -\r\n");
        const end = result.indexOf("  - mode: 3\r\n    chn: 1", start);
        expect(start).toBeGreaterThan(0);
        expect(end).toBeGreaterThan(start);
        expect(result.slice(0, start) + result.slice(end)).toBe(text);
        expect(current.state().rows.map((row) => row.channel)).toEqual(["0", "0", "0", "1"]);
        expect(current.state().rows.map((row) => row.originIndex)).toEqual([0, 1, undefined, 2]);
        const inserted = current.state().rows[2]!;
        expect(inserted.created).toBe(true);
        expect(inserted.fields.map((field) => [field.key, field.raw])).toEqual([
            ["srcRaw", "Thr"],
            ["weight", "100"],
            ["offset", "0"],
            ["swtch", "NONE"],
            ["flightModes", "000000000"],
        ]);
        expect(inserted.preserved.map((field) => [field.name, field.raw])).toEqual([
            ["mode", "3"],
            ["scale", "0"],
            ["trimSource", "0"],
            ["curve.type", "0"],
            ["curve.value", "0"],
            ["name", ""],
        ]);
        const native = inspectNativeYaml(current.draftBytes(), { profileId });
        expect(native.childKeys(["expoData", 2])).not.toContain("future");
        current.undo();
        expect(Array.from(current.draftBytes())).toEqual(Array.from(encode(text)));
        current.redo();
        expect(decode(current.draftBytes())).toBe(result);
        current.reset();
        expect(decode(current.draftBytes())).toBe(text);
    });
    it("appends to captured group ends, preserves rejected redo and never exposes partial output/collection plans", () => {
        const current = draft();
        current.append(1, "Ail");
        current.append(0, "Ele");
        expect(current.state().rows.map((row) => row.channel)).toEqual(["0", "0", "0", "1", "1"]);
        current.undo();
        const state = current.state();
        for (const channel of [-1, 2, 32, 0.5, NaN]) expect(() => current.append(channel, "Ail")).toThrow("captured");
        for (const source of ["", "NONE", "I0", "future(001)", "Ail\nweight: 1"])
            expect(() => current.append(0, source)).toThrow("qualified Inputs source");
        expect(current.state()).toBe(state);
        expect(current.state().redoSteps).toBe(1);
        current.append(1, "Thr");
        expect(current.redo()).toBe(false);
        current.originalBytes().fill(0);
        current.draftBytes().fill(0);
        expect(decode(current.originalBytes())).toBe(original);
        expect(current).not.toHaveProperty("plan");
        expect(current).not.toHaveProperty("project");
        expect(current).not.toHaveProperty("commit");
        current.reset();
        expect(current.state()).toMatchObject({ dirty: false, undoSteps: 0, redoSteps: 0 });
    });
    it("preflights actual UTF-8 size and 64-line capacity without changing source, history or redo", () => {
        const padded = original + "# " + "x".repeat(NATIVE_YAML_LIMITS.bytes - encode(original).length - 3) + "\n";
        const full = draft(padded);
        const state = full.state();
        expect(() => full.append(0, "Ail")).toThrow("1 MiB");
        expect(full.state()).toBe(state);
        const single = "semver: 2.12.4\nheader: {name: Trainer}\nexpoData:\n" + line("Ail", 0);
        const current = draft(single);
        for (let index = 0; index < 63; index++) current.append(0, "Ele");
        expect(current.state().rows).toHaveLength(64);
        const limit = current.state();
        expect(() => current.append(0, "Ail")).toThrow("64");
        expect(current.state()).toBe(limit);
        current.undo();
        const redo = current.state();
        expect(() => current.append(1, "Ail")).toThrow("captured");
        expect(current.state()).toBe(redo);
        expect(current.redo()).toBe(true);
        current.reset();
        expect(decode(current.draftBytes())).toBe(single);
    });
    it("rejects missing/unqualified/flow/ambiguous original shapes instead of repairing or defaulting them", () => {
        for (const text of [
            "\uFEFF" + original,
            original.replace("2.12.4", "2.13.0"),
            original.replace("mode: 3", "mode: 0"),
            original.replace("srcRaw: Ail", "srcRaw: I0"),
            original.replace("chn: 0", "chn: 2"),
            original.replace("expoData:", "expoData: &x"),
            original.replace("mode: 3", "mode: !str 3"),
            "semver: 2.12.4\nheader: {name: Trainer}\nexpoData: [{mode: 3, chn: 0, srcRaw: Ail}]\n",
            "semver: 2.12.4\nheader: {name: Trainer}\nexpoData:\n  - {mode: 3, chn: 0, srcRaw: Ail}\n",
            "semver: 2.12.4\nheader: {name: Trainer}\nexpoData:\n  - mode: 3\n    chn: 0\n    srcRaw: Ail",
        ])
            expect(() => draft(text)).toThrow();
        expect(() => createInputInsertionDraft(encode(original), { profileId: "" })).toThrow("qualified");
        expect(() => draft(original + "x".repeat(NATIVE_YAML_LIMITS.bytes))).toThrow("1 MiB");
    });
    it("uses the real captured native group without changing any existing line fields or other model bytes", () => {
        const bytes = modelApplyFixtureBytes("MODELS/model07.yml");
        const current = createInputInsertionDraft(bytes, { profileId });
        const rows = current.state().rows;
        current.append(0, "Ele");
        const result = current.state();
        expect(result.rows.map((row) => row.channel)).toEqual(["0", "0", "1", "2", "3"]);
        for (const row of result.rows.filter((item) => !item.created)) {
            expect(row.fields.map(({ key, raw }) => [key, raw])).toEqual(
                rows[row.originIndex!]!.fields.map(({ key, raw }) => [key, raw]),
            );
            expect(row.preserved).toEqual(rows[row.originIndex!]!.preserved);
        }
        current.undo();
        expect(Array.from(current.draftBytes())).toEqual(Array.from(bytes));
    });
});
