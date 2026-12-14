import { POCKET_2_12_4 } from "../../../src/domain/edgetx/profile";
import { replaceRadioChecksum } from "../../../src/domain/edgetx/checksum";
import { inspectNativeYaml } from "../../../src/domain/edgetx/nativeYaml";
import {
    executeRadioSettingsRestore,
    executeSyntheticRadioSettingsRestore,
    inspectRadioSettingsTarget,
    prepareRadioSettingsRestore,
    reopenRadioSettingsSource,
} from "../../../src/features/radio/settingsRestore";
import type { RadioSettingsPlan } from "../../../src/features/radio/settingsRestore";
import {
    createNativeOperationTarget,
    openOfflineRecoveryStore,
    requireSyntheticSettingsTarget,
} from "../../../src/services/storage/nativeRecovery";
import { inspectFileRecovery, resumeFileRecovery } from "../../../src/features/operations/operations";
import {
    restoreHarnessContents,
    restoreHarnessSeed,
    restoreHarnessSource,
    restoreHarnessTargetFiles,
} from "./modelApplyHarness";

declare global {
    interface Window {
        R03Harness: typeof import("./radioSettingsHarness");
    }
}
const acknowledgements = {
    retainedBackup: true,
    samePhysicalRadio: true,
    settingsReviewed: true,
    rfReviewed: true,
    writeConsent: true,
    recoveryAccepted: true,
};
const contexts = new Map<
    string,
    {
        plan: RadioSettingsPlan;
        targetHandle: FileSystemDirectoryHandle;
        recoveryParent: FileSystemDirectoryHandle;
        testRoot: string;
    }
>();
async function targetFiles(mismatch = false) {
    const files = restoreHarnessTargetFiles();
    let text = await files["RADIO/radio.yml"].text();
    text += "r03Future:\n  opaque: 'keep exactly'\n";
    if (mismatch) text = text.replace("mid: 1024", "mid: 1100");
    files["RADIO/radio.yml"] = new Blob([replaceRadioChecksum(new TextEncoder().encode(text))]);
    return files;
}
export async function archiveBytes() {
    return Array.from(new Uint8Array(await (await restoreHarnessSource(5)).archive.arrayBuffer()));
}
export async function prepare(options: { marked?: boolean; mismatch?: boolean } = {}) {
    const testRoot = `${options.marked === false ? "unmarked" : "r03-test"}-${crypto.randomUUID()}`;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(testRoot, { create: true });
    const targetHandle = await root.getDirectoryHandle("target", { create: true });
    const recoveryParent = await root.getDirectoryHandle("recovery", { create: true });
    await restoreHarnessSeed(targetHandle, await targetFiles(options.mismatch));
    const sourceData = await restoreHarnessSource(5);
    const source = await reopenRadioSettingsSource(sourceData.backup, sourceData.archive, POCKET_2_12_4.id);
    const target = await inspectRadioSettingsTarget(source, createNativeOperationTarget(targetHandle));
    const plan = await prepareRadioSettingsRestore(
        source,
        target,
        { restoreSpeakerVolume: true, activeSlot: 59 },
        acknowledgements,
    );
    contexts.set(plan.id, { plan, testRoot, targetHandle, recoveryParent });
    return { id: plan.id, testRoot, changes: plan.changes, candidateRadioSha256: plan.candidateRadioSha256 };
}
function context(id: string) {
    const value = contexts.get(id);
    if (!value) throw new Error("Missing synthetic settings context.");
    return value;
}
export async function execute(id: string, cancelAfterVerified = false) {
    const value = context(id);
    const abort = new AbortController();
    return executeSyntheticRadioSettingsRestore(value.plan, value.recoveryParent, acknowledgements, {
        reviewed: true,
        signal: abort.signal,
        onProgress: cancelAfterVerified ? () => abort.abort() : undefined,
    });
}
export async function publicApply(id: string) {
    const value = context(id);
    return executeRadioSettingsRestore(value.plan, value.recoveryParent, acknowledgements, { reviewed: true });
}
async function handles(testRoot: string) {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(testRoot);
    return {
        targetHandle: await root.getDirectoryHandle("target"),
        recoveryParent: await root.getDirectoryHandle("recovery"),
    };
}
async function contents(root: FileSystemDirectoryHandle) {
    const state = await restoreHarnessContents(root);
    return {
        ...state,
        radioMode: inspectNativeYaml(new TextEncoder().encode(state.radioText), { profileId: POCKET_2_12_4.id }).mode,
    };
}
export async function state(testRoot: string) {
    return contents((await handles(testRoot)).targetHandle);
}
export async function resume(id: string, testRoot: string) {
    const { targetHandle, recoveryParent } = await handles(testRoot);
    const target = createNativeOperationTarget(targetHandle);
    await requireSyntheticSettingsTarget(target, recoveryParent);
    const store = await openOfflineRecoveryStore(id, target, recoveryParent);
    const inspection = await inspectFileRecovery(store, target);
    const report = await resumeFileRecovery(inspection, { reviewed: true });
    return { report, inspection, state: await contents(targetHandle) };
}
let pickerOptions: unknown;
let pickerTarget: FileSystemDirectoryHandle | undefined;
export async function installReadOnlyPicker() {
    const root = await (
        await navigator.storage.getDirectory()
    ).getDirectoryHandle(`r03-ui-${crypto.randomUUID()}`, { create: true });
    await restoreHarnessSeed(root, await targetFiles());
    pickerTarget = root;
    pickerOptions = undefined;
    Object.defineProperty(window, "showDirectoryPicker", {
        configurable: true,
        value: async (options: unknown) => {
            pickerOptions = options;
            return root;
        },
    });
}
export function readOnlyPickerOptions() {
    return pickerOptions;
}
export async function readOnlyPickerState() {
    if (!pickerTarget) throw new Error("Missing synthetic settings picker target.");
    return contents(pickerTarget);
}
