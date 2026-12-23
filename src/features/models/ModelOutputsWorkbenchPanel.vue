<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import ModelOutputsPanel from "./ModelOutputsPanel.vue";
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
}>();
const document = shallowRef<NativeDocument>();
const dirty = ref(false);
const loading = ref(false);
const errorMessage = ref("");
const disabled = computed(() => props.busy || loading.value);
let controller: AbortController | undefined;
let generation = 0;

watch(loading, (value) => emit("busy", value), { flush: "sync" });
watch(
    [document, dirty],
    () => emit("guard", document.value ? { dirty: dirty.value, discard: () => emit("close") } : undefined),
    { flush: "sync" },
);
watch(
    [() => props.workspace, () => props.file, () => props.profileId],
    async () => {
        const current = ++generation;
        controller?.abort();
        const abort = new AbortController();
        controller = abort;
        document.value = undefined;
        dirty.value = false;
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
    emit("guard", undefined);
    emit("busy", false);
});
function close() {
    if (disabled.value) return;
    if (dirty.value) emit("requestDiscard", "close Outputs RAM", () => emit("close"));
    else emit("close");
}
</script>

<template>
    <section aria-label="Selected model Outputs RAM" class="space-y-3">
        <p>Selected captured model: {{ file.path }}. Outputs changes stay in this separate RAM workbench only.</p>
        <p v-if="collectionMode" role="note" aria-label="Collection Outputs qualification gate">
            Outputs collection commit and offline output are unavailable until actual Companion 2.12.4 reexports and
            separate Pocket opening/display confirmation qualify ownership. Closing or discarding this workbench
            preserves every prior collection command and the current collection model bytes.
        </p>
        <p v-if="readonly" role="note">Companion document qualification blocks changes; originals remain available.</p>
        <p v-if="loading" role="status">Preparing selected model Outputs in RAM.</p>
        <ModelOutputsPanel
            v-if="document"
            :document="document"
            :profile-id="profileId"
            :disabled="disabled || readonly"
            @dirty="dirty = $event"
        />
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
        <UButton :disabled="disabled" @click="close">Close Outputs RAM</UButton>
    </section>
</template>
