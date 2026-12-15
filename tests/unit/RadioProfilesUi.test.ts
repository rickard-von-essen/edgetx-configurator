import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import AppRadioProfilesPanel from "../../src/features/radio/AppRadioProfilesPanel.vue";
import RadioPreferencesPanel from "../../src/features/radio/RadioPreferencesPanel.vue";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import { APP_RADIO_PROFILES_KEY } from "../../src/services/storage/appRadioProfiles";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";
import { blobText } from "./helpers/recoveryStorage";
import * as preferences from "../../src/features/radio/radioPreferences";
import * as browser from "../../src/services/storage/browser";

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    localStorage.clear();
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const profile = {
    id: "00000000-0000-0000-0000-000000000001",
    alias: "Bench Pocket",
    formatContext: POCKET_2_12_4.id,
    speakerVolume: 5,
};
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function workspace() {
    return captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("Bench", [
            {
                kind: "directory",
                directory: memoryDirectory("RADIO", [
                    { kind: "file", file: memoryFile("radio.yml", [modelApplyFixtureBytes("RADIO/radio.yml")]) },
                ]),
            },
            {
                kind: "directory",
                directory: memoryDirectory("MODELS", [
                    { kind: "file", file: memoryFile("model07.yml", [modelApplyFixtureBytes("MODELS/model07.yml")]) },
                ]),
            },
        ]),
    });
}
async function panel() {
    const source = await workspace();
    const wrapper = mount(RadioPreferencesPanel, {
        props: { workspace: source, busy: false, suggestion: profile },
        global,
    });
    await wrapper.get("#radio-preferences-context").setValue(POCKET_2_12_4.id);
    await vi.waitFor(() => expect(wrapper.find("#radio-preferences-volume").exists()).toBe(true));
    return { wrapper, source };
}
describe("separate app profiles and protected preference UI", () => {
    it("never reads retained data before consent or explicit load, and does not automatically save edited profiles", async () => {
        const get = vi.spyOn(Storage.prototype, "getItem");
        const set = vi.spyOn(Storage.prototype, "setItem");
        const wrapper = mount(AppRadioProfilesPanel, { props: { busy: false }, global });
        expect(get).not.toHaveBeenCalled();
        await wrapper.get("#app-radio-profile-alias").setValue("<b>Bench</b>");
        await wrapper.get("#app-radio-profile-volume").setValue("5");
        await button(wrapper, "Add RAM app profile").trigger("click");
        expect(wrapper.find("b").exists()).toBe(false);
        expect(get).not.toHaveBeenCalled();
        expect(set).not.toHaveBeenCalled();
        expect(wrapper.emitted("suggestion")?.at(-1)).toMatchObject([{ alias: "<b>Bench</b>", speakerVolume: 5 }]);
        await wrapper.get("#app-radio-profile-consent").setValue(true);
        expect(get).not.toHaveBeenCalled();
        await wrapper.get("#app-radio-profile-replace").setValue(true);
        await button(wrapper, "Load retained app profiles").trigger("click");
        expect(get).toHaveBeenCalledOnce();
        expect(set).not.toHaveBeenCalled();
        await wrapper.get("#app-radio-profile-alias").setValue("Retained bench");
        await button(wrapper, "Add RAM app profile").trigger("click");
        await button(wrapper, "Save app profiles to this browser").trigger("click");
        expect(set).toHaveBeenCalledOnce();
        expect(wrapper.get('[aria-label="App radio profile status"]').text()).toContain("saved and read back");
        const calls = get.mock.calls.length;
        await wrapper.get("#app-radio-profile-consent").setValue(false);
        expect(get.mock.calls).toHaveLength(calls);
        expect(wrapper.emitted("suggestion")?.at(-1)).toEqual([undefined]);
        expect(wrapper.findAll("#app-radio-profile-select option")).toHaveLength(1);
    });
    it("reports corrupt storage without resetting it and requires explicit retained-data deletion", async () => {
        localStorage.setItem(APP_RADIO_PROFILES_KEY, "{broken");
        const wrapper = mount(AppRadioProfilesPanel, { props: { busy: false }, global });
        await wrapper.get("#app-radio-profile-consent").setValue(true);
        await button(wrapper, "Load retained app profiles").trigger("click");
        expect(wrapper.get('[role="alert"]').text()).toBeTruthy();
        expect(localStorage.getItem(APP_RADIO_PROFILES_KEY)).toBe("{broken");
        expect(button(wrapper, "Save app profiles to this browser").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Delete retained app profiles").attributes("disabled")).toBeDefined();
        await wrapper.get("#app-radio-profile-delete-confirm").setValue(true);
        await button(wrapper, "Delete retained app profiles").trigger("click");
        expect(localStorage.getItem(APP_RADIO_PROFILES_KEY)).toBeNull();
        expect(wrapper.get('[aria-label="App radio profile status"]').text()).toContain("absence verified");
    });
    it("does not apply/change preference context on profile selection, and copies a default only to pending input", async () => {
        const { wrapper, source } = await panel();
        expect(wrapper.get<HTMLInputElement>("#radio-preferences-volume").element.value).toBe("3");
        expect(wrapper.get('[aria-label="Radio preference draft review"]').text()).toContain(
            "RAM applied native volume 3",
        );
        await wrapper.setProps({ suggestion: { ...profile, speakerVolume: 6 } });
        expect(wrapper.get<HTMLInputElement>("#radio-preferences-volume").element.value).toBe("3");
        await button(wrapper, "Copy app-profile volume to pending input").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#radio-preferences-volume").element.value).toBe("6");
        expect(wrapper.get('[aria-label="Radio preference draft review"]').text()).toContain(
            "RAM applied native volume 3",
        );
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true, label: "radio preferences" }]);
        await button(wrapper, "Apply volume to RAM draft").trigger("click");
        expect(wrapper.get('[aria-label="Radio preference draft review"]').text()).toContain(
            "RAM applied native volume 6",
        );
        await button(wrapper, "Undo radio preference command").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#radio-preferences-volume").element.value).toBe("3");
        await button(wrapper, "Redo radio preference command").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#radio-preferences-volume").element.value).toBe("6");
        const radio = source.entries.find((entry) => entry.path === "RADIO/radio.yml");
        if (radio?.kind !== "file" || !radio.data) throw new Error("Missing radio");
        expect(await blobText(radio.data)).toBe(new TextDecoder().decode(modelApplyFixtureBytes("RADIO/radio.yml")));
        expect(wrapper.findAll("button").some((item) => /Export|Download|Apply to radio/.test(item.text()))).toBe(
            false,
        );
    });
    it("keeps invalid pending input and last valid draft/history, guards context changes and releases stale loads", async () => {
        const { wrapper } = await panel();
        await wrapper.get("#radio-preferences-volume").setValue("");
        await button(wrapper, "Apply volume to RAM draft").trigger("click");
        expect(wrapper.get('[role="alert"]').text()).toContain("blank text is not zero");
        expect(wrapper.get('[aria-label="Radio preference draft review"]').text()).toContain(
            "RAM applied native volume 3",
        );
        await wrapper.get("#radio-preferences-volume").setValue("12");
        await button(wrapper, "Apply volume to RAM draft").trigger("click");
        expect(wrapper.get('[role="alert"]').text()).toContain("-12 to 11");
        await wrapper.get("#radio-preferences-context").setValue("");
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toBe("change radio preference format context");
        expect(wrapper.get<HTMLSelectElement>("#radio-preferences-context").element.value).toBe(POCKET_2_12_4.id);
        await button(wrapper, "Reset radio preference draft").trigger("click");
        await wrapper.get("#radio-preferences-context").setValue("");
        vi.spyOn(preferences, "createRadioPreferencesDraft").mockImplementation(
            (_bytes, _profile, signal) =>
                new Promise((_resolve, reject) =>
                    signal?.addEventListener("abort", () => reject(new Error("Cancelled"))),
                ),
        );
        await wrapper.get("#radio-preferences-context").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(button(wrapper, "Cancel radio preference inspection").exists()).toBe(true));
        wrapper.unmount();
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
    it("joins root dirty, busy, discard and original-source download workflows without changing models", async () => {
        vi.spyOn(browser, "selectDirectory").mockResolvedValue(
            memoryDirectory("Bench", [
                {
                    kind: "directory",
                    directory: memoryDirectory("RADIO", [
                        { kind: "file", file: memoryFile("radio.yml", [modelApplyFixtureBytes("RADIO/radio.yml")]) },
                    ]),
                },
            ]),
        );
        vi.spyOn(browser, "directoryCapability").mockReturnValue({ available: true, reason: "Read-only" });
        const wrapper = mount(LocalFilesPanel, { global });
        await button(wrapper, "Select directory (read-only)").trigger("click");
        await vi.waitFor(() => expect(button(wrapper, "Radio preferences").exists()).toBe(true));
        await button(wrapper, "Radio preferences").trigger("click");
        await wrapper.get("#radio-preferences-context").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(wrapper.find("#radio-preferences-volume").exists()).toBe(true));
        await wrapper.get("#radio-preferences-volume").setValue("5");
        await button(wrapper, "Inventory").trigger("click");
        expect(wrapper.text()).toContain("Discard unsaved radio preferences?");
        await button(wrapper, "Keep radio preferences").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#radio-preferences-volume").element.value).toBe("5");
        const download = vi.spyOn(browser, "downloadOriginal").mockImplementation(async (file) => {
            expect(await blobText(await file.getBlob())).toBe(
                new TextDecoder().decode(modelApplyFixtureBytes("RADIO/radio.yml")),
            );
        });
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        expect(wrapper.find("#radio-preferences-volume").exists()).toBe(false);
        await wrapper.get('[aria-label="Download RADIO/radio.yml"]').trigger("click");
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
    });
});
