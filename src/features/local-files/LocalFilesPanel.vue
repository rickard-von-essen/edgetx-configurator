<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { directoryCapability, downloadOriginal, selectDirectory } from "../../services/storage/browser";
import { accessError, filesFromSelection } from "../../services/storage/local";
import WorkspacePanel from "../workspaces/WorkspacePanel.vue";
import { captureWorkspace, snapshotFile, WORKSPACE_LIMITS } from "../workspaces/workspace";
import type { RawWorkspace, WorkspaceFile, WorkspaceSource } from "../workspaces/workspace";
import RestorePreview from "../backups/RestorePreview.vue";
import type { DraftGuardState } from "../models/modelDraft";
import { openEtxDocument } from "../companion/document";
import { ETX_LIMITS } from "../companion/zip";
import { snapshotBlob } from "../../services/storage/snapshot";
import AppRadioProfilesPanel from "../radio/AppRadioProfilesPanel.vue";
import type { AppRadioProfile } from "../radio/appRadioProfiles";

const capability = directoryCapability();
const workspace = shallowRef<RawWorkspace>();
const etxOriginal = shallowRef<{ name: string; blob: Blob }>();
const busy = ref(false);
const backupBusy = ref(false);
const inspectionBusy = ref(false);
const modelBusy = ref(false);
const draftGuard = shallowRef<DraftGuardState>();
const profileSuggestion = shallowRef<AppRadioProfile>();
const draftLabel = computed(() =>
    draftGuard.value?.label === "radio preferences" ? "radio preferences" : "model draft",
);
const pendingDiscard = shallowRef<{
    readonly label: string;
    readonly action: () => void | Promise<void>;
    readonly previousFocus: HTMLElement | null;
    readonly discard?: () => void;
}>();
const discardReview = ref<HTMLElement>();
const operationBusy = computed(
    () => busy.value || backupBusy.value || inspectionBusy.value || modelBusy.value || Boolean(pendingDiscard.value),
);
const capturing = ref(false);
const cancelling = ref(false);
const status = ref("");
const errorMessage = ref("");
let captureController: AbortController | undefined;
let disposed = false;

function beforeUnload(event: BeforeUnloadEvent) {
    if (draftGuard.value?.dirty) {
        event.preventDefault();
        event.returnValue = "";
    }
}
onMounted(() => window.addEventListener("beforeunload", beforeUnload));
onBeforeUnmount(() => {
    disposed = true;
    window.removeEventListener("beforeunload", beforeUnload);
    draftGuard.value = undefined;
    pendingDiscard.value = undefined;
    captureController?.abort();
    workspace.value = undefined;
    etxOriginal.value = undefined;
});
watch(pendingDiscard, async (pending) => {
    if (pending) {
        await nextTick();
        discardReview.value?.focus();
    }
});
async function runAction(action: () => void | Promise<void>) {
    try {
        await action();
    } catch (error) {
        if (!disposed) report(error);
    }
}
function requestDiscard(label: string, action: () => void | Promise<void>, discard?: () => void) {
    if (operationBusy.value) {
        status.value = "Finish the current operation or discard review before continuing.";
        return;
    }
    if (!draftGuard.value?.dirty) {
        void runAction(action);
        return;
    }
    pendingDiscard.value = {
        label,
        action,
        discard,
        previousFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    };
}
async function keepDraft() {
    const previous = pendingDiscard.value?.previousFocus;
    pendingDiscard.value = undefined;
    await nextTick();
    if (previous?.isConnected) previous.focus();
}
function discardAndContinue() {
    const pending = pendingDiscard.value;
    if (!pending) return;
    pendingDiscard.value = undefined;
    if (pending.discard) pending.discard();
    else {
        draftGuard.value?.discard();
        draftGuard.value = undefined;
    }
    // Run immediately from this click so a directory picker retains fresh user activation.
    void runAction(pending.action);
}

function report(error: unknown) {
    const failure = accessError(error, "access local files");
    if (failure.kind === "cancelled") {
        status.value = failure.message;
    } else {
        errorMessage.value = failure.message;
    }
}

function cancelFiles() {
    errorMessage.value = "";
    status.value = "Selection cancelled. Your previous selection is unchanged.";
}

async function openWorkspace(source: WorkspaceSource) {
    captureController = new AbortController();
    busy.value = true;
    capturing.value = true;
    cancelling.value = false;
    errorMessage.value = "";
    status.value = "Capturing source bytes in RAM. Source files are unchanged.";
    try {
        const result = await captureWorkspace(source, {
            signal: captureController.signal,
            onProgress(progress) {
                if (!disposed && !cancelling.value) {
                    status.value = `Recorded ${progress.entries} entries; captured ${progress.capturedBytes} bytes.`;
                }
            },
        });
        if (disposed) return;
        workspace.value = result;
        etxOriginal.value = undefined;
        status.value =
            result.status === "complete"
                ? "Read-only workspace captured in RAM. Source files are unchanged."
                : "Incomplete workspace opened. Review its diagnostics. Source files are unchanged.";
    } catch (error) {
        report(error);
    } finally {
        captureController = undefined;
        capturing.value = false;
        cancelling.value = false;
        busy.value = false;
    }
}

function selectEtx(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement) || !input.files?.length) return cancelFiles();
    const file = input.files[0]!;
    input.value = "";
    requestDiscard("open another Companion document", async () => {
        const abort = new AbortController();
        captureController = abort;
        busy.value = true;
        capturing.value = true;
        cancelling.value = false;
        errorMessage.value = "";
        status.value = "Capturing and inspecting Companion ZIP members in RAM. No source writes.";
        let captured: Blob | undefined;
        try {
            if (file.size > ETX_LIMITS.archiveBytes) throw new Error("Companion input exceeds the 64 MiB limit.");
            const blob = await snapshotBlob(file, abort.signal);
            captured = blob;
            if (disposed) return;
            const result = await openEtxDocument(blob, file.name, {
                signal: abort.signal,
                onProgress(path) {
                    if (!disposed) status.value = `Verifying Companion member: ${path}`;
                },
            });
            if (disposed) return;
            workspace.value = result;
            etxOriginal.value = { name: file.name, blob };
            status.value =
                "Companion archive captured. Inventory preserves actual members; select explicit context in Models before editing/export.";
        } catch (error) {
            if (!disposed) {
                if (!abort.signal.aborted && captured) etxOriginal.value = { name: file.name, blob: captured };
                if (abort.signal.aborted) report(error);
                else {
                    errorMessage.value = error instanceof Error ? error.message : "Native Companion inspection failed.";
                    status.value =
                        "Companion inspection failed. The previous workspace is unchanged; no partial archive was opened.";
                }
            }
        } finally {
            captureController = undefined;
            busy.value = false;
            capturing.value = false;
            cancelling.value = false;
        }
    });
}

async function downloadEtxOriginal() {
    const original = etxOriginal.value;
    if (!original || operationBusy.value) return;
    busy.value = true;
    errorMessage.value = "";
    try {
        await downloadOriginal({
            name: original.name,
            size: original.blob.size,
            type: original.blob.type,
            async getBlob() {
                return original.blob;
            },
        });
        status.value = "Original Companion download requested; destination and saving are unconfirmed.";
    } catch (error) {
        report(error);
    } finally {
        busy.value = false;
    }
}

function selectFiles(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) {
        errorMessage.value = "The file selector is unavailable. Reload the page and try again.";
        return;
    }
    if (!input.files?.length) {
        cancelFiles();
        return;
    }
    const files = filesFromSelection(input.files);
    input.value = "";
    requestDiscard("replace the workspace with selected files", () =>
        openWorkspace({ kind: "files", name: "Selected files", files }),
    );
}

async function openDirectory() {
    busy.value = true;
    errorMessage.value = "";
    status.value = "";
    try {
        const directory = await selectDirectory();
        if (disposed) return;
        await openWorkspace({ kind: "directory", directory });
    } catch (error) {
        report(error);
    } finally {
        busy.value = false;
    }
}

async function download(file: WorkspaceFile) {
    busy.value = true;
    errorMessage.value = "";
    status.value = "";
    try {
        await downloadOriginal(snapshotFile(file));
        status.value = `Download requested for "${file.name}". Verify the saved file; download completion cannot be confirmed here.`;
    } catch (error) {
        report(error);
    } finally {
        busy.value = false;
    }
}

function cancelCapture() {
    cancelling.value = true;
    status.value = "Cancellation requested. Waiting for the current source operation to finish.";
    captureController?.abort();
}

function closeWorkspace() {
    requestDiscard("close the workspace", () => {
        workspace.value = undefined;
        etxOriginal.value = undefined;
        errorMessage.value = "";
        status.value = "Workspace closed. Source files are unchanged.";
    });
}
</script>

<template>
    <section aria-labelledby="local-files-heading" class="space-y-5">
        <div class="space-y-2">
            <h2 id="local-files-heading" class="text-xl font-semibold">Local files</h2>
            <p class="text-muted">
                Open files or a directory as a raw, read-only workspace. Original bytes are copied into RAM; archives
                are not unpacked and content is not validated yet. Nothing is written to the selected source.
            </p>
            <p class="text-sm text-muted">
                Capture limits: {{ WORKSPACE_LIMITS.maxTotalBytes / (1024 * 1024) }} MiB per workspace,
                {{ WORKSPACE_LIMITS.maxFileBytes / (1024 * 1024) }} MiB per file,
                {{ WORKSPACE_LIMITS.maxEntries.toLocaleString() }} entries and
                {{ WORKSPACE_LIMITS.maxDirectoryDepth }} nested directory levels. Uncaptured entries or regions are
                reported explicitly. Workspaces are not automatically saved.
            </p>
        </div>

        <div class="space-y-2">
            <label for="local-file-input" class="block font-medium">Select files or archives</label>
            <input
                id="local-file-input"
                type="file"
                multiple
                :disabled="operationBusy"
                class="block w-full rounded-md border border-default p-3"
                @change="selectFiles"
                @cancel="cancelFiles"
            />
        </div>

        <div class="space-y-2">
            <label for="companion-file-input" class="block font-medium">Open Companion .etx document</label>
            <input
                id="companion-file-input"
                type="file"
                accept=".etx"
                :disabled="operationBusy"
                class="block w-full rounded-md border border-default p-3"
                @change="selectEtx"
                @cancel="cancelFiles"
            />
            <p class="text-sm text-muted">
                Separate native ZIP32 stored/deflate inspection: 64 MiB input, 128 MiB expanded total, 64 MiB/member,
                20,000 members. No ZIP64, encryption or extra fields. Known YAML is limited to 1 MiB. Malformed archives
                are not unpacked; captured originals remain downloadable. This is not an SD backup.
            </p>
            <UButton v-if="etxOriginal" :disabled="operationBusy" @click="downloadEtxOriginal">
                Download original Companion archive
            </UButton>
            <p v-if="etxOriginal" class="break-all">
                Captured Companion original: {{ etxOriginal.name }}. A failed or cancelled inspection does not replace
                the workspace.
            </p>
        </div>

        <div class="space-y-2">
            <UButton
                :disabled="!capability.available || operationBusy"
                aria-describedby="directory-capability"
                @click="requestDiscard('open another source directory', openDirectory)"
            >
                Select directory (read-only)
            </UButton>
            <p id="directory-capability" class="text-sm text-muted">{{ capability.reason }}</p>
        </div>

        <section
            v-if="pendingDiscard"
            ref="discardReview"
            tabindex="-1"
            role="alert"
            aria-labelledby="discard-draft-heading"
            class="space-y-3 rounded-md border border-warning p-3"
        >
            <h3 id="discard-draft-heading" class="font-semibold">Discard unsaved {{ draftLabel }}?</h3>
            <p>
                To {{ pendingDiscard.label }}, discard the RAM draft and any unapplied text. Download requests do not
                confirm a saved copy; nothing has been applied to the source/radio. This cannot be recovered after
                discarding.
            </p>
            <div class="flex flex-wrap gap-2">
                <UButton @click="keepDraft">Keep {{ draftLabel }}</UButton>
                <UButton @click="discardAndContinue">Discard draft and continue</UButton>
            </div>
        </section>

        <UButton v-if="capturing" :disabled="cancelling" @click="cancelCapture">Cancel capture</UButton>
        <AppRadioProfilesPanel :busy="operationBusy" @suggestion="profileSuggestion = $event" />
        <WorkspacePanel
            v-if="workspace"
            :workspace="workspace"
            :busy="operationBusy"
            :profile-suggestion="profileSuggestion"
            @download="download"
            @backup-busy="backupBusy = $event"
            @draft-guard="draftGuard = $event"
            @request-discard="requestDiscard"
            @model-busy="modelBusy = $event"
        />
        <UButton v-if="workspace" variant="outline" color="neutral" :disabled="operationBusy" @click="closeWorkspace">
            Close workspace
        </UButton>
        <p role="status" aria-live="polite" aria-label="Local file status">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <RestorePreview :busy="operationBusy" @busy="inspectionBusy = $event" />
    </section>
</template>
