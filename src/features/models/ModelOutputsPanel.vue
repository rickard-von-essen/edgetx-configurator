<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { NativeDocument } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import {
    createModelOutputsDraft,
    MODEL_OUTPUT_DEFAULTS,
    MODEL_OUTPUTS_GATE,
    MODEL_OUTPUTS_HISTORY_LIMIT,
    outputCenterMicroseconds,
    outputCenterNative,
    outputPercentNative,
    outputPercentText,
} from "./modelOutputs";
import type {
    ModelOutputValues,
    ModelOutputsCommand,
    ModelOutputsDraft,
    ModelOutputsEditorSnapshot,
    ModelOutputsPlan,
    ModelOutputsState,
} from "./modelOutputs";

const props = withDefaults(
    defineProps<{ document: NativeDocument; profileId: string | undefined; disabled?: boolean }>(),
    { disabled: false },
);
const emit = defineEmits<{ dirty: [value: boolean]; change: [snapshot: ModelOutputsEditorSnapshot] }>();
type Field = keyof ModelOutputValues;
type StagedRow = {
    readonly channel: number;
    readonly kind: "set" | "materialize";
    readonly values: Readonly<ModelOutputValues>;
};
const fields: readonly { key: Field; label: string }[] = [
    { key: "min", label: "Minimum" },
    { key: "max", label: "Maximum" },
    { key: "offset", label: "Subtrim" },
    { key: "ppmCenter", label: "Center" },
    { key: "name", label: "Name" },
    { key: "revert", label: "Direction" },
    { key: "symetrical", label: "Linear subtrim" },
    { key: "curve", label: "Curve" },
];
const draft = shallowRef<ModelOutputsDraft>();
const state = shallowRef<ModelOutputsState>();
const appliedPlan = shallowRef<ModelOutputsPlan>();
const selected = ref("");
const text = ref<Partial<Record<Field, string>>>({});
const stagedRows = shallowRef<readonly StagedRow[]>([]);
const stagedExtended = ref<0 | 1>();
const reviewed = ref(false);
const errorMessage = ref("");
const status = ref("");
const pending = computed(() => Object.keys(text.value).length > 0);
const hasStaged = computed(() => stagedRows.value.length > 0 || stagedExtended.value !== undefined);
const available = computed(
    () => props.profileId === POCKET_2_12_4.id && props.document.kind === "model" && state.value?.qualified === true,
);
const blocked = computed(() => props.disabled || !available.value);
const row = computed(() => state.value?.rows.find((item) => String(item.channel) === selected.value));
const stagedRow = computed(() => stagedRows.value.find((item) => String(item.channel) === selected.value));
const values = computed(() => stagedRow.value?.values ?? row.value?.values);
const canEdit = computed(() => Boolean(row.value?.editable && values.value));
const candidateExtended = computed(() => stagedExtended.value ?? state.value?.extendedLimits);
const dirty = computed(() => Boolean(state.value?.dirty || pending.value || hasStaged.value));

watch(dirty, (value) => emit("dirty", value), { immediate: true, flush: "sync" });
watch(
    [state, appliedPlan, text, stagedRows, stagedExtended],
    () => emit("change", { state: state.value, plan: appliedPlan.value, pending: pending.value || hasStaged.value }),
    { immediate: true, deep: true, flush: "post" },
);
watch(
    [selected, text, stagedRows, stagedExtended, state, () => props.disabled],
    () => {
        reviewed.value = false;
    },
    { deep: true, flush: "sync" },
);
watch(
    [() => props.document, () => props.profileId],
    () => {
        draft.value = undefined;
        state.value = undefined;
        appliedPlan.value = undefined;
        selected.value = "";
        text.value = {};
        stagedRows.value = [];
        stagedExtended.value = undefined;
        reviewed.value = false;
        errorMessage.value = "";
        status.value = "";
        try {
            if (props.document.kind !== "model" || props.profileId !== POCKET_2_12_4.id)
                throw new Error("An explicit source-qualified Pocket ELRS / EdgeTX 2.12.4 model profile is required.");
            draft.value = createModelOutputsDraft(props.document.originalBytes(), { profileId: props.profileId });
            sync("Captured Outputs prepared in RAM. No channel was selected or inserted automatically.");
        } catch (error) {
            errorMessage.value = error instanceof Error ? error.message : "Outputs preparation failed.";
            status.value = "Outputs unavailable; captured original bytes remain unchanged.";
        }
    },
    { immediate: true, flush: "sync" },
);
onBeforeUnmount(() => {
    emit("dirty", false);
    emit("change", { state: undefined, plan: undefined, pending: false });
});

function sync(message: string) {
    if (!draft.value) throw new Error("The captured Outputs RAM draft is unavailable.");
    appliedPlan.value = undefined;
    state.value = draft.value.state();
    appliedPlan.value = state.value.qualified ? draft.value.plan() : undefined;
    errorMessage.value = "";
    status.value = message;
}
function reject(message: string) {
    errorMessage.value = message;
}
function fieldText(key: Field) {
    const edited = text.value[key];
    if (edited !== undefined) return edited;
    const value = values.value?.[key];
    if (value === undefined) return "";
    if (key === "min" || key === "max" || key === "offset") return outputPercentText(key, Number(value));
    if (key === "ppmCenter") return String(outputCenterMicroseconds(Number(value)));
    return String(value);
}
function selectChannel(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLSelectElement)) return;
    const next = input.value;
    input.value = selected.value;
    if (blocked.value || pending.value) {
        reject(
            "Stage or explicitly discard pending Outputs text before selecting another channel; wait for idle state.",
        );
        return;
    }
    if (next !== "" && !state.value?.rows.some((item) => String(item.channel) === next)) {
        reject("Choose a current native output channel 0..31; a foreign channel cannot be inserted.");
        return;
    }
    selected.value = next;
    text.value = {};
    errorMessage.value = "";
}
function inputField(key: Field, event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return;
    const next = input.value;
    if (blocked.value || !row.value || !canEdit.value) {
        input.value = fieldText(key);
        reject("This output is unavailable, busy or opaque/read-only; no pending value was inserted.");
        return;
    }
    if (next === fieldText(key)) return;
    text.value = { ...text.value, [key]: next };
    errorMessage.value = "";
}
function integer(raw: string, minimum: number, maximum: number, label: string) {
    if (
        !/^-?(0|[1-9]\d*)$/u.test(raw) ||
        !Number.isSafeInteger(Number(raw)) ||
        Number(raw) < minimum ||
        Number(raw) > maximum
    )
        throw new Error(`${label} requires an exact integer ${minimum}..${maximum}; no rounding or clamping.`);
    return Number(raw);
}
function completeValues(): ModelOutputValues {
    const min = outputPercentNative("min", fieldText("min"));
    const max = outputPercentNative("max", fieldText("max"));
    const offset = outputPercentNative("offset", fieldText("offset"));
    integer(String(min), -500, 1000, "Minimum native value");
    integer(String(max), -1000, 500, "Maximum native value");
    integer(String(offset), -1000, 1000, "Subtrim native value");
    const ppmCenter = outputCenterNative(integer(fieldText("ppmCenter"), 1000, 2000, "Center in microseconds"));
    const name = fieldText("name");
    if (!/^[ A-Za-z0-9_.,-]{0,4}$/u.test(name))
        throw new Error(
            "Output name requires at most four ASCII characters: spaces, letters, digits, underscore, dot, comma or hyphen.",
        );
    const revert = integer(fieldText("revert"), 0, 1, "Direction") as 0 | 1;
    const symetrical = integer(fieldText("symetrical"), 0, 1, "Linear subtrim") as 0 | 1;
    const curve = integer(fieldText("curve"), 0, 0, "Curve None");
    return { min, max, offset, ppmCenter, name, revert, symetrical, curve };
}
function stageRow() {
    if (blocked.value || !row.value || !canEdit.value || !pending.value) {
        reject(
            "Choose an editable current output and enter explicit complete values before staging; wait for idle state.",
        );
        return;
    }
    try {
        const next: StagedRow = { channel: row.value.channel, kind: "set", values: completeValues() };
        const replacing = Boolean(stagedRow.value);
        stagedRows.value = [...stagedRows.value.filter((item) => item.channel !== next.channel), next].sort(
            (left, right) => left.channel - right.channel,
        );
        text.value = {};
        errorMessage.value = "";
        status.value = `${replacing ? "Explicitly replaced" : "Staged"} complete CH${next.channel + 1} values. RAM bytes and history are unchanged; review the whole atomic batch.`;
    } catch (error) {
        reject(error instanceof Error ? error.message : "Outputs staging rejected.");
    }
}
function materialize() {
    if (blocked.value || pending.value || !row.value?.canMaterialize || row.value.present || stagedRow.value) {
        reject(
            "Explicit materialization requires a current omitted, materializable channel with no pending text or staged row.",
        );
        return;
    }
    stagedRows.value = [
        ...stagedRows.value,
        { channel: row.value.channel, kind: "materialize" as const, values: { ...MODEL_OUTPUT_DEFAULTS } },
    ].sort((left, right) => left.channel - right.channel);
    status.value = `Staged complete source-proven zero defaults for CH${row.value.channel + 1}; nothing was inserted into RAM yet.`;
    errorMessage.value = "";
}
function changeExtended(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLSelectElement)) return;
    const next = input.value;
    input.value = stagedExtended.value === undefined ? "" : String(stagedExtended.value);
    if (
        blocked.value ||
        pending.value ||
        !state.value?.canSetExtendedLimits ||
        (next !== "" && next !== "0" && next !== "1")
    ) {
        reject("Resolve pending text and use the current qualified Extended limits flag while idle.");
        return;
    }
    stagedExtended.value = next === "" ? undefined : (Number(next) as 0 | 1);
    status.value =
        "Extended limits choice is staged only. The complete final batch must satisfy every captured output.";
    errorMessage.value = "";
}
function acknowledge(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    if (blocked.value || pending.value || !hasStaged.value) {
        reviewed.value = false;
        input.checked = false;
        reject("Resolve pending text and review a complete staged batch while idle.");
        return;
    }
    reviewed.value = input.checked;
}
function apply() {
    if (blocked.value || !draft.value || pending.value || !hasStaged.value || !reviewed.value) {
        reject(
            "Resolve pending text, stage explicit commands and acknowledge the whole current batch while idle before applying.",
        );
        return;
    }
    let accepted = false;
    try {
        const rows = stagedRows.value.map((item) => {
            const current = state.value?.rows.find((candidate) => candidate.channel === item.channel);
            if (
                !current ||
                (item.kind === "materialize" ? !current.canMaterialize || current.present : !current.editable)
            )
                throw new Error(`CH${item.channel + 1} is no longer a current editable or materializable output.`);
            return item.kind === "materialize"
                ? { kind: "materialize" as const, channel: item.channel }
                : { kind: "set" as const, channel: item.channel, values: item.values };
        });
        const command: ModelOutputsCommand =
            stagedExtended.value === undefined ? { rows } : { rows, extendedLimits: stagedExtended.value };
        const changed = draft.value.apply(command);
        accepted = true;
        sync(
            changed
                ? "Applied one complete reviewed atomic Outputs batch to RAM only."
                : "No bytes changed; history and redo remain unchanged.",
        );
        stagedRows.value = [];
        stagedExtended.value = undefined;
        reviewed.value = false;
    } catch (error) {
        reject(error instanceof Error ? error.message : "Outputs atomic batch rejected.");
        status.value = accepted
            ? "RAM batch accepted, but complete applied-plan review failed; no output plan was published. Applied state and staged commands remain visible."
            : "Entire batch rejected; pending staged values, last valid RAM bytes and history remain unchanged. No flag-only change or clamp.";
    }
}
function discardPending() {
    if (blocked.value) {
        reject("Wait for an available idle Outputs draft before discarding pending text.");
        return;
    }
    text.value = {};
    reviewed.value = false;
    errorMessage.value = "";
    status.value = "Discarded pending text only; staged commands and earlier applied RAM history remain intact.";
}
function discardStaged() {
    if (blocked.value || pending.value) {
        reject("Explicitly discard pending text first and wait for idle state before discarding staged commands.");
        return;
    }
    stagedRows.value = [];
    stagedExtended.value = undefined;
    reviewed.value = false;
    errorMessage.value = "";
    status.value = "Discarded staged commands only; earlier applied RAM changes and undo/redo history remain intact.";
}
function history(direction: "undo" | "redo") {
    if (blocked.value || !draft.value || pending.value || hasStaged.value) {
        reject(
            "Explicitly discard pending text and staged commands before changing Outputs history; wait for idle state.",
        );
        return;
    }
    try {
        const changed = draft.value[direction]();
        sync(
            changed
                ? `${direction === "undo" ? "Undid" : "Redid"} one RAM-only Outputs batch.`
                : "No history change; RAM bytes are unchanged.",
        );
    } catch (error) {
        reject(error instanceof Error ? error.message : "Outputs history change rejected.");
    }
}
function reset() {
    if (blocked.value || !draft.value || pending.value || hasStaged.value) {
        reject(
            "Explicitly discard pending text and staged commands before resetting applied Outputs RAM history; wait for idle state.",
        );
        return;
    }
    try {
        draft.value.reset();
        selected.value = "";
        sync("Reset byte-for-byte to the captured original; applied RAM history cleared.");
    } catch (error) {
        reject(error instanceof Error ? error.message : "Outputs reset rejected.");
    }
}
function displayFields(value: Readonly<ModelOutputValues>) {
    return [
        `Minimum: ${value.min} native; ${outputPercentText("min", value.min)}%`,
        `Maximum: ${value.max} native; ${outputPercentText("max", value.max)}%`,
        `Subtrim: ${value.offset} native; ${outputPercentText("offset", value.offset)}%`,
        `Center: ${value.ppmCenter} native; ${outputCenterMicroseconds(value.ppmCenter)} µs`,
        `Name: ${JSON.stringify(value.name)}`,
        `Direction: ${value.revert} native; ${value.revert === 0 ? "Normal" : "Reversed"}`,
        `Linear subtrim: ${value.symetrical} native flag`,
        `Curve: ${value.curve} native; ${value.curve === 0 ? "None" : "unsupported/read-only"}`,
    ];
}
function rawText(value: string | undefined) {
    return value === undefined
        ? "(absent; no default)"
        : value.length > 256
          ? `${value.slice(0, 256)} (display truncated; original retained)`
          : value;
}
function userMessage(value: string) {
    return value.replace(/\bsymetrical\b/gu, "Linear subtrim");
}
</script>

<template>
    <section
        data-testid="outputs-panel"
        aria-label="RAM Outputs editor"
        class="space-y-3 rounded-md border border-default p-3"
    >
        <h6 class="font-semibold">Outputs (RAM only)</h6>
        <p data-testid="outputs-gate" role="status" aria-label="Outputs qualification gate">{{ MODEL_OUTPUTS_GATE }}</p>
        <p>
            Source-qualified Pocket ELRS / EdgeTX 2.12.4 only. This editor changes RAM only; qualified offline output
            and collection apply require their own complete applied-plan review. No source or radio writes. Curve None
            (native 0) is the only supported curve; GV values, unsupported names, custom curves and incomplete rows
            remain opaque/read-only.
        </p>
        <p>Linear subtrim exposes the exact binary native flag; its On/Off polarity is not inferred.</p>
        <p>
            Percent text is exact to 0.1%: minimum = (native − 1000)/10, maximum = (native + 1000)/10, subtrim =
            native/10. Center = 1500 + native µs, integer only. No rounding, clamping or implicit insertion. Equal
            endpoints, zero travel and subtrim outside the endpoint interval are allowed. Native minimum −500..1000,
            maximum −1000..500, subtrim −1000..1000, center −500..500. Normal limits additionally require minimum native
            0..1000 and maximum native −1000..0.
        </p>
        <p>
            Extended limits disable is deliberately safer than Pocket's flag-only toggle and differs from Companion
            clamping: the whole final batch is rejected if any captured endpoint is invalid or unknowable. Stage all
            needed CH1..CH32 corrections with the flag before review; staging alone never changes RAM.
        </p>
        <template v-if="state">
            <p data-testid="outputs-state" aria-label="Outputs draft state">
                {{ state.dirty ? "Unsaved applied Outputs RAM changes" : "Clean applied Outputs RAM" }};
                {{ pending ? "pending text" : "no pending text" }}; {{ stagedRows.length }} staged rows;
                {{ state.bytes }} bytes; revision {{ state.revision }}; undo {{ state.undoSteps }}, redo
                {{ state.redoSteps }}, discarded undo {{ state.discardedUndoSteps }}. History bounded to
                {{ MODEL_OUTPUTS_HISTORY_LIMIT }} batches.
            </p>
            <ul v-if="state.issues.length" aria-label="Outputs editing limitations">
                <li v-for="issue in state.issues" :key="issue">{{ userMessage(issue) }}</li>
            </ul>
            <label for="outputs-channel" class="block">Output channel</label>
            <select
                id="outputs-channel"
                data-testid="outputs-channel"
                :value="selected"
                :disabled="blocked || pending"
                class="rounded-md border border-default p-2"
                @change="selectChannel"
            >
                <option value="">Choose a channel explicitly</option>
                <option v-for="item in state.rows" :key="item.channel" :value="String(item.channel)">
                    CH{{ item.channel + 1 }} (native {{ item.channel }}):
                    {{ item.present ? (item.editable ? "existing" : "opaque/read-only") : "omitted" }}
                </option>
            </select>
            <template v-if="row">
                <p data-testid="outputs-selected-state">
                    CH{{ row.channel + 1 }}:
                    {{
                        row.present
                            ? row.editable
                                ? "existing editable row"
                                : "opaque/read-only row"
                            : "omitted; selection does not insert defaults"
                    }}.
                </p>
                <ul v-if="row.issues.length" aria-label="Selected output limitations">
                    <li v-for="issue in row.issues" :key="issue">{{ userMessage(issue) }}</li>
                </ul>
                <template v-if="!row.present">
                    <p>
                        Explicit source-proven defaults: Minimum native 0 / −100%, Maximum native 0 / 100%, Subtrim
                        native 0 / 0%, Center native 0 / 1500 µs, Name "", Direction Normal 0, Linear subtrim native 0,
                        Curve None 0. All eight fields are materialized together.
                    </p>
                    <p>
                        Review and apply explicit default materialization first; only the resulting complete RAM row can
                        then be edited.
                    </p>
                    <UButton
                        id="outputs-materialize"
                        data-testid="outputs-materialize"
                        :disabled="blocked || pending || !row.canMaterialize || Boolean(stagedRow)"
                        @click="materialize"
                        >Stage explicit default output materialization</UButton
                    >
                </template>
                <fieldset v-if="canEdit" :disabled="blocked" class="space-y-2 rounded-md border border-default p-2">
                    <legend>Complete CH{{ row.channel + 1 }} values for staging</legend>
                    <template
                        v-for="field in fields.filter((item) => ['min', 'max', 'offset'].includes(item.key))"
                        :key="field.key"
                    >
                        <label :for="`outputs-${field.key}`" class="block">{{ field.label }} (%)</label>
                        <input
                            :id="`outputs-${field.key}`"
                            :data-testid="`outputs-${field.key}`"
                            :value="fieldText(field.key)"
                            inputmode="decimal"
                            :disabled="blocked"
                            class="rounded-md border border-default p-2"
                            @input="inputField(field.key, $event)"
                        />
                    </template>
                    <label for="outputs-center" class="block">Center (µs, integer 1000..2000)</label>
                    <input
                        id="outputs-center"
                        data-testid="outputs-center"
                        :value="fieldText('ppmCenter')"
                        inputmode="numeric"
                        :disabled="blocked"
                        class="rounded-md border border-default p-2"
                        @input="inputField('ppmCenter', $event)"
                    />
                    <label for="outputs-name" class="block">Output name (0..4 ASCII characters)</label>
                    <input
                        id="outputs-name"
                        data-testid="outputs-name"
                        :value="fieldText('name')"
                        :disabled="blocked"
                        class="rounded-md border border-default p-2"
                        @input="inputField('name', $event)"
                    />
                    <label for="outputs-direction" class="block">Output direction</label>
                    <select
                        id="outputs-direction"
                        data-testid="outputs-direction"
                        :value="fieldText('revert')"
                        :disabled="blocked"
                        class="rounded-md border border-default p-2"
                        @change="inputField('revert', $event)"
                    >
                        <option value="0">Normal (native 0)</option>
                        <option value="1">Reversed (native 1)</option>
                    </select>
                    <label for="outputs-linear-subtrim" class="block">Linear subtrim</label>
                    <select
                        id="outputs-linear-subtrim"
                        data-testid="outputs-linear-subtrim"
                        :value="fieldText('symetrical')"
                        :disabled="blocked"
                        class="rounded-md border border-default p-2"
                        @change="inputField('symetrical', $event)"
                    >
                        <option value="0">Native 0</option>
                        <option value="1">Native 1</option>
                    </select>
                    <label for="outputs-curve" class="block">Output curve (only qualified None)</label>
                    <select
                        id="outputs-curve"
                        data-testid="outputs-curve"
                        :value="fieldText('curve')"
                        :disabled="blocked"
                        class="rounded-md border border-default p-2"
                        @change="inputField('curve', $event)"
                    >
                        <option value="0">None (native 0)</option>
                    </select>
                    <p>
                        Staging checks complete input grammar and broad native ranges; the candidate Extended flag and
                        all captured rows are validated together at final apply.
                    </p>
                    <UButton
                        id="outputs-stage-row"
                        data-testid="outputs-stage-row"
                        :disabled="blocked || !pending"
                        @click="stageRow"
                        >{{
                            stagedRow
                                ? "Replace selected staged output with complete values"
                                : "Stage complete output values"
                        }}</UButton
                    >
                </fieldset>
            </template>
            <label for="outputs-extended" class="block">Stage global Extended limits</label>
            <select
                id="outputs-extended"
                data-testid="outputs-extended"
                :value="stagedExtended === undefined ? '' : String(stagedExtended)"
                :disabled="blocked || pending || !state.canSetExtendedLimits"
                class="rounded-md border border-default p-2"
                @change="changeExtended"
            >
                <option value="">No staged flag change</option>
                <option value="0">Disable (native 0)</option>
                <option value="1">Enable (native 1)</option>
            </select>
            <section
                data-testid="outputs-batch-review"
                aria-label="Proposed atomic Outputs batch"
                class="space-y-2 rounded-md border border-default p-2"
            >
                <h6 class="font-semibold">Proposed atomic batch — not applied</h6>
                <p>
                    Captured/applied Extended limits: {{ state.extendedLimits ?? "(unsupported/absent)" }}; proposed
                    final Extended limits: {{ candidateExtended ?? "(unsupported/absent)" }};
                    {{ stagedExtended === undefined ? "no explicit flag command" : "explicit flag command staged" }}.
                </p>
                <p v-if="!hasStaged">No commands staged; selecting a channel is not a command.</p>
                <table
                    v-if="stagedRows.length"
                    aria-label="Complete staged output values"
                    class="w-full text-left text-sm"
                >
                    <thead>
                        <tr>
                            <th>Channel / explicit command</th>
                            <th>All proposed fields and display units</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="item in stagedRows"
                            :key="item.channel"
                            :data-testid="`outputs-staged-${item.channel}`"
                            class="border-b border-default align-top"
                        >
                            <th>
                                CH{{ item.channel + 1 }} / native {{ item.channel }} /
                                {{
                                    item.kind === "materialize"
                                        ? "materialize source-proven defaults"
                                        : "set complete values"
                                }}
                            </th>
                            <td>
                                <p v-for="line in displayFields(item.values)" :key="line">{{ line }}</p>
                            </td>
                        </tr>
                    </tbody>
                </table>
                <label class="block"
                    ><input
                        id="outputs-reviewed"
                        data-testid="outputs-reviewed"
                        type="checkbox"
                        :checked="reviewed"
                        :disabled="blocked || pending || !hasStaged"
                        @change="acknowledge"
                    />
                    I reviewed every complete staged row, native/display units and the final Extended limits flag for
                    one atomic RAM-only batch.</label
                >
                <UButton
                    id="outputs-apply"
                    data-testid="outputs-apply"
                    :disabled="blocked || pending || !hasStaged || !reviewed"
                    @click="apply"
                    >Apply reviewed Outputs batch to RAM</UButton
                >
            </section>
            <UButton
                id="outputs-discard-pending"
                data-testid="outputs-discard-pending"
                :disabled="blocked || !pending"
                @click="discardPending"
                >Discard pending Outputs text only</UButton
            >
            <UButton
                id="outputs-discard-staged"
                data-testid="outputs-discard-staged"
                :disabled="blocked || pending || !hasStaged"
                @click="discardStaged"
                >Discard staged Outputs commands only</UButton
            >
            <UButton
                id="outputs-undo"
                data-testid="outputs-undo"
                :disabled="blocked || pending || hasStaged || !state.undoSteps"
                @click="history('undo')"
                >Undo Outputs batch</UButton
            >
            <UButton
                id="outputs-redo"
                data-testid="outputs-redo"
                :disabled="blocked || pending || hasStaged || !state.redoSteps"
                @click="history('redo')"
                >Redo Outputs batch</UButton
            >
            <UButton
                id="outputs-reset"
                data-testid="outputs-reset"
                :disabled="blocked || pending || hasStaged || (!state.dirty && !state.undoSteps && !state.redoSteps)"
                @click="reset"
                >Reset applied Outputs RAM to original</UButton
            >
            <section
                data-testid="outputs-applied-plan"
                aria-label="Complete applied Outputs final plan"
                class="space-y-2 rounded-md border border-default p-2"
            >
                <h6 class="font-semibold">Complete APPLIED final plan — RAM only, not transient history</h6>
                <p>
                    Current Extended limits: {{ state.extendedLimits ?? "(unsupported/absent)" }}; original-bound final
                    flag command: {{ appliedPlan?.extendedLimits ?? "(unchanged)" }}.
                </p>
                <p v-if="!appliedPlan?.changes.length">No applied final row differences from the captured original.</p>
                <table
                    v-if="appliedPlan?.changes.length"
                    aria-label="Complete applied final output values"
                    class="w-full text-left text-sm"
                >
                    <thead>
                        <tr>
                            <th>Channel / source provenance</th>
                            <th>All applied final fields and units</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="item in appliedPlan.changes"
                            :key="item.channel"
                            :data-testid="`outputs-applied-${item.channel}`"
                            class="border-b border-default align-top"
                        >
                            <th>CH{{ item.channel + 1 }} / native {{ item.channel }} / {{ item.kind }}</th>
                            <td>
                                <p v-for="line in displayFields(item.values)" :key="line">{{ line }}</p>
                            </td>
                        </tr>
                    </tbody>
                </table>
                <p>
                    Offline output and collection apply are reviewed separately; this RAM plan confirms neither saving
                    nor a destination. No source or radio writes.
                </p>
            </section>
            <details>
                <summary>Captured/current Outputs inventory (all 32 channels)</summary>
                <table
                    data-testid="outputs-inventory"
                    aria-label="Captured and applied Outputs inventory"
                    class="w-full text-left text-sm"
                >
                    <thead>
                        <tr>
                            <th>Channel / presence</th>
                            <th>Current applied fields (not staged)</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="item in state.rows"
                            :key="item.channel"
                            :data-testid="`outputs-inventory-${item.channel}`"
                            class="border-b border-default align-top"
                        >
                            <th>
                                CH{{ item.channel + 1 }} / native {{ item.channel }} /
                                {{ item.present ? (item.editable ? "editable" : "opaque/read-only") : "omitted" }}
                            </th>
                            <td>
                                <template v-if="item.editable && item.values"
                                    ><p v-for="line in displayFields(item.values)" :key="line">{{ line }}</p></template
                                >
                                <template v-else-if="item.present"
                                    ><p v-for="field in fields" :key="field.key">
                                        {{ field.label }}: {{ rawText(item.raw[field.key]) }} (retained/read-only)
                                    </p></template
                                >
                                <p v-else>Omitted; no implicit defaults or insertion.</p>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </details>
            <ol aria-label="Bounded Outputs RAM history">
                <li v-for="(operation, index) in state.operations" :key="index">{{ operation }}</li>
            </ol>
        </template>
        <p v-if="status" data-testid="outputs-status" role="status">{{ status }}</p>
        <p v-if="errorMessage" data-testid="outputs-error" role="alert" class="text-error">
            {{ userMessage(errorMessage) }}
        </p>
    </section>
</template>
