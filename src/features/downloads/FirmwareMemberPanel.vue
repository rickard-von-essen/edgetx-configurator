<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { downloadOriginal } from "../../services/storage/browser";
import type { ArtifactReview } from "./artifact";
import {
    extractPocketFirmware,
    firmwareBundleIssue,
    inspectFirmwareBundle,
    POCKET_FIRMWARE_REFERENCE,
    preparePocketFirmware,
} from "./firmware";
import type { FirmwareInspection, FirmwareMemberReview } from "./firmware";

const props = defineProps<{ artifact?: ArtifactReview; busy: boolean }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const inspection = shallowRef<FirmwareInspection>();
const member = shallowRef<FirmwareMemberReview>();
const prepared = shallowRef<FirmwareMemberReview>();
const prefix = ref("");
const reviewed = ref(false);
const outsideSource = ref(false);
const running = ref(false);
const cancellable = ref(false);
const blocked = computed(() => props.busy || running.value);
const issue = computed(() => firmwareBundleIssue(props.artifact));
const status = ref("No firmware member inspected or selected.");
const errorMessage = ref("");
let controller: AbortController | undefined;
let disposed = false;
let epoch = 0;
function clearMember() {
    member.value = undefined;
    prepared.value = undefined;
    reviewed.value = false;
    outsideSource.value = false;
}
function clearInspection() {
    inspection.value = undefined;
    prefix.value = "";
    clearMember();
}
watch(
    () => props.artifact,
    () => {
        epoch++;
        controller?.abort();
        clearInspection();
        errorMessage.value = "";
        status.value =
            "Artifact changed. Firmware inspection/member/prepared bytes released; nothing saved or installed.";
    },
    { flush: "sync" },
);
watch(
    prefix,
    () => {
        epoch++;
        controller?.abort();
        clearMember();
    },
    { flush: "sync" },
);
watch(
    [reviewed, outsideSource],
    () => {
        prepared.value = undefined;
    },
    { flush: "sync" },
);

async function operation(message: string, action: (signal: AbortSignal) => Promise<() => void>, canCancel = true) {
    if (blocked.value) return;
    const current = epoch;
    const capture = new AbortController();
    controller = capture;
    running.value = true;
    cancellable.value = canCancel;
    emit("busy", true);
    errorMessage.value = "";
    status.value = message;
    try {
        const publish = await action(capture.signal);
        if (disposed || current !== epoch || capture.signal.aborted) {
            if (!disposed)
                status.value = "Firmware operation cancelled or choices changed. No partial member retained.";
            return;
        }
        publish();
    } catch (error) {
        if (disposed) return;
        status.value = capture.signal.aborted
            ? "Firmware operation cancelled. No partial member retained."
            : "Firmware operation failed. No new member prepared.";
        if (!capture.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "Firmware member operation failed.";
    } finally {
        controller = undefined;
        running.value = false;
        cancellable.value = false;
        emit("busy", false);
    }
}
async function inspect() {
    const artifact = props.artifact;
    if (!artifact || blocked.value) return;
    clearInspection();
    await operation(
        "Indexing the bounded pinned ZIP and reading only fw.json; no firmware binary expanded.",
        async (signal) => {
            const result = await inspectFirmwareBundle(artifact, signal);
            return () => {
                inspection.value = result;
                status.value =
                    "Pinned manifest and ZIP structure checked. Explicitly select the Pocket claim; no binary extracted or target auto-selected.";
            };
        },
    );
}
async function extract() {
    const inspected = inspection.value;
    const selected = prefix.value;
    if (!inspected || blocked.value) return;
    clearMember();
    await operation(
        "Expanding only the explicitly selected Pocket binary in RAM; checking CRC and pinned SHA-256.",
        async (signal) => {
            const result = await extractPocketFirmware(inspected, selected, signal);
            return () => {
                member.value = result;
                status.value =
                    "Pinned Pocket member bytes reviewed in RAM only. Hardware/RF compatibility and saving remain unconfirmed.";
            };
        },
    );
}
function prepare() {
    if (!member.value || blocked.value) return;
    errorMessage.value = "";
    try {
        prepared.value = preparePocketFirmware(member.value, {
            reviewed: reviewed.value,
            outsideSource: outsideSource.value,
        });
        status.value =
            "Unchanged firmware binary prepared in RAM. Download is separate; no source/radio file was written.";
    } catch (error) {
        prepared.value = undefined;
        errorMessage.value = error instanceof Error ? error.message : "Firmware preparation failed.";
    }
}
async function download() {
    const result = prepared.value;
    if (!result || blocked.value) return;
    await operation(
        "Requesting a reviewed binary browser download, not installing or flashing.",
        async () => {
            await downloadOriginal({
                name: result.filename,
                size: result.blob.size,
                type: "application/octet-stream",
                async getBlob() {
                    return result.blob;
                },
            });
            return () => {
                status.value =
                    "Firmware browser download requested, not confirmed saved. No installation, flashing or hardware/RF qualification.";
            };
        },
        false,
    );
}
function release() {
    if (blocked.value) return;
    clearInspection();
    errorMessage.value = "";
    status.value = "Firmware inspection/member/prepared bytes released. Original opaque bundle review is unchanged.";
}
function cancel() {
    status.value = "Firmware cancellation requested. A SHA-256 operation may need to finish before busy is released.";
    controller?.abort();
}
onBeforeUnmount(() => {
    disposed = true;
    epoch++;
    controller?.abort();
    clearInspection();
});
</script>

<template>
    <section
        v-if="artifact"
        aria-labelledby="firmware-member-heading"
        class="space-y-3 rounded-md border border-default p-3"
    >
        <h3 id="firmware-member-heading" class="font-semibold">Pinned Pocket firmware member (offline only)</h3>
        <p>
            This optional step qualifies package bytes against one v2.12.4 reference, not a physical radio, internal RF
            option or compatible installation. Other releases/unattributed artifacts stay opaque. No source/radio
            writes, proxy, USB/DFU, installation or flashing.
        </p>
        <p v-if="issue">{{ issue }}</p>
        <template v-else>
            <p>
                Limits: 64 MiB archive, 2 MiB fw.json, 4 MiB central metadata, 512 members, 256 MiB aggregate declared
                expanded bytes, 8 MiB selected binary. Only stored/raw-DEFLATE ZIP32; known timestamp/Unix extra layouts
                are validated, not applied as permissions or timestamps.
            </p>
            <UButton :disabled="blocked" @click="inspect">Inspect pinned firmware bundle manifest</UButton>
        </template>
        <template v-if="inspection">
            <p>
                {{ inspection.indexedMembers }} member headers checked; root fw.json CRC and pinned SHA-256 checked.
                Other members' payloads/CRCs have not been verified or expanded. Source reference:
                {{ POCKET_FIRMWARE_REFERENCE.sourceCommit }}.
            </p>
            <label for="firmware-member-target" class="block"
                >Explicit firmware manifest target claim (not radio identity)</label
            >
            <select id="firmware-member-target" v-model="prefix" :disabled="blocked">
                <option value="">No selected firmware target claim</option>
                <option :value="inspection.targetPrefix">
                    {{ inspection.targetName }} / {{ inspection.targetPrefix }}
                </option>
            </select>
            <p>
                Unambiguous pinned candidate: {{ inspection.memberName }} / {{ inspection.memberBytes }} bytes. No
                filename-only hardware/RF inference.
            </p>
            <UButton :disabled="blocked || !prefix" @click="extract">Extract selected Pocket member for review</UButton>
            <UButton :disabled="blocked" @click="release">Release firmware member review</UButton>
        </template>
        <section v-if="member" aria-label="Pinned firmware binary review" class="space-y-2">
            <p>
                {{ member.filename }} / {{ member.blob.size }} bytes. ZIP CRC and pinned SHA-256 match:
                {{ member.sha256 }}.
            </p>
            <p>
                Byte identity with the retained reference is not a vendor signature, proof of a safe update,
                physical-radio identification or RF/hardware compatibility qualification. Unchanged binary only.
                Existing model/radio codec and R04 write gates are unchanged.
            </p>
            <label class="block"
                ><input id="firmware-member-reviewed" v-model="reviewed" type="checkbox" :disabled="blocked" /> I
                reviewed the pinned package/source claim and unknown physical-radio/RF compatibility; this is not a
                vendor signature or flashing approval.</label
            >
            <label class="block"
                ><input id="firmware-member-outside" v-model="outsideSource" type="checkbox" :disabled="blocked" /> Save
                offline away from source/radio/SD card; browser download does not confirm saving or installation.</label
            >
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="blocked || !reviewed || !outsideSource" @click="prepare"
                    >Prepare pinned firmware binary</UButton
                >
                <UButton :disabled="blocked || !prepared || !reviewed || !outsideSource" @click="download"
                    >Download reviewed Pocket binary</UButton
                >
            </div>
        </section>
        <UButton v-if="running && cancellable" @click="cancel">Cancel firmware member operation</UButton>
        <p role="status" aria-label="Firmware member status">{{ status }}</p>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
    </section>
</template>
