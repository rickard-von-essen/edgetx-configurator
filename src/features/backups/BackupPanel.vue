<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { backupFilenameIssue, backupInventory } from "./inventory";
import type { BackupScope } from "./inventory";
import { inspectBackupProfile } from "./profileConfidence";
import type { ProfileConfidence } from "./profileConfidence";
import type { RawWorkspace } from "../workspaces/workspace";

const props = defineProps<{ workspace: RawWorkspace; active: boolean; busy: boolean }>();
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
        !props.busy &&
        !profileLoading.value &&
        !inventory.value.blockers.length &&
        !filenameIssue.value &&
        outsideSource.value,
);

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
    generation++;
    controller?.abort();
});
</script>

<template>
    <section aria-labelledby="backup-heading" class="space-y-4">
        <h4 id="backup-heading" class="font-semibold">Backup scope and inventory</h4>
        <p>No backup archive has been created. Archive creation is the subsequent B02 task.</p>
        <fieldset :disabled="busy" class="space-y-2">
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
                :disabled="busy"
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
                :disabled="busy"
                type="text"
                maxlength="255"
                aria-describedby="backup-filename-help"
                class="w-full rounded-md border border-default p-2"
            />
            <p id="backup-filename-help" class="text-sm text-muted">
                Checks all recorded source names, including excluded entries. No output location is selected or written
                yet.
            </p>
            <p v-if="filenameIssue" class="text-error">{{ filenameIssue }}</p>
            <label class="flex items-start gap-2">
                <input v-model="outsideSource" :disabled="busy" type="checkbox" />
                <span>I will retain the backup outside this source directory and radio/SD card.</span>
            </label>
            <p aria-label="Backup review readiness">
                {{
                    reviewReady
                        ? "Inventory and filename review requirements are satisfied; archive creation still requires B02."
                        : "Backup review is blocked or incomplete. No archive has been created."
                }}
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
