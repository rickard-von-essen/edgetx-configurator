import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelApplyPanel from "../../src/features/models/ModelApplyPanel.vue";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import * as picker from "../../src/services/storage/modelApplyTarget";
import * as domain from "../../src/features/models/modelApply";
import { LocalAccessError } from "../../src/services/storage/local";
import {
    applyArchive,
    applyRadio,
    applyTarget,
    modelApplyProfileId,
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
async function sourceReady(wrapper: VueWrapper) {
    await wrapper.get("#model-apply-retained").setValue(true);
    await wrapper.get("#model-apply-profile").setValue(modelApplyProfileId);
    await vi.waitFor(() =>
        expect(button(wrapper, "Select current target read-only").attributes("disabled")).toBeUndefined(),
    );
}
async function targetReady(wrapper: VueWrapper) {
    await sourceReady(wrapper);
    await button(wrapper, "Select current target read-only").trigger("click");
    await vi.waitFor(() => expect(wrapper.find("#model-apply-same-unit").exists()).toBe(true));
}
async function widget() {
    const files = await applyArchive();
    const native = applyTarget();
    const select = vi.spyOn(picker, "selectModelApplyTarget").mockResolvedValue(native);
    const wrapper = mount(ModelApplyPanel, {
        props: { backup: files.backup, reopenedArchive: files.archive, busy: false },
        global,
    });
    return { ...files, native, select, wrapper };
}
async function prepared(wrapper: VueWrapper) {
    await targetReady(wrapper);
    await wrapper.get("#model-apply-same-unit").setValue(true);
    await wrapper.get('input[aria-label="Restore source slot 7: Restored"]').setValue(true);
    await button(wrapper, "Prepare models-only restore plan").trigger("click");
    await vi.waitFor(() =>
        expect(wrapper.find('[aria-label="Prepared models-only restore plan"]').exists()).toBe(true),
    );
}

describe("models-only read-only restore workflow", () => {
    it("requires retained/reopened source/context, selects no models/deletions by default and never writes while preparing", async () => {
        const { wrapper, select, native } = await widget();
        expect(button(wrapper, "Select current target read-only").attributes("disabled")).toBeDefined();
        expect(select).not.toHaveBeenCalled();
        await targetReady(wrapper);
        expect(
            wrapper
                .findAll('fieldset input[type="checkbox"]')
                .every((box) => !(box.element as HTMLInputElement).checked),
        ).toBe(true);
        expect(button(wrapper, "Prepare models-only restore plan").attributes("disabled")).toBeDefined();
        await wrapper.get("#model-apply-same-unit").setValue(true);
        await wrapper.get('input[aria-label="Restore source slot 7: Restored"]').setValue(true);
        await button(wrapper, "Prepare models-only restore plan").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Models-only operation review"]').exists()).toBe(true));
        expect(wrapper.get('[aria-label="Models-only operation review"]').text()).toContain("replace");
        expect(wrapper.text()).toContain("MODELS/trainer.txt");
        expect(wrapper.text()).toContain("Source MODELS/restored.txt is not transferred");
        expect(native.attempts).toEqual([]);
    });
    it("hard-gates an artificially triggered public apply even after operation/RF/notes review", async () => {
        const { wrapper, native } = await widget();
        await prepared(wrapper);
        await wrapper.get("#model-apply-rf-review").setValue(true);
        await wrapper.get("#model-apply-notes-review").setValue(true);
        const apply = button(wrapper, "Apply selected models (disabled until R04)");
        expect(apply.attributes("disabled")).toBeDefined();
        apply.element.removeAttribute("disabled");
        await apply.trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Public apply is blocked"));
        expect(wrapper.text()).toContain("no write permission, recovery folder or target mutation");
        expect(native.attempts).toEqual([]);
    });
    it("releases prepared plans and acknowledgements when selections/profile/target change", async () => {
        const { wrapper } = await widget();
        await prepared(wrapper);
        await wrapper.get("#model-apply-rf-review").setValue(true);
        await wrapper.get('input[aria-label="Restore source slot 0: MODEL01"]').setValue(true);
        expect(wrapper.find('[aria-label="Prepared models-only restore plan"]').exists()).toBe(false);
        await button(wrapper, "Prepare models-only restore plan").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#model-apply-rf-review").exists()).toBe(true));
        expect(wrapper.get<HTMLInputElement>("#model-apply-rf-review").element.checked).toBe(false);
        await wrapper.get("#model-apply-profile").setValue("");
        expect(wrapper.find("#model-apply-same-unit").exists()).toBe(false);
        expect(wrapper.find('[aria-label="Prepared models-only restore plan"]').exists()).toBe(false);
    });
    it("blocks protected mismatches and active deletion without inferred repairs or write permission", async () => {
        const { wrapper, native, select } = await widget();
        const different = applyTarget({
            ...targetApplyFiles(),
            "RADIO/radio.yml": applyRadio((text) => text.replace("mid: 1024", "mid: 1100")),
        });
        select.mockResolvedValue(different);
        await targetReady(wrapper);
        expect(wrapper.text()).toContain("Protected calibration/hardware/registration context differs");
        expect(wrapper.get("#model-apply-same-unit").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Prepare models-only restore plan").attributes("disabled")).toBeDefined();
        select.mockResolvedValue(native);
        await button(wrapper, "Select current target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#model-apply-same-unit").attributes("disabled")).toBeUndefined());
        expect(wrapper.get('input[aria-label="Delete target slot 7: Trainer"]').attributes("disabled")).toBeDefined();
        await wrapper.get("#model-apply-same-unit").setValue(true);
        const deletion = wrapper.get('input[aria-label="Delete target slot 7: Trainer"]');
        deletion.element.removeAttribute("disabled");
        await deletion.setValue(true);
        await button(wrapper, "Prepare models-only restore plan").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("blocked until R03"));
        expect(native.attempts).toEqual([]);
    });
    it("retains previous target review on picker cancellation and reports permission errors explicitly", async () => {
        const { wrapper, select } = await widget();
        await prepared(wrapper);
        select.mockRejectedValueOnce(new LocalAccessError("cancelled", "Cancelled."));
        await button(wrapper, "Select current target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("previous target review is retained"));
        expect(wrapper.find('[aria-label="Prepared models-only restore plan"]').exists()).toBe(true);
        select.mockRejectedValueOnce(new LocalAccessError("denied", "Target permission denied."));
        await button(wrapper, "Select current target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Target permission denied"));
    });
    it("releases the old plan once a new target is selected, even when its inspection fails", async () => {
        const { wrapper, select } = await widget();
        await prepared(wrapper);
        const failed = applyTarget();
        failed.onCapture = () => {
            throw new Error("New target disconnected.");
        };
        select.mockResolvedValue(failed);
        await button(wrapper, "Select current target read-only").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("New target disconnected"));
        expect(wrapper.find('[aria-label="Prepared models-only restore plan"]').exists()).toBe(false);
        expect(wrapper.find("#model-apply-same-unit").exists()).toBe(false);
        expect(failed.attempts).toEqual([]);
    });
    it("cancels in-flight source reopening and prevents stale/unmounted review publication", async () => {
        const { wrapper } = await widget();
        vi.spyOn(domain, "reopenModelApplySource").mockImplementation(
            (_source, _file, _profile, signal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new Error("Cancelled reopening")));
                }),
        );
        await wrapper.get("#model-apply-retained").setValue(true);
        await wrapper.get("#model-apply-profile").setValue(modelApplyProfileId);
        expect(button(wrapper, "Select current target read-only").attributes("disabled")).toBeDefined();
        await button(wrapper, "Cancel model restore review").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Source qualification cancelled"));
        expect(wrapper.find("#model-apply-same-unit").exists()).toBe(false);
        await wrapper.get("#model-apply-profile").setValue("");
        await wrapper.get("#model-apply-profile").setValue(modelApplyProfileId);
        wrapper.unmount();
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
    it("joins root busy gating while reopening a source and leaves existing backup/restore behavior intact", async () => {
        const { archive } = await applyArchive();
        const wrapper = mount(LocalFilesPanel, { global });
        const input = wrapper.get<HTMLInputElement>("#backup-inspection-file");
        Object.defineProperty(input.element, "files", { configurable: true, value: [archive] });
        await input.trigger("change");
        await button(wrapper, "Inspect backup archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#model-apply-retained").exists()).toBe(true));
        expect(wrapper.text()).toContain("Offline restore: new local folder");
        vi.spyOn(domain, "reopenModelApplySource").mockImplementation(
            (_source, _file, _profile, signal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new Error("Cancelled")));
                }),
        );
        await wrapper.get("#model-apply-retained").setValue(true);
        await wrapper.get("#model-apply-profile").setValue(modelApplyProfileId);
        expect(wrapper.get("#backup-inspection-file").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Close backup inspection").attributes("disabled")).toBeDefined();
        await button(wrapper, "Cancel model restore review").trigger("click");
        await vi.waitFor(() =>
            expect(button(wrapper, "Close backup inspection").attributes("disabled")).toBeUndefined(),
        );
    });
});
