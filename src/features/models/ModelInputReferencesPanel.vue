<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { POCKET_2_12_4 as profile } from "../../domain/edgetx/profile";
import { inspectInputReferenceImpact } from "./modelInputReferences";
import type { ModelInputReferenceInventory } from "./modelInputReferences";

const props = defineProps<{ inventory: ModelInputReferenceInventory; prefix: string; busy: boolean }>();
const selected = ref("");
const error = ref("");
const indices = Array.from({ length: profile.inputCount }, (_, index) => index);
const impact = computed(() =>
    selected.value === "" ? undefined : inspectInputReferenceImpact(props.inventory, Number(selected.value)),
);
watch(
    () => props.inventory,
    () => {
        selected.value = "";
        error.value = "";
    },
);
function select(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLSelectElement)) return;
    const next = input.value;
    input.value = selected.value;
    if (props.busy || !props.inventory.contextQualified) return;
    if (next !== "" && !indices.some((index) => String(index) === next)) {
        error.value = "Select a declared native Input index; unavailable choices cannot be inspected.";
        return;
    }
    error.value = "";
    selected.value = next;
}
function display(value: string) {
    return value.length > 256 ? `${value.slice(0, 256)} [display truncated; original retained]` : value;
}
</script>

<template>
    <section aria-label="Read-only Inputs reference inventory" class="space-y-2 rounded-md border border-default p-3">
        <h6 class="font-semibold">Read-only Inputs reference inventory (captured original)</h6>
        <p v-for="notice in inventory.notices" :key="notice">{{ notice }}</p>
        <p aria-label="Recognized Inputs location counts">
            {{ inventory.definitions.length }} recognized active channel declarations;
            {{ inventory.references.length }} recognized Input references; {{ inventory.unresolved.length }} unresolved
            known-path locations.
        </p>
        <label :for="`${prefix}-input-impact`" class="block font-medium"
            >Native Input for read-only affected-location inspection</label
        >
        <select
            :id="`${prefix}-input-impact`"
            :value="selected"
            :disabled="busy || !inventory.contextQualified"
            class="rounded-md border border-default bg-default p-2"
            @change="select"
        >
            <option value="">No Input selected</option>
            <option v-for="index in indices" :key="index" :value="String(index)">
                Input {{ index + 1 }} (native I{{ index }}; zero-based index {{ index }})
            </option>
        </select>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-if="!impact">
            Explicit selection is required; no first Input or affected locations are selected by default.
        </p>
        <template v-else>
            <p aria-label="Selected Input recognized impact">
                Native I{{ impact.indexZeroBased }}: {{ impact.definitions.length }} recognized active channel
                declarations; {{ impact.references.length }} recognized affected reference locations. Partial coverage
                only, not a proposed update.
            </p>
            <p v-if="!impact.definitions.length">
                No recognized active definition captured for this native index; absence is not proved.
            </p>
        </template>
        <table
            v-if="inventory.definitions.length || inventory.references.length"
            aria-label="Recognized Inputs definitions and references"
            class="w-full text-left text-sm"
        >
            <thead>
                <tr>
                    <th>Kind / native path</th>
                    <th>Original raw value / native index</th>
                    <th>Selected Input</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="row in inventory.definitions" :key="JSON.stringify(row.path)">
                    <td>Active channel declaration / {{ display(JSON.stringify(row.path)) }}</td>
                    <td>{{ display(row.raw) }} / I{{ row.indexZeroBased }}</td>
                    <td>{{ impact?.indexZeroBased === row.indexZeroBased ? "Selected definition" : "" }}</td>
                </tr>
                <tr
                    v-for="row in inventory.references"
                    :key="`${JSON.stringify(row.path)}:${row.operandOneBased ?? ''}`"
                >
                    <td>
                        Input reference / {{ display(JSON.stringify(row.path)) }}
                        <p v-if="row.operandOneBased && !row.specialFunction">
                            Source operand {{ row.operandOneBased }} / {{ row.functionRaw }}
                        </p>
                        <p v-if="row.curveTypeRaw !== undefined">
                            Curve parameter source / {{ row.curveTypeRaw === "0" ? "Diff" : "Expo" }} (native type
                            {{ row.curveTypeRaw }})
                        </p>
                        <p v-if="row.specialFunction">
                            Special-function source / {{ row.specialFunction.functionRaw }}
                            <template v-if="row.specialFunction.modeRaw"> / {{ row.specialFunction.modeRaw }}</template>
                            / source operand {{ row.operandOneBased }}
                        </p>
                    </td>
                    <td>
                        {{ display(row.raw) }} / I{{ row.indexZeroBased }} {{ row.inverted ? "(inverted)" : "" }}
                        <p v-if="row.operandRaw !== undefined">Operand raw value: {{ display(row.operandRaw) }}</p>
                    </td>
                    <td>{{ impact?.indexZeroBased === row.indexZeroBased ? "Recognized affected location" : "" }}</td>
                </tr>
            </tbody>
        </table>
        <table
            v-if="inventory.unresolved.length"
            aria-label="Unresolved Inputs reference locations"
            class="w-full text-left text-sm"
        >
            <thead>
                <tr>
                    <th>Native path / original raw value</th>
                    <th>Unresolved reason</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="row in inventory.unresolved" :key="JSON.stringify(row.path)">
                    <td>
                        {{ display(JSON.stringify(row.path)) }} /
                        {{ row.raw === undefined ? "(absent/non-scalar; original retained)" : display(row.raw) }}
                    </td>
                    <td>{{ row.reason }}</td>
                </tr>
            </tbody>
        </table>
    </section>
</template>
