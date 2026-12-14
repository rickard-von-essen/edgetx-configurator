import { POCKET_2_12_4 } from "../../../src/domain/edgetx/profile";
import { pocketDefaultBytes } from "../../../src/domain/edgetx/pocketDefault";
import { createModelNameExportBytes } from "../../../src/features/models/modelNameExport";
import { createNativeOperationTarget, openOfflineRecoveryStore } from "../../../src/services/storage/nativeRecovery";
import {
    executeModelApply,
    executeSyntheticModelApply,
    inspectModelApplyTarget,
    prepareModelApplyPlan,
    reopenModelApplySource,
} from "../../../src/features/models/modelApply";
import type { ModelApplyPlan } from "../../../src/features/models/modelApply";
import { inspectFileRecovery, resumeFileRecovery } from "../../../src/features/operations/operations";
import { captureWorkspace } from "../../../src/features/workspaces/workspace";
import { generateBackup } from "../../../src/features/backups/archive";
import { inspectBackup } from "../../../src/features/backups/inspection";
import { sha256Blob } from "../../../src/services/storage/digest";
import { MemoryDevice } from "../../unit/helpers/recoveryStorage";
import { replaceRadioChecksum } from "../../../src/domain/edgetx/checksum";

declare const __R02_RADIO__: string;
declare const __R02_MODEL__: string;
declare global {
    interface Window {
        R02Harness: typeof import("./modelApplyHarness");
    }
}
const encoder = new TextEncoder();
const acknowledgements = {
    retainedBackup: true,
    samePhysicalRadio: true,
    rfReviewed: true,
    notesReviewed: true,
    writeConsent: true,
    recoveryAccepted: true,
};
const contexts = new Map<
    string,
    {
        plan: ModelApplyPlan;
        targetHandle: FileSystemDirectoryHandle;
        recoveryParent: FileSystemDirectoryHandle;
        testRoot: string;
    }
>();
function model(name: string, slot = 7) {
    return new Blob([
        createModelNameExportBytes(encoder.encode(__R02_MODEL__), {
            profileId: POCKET_2_12_4.id,
            filename: `model${String(slot).padStart(2, "0")}.yml`,
            name,
        }).bytes,
    ]);
}
export function restoreHarnessTargetFiles() {
    return {
        "RADIO/radio.yml": new Blob([encoder.encode(__R02_RADIO__)]),
        "MODELS/model07.yml": model("Trainer"),
        "MODELS/model59.yml": model("Target", 59),
        "MODELS/trainer.txt": new Blob(["Target checklist\r\n"]),
        "ASSETS/opaque.bin": new Blob([new Uint8Array([0, 255, 128])]),
    };
}
export async function restoreHarnessSource(speakerVolume = 3) {
    const files = {
        "RADIO/radio.yml": new Blob([
            replaceRadioChecksum(
                encoder.encode(__R02_RADIO__.replace("speakerVolume: 3", `speakerVolume: ${speakerVolume}`)),
            ),
        ]),
        "MODELS/model07.yml": model("Restored"),
        "MODELS/model00.yml": new Blob([pocketDefaultBytes()]),
        "MODELS/restored.txt": new Blob(["Source notes\n"]),
    };
    const device = new MemoryDevice(files);
    const workspace = await captureWorkspace({ kind: "directory", directory: device.directory("", "source") });
    const generated = await generateBackup(workspace, {
        scope: "full",
        filename: "source.zip",
        outsideSource: true,
        selectedProfileId: POCKET_2_12_4.id,
    });
    return { archive: generated.blob, backup: await inspectBackup(generated.blob) };
}
export async function restoreHarnessSeed(root: FileSystemDirectoryHandle, files: Record<string, Blob>) {
    for (const [path, blob] of Object.entries(files)) {
        const parts = path.split("/");
        const name = parts.pop()!;
        let parent = root;
        for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
        const handle = await parent.getFileHandle(name, { create: true });
        const writer = await handle.createWritable();
        await writer.write(blob);
        await writer.close();
    }
    await root.getDirectoryHandle("EMPTY", { create: true });
}
export async function archiveBytes() {
    return Array.from(new Uint8Array(await (await restoreHarnessSource()).archive.arrayBuffer()));
}
export async function prepare(options: { marked?: boolean; mismatch?: boolean } = {}) {
    const testRoot = `${options.marked === false ? "unmarked" : "r02-test"}-${crypto.randomUUID()}`;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(testRoot, { create: true });
    const targetHandle = await root.getDirectoryHandle("target", { create: true });
    const recoveryParent = await root.getDirectoryHandle("recovery", { create: true });
    const files: Record<string, Blob> = restoreHarnessTargetFiles();
    if (options.mismatch)
        files["RADIO/radio.yml"] = new Blob([
            replaceRadioChecksum(encoder.encode(__R02_RADIO__.replace("mid: 1024", "mid: 1100"))),
        ]);
    await restoreHarnessSeed(targetHandle, files);
    const sourceData = await restoreHarnessSource();
    const sourceContext = await reopenModelApplySource(sourceData.backup, sourceData.archive, POCKET_2_12_4.id);
    const targetContext = await inspectModelApplyTarget(sourceContext, createNativeOperationTarget(targetHandle));
    const plan = await prepareModelApplyPlan(
        sourceContext,
        targetContext,
        { sourceSlots: [7, 0], deleteTargetSlots: [59] },
        acknowledgements,
    );
    contexts.set(plan.id, { plan, testRoot, targetHandle, recoveryParent });
    return { id: plan.id, testRoot, changes: plan.changes, radioSha256: targetContext.radioSha256 };
}
function context(id: string) {
    const value = contexts.get(id);
    if (!value) throw new Error("Missing synthetic model context.");
    return value;
}
export async function execute(id: string, cancelAfterFirst = false) {
    const value = context(id);
    const abort = new AbortController();
    return executeSyntheticModelApply(value.plan, value.recoveryParent, acknowledgements, {
        reviewed: true,
        signal: abort.signal,
        onProgress: cancelAfterFirst ? () => abort.abort() : undefined,
    });
}
export async function publicApply(id: string) {
    const value = context(id);
    return executeModelApply(value.plan, value.recoveryParent, acknowledgements, { reviewed: true });
}
async function handles(testRoot: string) {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(testRoot);
    return {
        targetHandle: await root.getDirectoryHandle("target"),
        recoveryParent: await root.getDirectoryHandle("recovery"),
    };
}
export async function restoreHarnessContents(root: FileSystemDirectoryHandle) {
    const models = await root.getDirectoryHandle("MODELS");
    const files: Record<string, { text: string; sha256: string }> = {};
    for await (const handle of models.values())
        if (handle.kind === "file") {
            const blob = await handle.getFile();
            files[handle.name] = { text: await blob.text(), sha256: await sha256Blob(blob) };
        }
    const radio = await (await (await root.getDirectoryHandle("RADIO")).getFileHandle("radio.yml")).getFile();
    const asset = await (await (await root.getDirectoryHandle("ASSETS")).getFileHandle("opaque.bin")).getFile();
    return {
        models: files,
        radioSha256: await sha256Blob(radio),
        radioText: await radio.text(),
        assetBytes: Array.from(new Uint8Array(await asset.arrayBuffer())),
        empty: (await root.getDirectoryHandle("EMPTY")).name,
    };
}
export async function state(testRoot: string) {
    return restoreHarnessContents((await handles(testRoot)).targetHandle);
}
export async function resume(id: string, testRoot: string) {
    const { targetHandle, recoveryParent } = await handles(testRoot);
    const target = createNativeOperationTarget(targetHandle);
    const store = await openOfflineRecoveryStore(id, target, recoveryParent);
    const inspection = await inspectFileRecovery(store, target);
    const report = await resumeFileRecovery(inspection, { reviewed: true });
    return { report, inspection, state: await restoreHarnessContents(targetHandle) };
}
let pickerOptions: unknown;
let pickerTarget: FileSystemDirectoryHandle | undefined;
export function readOnlyPickerOptions() {
    return pickerOptions;
}
export async function readOnlyPickerState() {
    if (!pickerTarget) throw new Error("No synthetic read-only picker target.");
    return restoreHarnessContents(pickerTarget);
}
export async function installReadOnlyPicker() {
    const root = await (
        await navigator.storage.getDirectory()
    ).getDirectoryHandle(`r02-ui-${crypto.randomUUID()}`, { create: true });
    await restoreHarnessSeed(root, restoreHarnessTargetFiles());
    pickerTarget = root;
    pickerOptions = undefined;
    Object.defineProperty(window, "showDirectoryPicker", {
        configurable: true,
        value: async (options: unknown) => {
            pickerOptions = options;
            return root;
        },
    });
    return { rootName: root.name };
}
