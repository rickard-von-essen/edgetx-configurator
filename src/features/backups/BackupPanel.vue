<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { backupFilenameIssue, backupInventory } from "./inventory";
import type { BackupScope } from "./inventory";
import { inspectBackupProfile } from "./profileConfidence";
import type { ProfileConfidence } from "./profileConfidence";
import type { RawWorkspace } from "../workspaces/workspace";
import { generateBackup, BACKUP_LIMITS } from "./archive";
import type { GeneratedBackup } from "./archive";
import { downloadOriginal } from "../../services/storage/browser";
import { accessError } from "../../services/storage/local";

const props = defineProps<{ workspace: RawWorkspace; active: boolean; busy: boolean }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const scope = ref<BackupScope>("full");
const filename = ref("edgetx-backup.zip");
const outsideSource = ref(false);
const profileId = ref("");
const filter = ref<"all" | "included" | "excluded">("all");
const page = ref(0);
const profileLoading = ref(false);
const profileInfo = shallowRef<ProfileConfidence>();
let generation = 0;
let controller: AbortController | undefined;
const generating = ref(false);
const downloading = ref(false);
const archive = shallowRef<GeneratedBackup>();
const archiveStatus = ref("");
const archiveError = ref("");
const progressPath = ref("");
let archiveGeneration = 0;
let archiveController: AbortController | undefined;
let disposed = false;
const operationBusy = computed(() => props.busy || generating.value || downloading.value);

const inventory = computed(() => backupInventory(props.workspace, scope.value));
const filenameIssue = computed(() => backupFilenameIssue(props.workspace, filename.value));
const rows = computed(() =>
    inventory.value.rows.filter(
        (row) => filter.value === "all" || (filter.value === "included" ? row.included : !row.included),
    ),
);
const pages = computed(() => Math.max(1, Math.ceil(rows.value.length / 100)));
const visibleRows = computed(() => rows.value.slice(page.value * 100, (page.value + 1) * 100));
const reviewReady = computed(
    () =>
        !operationBusy.value &&
        !profileLoading.value &&
        !inventory.value.blockers.length &&
        !filenameIssue.value &&
        outsideSource.value,
);
watch([generating, downloading], () => emit("busy", generating.value || downloading.value));
watch([() => props.workspace, scope, filename, profileId, outsideSource], () => {
    const hadArchive = Boolean(archive.value) || generating.value;
    archiveGeneration++;
    archiveController?.abort();
    archiveController = undefined;
    generating.value = false;
    downloading.value = false;
    archive.value = undefined;
    archiveError.value = "";
    archiveStatus.value = hadArchive ? "Backup choices changed. No generated archive is retained in the app." : "";
});

watch(
    () => props.workspace,
    () => {
        scope.value = "full";
        filename.value = "edgetx-backup.zip";
        outsideSource.value = false;
        profileId.value = "";
        filter.value = "all";
        page.value = 0;
        profileInfo.value = undefined;
    },
);
watch([scope, filter], () => {
    page.value = 0;
});
watch(
    [() => props.workspace, () => props.active, profileId],
    async () => {
        const current = ++generation;
        controller?.abort();
        if (!props.active) {
            profileLoading.value = false;
            return;
        }
        const capture = new AbortController();
        controller = capture;
        profileLoading.value = true;
        profileInfo.value = undefined;
        try {
            const result = await inspectBackupProfile(props.workspace, profileId.value || undefined, capture.signal);
            if (current === generation) profileInfo.value = result;
        } catch {
            if (!capture.signal.aborted && current === generation) {
                profileInfo.value = {
                    level: "unknown",
                    message:
                        "Source metadata inspection failed. Raw selection is unchanged; select the source again to retry.",
                    hardwareIdentity: "unverified",
                };
            }
        } finally {
            if (current === generation) profileLoading.value = false;
        }
    },
    { immediate: true },
);
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller?.abort();
    archiveGeneration++;
    archiveController?.abort();
    archive.value = undefined;
    emit("busy", false);
});

async function createArchive() {
    if (!reviewReady.value) {
        archiveError.value =
            "Resolve the backup review blockers and retention acknowledgement before generating an archive.";
        return;
    }
    const current = ++archiveGeneration;
    const capture = new AbortController();
    archiveController = capture;
    archive.value = undefined;
    archiveError.value = "";
    progressPath.value = "";
    archiveStatus.value = "Generating an archive in RAM. No backup has been saved.";
    generating.value = true;
    try {
        const result = await generateBackup(props.workspace, {
            scope: scope.value,
            filename: filename.value,
            outsideSource: outsideSource.value,
            selectedProfileId: profileId.value || undefined,
            signal: capture.signal,
            onProgress(progress) {
                if (current !== archiveGeneration || disposed) return;
                progressPath.value = progress.currentPath;
                archiveStatus.value = `Processed ${progress.processedEntries}/${progress.totalEntries} entries; ${progress.payloadBytes} payload bytes. No backup has been saved.`;
            },
        });
        if (current !== archiveGeneration || disposed) return;
        archive.value = result;
        archiveStatus.value =
            "Archive generated in RAM, not saved. Use Download backup archive, then verify the saved file.";
    } catch (error) {
        if (current !== archiveGeneration || disposed) return;
        archiveStatus.value = capture.signal.aborted ? "Archive generation cancelled. No backup was saved." : "";
        if (!capture.signal.aborted) {
            archiveError.value =
                error instanceof Error ? error.message : "Archive generation failed. No backup was saved.";
        }
    } finally {
        if (current === archiveGeneration) {
            generating.value = false;
            archiveController = undefined;
            progressPath.value = "";
        }
    }
}

function cancelArchive() {
    archiveStatus.value =
        "Cancellation requested. The current SHA-256 operation may need to finish. No backup has been saved.";
    archiveController?.abort();
}

async function downloadArchive() {
    const result = archive.value;
    if (!result || operationBusy.value) {
        archiveError.value = "Create an archive and wait for the current operation before downloading.";
        return;
    }
    const current = archiveGeneration;
    archiveError.value = "";
    downloading.value = true;
    try {
        await downloadOriginal({
            name: result.filename,
            size: result.blob.size,
            type: result.blob.type,
            async getBlob() {
                return result.blob;
            },
        });
        if (current !== archiveGeneration || disposed) return;
        archiveStatus.value =
            "Download requested. Save outside the source/radio tree and verify the file. The app cannot confirm the save or destination; retention and archive verification remain unconfirmed.";
    } catch (error) {
        if (current !== archiveGeneration || disposed) return;
        archiveError.value = accessError(error, "download the backup archive").message;
        archiveStatus.value = "The download request failed. No saved backup is confirmed; you can retry the download.";
    } finally {
        if (current === archiveGeneration) downloading.value = false;
    }
}

function discardArchive() {
    archive.value = undefined;
    archiveStatus.value =
        "Generated archive released from the app. Any requested download remains controlled by your browser.";
    archiveError.value = "";
}
</script>

<template>
    <section aria-labelledby="backup-heading" class="space-y-4">
        <h4 id="backup-heading" class="font-semibold">Backup scope and inventory</h4>
        <p v-if="!archive">No backup archive has been created for the current review.</p>
        <p>Backup ZIPs are distinct from Companion .etx documents. No source or radio files are written.</p>
        <fieldset :disabled="operationBusy" class="space-y-2">
            <legend class="font-medium">Backup scope</legend>
            <label class="flex items-start gap-2">
                <input v-model="scope" type="radio" value="full" name="backup-scope" />
                <span>Full-SD: entire selected directory, including custom and unknown content</span>
            </label>
            <label class="flex items-start gap-2">
                <input v-model="scope" type="radio" value="configuration" name="backup-scope" />
                <span>Configuration only: all RADIO/MODELS contents and root SD-pack version/target metadata</span>
            </label>
        </fieldset>

        <dl class="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt class="font-medium">Source coverage</dt>
            <dd>
                {{
                    workspace.source.kind === "directory"
                        ? "Selected directory tree"
                        : "Individual files only, not a full SD tree"
                }}
            </dd>
            <dt class="font-medium">Included</dt>
            <dd>{{ inventory.includedFiles }} files; {{ inventory.includedDirectories }} directories</dd>
            <dt class="font-medium">Source bytes</dt>
            <dd>
                {{
                    inventory.knownSourceBytes === null
                        ? "Unsupported total size"
                        : `${inventory.knownSourceBytes} known bytes`
                }}; {{ inventory.unknownSizeFiles }} file size(s) unknown
            </dd>
            <dt class="font-medium">Captured selection</dt>
            <dd>{{ inventory.capturedBytes }} bytes; {{ inventory.uncapturedFiles }} file(s) not captured</dd>
            <dt class="font-medium">Empty directories</dt>
            <dd>{{ inventory.emptyDirectories }} confirmed; {{ inventory.unknownEmptyDirectories }} unconfirmed</dd>
            <dt class="font-medium">Excluded</dt>
            <dd>{{ inventory.excludedEntries }} recorded entries (shown below)</dd>
        </dl>
        <ul v-if="inventory.blockers.length" aria-label="Backup review blockers" class="space-y-1 text-error">
            <li v-for="message in inventory.blockers" :key="message">{{ message }}</li>
        </ul>
        <ul aria-label="Backup limitations" class="space-y-1 text-muted">
            <li v-for="message in inventory.warnings" :key="message">{{ message }}</li>
        </ul>

        <div class="space-y-2">
            <label for="backup-profile" class="block font-medium">Optional source profile</label>
            <select
                id="backup-profile"
                v-model="profileId"
                :disabled="operationBusy"
                class="rounded-md border border-default bg-default p-2"
            >
                <option value="">Unknown / no profile selected</option>
                <option :value="POCKET_2_12_4.id">Pocket ELRS / v2.12.4</option>
            </select>
            <p v-if="profileLoading">Inspecting captured radio-file metadata only...</p>
            <div v-else-if="profileInfo" aria-label="Source profile confidence" class="space-y-1">
                <p>Confidence: {{ profileInfo.level }}</p>
                <p v-if="profileInfo.board || profileInfo.version">
                    File declaration: {{ profileInfo.board || "unknown board" }} /
                    {{ profileInfo.version || "unknown version" }}
                </p>
                <p>{{ profileInfo.message }}</p>
                <p>Physical radio identity remains unverified. Profile confidence does not change raw backup bytes.</p>
            </div>
        </div>

        <div class="space-y-2">
            <label for="backup-filename" class="block font-medium">Proposed archive filename</label>
            <input
                id="backup-filename"
                v-model="filename"
                :disabled="operationBusy"
                type="text"
                maxlength="255"
                aria-describedby="backup-filename-help"
                class="w-full rounded-md border border-default p-2"
            />
            <p id="backup-filename-help" class="text-sm text-muted">
                Checks all recorded source names, including excluded entries. Browser downloads do not let the app check
                the final destination; save outside the source and radio/SD card.
            </p>
            <p v-if="filenameIssue" class="text-error">{{ filenameIssue }}</p>
            <label class="flex items-start gap-2">
                <input v-model="outsideSource" :disabled="operationBusy" type="checkbox" />
                <span>I will retain the backup outside this source directory and radio/SD card.</span>
            </label>
            <p aria-label="Backup review readiness">
                {{
                    reviewReady
                        ? "Inventory and filename review requirements are satisfied; you can generate an archive."
                        : "Backup review is blocked, incomplete or an operation is in progress."
                }}
            </p>
        </div>

        <div class="space-y-2">
            <p class="text-sm text-muted">
                Stored ZIP entries use original bytes without compression. Generation hashes one file at a time, within
                {{ BACKUP_LIMITS.maxTotalBytes / (1024 * 1024) }} MiB payload and
                {{ BACKUP_LIMITS.maxFileBytes / (1024 * 1024) }} MiB/file. Raw and generated blobs coexist in RAM; this
                is not a disk-streaming or automatic-save operation.
            </p>
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="!reviewReady" @click="createArchive">Create backup archive</UButton>
                <UButton v-if="generating" @click="cancelArchive">Cancel archive generation</UButton>
                <UButton v-if="archive" :disabled="operationBusy" @click="downloadArchive"
                    >Download backup archive</UButton
                >
                <UButton v-if="archive" :disabled="operationBusy" @click="discardArchive"
                    >Discard generated archive</UButton
                >
            </div>
            <p v-if="archive">Archive: {{ archive.filename }}; {{ archive.blob.size }} ZIP bytes.</p>
            <p v-if="progressPath" class="break-all">Current entry: {{ progressPath }}</p>
            <p v-if="archiveStatus" role="status" aria-live="polite" aria-label="Backup export status">
                {{ archiveStatus }}
            </p>
            <p v-if="archiveError" role="alert" class="text-error">{{ archiveError }}</p>
            <p class="text-sm text-muted">
                SHA-256 digests provide integrity, not authenticity. Reopening/inspection is B03; restore is B04.
            </p>
        </div>

        <div class="space-y-2">
            <label for="backup-inventory-filter" class="block font-medium">Inventory filter</label>
            <select
                id="backup-inventory-filter"
                v-model="filter"
                class="rounded-md border border-default bg-default p-2"
            >
                <option value="all">All recorded entries</option>
                <option value="included">Included entries</option>
                <option value="excluded">Excluded entries</option>
            </select>
            <p v-if="!rows.length">No entries match this filter.</p>
            <div v-else class="overflow-x-auto">
                <table aria-label="Backup inventory" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col" class="p-2">Relative path</th>
                            <th scope="col" class="p-2">Selection</th>
                            <th scope="col" class="p-2">Source size / directory</th>
                            <th scope="col" class="p-2">Capture / reason</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in visibleRows" :key="row.entry.id" class="border-b border-default align-top">
                            <th scope="row" class="max-w-sm break-all p-2 font-medium">{{ row.entry.path }}</th>
                            <td class="p-2">{{ row.included ? "Included" : "Excluded" }}</td>
                            <td class="p-2">
                                <template v-if="row.entry.kind === 'file'">{{
                                    row.entry.size === null ? "Unknown" : `${row.entry.size} bytes`
                                }}</template>
                                <template v-else>{{
                                    row.emptyDirectory === true
                                        ? "Empty directory"
                                        : row.emptyDirectory === null
                                          ? "Directory contents unconfirmed"
                                          : "Directory"
                                }}</template>
                            </td>
                            <td class="p-2">
                                <p>{{ row.reason }}</p>
                                <p v-if="row.entry.kind === 'file' && !row.entry.data" class="text-error">
                                    Bytes not captured
                                </p>
                                <ul v-if="row.entry.diagnostics.length" class="text-error">
                                    <li v-for="(diagnostic, index) in row.entry.diagnostics" :key="index">
                                        {{ diagnostic.message }}
                                    </li>
                                </ul>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div v-if="pages > 1" class="flex flex-wrap items-center gap-3">
                <UButton :disabled="page === 0" aria-label="Previous backup inventory page" @click="page--"
                    >Previous</UButton
                >
                <p>Page {{ page + 1 }} of {{ pages }} (100 entries per page)</p>
                <UButton :disabled="page + 1 >= pages" aria-label="Next backup inventory page" @click="page++"
                    >Next</UButton
                >
            </div>
        </div>
    </section>
</template>
