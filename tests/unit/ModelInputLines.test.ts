import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { NATIVE_YAML_LIMITS } from "../../src/domain/edgetx/nativeYaml";

const profileId = POCKET_2_12_4.id;
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const head = 'semver: 2.12.4\nheader: {name: Trainer}\nopaqueBefore: "café"\nexpoData:\n';
const line = (source: string, weight: number, channel = 0) =>
    `  - mode: 3\n    chn: ${channel}\n    srcRaw: ${source}\n    weight: ${weight}\n    offset: 0\n    swtch: NONE\n    flightModes: 000000000\n    scale: 0\n    trimSource: 0\n    curve: {type: 1, value: 0}\n    name: "${source}"\n    unknown: {spelling: 00100}\n`;
const a = line("Ail", 100);
const b = line("Ele", 75);
const c = line("Thr", 50, 1);
const tail = 'opaqueAfter: {retained: "λ"}\ninputNames: {0: {val: Ail}, 1: {val: Thr}}\n';
const original = head + a + b + c + tail;
const draft = (text = original) => createInputLineDraft(encode(text), { profileId });

describe("bounded same-channel Inputs line RAM drafts", () => {
    it("reconstructs source-bound origin plans after discarded redo branches and bounded history", () => {
        const current = draft();
        current.duplicate(0);
        current.undo();
        current.duplicate(0);
        expect(current.state().rows[1]!.id).toBe(4);
        expect(Array.from(draft().project(current.plan()))).toEqual(Array.from(current.draftBytes()));
        current.remove(current.state().rows[1]!.id);
        for (let index = 0; index < 102; index++) current.move(0, index % 2 ? "up" : "down");
        expect(Array.from(draft().project(current.plan()))).toEqual(Array.from(current.draftBytes()));
        current.reset();
        expect(Array.from(draft().project(current.plan()))).toEqual(Array.from(encode(original)));
    });

    it("rejects stale certificates, absent origins, lost channels and cross-channel projections", () => {
        const current = draft();
        const plan = current.plan();
        for (const origins of [
            [0, 1],
            [2, 0, 1],
            [0, 999, 2],
            [0, NaN, 2],
            [...Array<number>(65).fill(0), 2],
        ])
            expect(() => current.project({ ...plan, origins })).toThrow();
        plan.originalBytes[0] = 0;
        expect(() => current.project(plan)).toThrow("exact captured original");
        expect(current.state().undoSteps).toBe(0);
        expect(decode(current.draftBytes())).toBe(original);
    });

    it.each(["native", "companion"])(
        "duplicates exact %s CST fragments and returns to the original bytes on deletion/undo/reset",
        (origin) => {
            const bytes = readFileSync(
                resolve(
                    dirname(fileURLToPath(import.meta.url)),
                    `../fixtures/pocket-2.12.4/${origin}/MODELS/model07.yml`,
                ),
            );
            const text = bytes.toString();
            const delimiter = origin === "native" ? " -\r\n" : "  - ";
            const first = text.indexOf(delimiter, text.indexOf("expoData:"));
            const second = text.indexOf(delimiter, first + delimiter.length);
            expect(first).toBeGreaterThan(0);
            expect(second).toBeGreaterThan(first);
            const current = createInputLineDraft(bytes, { profileId });
            const initial = current.state();
            current.duplicate(initial.rows[0]!.id);
            expect(decode(current.draftBytes())).toBe(
                text.slice(0, second) + text.slice(first, second) + text.slice(second),
            );
            expect(current.state().rows.map((row) => row.channel)).toEqual(["0", "0", "1", "2", "3"]);
            expect(current.state().rows[1]!.preserved).toEqual(initial.rows[0]!.preserved);
            current.remove(current.state().rows[1]!.id);
            expect(decode(current.draftBytes())).toBe(text);
            expect(current.state().dirty).toBe(false);
            current.undo();
            expect(current.state().rows).toHaveLength(5);
            current.redo();
            expect(decode(current.draftBytes())).toBe(text);
            current.reset();
            expect(current.state().undoSteps).toBe(0);
            expect(current.originalBytes()).toEqual(new Uint8Array(bytes));
        },
    );

    it("moves distinct same-channel lines without changing any field, channel, reference, Unicode or other model byte", () => {
        const current = draft();
        current.move(1, "up");
        expect(decode(current.draftBytes())).toBe(head + b + a + c + tail);
        expect(current.state().rows.map((row) => row.originIndex)).toEqual([1, 0, 2]);
        current.move(1, "down");
        expect(decode(current.draftBytes())).toBe(original);
        const before = current.originalBytes();
        before[0] = 0;
        const output = current.draftBytes();
        output[0] = 0;
        current.undo();
        expect(decode(current.draftBytes())).toBe(head + b + a + c + tail);
        expect(decode(current.originalBytes())).toBe(original);
    });

    it("rejects channel boundaries, last-channel deletion and stale selections atomically with redo retained", () => {
        const current = draft();
        current.move(1, "up");
        current.undo();
        const state = current.state();
        for (const command of [
            () => current.move(0, "up"),
            () => current.move(2, "up"),
            () => current.remove(2),
            () => current.duplicate(999),
        ])
            expect(command).toThrow();
        expect(current.state()).toBe(state);
        expect(current.state().redoSteps).toBe(1);
        expect(decode(current.draftBytes())).toBe(original);
    });

    it("treats byte-identical moves as no-ops, preserving history and stable selection identities", () => {
        const current = draft(head + a + a + tail);
        current.duplicate(0);
        current.undo();
        const state = current.state();
        expect(current.move(0, "down")).toBe(false);
        expect(current.state()).toBe(state);
        expect(current.state().redoSteps).toBe(1);
        expect(current.state().rows.map((row) => row.id)).toEqual([0, 1]);
    });

    it("preflights 64-line and actual UTF-8 byte bounds without publishing oversized fragments", () => {
        expect(() => createInputLineDraft(new Uint8Array(NATIVE_YAML_LIMITS.bytes + 1), { profileId })).toThrow(
            "1 MiB",
        );
        const full = draft(head + a.repeat(64) + tail);
        expect(() => full.duplicate(0)).toThrow("1..64");
        expect(full.state().undoSteps).toBe(0);
        const padding = "x".repeat(NATIVE_YAML_LIMITS.bytes - encode(original).length - 110);
        const text = `padding: "${padding}"\n` + original;
        const large = draft(text);
        expect(() => large.duplicate(0)).toThrow("1 MiB");
        expect(decode(large.draftBytes())).toBe(text);
        expect(large.state().undoSteps).toBe(0);
    });

    it("bounds undo history while keeping immutable baseline reset available", () => {
        const current = draft();
        for (let index = 0; index < 102; index++) current.move(0, index % 2 ? "up" : "down");
        expect(current.state()).toMatchObject({ undoSteps: 100, discardedUndoSteps: 2 });
        current.undo();
        expect(current.state().redoSteps).toBe(1);
        current.reset();
        expect(current.state()).toMatchObject({ undoSteps: 0, redoSteps: 0, discardedUndoSteps: 0, dirty: false });
        expect(decode(current.draftBytes())).toBe(original);
    });

    it("leaves unsupported shapes, ambiguous trivia, missing context and malformed native data read-only", () => {
        const flow =
            "semver: 2.12.4\nheader: {name: Trainer}\nexpoData: [{mode: 3, chn: 0, srcRaw: Ail, weight: 100}]\n";
        for (const text of [
            flow,
            head + "  - {mode: 3, chn: 0, srcRaw: Ail, weight: 100}\n",
            head + a + "\n  # ambiguous leading comment\n" + b + tail,
            head + a.trimEnd(),
            original.replace("mode: 3", "mode: 0"),
            original.replace("srcRaw: Ail", "srcRaw: I0"),
            original.replace("chn: 0", "chn: 2"),
            original.replace("2.12.4", "2.13.0"),
            "header: [",
        ])
            expect(() => draft(text)).toThrow();
        expect(() => createInputLineDraft(encode(original), { profileId: "" })).toThrow();
        expect(() => createInputLineDraft(new Uint8Array([0xff]), { profileId })).toThrow();
    });
});
