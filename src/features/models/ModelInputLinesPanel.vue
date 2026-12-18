<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { createInputLineDraft, INPUT_LINE_EXPORT_GATE, INPUT_CHANNEL_EXPORT_GATE } from "./modelInputLines";
import type { InputLineDraft, InputLineState } from "./modelInputLines";
import type { InputLinePlan } from "./modelInputLines";
import InputLineExportPanel from "./InputLineExportPanel.vue";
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
    commit: [value: { plan: InputLinePlan }];
}>();
const draft = shallowRef<InputLineDraft>();
const state = shallowRef<InputLineState>();
const selected = ref("");
const operation = ref("");
const targetChannel = ref("");
const reviewed = ref(false);
const loading = ref(false);
const exportBusy = ref(false);
const collectionReviewed = ref(false);
const errorMessage = ref("");
const status = ref("");
let controller: AbortController | undefined;
let generation = 0;
const pending = computed(() => Boolean(operation.value));
const selectedRow = computed(() => state.value?.rows.find((row) => String(row.id) === selected.value));
const disabled = computed(() => props.busy || loading.value || exportBusy.value);
const plan = computed(() => (draft.value && state.value?.outputQualified ? draft.value.plan() : undefined));
const channels = computed(() => [...new Set(state.value?.rows.map((row) => row.channel) ?? [])]);
watch([loading, exportBusy], () => emit("busy", loading.value || exportBusy.value), { flush: "sync" });
watch(
    [state, pending],
    () => {
        collectionReviewed.value = false;
    },
    { flush: "sync" },
);
watch(
    [selected, operation, targetChannel],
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
        operation.value = "";
        targetChannel.value = "";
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
            draft.value = createInputLineDraft(new Uint8Array(bytes), { profileId });
            state.value = draft.value.state();
            status.value = "Captured lines prepared in RAM. No line or operation is selected automatically.";
        } catch (error) {
            if (current !== generation) return;
            status.value = abort.signal.aborted
                ? "Line draft preparation cancelled; no draft was published."
                : "Line draft is unavailable; captured originals remain unchanged.";
            if (!abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Line draft preparation failed.";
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
function sync(message: string) {
    state.value = draft.value!.state();
    if (!state.value.rows.some((row) => String(row.id) === selected.value)) selected.value = "";
    operation.value = "";
    targetChannel.value = "";
    reviewed.value = false;
    errorMessage.value = "";
    status.value = message;
}
function apply() {
    if (disabled.value || !draft.value || !selectedRow.value || !operation.value || !reviewed.value) {
        errorMessage.value = "Select an existing line and operation, review the command and wait for idle state.";
        return;
    }
    try {
        const id = selectedRow.value.id;
        let changed: boolean;
        if (operation.value === "duplicate") changed = draft.value.duplicate(id);
        else if (operation.value === "up" || operation.value === "down")
            changed = draft.value.move(id, operation.value);
        else if (operation.value === "delete") changed = draft.value.remove(id);
        else if (operation.value === "channel") {
            if (!/^(0|[1-9]\d*)$/u.test(targetChannel.value))
                throw new Error("Choose an explicit captured target channel.");
            changed = draft.value.moveToChannel(id, Number(targetChannel.value));
        } else throw new Error("Only duplicate, up/down, delete and captured-channel commands are supported.");
        sync(
            changed
                ? draft.value.state().outputQualified
                    ? "Applied one reviewed RAM line command. Independently review source-bound output or collection commit; channel IDs/references and unrelated data are retained."
                    : INPUT_CHANNEL_EXPORT_GATE
                : "No bytes changed; history and the redo branch are unchanged.",
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "The line command was rejected.";
        status.value = "Command rejected. The last valid RAM draft and history are unchanged.";
    }
}
function history(direction: "undo" | "redo") {
    if (disabled.value || pending.value || !draft.value) {
        errorMessage.value = "Resolve pending operation text and wait for idle state before changing history.";
        return;
    }
    const changed = draft.value[direction]();
    sync(
        changed
            ? `${direction === "undo" ? "Undid" : "Redid"} a RAM line command, not a filesystem write.`
            : "No history change; the current RAM bytes are unchanged.",
    );
}
function reset() {
    if (disabled.value || !draft.value) {
        errorMessage.value = "Wait for an available idle RAM draft before resetting lines.";
        return;
    }
    draft.value.reset();
    selected.value = "";
    sync("Reset byte-for-byte to the immutable original; line history and pending operation were cleared.");
}
function display(raw: string | undefined) {
    if (raw === undefined) return "(absent; no default)";
    return raw.length > 256 ? `${raw.slice(0, 256)} (display truncated; complete data retained)` : raw;
}
function commitCollection() {
    if (disabled.value || pending.value || !plan.value || !collectionReviewed.value) {
        errorMessage.value =
            state.value && !state.value.outputQualified
                ? INPUT_CHANNEL_EXPORT_GATE
                : "Resolve pending commands, review the complete line plan and wait for idle state.";
        return;
    }
    emit("commit", { plan: plan.value });
}
</script>

<template>
    <section aria-label="RAM Inputs line draft" class="space-y-3 rounded-md border border-default p-3">
        <h6 class="font-semibold">Ordered Inputs line draft (RAM)</h6>
        <p>
            Duplicate an existing line adjacent to itself, move up/down within its captured channel, or delete it only
            if that channel retains another line. No blank/default insertion, channel/reference remapping, curve editing
            or firmware simulation.
        </p>
        <p role="status" aria-label="Inputs line export qualification gate">
            {{ state && !state.outputQualified ? INPUT_CHANNEL_EXPORT_GATE : INPUT_LINE_EXPORT_GATE }}
        </p>
        <p>
            Moving to a different already captured channel keeps every original channel represented and appends into the
            target group. Never renumber references. Source-bound offline output or a reversible RAM collection commit
            requires its own complete-plan review; source/radio writes remain disabled.
        </p>
        <p v-if="loading" role="status">Preparing bounded captured line fragments.</p>
        <UButton v-if="loading" @click="controller?.abort()">Cancel Inputs line draft preparation</UButton>
        <template v-if="state">
            <p aria-label="Inputs line draft state">
                {{ state.dirty ? "Unsaved RAM line changes" : "Clean RAM line draft" }}; {{ state.rows.length }}/64
                lines; {{ state.bytes }} bytes; undo {{ state.undoSteps }}, redo {{ state.redoSteps }}, discarded undo
                {{ state.discardedUndoSteps }}.
            </p>
            <label for="input-line-source" class="block">Captured line for RAM operation</label>
            <select
                id="input-line-source"
                v-model="selected"
                :disabled="disabled"
                class="rounded-md border border-default p-2"
            >
                <option value="">Choose an existing line</option>
                <option v-for="row in state.rows" :key="row.id" :value="String(row.id)">
                    Line {{ row.index }}; channel {{ row.channel }}; captured origin {{ row.originIndex }}
                </option>
            </select>
            <label for="input-line-operation" class="block">Inputs line RAM command</label>
            <select
                id="input-line-operation"
                v-model="operation"
                :disabled="disabled || !selectedRow"
                class="rounded-md border border-default p-2"
            >
                <option value="">Choose a command</option>
                <option value="duplicate" :disabled="!selectedRow?.canDuplicate">Duplicate after selected line</option>
                <option value="up" :disabled="!selectedRow?.canMoveUp">Move up within captured channel</option>
                <option value="down" :disabled="!selectedRow?.canMoveDown">Move down within captured channel</option>
                <option value="delete" :disabled="!selectedRow?.canDelete">
                    Delete (retain a line for this channel)
                </option>
                <option value="channel" :disabled="!selectedRow?.canDelete">Move to another captured channel</option>
            </select>
            <template v-if="operation === 'channel'">
                <label for="input-line-target-channel" class="block">Captured target input channel</label>
                <select
                    id="input-line-target-channel"
                    v-model="targetChannel"
                    :disabled="disabled || !selectedRow"
                    class="rounded-md border border-default p-2"
                >
                    <option value="">Choose a captured target</option>
                    <option
                        v-for="channel in channels"
                        :key="channel"
                        :value="channel"
                        :disabled="channel === selectedRow?.channel"
                    >
                        Native channel {{ channel }} (I{{ Number(channel) + 1 }})
                    </option>
                </select>
            </template>
            <label class="block"
                ><input
                    id="input-line-reviewed"
                    v-model="reviewed"
                    type="checkbox"
                    :disabled="disabled || !selectedRow || !operation"
                />I reviewed the line/order and explicit target assignment; keep channel IDs and references
                unchanged.</label
            >
            <UButton :disabled="disabled || !selectedRow || !operation || !reviewed" @click="apply"
                >Apply reviewed Inputs line command to RAM</UButton
            >
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="disabled || pending || !state.undoSteps" @click="history('undo')"
                    >Undo Inputs line command</UButton
                >
                <UButton :disabled="disabled || pending || !state.redoSteps" @click="history('redo')"
                    >Redo Inputs line command</UButton
                >
                <UButton
                    :disabled="disabled"
                    @click="
                        operation = '';
                        reviewed = false;
                    "
                    >Discard pending Inputs line command</UButton
                >
                <UButton :disabled="disabled" @click="reset">Reset Inputs lines to original</UButton>
            </div>
            <div class="overflow-x-auto">
                <table aria-label="RAM ordered Inputs lines" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col">Current line/channel</th>
                            <th scope="col">Captured fields and preserved metadata</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in state.rows" :key="row.id" class="border-b border-default">
                            <th scope="row">
                                Line {{ row.index }}; channel {{ row.channel }} (I{{ Number(row.channel) + 1 }});
                                captured origin {{ row.originIndex }}
                            </th>
                            <td>
                                <p v-for="field in row.fields" :key="field.key">
                                    {{ field.key }}: {{ display(field.raw) }}
                                </p>
                                <p v-for="field in row.preserved" :key="field.name">
                                    {{ field.name }}: {{ display(field.raw) }} (retained).
                                </p>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <ol aria-label="Inputs line command history">
                <li v-for="(command, index) in state.operations" :key="index">{{ command }}</li>
            </ol>
            <InputLineExportPanel
                v-if="!collectionMode && plan"
                :workspace="workspace"
                :file="file"
                :profile-id="profileId"
                :plan="plan"
                :revision="state.revision"
                :pending="pending"
                :busy="busy || loading"
                @busy="exportBusy = $event"
            />
            <section v-if="collectionMode" aria-label="Collection Inputs line commit" class="space-y-2">
                <p>
                    Commit only this source-bound line projection as one reversible RAM collection command. Names, radio
                    settings and notes stay unchanged; collection export remains separate.
                </p>
                <label class="block"
                    ><input
                        id="collection-lines-reviewed"
                        v-model="collectionReviewed"
                        type="checkbox"
                        :disabled="disabled || pending || !plan"
                    />I reviewed the complete captured line order/counts, explicit target assignments and unchanged
                    channel IDs/references, names and notes.</label
                >
                <UButton :disabled="disabled || pending || !plan || !collectionReviewed" @click="commitCollection"
                    >Apply reviewed Inputs lines to collection</UButton
                >
            </section>
        </template>
        <UButton
            :disabled="disabled"
            @click="emit('requestDiscard', 'close this Inputs line draft', () => emit('close'))"
            >Close Inputs line draft</UButton
        >
        <p v-if="status" role="status" aria-label="Inputs line draft status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
