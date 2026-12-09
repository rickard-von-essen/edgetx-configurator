<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { createModelDraft } from "./modelDraft";
import type { DraftGuardState, DraftState, ModelDraft } from "./modelDraft";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { readBlobBytes } from "../../services/storage/snapshot";
import { NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import ModelNameExport from "./ModelNameExport.vue";

const props = defineProps<{ workspace: RawWorkspace; file: WorkspaceFile; profileId: string; busy: boolean }>();
const emit = defineEmits<{
    guard: [value: DraftGuardState | undefined];
    close: [];
    requestDiscard: [label: string, action: () => void];
    busy: [value: boolean];
}>();
const draft = shallowRef<ModelDraft>();
const state = shallowRef<DraftState>();
const input = ref("");
const originalName = ref("");
const loading = ref(false);
const errorMessage = ref("");
const status = ref("");
let controller: AbortController | undefined;
let generation = 0;
const currentName = computed(() => {
    if (!draft.value || !state.value) return "";
    const field = draft.value.field(["header", "name"]);
    if (field.kind !== "text") throw new Error("The qualified model-name field is not text.");
    return field.value;
});
const pendingInput = computed(() => Boolean(draft.value && input.value !== currentName.value));
const dirty = computed(() => Boolean(state.value?.dirty || pendingInput.value));
const byteReview = computed(() => {
    const span = state.value?.file.changedSpan;
    if (!span || !draft.value) return undefined;
    return {
        before: new TextDecoder().decode(draft.value.originalBytes().slice(span.originalStart, span.originalEnd)),
        after: new TextDecoder().decode(draft.value.draftBytes().slice(span.draftStart, span.draftEnd)),
    };
});
watch(
    [dirty, draft],
    () => emit("guard", draft.value ? { dirty: dirty.value, discard: () => emit("close") } : undefined),
    { flush: "sync" },
);
watch(
    [() => props.file, () => props.profileId],
    async () => {
        const current = ++generation;
        controller?.abort();
        const abort = new AbortController();
        controller = abort;
        draft.value = undefined;
        state.value = undefined;
        loading.value = true;
        errorMessage.value = "";
        status.value = "";
        try {
            const file = props.file;
            const profileId = props.profileId;
            if (!file.data || file.diagnostics.length || file.data.size > NATIVE_YAML_LIMITS.bytes) {
                throw new Error("Complete, unambiguous captured model bytes within the codec limit are required.");
            }
            const bytes = await readBlobBytes(file.data, abort.signal);
            if (current !== generation || abort.signal.aborted) return;
            const prepared = createModelDraft(new Uint8Array(bytes), { profileId, historyLimit: 100 });
            draft.value = prepared;
            state.value = prepared.state();
            input.value = currentName.value;
            originalName.value = currentName.value;
            status.value = "Clean RAM draft. Original workspace bytes and backups remain unchanged.";
        } catch (error) {
            if (current === generation && !abort.signal.aborted) {
                errorMessage.value = error instanceof Error ? error.message : "The model draft could not be prepared.";
            }
        } finally {
            if (current === generation) {
                controller = undefined;
                loading.value = false;
            }
        }
    },
    { immediate: true },
);
onBeforeUnmount(() => {
    generation++;
    controller?.abort();
    emit("guard", undefined);
    emit("busy", false);
});
function sync(message: string) {
    if (!draft.value) return;
    state.value = draft.value.state();
    input.value = currentName.value;
    errorMessage.value = "";
    status.value = message;
}
function apply() {
    if (props.busy || !draft.value) return;
    try {
        draft.value.apply([{ path: ["header", "name"], value: input.value }]);
        sync("Name command validated and applied to the RAM draft only.");
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "The draft command was rejected.";
        status.value = "Command rejected. The last valid draft and its undo/redo history are unchanged.";
    }
}
function undo() {
    if (!props.busy && !pendingInput.value && draft.value) {
        draft.value.undo();
        sync("Undid a RAM draft command. This does not undo a filesystem or hardware write.");
    }
}
function redo() {
    if (!props.busy && !pendingInput.value && draft.value) {
        draft.value.redo();
        sync("Redid a validated RAM draft command.");
    }
}
function reset() {
    if (props.busy || !draft.value) return;
    draft.value.reset();
    sync("Draft reset byte-for-byte to the immutable original. Undo/redo history and unapplied text were cleared.");
}
</script>

<template>
    <section aria-labelledby="model-draft-heading" class="space-y-3 rounded-md border border-default p-3">
        <h6 id="model-draft-heading" class="font-semibold">RAM-only model-name draft</h6>
        <p>
            One draft, explicit Pocket context, {{ POCKET_2_12_4.modelNameLength }} supported monochrome characters
            maximum. Invalid input is rejected, never truncated. Only the existing name scalar can change here. Reviewed
            native export is separate. Source writes, backup replacement and radio apply remain disabled.
        </p>
        <p v-if="loading" role="status">Preparing a verification-only draft from captured bytes.</p>
        <template v-if="draft && state">
            <label for="draft-model-name" class="block font-medium">Draft model name</label>
            <input
                id="draft-model-name"
                v-model="input"
                :disabled="busy"
                class="w-full rounded-md border border-default p-2"
            />
            <p aria-label="Model draft state">{{ dirty ? "Unsaved RAM draft / unapplied text" : "Clean RAM draft" }}</p>
            <p v-if="pendingInput">
                Text is not applied. Apply a valid name or discard this text before using undo/redo.
            </p>
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="busy || !pendingInput" @click="apply">Apply name to RAM draft</UButton>
                <UButton
                    v-if="pendingInput"
                    :disabled="busy"
                    @click="sync('Unapplied text discarded; the last valid draft is unchanged.')"
                    >Discard unapplied text</UButton
                >
                <UButton :disabled="busy || pendingInput || !state.undoSteps" @click="undo">Undo draft command</UButton>
                <UButton :disabled="busy || pendingInput || !state.redoSteps" @click="redo">Redo draft command</UButton>
                <UButton :disabled="busy" @click="reset">Reset draft to original</UButton>
            </div>
            <p>
                {{ state.undoSteps }} undo steps; {{ state.redoSteps }} redo steps. At most 100 undo steps are retained.
            </p>
            <p v-if="state.discardedUndoSteps" role="status">
                History limit: {{ state.discardedUndoSteps }} oldest undo step(s) discarded. Reset to the original
                remains available.
            </p>
            <p>
                Reset clears history. Leaving a model/profile/view/workspace requires review when a draft or unapplied
                text would be discarded. Reload/close warnings depend on browser support; drafts are not persisted.
            </p>
            <table aria-label="Draft semantic changes" class="w-full text-left text-sm">
                <thead>
                    <tr>
                        <th scope="col">Native path</th>
                        <th scope="col">Original</th>
                        <th scope="col">Draft</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="change in state.changes" :key="JSON.stringify(change.path)">
                        <th scope="row">{{ JSON.stringify(change.path) }}</th>
                        <td>{{ change.before.value }}</td>
                        <td>{{ change.after.value }}</td>
                    </tr>
                </tbody>
            </table>
            <p v-if="!state.changes.length">No semantic changes to the original.</p>
            <section aria-label="Draft file review" class="space-y-1">
                <p class="break-all">
                    {{ file.path }}: {{ state.file.originalBytes }} original bytes / {{ state.file.draftBytes }} draft
                    bytes.
                </p>
                <template v-if="state.file.changedSpan && byteReview">
                    <p>
                        Enclosing changed byte span (zero-based, end-exclusive): original
                        {{ state.file.changedSpan.originalStart }}..{{ state.file.changedSpan.originalEnd }}, draft
                        {{ state.file.changedSpan.draftStart }}..{{ state.file.changedSpan.draftEnd }}.
                    </p>
                    <p>
                        Original scalar token: <code>{{ byteReview.before }}</code>
                    </p>
                    <p>
                        Draft scalar token: <code>{{ byteReview.after }}</code>
                    </p>
                </template>
                <p v-else>Draft bytes are identical to the captured original.</p>
            </section>
            <ModelNameExport
                :workspace="workspace"
                :file="file"
                :profile-id="profileId"
                :original-name="originalName"
                :applied-name="currentName"
                :revision="state.revision"
                :pending-input="pendingInput"
                :busy="busy"
                @busy="emit('busy', $event)"
            />
        </template>
        <UButton :disabled="busy" @click="emit('requestDiscard', 'close this model draft', () => emit('close'))"
            >Close model draft</UButton
        >
        <p v-if="status" role="status" aria-label="Model draft status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
