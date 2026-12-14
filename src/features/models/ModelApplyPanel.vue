<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import type { VerifiedBackup } from "../backups/inspection";
import type { ModelApplySource, ModelApplyTarget, ModelApplyPlan } from "./modelApply";
import {
    executeModelApply,
    inspectModelApplyTarget,
    MODEL_APPLY_RELEASE,
    prepareModelApplyPlan,
    reopenModelApplySource,
} from "./modelApply";
import { modelApplyTargetCapability, selectModelApplyTarget } from "../../services/storage/modelApplyTarget";
import { LocalAccessError } from "../../services/storage/local";

const props = defineProps<{ backup: VerifiedBackup; reopenedArchive: File; busy: boolean }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const profileId = ref("");
const retained = ref(false);
const sameUnit = ref(false);
const sourceSlots = ref<number[]>([]);
const deleteSlots = ref<number[]>([]);
const source = shallowRef<ModelApplySource>();
const target = shallowRef<ModelApplyTarget>();
const plan = shallowRef<ModelApplyPlan>();
const rfReviewed = ref(false);
const notesReviewed = ref(false);
const working = ref(false);
const status = ref("");
const errorMessage = ref("");
const capability = modelApplyTargetCapability();
let controller: AbortController | undefined;
let generation = 0;
let disposed = false;
const disabled = computed(() => props.busy || working.value);
const canPrepare = computed(
    () =>
        source.value &&
        target.value?.protectedSettingsMatch &&
        retained.value &&
        sameUnit.value &&
        (sourceSlots.value.length > 0 || deleteSlots.value.length > 0) &&
        !disabled.value,
);
watch(working, (value) => emit("busy", value), { flush: "sync" });
function invalidate() {
    generation++;
    controller?.abort();
    if (plan.value) status.value = "Model restore review changed. Prepared plan released; no write was made.";
    plan.value = undefined;
    rfReviewed.value = false;
    notesReviewed.value = false;
}
watch([sourceSlots, deleteSlots, sameUnit], invalidate, { flush: "sync" });
watch(
    [() => props.backup, () => props.reopenedArchive],
    () => {
        invalidate();
        retained.value = false;
        profileId.value = "";
        source.value = undefined;
        target.value = undefined;
        sourceSlots.value = [];
        deleteSlots.value = [];
        sameUnit.value = false;
    },
    { flush: "sync" },
);
watch(
    [() => props.backup, () => props.reopenedArchive, profileId, retained],
    async () => {
        invalidate();
        source.value = undefined;
        target.value = undefined;
        sourceSlots.value = [];
        deleteSlots.value = [];
        sameUnit.value = false;
        errorMessage.value = "";
        if (!retained.value || !profileId.value) return;
        const current = ++generation;
        const abort = new AbortController();
        controller = abort;
        working.value = true;
        try {
            const checked = await reopenModelApplySource(
                props.backup,
                props.reopenedArchive,
                profileId.value,
                abort.signal,
            );
            if (disposed || current !== generation || abort.signal.aborted) return;
            source.value = checked;
            status.value =
                "Retained archive re-opened and source native data qualified. No target or write permission has been requested.";
        } catch (error) {
            if (!disposed && current === generation) {
                status.value = abort.signal.aborted
                    ? "Source qualification cancelled."
                    : "Source qualification failed; model restore is blocked.";
                if (!abort.signal.aborted)
                    errorMessage.value = error instanceof Error ? error.message : "Source qualification failed.";
            }
        } finally {
            if (controller === abort) {
                controller = undefined;
                if (!disposed) working.value = false;
            }
        }
    },
    { immediate: true },
);
onBeforeUnmount(() => {
    disposed = true;
    invalidate();
    source.value = undefined;
    target.value = undefined;
    emit("busy", false);
});
async function chooseTarget() {
    if (disabled.value || !source.value || !capability.available) return;
    const selectedSource = source.value;
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    working.value = true;
    errorMessage.value = "";
    let selectedNewTarget = false;
    try {
        const selected = await selectModelApplyTarget();
        if (disposed || current !== generation || abort.signal.aborted) return;
        selectedNewTarget = true;
        target.value = undefined;
        plan.value = undefined;
        rfReviewed.value = false;
        notesReviewed.value = false;
        const checked = await inspectModelApplyTarget(selectedSource, selected, abort.signal);
        if (disposed || current !== generation || abort.signal.aborted) return;
        target.value = checked;
        plan.value = undefined;
        sourceSlots.value = [];
        deleteSlots.value = [];
        sameUnit.value = false;
        rfReviewed.value = false;
        notesReviewed.value = false;
        status.value = checked.protectedSettingsMatch
            ? "Target native data qualified with matching protected context. Physical identity remains an explicit operator declaration, not authentication."
            : "Target protected calibration/hardware/registration context differs. Models-only restore is blocked; radio settings will not be replaced.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value =
            abort.signal.aborted || (error instanceof LocalAccessError && error.kind === "cancelled")
                ? selectedNewTarget
                    ? "New target inspection cancelled. Previous target/plan released; no qualified replacement or write."
                    : "Target selection/inspection cancelled. Any previous target review is retained."
                : "Target inspection failed; no files were written.";
        if (!abort.signal.aborted && !(error instanceof LocalAccessError && error.kind === "cancelled"))
            errorMessage.value = error instanceof Error ? error.message : "Target inspection failed.";
    } finally {
        if (controller === abort) {
            controller = undefined;
            if (!disposed) working.value = false;
        }
    }
}
async function prepare() {
    if (!canPrepare.value || !source.value || !target.value) return;
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    working.value = true;
    errorMessage.value = "";
    plan.value = undefined;
    try {
        const result = await prepareModelApplyPlan(
            source.value,
            target.value,
            { sourceSlots: [...sourceSlots.value], deleteTargetSlots: [...deleteSlots.value] },
            { retainedBackup: retained.value, samePhysicalRadio: sameUnit.value },
            abort.signal,
        );
        if (disposed || current !== generation || abort.signal.aborted) return;
        plan.value = result;
        rfReviewed.value = false;
        notesReviewed.value = false;
        status.value =
            "Models-only plan prepared in RAM, not applied. Target radio/calibration/active declaration and unrelated content remain unchanged.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Models-only plan cancelled; no files were written."
            : "Models-only plan rejected; no files were written.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Model restore plan failed.";
    } finally {
        if (controller === abort) {
            controller = undefined;
            if (!disposed) working.value = false;
        }
    }
}
async function apply() {
    if (!plan.value) {
        errorMessage.value = MODEL_APPLY_RELEASE.reason;
        return;
    }
    try {
        await executeModelApply(
            plan.value,
            undefined,
            {
                retainedBackup: retained.value,
                samePhysicalRadio: sameUnit.value,
                rfReviewed: rfReviewed.value,
                notesReviewed: notesReviewed.value,
                writeConsent: false,
                recoveryAccepted: false,
            },
            { reviewed: false },
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : MODEL_APPLY_RELEASE.reason;
        status.value =
            "Public apply is blocked; no write permission, recovery folder or target mutation was requested.";
    }
}
function clearTarget() {
    if (disabled.value) return;
    invalidate();
    target.value = undefined;
    sourceSlots.value = [];
    deleteSlots.value = [];
    sameUnit.value = false;
    status.value = "Target/model selections and plan released from RAM. Source and target are unchanged.";
}
</script>

<template>
    <section aria-labelledby="model-apply-heading" class="space-y-3 rounded-md border border-default p-3">
        <h4 id="model-apply-heading" class="font-semibold">Models-only restore/apply review</h4>
        <p>
            {{ MODEL_APPLY_RELEASE.reason }} This view is not hardware or whole-model qualification. No automatic apply,
            deletion, ID rebinding or radio-setting transfer.
        </p>
        <p>
            Re-opened source archive: {{ reopenedArchive.name }}. Confirm that this backup was retained outside the
            radio/SD/source; inspection cannot prove its physical save location.
        </p>
        <label class="block"
            ><input id="model-apply-retained" v-model="retained" type="checkbox" :disabled="disabled" /> I retained and
            re-opened this backup outside the radio/source, without overwriting its original.</label
        >
        <label for="model-apply-profile" class="block">Explicit source and target model-restore context</label>
        <select id="model-apply-profile" v-model="profileId" :disabled="disabled">
            <option value="">Unverified / blocked</option>
            <option :value="POCKET_2_12_4.id">Pocket ELRS / EdgeTX v2.12.4</option>
        </select>
        <p>{{ capability.reason }}</p>
        <UButton :disabled="disabled || !source || !capability.available" @click="chooseTarget"
            >Select current target read-only</UButton
        >
        <UButton v-if="target" :disabled="disabled" @click="clearTarget">Close target model review</UButton>
        <UButton v-if="working" @click="controller?.abort()">Cancel model restore review</UButton>
        <template v-if="source && target">
            <p>
                Target: {{ target.name }}; saved active native slot {{ target.activeSlot }}. Names/USB identifiers are
                not physical identity.
            </p>
            <p class="break-all">
                Protected source fingerprint: {{ source.protectedSha256 }}; target: {{ target.protectedSha256 }}.
            </p>
            <p v-if="!target.protectedSettingsMatch" role="alert" class="text-error">
                Protected calibration/hardware/registration context differs. No override, guessed identity or radio
                replacement.
            </p>
            <p v-else>
                Protected context matches as a mismatch guard, not authentication. Missing data or mismatches block
                restore.
            </p>
            <label class="block"
                ><input
                    id="model-apply-same-unit"
                    v-model="sameUnit"
                    type="checkbox"
                    :disabled="disabled || !target.protectedSettingsMatch"
                />
                I confirm that this backup belongs to this same physical radio; fingerprints alone cannot prove
                that.</label
            >
            <fieldset :disabled="disabled || !target.protectedSettingsMatch" class="space-y-2">
                <legend>Explicit source models to restore (native slots 0..59)</legend>
                <label v-for="model in source.models" :key="model.slot" class="block"
                    ><input
                        v-model="sourceSlots"
                        type="checkbox"
                        :value="model.slot"
                        :aria-label="`Restore source slot ${model.slot}: ${model.name}`"
                    />
                    Slot {{ model.slot }}: {{ model.name || "(empty name)" }} ({{ model.bytes }} bytes; same original
                    filename {{ model.path }})</label
                >
            </fieldset>
            <fieldset :disabled="disabled || !target.protectedSettingsMatch" class="space-y-2">
                <legend>Explicit target-model membership deletion (never inferred)</legend>
                <label v-for="model in target.models" :key="model.slot" class="block"
                    ><input
                        v-model="deleteSlots"
                        type="checkbox"
                        :value="model.slot"
                        :disabled="model.slot === target.activeSlot"
                        :aria-label="`Delete target slot ${model.slot}: ${model.name}`"
                    />
                    Slot {{ model.slot }}: {{ model.name || "(empty name)" }}
                    {{ model.slot === target.activeSlot ? "(active deletion blocked until R03)" : "" }}</label
                >
            </fieldset>
            <p>
                Source notes/checklists are not copied. All target notes, unselected models, assets and empty
                directories are retained; name association does not prove ownership.
            </p>
            <UButton :disabled="!canPrepare" @click="prepare">Prepare models-only restore plan</UButton>
        </template>
        <section v-if="plan" aria-label="Prepared models-only restore plan" class="space-y-2">
            <p>
                {{
                    plan.noOp
                        ? "No-op: selected model bytes are already identical"
                        : "Explicit models-only changes prepared"
                }}. Saved active slot remains {{ plan.activeSlot }}; no radio settings are changed.
            </p>
            <table aria-label="Models-only operation review" class="w-full text-left">
                <thead>
                    <tr>
                        <th>Slot/path</th>
                        <th>Action</th>
                        <th>Target original</th>
                        <th>Source replacement</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="change in plan.changes" :key="change.slot">
                        <td>{{ change.slot }} / {{ change.path }}</td>
                        <td>{{ change.kind }}</td>
                        <td>{{ change.before?.name ?? "(absent)" }}</td>
                        <td>{{ change.after?.name ?? "(membership deletion only)" }}</td>
                    </tr>
                </tbody>
            </table>
            <ul aria-label="Models-only RF review">
                <li v-for="warning in plan.rfWarnings" :key="warning">{{ warning }}</li>
            </ul>
            <section v-for="change in plan.changes" :key="change.slot" class="space-y-1">
                <p>Slot {{ change.slot }} notes/checklist hints; retained unchanged, no ownership inferred.</p>
                <p v-for="match in change.targetNotes.matches" :key="match.path">
                    Target {{ match.path }}: {{ match.association }} / {{ match.kind }}
                </p>
                <p v-for="match in change.sourceNotes?.matches ?? []" :key="match.path">
                    Source {{ match.path }} is not transferred.
                </p>
            </section>
            <label class="block"
                ><input id="model-apply-rf-review" v-model="rfReviewed" type="checkbox" :disabled="disabled" /> I
                reviewed unchanged copied RF/receiver IDs, potential conflicts and unknown compatibility; no automatic
                binding.</label
            >
            <label class="block"
                ><input id="model-apply-notes-review" v-model="notesReviewed" type="checkbox" :disabled="disabled" /> I
                reviewed retained notes/assets and their ambiguous associations; no sidecar overwrite/deletion.</label
            >
            <p class="break-all">
                Fresh target baseline SHA-256: {{ plan.baselineSha256 }}; proposed final inventory:
                {{ plan.finalSha256 }}.
            </p>
            <p class="break-all">
                Target RADIO/radio.yml retained SHA-256: {{ plan.targetRadioSha256 }}. Source radio SHA-256
                {{ plan.sourceRadioSha256 }} is not applied.
            </p>
            <p>
                Future execution needs separate write consent and a verified new offline recovery folder with R01
                write-ahead records/readback. Those permissions and actions remain disabled pending R04.
            </p>
            <UButton disabled @click="apply">Apply selected models (disabled until R04)</UButton>
        </section>
        <p v-if="status" role="status" aria-label="Model restore status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
