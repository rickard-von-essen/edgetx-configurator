<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import ModelOutputsPanel from "./ModelOutputsPanel.vue";
import OutputsExportPanel from "./OutputsExportPanel.vue";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { outputCenterMicroseconds, outputPercentText } from "./modelOutputs";
import type { ModelOutputsEditorSnapshot, ModelOutputsPlan, ModelOutputValues } from "./modelOutputs";
import type { DraftGuardState } from "./modelDraft";
import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import type { NativeDocument } from "../../domain/edgetx/nativeYaml";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { readBlobBytes } from "../../services/storage/snapshot";

const props = defineProps<{
    workspace: RawWorkspace;
    file: WorkspaceFile;
    profileId: string | undefined;
    busy: boolean;
    readonly?: boolean;
    collectionMode?: boolean;
}>();
const emit = defineEmits<{
    guard: [value: DraftGuardState | undefined];
    busy: [value: boolean];
    close: [];
    requestDiscard: [label: string, action: () => void];
    change: [value: ModelOutputsEditorSnapshot | undefined];
    review: [value: boolean];
    commit: [plan: ModelOutputsPlan];
}>();
const document = shallowRef<NativeDocument>();
const snapshot = shallowRef<ModelOutputsEditorSnapshot>();
const dirty = ref(false);
const loading = ref(false);
const exportBusy = ref(false);
const collectionReviewed = ref(false);
const errorMessage = ref("");
const ownBusy = computed(() => loading.value || exportBusy.value);
const disabled = computed(() => props.busy || ownBusy.value);
const invalidMember = computed(
    () =>
        !props.workspace.entries.includes(props.file) ||
        !props.file.data ||
        props.file.diagnostics.length > 0 ||
        props.file.data.size !== props.file.size ||
        props.file.data.size > NATIVE_YAML_LIMITS.bytes,
);
const exportDisabled = computed(
    () => (props.busy && !ownBusy.value) || loading.value || props.readonly || invalidMember.value,
);
const draftDirty = computed(() => dirty.value || snapshot.value?.pending || snapshot.value?.state?.dirty);
const eligible = computed(() => {
    const plan = snapshot.value?.plan;
    const original = document.value?.originalBytes();
    return Boolean(
        !invalidMember.value &&
        !props.readonly &&
        props.profileId === POCKET_2_12_4.id &&
        document.value?.kind === "model" &&
        document.value?.mode === "verification-only" &&
        snapshot.value?.state?.qualified &&
        plan &&
        plan.profileId === props.profileId &&
        original &&
        plan.originalBytes.length === original.length &&
        plan.originalBytes.every((byte, index) => byte === original[index]),
    );
});
const canCommit = computed(
    () =>
        props.collectionMode &&
        eligible.value &&
        !disabled.value &&
        !snapshot.value?.pending &&
        collectionReviewed.value,
);
const editorEvents = computed(() => {
    const source = document.value;
    return {
        dirty(value: boolean) {
            if (source && document.value === source) dirty.value = value;
        },
        change(value: ModelOutputsEditorSnapshot) {
            if (source && document.value === source) snapshot.value = value;
        },
    };
});
const exportEvents = computed(() => {
    const source = document.value;
    return {
        busy(value: boolean) {
            if (source && document.value === source) exportBusy.value = value;
        },
    };
});
let controller: AbortController | undefined;
let generation = 0;

watch(ownBusy, (value) => emit("busy", value), { flush: "sync" });
watch(snapshot, (value) => emit("change", value), { flush: "sync" });
watch(collectionReviewed, (value) => emit("review", value), { immediate: true, flush: "sync" });
watch(
    [snapshot, () => props.busy, () => props.readonly],
    () => {
        collectionReviewed.value = false;
    },
    { flush: "sync" },
);
watch(
    [document, draftDirty],
    () =>
        emit("guard", document.value ? { dirty: Boolean(draftDirty.value), discard: () => emit("close") } : undefined),
    { flush: "sync" },
);
watch(
    [() => props.workspace, () => props.file, () => props.profileId],
    async () => {
        const current = ++generation;
        controller?.abort();
        const abort = new AbortController();
        controller = abort;
        loading.value = true;
        document.value = undefined;
        snapshot.value = undefined;
        dirty.value = false;
        exportBusy.value = false;
        collectionReviewed.value = false;
        errorMessage.value = "";
        try {
            const file = props.file;
            const profileId = props.profileId;
            if (
                !props.workspace.entries.includes(file) ||
                !file.data ||
                file.diagnostics.length ||
                file.data.size !== file.size ||
                file.data.size > NATIVE_YAML_LIMITS.bytes
            )
                throw new Error("Complete, unambiguous captured model bytes within 1 MiB are required.");
            const bytes = await readBlobBytes(file.data, abort.signal);
            if (current !== generation || abort.signal.aborted) return;
            document.value = inspectNativeYaml(new Uint8Array(bytes), { profileId });
        } catch (error) {
            if (current !== generation || abort.signal.aborted) return;
            errorMessage.value = error instanceof Error ? error.message : "Outputs RAM preparation failed.";
        } finally {
            if (current === generation) {
                controller = undefined;
                loading.value = false;
            }
        }
    },
    { immediate: true },
);
onBeforeUnmount(() => {
    generation++;
    controller?.abort();
    emit("change", undefined);
    emit("review", false);
    emit("guard", undefined);
    emit("busy", false);
});
function close() {
    if (disabled.value) return;
    if (draftDirty.value) emit("requestDiscard", "close Outputs RAM", () => emit("close"));
    else emit("close");
}
function reviewCollection(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    if (!props.collectionMode || !eligible.value || disabled.value || snapshot.value?.pending) {
        input.checked = false;
        collectionReviewed.value = false;
        return;
    }
    collectionReviewed.value = input.checked;
}
function commitCollection() {
    if (!canCommit.value || !snapshot.value?.plan) {
        errorMessage.value =
            "Resolve pending/staged Outputs, independently review the complete current-model plan and wait for idle qualified context.";
        return;
    }
    emit("commit", snapshot.value.plan);
}
function displayFields(value: Readonly<ModelOutputValues>) {
    return [
        `Minimum: ${value.min} native; ${outputPercentText("min", value.min)}%`,
        `Maximum: ${value.max} native; ${outputPercentText("max", value.max)}%`,
        `Subtrim: ${value.offset} native; ${outputPercentText("offset", value.offset)}%`,
        `Center: ${value.ppmCenter} native; ${outputCenterMicroseconds(value.ppmCenter)} µs`,
        `Name: ${JSON.stringify(value.name)}`,
        `Direction: ${value.revert} native`,
        `Linear subtrim: ${value.symetrical} native flag`,
        `Curve: ${value.curve} native (None)`,
    ];
}
</script>

<template>
    <section aria-label="Selected model Outputs RAM" class="space-y-3">
        <p>
            Selected captured/current model: {{ file.path }}. Outputs commands first change this separate RAM workbench.
        </p>
        <p v-if="collectionMode" role="note" aria-label="Collection Outputs qualification gate">
            Qualified C04 Outputs require independent complete applied-plan review before one reversible collection
            command. Standalone output is hidden here. Closing or discarding this workbench preserves every prior
            collection command and the current collection model bytes. No source, radio or hardware writes.
        </p>
        <p v-if="readonly" role="note">Companion document qualification blocks changes; originals remain available.</p>
        <p v-if="loading" role="status">Preparing selected model Outputs in RAM.</p>
        <ModelOutputsPanel
            v-if="document"
            :document="document"
            :profile-id="profileId"
            :disabled="disabled || readonly"
            v-on="editorEvents"
        />
        <OutputsExportPanel
            v-if="document && !collectionMode"
            :workspace="workspace"
            :file="file"
            :profile-id="profileId"
            :snapshot="snapshot"
            :disabled="exportDisabled"
            v-on="exportEvents"
        />
        <section v-if="document && collectionMode" aria-label="Complete Outputs collection plan" class="space-y-2">
            <p>
                Current model: {{ file.path }}; explicit context {{ profileId || "(unqualified)" }}. Applied Extended
                limits: {{ snapshot?.state?.extendedLimits ?? "(unavailable)" }}; final flag command:
                {{ snapshot?.plan?.extendedLimits ?? "(unchanged)" }}.
            </p>
            <table v-if="snapshot?.plan?.changes.length" aria-label="Complete applied Outputs collection values">
                <thead>
                    <tr>
                        <th>Channel / source provenance</th>
                        <th>Every final value</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="change in snapshot.plan.changes" :key="change.channel">
                        <th>CH{{ change.channel + 1 }} / {{ change.kind }}</th>
                        <td>
                            <p v-for="line in displayFields(change.values)" :key="line">{{ line }}</p>
                        </td>
                    </tr>
                </tbody>
            </table>
            <p v-else>No final row differences; an empty plan preserves the exact current model bytes.</p>
            <p v-if="snapshot?.pending">
                Pending text or staged rows/flag block collection application; apply or discard them first.
            </p>
            <label class="block">
                <input
                    id="collection-outputs-reviewed"
                    data-testid="collection-outputs-reviewed"
                    type="checkbox"
                    :checked="collectionReviewed"
                    :disabled="disabled || !eligible || snapshot?.pending"
                    @change="reviewCollection"
                />
                I independently reviewed the complete applied Outputs plan, every native/display value and materialized
                row, the final global Extended flag and unchanged current model name/slot, radio, notes and assets.
            </label>
            <UButton data-testid="collection-outputs-commit" :disabled="!canCommit" @click="commitCollection"
                >Apply reviewed Outputs to collection</UButton
            >
        </section>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
        <UButton :disabled="disabled" @click="close">Close Outputs RAM</UButton>
    </section>
</template>
