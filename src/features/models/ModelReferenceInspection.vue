<script setup lang="ts">
import NativeReferenceSelect from "../../components/NativeReferenceSelect.vue";
import type { NativeReferenceInspection } from "../../domain/edgetx/referenceOptions";

defineProps<{
    rows: readonly NativeReferenceInspection[];
    profileId?: string;
    prefix: string;
    scalarLimitReached: boolean;
}>();
function display(value: string) {
    return value.length > 256 ? `${value.slice(0, 256)} [display truncated; original retained]` : value;
}
</script>

<template>
    <section aria-label="Read-only native reference inspection" class="space-y-2 rounded-md border border-default p-3">
        <h6 class="font-semibold">Read-only native references</h6>
        <p>
            Source/switch IDs, inversion and native index bases are descriptions, not model edits or hardware
            availability checks. Curve/telemetry metadata has no qualified ID or unit mapping and remains raw/read-only.
        </p>
        <p v-if="!rows.length">
            No recognized source/switch or curve/telemetry metadata in this bounded scalar view; no defaults inferred.
        </p>
        <p v-if="scalarLimitReached">
            Reference inspection covers only the first 500 scalar fields. Additional original data is retained.
        </p>
        <table v-if="rows.length" aria-label="Native reference semantics" class="w-full text-left text-sm">
            <thead>
                <tr>
                    <th>Native path / kind</th>
                    <th>Original raw value and meaning</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="(row, index) in rows" :key="index" class="border-b border-default align-top">
                    <td class="break-all p-2">
                        {{ display(JSON.stringify(row.path)) }} / {{ row.kind }}
                        <p>Field unit: {{ row.unit }}</p>
                    </td>
                    <td class="p-2">
                        <NativeReferenceSelect
                            v-if="row.kind === 'source' || row.kind === 'switch'"
                            :id="`${prefix}-reference-${index}`"
                            :label="`Read-only ${row.kind} token ${index + 1}`"
                            :model-value="row.raw"
                            :kind="row.kind"
                            :profile-id="profileId"
                            read-only
                        />
                        <template v-else
                            ><code class="break-all">{{ display(row.raw) }}</code>
                            <p>{{ row.description }}</p></template
                        >
                    </td>
                </tr>
            </tbody>
        </table>
    </section>
</template>
