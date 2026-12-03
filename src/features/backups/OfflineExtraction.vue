<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { VerifiedBackup } from "./inspection";
import { generateExtractionZip } from "./extraction";
import { archiveFilenameIssue } from "./inventory";
import { downloadOriginal } from "../../services/storage/browser";
import { accessError } from "../../services/storage/local";

const props = defineProps<{ backup: VerifiedBackup; sourceArchiveName: string; busy: boolean }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const filename = ref("edgetx-offline-restore.zip");
const acknowledged = ref(false);
const working = ref(false);
const output = shallowRef<Blob>();
const status = ref("");
const errorMessage = ref("");
let generation = 0;
let controller: AbortController | undefined;
let disposed = false;
const sourceNames = computed(() => [
    props.sourceArchiveName,
    ...[...props.backup.manifest.entries, ...props.backup.manifest.excludedEntries].map((entry) =>
        entry.path.slice(entry.path.lastIndexOf("/") + 1),
    ),
]);
const filenameIssue = computed(() => archiveFilenameIssue(filename.value, sourceNames.value));
const ready = computed(() => !props.busy && !working.value && acknowledged.value && !filenameIssue.value);
watch(working, (value) => emit("busy", value));
watch([() => props.backup, () => props.sourceArchiveName, filename, acknowledged], () => {
    generation++;
    controller?.abort();
    controller = undefined;
    output.value = undefined;
    working.value = false;
    errorMessage.value = "";
    status.value = "Extraction choices changed. No extraction ZIP is retained in the app.";
});
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller?.abort();
    output.value = undefined;
    emit("busy", false);
});
async function create() {
    if (!ready.value) {
        errorMessage.value =
            "Resolve the extraction filename and empty-folder acknowledgement before generating output.";
        return;
    }
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    working.value = true;
    output.value = undefined;
    errorMessage.value = "";
    status.value = "Preparing a plain extraction ZIP in RAM. No files have been restored.";
    try {
        const zip = await generateExtractionZip(props.backup, {
            signal: abort.signal,
            onProgress(progress) {
                if (!disposed && current === generation) {
                    status.value = `Prepared ${progress.entries}/${progress.total} entries: ${progress.path}. No destination has been written.`;
                }
            },
        });
        if (disposed || current !== generation) return;
        output.value = zip;
        status.value =
            "Extraction ZIP prepared in RAM, not saved or restored. Download it separately, then extract manually into a new empty local folder.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Extraction preparation cancelled. No saved output or restored folder is confirmed."
            : "Extraction preparation failed. No destination files were written.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Could not prepare extraction output.";
    } finally {
        if (current === generation) {
            controller = undefined;
            working.value = false;
        }
    }
}
async function download() {
    const blob = output.value;
    if (!ready.value || !blob) {
        errorMessage.value = "Prepare the extraction ZIP and resolve review requirements before downloading.";
        return;
    }
    const current = generation;
    working.value = true;
    errorMessage.value = "";
    try {
        await downloadOriginal({
            name: filename.value,
            size: blob.size,
            type: blob.type,
            async getBlob() {
                return blob;
            },
        });
        if (disposed || current !== generation) return;
        status.value =
            "Extraction ZIP download requested. Saving, manual extraction and restored-file verification are unconfirmed. Keep the original backup; never accept an overwrite prompt or extract onto a radio.";
    } catch (error) {
        if (disposed || current !== generation) return;
        errorMessage.value = accessError(error, "download the extraction ZIP").message;
        status.value = "Extraction download failed. No saved or restored working folder is confirmed; you can retry.";
    } finally {
        if (current === generation) working.value = false;
    }
}
function discard() {
    output.value = undefined;
    errorMessage.value = "";
    status.value = "Generated extraction ZIP released. Your browser controls any previously requested download.";
}
</script>

<template>
    <section aria-labelledby="offline-extraction-heading" class="space-y-3 rounded-md border border-default p-3">
        <h5 id="offline-extraction-heading" class="font-semibold">Offline restore: manual-extraction ZIP</h5>
        <p>
            Prepare the verified working tree at the ZIP root, without the backup container's payload/ wrapper or added
            metadata. Original files, names and empty directories are retained; recorded exclusions are not restored.
        </p>
        <p>
            This write-free fallback does not open a destination or write to a folder. Keep the original versioned
            backup: this plain ZIP is not a Configurator backup or a Companion .etx document.
        </p>
        <label for="extraction-filename" class="block font-medium">Extraction ZIP filename</label>
        <input
            id="extraction-filename"
            v-model="filename"
            :disabled="busy || working"
            maxlength="255"
            class="w-full rounded-md border border-default p-2"
            aria-describedby="extraction-name-help"
        />
        <p id="extraction-name-help" class="text-sm text-muted">
            Must differ from the selected backup and all recorded source names. The browser controls the final download
            destination.
        </p>
        <p v-if="filenameIssue" class="text-error">{{ filenameIssue }}</p>
        <label class="flex items-start gap-2">
            <input v-model="acknowledged" type="checkbox" :disabled="busy || working" />
            <span
                >I will save away from the source/radio, extract into a new empty local folder, reject overwrite
                prompts, and verify the resulting tree.</span
            >
        </label>
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!ready" @click="create">Prepare extraction ZIP</UButton>
            <UButton v-if="controller" @click="controller?.abort()">Cancel extraction preparation</UButton>
            <UButton v-if="output" :disabled="!ready" @click="download">Download extraction ZIP</UButton>
            <UButton v-if="output" :disabled="busy || working" @click="discard">Discard extraction ZIP</UButton>
        </div>
        <p v-if="output">{{ output.size }} generated ZIP bytes, retained only in RAM.</p>
        <p v-if="status" role="status" aria-live="polite" aria-label="Offline extraction status" class="break-all">
            {{ status }}
        </p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <p class="text-sm text-muted">
            Manual extraction is outside the app: no completion/readback is claimed. Preserve exact paths, binary bytes
            and empty directories; compare sizes and SHA-256 against the verified inventory. This prepares offline data
            only, not radio apply or a safe calibration transfer.
        </p>
    </section>
</template>
