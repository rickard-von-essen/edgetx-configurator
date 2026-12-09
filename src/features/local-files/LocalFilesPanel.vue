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

const capability = directoryCapability();
const workspace = shallowRef<RawWorkspace>();
const busy = ref(false);
const backupBusy = ref(false);
const inspectionBusy = ref(false);
const modelBusy = ref(false);
const draftGuard = shallowRef<DraftGuardState>();
const pendingDiscard = shallowRef<{
    readonly label: string;
    readonly action: () => void | Promise<void>;
    readonly previousFocus: HTMLElement | null;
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
function requestDiscard(label: string, action: () => void | Promise<void>) {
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
    draftGuard.value?.discard();
    draftGuard.value = undefined;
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
            <h3 id="discard-draft-heading" class="font-semibold">Discard unsaved model draft?</h3>
            <p>
                To {{ pendingDiscard.label }}, discard the RAM draft and any unapplied text. Download requests do not
                confirm a saved copy; nothing has been applied to the source/radio. This cannot be recovered after
                discarding.
            </p>
            <div class="flex flex-wrap gap-2">
                <UButton @click="keepDraft">Keep model draft</UButton>
                <UButton @click="discardAndContinue">Discard draft and continue</UButton>
            </div>
        </section>

        <UButton v-if="capturing" :disabled="cancelling" @click="cancelCapture">Cancel capture</UButton>
        <WorkspacePanel
            v-if="workspace"
            :workspace="workspace"
            :busy="operationBusy"
            @download="download"
            @backup-busy="backupBusy = $event"
            @draft-guard="draftGuard = $event"
            @request-discard="requestDiscard"
            @model-busy="modelBusy = $event"
        />
        <UButton v-if="workspace" variant="outline" color="neutral" :disabled="operationBusy" @click="closeWorkspace">
            Close workspace
        </UButton>
        <p role="status" aria-live="polite">{{ status }}</p>
        <p v-if="errorMessage" role="alert" class="text-error">{{ errorMessage }}</p>
        <RestorePreview :busy="operationBusy" @busy="inspectionBusy = $event" />
    </section>
</template>
