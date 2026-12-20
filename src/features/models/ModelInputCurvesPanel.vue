<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { createInputCurveDraft, INPUT_CURVE_TYPES, INPUT_CURVE_FUNCTIONS, INPUT_CURVE_GATE } from "./modelInputCurves";
import type { InputCurveDraft, InputCurveState } from "./modelInputCurves";
import type { InputCurvePlan } from "./modelInputCurves";
import InputCurveExportPanel from "./InputCurveExportPanel.vue";
import InputCurvePreview from "./InputCurvePreview.vue";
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
    commit: [value: { plan: InputCurvePlan }];
}>();
const draft = shallowRef<InputCurveDraft>();
const state = shallowRef<InputCurveState>();
const selected = ref("");
const type = ref("");
const value = ref("");
const reviewed = ref(false);
const loading = ref(false);
const exportBusy = ref(false);
const collectionReviewed = ref(false);
const errorMessage = ref("");
const status = ref("");
let controller: AbortController | undefined;
let generation = 0;
const pending = computed(() => type.value !== "" || value.value !== "");
const row = computed(() => state.value?.rows.find((item) => String(item.index) === selected.value));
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
    selected,
    () => {
        type.value = "";
        value.value = "";
    },
    { flush: "sync" },
);
watch(
    type,
    () => {
        value.value = "";
    },
    { flush: "sync" },
);
watch(
    [selected, type, value],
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
        selected.value = "";
        type.value = "";
        value.value = "";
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
            draft.value = createInputCurveDraft(new Uint8Array(bytes), { profileId });
            state.value = draft.value.state();
            status.value =
                "Captured curve parameters prepared in RAM. No line, type or value is selected automatically.";
        } catch (error) {
            if (current !== generation) return;
            status.value = abort.signal.aborted
                ? "Curve preparation cancelled; no draft was published."
                : "Curve draft unavailable; captured originals remain unchanged.";
            if (!abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Curve draft preparation failed.";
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
    type.value = "";
    value.value = "";
    reviewed.value = false;
}
function sync(message: string) {
    state.value = draft.value!.state();
    clear();
    errorMessage.value = "";
    status.value = message;
}
function apply() {
    if (
        disabled.value ||
        !draft.value ||
        !row.value?.pair ||
        !reviewed.value ||
        !/^[0-2]$/u.test(type.value) ||
        !/^-?(0|[1-9]\d*)$/u.test(value.value)
    ) {
        errorMessage.value = "Choose an editable line and explicit type/value pair, review it and wait for idle state.";
        return;
    }
    try {
        const changed = draft.value.set(row.value.index, { type: Number(type.value), value: Number(value.value) });
        sync(
            changed
                ? "Applied the reviewed curve pair to RAM. Independently review the complete source-bound output or collection commit."
                : "No bytes changed; history and the redo branch are unchanged.",
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "Curve command rejected.";
        status.value = "Command rejected; the last valid RAM bytes and history are unchanged.";
    }
}
function history(direction: "undo" | "redo") {
    if (disabled.value || pending.value || !draft.value) {
        errorMessage.value = "Resolve pending curve text and wait for idle state before changing history.";
        return;
    }
    draft.value[direction]();
    sync(`${direction === "undo" ? "Undo" : "Redo"} affects RAM curve parameters only.`);
}
function reset() {
    if (disabled.value || !draft.value) {
        errorMessage.value = "Wait for an available idle RAM draft before resetting curves.";
        return;
    }
    draft.value.reset();
    selected.value = "";
    sync("Reset byte-for-byte to the immutable original; history and pending curve text cleared.");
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
        errorMessage.value = "Resolve pending curve text, review the complete curve plan and wait for idle state.";
        return;
    }
    emit("commit", { plan: plan.value });
}
</script>

<template>
    <section aria-label="RAM Inputs curve draft" class="space-y-3 rounded-md border border-default p-3">
        <h6 class="font-semibold">Existing Inputs curve parameters (RAM)</h6>
        <p role="status" aria-label="Inputs curve qualification gate">{{ INPUT_CURVE_GATE }}</p>
        <p>
            Pinned Pocket v2.12.4: type 0 Diff, 1 Expo, 2 built-in function. Only numeric Diff/Expo -100..100 and
            function codes 0..6 are editable. Changing type clears pending value; choose both explicitly. All other
            model bytes, including sources, rates, conditions and unknown curve metadata, are retained.
        </p>
        <p v-if="loading" role="status">Preparing bounded captured curve scalars.</p>
        <UButton v-if="loading" @click="controller?.abort()">Cancel Inputs curve preparation</UButton>
        <template v-if="state">
            <p aria-label="Inputs curve draft state">
                {{ state.dirty ? "Unsaved RAM curve changes" : "Clean RAM curve draft" }}; {{ state.bytes }} bytes; undo
                {{ state.undoSteps }}, redo {{ state.redoSteps }}, discarded undo {{ state.discardedUndoSteps }}.
            </p>
            <label for="input-curve-line" class="block">Captured line for RAM curve edit</label>
            <select
                id="input-curve-line"
                v-model="selected"
                :disabled="disabled || pending"
                class="rounded-md border border-default p-2"
            >
                <option value="">Choose an existing editable line</option>
                <option v-for="item in state.rows" :key="item.index" :value="String(item.index)" :disabled="!item.pair">
                    Line {{ item.index }}; channel {{ item.channel }}{{ item.pair ? "" : " (read-only)" }}
                </option>
            </select>
            <p v-if="pending">Apply or discard pending curve text before choosing another line.</p>
            <label for="input-curve-type" class="block">Explicit curve type</label>
            <select
                id="input-curve-type"
                v-model="type"
                :disabled="disabled || !row?.pair"
                class="rounded-md border border-default p-2"
            >
                <option value="">Choose a type (no default)</option>
                <option v-for="item in INPUT_CURVE_TYPES" :key="item.value" :value="String(item.value)">
                    {{ item.value }}: {{ item.label }}
                </option>
            </select>
            <label for="input-curve-value" class="block">Explicit curve value</label>
            <select
                v-if="type === '2'"
                id="input-curve-value"
                v-model="value"
                :disabled="disabled || !row?.pair"
                class="rounded-md border border-default p-2"
            >
                <option value="">Choose a function (no default)</option>
                <option v-for="(name, code) in INPUT_CURVE_FUNCTIONS" :key="code" :value="String(code)">
                    {{ code }}: {{ name }}
                </option>
            </select>
            <input
                v-else
                id="input-curve-value"
                v-model="value"
                type="text"
                inputmode="numeric"
                :disabled="disabled || !row?.pair || type === ''"
                class="rounded-md border border-default p-2"
            />
            <label class="block"
                ><input
                    id="input-curve-reviewed"
                    v-model="reviewed"
                    type="checkbox"
                    :disabled="disabled || !row?.pair || type === '' || value === ''"
                />
                I reviewed the explicit curve pair for this line; output or collection requires a separate complete-plan
                review.</label
            >
            <UButton :disabled="disabled || !row?.pair || !reviewed || type === '' || value === ''" @click="apply"
                >Apply reviewed Inputs curve pair to RAM</UButton
            >
            <UButton :disabled="disabled || !pending" @click="clear">Discard pending Inputs curve text</UButton>
            <UButton :disabled="disabled || pending || !state.undoSteps" @click="history('undo')"
                >Undo Inputs curve edit</UButton
            >
            <UButton :disabled="disabled || pending || !state.redoSteps" @click="history('redo')"
                >Redo Inputs curve edit</UButton
            >
            <UButton
                :disabled="
                    disabled ||
                    (!state.dirty && !pending && !state.undoSteps && !state.redoSteps && !state.discardedUndoSteps)
                "
                @click="reset"
                >Reset Inputs curves to original</UButton
            >
            <div class="overflow-x-auto">
                <table aria-label="RAM Inputs curve parameters" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col">Line / channel</th>
                            <th scope="col">Curve type / value</th>
                            <th scope="col">Availability</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="item in state.rows" :key="item.index">
                            <th scope="row">{{ item.index }} / {{ item.channel }}</th>
                            <td>{{ display(item.rawType) }} / {{ display(item.rawValue) }}</td>
                            <td>{{ item.issue || "Existing literal pair; RAM-only edit available" }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <InputCurvePreview v-if="row?.pair" :pair="row.pair" />
            <p v-if="row?.pair && pending">
                Preview uses the applied RAM pair only; pending curve text is not plotted.
            </p>
            <p v-else-if="!row?.pair">
                Choose an existing supported line for a read-only applied curve preview; no default or custom fallback.
            </p>
            <ol aria-label="Inputs curve command history">
                <li v-for="(label, index) in state.operations" :key="index">{{ label }}</li>
            </ol>
            <InputCurveExportPanel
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
                        id="collection-curves-reviewed"
                        v-model="collectionReviewed"
                        type="checkbox"
                        :disabled="disabled || pending"
                    />
                    I reviewed the complete curve plan for this collection model and unchanged channels,
                    sources/rates/conditions, names/notes/RF data.</label
                >
                <UButton :disabled="disabled || pending || !collectionReviewed" @click="commitCollection"
                    >Apply reviewed Inputs curves to collection</UButton
                >
            </template>
        </template>
        <p role="status" aria-live="polite">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <UButton
            :disabled="disabled"
            @click="emit('requestDiscard', 'close the RAM Inputs curve draft', () => emit('close'))"
            >Close Inputs curve draft</UButton
        >
    </section>
</template>
