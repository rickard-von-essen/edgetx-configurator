<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { RawWorkspace } from "../workspaces/workspace";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { browseModels, inspectModelFile } from "./catalogue";
import type { ModelCatalogue, ModelRow } from "./catalogue";
import ModelDraftPanel from "./ModelDraftPanel.vue";
import ModelInputLinesPanel from "./ModelInputLinesPanel.vue";
import ModelInputCurvesPanel from "./ModelInputCurvesPanel.vue";
import ModelInputInsertionPanel from "./ModelInputInsertionPanel.vue";
import ModelMixesPanel from "./ModelMixesPanel.vue";
import ModelMixWorkbenchPanel from "./ModelMixWorkbenchPanel.vue";
import ModelOutputsWorkbenchPanel from "./ModelOutputsWorkbenchPanel.vue";
import ModelReferenceInspection from "./ModelReferenceInspection.vue";
import ModelInputReferencesPanel from "./ModelInputReferencesPanel.vue";
import type { DraftGuardState } from "./modelDraft";
import { qualifyEtx } from "../companion/document";

const props = defineProps<{ workspace: RawWorkspace; busy: boolean }>();
const emit = defineEmits<{
    draftGuard: [value: DraftGuardState | undefined];
    requestDiscard: [label: string, action: () => void];
    busy: [value: boolean];
}>();
const draftMode = ref<
    "scalar" | "input-lines" | "input-curves" | "input-insertion" | "mixes" | "mix-workbench" | "outputs"
>();
const draftGuard = shallowRef<DraftGuardState>();
const childBusy = ref(false);
const disabled = computed(() => props.busy || childBusy.value);
const profileId = ref("");
const catalogue = shallowRef<ModelCatalogue>();
const detail = shallowRef<ModelRow>();
const selectedId = ref<number>();
const page = ref(0);
const loading = ref(false);
const status = ref("");
const detailError = ref("");
const companionIssues = shallowRef<readonly string[]>([]);
let controller: AbortController | undefined;
let detailController: AbortController | undefined;
let generation = 0;
let detailGeneration = 0;
const pages = computed(() => Math.max(1, Math.ceil((catalogue.value?.rows.length ?? 0) / 100)));
const rows = computed(() => catalogue.value?.rows.slice(page.value * 100, (page.value + 1) * 100) ?? []);
watch(
    () => props.workspace,
    () => {
        profileId.value = "";
    },
);
watch(
    [() => props.workspace, profileId],
    async () => {
        const current = ++generation;
        controller?.abort();
        detailController?.abort();
        detailGeneration++;
        selectedId.value = undefined;
        detail.value = undefined;
        detailError.value = "";
        closeDraft();
        catalogue.value = undefined;
        companionIssues.value = [];
        page.value = 0;
        loading.value = true;
        const abort = new AbortController();
        controller = abort;
        status.value = "Reading captured YAML one file at a time; original bytes remain unchanged.";
        try {
            const issues =
                props.workspace.source.kind === "companion"
                    ? await qualifyEtx(props.workspace, profileId.value, abort.signal)
                    : [];
            if (current !== generation) return;
            companionIssues.value = issues;
            const result = await browseModels(
                props.workspace,
                profileId.value || undefined,
                abort.signal,
                (done, total) => {
                    if (current === generation) status.value = `Inspected ${done}/${total} captured YAML entries.`;
                },
            );
            if (current === generation) {
                catalogue.value = result;
                status.value = `Read-only catalogue: ${result.rows.length} YAML candidates, including invalid/metadata entries.`;
            }
        } catch (error) {
            if (current === generation)
                status.value = abort.signal.aborted
                    ? "Model browsing cancelled. No model data was changed."
                    : `Model browsing failed: ${error instanceof Error ? error.message : "Captured data could not be inspected."}`;
        } finally {
            if (current === generation) loading.value = false;
        }
    },
    { immediate: true },
);

watch(selectedId, async (id) => {
    const current = ++detailGeneration;
    detailController?.abort();
    detail.value = undefined;
    detailError.value = "";
    const row = catalogue.value?.rows.find((item) => item.file.id === id);
    if (!row) return;
    const abort = new AbortController();
    detailController = abort;
    try {
        const result = await inspectModelFile(row.file, profileId.value || undefined, abort.signal);
        if (current === detailGeneration) detail.value = result;
    } catch (error) {
        if (!abort.signal.aborted && current === detailGeneration) {
            detailError.value = `Model detail inspection failed: ${error instanceof Error ? error.message : "Unknown read failure."}`;
        }
    }
});
onBeforeUnmount(() => {
    generation++;
    detailGeneration++;
    controller?.abort();
    detailController?.abort();
    emit("draftGuard", undefined);
    emit("busy", false);
});
function updateGuard(value: DraftGuardState | undefined) {
    draftGuard.value = value;
    emit("draftGuard", value);
}
function closeDraft() {
    draftMode.value = undefined;
    updateGuard(undefined);
}
function updateBusy(value: boolean) {
    childBusy.value = value;
    emit("busy", value);
}
function guarded(label: string, action: () => void) {
    if (disabled.value) return;
    if (draftGuard.value?.dirty) {
        status.value = "Unsaved draft changes require discard review before continuing.";
        emit("requestDiscard", label, action);
    } else action();
}
function selectProfile(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLSelectElement)) return;
    const next = input.value;
    input.value = profileId.value;
    if (next === profileId.value) return;
    guarded("change the model format context", () => {
        closeDraft();
        profileId.value = next;
    });
}
function selectModel(id: number) {
    if (id === selectedId.value) return;
    guarded("inspect another model", () => {
        closeDraft();
        selectedId.value = id;
    });
}
</script>

<template>
    <section aria-labelledby="model-browser-heading" class="space-y-3">
        <h4 id="model-browser-heading" class="font-semibold">Read-only model browser</h4>
        <p>
            Native YAML candidates in MODELS/ (or individually selected YAML files) are listed read-only. The dedicated
            Companion selector inspects native ETX members; ordinary file selection keeps archives opaque. Qualified
            models can open separate RAM-only name/timer/Inputs/notes, existing-Mixes or Outputs drafts. Outputs has
            independently reviewed qualified offline native/Companion output. Originals remain available in Inventory.
        </p>
        <label for="model-profile" class="block font-medium">Model format context</label>
        <select
            id="model-profile"
            :value="profileId"
            :disabled="disabled || loading"
            class="rounded-md border border-default bg-default p-2"
            @change="selectProfile"
        >
            <option value="">Unknown / no profile selected</option>
            <option :value="POCKET_2_12_4.id">Pocket ELRS / v2.12.4 (explicit context only)</option>
        </select>
        <p>
            Filenames, saved names, numeric filename indices and RF receiver/module IDs are distinct. No profile is
            assigned automatically. Numbered Pocket references are interpreted only with explicit matching context and
            qualified saved radio settings; no connected radio or empty slot is inferred.
        </p>
        <p role="status" aria-live="polite">{{ status }}</p>
        <section v-if="companionIssues.length" role="alert" aria-label="Companion edit and export blockers">
            <p>Companion editing/export blocked for the entire document. Captured original bytes remain available.</p>
            <ul>
                <li v-for="issue in companionIssues" :key="issue">{{ issue }}</li>
            </ul>
        </section>
        <UButton v-if="loading" @click="controller?.abort()">Cancel model browsing</UButton>
        <template v-if="catalogue">
            <ul aria-label="Model browser warnings" class="space-y-1 text-muted">
                <li v-for="message in catalogue.warnings" :key="message">{{ message }}</li>
            </ul>
            <p aria-label="Saved active model reference" class="break-all">{{ catalogue.activeReference }}</p>
            <p v-if="!catalogue.rows.length">
                No native YAML candidates found. Open a MODELS-containing directory or select model YAML files; archives
                remain opaque.
            </p>
            <div v-else class="overflow-x-auto">
                <table aria-label="Model catalogue" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col" class="p-2">File / filename index</th>
                            <th scope="col" class="p-2">Saved name / version</th>
                            <th scope="col" class="p-2">State / diagnostics</th>
                            <th scope="col" class="p-2">View</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in rows" :key="row.file.id" class="border-b border-default align-top">
                            <th scope="row" class="break-all p-2 font-medium">
                                {{ row.file.path }}
                                <p>
                                    Filename index:
                                    {{ row.filenameIndex === undefined ? "not recognized" : row.filenameIndex }}
                                </p>
                                <p v-if="row.file.id === catalogue.activeEntryId">
                                    Saved active reference target (not hardware identity)
                                </p>
                            </th>
                            <td class="break-all p-2">
                                {{
                                    row.name === undefined
                                        ? "(no readable model name)"
                                        : row.name === ""
                                          ? "(empty name)"
                                          : row.name
                                }}
                                <p>Declared version: {{ row.version || "(absent)" }}</p>
                                <p>
                                    Raw labels:
                                    {{
                                        row.labels === undefined
                                            ? "(absent)"
                                            : row.labels === ""
                                              ? "(empty)"
                                              : row.labels
                                    }}
                                </p>
                                <p v-for="id in row.receiverIds" :key="id.module">
                                    Module {{ id.module }} receiver/model ID: {{ id.value }} (not slot index)
                                </p>
                            </td>
                            <td class="p-2">
                                {{ row.status }}
                                <ul>
                                    <li v-for="message in row.diagnostics" :key="message">{{ message }}</li>
                                </ul>
                            </td>
                            <td class="p-2">
                                <UButton
                                    :disabled="disabled"
                                    :aria-label="`Inspect model file ${row.file.path}`"
                                    @click="selectModel(row.file.id)"
                                    >Inspect</UButton
                                >
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div v-if="pages > 1" class="flex items-center gap-3">
                <UButton :disabled="page === 0" aria-label="Previous model page" @click="page--">Previous</UButton>
                <p>Page {{ page + 1 }} of {{ pages }}</p>
                <UButton :disabled="page + 1 >= pages" aria-label="Next model page" @click="page++">Next</UButton>
            </div>
        </template>
        <p v-if="detailError" role="alert" class="text-error">{{ detailError }}</p>
        <section v-if="detail" aria-labelledby="model-details-heading" class="space-y-2">
            <h5 id="model-details-heading" class="font-semibold">Native model details: {{ detail.file.path }}</h5>
            <p>
                {{ detail.status }}. Radio apply is not enabled. Existing-scalar native export requires a qualified
                draft and explicit review.
            </p>
            <UButton
                v-if="detail.draftEligible && !draftMode && !loading && !companionIssues.length"
                :disabled="busy"
                @click="draftMode = 'scalar'"
            >
                Start RAM-only model draft
            </UButton>
            <ModelDraftPanel
                v-if="draftMode === 'scalar'"
                :workspace="workspace"
                :file="detail.file"
                :profile-id="profileId"
                :busy="busy"
                @guard="updateGuard"
                @close="closeDraft"
                @request-discard="guarded"
                @busy="updateBusy"
            />
            <UButton
                v-if="detail.draftEligible && !draftMode && !loading && !companionIssues.length"
                :disabled="busy"
                @click="draftMode = 'input-lines'"
                >Start RAM-only Inputs line draft</UButton
            >
            <ModelInputLinesPanel
                v-if="draftMode === 'input-lines'"
                :workspace="workspace"
                :file="detail.file"
                :profile-id="profileId"
                :busy="busy"
                @guard="updateGuard"
                @close="closeDraft"
                @request-discard="guarded"
                @busy="updateBusy"
            />
            <UButton
                v-if="detail.draftEligible && !draftMode && !loading && !companionIssues.length"
                :disabled="busy"
                @click="draftMode = 'input-curves'"
                >Start RAM-only Inputs curve draft</UButton
            >
            <ModelInputCurvesPanel
                v-if="draftMode === 'input-curves'"
                :workspace="workspace"
                :file="detail.file"
                :profile-id="profileId"
                :busy="busy"
                @guard="updateGuard"
                @close="closeDraft"
                @request-discard="guarded"
                @busy="updateBusy"
            />
            <UButton
                v-if="detail.draftEligible && !draftMode && !loading && !companionIssues.length"
                :disabled="busy"
                @click="draftMode = 'input-insertion'"
                >Start RAM-only Inputs insertion draft</UButton
            >
            <ModelInputInsertionPanel
                v-if="draftMode === 'input-insertion'"
                :workspace="workspace"
                :file="detail.file"
                :profile-id="profileId"
                :busy="busy"
                @guard="updateGuard"
                @close="closeDraft"
                @request-discard="guarded"
                @busy="updateBusy"
            />
            <UButton
                v-if="detail.draftEligible && !draftMode && !loading && !companionIssues.length"
                :disabled="busy"
                @click="draftMode = 'mixes'"
                >Start RAM-only Mixes draft</UButton
            >
            <ModelMixesPanel
                v-if="draftMode === 'mixes'"
                :workspace="workspace"
                :file="detail.file"
                :profile-id="profileId"
                :busy="busy"
                @guard="updateGuard"
                @close="closeDraft"
                @request-discard="guarded"
                @busy="updateBusy"
            />
            <UButton
                v-if="detail.draftEligible && !draftMode && !loading && !companionIssues.length"
                :disabled="busy"
                @click="draftMode = 'mix-workbench'"
                >Start RAM Mixes workbench</UButton
            >
            <ModelMixWorkbenchPanel
                v-if="draftMode === 'mix-workbench'"
                :workspace="workspace"
                :file="detail.file"
                :profile-id="profileId"
                :busy="busy"
                @guard="updateGuard"
                @close="closeDraft"
                @request-discard="guarded"
                @busy="updateBusy"
            />
            <UButton
                v-if="detail.role === 'model' && detail.file.data && !draftMode && !loading"
                :disabled="disabled"
                @click="
                    guarded('open Outputs RAM', () => {
                        draftMode = 'outputs';
                    })
                "
                >Outputs RAM</UButton
            >
            <ModelOutputsWorkbenchPanel
                v-if="draftMode === 'outputs'"
                :workspace="workspace"
                :file="detail.file"
                :profile-id="profileId || undefined"
                :busy="busy"
                :readonly="Boolean(companionIssues.length)"
                @guard="updateGuard"
                @close="closeDraft"
                @request-discard="guarded"
                @busy="updateBusy"
            />
            <p>
                Setup is recorded under header/top-level fields; timers use timers, inputs expoData, mixes mixData,
                outputs limitData and RF module settings moduleData. header.modelId contains module/receiver IDs, not
                the filename's slot index. Raw tokens/indices are shown without assumed defaults, units or physical RF
                state. Missing groups are not interpreted as disabled/default channels.
            </p>
            <dl class="grid gap-1 text-sm sm:grid-cols-2">
                <template v-for="group in detail.groups" :key="group.name"
                    ><dt class="font-medium">{{ group.name }}</dt>
                    <dd>
                        {{
                            group.count === undefined
                                ? "Absent or not a collection"
                                : `${group.count} explicit records/fields`
                        }}
                    </dd></template
                >
            </dl>
            <ul>
                <li v-for="message in detail.diagnostics" :key="message">{{ message }}</li>
            </ul>
            <p v-if="detail.scalarLimitReached">
                Only the first 500 scalar fields are displayed; additional data remains unchanged in the original file.
            </p>
            <ModelReferenceInspection
                :rows="detail.references"
                :profile-id="detail.version === POCKET_2_12_4.version ? profileId : undefined"
                :prefix="`model-${detail.file.id}`"
                :scalar-limit-reached="detail.scalarLimitReached"
            />
            <ModelInputReferencesPanel
                v-if="detail.inputReferences"
                :inventory="detail.inputReferences"
                :prefix="`model-${detail.file.id}`"
                :busy="busy"
            />
            <p>
                Labels/list files are raw organization declarations, not a supported color-radio profile or reordering
                instruction. Unknown fields are included below. Text over 256 characters is explicitly marked as
                display-truncated; originals are not truncated.
            </p>
            <div class="overflow-x-auto">
                <table aria-label="Native scalar inventory" class="w-full text-left text-sm">
                    <thead>
                        <tr>
                            <th scope="col" class="p-2">Native path (JSON array)</th>
                            <th scope="col" class="p-2">Original scalar text</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="(scalar, index) in detail.scalars"
                            :key="index"
                            class="border-b border-default align-top"
                        >
                            <th scope="row" class="break-all p-2 font-medium">{{ scalar.path }}</th>
                            <td class="break-all whitespace-pre-wrap p-2">{{ scalar.text }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>
    </section>
</template>
