import { describe, expect, it } from "vitest";
import { createModelDraft } from "../../src/features/models/modelDraft";
import { createModelNameExportBytes } from "../../src/features/models/modelNameExport";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import type { NativeEdit } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";

const profileId = POCKET_2_12_4.id;
const encode = (text: string) => new TextEncoder().encode(text);
const equalBytes = (a: Uint8Array, b: Uint8Array) => expect(Array.from(a)).toEqual(Array.from(b));
const original = [
    "# retained",
    "semver: 2.12.4",
    "header:",
    "  name: Trainer",
    "timers:",
    "  0:",
    "    name: T01 # label",
    "    mode: ON",
    '    swtch: "SA0"',
    "    start: 0030",
    "    persistent: 1",
    "    countdownBeep: 01",
    "    extraHaptic: 0",
    "    countdownStart: -1",
    "    minuteBeep: 1",
    "    showElapsed: 0",
    "    value: -123456",
    "    futureTimer: 000000",
    "rfUnowned: 00100",
    "",
].join("\r\n");
const timer = (key: string, value: string | number): NativeEdit => ({ path: ["timers", 0, key], value });
const exported = (edits: readonly NativeEdit[], name = "Trainer", text = original) =>
    createModelNameExportBytes(encode(text), { profileId, filename: "model07.yml", name, edits });

describe("existing-only timer editing and restricted export", () => {
    it("round-trips an atomic name/timer command, undo and reset while preserving runtime and unrelated bytes", () => {
        const draft = createModelDraft(encode(original), { profileId, historyLimit: 100 });
        draft.apply([
            { path: ["header", "name"], value: "Test" },
            timer("mode", "START"),
            timer("countdownStart", -2),
            timer("persistent", 2),
            timer("extraHaptic", 1),
            timer("showElapsed", 1),
        ]);
        const output = exported(draft.edits(), "Test");
        const expected = original
            .replace("name: Trainer", 'name: "Test"')
            .replace("mode: ON", 'mode: "START"')
            .replace("countdownStart: -1", "countdownStart: -2")
            .replace("persistent: 1", "persistent: 2")
            .replace("extraHaptic: 0", "extraHaptic: 1")
            .replace("showElapsed: 0", "showElapsed: 1");
        expect(new TextDecoder().decode(output.bytes)).toBe(expected);
        equalBytes(draft.draftBytes(), output.bytes);
        expect(draft.scalarText(["timers", 0, "value"])).toBe("-123456");
        expect(draft.scalarText(["timers", 0, "swtch"])).toBe("SA0");
        draft.undo();
        equalBytes(draft.draftBytes(), encode(original));
        draft.redo();
        equalBytes(draft.draftBytes(), output.bytes);
        draft.reset();
        equalBytes(draft.draftBytes(), encode(original));
    });

    it.each([
        ["persistent", -1],
        ["persistent", 3],
        ["countdownBeep", 4],
        ["extraHaptic", 2],
        ["countdownStart", -3],
        ["countdownStart", 2],
        ["minuteBeep", -1],
        ["showElapsed", 2],
        ["name", "Long"],
        ["swtch", "unknown"],
        ["start", ""],
    ] as const)("rejects unsupported %s=%s without modifying the source", (key, value) => {
        expect(() => exported([timer(key, value)])).toThrow();
        const source = inspectNativeYaml(encode(original), { profileId });
        expect(source.mode).toBe("verification-only");
        equalBytes(source.originalBytes(), encode(original));
    });

    it.each(["OFF", "ON", "START", "THR", "THR_REL", "THR_START"])(
        "changes mode to %s without implicit trigger/countdown/runtime resets",
        (mode) => {
            const result = exported([timer("mode", mode)]);
            const expected = mode === "ON" ? original : original.replace("mode: ON", `mode: "${mode}"`);
            expect(new TextDecoder().decode(result.bytes)).toBe(expected);
        },
    );

    it("supports verified countdown combinations and rejects unsupported extra-haptic pairs instead of resetting peers", () => {
        for (const [beep, extra] of [
            [0, 0],
            [1, 0],
            [2, 0],
            [3, 0],
            [1, 1],
            [2, 1],
        ] as const) {
            expect(() => exported([timer("countdownBeep", beep), timer("extraHaptic", extra)])).not.toThrow();
        }
        for (const beep of [0, 3]) {
            expect(() => exported([timer("countdownBeep", beep), timer("extraHaptic", 1)])).toThrow(
                "requires an explicit beeps",
            );
        }
        expect(() =>
            exported([timer("extraHaptic", 1)], "Trainer", original.replace("    countdownBeep: 01\r\n", "")),
        ).toThrow();
    });

    it("retains codec start-range compatibility and exact no-op spelling", () => {
        equalBytes(exported([timer("start", 30)]).bytes, encode(original));
        expect(exported([timer("countdownBeep", 1)]).noOp).toBe(true);
        expect(() => exported([timer("start", 86399)])).not.toThrow();
        expect(() => exported([timer("start", 86400)])).toThrow();
    });

    it("rejects absent timer fields/slots, duplicate aliases, conflicting names and every non-editor export path", () => {
        const invalid: NativeEdit[][] = [
            [{ path: ["timers", 1, "start"], value: 30 }],
            [timer("value", 0)],
            [{ path: ["rfUnowned"], value: 0 }],
            [{ path: ["mixData", 0, "weight"], value: 50 }],
            [timer("start", 60), { path: ["timers", "0", "start"], value: 90 }],
            [{ path: ["header", "name"], value: "Other" }],
        ];
        for (const edits of invalid) expect(() => exported(edits)).toThrow();
        expect(() =>
            exported([timer("minuteBeep", 0)], "Trainer", original.replace("    minuteBeep: 1\r\n", "")),
        ).toThrow("no fields are inserted");
        expect(() => exported([timer("start", 10)], "Trainer", original.replace('"SA0"', '"UNKNOWN"'))).toThrow(
            "qualified pinned model",
        );
    });
});
