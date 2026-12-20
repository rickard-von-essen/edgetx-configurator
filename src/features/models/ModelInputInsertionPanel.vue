<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import NativeReferenceSelect from "../../components/NativeReferenceSelect.vue";
import { createInputInsertionDraft, INPUT_INSERTION_GATE } from "./modelInputInsertion";
import type { InputInsertionDraft, InputInsertionState } from "./modelInputInsertion";
import type { InputInsertionPlan } from "./modelInputInsertion";
import InputInsertionExportPanel from "./InputInsertionExportPanel.vue";
import type { DraftGuardState } from "./modelDraft";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { readBlobBytes } from "../../services/storage/snapshot";

const props = defineProps<{
    workspace: RawWorkspace;
    file: WorkspaceFile;
    profileId: string;
    busy: boolean;
    collectionMode?: boolean;
}>();
const emit = defineEmits<{
    guard: [value: DraftGuardState | undefined];
    busy: [value: boolean];
    close: [];
    requestDiscard: [label: string, action: () => void];
    commit: [value: { plan: InputInsertionPlan }];
}>();
const draft = shallowRef<InputInsertionDraft>();
const state = shallowRef<InputInsertionState>();
const channel = ref("");
const source = ref("");
const reviewed = ref(false);
const loading = ref(false);
const exportBusy = ref(false);
const collectionReviewed = ref(false);
const errorMessage = ref("");
const status = ref("");
let controller: AbortController | undefined;
let generation = 0;
const pending = computed(() => channel.value !== "" || source.value !== "");
const disabled = computed(() => props.busy || loading.value || exportBusy.value);
const plan = computed(() => (draft.value && state.value ? draft.value.plan() : undefined));
watch([loading, exportBusy], () => emit("busy", loading.value || exportBusy.value), { flush: "sync" });
watch(
    [state, pending],
    () => {
        collectionReviewed.value = false;
    },
    { flush: "sync" },
);
watch(
    [channel, source],
    () => {
        reviewed.value = false;
    },
    { flush: "sync" },
);
watch(
    [state, pending],
    () => {
        emit(
            "guard",
            draft.value
                ? { dirty: Boolean(state.value?.dirty || pending.value), discard: () => emit("close") }
                : undefined,
        );
    },
    { flush: "sync" },
);
watch(
    [() => props.workspace, () => props.file, () => props.profileId],
    async () => {
        const current = ++generation;
        controller?.abort();
        const abort = new AbortController();
        controller = abort;
        draft.value = undefined;
        state.value = undefined;
        channel.value = "";
        source.value = "";
        reviewed.value = false;
        errorMessage.value = "";
        loading.value = true;
        try {
            const file = props.file;
            const profileId = props.profileId;
            if (
                !props.workspace.entries.includes(file) ||
                !file.data ||
                file.diagnostics.length ||
                file.data.size !== file.size ||
                file.size > NATIVE_YAML_LIMITS.bytes
            )
                throw new Error("Complete, unambiguous captured model bytes within 1 MiB are required.");
            const bytes = await readBlobBytes(file.data, abort.signal);
            if (current !== generation || abort.signal.aborted) return;
            draft.value = createInputInsertionDraft(new Uint8Array(bytes), { profileId });
            state.value = draft.value.state();
            status.value = "Captured lines prepared in RAM. No channel or source is selected automatically.";
        } catch (error) {
            if (current !== generation) return;
            status.value = abort.signal.aborted
                ? "Insertion preparation cancelled; no draft was published."
                : "Insertion draft unavailable; captured originals remain unchanged.";
            if (!abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Insertion preparation failed.";
        } finally {
            if (current === generation) {
                loading.value = false;
                controller = undefined;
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
function clear() {
    channel.value = "";
    source.value = "";
    reviewed.value = false;
}
function sync(message: string) {
    state.value = draft.value!.state();
    clear();
    errorMessage.value = "";
    status.value = message;
}
function append() {
    if (
        disabled.value ||
        !draft.value ||
        !reviewed.value ||
        !/^(0|[1-9]\d*)$/u.test(channel.value) ||
        source.value === ""
    ) {
        errorMessage.value =
            "Choose an explicit captured channel and qualified source, review Companion defaults and wait for idle state.";
        return;
    }
    try {
        draft.value.append(Number(channel.value), source.value);
        sync(
            "Appended one reviewed Companion default line to RAM. Independently review the complete source-bound output or collection commit.",
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "Insertion command rejected.";
        status.value = "Command rejected; the last valid RAM bytes and history are unchanged.";
    }
}
function history(direction: "undo" | "redo") {
    if (disabled.value || pending.value || !draft.value) {
        errorMessage.value = "Resolve pending insertion choices and wait for idle state before changing history.";
        return;
    }
    const changed = draft.value[direction]();
    sync(
        changed
            ? `${direction === "undo" ? "Undo" : "Redo"} affects RAM insertion only.`
            : "No history change; RAM bytes are unchanged.",
    );
}
function reset() {
    if (disabled.value || !draft.value) {
        errorMessage.value = "Wait for an available idle RAM draft before resetting insertions.";
        return;
    }
    draft.value.reset();
    sync("Reset byte-for-byte to the immutable original; insertion history and pending choices cleared.");
}
function display(raw: string | undefined) {
    return raw === undefined
        ? "(absent; no default)"
        : raw.length > 256
          ? `${raw.slice(0, 256)} (display truncated; complete data retained)`
          : raw;
}
function commitCollection() {
    if (disabled.value || pending.value || !plan.value || !collectionReviewed.value) {
        errorMessage.value =
            "Resolve pending insertion choices, review the complete insertion plan and wait for idle state.";
        return;
    }
    emit("commit", { plan: plan.value });
}
</script>

<template>
    <section aria-label="RAM Inputs insertion draft" class="space-y-3 rounded-md border border-default p-3">
        <h6 class="font-semibold">New/default Inputs insertion (RAM)</h6>
        <p role="status" aria-label="Inputs insertion qualification gate">{{ INPUT_INSERTION_GATE }}</p>
        <p>
            Append into an already captured channel, preserving every original line and all other bytes. Pinned
            Companion new-line defaults: mode 3, weight 100, scale/offset 0, switch NONE, nine zero disabled-flight-mode
            bits, Diff type 0/value 0, trimSource 0 and empty name. An explicit qualified source is mandatory; NONE is
            not a fallback.
        </p>
        <p>
            Pocket firmware insertion instead initializes Expo type 1 and infers its source from channel order and
            hardware availability. That behavior is not reproduced here. No new channel, input-name/reference
            renumbering, copy/move/delete, custom curve or firmware/trim simulation.
        </p>
        <p v-if="loading" role="status">Preparing bounded captured input fragments.</p>
        <UButton v-if="loading" @click="controller?.abort()">Cancel Inputs insertion preparation</UButton>
        <template v-if="state">
            <p aria-label="Inputs insertion draft state">
                {{ state.dirty ? "Unsaved RAM insertion changes" : "Clean RAM insertion draft" }};
                {{ state.rows.length }}/64 lines; {{ state.bytes }} bytes; undo {{ state.undoSteps }}, redo
                {{ state.redoSteps }}, discarded undo {{ state.discardedUndoSteps }}.
            </p>
            <label for="input-insertion-channel" class="block">Captured channel for new line</label>
            <select
                id="input-insertion-channel"
                v-model="channel"
                :disabled="disabled"
                class="rounded-md border border-default p-2"
            >
                <option value="">Choose a captured channel</option>
                <option v-for="item in state.channels" :key="item" :value="item">
                    Native channel {{ item }} (I{{ Number(item) + 1 }})
                </option>
            </select>
            <NativeReferenceSelect
                id="input-insertion-source"
                v-model="source"
                label="Explicit source for new Inputs line"
                kind="source"
                usage="input-source"
                :profile-id="profileId"
                :disabled="disabled"
            />
            <label class="block"
                ><input
                    id="input-insertion-reviewed"
                    v-model="reviewed"
                    type="checkbox"
                    :disabled="disabled || channel === '' || source === ''"
                />
                I reviewed the captured target, explicit source and Companion new-line defaults; output or collection
                requires a separate complete-plan review.</label
            >
            <UButton
                :disabled="disabled || channel === '' || source === '' || !reviewed || state.rows.length >= 64"
                @click="append"
                >Append reviewed Inputs line to RAM</UButton
            >
            <UButton :disabled="disabled || !pending" @click="clear">Discard pending Inputs insertion</UButton>
            <UButton :disabled="disabled || pending || !state.undoSteps" @click="history('undo')"
                >Undo Inputs insertion</UButton
            >
            <UButton :disabled="disabled || pending || !state.redoSteps" @click="history('redo')"
                >Redo Inputs insertion</UButton
            >
            <UButton
                :disabled="disabled || (!state.dirty && !pending && !state.undoSteps && !state.redoSteps)"
                @click="reset"
                >Reset Inputs insertions to original</UButton
            >
            <div class="overflow-x-auto">
                <table aria-label="RAM inserted Inputs lines" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col">Line / captured channel</th>
                            <th scope="col">Origin</th>
                            <th scope="col">Source/rates/conditions</th>
                            <th scope="col">Preserved/default fields</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in state.rows" :key="row.index">
                            <th scope="row">{{ row.index }} / {{ row.channel }}</th>
                            <td>
                                {{ row.created ? "New Companion default line" : `Captured origin ${row.originIndex}` }}
                            </td>
                            <td>
                                <p v-for="field in row.fields" :key="field.key">
                                    {{ field.key }}: {{ display(field.raw) }}
                                </p>
                            </td>
                            <td>
                                <p v-for="field in row.preserved" :key="field.name">
                                    {{ field.name }}: {{ display(field.raw) }}
                                </p>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <ol aria-label="Inputs insertion history">
                <li v-for="(label, index) in state.operations" :key="index">{{ label }}</li>
            </ol>
            <InputInsertionExportPanel
                v-if="plan && !collectionMode"
                :workspace="workspace"
                :file="file"
                :profile-id="profileId"
                :plan="plan"
                :revision="state.revision"
                :pending="pending"
                :busy="disabled"
                @busy="exportBusy = $event"
            />
            <template v-else-if="plan">
                <label class="block"
                    ><input
                        id="collection-insertions-reviewed"
                        v-model="collectionReviewed"
                        type="checkbox"
                        :disabled="disabled || pending"
                    />
                    I reviewed the complete insertion plan for this collection model, all new defaults/explicit sources,
                    retained originals and unchanged channels/input names/references, names/notes/RF data.</label
                >
                <UButton :disabled="disabled || pending || !collectionReviewed" @click="commitCollection"
                    >Apply reviewed Inputs insertions to collection</UButton
                >
            </template>
        </template>
        <p role="status" aria-live="polite">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <UButton
            :disabled="disabled"
            @click="emit('requestDiscard', 'close the RAM Inputs insertion draft', () => emit('close'))"
            >Close Inputs insertion draft</UButton
        >
    </section>
</template>
