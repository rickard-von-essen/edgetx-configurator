<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { createMixWorkbench, MIX_WORKBENCH_GATE } from "./modelMixWorkbench";
import type { MixWorkbench, MixWorkbenchState, MixWorkbenchPlan } from "./modelMixWorkbench";
import MixExportPanel from "./MixExportPanel.vue";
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
    commit: [value: { plan: MixWorkbenchPlan }];
}>();
const draft = shallowRef<MixWorkbench>();
const state = shallowRef<MixWorkbenchState>();
const selected = ref("");
const operation = ref("");
const target = ref("");
const trim = ref("");
const precision = ref("");
const up = ref("");
const down = ref("");
const reviewed = ref(false);
const loading = ref(false);
const exportBusy = ref(false);
const collectionReviewed = ref(false);
const errorMessage = ref("");
const status = ref("");
let controller: AbortController | undefined;
let generation = 0;
const selectedRow = computed(() => state.value?.rows.find((row) => String(row.id) === selected.value));
const disabled = computed(() => props.busy || loading.value || exportBusy.value);
const pending = computed(() => Boolean(operation.value));
const plan = computed(() => (state.value ? draft.value?.plan() : undefined));
const timing = computed(() => operation.value === "delay" || operation.value === "speed");
const channels = Array.from({ length: 32 }, (_, channel) => channel);
watch([loading, exportBusy], () => emit("busy", loading.value || exportBusy.value), { flush: "sync" });
watch(
    [state, pending],
    () => {
        collectionReviewed.value = false;
    },
    { flush: "sync" },
);
watch(
    [selected, operation, target, trim, precision, up, down, state],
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
function clearCommand() {
    operation.value = "";
    target.value = "";
    trim.value = "";
    precision.value = "";
    up.value = "";
    down.value = "";
    reviewed.value = false;
}
watch(
    operation,
    () => {
        target.value = "";
        trim.value = "";
        precision.value = "";
        up.value = "";
        down.value = "";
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
        clearCommand();
        errorMessage.value = "";
        status.value = "";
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
            draft.value = createMixWorkbench(new Uint8Array(bytes), { profileId });
            state.value = draft.value.state();
            status.value =
                "Captured Mixes workbench prepared in RAM. No line, command or target was selected automatically.";
        } catch (error) {
            if (current !== generation) return;
            status.value = abort.signal.aborted
                ? "Mixes workbench preparation cancelled; no draft was published."
                : "Mixes workbench unavailable; captured originals remain unchanged.";
            if (!abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Mixes workbench preparation failed.";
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
    clearCommand();
    errorMessage.value = "";
    status.value = message;
}
function number(raw: string, maximum: number, label: string) {
    if (!/^(0|[1-9]\d*)$/u.test(raw) || Number(raw) > maximum)
        throw new Error(`${label} requires an explicit integer 0..${maximum}.`);
    return Number(raw);
}
function seconds(raw: string, scale: string) {
    if (!/^(0|[1-9]\d*)$/u.test(raw) || Number(raw) > 250 || (scale !== "0" && scale !== "1")) return "incomplete";
    return (Number(raw) / (scale === "0" ? 10 : 100)).toFixed(scale === "0" ? 1 : 2) + " s";
}
function apply() {
    if (disabled.value || !draft.value || !selectedRow.value || !operation.value || !reviewed.value) {
        errorMessage.value = "Select a current line and command, review the complete command and wait for idle state.";
        return;
    }
    try {
        const id = selectedRow.value.id;
        let changed: boolean;
        if (operation.value === "trim") changed = draft.value.setTrim(id, number(trim.value, 1, "Trim"));
        else if (operation.value === "delay" || operation.value === "speed")
            changed = draft.value.setTiming(id, operation.value, {
                precision: number(precision.value, 1, "Precision"),
                up: number(up.value, 250, "Up ticks"),
                down: number(down.value, 250, "Down ticks"),
            });
        else if (operation.value === "duplicate") changed = draft.value.duplicate(id);
        else if (operation.value === "up" || operation.value === "down")
            changed = draft.value.move(id, operation.value);
        else if (operation.value === "delete") changed = draft.value.remove(id);
        else if (operation.value === "copy-channel" || operation.value === "move-channel")
            changed = draft.value.assign(
                id,
                number(target.value, 31, "Destination"),
                operation.value === "copy-channel" ? "copy" : "move",
            );
        else throw new Error("Unsupported Mixes workbench command.");
        sync(
            changed
                ? "Applied one reviewed RAM Mixes command. Independently review the complete source-bound output or collection plan."
                : "No bytes changed; history and pending redo remain unchanged.",
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "Mixes command rejected.";
        status.value = "Command rejected; the last valid RAM bytes and history remain unchanged.";
    }
}
function history(direction: "undo" | "redo") {
    if (disabled.value || pending.value || !draft.value) {
        errorMessage.value = "Clear the pending command and wait for idle state before changing history.";
        return;
    }
    draft.value[direction]();
    sync(`${direction === "undo" ? "Undid" : "Redid"} a RAM-only command; no captured file was changed.`);
}
function reset() {
    if (disabled.value || !draft.value) {
        errorMessage.value = "Wait for an available idle workbench before resetting.";
        return;
    }
    draft.value.reset();
    selected.value = "";
    sync("Reset byte-for-byte to the captured original; pending commands and RAM history cleared.");
}
function clearPending() {
    if (disabled.value) {
        errorMessage.value = "Wait for idle state before clearing pending commands.";
        return;
    }
    clearCommand();
}
function selectLine(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLSelectElement)) return;
    const next = input.value;
    input.value = selected.value;
    if (disabled.value || pending.value) {
        errorMessage.value = "Clear the pending command and wait for idle state before selecting another line.";
        return;
    }
    selected.value = next;
}
function close() {
    if (disabled.value) {
        errorMessage.value = "Wait for idle state before closing the workbench.";
        return;
    }
    emit("requestDiscard", "close the RAM Mixes workbench", () => emit("close"));
}
function commitCollection() {
    if (disabled.value || pending.value || !plan.value || !collectionReviewed.value) {
        errorMessage.value =
            "Resolve pending commands, independently review the complete workbench plan and wait for idle state.";
        return;
    }
    emit("commit", { plan: plan.value });
}
function display(raw: string | undefined) {
    return raw === undefined
        ? "(absent; no default)"
        : raw.length > 256
          ? raw.slice(0, 256) + " (display truncated; complete data retained)"
          : raw;
}
</script>

<template>
    <section aria-label="RAM Mixes workbench" class="space-y-3 rounded-md border border-default p-3">
        <h6 class="font-semibold">Mixes trim, timing and ordered lines (RAM)</h6>
        <p role="status" aria-label="Mixes workbench qualification gate">{{ MIX_WORKBENCH_GATE }}</p>
        <p>
            Native destination 0..31 means CH1..CH32. Duplicate copies the complete line after itself. Up/down swaps
            only within a channel; across a boundary it changes the destination by one. Explicit copy/move appends to
            the target channel group. Delete may remove a channel's last line or all lines; channel IDs and references
            are never renumbered. No blank/default insertion.
        </p>
        <p>
            Trim: 0 = Yes, 1 = No. Timing: raw ticks 0..250; precision 0 = 0.1 s/tick, 1 = 0.01 s/tick. Enter precision
            and both directions explicitly; precision changes never rescale raw values automatically. Missing or
            unsupported groups remain read-only.
        </p>
        <UButton v-if="loading" @click="controller?.abort()">Cancel Mixes workbench preparation</UButton>
        <template v-if="state">
            <p aria-label="Mixes workbench state">
                {{ state.dirty ? "Unsaved RAM Mixes changes" : "Clean RAM Mixes workbench" }};
                {{ state.rows.length }}/64 lines; {{ state.bytes }} bytes; undo {{ state.undoSteps }}, redo
                {{ state.redoSteps }}, discarded undo {{ state.discardedUndoSteps }}.
            </p>
            <label for="mix-workbench-line" class="block">Captured Mixes line</label>
            <select id="mix-workbench-line" :value="selected" :disabled="disabled || pending" @change="selectLine">
                <option value="">Choose an existing line</option>
                <option v-for="row in state.rows" :key="row.id" :value="String(row.id)">
                    Line {{ row.index }}; CH{{ Number(row.channel) + 1 }}; captured origin {{ row.originIndex }}
                </option>
            </select>
            <label for="mix-workbench-command" class="block">Mixes workbench command</label>
            <select id="mix-workbench-command" v-model="operation" :disabled="disabled || !selectedRow">
                <option value="">Choose a command</option>
                <option value="trim" :disabled="selectedRow?.trim === undefined">Set existing trim</option>
                <option value="delay" :disabled="!selectedRow?.delay">Set complete existing delay group</option>
                <option value="speed" :disabled="!selectedRow?.speed">Set complete existing speed group</option>
                <option value="duplicate" :disabled="!selectedRow?.canDuplicate">Duplicate after selected line</option>
                <option value="up" :disabled="!selectedRow?.canMoveUp">Move up (swap or destination -1)</option>
                <option value="down" :disabled="!selectedRow?.canMoveDown">Move down (swap or destination +1)</option>
                <option value="copy-channel" :disabled="!selectedRow?.canDuplicate">Copy to explicit channel</option>
                <option value="move-channel">Move to explicit channel</option>
                <option value="delete">Delete selected line</option>
            </select>
            <template v-if="operation === 'trim'">
                <label for="mix-workbench-trim" class="block">New trim setting</label>
                <select id="mix-workbench-trim" v-model="trim" :disabled="disabled">
                    <option value="">Choose Yes or No</option>
                    <option value="0">Yes (native 0)</option>
                    <option value="1">No (native 1)</option>
                </select>
            </template>
            <template v-if="timing">
                <label for="mix-workbench-precision" class="block">New timing precision</label>
                <select id="mix-workbench-precision" v-model="precision" :disabled="disabled">
                    <option value="">Choose precision</option>
                    <option value="0">0.1 s per raw tick (native 0)</option>
                    <option value="1">0.01 s per raw tick (native 1)</option>
                </select>
                <label for="mix-workbench-up" class="block">New up raw ticks (0..250)</label>
                <input id="mix-workbench-up" v-model="up" inputmode="numeric" :disabled="disabled" />
                <label for="mix-workbench-down" class="block">New down raw ticks (0..250)</label>
                <input id="mix-workbench-down" v-model="down" inputmode="numeric" :disabled="disabled" />
                <p aria-label="Mixes timing seconds">
                    Explicit {{ operation }}: up {{ seconds(up, precision) }}, down {{ seconds(down, precision) }}.
                </p>
            </template>
            <template v-if="operation === 'copy-channel' || operation === 'move-channel'">
                <label for="mix-workbench-channel" class="block">Explicit destination channel</label>
                <select id="mix-workbench-channel" v-model="target" :disabled="disabled">
                    <option value="">Choose a target channel</option>
                    <option v-for="channel in channels" :key="channel" :value="String(channel)">
                        Native {{ channel }} (CH{{ channel + 1 }})
                    </option>
                </select>
            </template>
            <p v-if="operation" aria-label="Mixes command review">
                Review line {{ selectedRow?.index }} (origin {{ selectedRow?.originIndex }}), native channel
                {{ selectedRow?.channel }}: {{ operation }}{{ target ? ` to native ${target}` : ""
                }}{{ trim ? `; trim ${trim}` : "" }}.
                {{
                    timing
                        ? `Precision ${precision || "(choose)"}, up ${up || "(enter)"}, down ${down || "(enter)"} raw ticks.`
                        : ""
                }}
                {{
                    operation === "delete"
                        ? "The selected line will be removed, even if it is the last line of its channel."
                        : ""
                }}
            </p>
            <label class="block"
                ><input
                    id="mix-workbench-reviewed"
                    v-model="reviewed"
                    type="checkbox"
                    :disabled="disabled || !selectedRow || !operation"
                />
                I reviewed this complete RAM-only command, its line order and explicit values; no qualified
                output.</label
            >
            <UButton :disabled="disabled || !selectedRow || !operation || !reviewed" @click="apply"
                >Apply reviewed Mixes RAM command</UButton
            >
            <UButton :disabled="disabled || !pending" @click="clearPending">Clear pending Mixes command</UButton>
            <UButton :disabled="disabled || pending || !state.undoSteps" @click="history('undo')"
                >Undo Mixes workbench</UButton
            >
            <UButton :disabled="disabled || pending || !state.redoSteps" @click="history('redo')"
                >Redo Mixes workbench</UButton
            >
            <UButton
                :disabled="disabled || (!pending && !state.dirty && !state.undoSteps && !state.redoSteps)"
                @click="reset"
                >Reset Mixes workbench to original</UButton
            >
            <div class="overflow-x-auto">
                <table aria-label="Ordered Mixes workbench inventory" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th>Line / origin / destination</th>
                            <th>Captured fields (no simulation)</th>
                            <th>Trim / timing / preserved metadata</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in state.rows" :key="row.id" class="border-b border-default align-top">
                            <th>
                                Line {{ row.index }} / origin {{ row.originIndex }} / CH{{ Number(row.channel) + 1 }}
                            </th>
                            <td>
                                <p v-for="field in row.fields" :key="field.key">
                                    {{ field.key }}: {{ display(field.raw) }}
                                </p>
                            </td>
                            <td>
                                <p>
                                    Trim:
                                    {{
                                        row.trim === undefined
                                            ? "read-only; inspect captured raw value"
                                            : row.trim === 0
                                              ? "Yes"
                                              : "No"
                                    }}
                                </p>
                                <p v-for="kind in ['delay', 'speed'] as const" :key="kind">
                                    {{ kind }}:
                                    {{
                                        row[kind]
                                            ? `up ${seconds(String(row[kind]!.up), String(row[kind]!.precision))}, down ${seconds(String(row[kind]!.down), String(row[kind]!.precision))}`
                                            : "read-only; incomplete or unsupported captured group"
                                    }}
                                </p>
                                <p v-for="field in row.preserved" :key="field.name">
                                    {{ field.name }}: {{ display(field.raw) }}
                                </p>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <ol aria-label="Mixes workbench RAM history">
                <li v-for="(label, index) in state.operations" :key="index">{{ label }}</li>
            </ol>
            <MixExportPanel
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
            <section v-else-if="collectionMode && plan" aria-label="Complete Mixes workbench collection plan">
                <p>
                    Apply every final origin/destination, copy/deletion and trim/timing value against this exact current
                    collection model. No partial plan or source/radio write.
                </p>
                <p v-for="(line, index) in plan.lines" :key="index">
                    Final line {{ index }}: {{ JSON.stringify(line) }}
                </p>
                <p v-if="!plan.lines.length">Complete deletion plan: no Mixes lines remain.</p>
                <label class="block"
                    ><input
                        id="collection-mix-workbench-reviewed"
                        v-model="collectionReviewed"
                        type="checkbox"
                        :disabled="disabled || pending"
                    />
                    I reviewed the complete Mixes workbench collection plan, retained references and unchanged
                    names/notes/RF data.</label
                >
                <UButton :disabled="disabled || pending || !collectionReviewed" @click="commitCollection"
                    >Apply reviewed Mixes workbench to collection</UButton
                >
            </section>
        </template>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
        <p role="status" aria-live="polite">{{ status }}</p>
        <UButton :disabled="disabled" @click="close">Close Mixes workbench</UButton>
    </section>
</template>
