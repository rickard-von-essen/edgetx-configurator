<script setup lang="ts">
import { ref, watch } from "vue";
import NativeReferenceSelect from "../../components/NativeReferenceSelect.vue";
import type { ModelInputsView } from "./modelInputs";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";

const props = defineProps<{
    context: ModelInputsView;
    modelValue: Readonly<Record<string, string>>;
    profileId: string;
    busy: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: Record<string, string>] }>();
const errorMessage = ref("");
watch([() => props.context, () => props.modelValue], () => {
    errorMessage.value = "";
});
function change(index: number, key: string, value: string) {
    if (
        props.busy ||
        !props.context.editable ||
        props.context.rows[index]?.fields.find((field) => field.inputKey === key)?.raw === undefined
    ) {
        errorMessage.value = "This input field is read-only, busy or absent; no default or pending edit was inserted.";
        return;
    }
    emit("update:modelValue", { ...props.modelValue, [key]: value });
}
function input(index: number, key: string, event: Event) {
    const element = event.currentTarget;
    if (!(element instanceof HTMLInputElement)) {
        errorMessage.value = "The existing Inputs field control is unavailable.";
        return;
    }
    change(index, key, element.value);
}
function channelLabel(raw: string | undefined) {
    return raw !== undefined && /^(0|[1-9]\d*)$/u.test(raw) && Number(raw) < POCKET_2_12_4.inputCount
        ? `I${Number(raw) + 1}`
        : "unresolved; no default";
}
</script>

<template>
    <section aria-label="Existing Inputs RAM editor" class="space-y-3 rounded-md border border-default p-3">
        <h6 class="font-semibold">Existing Inputs (RAM draft)</h6>
        <p>
            Only existing source, weight/offset, switch and flight-mode scalars can change. Captured line/channel order,
            modes, curves, trim, scale, names and every unowned byte are retained. No insert/copy/move/delete, channel
            remapping or automatic defaults.
        </p>
        <p>
            Input sources exclude NONE and virtual Inputs in the pinned Companion context. Profile-declared grammar does
            not prove actual model/hardware availability. Source changes do not reset trim/scale; those side effects
            require later qualification. No preview is a firmware simulation.
        </p>
        <ul v-if="context.issues.length" aria-label="Inputs editing limitations">
            <li v-for="issue in context.issues" :key="issue">{{ issue }}</li>
        </ul>
        <fieldset
            v-for="row in context.rows"
            :key="row.index"
            :disabled="busy || !context.editable"
            class="space-y-2 rounded-md border border-default p-2"
        >
            <legend>
                Native input line {{ row.index }}; captured channel {{ row.channel ?? "(absent)" }} (display
                {{ channelLabel(row.channel) }})
            </legend>
            <div v-for="field in row.fields" :key="field.key" class="space-y-1">
                <template v-if="field.raw !== undefined">
                    <label :for="`draft-input-${row.index}-${field.key}`" class="block">{{ field.label }}</label>
                    <input
                        :id="`draft-input-${row.index}-${field.key}`"
                        :value="modelValue[field.inputKey]"
                        :disabled="busy || !context.editable"
                        class="w-full rounded-md border border-default p-2"
                        @input="input(row.index, field.inputKey, $event)"
                    />
                    <NativeReferenceSelect
                        v-if="field.editor === 'source' || field.editor === 'switch'"
                        :id="`draft-input-${row.index}-${field.key}-picker`"
                        :label="`Input line ${row.index}: ${field.editor} choices`"
                        :model-value="modelValue[field.inputKey] ?? field.raw"
                        :kind="field.editor === 'source' ? 'source' : 'switch'"
                        :usage="field.editor === 'source' ? 'input-source' : 'generic'"
                        :profile-id="profileId"
                        :disabled="busy || !context.editable"
                        @update:model-value="change(row.index, field.inputKey, $event)"
                    />
                </template>
                <p v-else>{{ field.key }}: absent / read-only; no field is inserted.</p>
            </div>
            <p v-for="item in row.preserved" :key="item.name">
                {{ item.name }}: {{ item.raw ?? "(absent; no default)" }} (retained/read-only).
            </p>
        </fieldset>
        <p>
            Weight/offset accept -100..100 literal percent or already qualified native source tokens. Unknown references
            and curve/telemetry mappings are not guessed. Nine flight-mode bits are retained in order; 1 disables that
            mode, with FM0 first. Use an existing model Apply button to validate all pending name/timer/Inputs fields
            atomically.
        </p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
