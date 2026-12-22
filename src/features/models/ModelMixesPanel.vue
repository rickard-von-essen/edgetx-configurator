<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import NativeReferenceSelect from "../../components/NativeReferenceSelect.vue";
import { NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { readBlobBytes } from "../../services/storage/snapshot";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { inputEditorValue } from "./modelInputs";
import { createMixDraft, MIX_GATE } from "./modelMixes";
import type { MixDraft, MixDraftState } from "./modelMixes";
import type { MixPlan } from "./modelMixes";
import MixExportPanel from "./MixExportPanel.vue";
import type { DraftGuardState } from "./modelDraft";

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
    commit: [value: { plan: MixPlan }];
}>();
const draft = shallowRef<MixDraft>();
const state = shallowRef<MixDraftState>();
const selected = ref("");
const text = ref<Record<string, string>>({});
const loading = ref(false);
const exportBusy = ref(false);
const collectionReviewed = ref(false);
const status = ref("");
const errorMessage = ref("");
const row = computed(() => state.value?.rows.find((item) => String(item.index) === selected.value));
const pending = computed(
    () =>
        row.value?.fields.some((field) => text.value[field.key] !== undefined && text.value[field.key] !== field.raw) ??
        false,
);
const disabled = computed(() => props.busy || loading.value || exportBusy.value);
const plan = computed(() => (draft.value && state.value ? draft.value.plan() : undefined));
let controller: AbortController | undefined;
let generation = 0;
watch([loading, exportBusy], () => emit("busy", loading.value || exportBusy.value), { flush: "sync" });
watch(
    [state, pending],
    () => {
        collectionReviewed.value = false;
    },
    { flush: "sync" },
);
watch(
    [state, pending],
    () =>
        emit(
            "guard",
            draft.value
                ? { dirty: Boolean(state.value?.dirty || pending.value), discard: () => emit("close") }
                : undefined,
        ),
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
        text.value = {};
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
            draft.value = createMixDraft(new Uint8Array(bytes), { profileId });
            state.value = draft.value.state();
            status.value =
                "Existing Mixes prepared in RAM. Choose a captured line explicitly; no channel or source is selected automatically.";
        } catch (error) {
            if (current !== generation) return;
            status.value = abort.signal.aborted
                ? "Mixes preparation cancelled; no draft was published."
                : "Mixes draft unavailable; captured originals remain unchanged.";
            if (!abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Mixes preparation failed.";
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
function select(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLSelectElement)) return;
    const next = input.value;
    input.value = selected.value;
    if (disabled.value || pending.value) {
        errorMessage.value = "Resolve pending Mixes text and wait for idle state before choosing another line.";
        return;
    }
    selected.value = next;
    text.value = {};
    errorMessage.value = "";
}
function change(key: string, value: string) {
    if (
        disabled.value ||
        !row.value?.editable ||
        row.value.fields.find((field) => field.key === key)?.raw === undefined
    ) {
        errorMessage.value = "This mix field is busy, absent or read-only; no edit or default was inserted.";
        return;
    }
    text.value = { ...text.value, [key]: value };
    errorMessage.value = "";
}
function input(key: string, event: Event) {
    const element = event.currentTarget;
    if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement)) {
        errorMessage.value = "The existing Mixes field control is unavailable.";
        return;
    }
    change(key, element.value);
}
function clear() {
    if (disabled.value) {
        errorMessage.value = "Wait for idle state before discarding pending Mixes text.";
        return;
    }
    text.value = {};
    errorMessage.value = "";
}
function sync(message: string) {
    state.value = draft.value!.state();
    text.value = {};
    errorMessage.value = "";
    status.value = message;
}
function apply() {
    if (disabled.value || !draft.value || !row.value?.editable || !pending.value) {
        errorMessage.value = "Choose an editable existing mix line, enter pending fields and wait for idle state.";
        return;
    }
    try {
        const edits = row.value.fields.flatMap((field) => {
            const value = text.value[field.key];
            return value !== undefined && value !== field.raw
                ? [{ path: ["mixData", row.value!.index, field.key], value: inputEditorValue(field.key, value) }]
                : [];
        });
        const changed = draft.value.apply(edits);
        sync(
            changed
                ? "Applied all pending Mixes fields atomically to RAM only."
                : "No bytes changed; history and redo are unchanged.",
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "Mixes command rejected.";
        status.value = "Command rejected; pending text, valid RAM bytes and history are unchanged.";
    }
}
function history(direction: "undo" | "redo") {
    if (disabled.value || pending.value || !draft.value) {
        errorMessage.value = "Resolve pending Mixes text and wait for idle state before changing history.";
        return;
    }
    draft.value[direction]();
    sync(`${direction === "undo" ? "Undo" : "Redo"} affects RAM Mixes fields only.`);
}
function reset() {
    if (disabled.value || !draft.value) {
        errorMessage.value = "Wait for an available idle RAM draft before resetting Mixes.";
        return;
    }
    draft.value.reset();
    selected.value = "";
    sync("Reset byte-for-byte to the immutable original; history and pending Mixes text cleared.");
}
function display(raw: string | undefined) {
    return raw === undefined
        ? "(absent; no default)"
        : raw.length > 256
          ? `${raw.slice(0, 256)} (display truncated; complete data retained)`
          : raw;
}
function close() {
    if (disabled.value) {
        errorMessage.value = "Wait for idle state before closing the RAM Mixes draft.";
        return;
    }
    emit("requestDiscard", "close the RAM Mixes draft", () => emit("close"));
}
function commitCollection() {
    if (disabled.value || pending.value || !plan.value || !collectionReviewed.value) {
        errorMessage.value = "Resolve pending Mixes text, review the complete collection plan and wait for idle state.";
        return;
    }
    emit("commit", { plan: plan.value });
}
</script>

<template>
    <section aria-label="RAM existing Mixes draft" class="space-y-3 rounded-md border border-default p-3">
        <h6 class="font-semibold">Existing Mixes (RAM only)</h6>
        <p role="status" aria-label="Mixes qualification gate">{{ MIX_GATE }}</p>
        <p>
            Explicit Pocket ELRS / v2.12.4 context only. Edit six existing scalar fields; retain captured output
            channels, line order, trims, warnings, names, timing, curves and every unowned byte. No
            insert/copy/move/delete or automatic defaults. Native ADD/MUL/REPL tokens do not evaluate mixing behavior.
            Reference grammar does not prove actual model or hardware availability.
        </p>
        <p v-if="loading" role="status">Preparing bounded captured Mixes fields.</p>
        <UButton v-if="loading" @click="controller?.abort()">Cancel Mixes preparation</UButton>
        <template v-if="state">
            <p aria-label="Mixes draft state">
                {{ state.dirty ? "Unsaved RAM Mixes changes" : "Clean RAM Mixes draft" }};
                {{ state.file.draftBytes }} bytes; undo {{ state.undoSteps }}, redo {{ state.redoSteps }}, discarded
                undo {{ state.discardedUndoSteps }}.
            </p>
            <label for="mix-line" class="block">Captured line for RAM Mixes edit</label>
            <select
                id="mix-line"
                :value="selected"
                :disabled="disabled || pending"
                class="rounded-md border border-default p-2"
                @change="select"
            >
                <option value="">Choose an existing line (no default)</option>
                <option v-for="item in state.rows" :key="item.index" :value="String(item.index)">
                    Line {{ item.index }}; native output channel {{ item.channel ?? "(absent)"
                    }}{{ item.editable ? "" : " (read-only)" }}
                </option>
            </select>
            <p v-if="pending">Apply or discard pending Mixes text before selecting another line or changing history.</p>
            <fieldset
                v-if="row"
                :disabled="disabled || !row.editable"
                class="space-y-2 rounded-md border border-default p-2"
            >
                <legend>
                    Native mix line {{ row.index }}; captured output channel
                    {{ row.channel ?? "(absent)" }} (zero-based, retained)
                </legend>
                <div v-for="field in row.fields" :key="field.key" class="space-y-1">
                    <template v-if="field.raw !== undefined">
                        <label :for="`mix-${field.key}`" class="block">{{ field.label }}</label>
                        <select
                            v-if="field.editor === 'enum'"
                            :id="`mix-${field.key}`"
                            :value="text[field.key] ?? field.raw"
                            :disabled="disabled || !row.editable"
                            class="w-full rounded-md border border-default p-2"
                            @change="input(field.key, $event)"
                        >
                            <option v-if="!['ADD', 'MUL', 'REPL'].includes(field.raw)" :value="field.raw" disabled>
                                {{ display(field.raw) }} (unavailable)
                            </option>
                            <option v-for="value in ['ADD', 'MUL', 'REPL']" :key="value" :value="value">
                                {{ value }}
                            </option>
                        </select>
                        <input
                            v-else
                            :id="`mix-${field.key}`"
                            :value="text[field.key] ?? field.raw"
                            :disabled="disabled || !row.editable"
                            class="w-full rounded-md border border-default p-2"
                            @input="input(field.key, $event)"
                        />
                        <NativeReferenceSelect
                            v-if="field.editor === 'source' || field.editor === 'switch'"
                            :id="`mix-${field.key}-picker`"
                            :label="`Mix line ${row.index}: ${field.editor} choices`"
                            :model-value="text[field.key] ?? field.raw"
                            :kind="field.editor === 'source' ? 'source' : 'switch'"
                            :profile-id="profileId"
                            :disabled="disabled || !row.editable"
                            @update:model-value="change(field.key, $event)"
                        />
                    </template>
                    <p v-else>{{ field.key }}: absent / read-only; no field is inserted.</p>
                </div>
                <p v-for="item in row.preserved" :key="item.name">
                    {{ item.name }}: {{ display(item.raw) }} (retained/read-only).
                </p>
            </fieldset>
            <p>
                Weight/offset accept literal -500..500 percent or qualified native source tokens, not NONE. Mix sources
                retain virtual Inputs but exclude empty/NONE. Nine mask bits are ordered FM0 first; 1 disables the mode.
                All pending fields validate together, without source-change side effects or simulation.
            </p>
            <UButton :disabled="disabled || !row?.editable || !pending" @click="apply"
                >Apply pending Mixes fields to RAM</UButton
            >
            <UButton :disabled="disabled || !pending" @click="clear">Discard pending Mixes text</UButton>
            <UButton :disabled="disabled || pending || !state.undoSteps" @click="history('undo')"
                >Undo Mixes edit</UButton
            >
            <UButton :disabled="disabled || pending || !state.redoSteps" @click="history('redo')"
                >Redo Mixes edit</UButton
            >
            <UButton
                :disabled="
                    disabled ||
                    (!state.dirty && !pending && !state.undoSteps && !state.redoSteps && !state.discardedUndoSteps)
                "
                @click="reset"
                >Reset Mixes to original</UButton
            >
            <div class="overflow-x-auto">
                <table aria-label="Applied RAM Mixes fields" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col">Line / output channel</th>
                            <th scope="col">Applied native fields</th>
                            <th scope="col">Availability</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="item in state.rows" :key="item.index">
                            <th scope="row">{{ item.index }} / {{ item.channel ?? "(absent)" }}</th>
                            <td>
                                <p v-for="field in item.fields" :key="field.key">
                                    {{ field.key }}: {{ display(field.raw) }}
                                </p>
                            </td>
                            <td>
                                {{ item.editable ? "Existing fields; RAM-only edit available" : "Read-only" }}
                                <p v-for="issue in item.issues" :key="issue">{{ issue }}</p>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <MixExportPanel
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
            <section v-else-if="plan" aria-label="Mixes collection commit" class="space-y-2">
                <p>
                    Commit every final Mixes change to this collection model in RAM, preserving earlier collection
                    commands and all other members.
                </p>
                <table aria-label="Complete Mixes collection plan" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col">Native path</th>
                            <th scope="col">Final applied value</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="edit in plan.edits" :key="JSON.stringify(edit.path)">
                            <th scope="row">{{ JSON.stringify(edit.path) }}</th>
                            <td>{{ edit.value }}</td>
                        </tr>
                    </tbody>
                </table>
                <label class="block"
                    ><input
                        id="collection-mixes-reviewed"
                        v-model="collectionReviewed"
                        type="checkbox"
                        :disabled="disabled || pending"
                    />
                    I reviewed the complete Mixes plan for this collection model and unchanged channels/order,
                    trim/timing/curves, names/notes/RF data.</label
                >
                <UButton :disabled="disabled || pending || !collectionReviewed" @click="commitCollection"
                    >Apply reviewed Mixes to collection</UButton
                >
            </section>
        </template>
        <p role="status" aria-live="polite">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <UButton :disabled="disabled" @click="close">Close Mixes draft</UButton>
    </section>
</template>
