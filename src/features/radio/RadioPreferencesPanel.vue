<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import type { RawWorkspace } from "../workspaces/workspace";
import type { DraftGuardState } from "../models/modelDraft";
import { createRadioPreferencesDraft } from "./radioPreferences";
import type { RadioPreferencesDraft } from "./radioPreferences";
import type { AppRadioProfile } from "./appRadioProfiles";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { portableName } from "../backups/inventory";
import { readBlobBytes } from "../../services/storage/snapshot";

const props = defineProps<{ workspace: RawWorkspace; busy: boolean; suggestion?: AppRadioProfile }>();
const emit = defineEmits<{
    guard: [value: DraftGuardState | undefined];
    requestDiscard: [label: string, action: () => void];
    busy: [value: boolean];
}>();
const profileId = ref("");
const draft = shallowRef<RadioPreferencesDraft>();
const revision = ref(0);
const input = ref("");
const working = ref(false);
const status = ref("");
const errorMessage = ref("");
const state = computed(() => {
    void revision.value;
    return draft.value?.state();
});
const pending = computed(() => state.value !== undefined && input.value !== String(state.value.volume));
const dirty = computed(() => Boolean(state.value?.dirty || pending.value));
const disabled = computed(() => props.busy || working.value);
let controller: AbortController | undefined;
let generation = 0;
let disposed = false;
watch(working, (value) => emit("busy", value), { flush: "sync" });
watch(
    dirty,
    () => emit("guard", draft.value ? { dirty: dirty.value, label: "radio preferences", discard: reset } : undefined),
    { flush: "sync" },
);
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
        draft.value = undefined;
        emit("guard", undefined);
        input.value = "";
        errorMessage.value = "";
        status.value = "Select explicit preference format context; app profiles do not choose it automatically.";
        if (!profileId.value) return;
        const abort = new AbortController();
        controller = abort;
        working.value = true;
        try {
            if (props.workspace.status !== "complete")
                throw new Error("A complete captured workspace is required for radio preferences.");
            const radios = props.workspace.entries.filter((entry) => portableName(entry.path) === "radio/radio.yml");
            const radio = radios[0];
            if (
                radios.length !== 1 ||
                radio?.path !== "RADIO/radio.yml" ||
                radio.kind !== "file" ||
                !radio.data ||
                radio.diagnostics.length ||
                radio.data.size !== radio.size ||
                radio.data.size > NATIVE_YAML_LIMITS.bytes
            )
                throw new Error(
                    "Open a workspace containing one exact captured RADIO/radio.yml within 1 MiB; missing, loose, aliased or ambiguous paths are not guessed.",
                );
            const bytes = await readBlobBytes(radio.data, abort.signal);
            const checked = await createRadioPreferencesDraft(new Uint8Array(bytes), profileId.value, abort.signal);
            if (disposed || current !== generation || abort.signal.aborted) return;
            draft.value = checked;
            input.value = String(checked.state().volume);
            revision.value++;
            emit("guard", { dirty: false, label: "radio preferences", discard: reset });
            status.value = "Qualified radio preference RAM draft ready. No profile default or file change was applied.";
        } catch (error) {
            if (disposed || current !== generation) return;
            status.value = abort.signal.aborted
                ? "Radio preference inspection cancelled."
                : "Radio preferences are read-only/unavailable.";
            if (!abort.signal.aborted)
                errorMessage.value = error instanceof Error ? error.message : "Radio preference inspection failed.";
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
    generation++;
    controller?.abort();
    draft.value = undefined;
    emit("guard", undefined);
    emit("busy", false);
});
function selectContext(event: Event) {
    const element = event.currentTarget;
    if (!(element instanceof HTMLSelectElement)) {
        errorMessage.value = "Radio preference context selector unavailable.";
        return;
    }
    const next = element.value;
    element.value = profileId.value;
    if (disabled.value || next === profileId.value) return;
    const action = () => {
        profileId.value = next;
    };
    if (dirty.value) emit("requestDiscard", "change radio preference format context", action);
    else action();
}
function sync(message: string) {
    if (!draft.value) return;
    input.value = String(draft.value.state().volume);
    revision.value++;
    errorMessage.value = "";
    status.value = message;
}
function apply() {
    if (disabled.value || !draft.value) return;
    try {
        if (!/^-?\d+$/u.test(input.value))
            throw new Error("Enter an integer native speaker volume -12..11; blank text is not zero.");
        draft.value.apply(Number(input.value));
        sync(
            "Speaker volume validated in RAM only with a valid CRC. Calibration/hardware/registration/active references and source bytes are unchanged.",
        );
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "Radio preference edit rejected.";
        status.value = "Preference command rejected; the valid RAM draft and history are unchanged.";
    }
}
function history(redo: boolean) {
    if (disabled.value || pending.value || !draft.value) return;
    if (redo) draft.value.redo();
    else draft.value.undo();
    sync("Moved radio preference RAM history only; this does not undo a file/radio write.");
}
function reset() {
    if (working.value || !draft.value) return;
    draft.value.reset();
    sync("Radio preference draft and pending text reset byte-for-byte to the captured original.");
}
function resetFromControl() {
    if (!disabled.value) reset();
}
function useDefault() {
    if (disabled.value || !draft.value) return;
    if (
        !props.suggestion ||
        props.suggestion.formatContext !== profileId.value ||
        props.suggestion.speakerVolume === null
    ) {
        errorMessage.value =
            "Select a matching app profile with a volume default; no default or conversion was inferred.";
        return;
    }
    input.value = String(props.suggestion.speakerVolume);
    status.value =
        "App profile volume copied into pending input only. Apply explicitly to validate a RAM command; no files or models changed.";
}
</script>

<template>
    <section aria-labelledby="radio-preferences-heading" class="space-y-3 rounded-md border border-default p-3">
        <h4 id="radio-preferences-heading" class="font-semibold">Radio preferences (RAM only)</h4>
        <p>
            Only existing qualified Pocket speakerVolume can be edited. Calibration, hardware/registration, saved active
            declarations and every unowned byte remain protected. No native settings export, source write or radio apply
            is enabled.
        </p>
        <label for="radio-preferences-context" class="block">Radio preference format context</label>
        <select id="radio-preferences-context" :value="profileId" :disabled="disabled" @change="selectContext">
            <option value="">Unverified / no draft</option>
            <option :value="POCKET_2_12_4.id">Pocket ELRS / EdgeTX v2.12.4</option>
        </select>
        <UButton v-if="working" @click="controller?.abort()">Cancel radio preference inspection</UButton>
        <p>
            Selected app profile: {{ suggestion?.alias ?? "(none)" }}. App profile selection never converts/requalifies
            loaded data, chooses this context or applies defaults.
        </p>
        <template v-if="draft && state">
            <label for="radio-preferences-volume" class="block">Pending radio speaker volume (native -12..11)</label>
            <input
                id="radio-preferences-volume"
                v-model="input"
                :disabled="disabled"
                class="rounded-md border border-default p-2"
            />
            <UButton
                :disabled="
                    disabled ||
                    !suggestion ||
                    suggestion.formatContext !== profileId ||
                    suggestion.speakerVolume === null
                "
                @click="useDefault"
                >Copy app-profile volume to pending input</UButton
            >
            <p aria-label="Radio preference draft review">
                Captured native volume {{ state.originalVolume }} / display {{ state.originalVolume + 12 }}; RAM applied
                native volume {{ state.volume }} / display {{ state.volume + 12 }}. Protected-context fingerprint (not
                physical identity): {{ state.protectedSha256 }}.
            </p>
            <p aria-label="Radio preference draft state">
                {{ dirty ? "Unsaved radio preference RAM draft / pending input" : "Clean radio preference RAM draft" }}
            </p>
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="disabled || !pending" @click="apply">Apply volume to RAM draft</UButton>
                <UButton :disabled="disabled || pending || !state.undoSteps" @click="history(false)"
                    >Undo radio preference command</UButton
                >
                <UButton :disabled="disabled || pending || !state.redoSteps" @click="history(true)"
                    >Redo radio preference command</UButton
                >
                <UButton
                    v-if="pending"
                    :disabled="disabled"
                    @click="sync('Pending radio preference text discarded; the valid RAM draft is unchanged.')"
                    >Discard pending radio preference text</UButton
                >
                <UButton :disabled="disabled" @click="resetFromControl">Reset radio preference draft</UButton>
            </div>
            <p>
                {{ state.undoSteps }} undo / {{ state.redoSteps }} redo steps; 100 undo steps maximum;
                {{ state.discardedUndoSteps }} old steps discarded. Reset always restores original bytes. Reload/close
                loses drafts; browser unload warnings are best-effort.
            </p>
        </template>
        <p v-if="status" role="status" aria-label="Radio preference status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
