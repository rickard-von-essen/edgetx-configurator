<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { nativeModelFilenameIndex, prepareModelNameExport } from "./modelNameExport";
import type { PreparedModelNameExport } from "./modelNameExport";
import { notesBundlePath, reviewModelNotes } from "./modelNotes";
import { prepareModelBundle } from "./modelBundle";
import type { PreparedModelBundle } from "./modelBundle";
import type { NotesSelection } from "./notesDraft";
import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { downloadOriginal } from "../../services/storage/browser";
import { prepareEtxExport } from "../companion/document";
import type { PreparedEtxExport } from "../companion/document";

const props = defineProps<{
    workspace: RawWorkspace;
    file: WorkspaceFile;
    profileId: string;
    originalName: string;
    appliedName: string;
    revision: number;
    pendingInput: boolean;
    busy: boolean;
    edits?: readonly NativeEdit[];
    notesSelection?: NotesSelection;
    reviewToken?: string;
}>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const notesAccepted = ref(false);
const offlineAccepted = ref(false);
const working = ref(false);
const output = shallowRef<PreparedModelNameExport>();
const bundleOutput = shallowRef<PreparedModelBundle>();
const etxOutput = shallowRef<PreparedEtxExport>();
const companion = computed(() => props.workspace.source.kind === "companion");
const exportKind = ref("model");
const controller = shallowRef<AbortController>();
const status = ref("");
const errorMessage = ref("");
const page = ref(0);
let generation = 0;
let disposed = false;
const notes = computed(() => reviewModelNotes(props.workspace, props.originalName, props.appliedName));
const bundlePath = computed(() => {
    if (!props.notesSelection) return { error: "Select and apply a supported notes draft before preparing a bundle." };
    try {
        const path = notesBundlePath(props.workspace, props.originalName, props.appliedName, props.notesSelection);
        return { path: companion.value ? `MODELS/${path.slice(7).toLowerCase()}` : path };
    } catch (error) {
        return { error: error instanceof Error ? error.message : "The notes association could not be reviewed." };
    }
});
const pages = computed(() => Math.max(1, Math.ceil(notes.value.matches.length / 100)));
const matches = computed(() => notes.value.matches.slice(page.value * 100, (page.value + 1) * 100));
const unavailable = computed(() => {
    if (props.profileId !== POCKET_2_12_4.id) return "Explicit Pocket ELRS / v2.12.4 context is required.";
    if (!props.workspace.entries.includes(props.file)) return "The model no longer belongs to this captured workspace.";
    if (nativeModelFilenameIndex(props.file.name) === undefined) {
        return "Native export requires an existing model00.yml through model99.yml filename. No filename or slot is invented.";
    }
    return "";
});
const ready = computed(
    () =>
        !props.busy &&
        !working.value &&
        !props.pendingInput &&
        !unavailable.value &&
        (exportKind.value !== "bundle" || !bundlePath.value.error) &&
        notesAccepted.value &&
        offlineAccepted.value,
);
watch(working, (value) => emit("busy", value), { flush: "sync" });
function invalidate() {
    generation++;
    controller.value?.abort();
    if (output.value || bundleOutput.value || etxOutput.value || working.value) {
        status.value =
            "Export review changed. Prepared bytes released; any already requested browser download remains outside the app's control.";
    }
    output.value = undefined;
    bundleOutput.value = undefined;
    etxOutput.value = undefined;
    errorMessage.value = "";
}
watch(
    [
        () => props.workspace,
        () => props.file,
        () => props.profileId,
        () => props.originalName,
        () => props.appliedName,
        () => props.revision,
        () => props.pendingInput,
        () => props.edits,
        () => props.notesSelection,
        () => props.reviewToken,
        exportKind,
    ],
    () => {
        invalidate();
        notesAccepted.value = false;
        offlineAccepted.value = false;
        page.value = 0;
    },
    { flush: "sync" },
);
watch([notesAccepted, offlineAccepted], invalidate, { flush: "sync" });
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller.value?.abort();
    output.value = undefined;
    bundleOutput.value = undefined;
    etxOutput.value = undefined;
    emit("busy", false);
});
async function prepare() {
    if (!ready.value) {
        errorMessage.value =
            "Apply or discard pending text and resolve native identity, notes and offline-save review first.";
        return;
    }
    const current = ++generation;
    const abort = new AbortController();
    controller.value = abort;
    const originalName = props.originalName;
    working.value = true;
    output.value = undefined;
    errorMessage.value = "";
    bundleOutput.value = undefined;
    etxOutput.value = undefined;
    status.value = "Preparing and hashing the reviewed native model output in RAM. Nothing has been saved.";
    try {
        const options = {
            profileId: props.profileId,
            name: props.appliedName,
            edits: props.edits ?? [],
            signal: abort.signal,
        };
        let bundle: PreparedModelBundle | undefined;
        let etx: PreparedEtxExport | undefined;
        let prepared: PreparedModelNameExport;
        if (companion.value) {
            if (exportKind.value === "bundle" && !props.notesSelection)
                throw new Error("A selected and applied notes draft is required.");
            etx = await prepareEtxExport(props.workspace, props.file, {
                ...options,
                notes: exportKind.value === "bundle" ? props.notesSelection : undefined,
            });
            prepared = etx.model;
        } else if (exportKind.value === "bundle") {
            if (!props.notesSelection) throw new Error("A selected and applied notes draft is required.");
            bundle = await prepareModelBundle(props.workspace, props.file, { ...options, notes: props.notesSelection });
            prepared = bundle.model;
        } else {
            prepared = await prepareModelNameExport(props.file, options);
        }
        if (disposed || current !== generation) return;
        if (abort.signal.aborted) throw new DOMException("Native preparation cancelled.", "AbortError");
        if (prepared.originalName !== originalName) {
            throw new Error("The source name differs from the reviewed original. Reopen the draft before exporting.");
        }
        output.value = prepared;
        bundleOutput.value = bundle;
        etxOutput.value = etx;
        status.value = etx
            ? "Native Companion archive prepared in RAM, not saved. Unchanged member bytes are retained; the draft remains unsaved."
            : "Native model file prepared in RAM, not saved. Download it separately; this does not change originals or mark the draft saved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Native export preparation cancelled. No saved output is confirmed."
            : "Native export preparation failed. The draft and captured originals are unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Native export preparation failed.";
    } finally {
        if (controller.value === abort) controller.value = undefined;
        working.value = false;
    }
}
function cancel() {
    controller.value?.abort();
    status.value = "Native preparation cancellation requested. The current parse/hash operation may need to finish.";
}
async function download() {
    const prepared = output.value;
    const bundle = bundleOutput.value;
    const etx = etxOutput.value;
    if (!ready.value || !prepared) {
        errorMessage.value = "Prepare the current reviewed native model before requesting a download.";
        return;
    }
    const current = generation;
    working.value = true;
    errorMessage.value = "";
    try {
        await downloadOriginal({
            name: etx?.filename ?? bundle?.filename ?? prepared.filename,
            size: (etx?.blob ?? bundle?.blob ?? prepared.blob).size,
            type: (etx?.blob ?? bundle?.blob ?? prepared.blob).type,
            async getBlob() {
                if (disposed || current !== generation)
                    throw new Error("Export review changed before the download request.");
                return etx?.blob ?? bundle?.blob ?? prepared.blob;
            },
        });
        if (disposed || current !== generation) return;
        status.value = etx
            ? "Native Companion download requested. Saving, destination and filename are unconfirmed. Retain it in a new empty offline folder without overwriting the original; the draft remains unsaved."
            : bundle
              ? "Model/notes ZIP download requested. Extract only into a new empty offline folder, away from the source/radio/SD card, without overwrites. Saving and extraction are unconfirmed; the draft remains unsaved."
              : "Native model download requested. Saving, destination and final filename are unconfirmed. Keep the filename unchanged in a new offline folder; the draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        errorMessage.value = error instanceof Error ? error.message : "Native model download request failed.";
        status.value =
            "Native download request failed. No saved output is confirmed; the prepared file can be retried.";
    } finally {
        working.value = false;
    }
}
</script>

<template>
    <section aria-labelledby="model-name-export-heading" class="space-y-3 rounded-md border border-default p-3">
        <h6 id="model-name-export-heading" class="font-semibold">
            {{ companion ? "Native Companion archive export" : "Native model and notes export" }}
        </h6>
        <p v-if="companion">
            Export the existing captured ETX document, changing only this model's applied name/timer/qualified Inputs
            scalars and optionally reviewed notes. All other members, including radio settings and opaque assets, retain
            their original bytes. A no-op retains the entire archive exactly. Edited archives use stored ZIP32:
            compression, timestamps and other ZIP metadata may change. No Configurator manifest, SD backup, radio apply
            or model lifecycle operation.
        </p>
        <p v-else>
            Export only the applied name, supported timer and qualified existing Inputs scalars into the original
            <strong>{{ file.name }}</strong> filename. Filename/numbering, RF settings, unknown fields and unrelated
            bytes are preserved. This is one native YAML model, optionally accompanied by selected notes in a two-file
            ZIP; not a full SD backup, Configurator backup or Companion .etx document. It is not radio apply, hardware
            identification or whole-model compatibility validation.
        </p>
        <p v-if="unavailable" class="text-error">{{ unavailable }}</p>
        <p v-if="pendingInput">
            Unapplied model/notes text blocks native preparation/download. Apply valid input or discard it first.
        </p>
        <label for="model-export-kind" class="block">Native output</label>
        <select
            id="model-export-kind"
            v-model="exportKind"
            :disabled="busy || working"
            class="rounded-md border border-default p-2"
        >
            <option value="model">
                {{
                    companion ? "Native Companion ETX (retain existing notes unchanged)" : "Model YAML only (no notes)"
                }}
            </option>
            <option value="bundle">
                {{ companion ? "Native Companion ETX with reviewed notes" : "Reviewed model + notes ZIP" }}
            </option>
        </select>
        <template v-if="exportKind === 'bundle'">
            <p v-if="bundlePath.error" role="alert" class="text-error">{{ bundlePath.error }}</p>
            <p v-else-if="companion" class="break-all">
                Review model MODELS/{{ file.name }} and notes {{ bundlePath.path }}. Other archive members are retained.
            </p>
            <p v-else class="break-all">Bundle: MODELS/{{ file.name }} and {{ bundlePath.path }} only.</p>
            <p>
                This copies notes out to the reviewed association in a new offline folder. Originals are retained. No
                notes ownership is inferred; no source is moved, renamed, merged, deleted or overwritten. Other SD
                assets and radio settings {{ companion ? "remain unchanged in the ETX archive" : "are not included" }}.
            </p>
        </template>
        <section aria-label="Model notes association review" class="space-y-2">
            <p>Original name: {{ originalName || "(empty)" }}; applied name: {{ appliedName || "(empty)" }}.</p>
            <p>Notes coverage: {{ notes.coverage }}; {{ notes.matches.length }} matching path(s).</p>
            <p class="break-all">Original-name candidates: {{ notes.originalPaths.join(", ") }}</p>
            <p class="break-all">New-name candidates: {{ notes.newPaths.join(", ") }}</p>
            <ul aria-label="Model notes warnings" class="space-y-1">
                <li v-for="warning in notes.warnings" :key="warning">{{ warning }}</li>
            </ul>
            <ul v-if="matches.length" aria-label="Matching model notes" class="space-y-1">
                <li v-for="(match, index) in matches" :key="`${match.path}-${index}`" class="break-all">
                    {{ match.path }} - {{ match.association }}; {{ match.kind }};
                    {{
                        match.capturedBytes === null
                            ? "bytes not captured/not a file"
                            : match.capturedBytes === 0
                              ? "captured empty file"
                              : `${match.capturedBytes} captured bytes`
                    }}.
                    {{ match.diagnostics.join(" ") }}
                </li>
            </ul>
            <div v-if="pages > 1" class="flex items-center gap-3">
                <UButton :disabled="page === 0" aria-label="Previous notes association page" @click="page--"
                    >Previous</UButton
                >
                <p>Page {{ page + 1 }} of {{ pages }}</p>
                <UButton :disabled="page + 1 >= pages" aria-label="Next notes association page" @click="page++"
                    >Next</UButton
                >
            </div>
        </section>
        <label class="flex items-start gap-2">
            <input v-model="notesAccepted" type="checkbox" :disabled="busy || working" />
            <span v-if="exportKind === 'bundle'"
                >I reviewed the selected notes, copy-out association, collisions and uncertain coverage. Source
                originals are retained; this does not prove notes ownership.</span
            >
            <span v-else-if="companion"
                >I reviewed notes/checklist associations and uncertain archive coverage. Existing notes remain
                unchanged, including old-name files that do not follow a renamed model automatically.</span
            >
            <span v-else
                >I reviewed notes/checklist associations and uncertain coverage. No notes will be moved, copied or
                renamed.</span
            >
        </label>
        <label class="flex items-start gap-2">
            <input v-model="offlineAccepted" type="checkbox" :disabled="busy || working" />
            <span
                >I will save into a new empty offline folder, away from the source/radio/SD card, preserve the original
                filename and reject overwrite prompts.</span
            >
        </label>
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!ready" @click="prepare">{{
                companion
                    ? "Prepare native Companion archive"
                    : exportKind === "bundle"
                      ? "Prepare model and notes bundle"
                      : "Prepare native model file"
            }}</UButton>
            <UButton v-if="controller" @click="cancel">Cancel native preparation</UButton>
            <UButton v-if="output" :disabled="!ready" @click="download">{{
                etxOutput
                    ? "Download native Companion archive"
                    : bundleOutput
                      ? "Download model and notes bundle"
                      : "Download native model file"
            }}</UButton>
            <UButton v-if="output" :disabled="busy || working" @click="invalidate"
                >Discard prepared native file</UButton
            >
        </div>
        <section v-if="output" aria-label="Prepared native model file" class="space-y-1 break-all">
            <p>
                {{ output.filename }}; filename index {{ output.filenameIndex }} (declaration only);
                {{ output.blob.size }} bytes.
            </p>
            <p>
                {{
                    output.noOp
                        ? "No-op: exact original bytes retained."
                        : "Only supported existing name/timer/Inputs scalar tokens changed."
                }}
            </p>
            <p>Original SHA-256: {{ output.originalSha256 }}</p>
            <p>Prepared SHA-256: {{ output.outputSha256 }}</p>
            <p>Digests describe these bytes, not authenticity or safe deployment to a radio.</p>
            <template v-if="bundleOutput">
                <p>{{ bundleOutput.filename }}: {{ bundleOutput.blob.size }} ZIP bytes.</p>
                <p>
                    Notes: {{ bundleOutput.notesPath }}; {{ bundleOutput.notesBytes }} bytes. Captured original:
                    {{ bundleOutput.sourcePath ?? "(new notes draft)" }}.
                </p>
                <p>Notes SHA-256: {{ bundleOutput.notesSha256 }}</p>
                <p>Bundle SHA-256: {{ bundleOutput.sha256 }}</p>
            </template>
            <template v-if="etxOutput">
                <p>{{ etxOutput.filename }}: {{ etxOutput.blob.size }} native ETX bytes.</p>
                <p>
                    {{
                        etxOutput.noOp
                            ? "Archive no-op: exact original archive bytes retained."
                            : "Edited native archive; unedited member bytes retained. ZIP metadata/compression may change."
                    }}
                </p>
                <p>Original archive SHA-256: {{ etxOutput.originalSha256 }}</p>
                <p>Prepared archive SHA-256: {{ etxOutput.sha256 }}</p>
            </template>
        </section>
        <p v-if="status" role="status" aria-label="Native model export status" aria-live="polite">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <p class="text-sm text-muted">
            Preparation, output and acknowledgements are RAM-only. Edits, undo/redo/reset, source/profile changes or
            changed review choices release prepared output. A browser download is never a confirmed save and does not
            clear dirty state or permit overwriting a source/radio file.
            {{
                companion
                    ? "Existing archive notes are retained; changes require explicit notes review."
                    : "Notes are included only in an explicitly reviewed bundle."
            }}
            Imported notes, scripts and assets are never executed.
        </p>
    </section>
</template>
