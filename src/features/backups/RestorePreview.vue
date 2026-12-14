<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { BACKUP_LIMITS } from "./archive";
import { inspectBackup } from "./inspection";
import type { VerifiedBackup } from "./inspection";
import { BackupInspectionError } from "./inspectionError";
import OfflineExtraction from "./OfflineExtraction.vue";
import NativeRestore from "./NativeRestore.vue";
import ModelApplyPanel from "../models/ModelApplyPanel.vue";
import RadioSettingsRestorePanel from "../radio/RadioSettingsRestorePanel.vue";

const props = defineProps<{ busy: boolean }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const selected = shallowRef<File>();
const verified = shallowRef<VerifiedBackup>();
const reopenedArchive = shallowRef<File>();
const inspecting = ref(false);
const extractionBusy = ref(false);
const nativeBusy = ref(false);
const modelBusy = ref(false);
const settingsBusy = ref(false);
const inspectedFilename = ref("");
const status = ref("");
const errorMessage = ref("");
const page = ref(0);
const excludedPage = ref(0);
let controller: AbortController | undefined;
let generation = 0;
let disposed = false;
const preview = computed(() => verified.value?.manifest);
const visibleEntries = computed(() => preview.value?.entries.slice(page.value * 100, (page.value + 1) * 100) ?? []);
const visibleExclusions = computed(
    () => preview.value?.excludedEntries.slice(excludedPage.value * 100, (excludedPage.value + 1) * 100) ?? [],
);
const pages = computed(() => Math.max(1, Math.ceil((preview.value?.entries.length ?? 0) / 100)));
const excludedPages = computed(() => Math.max(1, Math.ceil((preview.value?.excludedEntries.length ?? 0) / 100)));
const fileCount = computed(() => preview.value?.entries.filter((entry) => entry.kind === "file").length ?? 0);
const operationBusy = computed(
    () =>
        props.busy ||
        inspecting.value ||
        extractionBusy.value ||
        nativeBusy.value ||
        modelBusy.value ||
        settingsBusy.value,
);

watch(
    [inspecting, extractionBusy, nativeBusy, modelBusy, settingsBusy],
    () =>
        emit(
            "busy",
            inspecting.value || extractionBusy.value || nativeBusy.value || modelBusy.value || settingsBusy.value,
        ),
    { flush: "sync" },
);
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller?.abort();
    selected.value = undefined;
    verified.value = undefined;
    reopenedArchive.value = undefined;
    inspectedFilename.value = "";
    emit("busy", false);
});
function selectArchive(event: Event) {
    if (operationBusy.value) {
        status.value = "Wait for the current operation or cancel inspection before selecting another archive.";
        return;
    }
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) {
        errorMessage.value = "The backup selector is unavailable. Reload the page.";
        return;
    }
    if (!input.files?.length) {
        status.value = "Backup selection cancelled. The existing selection is unchanged.";
        return;
    }
    generation++;
    controller?.abort();
    selected.value = input.files[0];
    input.value = "";
    verified.value = undefined;
    reopenedArchive.value = undefined;
    page.value = 0;
    excludedPage.value = 0;
    errorMessage.value = "";
    status.value = "Archive selected, not verified. Inspection writes nothing.";
}
async function inspect() {
    if (operationBusy.value) {
        status.value = "Wait for the current operation before starting another inspection.";
        return;
    }
    const file = selected.value;
    if (!file) {
        errorMessage.value = "Select a Configurator backup ZIP first.";
        return;
    }
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    verified.value = undefined;
    page.value = 0;
    excludedPage.value = 0;
    inspecting.value = true;
    errorMessage.value = "";
    status.value = "Checking ZIP structure and manifest before reading payload files. No writes are requested.";
    try {
        const result = await inspectBackup(file, {
            signal: abort.signal,
            onProgress(progress) {
                if (!disposed && current === generation) {
                    status.value = `Verified ${progress.verifiedEntries}/${progress.totalEntries} entries: ${progress.currentPath}`;
                }
            },
        });
        if (disposed || current !== generation) return;
        verified.value = result;
        reopenedArchive.value = file;
        inspectedFilename.value = file.name;
        selected.value = undefined;
        status.value =
            "Archive integrity verified. Restore preview only; no destination selected and no files written.";
    } catch (error) {
        if (disposed || current !== generation) return;
        if (abort.signal.aborted) {
            status.value = "Backup inspection cancelled. No verified preview or writes were produced.";
        } else {
            status.value = "Inspection failed. Restore preview is unavailable; no files were written.";
            errorMessage.value =
                error instanceof BackupInspectionError
                    ? `${error.kind === "unsupported" ? "Unsupported backup" : error.kind === "not-backup" ? "Not a Configurator backup" : "Backup rejected"}: ${error.message}`
                    : error instanceof Error
                      ? `Backup inspection failed: ${error.message}`
                      : "Backup inspection failed. Select the file again to retry.";
        }
    } finally {
        if (current === generation) {
            inspecting.value = false;
            controller = undefined;
        }
    }
}
function cancel() {
    status.value = "Inspection cancellation requested. The current checksum/hash operation may need to finish.";
    controller?.abort();
}
function clear() {
    if (operationBusy.value) return;
    selected.value = undefined;
    verified.value = undefined;
    reopenedArchive.value = undefined;
    inspectedFilename.value = "";
    errorMessage.value = "";
    status.value = "Backup selection and verified payload released from RAM. Source files are unchanged.";
}
</script>

<template>
    <section
        id="backup-inspection"
        aria-labelledby="backup-inspection-heading"
        class="space-y-4 rounded-md border border-default p-4"
    >
        <h3 id="backup-inspection-heading" class="text-xl font-semibold">Backup inspection and restore preview</h3>
        <p>
            Inspect a Configurator backup without opening a destination or requesting write permission. Ordinary ZIPs
            and Companion .etx documents are not Configurator backups.
        </p>
        <label for="backup-inspection-file" class="block font-medium">Select backup archive for inspection</label>
        <input
            id="backup-inspection-file"
            type="file"
            :disabled="operationBusy"
            class="block w-full rounded-md border border-default p-3"
            @change="selectArchive"
            @cancel="status = 'Backup selection cancelled. The existing selection is unchanged.'"
        />
        <p v-if="selected" class="break-all">
            Selected: {{ selected.name }}; {{ selected.size }} bytes; not yet verified.
        </p>
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!selected || operationBusy" @click="inspect">Inspect backup archive</UButton>
            <UButton v-if="inspecting" @click="cancel">Cancel backup inspection</UButton>
            <UButton v-if="selected || verified" :disabled="operationBusy" @click="clear"
                >Close backup inspection</UButton
            >
        </div>
        <p class="text-sm text-muted">
            Supports version-1 stored ZIP32 backups produced by this app. Compression, encryption, ZIP64, extra fields
            and archive comments are unsupported; nothing is expanded. Bounds:
            {{ BACKUP_LIMITS.maxTotalBytes / (1024 * 1024) }} MiB payload,
            {{ BACKUP_LIMITS.maxFileBytes / (1024 * 1024) }} MiB/file, {{ BACKUP_LIMITS.maxEntries }} recorded paths,
            4096 UTF-8 bytes/path, 16 MiB manifest. Verified payload is retained in RAM until closed or replaced.
            Existing workspace/archive data may coexist.
        </p>
        <p v-if="status" role="status" aria-live="polite" aria-label="Backup inspection status" class="break-all">
            {{ status }}
        </p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <section v-if="preview" aria-labelledby="restore-preview-heading" class="space-y-3">
            <h4 id="restore-preview-heading" class="font-semibold">Verified restore inventory</h4>
            <p>
                All ZIP checksums, payload sizes and SHA-256 digests match this manifest. This is integrity
                verification, not authenticity, content compatibility or permission to apply settings to a radio.
            </p>
            <dl class="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                <dt class="font-medium">Scope</dt>
                <dd>
                    {{
                        preview.scope === "full"
                            ? "Full selected directory"
                            : "Configuration only — not a full/self-contained SD backup"
                    }}
                </dd>
                <dt class="font-medium">Recorded source</dt>
                <dd class="break-all">{{ preview.source.name }} (selected directory tree only)</dd>
                <dt class="font-medium">Capture window</dt>
                <dd>{{ preview.source.captureStartedAt }} to {{ preview.source.captureFinishedAt }}</dd>
                <dt class="font-medium">Created / generator</dt>
                <dd>{{ preview.createdAt }} / {{ preview.generator.name }} {{ preview.generator.version }}</dd>
                <dt class="font-medium">Included</dt>
                <dd>
                    {{ fileCount }} files; {{ preview.entries.length - fileCount }} directories;
                    {{ preview.payloadBytes }} bytes
                </dd>
                <dt class="font-medium">Archived profile claim (not requalified)</dt>
                <dd>
                    {{ preview.profile.level }}; {{ preview.profile.board || "unknown board" }} /
                    {{ preview.profile.version || "unknown version" }}; selected
                    {{ preview.profile.selectedProfileId || "none" }}
                </dd>
            </dl>
            <p class="break-all">Archived profile message: {{ preview.profile.message }}</p>
            <p>
                Physical radio identity and authenticity remain unverified. Installed MCU, bootloader and RF-module
                firmware are not captured. Raw YAML/models are not validated by this inspection.
            </p>
            <p>
                No destination is selected by inspection. Review native new-folder reconstruction or the
                manual-extraction ZIP below. Radio restore/apply remains disabled.
            </p>
            <div class="overflow-x-auto">
                <table aria-label="Verified restore inventory" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col" class="p-2">Relative path</th>
                            <th scope="col" class="p-2">Kind / size</th>
                            <th scope="col" class="p-2">Integrity</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="entry in visibleEntries" :key="entry.path" class="border-b border-default align-top">
                            <th scope="row" class="break-all p-2 font-medium">{{ entry.path }}</th>
                            <td class="p-2">
                                {{
                                    entry.kind === "directory"
                                        ? "Directory (preserved, including empty folders)"
                                        : `${entry.size} bytes`
                                }}
                            </td>
                            <td class="break-all p-2">
                                {{ entry.kind === "file" ? `SHA-256 verified: ${entry.sha256}` : "Directory verified" }}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div v-if="pages > 1" class="flex items-center gap-3">
                <UButton :disabled="page === 0" aria-label="Previous restore inventory page" @click="page--"
                    >Previous</UButton
                >
                <p>Page {{ page + 1 }} of {{ pages }}</p>
                <UButton :disabled="page + 1 >= pages" aria-label="Next restore inventory page" @click="page++"
                    >Next</UButton
                >
            </div>
            <h5 class="font-medium">Recorded exclusions ({{ preview.excludedEntries.length }})</h5>
            <p v-if="!preview.excludedEntries.length">No exclusions were declared in this archive.</p>
            <ul v-else aria-label="Restore exclusions" class="space-y-1">
                <li v-for="entry in visibleExclusions" :key="entry.path" class="break-all">
                    {{ entry.path }} ({{ entry.kind }}): {{ entry.reason }}
                </li>
            </ul>
            <div v-if="excludedPages > 1" class="flex items-center gap-3">
                <UButton
                    :disabled="excludedPage === 0"
                    aria-label="Previous restore exclusion page"
                    @click="excludedPage--"
                    >Previous</UButton
                >
                <p>Exclusion page {{ excludedPage + 1 }} of {{ excludedPages }}</p>
                <UButton
                    :disabled="excludedPage + 1 >= excludedPages"
                    aria-label="Next restore exclusion page"
                    @click="excludedPage++"
                    >Next</UButton
                >
            </div>
            <NativeRestore
                v-if="verified"
                :backup="verified"
                :busy="busy || inspecting || extractionBusy || modelBusy || settingsBusy"
                @busy="nativeBusy = $event"
            />
            <OfflineExtraction
                v-if="verified"
                :backup="verified"
                :source-archive-name="inspectedFilename"
                :busy="busy || inspecting || nativeBusy || modelBusy || settingsBusy"
                @busy="extractionBusy = $event"
            />
            <ModelApplyPanel
                v-if="verified && reopenedArchive"
                :backup="verified"
                :reopened-archive="reopenedArchive"
                :busy="busy || inspecting || extractionBusy || nativeBusy || settingsBusy"
                @busy="modelBusy = $event"
            />
            <RadioSettingsRestorePanel
                v-if="verified && reopenedArchive"
                :backup="verified"
                :reopened-archive="reopenedArchive"
                :busy="busy || inspecting || extractionBusy || nativeBusy || modelBusy"
                @busy="settingsBusy = $event"
            />
        </section>
    </section>
</template>
