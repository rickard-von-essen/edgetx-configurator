import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import RadioSettingsRestorePanel from "../../src/features/radio/RadioSettingsRestorePanel.vue";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import * as picker from "../../src/services/storage/modelApplyTarget";
import * as domain from "../../src/features/radio/settingsRestore";
import { LocalAccessError } from "../../src/services/storage/local";
import {
    applyArchive,
    applyRadio,
    applyTarget,
    modelApplyProfileId,
    sourceApplyFiles,
    targetApplyFiles,
} from "./helpers/modelApplyFixtures";

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    vi.spyOn(picker, "modelApplyTargetCapability").mockReturnValue({
        available: true,
        reason: "Target selection is read-only. Select this radio's mounted root or a synthetic offline root; no write permission is requested.",
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function widget() {
    const files = await applyArchive({
        ...sourceApplyFiles(),
        "RADIO/radio.yml": applyRadio((text) => text.replace("speakerVolume: 3", "speakerVolume: 5")),
    });
    const native = applyTarget();
    const select = vi.spyOn(picker, "selectModelApplyTarget").mockResolvedValue(native);
    const wrapper = mount(RadioSettingsRestorePanel, {
        props: { backup: files.backup, reopenedArchive: files.archive, busy: false },
        global,
    });
    return { ...files, native, select, wrapper };
}
async function sourceReady(wrapper: VueWrapper) {
    await wrapper.get("#radio-settings-retained").setValue(true);
    await wrapper.get("#radio-settings-profile").setValue(modelApplyProfileId);
    await vi.waitFor(() =>
        expect(button(wrapper, "Select settings target read-only").attributes("disabled")).toBeUndefined(),
    );
}
async function targetReady(wrapper: VueWrapper) {
    await sourceReady(wrapper);
    await button(wrapper, "Select settings target read-only").trigger("click");
    await vi.waitFor(() => expect(wrapper.find("#radio-settings-same-unit").exists()).toBe(true));
}
async function prepared(wrapper: VueWrapper) {
    await targetReady(wrapper);
    await wrapper.get("#radio-settings-same-unit").setValue(true);
    await wrapper.get("#radio-settings-volume").setValue(true);
    await wrapper.get("#radio-settings-active").setValue("59");
    await button(wrapper, "Prepare protected settings plan").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared protected settings plan"]').exists()).toBe(true));
}

describe("separate protected settings review", () => {
    it("requires retained/context/operator review, selects nothing automatically and prepares only explicit settings without writes", async () => {
        const { wrapper, native, select } = await widget();
        expect(select).not.toHaveBeenCalled();
        expect(button(wrapper, "Select settings target read-only").attributes("disabled")).toBeDefined();
        await targetReady(wrapper);
        expect(wrapper.get<HTMLInputElement>("#radio-settings-volume").element.checked).toBe(false);
        expect(wrapper.get<HTMLSelectElement>("#radio-settings-active").element.value).toBe("");
        expect(wrapper.get("#radio-settings-active").text()).not.toContain("Restored");
        expect(wrapper.get("#radio-settings-active").text()).toContain("Target");
        expect(button(wrapper, "Prepare protected settings plan").attributes("disabled")).toBeDefined();
        await wrapper.get("#radio-settings-same-unit").setValue(true);
        await wrapper.get("#radio-settings-volume").setValue(true);
        await wrapper.get("#radio-settings-active").setValue("59");
        await button(wrapper, "Prepare protected settings plan").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Protected settings operation review"]').exists()).toBe(true),
        );
        expect(wrapper.get('[aria-label="Protected settings operation review"]').text()).toContain("speakerVolume");
        expect(wrapper.get('[aria-label="Protected settings operation review"]').text()).toContain("currModel");
        expect(wrapper.text()).toContain("does not unblock R02 active-model deletion");
        expect(native.attempts).toEqual([]);
    });
    it("hard-blocks an artificially triggered public apply after all visible settings/RF reviews", async () => {
        const { wrapper, native } = await widget();
        await prepared(wrapper);
        await wrapper.get("#radio-settings-review").setValue(true);
        await wrapper.get("#radio-settings-rf-review").setValue(true);
        const apply = button(wrapper, "Apply protected settings (disabled until R04)");
        expect(apply.attributes("disabled")).toBeDefined();
        apply.element.removeAttribute("disabled");
        await apply.trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Public settings apply is blocked"));
        expect(wrapper.text()).toContain("no write permission, recovery folder or target mutation");
        expect(native.attempts).toEqual([]);
    });
    it("invalidates settings plans/review acknowledgements on choices, operator, profile and source changes", async () => {
        const { wrapper } = await widget();
        await prepared(wrapper);
        await wrapper.get("#radio-settings-review").setValue(true);
        await wrapper.get("#radio-settings-active").setValue("");
        expect(wrapper.find('[aria-label="Prepared protected settings plan"]').exists()).toBe(false);
        await button(wrapper, "Prepare protected settings plan").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#radio-settings-review").exists()).toBe(true));
        expect(wrapper.get<HTMLInputElement>("#radio-settings-review").element.checked).toBe(false);
        await wrapper.get("#radio-settings-same-unit").setValue(false);
        expect(wrapper.find('[aria-label="Prepared protected settings plan"]').exists()).toBe(false);
        await wrapper.get("#radio-settings-profile").setValue("");
        expect(wrapper.find("#radio-settings-same-unit").exists()).toBe(false);
        const next = await applyArchive();
        await wrapper.setProps({ backup: next.backup, reopenedArchive: next.archive });
        expect(wrapper.get<HTMLInputElement>("#radio-settings-retained").element.checked).toBe(false);
        expect(wrapper.get<HTMLSelectElement>("#radio-settings-profile").element.value).toBe("");
    });
    it("blocks protected mismatches and missing volume without automatic settings repair", async () => {
        const { wrapper, select, native } = await widget();
        const different = applyTarget({
            ...targetApplyFiles(),
            "RADIO/radio.yml": applyRadio((text) => text.replace("mid: 1024", "mid: 1100")),
        });
        select.mockResolvedValue(different);
        await targetReady(wrapper);
        expect(wrapper.get("#radio-settings-same-unit").attributes("disabled")).toBeDefined();
        expect(wrapper.text()).toContain("No override");
        expect(button(wrapper, "Prepare protected settings plan").attributes("disabled")).toBeDefined();
        select.mockResolvedValue(
            applyTarget({
                ...targetApplyFiles(),
                "RADIO/radio.yml": applyRadio((text) => text.replace(/^speakerVolume:.*(?:\r?\n|$)/mu, "")),
            }),
        );
        await button(wrapper, "Select settings target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#radio-settings-same-unit").attributes("disabled")).toBeUndefined());
        expect(wrapper.get("#radio-settings-volume").attributes("disabled")).toBeDefined();
        expect(wrapper.text()).toContain("target (absent)");
        expect(native.attempts).toEqual([]);
    });
    it("retains old review on picker cancellation but releases it when an accepted new target fails inspection", async () => {
        const { wrapper, select } = await widget();
        await prepared(wrapper);
        select.mockRejectedValueOnce(new LocalAccessError("cancelled", "Cancelled"));
        await button(wrapper, "Select settings target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("previous target review is retained"));
        expect(wrapper.find('[aria-label="Prepared protected settings plan"]').exists()).toBe(true);
        const failed = applyTarget();
        failed.onCapture = () => {
            throw new Error("New settings target disconnected.");
        };
        select.mockResolvedValue(failed);
        await button(wrapper, "Select settings target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("New settings target disconnected"));
        expect(wrapper.find('[aria-label="Prepared protected settings plan"]').exists()).toBe(false);
        expect(wrapper.find("#radio-settings-same-unit").exists()).toBe(false);
        expect(failed.attempts).toEqual([]);
    });
    it("reports denied target permission and rejects a forged nonexistent active choice without copying source models", async () => {
        const { wrapper, select, native } = await widget();
        await targetReady(wrapper);
        select.mockRejectedValueOnce(new LocalAccessError("denied", "Settings target permission denied."));
        await button(wrapper, "Select settings target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Settings target permission denied"));
        await wrapper.get("#radio-settings-same-unit").setValue(true);
        const active = wrapper.get<HTMLSelectElement>("#radio-settings-active");
        const option = document.createElement("option");
        option.value = "0";
        active.element.append(option);
        await active.setValue("0");
        await button(wrapper, "Prepare protected settings plan").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("existing target active-model slot"));
        expect(wrapper.find('[aria-label="Prepared protected settings plan"]').exists()).toBe(false);
        expect(native.attempts).toEqual([]);
    });
    it("cancels in-flight source qualification and suppresses stale/unmounted results", async () => {
        const { wrapper } = await widget();
        vi.spyOn(domain, "reopenRadioSettingsSource").mockImplementation(
            (_backup, _file, _profile, signal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new Error("Settings source cancelled.")));
                }),
        );
        await wrapper.get("#radio-settings-retained").setValue(true);
        await wrapper.get("#radio-settings-profile").setValue(modelApplyProfileId);
        await button(wrapper, "Cancel settings restore review").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Settings source qualification cancelled"));
        expect(wrapper.find("#radio-settings-same-unit").exists()).toBe(false);
        await wrapper.get("#radio-settings-profile").setValue("");
        await wrapper.get("#radio-settings-profile").setValue(modelApplyProfileId);
        wrapper.unmount();
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
    it("shares root busy gating with source selectors and sibling model/offline restore panels", async () => {
        const { archive } = await applyArchive();
        const wrapper = mount(LocalFilesPanel, { global });
        const input = wrapper.get<HTMLInputElement>("#backup-inspection-file");
        Object.defineProperty(input.element, "files", { configurable: true, value: [archive] });
        await input.trigger("change");
        await button(wrapper, "Inspect backup archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#radio-settings-retained").exists()).toBe(true));
        expect(wrapper.find("#model-apply-retained").exists()).toBe(true);
        expect(wrapper.text()).toContain("Offline restore: new local folder");
        vi.spyOn(domain, "reopenRadioSettingsSource").mockImplementation(
            (_backup, _file, _profile, signal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new Error("Cancelled")));
                }),
        );
        await wrapper.get("#radio-settings-retained").setValue(true);
        await wrapper.get("#radio-settings-profile").setValue(modelApplyProfileId);
        expect(wrapper.get("#backup-inspection-file").attributes("disabled")).toBeDefined();
        expect(wrapper.get("#model-apply-profile").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Close backup inspection").attributes("disabled")).toBeDefined();
        await button(wrapper, "Cancel settings restore review").trigger("click");
        await vi.waitFor(() =>
            expect(button(wrapper, "Close backup inspection").attributes("disabled")).toBeUndefined(),
        );
    });
});
