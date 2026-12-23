<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { createModelLifecycle, inspectLifecycleImport } from "./modelLifecycle";
import type { LifecycleState, ModelLifecycle, PreparedLifecycleExport } from "./modelLifecycle";
import ModelDraftPanel from "./ModelDraftPanel.vue";
import ModelInputLinesPanel from "./ModelInputLinesPanel.vue";
import type { InputLinePlan } from "./modelInputLines";
import ModelInputCurvesPanel from "./ModelInputCurvesPanel.vue";
import type { InputCurvePlan } from "./modelInputCurves";
import ModelInputInsertionPanel from "./ModelInputInsertionPanel.vue";
import type { InputInsertionPlan } from "./modelInputInsertion";
import ModelMixesPanel from "./ModelMixesPanel.vue";
import type { MixPlan } from "./modelMixes";
import ModelMixWorkbenchPanel from "./ModelMixWorkbenchPanel.vue";
import ModelOutputsWorkbenchPanel from "./ModelOutputsWorkbenchPanel.vue";
import type { MixWorkbenchPlan } from "./modelMixWorkbench";
import type { ModelOutputsEditorSnapshot, ModelOutputsPlan } from "./modelOutputs";
import ModelNotesEditor from "./ModelNotesEditor.vue";
import type { DraftGuardState } from "./modelDraft";
import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import type { NotesEditorReview, NotesSelection } from "./notesDraft";
import type { RawWorkspace } from "../workspaces/workspace";
import { downloadOriginal } from "../../services/storage/browser";
import { notesBundlePath } from "./modelNotes";
import { checkedCompanionNotesPath } from "../companion/document";

const props = defineProps<{ workspace: RawWorkspace; busy: boolean }>();
const emit = defineEmits<{
    guard: [value: DraftGuardState | undefined];
    busy: [value: boolean];
    requestDiscard: [label: string, action: () => void, discard?: () => void];
}>();
const profileId = ref("");
const draft = shallowRef<ModelLifecycle>();
const state = shallowRef<LifecycleState>();
const selectedId = ref<number>();
const editorId = ref<number>();
const editorMode = ref<
    "scalar" | "input-lines" | "input-curves" | "input-insertions" | "mixes" | "mix-workbench" | "outputs"
>("scalar");
const leafGuard = shallowRef<DraftGuardState>();
const leafBusy = ref(false);
const outputsSnapshot = shallowRef<ModelOutputsEditorSnapshot>();
const outputsReviewed = ref(false);
const operationNotesBusy = ref(false);
const includeNotes = ref(false);
const operationNotes = shallowRef<NotesEditorReview>();
const working = ref(false);
const operation = ref("");
const slot = ref("");
const name = ref("");
const replacementId = ref("");
const importFile = shallowRef<File>();
const importPreview = shallowRef<Awaited<ReturnType<typeof inspectLifecycleImport>>>();
const importRevision = ref(0);
const reviewed = ref(false);
const exportReviewed = ref(false);
const offlineAccepted = ref(false);
const output = shallowRef<PreparedLifecycleExport>();
const errorMessage = ref("");
const status = ref("");
let controller: AbortController | undefined;
let generation = 0;
let disposed = false;
const selected = computed(() => state.value?.models.find((model) => model.id === selectedId.value));
const editor = computed(() => state.value?.models.find((model) => model.id === editorId.value));
const activeSlot = computed(() => state.value?.models.find((model) => model.id === state.value?.activeId)?.slot);
const operationNotesPath = computed(() => {
    if (!state.value || !operationNotes.value?.selection) return { error: "Select and apply supported notes first." };
    const originalName = operation.value === "duplicate" ? selected.value?.name : importPreview.value?.name;
    if (originalName === undefined) return { error: "Select a qualified source model." };
    try {
        const path = checkedCompanionNotesPath(
            state.value.workspace,
            notesBundlePath(state.value.workspace, originalName, name.value, operationNotes.value.selection),
        );
        if (state.value.workspace.entries.some((entry) => entry.path === path))
            throw new Error(
                "Notes copy target already exists; retain the original and choose an unoccupied association.",
            );
        return { path };
    } catch (error) {
        return { error: error instanceof Error ? error.message : "Notes association cannot be reviewed." };
    }
});
const pending = computed(() => Boolean(operation.value || leafGuard.value?.dirty));
const dirty = computed(() => Boolean(state.value?.dirty || pending.value));
const disabled = computed(() => props.busy || working.value || leafBusy.value || operationNotesBusy.value);
const canExport = computed(
    () =>
        draft.value &&
        !disabled.value &&
        !pending.value &&
        editorId.value === undefined &&
        exportReviewed.value &&
        offlineAccepted.value,
);

watch(
    [working, leafBusy, operationNotesBusy],
    () => emit("busy", working.value || leafBusy.value || operationNotesBusy.value),
    { flush: "sync" },
);
watch([dirty, draft], () => emit("guard", draft.value ? { dirty: dirty.value, discard: discardAll } : undefined), {
    flush: "sync",
});
function invalidate() {
    generation++;
    controller?.abort();
    if (output.value || working.value)
        status.value =
            "Collection review changed. Prepared bytes released; any browser download already requested is outside the app's control.";
    output.value = undefined;
}
watch(
    [operation, slot, name, replacementId, importFile, selectedId, includeNotes, operationNotes],
    () => {
        invalidate();
        reviewed.value = false;
        exportReviewed.value = false;
        offlineAccepted.value = false;
    },
    { flush: "sync" },
);
watch([exportReviewed, offlineAccepted], invalidate, { flush: "sync" });
watch(
    operation,
    () => {
        includeNotes.value = false;
        operationNotes.value = undefined;
    },
    { flush: "sync" },
);
watch(
    state,
    () => {
        invalidate();
        exportReviewed.value = false;
        offlineAccepted.value = false;
    },
    { flush: "sync" },
);
watch(
    [() => props.workspace, profileId],
    async () => {
        invalidate();
        draft.value = undefined;
        state.value = undefined;
        editorId.value = undefined;
        leafGuard.value = undefined;
        outputsSnapshot.value = undefined;
        outputsReviewed.value = false;
        discardOperation();
        errorMessage.value = "";
        if (!profileId.value) return;
        const current = ++generation;
        const abort = new AbortController();
        controller = abort;
        working.value = true;
        try {
            const engine = await createModelLifecycle(props.workspace, profileId.value, abort.signal);
            if (disposed || current !== generation || abort.signal.aborted) return;
            draft.value = engine;
            state.value = engine.state();
            selectedId.value = state.value.activeId;
            status.value =
                "Qualified Pocket 60-slot collection in RAM. Original archive and physical radio remain unchanged.";
        } catch (error) {
            if (!disposed && current === generation && !abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Collection qualification failed.";
        } finally {
            if (controller === abort) {
                controller = undefined;
                if (!disposed) working.value = false;
            }
        }
    },
    { immediate: true },
);
onBeforeUnmount(() => {
    disposed = true;
    invalidate();
    emit("guard", undefined);
    emit("busy", false);
});
function guarded(label: string, action: () => void) {
    if (disabled.value) return;
    if (pending.value)
        emit("requestDiscard", label, action, () => {
            closeEditor();
            discardOperation();
        });
    else action();
}
function changeProfile(event: Event) {
    if (!(event.target instanceof HTMLSelectElement) || disabled.value) return;
    const next = event.target.value;
    event.target.value = profileId.value;
    if (next === profileId.value) return;
    const action = () => {
        discardAll();
        profileId.value = next;
    };
    if (dirty.value) emit("requestDiscard", "change lifecycle profile", action);
    else action();
}
function closeEditor() {
    editorId.value = undefined;
    editorMode.value = "scalar";
    leafGuard.value = undefined;
    outputsSnapshot.value = undefined;
    outputsReviewed.value = false;
}
function discardOperation() {
    operation.value = "";
    includeNotes.value = false;
    operationNotes.value = undefined;
    slot.value = "";
    name.value = "";
    replacementId.value = "";
    importFile.value = undefined;
    importPreview.value = undefined;
    importRevision.value++;
}
function discardAll() {
    controller?.abort();
    closeEditor();
    draft.value?.reset();
    state.value = draft.value?.state();
    discardOperation();
}
function selectModel(id: number) {
    if (id === selectedId.value) return;
    guarded("change collection model", () => {
        closeEditor();
        discardOperation();
        selectedId.value = id;
    });
}
function history(action: "undo" | "redo" | "reset") {
    if (disabled.value || pending.value) return;
    closeEditor();
    draft.value?.[action]();
    state.value = draft.value?.state();
    if (!selected.value) selectedId.value = state.value?.activeId;
    status.value = "Collection history changed in RAM only; no filesystem action was undone.";
}
async function chooseImport(event: Event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || disabled.value) return;
    const files = input.files;
    if (!files || files.length !== 1) {
        importFile.value = undefined;
        importPreview.value = undefined;
        errorMessage.value = "Choose exactly one native model YAML file.";
        return;
    }
    importFile.value = files[0];
    importPreview.value = undefined;
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    working.value = true;
    errorMessage.value = "";
    try {
        if (!importFile.value || !/\.yml$/iu.test(importFile.value.name))
            throw new Error("Select one native .yml model for qualification.");
        const preview = await inspectLifecycleImport(importFile.value, profileId.value, abort.signal);
        if (disposed || current !== generation || abort.signal.aborted) return;
        importPreview.value = preview;
        status.value =
            "Incoming model captured and qualified for review only; RF compatibility and physical-radio identity remain unverified.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Import preview cancelled; no model was added."
            : "Import preview rejected; the collection is unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Import preview failed.";
    } finally {
        if (controller === abort) {
            controller = undefined;
            if (!disposed) working.value = false;
        }
    }
}
async function runCommand(
    action: (engine: ModelLifecycle, signal: AbortSignal) => Promise<boolean>,
    closeLeaf = false,
    outputsCommand = false,
) {
    if (
        !draft.value ||
        disabled.value ||
        (editorId.value !== undefined && editorMode.value === "outputs" && !outputsCommand)
    )
        return;
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    working.value = true;
    errorMessage.value = "";
    output.value = undefined;
    try {
        const changed = await action(draft.value, abort.signal);
        if (disposed || current !== generation || abort.signal.aborted) return;
        if (closeLeaf) closeEditor();
        state.value = draft.value.state();
        discardOperation();
        if (!selected.value) selectedId.value = state.value.activeId;
        status.value = changed
            ? "Reviewed collection command applied in RAM only. Export/download remain separate; notes/assets and RF identities are retained."
            : "No-op command; collection history is unchanged.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Collection operation cancelled; no saved output is confirmed."
            : "Command rejected; the valid collection and history are unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Collection command failed.";
    } finally {
        if (controller === abort) {
            controller = undefined;
            if (!disposed) working.value = false;
        }
    }
}
async function applyOperation() {
    if (!reviewed.value || !operation.value || editorId.value !== undefined) return;
    const op = operation.value;
    const id = selected.value?.id;
    const target = /^(0|[1-9]\d*)$/u.test(slot.value) ? Number(slot.value) : NaN;
    const replacement = /^(0|[1-9]\d*)$/u.test(replacementId.value) ? Number(replacementId.value) : undefined;
    const incoming = importPreview.value;
    const modelName = name.value;
    const notes = includeNotes.value ? operationNotes.value?.selection : undefined;
    if (includeNotes.value && (!notes || operationNotes.value?.pending || operationNotesPath.value.error)) {
        errorMessage.value = "Select and apply supported notes before reviewing this association copy.";
        return;
    }
    await runCommand(async (engine, signal) => {
        const options = { name: modelName, notes, reviewed: true, signal };
        if (op === "create") return engine.create(target, options);
        if (op === "import") {
            if (!incoming) throw new Error("Select one native .yml model for qualification; no backup/ETX conversion.");
            return engine.importModel(incoming.blob, target, options);
        }
        if (id === undefined) throw new Error("Select a collection model.");
        if (op === "duplicate") return engine.duplicate(id, target, options);
        if (op === "move") return engine.move(id, target, options);
        if (op === "delete") return engine.remove(id, replacement, options);
        if (op === "active") return engine.setActive(id, options);
        throw new Error("Select a supported lifecycle command.");
    });
}
async function commitModel(value: { name: string; edits: readonly NativeEdit[]; notes: NotesSelection | undefined }) {
    const id = editorId.value;
    if (id === undefined) return;
    await runCommand((engine, signal) => engine.edit(id, { ...value, reviewed: true, signal }), true);
}
async function commitInputLines(value: { plan: InputLinePlan }) {
    const id = editorId.value;
    if (id === undefined) return;
    await runCommand((engine, signal) => engine.editInputLines(id, { ...value, reviewed: true, signal }), true);
}
async function commitInputCurves(value: { plan: InputCurvePlan }) {
    const id = editorId.value;
    if (id === undefined) return;
    await runCommand((engine, signal) => engine.editInputCurves(id, { ...value, reviewed: true, signal }), true);
}
async function commitInputInsertions(value: { plan: InputInsertionPlan }) {
    const id = editorId.value;
    if (id === undefined) return;
    await runCommand((engine, signal) => engine.insertInputLines(id, { ...value, reviewed: true, signal }), true);
}
async function commitMixes(value: { plan: MixPlan }) {
    const id = editorId.value;
    if (id === undefined) return;
    await runCommand((engine, signal) => engine.editMixes(id, { ...value, reviewed: true, signal }), true);
}
async function commitMixWorkbench(value: { plan: MixWorkbenchPlan }) {
    const id = editorId.value;
    if (id === undefined) return;
    await runCommand((engine, signal) => engine.editMixWorkbench(id, { ...value, reviewed: true, signal }), true);
}
async function commitOutputs(plan: ModelOutputsPlan) {
    const id = editorId.value;
    if (
        disabled.value ||
        id === undefined ||
        editorMode.value !== "outputs" ||
        selectedId.value !== id ||
        !editor.value ||
        profileId.value !== POCKET_2_12_4.id ||
        !outputsSnapshot.value?.state?.qualified ||
        outputsSnapshot.value.pending ||
        outputsSnapshot.value.plan !== plan ||
        !outputsReviewed.value
    )
        return;
    await runCommand((engine, signal) => engine.editOutputs(id, { plan, reviewed: true, signal }), true, true);
}
async function prepare() {
    if (!canExport.value || !draft.value) return;
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    working.value = true;
    errorMessage.value = "";
    try {
        const prepared = await draft.value.prepareExport({
            reviewed: true,
            offlineAcknowledged: true,
            signal: abort.signal,
        });
        if (disposed || current !== generation || abort.signal.aborted) return;
        output.value = prepared;
        status.value = "Native collection archive prepared and hashed in RAM, not saved. Draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Collection export cancelled. No saved output is confirmed."
            : "Collection export failed; originals and draft are unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Collection export failed.";
    } finally {
        if (controller === abort) {
            controller = undefined;
            if (!disposed) working.value = false;
        }
    }
}
async function download() {
    if (!canExport.value || !output.value || output.value.revision !== state.value?.revision) return;
    const prepared = output.value;
    const current = generation;
    working.value = true;
    errorMessage.value = "";
    try {
        await downloadOriginal({
            name: prepared.filename,
            size: prepared.blob.size,
            type: prepared.blob.type,
            async getBlob() {
                if (disposed || current !== generation)
                    throw new Error("Collection export review changed before download.");
                return prepared.blob;
            },
        });
        if (!disposed && current === generation)
            status.value =
                "Native collection download requested. Saving, destination and filename are unconfirmed; keep it in a new empty offline folder without overwrites. The draft remains unsaved.";
    } catch (error) {
        if (!disposed && current === generation)
            errorMessage.value =
                error instanceof Error ? error.message : "Collection download failed; no save is confirmed.";
    } finally {
        if (!disposed) working.value = false;
    }
}
</script>

<template>
    <section aria-labelledby="model-lifecycle-heading" class="space-y-3 rounded-md border border-default p-3">
        <h4 id="model-lifecycle-heading" class="font-semibold">Pocket model lifecycle</h4>
        <p>
            Existing verified native ETX only; 60 numbered slots 0..59. No labels, occupied-slot swaps, automatic
            receiver-ID changes, radio binding or source writes. All commands are reversible RAM drafts; native export
            and download are separate.
        </p>
        <label for="lifecycle-profile" class="block">Explicit lifecycle context</label>
        <select id="lifecycle-profile" :value="profileId" :disabled="disabled" @change="changeProfile">
            <option value="">Unverified / disabled</option>
            <option :value="POCKET_2_12_4.id">Pocket ELRS / EdgeTX v2.12.4</option>
        </select>
        <p v-if="working" role="status">Collection operation in progress.</p>
        <UButton v-if="working" @click="controller?.abort()">Cancel collection operation</UButton>
        <template v-if="state && draft">
            <p aria-label="Collection draft state">
                {{ dirty ? "Unsaved collection / unapplied operation or model text" : "Clean collection" }}
            </p>
            <p>
                Active native slot: {{ activeSlot }}. Moving the active model follows its stable identity. Only
                RADIO/radio.yml currModel and its CRC may change; calibration, registration and currModelFilename remain
                untouched.
            </p>
            <table aria-label="Collection models" class="w-full text-left">
                <thead>
                    <tr>
                        <th>Slot</th>
                        <th>Name</th>
                        <th>Native path</th>
                        <th>Active</th>
                        <th>Action</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="model in state.models" :key="model.id">
                        <td>{{ model.slot }}</td>
                        <td>{{ model.name }}</td>
                        <td>{{ model.file.path }}</td>
                        <td>{{ model.id === state.activeId ? "Active" : "" }}</td>
                        <td>
                            <UButton
                                :disabled="disabled"
                                :aria-label="`Select collection slot ${model.slot}`"
                                :aria-pressed="selectedId === model.id"
                                @click="selectModel(model.id)"
                                >Select</UButton
                            >
                        </td>
                    </tr>
                </tbody>
            </table>
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="disabled || pending || !state.undoSteps" @click="history('undo')"
                    >Undo collection command</UButton
                >
                <UButton :disabled="disabled || pending || !state.redoSteps" @click="history('redo')"
                    >Redo collection command</UButton
                >
                <UButton
                    :disabled="disabled"
                    @click="
                        !disabled && emit('requestDiscard', 'reset the collection and all unapplied text', discardAll)
                    "
                    >Reset collection to original</UButton
                >
                <template v-if="editorMode !== 'outputs'">
                    <UButton
                        :disabled="disabled || !selected || Boolean(operation)"
                        @click="
                            guarded('open collection model editor', () => {
                                editorId = selectedId;
                                editorMode = 'scalar';
                            })
                        "
                        >Edit selected collection model</UButton
                    >
                    <UButton
                        :disabled="disabled || !selected || Boolean(operation)"
                        @click="
                            guarded('open collection Inputs line editor', () => {
                                editorId = selectedId;
                                editorMode = 'input-lines';
                            })
                        "
                        >Edit selected collection Inputs lines</UButton
                    >
                    <UButton
                        :disabled="disabled || !selected || Boolean(operation)"
                        @click="
                            guarded('open collection Inputs curve editor', () => {
                                editorId = selectedId;
                                editorMode = 'input-curves';
                            })
                        "
                        >Edit selected collection Inputs curves</UButton
                    >
                    <UButton
                        :disabled="disabled || !selected || Boolean(operation)"
                        @click="
                            guarded('open collection Inputs insertion editor', () => {
                                editorId = selectedId;
                                editorMode = 'input-insertions';
                            })
                        "
                        >Insert lines in selected collection Inputs</UButton
                    >
                    <UButton
                        :disabled="disabled || !selected || Boolean(operation)"
                        @click="
                            guarded('open collection Mixes editor', () => {
                                editorId = selectedId;
                                editorMode = 'mixes';
                            })
                        "
                        >Edit selected collection Mixes</UButton
                    >
                    <UButton
                        :disabled="disabled || !selected || Boolean(operation)"
                        @click="
                            guarded('open collection Mixes workbench', () => {
                                editorId = selectedId;
                                editorMode = 'mix-workbench';
                            })
                        "
                        >Edit selected collection Mixes workbench</UButton
                    >
                    <UButton
                        :disabled="disabled || !selected || Boolean(operation)"
                        @click="
                            guarded('open collection Outputs RAM', () => {
                                editorId = selectedId;
                                editorMode = 'outputs';
                            })
                        "
                        >Edit selected collection Outputs RAM</UButton
                    >
                </template>
            </div>
            <p>
                {{ state.undoSteps }} undo / {{ state.redoSteps }} redo; at most 100 steps.
                {{ state.discardedUndoSteps }} oldest step(s) discarded. Reset always restores the captured original.
            </p>
            <ModelDraftPanel
                v-if="editor && editorMode === 'scalar'"
                :key="editor.id"
                :workspace="state.workspace"
                :file="editor.file"
                :profile-id="profileId"
                :busy="disabled"
                collection-mode
                @guard="leafGuard = $event"
                @busy="leafBusy = $event"
                @close="closeEditor"
                @request-discard="(label, action) => guarded(label, action)"
                @commit="commitModel"
            />
            <ModelInputLinesPanel
                v-else-if="editor && editorMode === 'input-lines'"
                :key="editor.id"
                :workspace="state.workspace"
                :file="editor.file"
                :profile-id="profileId"
                :busy="disabled"
                collection-mode
                @guard="leafGuard = $event"
                @busy="leafBusy = $event"
                @close="closeEditor"
                @request-discard="(label, action) => guarded(label, action)"
                @commit="commitInputLines"
            />
            <ModelInputCurvesPanel
                v-else-if="editor && editorMode === 'input-curves'"
                :key="editor.id"
                :workspace="state.workspace"
                :file="editor.file"
                :profile-id="profileId"
                :busy="disabled"
                collection-mode
                @guard="leafGuard = $event"
                @busy="leafBusy = $event"
                @close="closeEditor"
                @request-discard="(label, action) => guarded(label, action)"
                @commit="commitInputCurves"
            />
            <ModelInputInsertionPanel
                v-else-if="editor && editorMode === 'input-insertions'"
                :key="editor.id"
                :workspace="state.workspace"
                :file="editor.file"
                :profile-id="profileId"
                :busy="disabled"
                collection-mode
                @guard="leafGuard = $event"
                @busy="leafBusy = $event"
                @close="closeEditor"
                @request-discard="(label, action) => guarded(label, action)"
                @commit="commitInputInsertions"
            />
            <ModelMixesPanel
                v-else-if="editor && editorMode === 'mixes'"
                :key="editor.id"
                :workspace="state.workspace"
                :file="editor.file"
                :profile-id="profileId"
                :busy="disabled"
                collection-mode
                @guard="leafGuard = $event"
                @busy="leafBusy = $event"
                @close="closeEditor"
                @request-discard="(label, action) => guarded(label, action)"
                @commit="commitMixes"
            />
            <ModelMixWorkbenchPanel
                v-else-if="editor && editorMode === 'mix-workbench'"
                :key="editor.id"
                :workspace="state.workspace"
                :file="editor.file"
                :profile-id="profileId"
                :busy="disabled"
                collection-mode
                @guard="leafGuard = $event"
                @busy="leafBusy = $event"
                @close="closeEditor"
                @request-discard="(label, action) => guarded(label, action)"
                @commit="commitMixWorkbench"
            />
            <ModelOutputsWorkbenchPanel
                v-else-if="editor && editorMode === 'outputs'"
                :key="editor.id"
                :workspace="state.workspace"
                :file="editor.file"
                :profile-id="profileId || undefined"
                :busy="disabled"
                collection-mode
                @guard="leafGuard = $event"
                @busy="leafBusy = $event"
                @close="closeEditor"
                @request-discard="(label, action) => guarded(label, action)"
                @change="outputsSnapshot = $event"
                @review="outputsReviewed = $event"
                @commit="commitOutputs"
            />
            <section v-else aria-label="Collection operation" class="space-y-2">
                <label for="lifecycle-operation" class="block">Lifecycle command</label>
                <select id="lifecycle-operation" v-model="operation" :disabled="disabled">
                    <option value="">No pending command</option>
                    <option value="create">Create verified default</option>
                    <option value="duplicate">Duplicate selected model</option>
                    <option value="import">Copy/import qualified native model</option>
                    <option value="move">Move selected to empty slot</option>
                    <option value="delete">Delete selected membership</option>
                    <option value="active">Set selected active</option>
                </select>
                <template v-if="['create', 'duplicate', 'import', 'move'].includes(operation)">
                    <label for="lifecycle-slot" class="block">Explicit empty target slot (0..59)</label>
                    <input id="lifecycle-slot" v-model="slot" :disabled="disabled" />
                </template>
                <template v-if="['create', 'duplicate', 'import'].includes(operation)">
                    <label for="lifecycle-name" class="block"
                        >Reviewed model name (10 supported ASCII characters maximum)</label
                    >
                    <input id="lifecycle-name" v-model="name" :disabled="disabled" />
                    <p v-if="operation === 'create'">
                        Actual Companion 2.12.4 Add model / cancelled wizard default: four AETR inputs/mixes; RF/modules
                        and receiver IDs omitted. Requires templateSetup 21. No Trainer fallback or RF settings are
                        invented.
                    </p>
                    <p v-else>
                        Copied RF/module and receiver IDs remain exact. Potential conflicts and unknown
                        protocol/hardware identity require review; no rebinding.
                    </p>
                </template>
                <template v-if="operation === 'import'">
                    <label for="lifecycle-import" class="block">One native model .yml (maximum 1 MiB)</label>
                    <input
                        id="lifecycle-import"
                        :key="importRevision"
                        type="file"
                        accept=".yml"
                        :disabled="disabled"
                        @change="chooseImport"
                    />
                    <section v-if="importPreview" aria-label="Incoming model review">
                        <p>Captured incoming name: {{ importPreview.name }}. SHA-256: {{ importPreview.sha256 }}.</p>
                        <ul>
                            <li v-for="warning in importPreview.rf" :key="warning">{{ warning }}</li>
                        </ul>
                        <p>
                            All incoming RF/receiver IDs remain unchanged. Equal copied IDs may conflict with existing
                            models; absence/unknown fields cannot prove no conflict.
                        </p>
                    </section>
                </template>
                <template v-if="operation === 'delete'">
                    <p>
                        Delete model membership only, retain all notes and opaque assets. Last-model deletion is
                        blocked.
                    </p>
                    <label for="lifecycle-replacement" class="block"
                        >Explicit replacement when deleting active model</label
                    >
                    <select id="lifecycle-replacement" v-model="replacementId" :disabled="disabled">
                        <option value="">No replacement selected</option>
                        <option
                            v-for="model in state.models.filter((item) => item.id !== selectedId)"
                            :key="model.id"
                            :value="String(model.id)"
                        >
                            Slot {{ model.slot }}: {{ model.name }}
                        </option>
                    </select>
                </template>
                <section
                    v-if="operation === 'duplicate' || (operation === 'import' && importPreview)"
                    aria-label="Lifecycle notes association"
                    class="space-y-2"
                >
                    <label class="block"
                        ><input
                            id="lifecycle-include-notes"
                            v-model="includeNotes"
                            type="checkbox"
                            :disabled="disabled"
                        />
                        Include explicitly selected/applied notes association copy; retain original notes.</label
                    >
                    <ModelNotesEditor
                        v-if="includeNotes"
                        :key="operation"
                        :workspace="state.workspace"
                        :original-name="
                            operation === 'duplicate' ? (selected?.name ?? '') : (importPreview?.name ?? '')
                        "
                        :applied-name="name"
                        :busy="disabled"
                        :reset-revision="importRevision"
                        @change="operationNotes = $event"
                        @busy="operationNotesBusy = $event"
                    />
                    <p v-if="includeNotes">
                        Native Companion copy target: {{ operationNotesPath.path ?? operationNotesPath.error }}.
                        Existing notes/assets are retained.
                    </p>
                </section>
                <label v-if="operation" class="block"
                    ><input id="lifecycle-reviewed" v-model="reviewed" type="checkbox" :disabled="disabled" /> I
                    reviewed this operation, active-slot implications, unchanged RF identities/potential conflicts and
                    retained notes/assets.</label
                >
                <UButton
                    :disabled="
                        disabled ||
                        !operation ||
                        !reviewed ||
                        (operation === 'import' && !importPreview) ||
                        (includeNotes &&
                            (!operationNotes?.selection || operationNotes.pending || Boolean(operationNotesPath.error)))
                    "
                    @click="applyOperation"
                    >Apply reviewed lifecycle command</UButton
                >
                <UButton :disabled="disabled || !operation" @click="discardOperation"
                    >Discard pending lifecycle command</UButton
                >
            </section>
            <ul aria-label="Collection RF and notes warnings">
                <li v-for="warning in state.warnings" :key="warning">{{ warning }}</li>
            </ul>
            <section v-if="editorMode !== 'outputs'" aria-label="Collection native export" class="space-y-2">
                <h5 class="font-semibold">Reviewed native collection export</h5>
                <p>
                    Changed model membership/name/timers/qualified Inputs/Mixes/Outputs and optional notes are rebuilt
                    from immutable captured bytes. Unknown member bytes and empty directories are retained; ZIP
                    metadata/compression may change. No-op returns the exact original archive. Generation/download never
                    clears the draft or confirms a save.
                </p>
                <ol aria-label="Collection command review">
                    <li v-for="(command, index) in state.operations" :key="index">{{ command }}</li>
                </ol>
                <label class="block"
                    ><input
                        id="lifecycle-export-reviewed"
                        v-model="exportReviewed"
                        type="checkbox"
                        :disabled="disabled || pending || Boolean(editor)"
                    />
                    I reviewed the final slots/active model, currModel/CRC-only radio change, operation list and
                    RF/notes warnings.</label
                >
                <label class="block"
                    ><input
                        id="lifecycle-offline"
                        v-model="offlineAccepted"
                        type="checkbox"
                        :disabled="disabled || pending || Boolean(editor)"
                    />
                    Save only in a new empty offline folder away from source/radio/SD card; no overwrites.</label
                >
                <UButton :disabled="!canExport" @click="prepare">Prepare native collection archive</UButton>
                <UButton :disabled="!canExport || !output" @click="download"
                    >Download native collection archive</UButton
                >
                <template v-if="output">
                    <p>
                        {{ output.noOp ? "Archive no-op: exact original" : "Changed native collection archive" }};
                        {{ output.blob.size }} bytes.
                    </p>
                    <p class="break-all">Original SHA-256: {{ output.originalSha256 }}</p>
                    <p class="break-all">Output SHA-256: {{ output.sha256 }}</p>
                </template>
            </section>
        </template>
        <p v-if="status" role="status" aria-label="Collection status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
