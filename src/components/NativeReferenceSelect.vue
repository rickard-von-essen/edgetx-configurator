<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { POCKET_2_12_4 } from "../domain/edgetx/profile";
import { nativeReferenceChoices, nativeReferenceView, selectNativeReference } from "../domain/edgetx/referenceOptions";
import type {
    NativeReferenceChoice,
    NativeReferenceKind,
    NativeReferenceUsage,
} from "../domain/edgetx/referenceOptions";

const props = defineProps<{
    id: string;
    label: string;
    modelValue: string;
    kind: NativeReferenceKind;
    profileId?: string;
    disabled?: boolean;
    readOnly?: boolean;
    usage?: NativeReferenceUsage;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const errorMessage = ref("");
const current = computed(() => nativeReferenceView(props.kind, props.profileId, props.modelValue, props.usage));
const choices = computed(() =>
    props.readOnly
        ? [current.value]
        : nativeReferenceChoices(props.kind, props.profileId, props.modelValue, props.usage),
);
const groups = computed(() => {
    const result = new Map<string, NativeReferenceChoice[]>();
    for (const choice of choices.value) {
        const rows = result.get(choice.group) ?? [];
        rows.push(choice);
        result.set(choice.group, rows);
    }
    return [...result].map(([name, options]) => ({ name, options }));
});
const unavailable = computed(() => props.disabled || props.readOnly || props.profileId !== POCKET_2_12_4.id);
watch([() => props.modelValue, () => props.profileId, () => props.kind, () => props.usage], () => {
    errorMessage.value = "";
});
function display(value: string) {
    return value.length > 256 ? `${value.slice(0, 256)} [display truncated; raw value retained]` : value;
}
function change(event: Event) {
    try {
        const input = event.currentTarget;
        if (!(input instanceof HTMLSelectElement)) throw new Error("The native reference selector is unavailable.");
        if (unavailable.value)
            throw new Error("Reference selection is read-only, busy or has no qualified Pocket context.");
        const selected = selectNativeReference(props.kind, props.profileId, props.modelValue, input.value, props.usage);
        errorMessage.value = "";
        if (selected.raw !== props.modelValue) emit("update:modelValue", selected.raw);
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "Native reference selection failed.";
        const input = event.currentTarget;
        if (input instanceof HTMLSelectElement) input.value = props.modelValue;
    }
}
</script>

<template>
    <div class="space-y-1">
        <label :for="id" class="block">{{ label }}</label>
        <select
            :id="id"
            :value="modelValue"
            :disabled="unavailable"
            :aria-describedby="`${id}-description`"
            class="w-full rounded-md border border-default p-2"
            @change="change"
        >
            <optgroup v-for="group in groups" :key="group.name" :label="group.name">
                <option
                    v-for="choice in group.options"
                    :key="choice.raw"
                    :value="choice.raw"
                    :disabled="!choice.available"
                >
                    {{ display(choice.label) }}
                </option>
            </optgroup>
        </select>
        <p :id="`${id}-description`" class="break-all text-sm">
            {{ display(current.label) }}. Unit: {{ current.available ? current.unit : "unqualified raw reference" }}.
            Profile-declared grammar only; physical/control and model-slot availability are unverified. No automatic
            NONE or raw-token normalization.
        </p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </div>
</template>
