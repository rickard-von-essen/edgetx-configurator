import { describe, expect, it } from "vitest";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";

const profileId = POCKET_2_12_4.id;
const encode = (text: string) => new Uint8Array(new TextEncoder().encode(text));
const head = "semver: 2.12.4\r\nheader: {name: Trainer}\r\nmixData:\r\n";
const row = (name: string, channel: number, multiplex = "ADD") =>
    `  - destCh: ${channel}\r\n    srcRaw: I0\r\n    weight: 100\r\n    mltpx: ${multiplex}\r\n    carryTrim: "0" # keep trim comment\r\n    delayPrec: 0\r\n    delayUp: 17\r\n    delayDown: 250\r\n    speedPrec: 1\r\n    speedUp: 23\r\n    speedDown: 0\r\n    name: ${name}\r\n    opaque: {keep: [one, two]} # keep metadata\r\n`;
const tail = "unknown: retained\r\n";
const original = head + row("first", 0) + row("multiply", 0, "MUL") + row("replace", 2, "REPL") + tail;
const create = (text = original) => createMixWorkbench(encode(text), { profileId });
const text = (draft: ReturnType<typeof create>) => new TextDecoder().decode(draft.draftBytes());

describe("source-bound ordered Mixes workbench", () => {
    it("edits trim and complete timing groups only, restoring exact quoted tokens and CRLF on revert", () => {
        const draft = create();
        expect(draft.state().rows[0]).toMatchObject({
            trim: 0,
            delay: { precision: 0, up: 17, down: 250 },
            speed: { precision: 1, up: 23, down: 0 },
        });
        draft.setTrim(0, 1);
        draft.setTiming(0, "delay", { precision: 1, up: 250, down: 1 });
        draft.setTiming(0, "speed", { precision: 0, up: 0, down: 250 });
        expect(text(draft)).toBe(
            original
                .replace('carryTrim: "0"', "carryTrim: 1")
                .replace("delayPrec: 0", "delayPrec: 1")
                .replace("delayUp: 17", "delayUp: 250")
                .replace("delayDown: 250", "delayDown: 1")
                .replace("speedPrec: 1", "speedPrec: 0")
                .replace("speedUp: 23", "speedUp: 0")
                .replace("speedDown: 0", "speedDown: 250"),
        );
        draft.setTrim(0, 0);
        draft.setTiming(0, "delay", { precision: 0, up: 17, down: 250 });
        draft.setTiming(0, "speed", { precision: 1, up: 23, down: 0 });
        expect(draft.draftBytes()).toEqual(encode(original));
        expect(draft.state().dirty).toBe(false);
    });
    it("preserves complete edited copies, unknown metadata and the observable ADD/MUL/REPL order", () => {
        const draft = create();
        draft.setTrim(1, 1);
        draft.duplicate(1);
        expect(draft.state().rows.map((item) => item.originIndex)).toEqual([0, 1, 1, 2]);
        expect(text(draft)).toBe(
            head +
                row("first", 0) +
                row("multiply", 0, "MUL").replace('carryTrim: "0"', "carryTrim: 1").repeat(2) +
                row("replace", 2, "REPL") +
                tail,
        );
        expect(draft.move(3, "up")).toBe(false);
        draft.move(1, "up");
        expect(draft.state().rows.map((item) => item.id)).toEqual([1, 0, 3, 2]);
        draft.remove(1);
        expect(draft.state().rows.map((item) => item.originIndex)).toEqual([0, 1, 2]);
        expect(draft.undo()).toBe(true);
        expect(draft.redo()).toBe(true);
        draft.reset();
        expect(draft.draftBytes()).toEqual(encode(original));
    });
    it("moves by one destination across groups, swaps within groups, and appends explicit channel copies/moves", () => {
        const draft = create();
        draft.move(1, "down");
        expect(draft.state().rows.map((item) => [item.id, item.channel])).toEqual([
            [0, "0"],
            [1, "1"],
            [2, "2"],
        ]);
        draft.move(1, "down");
        expect(draft.state().rows.map((item) => [item.id, item.channel])).toEqual([
            [0, "0"],
            [1, "2"],
            [2, "2"],
        ]);
        draft.move(1, "down");
        expect(draft.state().rows.map((item) => item.id)).toEqual([0, 2, 1]);
        draft.assign(0, 31, "copy");
        expect(draft.state().rows.map((item) => [item.originIndex, item.channel])).toEqual([
            [0, "0"],
            [2, "2"],
            [1, "2"],
            [0, "31"],
        ]);
        draft.assign(2, 0, "move");
        expect(draft.state().rows.map((item) => item.id)).toEqual([0, 2, 1, 3]);
        draft.assign(0, 1, "move");
        draft.assign(0, 0, "move");
        expect(text(draft)).toContain(row("first", 0));
        expect(draft.move(3, "down")).toBe(false);
    });
    it("allows deleting the last channel line and entire sequence without null/default repair; undo is exact", () => {
        const draft = create();
        for (const id of [0, 1, 2]) draft.remove(id);
        expect(text(draft)).toBe(head + "  []\r\n" + tail);
        expect(inspectNativeYaml(draft.draftBytes(), { profileId }).mode).toBe("verification-only");
        expect(draft.state().rows).toEqual([]);
        expect(() => draft.duplicate(0)).toThrow("current RAM line");
        draft.undo();
        expect(text(draft)).toBe(head + row("replace", 2, "REPL") + tail);
        draft.reset();
        expect(draft.draftBytes()).toEqual(encode(original));
    });
    it("leaves missing, non-scalar and unknown trim/timing groups untouched, rejecting edits atomically", () => {
        for (const changed of [
            original.replace('carryTrim: "0"', "carryTrim: 2"),
            original.replace('    carryTrim: "0" # keep trim comment\r\n', ""),
            original.replace('carryTrim: "0"', "carryTrim: [0]"),
        ]) {
            const draft = create(changed);
            expect(draft.state().rows[0]!.trim).toBeUndefined();
            expect(() => draft.setTrim(0, 0)).toThrow("existing qualified trim");
            draft.duplicate(0);
            expect(text(draft)).toContain(
                changed.slice(head.length, changed.indexOf("  - destCh: 0", head.length + 1)).repeat(2),
            );
        }
        for (const changed of [
            original.replace("delayPrec: 0", "delayPrec: 2"),
            original.replace("delayUp: 17", "delayUp: 251"),
            original.replace("delayDown: 250", "delayDown: [0]"),
            original.replace("    delayPrec: 0\r\n", ""),
        ]) {
            const draft = create(changed);
            expect(draft.state().rows[0]!.delay).toBeUndefined();
            expect(() => draft.setTiming(0, "delay", { precision: 0, up: 1, down: 2 })).toThrow("existing complete");
            expect(draft.draftBytes()).toEqual(encode(changed));
        }
    });
    it("rejects invalid/stale commands and semantic no-ops without truncating redo", () => {
        const draft = create();
        draft.setTrim(0, 1);
        draft.undo();
        const before = draft.state();
        for (const run of [
            () => draft.setTrim(0, 2),
            () => draft.setTrim(0, NaN),
            () => draft.setTiming(0, "delay", { precision: 2, up: 1, down: 2 }),
            () => draft.setTiming(0, "speed", { precision: 1, up: 251, down: 2 }),
            () => draft.setTiming(0, "delay", { precision: 0, up: 1, down: -1 }),
            () => draft.setTiming(0, "delay", { precision: 0, up: 1.5, down: 2 }),
            () => draft.assign(0, 32, "move"),
            () => draft.remove(999),
        ]) {
            expect(run).toThrow();
            expect(draft.state()).toBe(before);
            expect(draft.draftBytes()).toEqual(encode(original));
        }
        expect(draft.setTrim(0, 0)).toBe(false);
        expect(draft.setTiming(0, "delay", { precision: 0, up: 17, down: 250 })).toBe(false);
        expect(draft.assign(0, 0, "move")).toBe(false);
        expect(draft.move(0, "up")).toBe(false);
        expect(draft.state()).toBe(before);
        expect(draft.redo()).toBe(true);
        draft.undo();
        draft.remove(2);
        expect(draft.redo()).toBe(false);
    });
    it("bounds count, UTF-8 bytes and history, returns defensive copies and leaves the six-field writer closed", () => {
        const full = head + row("é", 0).repeat(64) + tail;
        const countDraft = create(full);
        expect(countDraft.state().rows[0]!.canDuplicate).toBe(false);
        expect(() => countDraft.duplicate(0)).toThrow("64");
        expect(countDraft.draftBytes()).toEqual(encode(full));
        const huge = original + "padding: " + "x".repeat(1024 * 1024 - encode(original).length - 12) + "\r\n";
        const sizeDraft = create(huge);
        expect(sizeDraft.state().rows[0]!.canDuplicate).toBe(false);
        expect(() => sizeDraft.duplicate(0)).toThrow("1 MiB");
        const draft = create();
        for (let index = 0; index < 102; index++) draft.setTrim(0, (index + 1) % 2);
        expect(draft.state()).toMatchObject({ undoSteps: 100, discardedUndoSteps: 2 });
        draft.originalBytes().fill(0);
        draft.draftBytes().fill(0);
        expect(draft.originalBytes()).toEqual(encode(original));
        expect(draft.state().bytes).toBe(encode(original).length);
        draft.reset();
        expect(draft.state()).toMatchObject({ undoSteps: 0, discardedUndoSteps: 0, dirty: false });
        const sixFields = createMixDraft(encode(original), { profileId });
        expect(() => sixFields.apply([{ path: ["mixData", 0, "carryTrim"], value: 1 }])).toThrow("Only existing Mixes");
        expect(() => createMixWorkbench(encode(original), { profileId: "" })).toThrow("Explicit Pocket");
    });
    it("rejects unsorted or ambiguous captured boundaries instead of normalizing them", () => {
        for (const value of [
            original.replace("destCh: 2", "destCh: 0").replace("destCh: 0", "destCh: 1"),
            original.replace("  - destCh: 0\r\n    srcRaw: I0", "  - {destCh: 0, srcRaw: I0}"),
            (head + row("first", 0)).trimEnd(),
            "semver: 2.12.4\r\nheader: {name: Trainer}\r\nmixData: []\r\n",
        ])
            expect(() => create(value)).toThrow();
    });
    it("certifies every final line and trim/timing change after discarded history without replaying transient IDs", () => {
        const draft = create();
        draft.setTrim(1, 1);
        draft.setTiming(1, "delay", { precision: 1, up: 250, down: 1 });
        draft.duplicate(1);
        draft.assign(3, 31, "move");
        draft.remove(0);
        for (let index = 0; index < 102; index++) draft.setTrim(2, (index + 1) % 2);
        expect(draft.state().discardedUndoSteps).toBeGreaterThan(0);
        const plan = draft.plan();
        expect(plan.lines).toEqual([
            { originIndex: 1, channel: 0, trim: 1, delay: { precision: 1, up: 250, down: 1 } },
            { originIndex: 2, channel: 2 },
            { originIndex: 1, channel: 31, trim: 1, delay: { precision: 1, up: 250, down: 1 } },
        ]);
        const bytes = draft.draftBytes();
        const state = draft.state();
        const projector = create();
        const clean = projector.state();
        expect(new Uint8Array(projector.project(plan))).toEqual(bytes);
        expect(projector.state()).toBe(clean);
        expect(draft.state()).toBe(state);
        draft.reset();
        expect(new Uint8Array(draft.project(plan))).toEqual(bytes);
        expect(draft.draftBytes()).toEqual(encode(original));
        draft.setTrim(0, 1);
        draft.undo();
        draft.remove(2);
        expect(new Uint8Array(draft.project(plan))).toEqual(bytes);
        expect(draft.state().redoSteps).toBe(0);
        const sixFields = createMixDraft(encode(original), { profileId });
        expect(() => Reflect.apply(sixFields.project, undefined, [plan])).toThrow();
        expect(() => Reflect.apply(draft.project, undefined, [sixFields.plan()])).toThrow();
    });
    it("uses defensive certificates and frozen canonical final values, retaining no-op spelling and explicit empty plans", () => {
        const draft = create();
        const baseline = draft.plan();
        expect(baseline.lines).toEqual([
            { originIndex: 0, channel: 0 },
            { originIndex: 1, channel: 0 },
            { originIndex: 2, channel: 2 },
        ]);
        expect(new Uint8Array(draft.project(baseline))).toEqual(encode(original));
        draft.setTiming(0, "speed", { precision: 0, up: 250, down: 1 });
        draft.setTiming(0, "speed", { precision: 1, up: 23, down: 0 });
        draft.setTrim(0, 1);
        draft.setTrim(0, 0);
        expect(draft.plan().lines).toEqual(baseline.lines);
        expect(Object.isFrozen(baseline)).toBe(true);
        expect(Object.isFrozen(baseline.lines)).toBe(true);
        expect(Object.isFrozen(baseline.lines[0])).toBe(true);
        baseline.originalBytes.fill(0);
        expect(draft.plan().originalBytes).toEqual(encode(original));
        expect(() => draft.project(baseline)).toThrow("exact captured original");
        for (const id of [0, 1, 2]) draft.remove(id);
        const empty = draft.plan();
        expect(empty.lines).toEqual([]);
        expect(new Uint8Array(create().project(empty))).toEqual(draft.draftBytes());
    });
    it("rejects stale, forged, sparse, unordered and unowned plans without touching RAM or redo", () => {
        const draft = create();
        draft.setTrim(0, 1);
        draft.undo();
        const plan = draft.plan();
        const before = draft.state();
        const first = plan.lines[0]!;
        for (const invalid of [
            null,
            { ...plan, originalBytes: encode(original.replace("Trainer", "Changed")) },
            { ...plan, lines: undefined },
            { ...plan, replacementBytes: encode(original) },
            { ...plan, lines: [undefined] },
            { ...plan, lines: new Array(1) },
            { ...plan, lines: [{ ...first, originIndex: -1 }] },
            { ...plan, lines: [{ ...first, originIndex: 3 }] },
            { ...plan, lines: [{ ...first, originIndex: "0" }] },
            { ...plan, lines: [{ ...first, channel: "1" }] },
            { ...plan, lines: [{ ...first, channel: 32 }] },
            { ...plan, lines: [{ ...first, channel: 0.5 }] },
            { ...plan, lines: [{ ...first, trim: 2 }] },
            { ...plan, lines: [{ ...first, srcRaw: "I1" }] },
            { ...plan, lines: [{ ...first, weight: 75 }] },
            { ...plan, lines: [{ ...first, delay: { precision: 2, up: 0, down: 0 } }] },
            { ...plan, lines: [{ ...first, delay: { precision: 0, up: 251, down: 0 } }] },
            { ...plan, lines: [{ ...first, speed: { precision: 1, up: 1 } }] },
            { ...plan, lines: [{ ...first, speed: { precision: 1, up: 1, down: 0, extra: 7 } }] },
            {
                ...plan,
                lines: [
                    { ...first, channel: 2 },
                    { ...first, channel: 1 },
                ],
            },
            { ...plan, lines: Array.from({ length: 65 }, () => first) },
        ]) {
            expect(() => Reflect.apply(draft.project, undefined, [invalid])).toThrow();
            expect(draft.state()).toBe(before);
            expect(draft.draftBytes()).toEqual(encode(original));
        }
        const readonly = create(
            original.replace('carryTrim: "0"', "carryTrim: 2").replace("delayUp: 17", "delayUp: 251"),
        );
        const readonlyPlan = readonly.plan();
        expect(() => readonly.project({ ...readonlyPlan, lines: [{ ...first, trim: 0 }] })).toThrow(
            "existing qualified trim",
        );
        expect(() =>
            readonly.project({ ...readonlyPlan, lines: [{ ...first, delay: { precision: 0, up: 1, down: 2 } }] }),
        ).toThrow("existing complete");
        const huge = original + "padding: " + "x".repeat(1024 * 1024 - encode(original).length - 12) + "\r\n";
        const sizeDraft = create(huge);
        const sizePlan = sizeDraft.plan();
        expect(() => sizeDraft.project({ ...sizePlan, lines: [...sizePlan.lines, sizePlan.lines[0]!] })).toThrow(
            "1 MiB",
        );
        expect(draft.redo()).toBe(true);
    });
});
