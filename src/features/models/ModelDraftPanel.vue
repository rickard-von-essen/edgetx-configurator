<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { createModelDraft } from "./modelDraft";
import type { DraftGuardState, DraftState, ModelDraft } from "./modelDraft";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { readBlobBytes } from "../../services/storage/snapshot";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import ModelNameExport from "./ModelNameExport.vue";
import ModelNotesEditor from "./ModelNotesEditor.vue";
import type { NotesEditorReview } from "./notesDraft";
import type { NotesSelection } from "./notesDraft";
import { POCKET_TIMER_EDITOR_MAX_SECONDS, TIMER_FIELDS } from "./modelTimers";
import NativeReferenceSelect from "../../components/NativeReferenceSelect.vue";
import ModelInputsEditor from "./ModelInputsEditor.vue";
import {
    INPUT_EXPORT_GATE_REASON,
    inputEditorValue,
    inspectModelInputs,
    isInputEditorPath,
    validateModelDraftEditorEdits,
} from "./modelInputs";

const props = defineProps<{
    workspace: RawWorkspace;
    file: WorkspaceFile;
    profileId: string;
    busy: boolean;
    collectionMode?: boolean;
}>();
const emit = defineEmits<{
    guard: [value: DraftGuardState | undefined];
    close: [];
    requestDiscard: [label: string, action: () => void];
    busy: [value: boolean];
    commit: [value: { name: string; edits: readonly NativeEdit[]; notes: NotesSelection | undefined }];
}>();
const draft = shallowRef<ModelDraft>();
const state = shallowRef<DraftState>();
const input = ref("");
const timerInputs = ref<Record<string, string>>({});
const inputValues = ref<Record<string, string>>({});
const notes = shallowRef<NotesEditorReview>();
const notesResetRevision = ref(0);
const notesBusy = ref(false);
const exportBusy = ref(false);
const originalName = ref("");
const collectionReviewed = ref(false);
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
const timerKey = (slot: number, key: string) => `${slot}.${key}`;
const timers = computed(() => {
    if (!draft.value || !state.value) return [];
    return Array.from({ length: 3 }, (_, slot) => ({
        slot,
        fields: TIMER_FIELDS.map((field) => ({
            ...field,
            inputKey: timerKey(slot, field.key),
            raw: draft.value!.scalarText(["timers", slot, field.key]),
        })),
        runtime: draft.value!.scalarText(["timers", slot, "value"]),
    }));
});
const inputs = computed(() =>
    draft.value && state.value ? inspectModelInputs(draft.value, props.profileId) : undefined,
);
const inputsPending = computed(() =>
    Boolean(
        inputs.value?.rows.some((row) =>
            row.fields.some((field) => field.raw !== undefined && inputValues.value[field.inputKey] !== field.raw),
        ),
    ),
);
const modelPending = computed(() =>
    Boolean(
        draft.value &&
        (input.value !== currentName.value ||
            inputsPending.value ||
            timers.value.some((timer) =>
                timer.fields.some(
                    (field) => field.raw !== undefined && timerInputs.value[field.inputKey] !== field.raw,
                ),
            )),
    ),
);
const pendingInput = computed(() => modelPending.value || Boolean(notes.value?.pending));
const dirty = computed(() => Boolean(state.value?.dirty || pendingInput.value || notes.value?.dirty));
const reviewToken = computed(() =>
    JSON.stringify([input.value, timerInputs.value, inputValues.value, notes.value?.revision]),
);
const modelEdits = computed(() => (state.value && draft.value ? draft.value.edits() : []));
const inputsExportBlocked = computed(
    () => inputsPending.value || modelEdits.value.some((edit) => isInputEditorPath(edit.path)),
);
watch(
    reviewToken,
    () => {
        collectionReviewed.value = false;
    },
    { flush: "sync" },
);
watch([notesBusy, exportBusy], () => emit("busy", notesBusy.value || exportBusy.value), { flush: "sync" });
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
        notes.value = undefined;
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
            syncTimerInputs();
            syncInputValues();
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
function syncTimerInputs() {
    timerInputs.value = Object.fromEntries(
        timers.value.flatMap((timer) =>
            timer.fields.flatMap((field) => (field.raw === undefined ? [] : [[field.inputKey, field.raw]])),
        ),
    );
}
function syncInputValues() {
    inputValues.value = Object.fromEntries(
        inputs.value?.rows.flatMap((row) =>
            row.fields.flatMap((field) => (field.raw === undefined ? [] : [[field.inputKey, field.raw]])),
        ) ?? [],
    );
}
function sync(message: string) {
    if (!draft.value) return;
    state.value = draft.value.state();
    input.value = currentName.value;
    syncTimerInputs();
    syncInputValues();
    errorMessage.value = "";
    status.value = message;
}
function apply() {
    if (props.busy || !draft.value) return;
    try {
        const edits: NativeEdit[] = [];
        if (input.value !== currentName.value) edits.push({ path: ["header", "name"], value: input.value });
        for (const timer of timers.value) {
            for (const field of timer.fields) {
                if (field.raw === undefined) continue;
                const text = timerInputs.value[field.inputKey]!;
                if (text === field.raw) continue;
                if (field.numeric && !/^-?\d+$/u.test(text))
                    throw new Error(`${field.label}: enter an integer, not blank text.`);
                const value = field.numeric ? Number(text) : text;
                if (field.key === "start" && typeof value === "number" && value > POCKET_TIMER_EDITOR_MAX_SECONDS) {
                    throw new Error(
                        "New start edits must fit the Pocket on-radio editor range 0..32399 seconds. Existing larger codec values are preserved when unchanged.",
                    );
                }
                edits.push({ path: ["timers", timer.slot, field.key], value });
            }
        }
        for (const row of inputs.value?.rows ?? []) {
            for (const field of row.fields) {
                if (field.raw === undefined) continue;
                const text = inputValues.value[field.inputKey]!;
                if (text !== field.raw)
                    edits.push({
                        path: ["expoData", row.index, field.key],
                        value: inputEditorValue(field.key, text),
                    });
            }
        }
        const merged = new Map(draft.value.edits().map((edit) => [JSON.stringify(edit.path.map(String)), edit]));
        for (const edit of edits) merged.set(JSON.stringify(edit.path.map(String)), edit);
        validateModelDraftEditorEdits(
            inspectNativeYaml(draft.value.originalBytes(), { profileId: props.profileId }),
            [...merged.values()],
            props.profileId,
        );
        draft.value.apply(edits);
        sync(
            "Name/timer/Inputs command validated and applied atomically to the RAM draft only. Notes input is unchanged.",
        );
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
    notesResetRevision.value++;
    sync(
        "Draft reset byte-for-byte to the immutable original. Model history, unapplied model text and notes selection/draft were cleared.",
    );
}
function commitCollection() {
    if (props.busy || pendingInput.value || !collectionReviewed.value || inputsExportBlocked.value) {
        errorMessage.value = inputsExportBlocked.value
            ? INPUT_EXPORT_GATE_REASON
            : "Apply pending text and review the collection command before committing.";
        return;
    }
    emit("commit", { name: currentName.value, edits: modelEdits.value, notes: notes.value?.selection });
}
</script>

<template>
    <section aria-labelledby="model-draft-heading" class="space-y-3 rounded-md border border-default p-3">
        <h6 id="model-draft-heading" class="font-semibold">RAM-only model and notes draft</h6>
        <p>
            One draft, explicit Pocket context, {{ POCKET_2_12_4.modelNameLength }} supported monochrome characters
            maximum. Invalid input is rejected, never truncated. Only the existing name, supported timer and initial
            Inputs scalars can change here. Inputs remain RAM-only pending qualification. Reviewed native export is
            separate. Source writes, backup replacement and radio apply remain disabled.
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
            <section aria-label="Model timer editor" class="space-y-3">
                <h6 class="font-semibold">Existing timers</h6>
                <p>
                    No absent timer or field is inserted. Modes: OFF stops; ON counts while its trigger is active; START
                    latches on its switch; THR counts with throttle; THR_REL uses proportional throttle; THR_START
                    latches on throttle. Except START, counting is also gated by the trigger switch. Mode changes never
                    reset triggers, countdown settings or saved runtime.
                </p>
                <fieldset
                    v-for="timer in timers"
                    :key="timer.slot"
                    class="space-y-2 rounded-md border border-default p-2"
                >
                    <legend>Timer {{ timer.slot + 1 }} (native index {{ timer.slot }})</legend>
                    <div v-for="field in timer.fields" :key="field.key">
                        <template v-if="field.raw !== undefined">
                            <label :for="`draft-timer-${timer.slot}-${field.key}`" class="block">{{
                                field.label
                            }}</label>
                            <input
                                :id="`draft-timer-${timer.slot}-${field.key}`"
                                v-model="timerInputs[field.inputKey]"
                                :disabled="busy"
                                class="w-full rounded-md border border-default p-2"
                            />
                            <NativeReferenceSelect
                                v-if="field.key === 'swtch'"
                                :id="`draft-timer-${timer.slot}-swtch-picker`"
                                :label="`Timer ${timer.slot + 1} trigger: qualified native switch choices`"
                                :model-value="timerInputs[field.inputKey] ?? ''"
                                kind="switch"
                                :profile-id="profileId"
                                :disabled="busy"
                                @update:model-value="timerInputs[field.inputKey] = $event"
                            />
                        </template>
                        <p v-else>{{ field.key }}: absent / read-only; no default inferred.</p>
                    </div>
                    <p>
                        Saved runtime value: {{ timer.runtime ?? "(absent)" }} (read-only; never reset by this editor).
                    </p>
                </fieldset>
                <p>
                    Minute announcement and showElapsed use native 0/1 codes. Countdown starts only for nonzero start
                    values. Extra haptic is supported with beeps/voice; unsupported pairs are rejected, not normalized.
                    Pocket on-radio start editor: 0..32399 seconds; existing codec values up to 86399 remain intact
                    unless explicitly edited.
                </p>
            </section>
            <ModelInputsEditor
                v-if="inputs"
                v-model="inputValues"
                :context="inputs"
                :profile-id="profileId"
                :busy="busy"
            />
            <p aria-label="Model draft state">{{ dirty ? "Unsaved RAM draft / unapplied text" : "Clean RAM draft" }}</p>
            <p v-if="pendingInput">
                Text is not applied. Apply or discard pending model/notes input before using undo/redo or export.
            </p>
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="busy || !modelPending" @click="apply">Apply name to RAM draft</UButton>
                <UButton :disabled="busy || !modelPending" @click="apply">Apply timers to RAM draft</UButton>
                <UButton v-if="inputs?.editable" :disabled="busy || !modelPending" @click="apply"
                    >Apply Inputs to RAM draft</UButton
                >
                <UButton
                    v-if="modelPending"
                    :disabled="busy"
                    @click="sync('Unapplied text discarded; the last valid draft is unchanged.')"
                    >Discard unapplied text</UButton
                >
                <UButton :disabled="busy || pendingInput || !state.undoSteps" @click="undo">Undo draft command</UButton>
                <UButton :disabled="busy || pendingInput || !state.redoSteps" @click="redo">Redo draft command</UButton>
                <UButton :disabled="busy" @click="reset">Reset draft to original</UButton>
            </div>
            <p>
                Every model Apply button validates all pending name/timer/Inputs fields atomically; none discards notes
                input.
            </p>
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
            <ModelNotesEditor
                :workspace="workspace"
                :original-name="originalName"
                :applied-name="currentName"
                :busy="busy"
                :reset-revision="notesResetRevision"
                @change="notes = $event"
                @busy="notesBusy = $event"
            />
            <ModelNameExport
                v-if="!collectionMode && !inputsExportBlocked"
                :workspace="workspace"
                :file="file"
                :profile-id="profileId"
                :original-name="originalName"
                :applied-name="currentName"
                :revision="state.revision"
                :pending-input="pendingInput"
                :edits="modelEdits"
                :notes-selection="notes?.selection"
                :review-token="reviewToken"
                :busy="busy"
                @busy="exportBusy = $event"
            />
            <p v-if="inputsExportBlocked" role="status" aria-label="Inputs export qualification gate">
                {{ INPUT_EXPORT_GATE_REASON }} Undo/reset Inputs or discard pending Inputs text to regain existing
                qualified name/timer output; Inputs are never silently omitted.
            </p>
            <section v-if="collectionMode" aria-label="Collection model commit" class="space-y-2">
                <p>
                    Apply pending inputs first. This commits only the reviewed name/timers and selected notes into one
                    reversible collection command. RF, receiver IDs and unknown fields stay unchanged. Native export is
                    separate in Model lifecycle.
                </p>
                <label class="block">
                    <input
                        v-model="collectionReviewed"
                        type="checkbox"
                        :disabled="busy || pendingInput || inputsExportBlocked"
                    />
                    I reviewed model changes and notes association; keep original notes and RF identities.
                </label>
                <UButton
                    :disabled="busy || pendingInput || !collectionReviewed || inputsExportBlocked"
                    @click="commitCollection"
                    >Apply reviewed model edits to collection</UButton
                >
            </section>
        </template>
        <UButton :disabled="busy" @click="emit('requestDiscard', 'close this model draft', () => emit('close'))"
            >Close model draft</UButton
        >
        <p v-if="status" role="status" aria-label="Model draft status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
