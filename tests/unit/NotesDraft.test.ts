import { describe, expect, it } from "vitest";
import { createNotesDraft } from "../../src/features/models/notesDraft";

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("bounded plain-text notes drafts", () => {
    it("preserves exact CRLF/no-op bytes through edits, undo/redo and semantic reversion", () => {
        const source = encode("Line one\r\n\\up <b>literal</b>\r\n");
        const before = Array.from(source);
        const draft = createNotesDraft(source);
        source.fill(0);
        expect(draft.state()).toMatchObject({ text: "Line one\n\\up <b>literal</b>\n", dirty: false, exists: true });
        expect(draft.apply(draft.state().text)).toBe(false);
        expect(Array.from(draft.bytes())).toEqual(before);
        draft.apply("Changed\nsecond\n");
        expect(decode(draft.bytes())).toBe("Changed\r\nsecond\r\n");
        draft.bytes().fill(0);
        draft.undo();
        expect(Array.from(draft.bytes())).toEqual(before);
        draft.redo();
        expect(decode(draft.bytes())).toBe("Changed\r\nsecond\r\n");
        draft.apply("Line one\n\\up <b>literal</b>\n");
        expect(draft.state().dirty).toBe(false);
        expect(Array.from(draft.bytes())).toEqual(before);
    });

    it("distinguishes missing from existing empty files and requires explicit empty creation", () => {
        const missing = createNotesDraft(undefined);
        expect(missing.state()).toMatchObject({ exists: false, dirty: false });
        expect(() => missing.bytes()).toThrow("No notes file exists");
        missing.apply("");
        expect(missing.state()).toMatchObject({ exists: true, dirty: true });
        expect(missing.bytes().length).toBe(0);
        missing.undo();
        expect(missing.state()).toMatchObject({ exists: false, dirty: false });
        missing.redo();
        expect(missing.state().exists).toBe(true);
        missing.reset();
        expect(missing.state()).toMatchObject({ exists: false, dirty: false, undoSteps: 0 });
        const empty = createNotesDraft(new Uint8Array());
        expect(empty.apply("")).toBe(false);
        expect(empty.state()).toMatchObject({ exists: true, dirty: false });
    });

    it("bounds UTF-8 bytes and history without truncation or losing reset", () => {
        const draft = createNotesDraft(undefined);
        draft.apply("\u00e9".repeat(1024));
        expect(draft.bytes().length).toBe(2048);
        const state = draft.state();
        expect(() => draft.apply("\u00e9".repeat(1025))).toThrow("2048-byte");
        expect(draft.state()).toEqual(state);
        expect(() => draft.apply("\ud800")).toThrow("surrogate");
        for (let i = 0; i < 101; i++) draft.apply(`Line ${i}`);
        expect(draft.state()).toMatchObject({ undoSteps: 100, discardedUndoSteps: 2 });
        draft.reset();
        expect(draft.state()).toMatchObject({ exists: false, dirty: false, undoSteps: 0, discardedUndoSteps: 0 });
    });

    it.each([
        new Uint8Array([0xff]),
        encode("\ufefftext"),
        encode("a\r\nb\n"),
        encode("a\rb"),
        encode("a\u0000b"),
        encode("a".repeat(2049)),
    ])("refuses unsupported source %# without rewriting bytes", (bytes) => {
        const before = Array.from(bytes);
        expect(() => createNotesDraft(bytes)).toThrow();
        expect(Array.from(bytes)).toEqual(before);
    });
});
