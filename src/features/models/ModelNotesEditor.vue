<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { createNotesDraft, MODEL_NOTES_MAX_BYTES } from "./notesDraft";
import type { NotesDraft, NotesEditorReview } from "./notesDraft";
import { notesBundlePath, reviewModelNotes } from "./modelNotes";
import { readBlobBytes } from "../../services/storage/snapshot";
import { downloadOriginal } from "../../services/storage/browser";

const props = defineProps<{
    workspace: RawWorkspace;
    originalName: string;
    appliedName: string;
    busy: boolean;
    resetRevision: number;
}>();
const emit = defineEmits<{ change: [value: NotesEditorReview]; busy: [value: boolean] }>();
const choice = ref("");
const draft = shallowRef<NotesDraft>();
const state = shallowRef<ReturnType<NotesDraft["state"]>>();
const text = ref("");
const errorMessage = ref("");
const status = ref("");
const working = ref(false);
let generation = 0;
let reviewRevision = 0;
let controller: AbortController | undefined;
let activeOperations = 0;
function beginOperation() {
    activeOperations++;
    working.value = true;
}
function endOperation() {
    activeOperations--;
    working.value = activeOperations > 0;
}
const candidates = computed(() => {
    const review = reviewModelNotes(props.workspace, props.originalName, props.originalName);
    return props.workspace.entries.filter((entry) => review.matches.some((match) => match.path === entry.path));
});
const source = computed(() => {
    const entry = candidates.value.find((item) => String(item.id) === choice.value);
    return entry?.kind === "file" ? entry : undefined;
});
const pending = computed(() => Boolean(state.value && text.value !== state.value.text));
const selection = computed(() =>
    state.value?.exists
        ? Object.freeze({ sourceId: choice.value === "new" ? undefined : source.value?.id, text: state.value.text })
        : undefined,
);
const association = computed(() => {
    if (!selection.value) return "";
    try {
        return notesBundlePath(props.workspace, props.originalName, props.appliedName, selection.value);
    } catch (error) {
        return error instanceof Error ? error.message : "The notes association could not be reviewed.";
    }
});
function publish() {
    reviewRevision++;
    const copy = Boolean(
        selection.value &&
        association.value.startsWith("MODELS/") &&
        association.value !== `MODELS/${source.value?.name ?? ""}`,
    );
    emit(
        "change",
        Object.freeze({
            selection: selection.value,
            dirty: Boolean(state.value?.dirty || pending.value || copy),
            pending: pending.value,
            revision: reviewRevision,
        }),
    );
}
watch([state, text, association, choice], publish, { flush: "sync" });
watch(working, (value) => emit("busy", value), { flush: "sync" });
watch(choice, async () => {
    const current = ++generation;
    controller?.abort();
    draft.value = undefined;
    state.value = undefined;
    text.value = "";
    errorMessage.value = "";
    status.value = "";
    if (!choice.value) return;
    const abort = new AbortController();
    controller = abort;
    beginOperation();
    try {
        let bytes: Uint8Array | undefined;
        if (choice.value !== "new") {
            const file = source.value;
            if (!file?.data || file.diagnostics.length || file.data.size !== file.size) {
                throw new Error("This notes source is not a complete, unambiguous captured file.");
            }
            if (file.data.size > MODEL_NOTES_MAX_BYTES) {
                throw new Error("Notes exceed the 2048-byte reader limit. Read-only; original bytes remain available.");
            }
            bytes = new Uint8Array(await readBlobBytes(file.data, abort.signal));
        }
        if (abort.signal.aborted || current !== generation) return;
        draft.value = createNotesDraft(bytes);
        state.value = draft.value.state();
        text.value = state.value.text;
        status.value = state.value.exists
            ? "Captured notes loaded without changing their bytes."
            : "No notes file exists yet. Apply explicitly to create even an empty notes draft.";
    } catch (error) {
        if (current === generation && !abort.signal.aborted) {
            errorMessage.value = error instanceof Error ? error.message : "Notes could not be prepared.";
        }
    } finally {
        if (controller === abort) controller = undefined;
        endOperation();
    }
});
function clear() {
    generation++;
    controller?.abort();
    controller = undefined;
    choice.value = "";
    draft.value = undefined;
    state.value = undefined;
    text.value = "";
    errorMessage.value = "";
    status.value = "Notes draft, selection and unapplied notes text cleared. Captured originals are unchanged.";
    // An active read retains the shared busy state until its finally block settles.
}
watch([() => props.workspace, () => props.originalName, () => props.resetRevision], clear);
onBeforeUnmount(() => {
    generation++;
    controller?.abort();
    emit("busy", false);
});
function command(action: "apply" | "undo" | "redo" | "reset") {
    if (props.busy || working.value || !draft.value) return;
    try {
        if (action === "apply") draft.value.apply(text.value);
        else draft.value[action]();
        state.value = draft.value.state();
        text.value = state.value.text;
        errorMessage.value = "";
        status.value = "Notes RAM draft updated. Originals remain unchanged; no file has been saved.";
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "The notes command was rejected.";
    }
}
async function downloadSource() {
    const file: WorkspaceFile | undefined = source.value;
    if (props.busy || working.value || !file?.data) return;
    beginOperation();
    try {
        const data = file.data;
        await downloadOriginal({
            name: file.name,
            size: data.size,
            type: data.type,
            async getBlob() {
                return data;
            },
        });
        status.value = "Original notes download requested. Saving and destination are unconfirmed.";
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "Original notes download failed.";
    } finally {
        endOperation();
    }
}
</script>

<template>
    <section aria-label="Model notes editor" class="space-y-3 rounded-md border border-default p-3">
        <h6 class="font-semibold">Plain-text model notes</h6>
        <p>
            Choose a captured source explicitly, or create new notes. Manual radio lookup prefers underscores; startup
            lookup prefers literal spaces. When both exist, neither is silently selected. No notes, HTML or legacy
            escapes are executed. Native fonts, escapes, tabs and line clipping can display differently; UTF-8
            acceptance is not a radio glyph-compatibility guarantee.
        </p>
        <label for="notes-source" class="block">Notes source</label>
        <select
            id="notes-source"
            v-model="choice"
            :disabled="busy || working || state?.dirty || pending"
            class="w-full rounded-md border border-default p-2"
        >
            <option value="">No notes selected</option>
            <option value="new">Create new notes (explicitly empty or text)</option>
            <option v-for="entry in candidates.slice(0, 100)" :key="entry.id" :value="String(entry.id)">
                {{ entry.path }} {{ entry.kind === "file" && entry.data?.size === 0 ? "(existing empty file)" : "" }}
            </option>
        </select>
        <p v-if="candidates.length > 100">
            Only the first 100 candidates are selectable; resolve the ambiguous capture.
        </p>
        <p v-if="!candidates.length">No original-name notes captured. Missing notes are not an existing empty file.</p>
        <p v-if="working" role="status">Reading or downloading captured notes.</p>
        <template v-if="draft && state">
            <label for="draft-model-notes" class="block">Notes text (2048 UTF-8 bytes maximum)</label>
            <textarea
                id="draft-model-notes"
                v-model="text"
                :disabled="busy || working"
                rows="8"
                class="w-full rounded-md border border-default p-2"
            />
            <p>
                {{
                    state.exists
                        ? "Notes file exists in this RAM draft."
                        : "Notes file is absent until explicitly applied."
                }}
            </p>
            <p v-if="pending">Unapplied notes text blocks export and model undo/redo.</p>
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="busy || working || (!pending && state.exists)" @click="command('apply')"
                    >Apply notes to RAM draft</UButton
                >
                <UButton v-if="pending" :disabled="busy || working" @click="text = state.text"
                    >Discard unapplied notes text</UButton
                >
                <UButton :disabled="busy || working || pending || !state.undoSteps" @click="command('undo')"
                    >Undo notes command</UButton
                >
                <UButton :disabled="busy || working || pending || !state.redoSteps" @click="command('redo')"
                    >Redo notes command</UButton
                >
                <UButton :disabled="busy || working" @click="command('reset')">Reset notes to original</UButton>
            </div>
            <p>{{ state.undoSteps }} notes undo steps; {{ state.redoSteps }} redo steps; maximum 100.</p>
            <p v-if="state.discardedUndoSteps">
                History limit: {{ state.discardedUndoSteps }} oldest notes step(s) discarded.
            </p>
            <p v-if="selection" class="break-all" aria-label="Notes bundle association">
                Reviewed bundle association: {{ association }}
            </p>
        </template>
        <div class="flex flex-wrap gap-2">
            <UButton v-if="source?.data" :disabled="busy || working" @click="downloadSource"
                >Download original notes bytes</UButton
            >
            <UButton v-if="choice" :disabled="busy || working" @click="clear">Clear notes draft and selection</UButton>
        </div>
        <p v-if="status" role="status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
