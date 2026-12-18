import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelDraftPanel from "../../src/features/models/ModelDraftPanel.vue";
import ModelNameExport from "../../src/features/models/ModelNameExport.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { memoryFile } from "./helpers/memoryStorage";
import { blobText } from "./helpers/recoveryStorage";
import * as browser from "../../src/services/storage/browser";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const profileId = POCKET_2_12_4.id;
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function panel(collectionMode = false, text?: string) {
    const original =
        text ??
        new TextDecoder().decode(modelApplyFixtureBytes("MODELS/model07.yml")) +
            "\r\ntimers:\r\n  0:\r\n    start: 0030\r\n    mode: ON\r\n    swtch: NONE\r\n    value: -7\r\n";
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Inputs test",
        files: [memoryFile("model07.yml", [original]), memoryFile("Trainer.txt", ["Original\r\nnotes\r\n"])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing model");
    const wrapper = mount(ModelDraftPanel, {
        props: { workspace, file, profileId, busy: false, collectionMode },
        global,
    });
    await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
    return { wrapper, workspace, file, original };
}
describe("existing Inputs RAM draft, scoped offline export and collection review", () => {
    it("shows captured channels/readonly metadata, selects no new values and preserves clean no-op choices", async () => {
        const { wrapper } = await panel();
        expect(wrapper.get('[aria-label="Existing Inputs RAM editor"]').text()).toContain(
            "captured channel 0 (display I1)",
        );
        expect(wrapper.text()).toContain("curve.type: 1");
        expect(wrapper.find("#draft-input-0-chn").exists()).toBe(false);
        expect(wrapper.find("#draft-input-0-srcRaw-picker option[value='I0']").exists()).toBe(false);
        expect(wrapper.find("#draft-input-0-srcRaw-picker option[value='NONE']").exists()).toBe(false);
        await wrapper.get("#draft-input-0-srcRaw-picker").setValue("Ail");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        expect(wrapper.find('[aria-label="Inputs export qualification gate"]').exists()).toBe(false);
        expect(wrapper.findComponent(ModelNameExport).exists()).toBe(true);
    });
    it("validates name/timer/Inputs atomically and blocks pending text without dropping applied Inputs from output", async () => {
        const { wrapper, file, original } = await panel();
        let downloaded: string | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            expect(request.name).toBe("model07.yml");
            downloaded = await blobText(await request.getBlob());
        });
        const exportPanel = wrapper.getComponent(ModelNameExport);
        for (const box of exportPanel.findAll('input[type="checkbox"]')) await box.setValue(true);
        await button(wrapper, "Prepare native model file").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(true));
        await wrapper.get("#notes-source").setValue("1");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-notes").exists()).toBe(true));
        await wrapper.get("#draft-model-notes").setValue("Pending notes");
        await wrapper.get("#draft-model-name").setValue("InputTest");
        await wrapper.get("#draft-input-0-srcRaw-picker").setValue("Ele");
        await wrapper.get("#draft-input-0-weight").setValue("75");
        await wrapper.get("#draft-timer-0-start").setValue("");
        expect(wrapper.findComponent(ModelNameExport).exists()).toBe(true);
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
        for (const box of exportPanel.findAll('input[type="checkbox"]')) await box.setValue(true);
        const pendingExport = button(wrapper, "Prepare native model file");
        pendingExport.element.removeAttribute("disabled");
        await pendingExport.trigger("click");
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        pendingExport.element.setAttribute("disabled", "");
        await button(wrapper, "Apply Inputs to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("enter an integer");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').findAll("tbody tr")).toHaveLength(0);
        await wrapper.get("#draft-timer-0-start").setValue("90");
        await button(wrapper, "Apply name to RAM draft").trigger("click");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("expoData");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("InputTest");
        expect(wrapper.get<HTMLTextAreaElement>("#draft-model-notes").element.value).toBe("Pending notes");
        expect(wrapper.findComponent(ModelNameExport).exists()).toBe(true);
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Undo draft command").attributes("disabled")).toBeDefined();
        await button(wrapper, "Apply notes to RAM draft").trigger("click");
        for (const box of exportPanel.findAll('input[type="checkbox"]')) await box.setValue(true);
        await button(wrapper, "Prepare native model file").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(true));
        await button(wrapper, "Download native model file").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        const start = original.indexOf("expoData:");
        expect(downloaded).toBe(
            original.slice(0, start).replace('name: "Trainer"', 'name: "InputTest"') +
                original
                    .slice(start)
                    .replace('srcRaw: "Ail"', 'srcRaw: "Ele"')
                    .replace("weight: 100", "weight: 75")
                    .replace("start: 0030", "start: 90"),
        );
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        await button(wrapper, "Undo draft command").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-input-0-srcRaw").element.value).toBe("Ail");
        expect(wrapper.get<HTMLInputElement>("#draft-input-0-weight").element.value).toBe("100");
        expect(wrapper.findComponent(ModelNameExport).exists()).toBe(true);
        await button(wrapper, "Redo draft command").trigger("click");
        expect(wrapper.findComponent(ModelNameExport).exists()).toBe(true);
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        await button(wrapper, "Reset draft to original").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-input-0-weight").element.value).toBe("100");
        expect(wrapper.findComponent(ModelNameExport).exists()).toBe(true);
        expect(await blobText(file.data!)).toBe(original);
    });
    it("rejects raw forbidden sources, rates and masks without history changes or silent correction", async () => {
        const { wrapper } = await panel();
        await wrapper.get("#draft-input-0-srcRaw").setValue("I0");
        await button(wrapper, "Apply Inputs to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("outside the pinned Inputs context");
        expect(wrapper.get<HTMLInputElement>("#draft-input-0-srcRaw").element.value).toBe("I0");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').findAll("tbody tr")).toHaveLength(0);
        await wrapper.get("#draft-input-0-srcRaw").setValue("Ail");
        await wrapper.get("#draft-input-0-weight").setValue("101");
        await button(wrapper, "Apply timers to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("within +/-100");
        await wrapper.get("#draft-input-0-weight").setValue("100");
        await wrapper.get("#draft-input-0-flightModes").setValue("0000");
        await button(wrapper, "Apply Inputs to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("9 ordered binary");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').findAll("tbody tr")).toHaveLength(0);
    });
    it("requires applied text, independent review and idle state before emitting a complete Inputs collection command", async () => {
        const { wrapper } = await panel(true);
        await wrapper.get("#draft-input-0-weight").setValue("75");
        const pending = button(wrapper, "Apply reviewed model edits to collection");
        expect(pending.attributes("disabled")).toBeDefined();
        pending.element.removeAttribute("disabled");
        await pending.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await button(wrapper, "Apply Inputs to RAM draft").trigger("click");
        const commit = button(wrapper, "Apply reviewed model edits to collection");
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        expect(wrapper.text()).toContain("review the collection command");
        await wrapper.get('[aria-label="Collection model commit"] input[type="checkbox"]').setValue(true);
        await button(wrapper, "Apply reviewed model edits to collection").trigger("click");
        expect(wrapper.emitted("commit")).toEqual([
            [{ name: "Trainer", edits: [{ path: ["expoData", "0", "weight"], value: 75 }], notes: undefined }],
        ]);
        await wrapper.setProps({ busy: true });
        const busy = button(wrapper, "Apply reviewed model edits to collection");
        busy.element.removeAttribute("disabled");
        await busy.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
    });
    it("leaves unsupported/missing collections and absent fields readonly without interfering with name/timer drafts", async () => {
        const row = (channel: number) => ` -\n   mode: 3\n   chn: ${channel}\n   srcRaw: Ail\n   weight: 100\n`;
        const unsupported = "semver: 2.12.4\nheader:\n  name: Trainer\nexpoData:\n" + row(1) + row(0);
        const { wrapper } = await panel(false, unsupported);
        expect(wrapper.text()).toContain("no remapping or sorting");
        expect(wrapper.get("#draft-input-0-weight").attributes("disabled")).toBeDefined();
        await wrapper.get("#draft-model-name").setValue("NewName");
        await button(wrapper, "Apply name to RAM draft").trigger("click");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("NewName");
        expect(wrapper.findComponent(ModelNameExport).exists()).toBe(true);
        const missing =
            "semver: 2.12.4\nheader:\n  name: Trainer\nexpoData:\n -\n   mode: 3\n   chn: 0\n   srcRaw: Ail\n   weight: 100\n";
        const other = await panel(false, missing);
        expect(other.wrapper.find("#draft-input-0-offset").exists()).toBe(false);
        expect(other.wrapper.text()).toContain("offset: absent / read-only");
        await other.wrapper.setProps({ busy: true });
        expect(other.wrapper.get("#draft-input-0-weight").attributes("disabled")).toBeDefined();
    });
});
