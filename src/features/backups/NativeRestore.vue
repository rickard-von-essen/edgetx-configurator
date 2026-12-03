<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { VerifiedBackup } from "./inspection";
import { newRestoreFolderName, restoreNative } from "./nativeRestore";
import type { RestoreReport } from "./nativeRestore";
import { restoreCapability, selectRestoreParent } from "../../services/storage/destination";
import type { RestoreDirectoryHandle } from "../../services/storage/destination";
import { downloadOriginal } from "../../services/storage/browser";

const props = defineProps<{ backup: VerifiedBackup; busy: boolean }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const capability = restoreCapability();
const acknowledged = ref(false);
const working = ref(false);
const parent = shallowRef<RestoreDirectoryHandle>();
const folderName = ref("");
const report = shallowRef<RestoreReport>();
const status = ref("");
const errorMessage = ref("");
const page = ref(0);
const visibleRows = computed(() => report.value?.entries.slice(page.value * 100, (page.value + 1) * 100) ?? []);
const pages = computed(() => Math.max(1, Math.ceil((report.value?.entries.length ?? 0) / 100)));
const ready = computed(
    () =>
        capability.available && acknowledged.value && parent.value && folderName.value && !props.busy && !working.value,
);
let controller: AbortController | undefined;
let generation = 0;
let disposed = false;
watch(working, (value) => emit("busy", value));
watch(
    () => props.backup,
    () => {
        generation++;
        controller?.abort();
        parent.value = undefined;
        folderName.value = "";
        report.value = undefined;
        acknowledged.value = false;
        errorMessage.value = "";
        status.value = "Backup changed. Any previously created offline folder remains on disk; nothing is removed.";
    },
);
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller?.abort();
    parent.value = undefined;
    emit("busy", false);
});
function failureMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
async function select() {
    if (props.busy || working.value || !acknowledged.value) return;
    const current = ++generation;
    working.value = true;
    errorMessage.value = "";
    try {
        const selected = await selectRestoreParent();
        if (disposed || current !== generation) return;
        const name = newRestoreFolderName();
        parent.value = selected;
        folderName.value = name;
        status.value =
            "Parent selected with read/write permission. No folder has been created. Review the new child name before starting.";
    } catch (error) {
        if (disposed || current !== generation) return;
        if (error instanceof DOMException && error.name === "AbortError") {
            status.value = "Destination selection cancelled. The previous destination review is unchanged.";
        } else {
            errorMessage.value = `Destination selection failed: ${failureMessage(error)}`;
            status.value = "No folder was created. Allow read/write permission when selecting an offline parent.";
        }
    } finally {
        working.value = false;
    }
}
async function start() {
    if (!ready.value || !parent.value) return;
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    working.value = true;
    errorMessage.value = "";
    report.value = undefined;
    page.value = 0;
    const destination = parent.value;
    const name = folderName.value;
    // A name is single-use, even when preflight fails; retries must get a fresh child.
    folderName.value = "";
    status.value = "Checking the verified payload and new-folder conflicts before creating anything.";
    try {
        const result = await restoreNative(props.backup, destination, name, {
            signal: abort.signal,
            onProgress(path, completed, total) {
                if (!disposed && current === generation) {
                    status.value = `Created ${completed}/${total} entries: ${path}. Final tree verification is still pending.`;
                }
            },
        });
        if (disposed || current !== generation) return;
        report.value = result;
        status.value =
            result.outcome === "verified"
                ? "Offline folder verified by final path/kind inventory, file sizes and SHA-256 readback. This is not radio apply."
                : `${result.outcome === "cancelled" ? "Restoration cancelled" : "Restoration failed"}. Any partial new folder remains in place. Review the report; no rollback or cleanup was attempted.`;
    } finally {
        controller = undefined;
        working.value = false;
    }
}
function reviewAnother() {
    if (props.busy || working.value || !parent.value) return;
    folderName.value = newRestoreFolderName();
    errorMessage.value = "";
    status.value = "A different new child name is ready for review. Previous output is never reused or removed.";
}
async function downloadReport() {
    const result = report.value;
    if (!result || props.busy || working.value) return;
    const current = generation;
    working.value = true;
    errorMessage.value = "";
    try {
        const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
        await downloadOriginal({
            name: `${result.folderName}.report.json`,
            size: blob.size,
            type: blob.type,
            async getBlob() {
                return blob;
            },
        });
        if (!disposed && current === generation)
            status.value = "Report download requested; saving is unconfirmed. The report in the app is RAM-only.";
    } catch (error) {
        if (!disposed && current === generation)
            errorMessage.value = `Report download failed: ${failureMessage(error)}`;
    } finally {
        working.value = false;
    }
}
</script>

<template>
    <section aria-labelledby="native-restore-heading" class="space-y-3 rounded-md border border-default p-3">
        <h5 id="native-restore-heading" class="font-semibold">Offline restore: new local folder</h5>
        <p>{{ capability.reason }}</p>
        <p>
            Original included paths, binary bytes and empty directories are reconstructed without a payload wrapper or
            added metadata. Exclusions stay excluded. Timestamps, permissions and filesystem attributes are not
            preserved. Keep the original backup.
        </p>
        <label class="flex items-start gap-2">
            <input v-model="acknowledged" type="checkbox" :disabled="!capability.available || busy || working" />
            <span
                >I will select an offline local parent outside the source/radio/SD card, and keep it unchanged
                throughout restoration. Only a new child may be created; no existing folder may be reused.</span
            >
        </label>
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!capability.available || !acknowledged || busy || working" @click="select">
                Select offline parent (read/write)
            </UButton>
            <UButton v-if="parent && !folderName" :disabled="busy || working" @click="reviewAnother">
                Review another new folder
            </UButton>
        </div>
        <p v-if="parent" class="break-all">
            Selected offline parent: {{ parent.name }} (absolute path and radio identity cannot be verified).
        </p>
        <p v-if="folderName" class="break-all">
            New child to create: <strong>{{ folderName }}</strong>
        </p>
        <p class="text-sm text-muted">
            Selection alone writes nothing. Browser filesystem operations are not atomic or transactional: conflict
            checks cannot prevent simultaneous external changes. Do not edit, rename, sync or disconnect the destination
            during this operation. Cancellation may wait for a native operation or hash to finish.
        </p>
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!ready" @click="start">Create and verify new offline folder</UButton>
            <UButton v-if="controller" @click="controller?.abort()">Cancel offline restore</UButton>
            <UButton v-if="report" :disabled="busy || working" @click="downloadReport">Download restore report</UButton>
        </div>
        <p v-if="status" role="status" aria-live="polite" aria-label="Native restore status" class="break-all">
            {{ status }}
        </p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <section v-if="report" aria-labelledby="restore-report-heading" class="space-y-2">
            <h6 id="restore-report-heading" class="font-semibold">Offline restore report: {{ report.outcome }}</h6>
            <p class="break-all">
                {{ report.parentName }} / {{ report.folderName }}; folder state: {{ report.folderState }}.
            </p>
            <p v-if="report.failure" role="alert" class="break-all text-error">
                {{ report.failure.stage }} at {{ report.failure.path || "(preflight)" }}: {{ report.failure.message }}
            </p>
            <p v-if="report.abortFailure" role="alert" class="text-error">
                Writer abort also failed: {{ report.abortFailure }}. The final file state is uncertain.
            </p>
            <p>
                Per-entry verification describes the last completed readback, not a guarantee against later changes.
                Touched/failed entries may be incomplete; pending entries were not attempted by this run. No partial
                folder is automatically deleted. Keep it separate for review; a retry uses a different new child.
                Closing this inspection or reloading drops the report and destination handle, not disk output.
            </p>
            <table aria-label="Offline restore report" class="w-full text-left text-sm">
                <thead>
                    <tr>
                        <th scope="col">Relative path</th>
                        <th scope="col">Kind</th>
                        <th scope="col">State</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="entry in visibleRows" :key="entry.path">
                        <th scope="row" class="break-all font-medium">{{ entry.path }}</th>
                        <td>{{ entry.kind }}</td>
                        <td>{{ entry.state }}</td>
                    </tr>
                </tbody>
            </table>
            <div v-if="pages > 1" class="flex items-center gap-3">
                <UButton :disabled="page === 0" aria-label="Previous restore report page" @click="page--"
                    >Previous</UButton
                >
                <p>Page {{ page + 1 }} of {{ pages }}</p>
                <UButton :disabled="page + 1 >= pages" aria-label="Next restore report page" @click="page++"
                    >Next</UButton
                >
            </div>
        </section>
    </section>
</template>
