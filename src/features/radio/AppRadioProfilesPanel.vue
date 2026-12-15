<script setup lang="ts">
import { ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { validateAppRadioProfiles } from "./appRadioProfiles";
import type { AppRadioProfile } from "./appRadioProfiles";
import {
    deleteRetainedAppRadioProfiles,
    loadAppRadioProfiles,
    saveAppRadioProfiles,
} from "../../services/storage/appRadioProfiles";

const props = defineProps<{ busy: boolean }>();
const emit = defineEmits<{ suggestion: [profile: AppRadioProfile | undefined] }>();
const profiles = shallowRef<readonly AppRadioProfile[]>([]);
const selectedId = ref("");
const alias = ref("");
const volume = ref("");
const consent = ref(false);
const replaceRam = ref(false);
const confirmDelete = ref(false);
const loaded = ref(false);
const status = ref("App profiles are RAM-only unless you explicitly consent, load and save browser storage.");
const errorMessage = ref("");
let expectedRaw: string | null = null;
watch(selectedId, () => {
    const selected = profiles.value.find((profile) => profile.id === selectedId.value);
    alias.value = selected?.alias ?? "";
    volume.value =
        selected?.speakerVolume === null || selected?.speakerVolume === undefined ? "" : String(selected.speakerVolume);
    emit("suggestion", selected);
});
watch(consent, (allowed) => {
    loaded.value = false;
    expectedRaw = null;
    replaceRam.value = false;
    confirmDelete.value = false;
    errorMessage.value = "";
    if (!allowed) {
        profiles.value = [];
        selectedId.value = "";
        alias.value = "";
        volume.value = "";
        emit("suggestion", undefined);
        status.value =
            "Storage consent withdrawn. RAM app profiles released; retained browser data was not read, changed or deleted.";
    } else
        status.value =
            "Storage access consented for this session. Use Load explicitly; no retained data was accessed automatically.";
});
function attempt(action: () => void) {
    if (props.busy) return;
    errorMessage.value = "";
    try {
        action();
    } catch (error) {
        errorMessage.value = error instanceof Error ? error.message : "The app profile operation failed.";
        status.value = "App profile operation failed. No radio/model files or preference drafts were changed.";
    }
}
function setProfiles(next: readonly AppRadioProfile[]) {
    profiles.value = next;
    emit(
        "suggestion",
        profiles.value.find((profile) => profile.id === selectedId.value),
    );
}
function edit(update: boolean) {
    attempt(() => {
        if (update && !profiles.value.some((profile) => profile.id === selectedId.value))
            throw new Error("Select an existing app profile before updating it.");
        if (volume.value !== "" && !/^-?\d+$/u.test(volume.value))
            throw new Error("The optional profile volume must be blank or an integer -12..11.");
        const candidate = {
            id: update ? selectedId.value : crypto.randomUUID(),
            alias: alias.value,
            formatContext: POCKET_2_12_4.id,
            speakerVolume: volume.value === "" ? null : Number(volume.value),
        };
        const next = validateAppRadioProfiles(
            update
                ? profiles.value.map((profile) => (profile.id === candidate.id ? candidate : profile))
                : [...profiles.value, candidate],
        );
        setProfiles(next);
        selectedId.value = candidate.id;
        emit(
            "suggestion",
            next.find((profile) => profile.id === candidate.id),
        );
        status.value =
            "App profile changed in RAM only. No preference value was copied/applied and no file was converted or rewritten.";
    });
}
function removeSelected() {
    attempt(() => {
        if (!profiles.value.some((profile) => profile.id === selectedId.value))
            throw new Error("Select an app profile to delete from RAM.");
        setProfiles(profiles.value.filter((profile) => profile.id !== selectedId.value));
        selectedId.value = "";
        status.value =
            "Selected app profile deleted from RAM only. Retained browser profiles and radio/model files are unchanged until an explicit save.";
    });
}
function load() {
    attempt(() => {
        if (profiles.value.length && !replaceRam.value)
            throw new Error("Explicitly confirm replacing the current RAM app profile list before loading.");
        loaded.value = false;
        const result = loadAppRadioProfiles(consent.value);
        profiles.value = result.profiles;
        expectedRaw = result.raw;
        selectedId.value = "";
        alias.value = "";
        volume.value = "";
        emit("suggestion", undefined);
        loaded.value = true;
        replaceRam.value = false;
        status.value =
            result.raw === null
                ? "No retained app profiles found. The empty list was loaded explicitly; no radio data changed."
                : "App profiles loaded from this browser origin. Nothing selected, copied or applied to loaded files.";
    });
}
function save() {
    attempt(() => {
        if (!loaded.value)
            throw new Error(
                "Explicitly load retained app profiles before saving; unread or invalid data will not be overwritten.",
            );
        loaded.value = false;
        expectedRaw = saveAppRadioProfiles(profiles.value, expectedRaw, consent.value);
        loaded.value = true;
        status.value =
            "Minimal app profiles saved and read back in this browser origin. This is not a radio backup, physical identity or source-file save.";
    });
}
function deleteRetained() {
    attempt(() => {
        deleteRetainedAppRadioProfiles(consent.value, confirmDelete.value);
        profiles.value = [];
        selectedId.value = "";
        alias.value = "";
        volume.value = "";
        expectedRaw = null;
        loaded.value = true;
        confirmDelete.value = false;
        emit("suggestion", undefined);
        status.value =
            "Retained app profiles deleted and absence verified. RAM list released; radio/model files and recovery bindings are unchanged.";
    });
}
</script>

<template>
    <section aria-labelledby="app-radio-profiles-heading" class="space-y-3 rounded-md border border-default p-3">
        <h3 id="app-radio-profiles-heading" class="font-semibold">App radio profiles (not radio identity)</h3>
        <p>
            Separate app-only aliases, format context and optional native speaker-volume defaults. At most 20 profiles /
            16 KiB. No files, paths, handles, calibration, registration/receiver IDs or radio configuration are
            retained. Avoid personal or secret aliases.
        </p>
        <label for="app-radio-profile-select" class="block">Selected app profile (suggestion only)</label>
        <select id="app-radio-profile-select" v-model="selectedId" :disabled="busy">
            <option value="">No selected app profile</option>
            <option v-for="profile in profiles" :key="profile.id" :value="profile.id">
                {{ profile.alias }} / {{ profile.formatContext }}
            </option>
        </select>
        <p>
            Selection never changes an editor's context, rewrites/requalifies files or applies defaults. The separate
            Radio preferences view can explicitly copy a matching default into pending input, not apply it.
        </p>
        <label for="app-radio-profile-alias" class="block">App profile alias (1..40 characters)</label>
        <input
            id="app-radio-profile-alias"
            v-model="alias"
            :disabled="busy"
            class="rounded-md border border-default p-2"
        />
        <p>Stored format context: {{ POCKET_2_12_4.id }}. No unsupported-profile conversion.</p>
        <label for="app-radio-profile-volume" class="block"
            >Optional profile speaker volume (native -12..11; blank means no default)</label
        >
        <input
            id="app-radio-profile-volume"
            v-model="volume"
            :disabled="busy"
            class="rounded-md border border-default p-2"
        />
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="busy" @click="edit(false)">Add RAM app profile</UButton>
            <UButton :disabled="busy || !selectedId" @click="edit(true)">Update selected RAM app profile</UButton>
            <UButton :disabled="busy || !selectedId" @click="removeSelected">Delete selected RAM app profile</UButton>
        </div>
        <label class="block"
            ><input id="app-radio-profile-consent" v-model="consent" type="checkbox" :disabled="busy" /> I consent to
            explicit app-profile load/save/delete in this browser origin (no automatic storage access).</label
        >
        <label v-if="consent && profiles.length" class="block"
            ><input id="app-radio-profile-replace" v-model="replaceRam" type="checkbox" :disabled="busy" /> Replace this
            RAM profile list when loading retained profiles.</label
        >
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="busy || !consent" @click="load">Load retained app profiles</UButton>
            <UButton :disabled="busy || !consent || !loaded" @click="save">Save app profiles to this browser</UButton>
        </div>
        <label class="block"
            ><input
                id="app-radio-profile-delete-confirm"
                v-model="confirmDelete"
                type="checkbox"
                :disabled="busy || !consent"
            />
            Delete all retained app profiles and release the RAM list (not radio files).</label
        >
        <UButton :disabled="busy || !consent || !confirmDelete" @click="deleteRetained"
            >Delete retained app profiles</UButton
        >
        <p>
            Consent is session-only. Reload requires consenting and loading again. Browser/profile/origin changes or
            cleared site data can lose profiles; local storage is not encrypted or a backup. Save checks the loaded
            value and readback, not an atomic guarantee against another tab. Invalid/unknown schemas and storage errors
            are reported without automatic reset. Withdrawing consent releases RAM app profiles but leaves retained data
            untouched.
        </p>
        <p v-if="status" role="status" aria-label="App radio profile status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
    </section>
</template>
