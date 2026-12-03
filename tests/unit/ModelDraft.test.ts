import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createModelDraft } from "../../src/features/models/modelDraft";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import type { NativeEdit } from "../../src/domain/edgetx/nativeYaml";

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const equalBytes = (a: Uint8Array, b: Uint8Array) => expect(Array.from(a)).toEqual(Array.from(b));
const options = { profileId: POCKET_2_12_4.id, historyLimit: 3 };
const minimal = "semver: 2.12.4\nheader:\n  name: Trainer\n";
const name = (value: string): readonly NativeEdit[] => [{ path: ["header", "name"], value }];
function fixture(path: string) {
    return readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4", path));
}

describe("reversible verification-only model drafts", () => {
    it.each(["native/MODELS/model07.yml", "companion/MODELS/model07.yml"])(
        "keeps %s immutable and byte-identical until a real semantic change",
        (path) => {
            const bytes = fixture(path);
            const draft = createModelDraft(bytes, options);
            const initial = draft.state();
            expect(draft.apply([])).toBe(false);
            expect(draft.apply(name("Trainer"))).toBe(false);
            expect(draft.state()).toBe(initial);
            equalBytes(draft.draftBytes(), bytes);
            equalBytes(draft.originalBytes(), bytes);
            expect(initial).toMatchObject({ dirty: false, undoSteps: 0, redoSteps: 0, changes: [] });
            expect(initial.file.changedSpan).toBeUndefined();
        },
    );

    it("reviews typed semantic changes and the enclosing real byte span without touching other data", () => {
        const text = minimal.replaceAll("\n", "\r\n") + "# caf\u00e9 stays\r\nfuture:\r\n  value: 000000000\r\n";
        const original = encode(text);
        const draft = createModelDraft(original, options);
        expect(draft.apply(name("Test"))).toBe(true);
        expect(decode(draft.draftBytes())).toBe(text.replace("Trainer", '"Test"'));
        const review = draft.state();
        expect(review.changes).toEqual([
            {
                path: ["header", "name"],
                before: { kind: "text", value: "Trainer", unit: "characters" },
                after: { kind: "text", value: "Test", unit: "characters" },
            },
        ]);
        expect(review).toMatchObject({ dirty: true, undoSteps: 1, redoSteps: 0 });
        const span = review.file.changedSpan!;
        const candidate = draft.draftBytes();
        equalBytes(original.slice(0, span.originalStart), candidate.slice(0, span.draftStart));
        equalBytes(original.slice(span.originalEnd), candidate.slice(span.draftEnd));
        expect(decode(original.slice(span.originalStart, span.originalEnd))).toBe("Trainer");
        expect(decode(candidate.slice(span.draftStart, span.draftEnd))).toBe('"Test"');
        equalBytes(draft.originalBytes(), original);
    });

    it("undoes/redoes compound commands, preserving native units and original scalar spellings", () => {
        const original = encode(minimal + "timers:\n  0:\n    start: 0030\nmixData:\n  - weight: 0100\n");
        const draft = createModelDraft(original, options);
        expect(draft.apply([{ path: ["mixData", 0, "weight"], value: 100 }])).toBe(false);
        draft.apply([
            { path: ["timers", 0, "start"], value: 60 },
            { path: ["mixData", 0, "weight"], value: 75 },
        ]);
        expect(draft.state().changes.map((change) => change.after)).toEqual([
            { kind: "integer", value: 60, unit: "seconds" },
            { kind: "percent", value: 75, unit: "percent" },
        ]);
        const first = draft.draftBytes();
        draft.apply(name("Test"));
        expect(draft.undo()).toBe(true);
        equalBytes(draft.draftBytes(), first);
        expect(draft.undo()).toBe(true);
        equalBytes(draft.draftBytes(), original);
        expect(draft.state()).toMatchObject({ dirty: false, undoSteps: 0, redoSteps: 2 });
        expect(draft.redo()).toBe(true);
        equalBytes(draft.draftBytes(), first);
    });

    it("returns exactly to the original bytes when edited values are reverted, without losing undo", () => {
        const original = encode(minimal);
        const draft = createModelDraft(original, options);
        draft.apply(name("Test"));
        draft.apply(name("Trainer"));
        equalBytes(draft.draftBytes(), original);
        expect(draft.state()).toMatchObject({ dirty: false, changes: [], undoSteps: 2 });
        draft.undo();
        expect(draft.state().changes[0]?.after.value).toBe("Test");
        draft.redo();
        equalBytes(draft.draftBytes(), original);
    });

    it("keeps redo after rejected/no-op commands and discards it only for a valid new branch", () => {
        const draft = createModelDraft(encode(minimal), options);
        draft.apply(name("First"));
        draft.apply(name("Second"));
        draft.undo();
        const before = draft.state();
        expect(() => draft.apply(name("TooLongModel"))).toThrow();
        expect(draft.apply(name("First"))).toBe(false);
        expect(draft.state()).toBe(before);
        expect(draft.state().redoSteps).toBe(1);
        draft.apply(name("Third"));
        expect(draft.redo()).toBe(false);
        expect(draft.state().changes[0]?.after.value).toBe("Third");
    });

    it("bounds caller-selected history, reports discarded steps and retains reset to the immutable original", () => {
        const original = encode(minimal);
        const draft = createModelDraft(original, { ...options, historyLimit: 2 });
        draft.apply(name("First"));
        draft.apply(name("Second"));
        draft.apply(name("Third"));
        expect(draft.state()).toMatchObject({ undoSteps: 2, discardedUndoSteps: 1 });
        draft.undo();
        draft.undo();
        expect(draft.undo()).toBe(false);
        expect(draft.state().changes[0]?.after.value).toBe("First");
        expect(draft.reset()).toBe(true);
        equalBytes(draft.draftBytes(), original);
        expect(draft.state()).toMatchObject({ dirty: false, undoSteps: 0, redoSteps: 0, discardedUndoSteps: 0 });
        expect(draft.redo()).toBe(false);
        expect(draft.reset()).toBe(false);
    });

    it("owns byte arrays and edit paths, and publishes immutable review snapshots", () => {
        const input = encode(minimal);
        const original = new Uint8Array(input);
        const draft = createModelDraft(input, options);
        input.fill(0);
        const path = ["header", "name"];
        const edits: NativeEdit[] = [{ path, value: "Test" }];
        draft.apply(edits);
        path[1] = "labels";
        edits[0] = { path: ["header", "name"], value: "Other" };
        draft.originalBytes().fill(0);
        draft.draftBytes().fill(0);
        const state = draft.state();
        expect(Reflect.set(state, "dirty", false)).toBe(false);
        expect(Reflect.set(state.changes[0]!.path, "0", "future")).toBe(false);
        expect(Reflect.set(state.changes[0]!.after, "value", "Other")).toBe(false);
        equalBytes(draft.originalBytes(), original);
        expect(draft.state().changes[0]?.after.value).toBe("Test");
        draft.apply(name("Next"));
        expect(state.changes[0]?.after.value).toBe("Test");
    });

    it.each(
        (
            [
                [{ path: ["header", "name"], value: "TooLongModel" }],
                [{ path: ["header", "name"], value: "caf\u00e9" }],
                [{ path: ["header", "name"], value: 7 }],
                [{ path: ["header", "labels"], value: "new" }],
                [{ path: ["future"], value: "new" }],
                [{ path: ["timers", 0, "start"], value: 60 }],
                [{ path: ["header.name"], value: "Test" }],
                [
                    { path: ["header", "name"], value: "Test" },
                    { path: ["header", "name"], value: "Other" },
                ],
            ] satisfies (readonly NativeEdit[])[]
        ).map((edits) => ({ edits })),
    )("rejects invalid command %# without changing draft or history", ({ edits }) => {
        const draft = createModelDraft(encode(minimal + "future: original\n"), options);
        const before = draft.state();
        expect(() => draft.apply(edits)).toThrow();
        expect(draft.state()).toBe(before);
        equalBytes(draft.draftBytes(), draft.originalBytes());
    });

    it("rejects duplicate numeric/string field aliases atomically", () => {
        const draft = createModelDraft(encode(minimal + "timers:\n  0:\n    start: 30\n"), options);
        expect(() =>
            draft.apply([
                { path: ["header", "name"], value: "Test" },
                { path: ["timers", 0, "start"], value: 60 },
                { path: ["timers", "0", "start"], value: 90 },
            ]),
        ).toThrow("only once");
        expect(draft.state()).toMatchObject({ dirty: false, undoSteps: 0, changes: [] });
    });

    it.each([
        { bytes: encode(minimal), profileId: "" },
        { bytes: encode(minimal.replace("2.12.4", "2.12.5")), profileId: options.profileId },
        { bytes: encode(minimal + "future: &x text\nother: *x\n"), profileId: options.profileId },
        { bytes: new Uint8Array([255, 0, 128]), profileId: options.profileId },
        { bytes: fixture("native/RADIO/radio.yml"), profileId: options.profileId },
    ])("refuses unqualified documents and radio settings %#", ({ bytes, profileId }) => {
        expect(() => createModelDraft(bytes, { ...options, profileId })).toThrow("qualified model");
        expect(inspectNativeYaml(bytes, { profileId }).radioWritesQualified).toBe(false);
    });

    it.each([0, -1, 1.5, Infinity, 1001])("requires a finite explicit bounded history policy (%s)", (historyLimit) => {
        expect(() => createModelDraft(encode(minimal), { ...options, historyLimit })).toThrow(RangeError);
    });
});
