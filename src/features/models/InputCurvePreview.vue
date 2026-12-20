<script setup lang="ts">
import { computed } from "vue";
import { NativeCodecError } from "../../domain/edgetx/fields";
import { INPUT_CURVE_FUNCTIONS, INPUT_CURVE_TYPES } from "./modelInputCurves";
import type { InputCurvePair } from "./modelInputCurves";
import {
    INPUT_CURVE_PREVIEW_RESOLUTION,
    INPUT_CURVE_PREVIEW_SCOPE,
    INPUT_CURVE_PREVIEW_SOURCE,
    sampleInputCurve,
} from "./modelInputCurvePreview";

const props = defineProps<{ pair: InputCurvePair }>();
const preview = computed(() => {
    try {
        return { points: sampleInputCurve(props.pair) };
    } catch (error) {
        if (!(error instanceof NativeCodecError)) throw error;
        return { error: error.message };
    }
});
const percent = (value: number) => Number(((value * 100) / INPUT_CURVE_PREVIEW_RESOLUTION).toFixed(3));
const path = computed(() => {
    const points = preview.value.points;
    if (!points) return undefined;
    return points
        .map((point, index) => {
            const jump =
                props.pair.type === 2 && props.pair.value >= 4 && index > 0 && point.y !== points[index - 1]!.y;
            return `${index === 0 || jump ? "M" : "L"}${percent(point.x)} ${-percent(point.y)}`;
        })
        .join(" ");
});
const anchors = computed(() => preview.value.points?.filter((point) => point.x % 512 === 0));
</script>

<template>
    <section aria-label="Read-only applied Inputs curve preview" class="space-y-2 rounded-md border border-default p-3">
        <h6 class="font-semibold">Applied Inputs curve preview (read-only)</h6>
        <p>{{ INPUT_CURVE_PREVIEW_SCOPE }}</p>
        <p v-if="preview.error" role="alert" class="text-error">{{ preview.error }}</p>
        <template v-else-if="preview.points">
            <p aria-label="Applied curve preview pair">
                {{ INPUT_CURVE_TYPES.find((item) => item.value === pair.type)?.label }}; value {{ pair.value }}
                {{ pair.type === 2 ? `(${INPUT_CURVE_FUNCTIONS[pair.value]})` : "%" }}.
            </p>
            <svg role="img" aria-label="Applied Inputs curve graph" viewBox="-120 -120 240 240" class="w-full max-w-sm">
                <title>Applied curve-only native integer samples</title>
                <desc>
                    Input and output axes run from -100 to +100 percent. Lines join sampled curve values; step-function
                    jumps are not interpolated. This is not a simulated model output.
                </desc>
                <rect
                    x="-100"
                    y="-100"
                    width="200"
                    height="200"
                    fill="none"
                    stroke="currentColor"
                    stroke-opacity=".3"
                />
                <line x1="-100" y1="0" x2="100" y2="0" stroke="currentColor" stroke-opacity=".3" />
                <line x1="0" y1="-100" x2="0" y2="100" stroke="currentColor" stroke-opacity=".3" />
                <path :d="path" fill="none" stroke="currentColor" stroke-width="1.5" class="text-primary" />
                <text x="-100" y="110" text-anchor="middle" font-size="7">-100</text>
                <text x="0" y="110" text-anchor="middle" font-size="7">0</text>
                <text x="100" y="110" text-anchor="middle" font-size="7">+100</text>
                <text x="0" y="119" text-anchor="middle" font-size="7">Input (%)</text>
                <text x="-105" y="-97" text-anchor="end" font-size="7">+100</text>
                <text x="-105" y="3" text-anchor="end" font-size="7">0</text>
                <text x="-105" y="100" text-anchor="end" font-size="7">-100</text>
            </svg>
            <p>
                Output (%) against input (%), native integer domain -1024..1024. {{ preview.points.length }} samples:
                step 32 plus -1/0/+1 around zero; connecting lines are a sampled display, not continuous simulation.
            </p>
            <p v-if="pair.type === 2 && pair.value >= 4">
                Step-function jumps are split. Pinned f&lt;0 returns -1024 on negative inputs; |f| returns -1024 at zero
                and +1024 only above zero.
            </p>
            <table aria-label="Curve-only native samples" class="w-full text-left text-sm">
                <thead>
                    <tr>
                        <th scope="col">Input (native / %)</th>
                        <th scope="col">Output (native / %)</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="point in anchors" :key="point.x">
                        <th scope="row">{{ point.x }} / {{ percent(point.x) }}%</th>
                        <td>{{ point.y }} / {{ percent(point.y) }}%</td>
                    </tr>
                </tbody>
            </table>
            <p class="text-sm">Pinned non-extended Expo reference: {{ INPUT_CURVE_PREVIEW_SOURCE }}.</p>
        </template>
    </section>
</template>
