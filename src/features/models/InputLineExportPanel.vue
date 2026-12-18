<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import type { InputLinePlan } from "./modelInputLines";
import { prepareInputLineExport } from "./modelInputLineExport";
import type { PreparedInputLineExport } from "./modelInputLineExport";
import { prepareInputLineEtxExport } from "../companion/document";
import type { PreparedEtxExport } from "../companion/document";
import { downloadOriginal } from "../../services/storage/browser";
import { nativeModelFilenameIndex } from "./modelNameExport";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";

const props = defineProps<{
    workspace: RawWorkspace;
    file: WorkspaceFile;
    profileId: string;
    plan: InputLinePlan;
    revision: number;
    pending: boolean;
    busy: boolean;
}>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const reviewed = ref(false);
const offline = ref(false);
const working = ref(false);
const output = shallowRef<{ model: PreparedInputLineExport; archive?: PreparedEtxExport }>();
const controller = shallowRef<AbortController>();
const status = ref("");
const errorMessage = ref("");
const companion = computed(() => props.workspace.source.kind === "companion");
const unavailable = computed(() => {
    if (props.profileId !== POCKET_2_12_4.id) return "Explicit Pocket ELRS / v2.12.4 context is required.";
    if (!props.workspace.entries.includes(props.file)) return "The model no longer belongs to this captured workspace.";
    if (nativeModelFilenameIndex(props.file.name) === undefined)
        return "Line output requires an existing model00.yml through model99.yml filename.";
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
    status.value = "Line review changed. Prepared bytes released; no saved output is confirmed.";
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
            "Resolve pending line commands and independently review the output and offline destination.";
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
            ? await prepareInputLineEtxExport(props.workspace, props.file, options)
            : undefined;
        const model = archive?.model ?? (await prepareInputLineExport(props.file, options));
        if (disposed || current !== generation || abort.signal.aborted) return;
        output.value = { model, archive };
        status.value =
            "Source-bound captured-line/channel output prepared and hashed in RAM, not saved. The draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Line output cancelled; no saved output is confirmed."
            : "Line output failed; originals and the last valid draft are unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Line output preparation failed.";
    } finally {
        if (controller.value === abort) controller.value = undefined;
        working.value = false;
    }
}
async function download() {
    const prepared = output.value;
    if (!ready.value || !prepared) {
        errorMessage.value = "Prepare the current reviewed line output before requesting a download.";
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
                if (disposed || current !== generation) throw new Error("The line review changed before download.");
                return blob;
            },
        });
        if (!disposed && current === generation)
            status.value =
                "Browser download requested. Saving, destination and final filename are unconfirmed; the draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        errorMessage.value = error instanceof Error ? error.message : "Line download failed.";
        status.value = "Download failed; no saved output is confirmed.";
    } finally {
        working.value = false;
    }
}
</script>

<template>
    <section aria-label="Reviewed Inputs line output" class="space-y-2 rounded-md border border-default p-3">
        <h6 class="font-semibold">
            {{ companion ? "Captured-channel native Companion output" : "Captured-channel native model output" }}
        </h6>
        <p>
            Reconstruct only reviewed copies/order/deletions and explicit captured-target assignments from the exact
            original. Keep every captured channel represented; no new channels, channel-ID/reference renumbering or
            other scalar edits. Names/filenames, radio settings, notes/assets and unrelated bytes stay unchanged.
        </p>
        <p v-if="!companion">One native model YAML only, not a full backup or notes bundle.</p>
        <p v-else>
            The original genuine ETX document is retained on no-op. Edited stored ZIP metadata/compression may change;
            every unedited member remains exact.
        </p>
        <p v-if="pending">Pending line commands block preparation and download; apply or discard them first.</p>
        <p v-if="unavailable" role="alert" class="text-error">{{ unavailable }}</p>
        <label class="block"
            ><input v-model="reviewed" type="checkbox" :disabled="busy || working" />I reviewed final line order/counts,
            explicit captured target assignments and unchanged channel IDs/references/names/notes/RF data.</label
        >
        <label class="block"
            ><input v-model="offline" type="checkbox" :disabled="busy || working" />I will save line output in a new
            empty offline folder away from source/radio/SD, keep the original filename and reject overwrite
            prompts.</label
        >
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!ready" @click="prepare">Prepare Inputs line output</UButton>
            <UButton v-if="controller" @click="controller?.abort()">Cancel Inputs line output</UButton>
            <UButton v-if="output" :disabled="!ready" @click="download">Download Inputs line output</UButton>
            <UButton v-if="output" :disabled="busy || working" @click="invalidate"
                >Discard prepared Inputs line output</UButton
            >
        </div>
        <section v-if="output" aria-label="Prepared Inputs line output" class="space-y-1 break-all">
            <p>
                {{ output.archive?.filename ?? output.model.filename }};
                {{ output.archive?.blob.size ?? output.model.blob.size }} bytes; name {{ output.model.name }} unchanged.
            </p>
            <p>
                {{
                    output.model.noOp
                        ? "Model no-op: exact captured bytes retained."
                        : "Only the validated captured line projection changed."
                }}
            </p>
            <p>Original model SHA-256: {{ output.model.originalSha256 }}</p>
            <p>Output model SHA-256: {{ output.model.outputSha256 }}</p>
            <template v-if="output.archive"
                ><p>
                    {{
                        output.archive.noOp
                            ? "Archive no-op: exact original archive."
                            : "Edited archive; unedited member bytes retained."
                    }}
                </p>
                <p>Archive SHA-256: {{ output.archive.sha256 }}</p></template
            >
            <p>Digests are integrity checks, not hardware identity, authenticity or safe radio deployment.</p>
        </section>
        <p v-if="status" role="status" aria-label="Inputs line output status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
