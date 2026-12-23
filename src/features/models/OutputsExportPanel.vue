<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import type { ModelOutputsEditorSnapshot, ModelOutputValues } from "./modelOutputs";
import { MODEL_OUTPUTS_GATE, outputCenterMicroseconds, outputPercentText } from "./modelOutputs";
import { prepareOutputsExport } from "./modelOutputsExport";
import type { PreparedOutputsExport } from "./modelOutputsExport";
import { prepareOutputsEtxExport } from "../companion/document";
import type { PreparedEtxExport } from "../companion/document";
import { downloadOriginal } from "../../services/storage/browser";
import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import { nativeModelFilenameIndex } from "./modelNameExport";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";

const props = withDefaults(
    defineProps<{
        workspace: RawWorkspace;
        file: WorkspaceFile;
        profileId?: string;
        snapshot?: ModelOutputsEditorSnapshot;
        disabled?: boolean;
    }>(),
    { profileId: undefined, snapshot: undefined, disabled: false },
);
const emit = defineEmits<{ busy: [value: boolean] }>();
const reviewed = ref(false);
const offline = ref(false);
const working = ref(false);
const output = shallowRef<{ model: PreparedOutputsExport; archive?: PreparedEtxExport }>();
const controller = shallowRef<AbortController>();
const status = ref("");
const errorMessage = ref("");
const companion = computed(() => props.workspace.source.kind === "companion");
const plan = computed(() => props.snapshot?.plan);
const unavailable = computed(() => {
    if (props.profileId !== POCKET_2_12_4.id)
        return "Explicit source-qualified Pocket ELRS / EdgeTX 2.12.4 context is required.";
    if (!props.workspace.entries.includes(props.file))
        return "The selected model no longer belongs to this captured workspace.";
    if (nativeModelFilenameIndex(props.file.name) === undefined)
        return "Outputs export preserves an existing model00.yml through model99.yml filename.";
    if (!props.snapshot?.state?.qualified || !plan.value)
        return "A complete qualified applied Outputs snapshot and source-bound plan are required.";
    if (plan.value.profileId !== props.profileId) return "The applied Outputs plan belongs to a different profile.";
    return "";
});
const pending = computed(() => props.snapshot?.pending ?? true);
const eligible = computed(() => !unavailable.value && !pending.value);
const blocked = computed(() => props.disabled || working.value || !eligible.value);
const ready = computed(() => !blocked.value && reviewed.value && offline.value);
const sourceName = computed(() =>
    plan.value
        ? inspectNativeYaml(plan.value.originalBytes, { profileId: props.profileId }).scalarText(["header", "name"])
        : undefined,
);
let generation = 0;
let disposed = false;
watch(working, (value) => emit("busy", value), { immediate: true, flush: "sync" });
function invalidate(message: string) {
    generation++;
    controller.value?.abort();
    output.value = undefined;
    errorMessage.value = "";
    status.value = message;
}
// Parent disabled feedback can include this panel's own busy; it is not a source change.
watch(
    [
        () => props.workspace,
        () => props.file,
        () => props.profileId,
        () => props.snapshot,
        () => props.snapshot?.state?.revision,
        () => props.snapshot?.plan,
        () => props.snapshot?.pending,
    ],
    () => {
        reviewed.value = false;
        offline.value = false;
        invalidate(
            "Outputs source or applied snapshot changed. Prepared bytes and acknowledgements released; no saved output is confirmed.",
        );
    },
    { flush: "sync" },
);
watch(
    [reviewed, offline],
    () => invalidate("Outputs review changed. Prepared bytes released; no saved output is confirmed."),
    { flush: "sync" },
);
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller.value?.abort();
    output.value = undefined;
    emit("busy", false);
});
function acknowledge(kind: "plan" | "offline", event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const current = kind === "plan" ? reviewed : offline;
    if (blocked.value || disposed) {
        input.checked = current.value;
        errorMessage.value =
            "Resolve pending/staged Outputs work and use a qualified idle captured model before acknowledging this independent review.";
        return;
    }
    current.value = input.checked;
}
function currentOperation(current: number, abort: AbortController) {
    return !disposed && current === generation && !abort.signal.aborted;
}
async function prepare() {
    const applied = plan.value;
    const profileId = props.profileId;
    if (!ready.value || !applied || !profileId || disposed) {
        errorMessage.value =
            "Resolve pending/staged work, review the complete applied Outputs plan and independently acknowledge a new empty offline destination while idle.";
        return;
    }
    const current = ++generation;
    const abort = new AbortController();
    controller.value = abort;
    working.value = true;
    output.value = undefined;
    errorMessage.value = "";
    status.value = "Preparing and hashing complete source-bound Outputs bytes in RAM; nothing is saved.";
    try {
        const file = props.file;
        const workspace = props.workspace;
        const options = { profileId, plan: applied, signal: abort.signal };
        const prepared =
            workspace.source.kind === "companion"
                ? await prepareOutputsEtxExport(workspace, file, options)
                : await prepareOutputsExport(file, options);
        if (!currentOperation(current, abort)) return;
        output.value = "model" in prepared ? { model: prepared.model, archive: prepared } : { model: prepared };
        status.value =
            "Complete Outputs output prepared and hashed in RAM, not saved. Applied draft and dirty state remain unchanged.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Outputs preparation cancelled; no saved output is confirmed."
            : "Outputs preparation failed; originals and the applied draft remain unchanged.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Outputs preparation failed.";
    } finally {
        if (controller.value === abort) controller.value = undefined;
        working.value = false;
    }
}
async function download() {
    const prepared = output.value;
    if (!ready.value || !prepared || disposed) {
        errorMessage.value =
            "Prepare the current independently reviewed Outputs output while idle before requesting a download.";
        return;
    }
    const current = ++generation;
    const abort = new AbortController();
    controller.value = abort;
    working.value = true;
    errorMessage.value = "";
    try {
        const blob = prepared.archive?.blob ?? prepared.model.blob;
        await downloadOriginal({
            name: prepared.archive?.filename ?? prepared.model.filename,
            size: blob.size,
            type: blob.type,
            async getBlob() {
                if (!currentOperation(current, abort) || output.value !== prepared)
                    throw new Error("The Outputs source or review changed before download.");
                return blob;
            },
        });
        if (currentOperation(current, abort))
            status.value =
                "Browser download requested. Saving, retention, destination and final filename are unconfirmed; the applied draft remains unsaved.";
    } catch (error) {
        if (disposed || current !== generation) return;
        errorMessage.value = error instanceof Error ? error.message : "Outputs download failed.";
        status.value =
            "Outputs download failed; no saving or destination is confirmed. Applied draft and dirty state are unchanged.";
    } finally {
        if (controller.value === abort) controller.value = undefined;
        working.value = false;
    }
}
function cancel() {
    if (disposed || !working.value || !controller.value) {
        errorMessage.value = "No local Outputs preparation or download request is available to cancel.";
        return;
    }
    reviewed.value = false;
    offline.value = false;
    invalidate(
        "Outputs operation cancelled; no saved output is confirmed. Busy remains held until the local operation settles.",
    );
}
function discard() {
    if (blocked.value || disposed || !output.value) {
        errorMessage.value = "Wait for idle state before explicitly discarding a prepared Outputs result.";
        return;
    }
    reviewed.value = false;
    offline.value = false;
    invalidate("Prepared Outputs bytes discarded only; applied draft, history and dirty state remain unchanged.");
}
function fields(values: Readonly<ModelOutputValues>) {
    return [
        `Minimum: ${values.min} native; ${outputPercentText("min", values.min)}%`,
        `Maximum: ${values.max} native; ${outputPercentText("max", values.max)}%`,
        `Subtrim: ${values.offset} native; ${outputPercentText("offset", values.offset)}%`,
        `Center: ${values.ppmCenter} native; ${outputCenterMicroseconds(values.ppmCenter)} µs`,
        `Name: ${JSON.stringify(values.name)}`,
        `Direction: ${values.revert} native; ${values.revert === 0 ? "Normal" : "Reversed"}`,
        `Linear subtrim: ${values.symetrical} native flag`,
        `Curve: ${values.curve} native; ${values.curve === 0 ? "None" : "unsupported/read-only"}`,
    ];
}
</script>

<template>
    <section
        data-testid="outputs-export-panel"
        aria-label="Reviewed Outputs offline export"
        class="space-y-3 rounded-md border border-default p-3"
    >
        <h6 class="font-semibold">
            {{ companion ? "Source-bound Outputs Companion ETX output" : "Source-bound Outputs native model output" }}
        </h6>
        <p aria-label="Outputs offline qualification">{{ MODEL_OUTPUTS_GATE }}</p>
        <p>
            Reconstruct the complete APPLIED final plan against the exact captured model, never staged values or a
            partial command history. Preserve model header name {{ sourceName ?? "(unavailable)" }}, filename
            {{ file.name }}, source path {{ file.path }}, channel numbering, every unowned scalar/comment and all
            unrelated model/radio/note/asset data. No GVars, nonzero/custom curve objects, hardware qualification,
            source or radio writes. Preparing or downloading cannot clear dirty state or confirm saving, retention or an
            offline destination.
        </p>
        <p v-if="companion">
            A genuine captured Companion ETX archive is mandatory. No-op retains the exact original archive; edits
            replace only the selected model. ZIP metadata/compression may change, but every unedited member remains
            exact. ETX failure never falls back to YAML.
        </p>
        <p v-else>One native model YAML only, not a complete backup. Exact no-op retains the captured model bytes.</p>
        <section
            data-testid="outputs-export-plan"
            aria-label="Complete Outputs offline export plan"
            class="space-y-2 rounded-md border border-default p-2"
        >
            <h6 class="font-semibold">Independent complete APPLIED offline output review</h6>
            <p data-testid="outputs-export-state">
                Applied revision {{ snapshot?.state?.revision ?? "(unavailable)" }};
                {{ snapshot?.state?.dirty ? "unsaved applied RAM changes" : "no applied RAM differences" }}; current
                Extended limits {{ snapshot?.state?.extendedLimits ?? "(unavailable)" }}; final global flag command
                {{ plan?.extendedLimits ?? "(unchanged)" }}.
            </p>
            <p v-if="plan && !plan.changes.length">
                No final row differences. If the global flag is also unchanged, the exact captured model and genuine
                archive are retained.
            </p>
            <table
                v-if="plan?.changes.length"
                aria-label="All final Outputs offline values"
                class="w-full text-left text-sm"
            >
                <thead>
                    <tr>
                        <th scope="col">Channel / source provenance</th>
                        <th scope="col">All eight applied final fields and native/display units</th>
                    </tr>
                </thead>
                <tbody>
                    <tr
                        v-for="row in plan.changes"
                        :key="row.channel"
                        :data-testid="`outputs-export-row-${row.channel}`"
                        class="border-b border-default align-top"
                    >
                        <th scope="row">
                            CH{{ row.channel + 1 }} / native {{ row.channel }} /
                            {{
                                row.kind === "materialized"
                                    ? "explicit complete default-row materialization, with final applied edits"
                                    : "existing captured row"
                            }}
                        </th>
                        <td>
                            <p v-for="line in fields(row.values)" :key="line">{{ line }}</p>
                        </td>
                    </tr>
                </tbody>
            </table>
            <p>
                Equal endpoints and subtrim outside the endpoint interval are allowed. Extended changes validate all
                captured numeric values together, with no flag-only change or automatic clamp. Linear subtrim retains
                its exact binary native flag without inferred polarity.
            </p>
        </section>
        <p v-if="pending" data-testid="outputs-export-pending">
            Pending or staged Outputs work blocks preparation and download; explicitly apply or discard it first.
        </p>
        <p v-if="unavailable" role="alert" class="text-error">{{ unavailable }}</p>
        <label class="block"
            ><input
                id="outputs-export-reviewed"
                data-testid="outputs-export-reviewed"
                type="checkbox"
                :checked="reviewed"
                :disabled="blocked"
                @change="acknowledge('plan', $event)"
            />
            I independently reviewed every complete applied row, materialized defaults, native/display units and the
            global Extended limits value; preserve names, filenames and all unowned data.</label
        >
        <label class="block"
            ><input
                id="outputs-export-offline"
                data-testid="outputs-export-offline"
                type="checkbox"
                :checked="offline"
                :disabled="blocked"
                @change="acknowledge('offline', $event)"
            />
            I will save Outputs output in a new empty offline folder away from source/radio/SD, keep the original
            filename and reject overwrite prompts.</label
        >
        <div class="flex flex-wrap gap-2">
            <UButton
                id="outputs-export-prepare"
                data-testid="outputs-export-prepare"
                :disabled="!ready"
                @click="prepare"
                >Prepare Outputs offline output</UButton
            >
            <UButton
                v-if="controller"
                id="outputs-export-cancel"
                data-testid="outputs-export-cancel"
                :disabled="!working"
                @click="cancel"
                >Cancel Outputs offline operation</UButton
            >
            <UButton
                v-if="output"
                id="outputs-export-download"
                data-testid="outputs-export-download"
                :disabled="!ready"
                @click="download"
                >Download Outputs offline output</UButton
            >
            <UButton
                v-if="output"
                id="outputs-export-discard"
                data-testid="outputs-export-discard"
                :disabled="blocked"
                @click="discard"
                >Discard prepared Outputs output</UButton
            >
        </div>
        <section
            v-if="output"
            data-testid="outputs-export-prepared"
            aria-label="Prepared Outputs offline output"
            class="space-y-1 break-all"
        >
            <p>
                {{ output.archive?.filename ?? output.model.filename }};
                {{ output.archive?.blob.size ?? output.model.blob.size }} bytes; name {{ output.model.name }} unchanged;
                model filename {{ output.model.filename }} unchanged.
            </p>
            <p>
                {{
                    output.model.noOp
                        ? "Model no-op: exact captured bytes retained."
                        : "Only the complete validated source-bound Outputs plan changed."
                }}
            </p>
            <p>Original model SHA-256: {{ output.model.originalSha256 }}</p>
            <p>Output model SHA-256: {{ output.model.outputSha256 }}</p>
            <template v-if="output.archive">
                <p>
                    {{
                        output.archive.noOp
                            ? "Archive no-op: exact original archive retained."
                            : "Edited archive; every unedited member remains exact."
                    }}
                </p>
                <p>Original archive SHA-256: {{ output.archive.originalSha256 }}</p>
                <p>Output archive SHA-256: {{ output.archive.sha256 }}</p>
            </template>
            <p>
                Digests are integrity checks, not hardware identity, authenticity or safe radio deployment. Prepared
                bytes are not saved.
            </p>
        </section>
        <p v-if="status" data-testid="outputs-export-status" role="status" aria-label="Outputs offline output status">
            {{ status }}
        </p>
        <p v-if="errorMessage" data-testid="outputs-export-error" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
