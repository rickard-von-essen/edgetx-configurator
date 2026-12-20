<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import type { InputInsertionPlan } from "./modelInputInsertion";
import { prepareInputInsertionExport } from "./modelInputInsertionExport";
import type { PreparedInputInsertionExport } from "./modelInputInsertionExport";
import { prepareInputInsertionEtxExport } from "../companion/document";
import type { PreparedEtxExport } from "../companion/document";
import { downloadOriginal } from "../../services/storage/browser";
import { nativeModelFilenameIndex } from "./modelNameExport";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";

const props = defineProps<{
    workspace: RawWorkspace;
    file: WorkspaceFile;
    profileId: string;
    plan: InputInsertionPlan;
    revision: number;
    pending: boolean;
    busy: boolean;
}>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const reviewed = ref(false);
const offline = ref(false);
const working = ref(false);
const output = shallowRef<{ model: PreparedInputInsertionExport; archive?: PreparedEtxExport }>();
const controller = shallowRef<AbortController>();
const status = ref("");
const errorMessage = ref("");
const companion = computed(() => props.workspace.source.kind === "companion");
const unavailable = computed(() => {
    if (props.profileId !== POCKET_2_12_4.id) return "Explicit Pocket ELRS / v2.12.4 context is required.";
    if (!props.workspace.entries.includes(props.file)) return "The model no longer belongs to this captured workspace.";
    if (nativeModelFilenameIndex(props.file.name) === undefined)
        return "Insertion output requires an existing model00.yml through model99.yml filename.";
    return "";
});
const ready = computed(
    () => !props.busy && !working.value && !props.pending && !unavailable.value && reviewed.value && offline.value,
);
let generation = 0;
let disposed = false;
watch(working, (value) => emit("busy", value), { flush: "sync" });
function invalidate() {
    generation++;
    controller.value?.abort();
    output.value = undefined;
    errorMessage.value = "";
    status.value = "Insertion review changed. Prepared bytes released; no saved output is confirmed.";
}
watch(
    [
        () => props.workspace,
        () => props.file,
        () => props.profileId,
        () => props.plan,
        () => props.revision,
        () => props.pending,
    ],
    () => {
        invalidate();
        reviewed.value = false;
        offline.value = false;
    },
    { flush: "sync" },
);
watch([reviewed, offline], invalidate, { flush: "sync" });
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller.value?.abort();
    output.value = undefined;
    emit("busy", false);
});
async function prepare() {
    if (!ready.value) {
        errorMessage.value =
            "Resolve pending insertion choices and independently review the complete output and offline destination.";
        return;
    }
    const current = ++generation;
    const abort = new AbortController();
    controller.value = abort;
    working.value = true;
    output.value = undefined;
    errorMessage.value = "";
    try {
        const options = { profileId: props.profileId, plan: props.plan, signal: abort.signal };
        const archive = companion.value
            ? await prepareInputInsertionEtxExport(props.workspace, props.file, options)
            : undefined;
        const model = archive?.model ?? (await prepareInputInsertionExport(props.file, options));
        if (disposed || current !== generation || abort.signal.aborted) return;
        output.value = { model, archive };
        status.value =
            "Complete source-bound insertion output prepared and hashed in RAM, not saved. The draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Insertion output cancelled; no saved output is confirmed."
            : "Insertion output failed; originals and the last valid draft are unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Insertion output preparation failed.";
    } finally {
        if (controller.value === abort) controller.value = undefined;
        working.value = false;
    }
}
async function download() {
    const prepared = output.value;
    if (!ready.value || !prepared) {
        errorMessage.value = "Prepare the current reviewed complete insertion output before requesting a download.";
        return;
    }
    const current = generation;
    working.value = true;
    errorMessage.value = "";
    try {
        const blob = prepared.archive?.blob ?? prepared.model.blob;
        await downloadOriginal({
            name: prepared.archive?.filename ?? prepared.model.filename,
            size: blob.size,
            type: blob.type,
            async getBlob() {
                if (disposed || current !== generation)
                    throw new Error("The insertion review changed before download.");
                return blob;
            },
        });
        if (!disposed && current === generation)
            status.value =
                "Browser download requested. Saving, destination and final filename are unconfirmed; the draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        errorMessage.value = error instanceof Error ? error.message : "Insertion download failed.";
        status.value = "Download failed; no saved output is confirmed.";
    } finally {
        working.value = false;
    }
}
</script>

<template>
    <section aria-label="Reviewed Inputs insertion output" class="space-y-2 rounded-md border border-default p-3">
        <h6 class="font-semibold">
            {{
                companion
                    ? "Source-bound native Companion insertion output"
                    : "Source-bound native model insertion output"
            }}
        </h6>
        <p>
            Reconstruct all {{ plan.insertions.length }} reviewed Companion-default insertions from the exact original.
            Retain every original line in order, names/filenames, channel IDs, input names/references, radio settings,
            notes/assets and unrelated bytes. No field overrides, new channels, copy/move/delete or other scalar edits.
        </p>
        <p v-if="!companion">One native model YAML only, not a full backup or notes bundle.</p>
        <p v-else>
            The original genuine ETX document is retained on no-op. Edited stored ZIP metadata/compression may change;
            every unedited member remains exact.
        </p>
        <p v-if="pending">Pending insertion choices block preparation and download; apply or discard them first.</p>
        <p v-if="unavailable" role="alert" class="text-error">{{ unavailable }}</p>
        <label class="block"
            ><input v-model="reviewed" type="checkbox" :disabled="busy || working" /> I reviewed every inserted line,
            explicit source and Companion default, all retained originals and unchanged channels/input names/references,
            names/notes/RF data.</label
        >
        <label class="block"
            ><input v-model="offline" type="checkbox" :disabled="busy || working" /> I will save insertion output in a
            new empty offline folder away from source/radio/SD, keep the original filename and reject overwrite
            prompts.</label
        >
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!ready" @click="prepare">Prepare Inputs insertion output</UButton>
            <UButton v-if="controller" @click="controller?.abort()">Cancel Inputs insertion output</UButton>
            <UButton v-if="output" :disabled="!ready" @click="download">Download Inputs insertion output</UButton>
            <UButton v-if="output" :disabled="busy || working" @click="invalidate"
                >Discard prepared Inputs insertion output</UButton
            >
        </div>
        <section v-if="output" aria-label="Prepared Inputs insertion output" class="space-y-1 break-all">
            <p>
                {{ output.archive?.filename ?? output.model.filename }};
                {{ output.archive?.blob.size ?? output.model.blob.size }} bytes; name {{ output.model.name }} unchanged.
            </p>
            <p>
                {{
                    output.model.noOp
                        ? "Model no-op: exact captured bytes retained."
                        : "Only the complete validated source-bound insertion plan changed."
                }}
            </p>
            <p>Original model SHA-256: {{ output.model.originalSha256 }}</p>
            <p>Output model SHA-256: {{ output.model.outputSha256 }}</p>
            <template v-if="output.archive">
                <p>
                    {{
                        output.archive.noOp
                            ? "Archive no-op: exact original archive."
                            : "Edited archive; unedited member bytes retained."
                    }}
                </p>
                <p>Archive SHA-256: {{ output.archive.sha256 }}</p>
            </template>
            <p>Digests are integrity checks, not hardware identity, authenticity or safe radio deployment.</p>
        </section>
        <p v-if="status" role="status" aria-label="Inputs insertion output status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
