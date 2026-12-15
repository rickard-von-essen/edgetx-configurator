import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import { NativeCodecError } from "../../domain/edgetx/fields";
import type { NativeField, NativePath } from "../../domain/edgetx/fields";

export interface DraftChange {
    readonly path: NativePath;
    readonly before: NativeField;
    readonly after: NativeField;
}

export interface DraftState {
    readonly revision: number;
    readonly dirty: boolean;
    readonly undoSteps: number;
    readonly redoSteps: number;
    readonly discardedUndoSteps: number;
    readonly changes: readonly DraftChange[];
    readonly file: {
        readonly originalBytes: number;
        readonly draftBytes: number;
        // The enclosing byte span can contain unchanged bytes between separate scalar edits.
        readonly changedSpan:
            | {
                  readonly originalStart: number;
                  readonly originalEnd: number;
                  readonly draftStart: number;
                  readonly draftEnd: number;
              }
            | undefined;
    };
}

export interface ModelDraft {
    state(): DraftState;
    field(path: NativePath): NativeField;
    scalarText(path: NativePath): string | undefined;
    childKeys(path: NativePath): readonly (string | number)[] | undefined;
    edits(): readonly NativeEdit[];
    originalBytes(): Uint8Array<ArrayBuffer>;
    draftBytes(): Uint8Array<ArrayBuffer>;
    apply(edits: readonly NativeEdit[]): boolean;
    undo(): boolean;
    redo(): boolean;
    reset(): boolean;
}

export interface DraftGuardState {
    readonly dirty: boolean;
    readonly label?: "radio preferences";
    readonly discard: () => void;
}

function changedSpan(original: Uint8Array, draft: Uint8Array): DraftState["file"]["changedSpan"] {
    let start = 0;
    while (start < Math.min(original.length, draft.length) && original[start] === draft[start]) start++;
    if (start === original.length && start === draft.length) return undefined;
    let originalEnd = original.length;
    let draftEnd = draft.length;
    while (originalEnd > start && draftEnd > start && original[originalEnd - 1] === draft[draftEnd - 1]) {
        originalEnd--;
        draftEnd--;
    }
    return Object.freeze({ originalStart: start, originalEnd, draftStart: start, draftEnd });
}

export function createModelDraft(
    bytes: Uint8Array,
    options: { readonly profileId: string; readonly historyLimit: number },
): ModelDraft {
    const { profileId, historyLimit } = options;
    if (!Number.isSafeInteger(historyLimit) || historyLimit < 1 || historyLimit > 1000) {
        throw new RangeError("Draft history requires an explicit limit from 1 to 1000 undo steps.");
    }
    const baseline = inspectNativeYaml(bytes, { profileId });
    if (baseline.kind !== "model" || baseline.mode !== "verification-only") {
        throw new NativeCodecError(
            "draft-not-qualified",
            `Only explicitly qualified model documents can start a verification draft. Radio settings are excluded. ${baseline.diagnostics.map((item) => item.message).join(" ")}`.trim(),
        );
    }
    const original = baseline.originalBytes();
    let currentBytes = original;
    let current = baseline;
    let history: (readonly NativeEdit[])[] = [Object.freeze([])];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;

    function snapshot(): DraftState {
        const changes = history[cursor]!.map((edit) =>
            Object.freeze({
                path: edit.path,
                before: baseline.field(edit.path),
                after: current.field(edit.path),
            }),
        );
        const span = changedSpan(original, currentBytes);
        return Object.freeze({
            revision,
            dirty: span !== undefined,
            undoSteps: cursor,
            redoSteps: history.length - 1 - cursor,
            discardedUndoSteps,
            changes: Object.freeze(changes),
            file: Object.freeze({
                originalBytes: original.length,
                draftBytes: currentBytes.length,
                changedSpan: span,
            }),
        });
    }
    let state = snapshot();

    function inspectFrame(edits: readonly NativeEdit[]) {
        // Always patch the immutable baseline, so reverting a value also restores its original scalar spelling.
        const candidate = baseline.companionVerificationCandidate(edits);
        const document = inspectNativeYaml(candidate, { profileId });
        if (document.kind !== "model" || document.mode !== "verification-only") {
            throw new NativeCodecError("invalid-draft", "The draft failed native qualification checks.");
        }
        return { candidate, document };
    }
    function move(next: number): boolean {
        if (next < 0 || next >= history.length) return false;
        const checked = inspectFrame(history[next]!);
        currentBytes = checked.candidate;
        current = checked.document;
        cursor = next;
        revision++;
        state = snapshot();
        return true;
    }
    return Object.freeze({
        state() {
            return state;
        },
        field(path: NativePath) {
            return current.field(path);
        },
        scalarText(path: NativePath) {
            return current.scalarText(path);
        },
        childKeys(path: NativePath) {
            return current.childKeys(path);
        },
        edits() {
            return Object.freeze(history[cursor]!.map((edit) => Object.freeze({ ...edit })));
        },
        originalBytes() {
            return new Uint8Array(original);
        },
        draftBytes() {
            return new Uint8Array(currentBytes);
        },
        apply(edits: readonly NativeEdit[]) {
            const merged = new Map(history[cursor]!.map((edit) => [JSON.stringify(edit.path), edit]));
            const seen = new Set<string>();
            for (const edit of edits) {
                const path = Object.freeze(edit.path.map(String));
                const key = JSON.stringify(path);
                if (seen.has(key)) {
                    throw new NativeCodecError(
                        "duplicate-edit",
                        "Each field may be edited only once per command.",
                        path,
                    );
                }
                seen.add(key);
                merged.set(key, Object.freeze({ path, value: edit.value }));
            }
            const checked = inspectFrame([...merged.values()]);
            if (!changedSpan(currentBytes, checked.candidate)) return false;
            const frame = Object.freeze(
                [...merged.values()].filter(
                    (edit) =>
                        JSON.stringify(baseline.field(edit.path).value) !==
                        JSON.stringify(checked.document.field(edit.path).value),
                ),
            );
            const nextHistory = [...history.slice(0, cursor + 1), frame];
            if (nextHistory.length > historyLimit + 1) {
                nextHistory.shift();
                discardedUndoSteps++;
            }
            history = nextHistory;
            cursor = history.length - 1;
            currentBytes = checked.candidate;
            current = checked.document;
            revision++;
            state = snapshot();
            return true;
        },
        undo() {
            return move(cursor - 1);
        },
        redo() {
            return move(cursor + 1);
        },
        reset() {
            if (history.length === 1 && !state.dirty && !discardedUndoSteps) return false;
            history = [Object.freeze([])];
            cursor = 0;
            currentBytes = original;
            current = baseline;
            discardedUndoSteps = 0;
            revision++;
            state = snapshot();
            return true;
        },
    });
}
