<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import type { MixPlan } from "./modelMixes";
import type { MixWorkbenchPlan } from "./modelMixWorkbench";
import { prepareMixWorkbenchExport } from "./modelMixWorkbenchExport";
import { prepareMixExport } from "./modelMixExport";
import type { PreparedMixExport } from "./modelMixExport";
import { prepareMixEtxExport, prepareMixWorkbenchEtxExport } from "../companion/document";
import type { PreparedEtxExport } from "../companion/document";
import { downloadOriginal } from "../../services/storage/browser";
import { nativeModelFilenameIndex } from "./modelNameExport";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";

const props = defineProps<{
    workspace: RawWorkspace;
    file: WorkspaceFile;
    profileId: string;
    plan: MixPlan | MixWorkbenchPlan;
    revision: number;
    pending: boolean;
    busy: boolean;
}>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const reviewed = ref(false);
const offline = ref(false);
const working = ref(false);
const output = shallowRef<{ model: PreparedMixExport; archive?: PreparedEtxExport }>();
const controller = shallowRef<AbortController>();
const status = ref("");
const errorMessage = ref("");
const companion = computed(() => props.workspace.source.kind === "companion");
const label = computed(() => ("lines" in props.plan ? "Mixes workbench" : "Mixes"));
const unavailable = computed(() => {
    if (props.profileId !== POCKET_2_12_4.id) return "Explicit Pocket ELRS / v2.12.4 context is required.";
    if (!props.workspace.entries.includes(props.file)) return "The model no longer belongs to this captured workspace.";
    if (nativeModelFilenameIndex(props.file.name) === undefined)
        return "Mixes output requires an existing model00.yml through model99.yml filename.";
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
    status.value = "Mixes review changed. Prepared bytes released; no saved output is confirmed.";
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
            "Resolve pending Mixes text and independently review the complete plan and offline destination.";
        return;
    }
    const current = ++generation;
    const abort = new AbortController();
    controller.value = abort;
    working.value = true;
    output.value = undefined;
    errorMessage.value = "";
    try {
        const plan = props.plan;
        const options = { profileId: props.profileId, signal: abort.signal };
        const archive = companion.value
            ? "lines" in plan
                ? await prepareMixWorkbenchEtxExport(props.workspace, props.file, { ...options, plan })
                : await prepareMixEtxExport(props.workspace, props.file, { ...options, plan })
            : undefined;
        const model =
            archive?.model ??
            ("lines" in plan
                ? await prepareMixWorkbenchExport(props.file, { ...options, plan })
                : await prepareMixExport(props.file, { ...options, plan }));
        if (disposed || current !== generation || abort.signal.aborted) return;
        output.value = { model, archive };
        status.value =
            "Complete source-bound Mixes output prepared and hashed in RAM, not saved. The draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Mixes output cancelled; no saved output is confirmed."
            : "Mixes output failed; originals and the last valid draft are unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Mixes output preparation failed.";
    } finally {
        if (controller.value === abort) controller.value = undefined;
        working.value = false;
    }
}
async function download() {
    const prepared = output.value;
    if (!ready.value || !prepared) {
        errorMessage.value = "Prepare the current reviewed Mixes output before requesting a download.";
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
                if (disposed || current !== generation) throw new Error("The Mixes review changed before download.");
                return blob;
            },
        });
        if (!disposed && current === generation)
            status.value =
                "Browser download requested. Saving, destination and final filename are unconfirmed; the draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        errorMessage.value = error instanceof Error ? error.message : "Mixes download failed.";
        status.value = "Download failed; no saved output is confirmed.";
    } finally {
        working.value = false;
    }
}
</script>

<template>
    <section :aria-label="`Reviewed ${label} output`" class="space-y-2 rounded-md border border-default p-3">
        <h6 class="font-semibold">
            {{ companion ? "Source-bound native Companion Mixes output" : "Source-bound native model Mixes output" }}
        </h6>
        <p v-if="'lines' in plan">
            Reconstruct every final line from its captured origin, explicit destination and complete trim/timing values.
            Copies, ordering and deletions are included, never a partial six-field plan. Names/filenames, references,
            curves, radio settings, notes/assets and every unrelated byte stay unchanged. No defaults or source/radio
            writes.
        </p>
        <p v-else>
            Reconstruct the complete existing-six-field Mixes plan from the exact original. Names/filenames,
            channels/order, trim/timing/curves, radio settings, notes/assets and every unrelated byte stay unchanged. No
            structural changes, other scalar edits, notes bundle or radio writes.
        </p>
        <p v-if="!companion">One native model YAML only, not a full backup.</p>
        <p v-else>
            The original genuine ETX document is retained on no-op. Edited stored ZIP metadata/compression may change;
            every unedited member remains exact.
        </p>
        <table
            v-if="'lines' in plan"
            aria-label="Complete Mixes workbench output plan"
            class="w-full text-left text-sm"
        >
            <thead>
                <tr>
                    <th scope="col">Final line / captured origin</th>
                    <th scope="col">Complete final values</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="(line, index) in plan.lines" :key="index">
                    <th scope="row">{{ index }} / {{ line.originIndex }}</th>
                    <td>{{ JSON.stringify(line) }}</td>
                </tr>
            </tbody>
        </table>
        <table v-else aria-label="Complete Mixes output plan" class="w-full text-left text-sm">
            <thead>
                <tr>
                    <th scope="col">Native path</th>
                    <th scope="col">Final applied value</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="edit in plan.edits" :key="JSON.stringify(edit.path)">
                    <th scope="row">{{ JSON.stringify(edit.path) }}</th>
                    <td>{{ edit.value }}</td>
                </tr>
            </tbody>
        </table>
        <p v-if="'lines' in plan && !plan.lines.length">
            Complete deletion plan: no Mixes lines remain; references are not renumbered.
        </p>
        <p v-else-if="'edits' in plan && !plan.edits.length">
            No final field changes: exact original model bytes will be retained.
        </p>
        <p v-if="pending">Pending Mixes text blocks preparation and download; apply or discard it first.</p>
        <p v-if="unavailable" role="alert" class="text-error">{{ unavailable }}</p>
        <label class="block"
            ><input v-model="reviewed" type="checkbox" :disabled="busy || working" /> I reviewed the complete
            {{ label }} plan
            {{
                "lines" in plan
                    ? "including every final origin/destination, copies/deletions and trim/timing values; preserve references, curves and names/notes/RF data."
                    : "and unchanged channels/order, trim/timing/curves, names/notes/RF data."
            }}</label
        >
        <label class="block"
            ><input v-model="offline" type="checkbox" :disabled="busy || working" /> I will save {{ label }} output in a
            new empty offline folder away from source/radio/SD, keep the original filename and reject overwrite
            prompts.</label
        >
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="!ready" @click="prepare">Prepare {{ label }} output</UButton>
            <UButton v-if="controller" @click="controller?.abort()">Cancel {{ label }} output</UButton>
            <UButton v-if="output" :disabled="!ready" @click="download">Download {{ label }} output</UButton>
            <UButton v-if="output" :disabled="busy || working" @click="invalidate"
                >Discard prepared {{ label }} output</UButton
            >
        </div>
        <section v-if="output" :aria-label="`Prepared ${label} output`" class="space-y-1 break-all">
            <p>
                {{ output.archive?.filename ?? output.model.filename }};
                {{ output.archive?.blob.size ?? output.model.blob.size }} bytes; name {{ output.model.name }} unchanged.
            </p>
            <p>
                {{
                    output.model.noOp
                        ? "Model no-op: exact captured bytes retained."
                        : "Only the complete validated source-bound Mixes plan changed."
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
        <p v-if="status" role="status" aria-label="Mixes output status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
