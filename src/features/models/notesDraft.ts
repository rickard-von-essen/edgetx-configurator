export const MODEL_NOTES_MAX_BYTES = 2048;

export function inspectNotesText(bytes: Uint8Array): { text: string; eol: "\n" | "\r\n" } {
    if (bytes.length > MODEL_NOTES_MAX_BYTES) {
        throw new Error(
            "Notes exceed the pinned 2048-byte reader limit. Original bytes remain available; no truncation.",
        );
    }
    let text: string;
    try {
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
        throw new Error("Notes are not strict UTF-8. Editing/conversion is disabled; original bytes remain available.");
    }
    if (
        text.startsWith("\ufeff") ||
        [...text].some((character) => {
            const code = character.charCodeAt(0);
            return (code < 32 && !["\t", "\n", "\r"].includes(character)) || code === 127;
        }) ||
        /\r(?!\n)/u.test(text) ||
        (text.includes("\r\n") && /(?<!\r)\n/u.test(text))
    ) {
        throw new Error("BOM, control bytes or mixed/unsupported line endings make notes read-only. No normalization.");
    }
    return { text: text.replaceAll("\r\n", "\n"), eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

export function createNotesDraft(source: Uint8Array | undefined) {
    const original = source === undefined ? undefined : new Uint8Array(source);
    const initial = inspectNotesText(original ?? new Uint8Array());
    const baseline = Object.freeze({ text: initial.text, exists: original !== undefined });
    let history = [baseline];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;
    const encoded = (text: string) => {
        if (/\r/u.test(text)) throw new Error("Use LF editor text; the original supported line endings are preserved.");
        const bytes = new TextEncoder().encode(text.replaceAll("\n", initial.eol));
        if (new TextDecoder().decode(new TextEncoder().encode(text)) !== text) {
            throw new Error("Notes contain an unpaired Unicode surrogate; lossy conversion is disabled.");
        }
        inspectNotesText(bytes);
        return bytes;
    };
    const snapshot = () => {
        const frame = history[cursor]!;
        return Object.freeze({
            ...frame,
            revision,
            dirty: frame.exists !== baseline.exists || frame.text !== baseline.text,
            undoSteps: cursor,
            redoSteps: history.length - 1 - cursor,
            discardedUndoSteps,
        });
    };
    return Object.freeze({
        state: snapshot,
        bytes() {
            const frame = history[cursor]!;
            if (!frame.exists) throw new Error("No notes file exists. Create notes explicitly before exporting.");
            return original !== undefined && frame.text === baseline.text
                ? new Uint8Array(original)
                : encoded(frame.text);
        },
        apply(text: string) {
            encoded(text);
            if (history[cursor]!.exists && text === history[cursor]!.text) return false;
            history = [...history.slice(0, cursor + 1), Object.freeze({ text, exists: true })];
            if (history.length > 101) {
                history.shift();
                discardedUndoSteps++;
            }
            cursor = history.length - 1;
            revision++;
            return true;
        },
        undo() {
            if (!cursor) return false;
            cursor--;
            revision++;
            return true;
        },
        redo() {
            if (cursor + 1 >= history.length) return false;
            cursor++;
            revision++;
            return true;
        },
        reset() {
            history = [baseline];
            cursor = 0;
            discardedUndoSteps = 0;
            revision++;
        },
    });
}

export type NotesDraft = ReturnType<typeof createNotesDraft>;

export interface NotesSelection {
    readonly sourceId: number | undefined;
    readonly text: string;
}

export interface NotesEditorReview {
    readonly selection: NotesSelection | undefined;
    readonly dirty: boolean;
    readonly pending: boolean;
    readonly revision: number;
}
