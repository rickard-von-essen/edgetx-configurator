<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import type { VerifiedBackup } from "../backups/inspection";
import {
    executeRadioSettingsRestore,
    inspectRadioSettingsTarget,
    prepareRadioSettingsRestore,
    RADIO_SETTINGS_RELEASE,
    reopenRadioSettingsSource,
} from "./settingsRestore";
import type { RadioSettingsSource, RadioSettingsTarget, RadioSettingsPlan } from "./settingsRestore";
import { modelApplyTargetCapability, selectModelApplyTarget } from "../../services/storage/modelApplyTarget";
import { LocalAccessError } from "../../services/storage/local";

const props = defineProps<{ backup: VerifiedBackup; reopenedArchive: File; busy: boolean }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const retained = ref(false);
const profileId = ref("");
const sameUnit = ref(false);
const restoreVolume = ref(false);
const activeSlot = ref("");
const settingsReviewed = ref(false);
const rfReviewed = ref(false);
const source = shallowRef<RadioSettingsSource>();
const target = shallowRef<RadioSettingsTarget>();
const plan = shallowRef<RadioSettingsPlan>();
const working = ref(false);
const status = ref("");
const errorMessage = ref("");
const capability = modelApplyTargetCapability();
const disabled = computed(() => props.busy || working.value);
const canPrepare = computed(
    () =>
        source.value &&
        target.value?.protectedSettingsMatch &&
        retained.value &&
        sameUnit.value &&
        (restoreVolume.value || activeSlot.value !== "") &&
        !disabled.value,
);
let controller: AbortController | undefined;
let generation = 0;
let disposed = false;
watch(working, (value) => emit("busy", value), { flush: "sync" });
function invalidate() {
    generation++;
    controller?.abort();
    if (plan.value) status.value = "Settings review changed. Prepared plan released; no write was made.";
    plan.value = undefined;
    settingsReviewed.value = false;
    rfReviewed.value = false;
}
watch([sameUnit, restoreVolume, activeSlot], invalidate, { flush: "sync" });
watch(
    [() => props.backup, () => props.reopenedArchive],
    () => {
        retained.value = false;
        profileId.value = "";
    },
    { flush: "sync" },
);
watch(
    [() => props.backup, () => props.reopenedArchive, retained, profileId],
    async () => {
        invalidate();
        source.value = undefined;
        target.value = undefined;
        sameUnit.value = false;
        restoreVolume.value = false;
        activeSlot.value = "";
        errorMessage.value = "";
        status.value = "Settings source/context changed. Previous target/plan released; no writes.";
        if (!retained.value || !profileId.value) return;
        const current = ++generation;
        const abort = new AbortController();
        controller = abort;
        working.value = true;
        try {
            const checked = await reopenRadioSettingsSource(
                props.backup,
                props.reopenedArchive,
                profileId.value,
                abort.signal,
            );
            if (disposed || current !== generation || abort.signal.aborted) return;
            source.value = checked;
            status.value = "Retained settings source re-opened and qualified. No target or write permission requested.";
        } catch (error) {
            if (disposed || current !== generation) return;
            status.value = abort.signal.aborted
                ? "Settings source qualification cancelled."
                : "Settings source qualification failed; restore is blocked.";
            if (!abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Settings source qualification failed.";
        } finally {
            if (controller === abort) {
                controller = undefined;
                if (!disposed) working.value = false;
            }
        }
    },
    { immediate: true, flush: "sync" },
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
        settingsReviewed.value = false;
        rfReviewed.value = false;
        const checked = await inspectRadioSettingsTarget(selectedSource, selected, abort.signal);
        if (disposed || current !== generation || abort.signal.aborted) return;
        target.value = checked;
        sameUnit.value = false;
        restoreVolume.value = false;
        activeSlot.value = "";
        status.value = checked.protectedSettingsMatch
            ? "Settings target qualified with matching protected context. Physical identity remains an operator declaration, not authentication."
            : "Protected calibration/hardware/registration context differs. Settings restore is blocked; no override.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value =
            abort.signal.aborted || (error instanceof LocalAccessError && error.kind === "cancelled")
                ? selectedNewTarget
                    ? "New settings target inspection cancelled. Previous target/plan released; no writes."
                    : "Settings target selection cancelled. Any previous target review is retained."
                : "Settings target inspection failed; no files were written.";
        if (!abort.signal.aborted && !(error instanceof LocalAccessError && error.kind === "cancelled"))
            errorMessage.value = error instanceof Error ? error.message : "Settings target inspection failed.";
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
    plan.value = undefined;
    settingsReviewed.value = false;
    rfReviewed.value = false;
    errorMessage.value = "";
    try {
        const checked = await prepareRadioSettingsRestore(
            source.value,
            target.value,
            {
                restoreSpeakerVolume: restoreVolume.value,
                activeSlot: activeSlot.value === "" ? null : Number(activeSlot.value),
            },
            { retainedBackup: retained.value, samePhysicalRadio: sameUnit.value },
            abort.signal,
        );
        if (disposed || current !== generation || abort.signal.aborted) return;
        plan.value = checked;
        status.value =
            "Settings plan prepared in RAM, not applied. Calibration/hardware, models, notes and assets are retained.";
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = abort.signal.aborted
            ? "Settings review cancelled; no writes."
            : "Settings plan rejected; no writes.";
        if (!abort.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Settings plan preparation failed.";
    } finally {
        if (controller === abort) {
            controller = undefined;
            if (!disposed) working.value = false;
        }
    }
}
function clearTarget() {
    if (disabled.value) return;
    invalidate();
    target.value = undefined;
    sameUnit.value = false;
    restoreVolume.value = false;
    activeSlot.value = "";
    status.value = "Settings target and plan released from RAM. No source or target files changed.";
}
async function apply() {
    try {
        if (!plan.value) throw new Error(RADIO_SETTINGS_RELEASE.reason);
        await executeRadioSettingsRestore(
            plan.value,
            undefined,
            {
                retainedBackup: retained.value,
                samePhysicalRadio: sameUnit.value,
                settingsReviewed: settingsReviewed.value,
                rfReviewed: rfReviewed.value,
                writeConsent: false,
                recoveryAccepted: false,
            },
            { reviewed: false },
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : RADIO_SETTINGS_RELEASE.reason;
        status.value =
            "Public settings apply is blocked; no write permission, recovery folder or target mutation requested.";
    }
}
</script>

<template>
    <section aria-labelledby="radio-settings-restore-heading" class="space-y-3 rounded-md border border-default p-3">
        <h4 id="radio-settings-restore-heading" class="font-semibold">Protected radio-settings restore review</h4>
        <p>
            {{ RADIO_SETTINGS_RELEASE.reason }} This separate mode copies no models and does not unblock R02
            active-model deletion.
        </p>
        <p>
            Re-opened archive: {{ reopenedArchive.name }}. Its save location and physical radio identity cannot be
            authenticated by inspection.
        </p>
        <label class="block"
            ><input id="radio-settings-retained" v-model="retained" type="checkbox" :disabled="disabled" /> I retained
            and re-opened this settings backup outside the radio/source without overwriting its original.</label
        >
        <label for="radio-settings-profile" class="block">Explicit settings source and target context</label>
        <select id="radio-settings-profile" v-model="profileId" :disabled="disabled">
            <option value="">Unverified / blocked</option>
            <option :value="POCKET_2_12_4.id">Pocket ELRS / EdgeTX v2.12.4</option>
        </select>
        <p>{{ capability.reason }}</p>
        <UButton :disabled="disabled || !source || !capability.available" @click="chooseTarget"
            >Select settings target read-only</UButton
        >
        <UButton v-if="target" :disabled="disabled" @click="clearTarget">Close settings target review</UButton>
        <UButton v-if="working" @click="controller?.abort()">Cancel settings restore review</UButton>
        <template v-if="source && target">
            <p>
                Target: {{ target.name }}; saved active slot {{ target.activeSlot }}. Source saved active slot
                {{ source.activeSlot }} is informational and is not copied automatically.
            </p>
            <p class="break-all">
                Protected source fingerprint {{ source.protectedSha256 }}; target {{ target.protectedSha256 }}.
            </p>
            <p v-if="!target.protectedSettingsMatch" role="alert" class="text-error">
                Protected calibration/hardware/registration context differs. No override or whole-radio replacement.
            </p>
            <p v-else>
                Protected context matches as a mismatch guard, not physical authentication or hardware-equivalence
                proof.
            </p>
            <label class="block"
                ><input
                    id="radio-settings-same-unit"
                    v-model="sameUnit"
                    type="checkbox"
                    :disabled="disabled || !target.protectedSettingsMatch"
                />
                I confirm that this settings backup belongs to this same physical radio; matching fingerprints alone
                cannot prove that.</label
            >
            <fieldset :disabled="disabled || !target.protectedSettingsMatch" class="space-y-2">
                <legend>Explicit settings selection (nothing selected automatically)</legend>
                <p>
                    Speaker volume uses native -12..11 steps (display value = native +12). Missing fields are not
                    inserted.
                </p>
                <label class="block"
                    ><input
                        id="radio-settings-volume"
                        v-model="restoreVolume"
                        type="checkbox"
                        :disabled="source.speakerVolume === null || target.speakerVolume === null"
                    />
                    Restore source speaker volume {{ source.speakerVolume ?? "(absent)" }} over target
                    {{ target.speakerVolume ?? "(absent)" }}.</label
                >
                <label for="radio-settings-active" class="block">Optional existing target active-model slot</label>
                <select id="radio-settings-active" v-model="activeSlot">
                    <option value="">Keep saved target active slot unchanged</option>
                    <option v-for="model in target.models" :key="model.slot" :value="String(model.slot)">
                        Slot {{ model.slot }}: {{ model.name || "(empty name)" }}
                    </option>
                </select>
            </fieldset>
            <p>
                Only selected existing speakerVolume/currModel scalars and the required CRC may change. Target
                calibration, hardware/registration, unknown fields, every model, note, asset and empty directory remain
                exact. No RF rebinding, broader settings copy, repair or model membership changes.
            </p>
            <UButton :disabled="!canPrepare" @click="prepare">Prepare protected settings plan</UButton>
        </template>
        <section v-if="plan" aria-label="Prepared protected settings plan" class="space-y-2">
            <p>
                {{ plan.noOp ? "No-op: selected values are already identical" : "Selected settings changes prepared" }};
                not applied. Final active target slot: {{ plan.activeSlot }}.
            </p>
            <table aria-label="Protected settings operation review" class="w-full text-left">
                <thead>
                    <tr>
                        <th>Native field</th>
                        <th>Target original</th>
                        <th>Reviewed value</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="change in plan.changes" :key="change.field">
                        <td>{{ change.field }}</td>
                        <td>{{ change.before }}</td>
                        <td>{{ change.after }}</td>
                    </tr>
                </tbody>
            </table>
            <ul aria-label="Settings active-model RF review">
                <li v-for="warning in plan.rfWarnings" :key="warning">{{ warning }}</li>
            </ul>
            <label class="block"
                ><input id="radio-settings-review" v-model="settingsReviewed" type="checkbox" :disabled="disabled" /> I
                reviewed the selected native settings, active target membership and retained
                calibration/hardware/unselected content.</label
            >
            <label class="block"
                ><input id="radio-settings-rf-review" v-model="rfReviewed" type="checkbox" :disabled="disabled" /> I
                reviewed active-model RF/receiver IDs and unknown compatibility, with the radio/model safely inactive;
                no automatic binding.</label
            >
            <p class="break-all">
                Original target RADIO/radio.yml SHA-256: {{ plan.targetRadioSha256 }}; candidate
                {{ plan.candidateRadioSha256 }}. Source radio {{ plan.sourceRadioSha256 }} is not copied wholesale.
            </p>
            <p class="break-all">
                Fresh target baseline {{ plan.baselineSha256 }}; final inventory {{ plan.finalSha256 }}; retained
                protected fingerprint {{ plan.protectedSha256 }}.
            </p>
            <p>
                Future execution needs separate write consent and R01 retained original backup, independent offline
                recovery folder, write-ahead journal and readback. Those actions remain disabled pending R04.
            </p>
            <UButton disabled @click="apply">Apply protected settings (disabled until R04)</UButton>
        </section>
        <p v-if="status" role="status" aria-label="Radio settings restore status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
