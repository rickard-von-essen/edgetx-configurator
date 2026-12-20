import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import InputInsertionExportPanel from "../../src/features/models/InputInsertionExportPanel.vue";
import * as exporting from "../../src/features/models/modelInputInsertionExport";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { memoryFile } from "./helpers/memoryStorage";
import * as browser from "../../src/services/storage/browser";
import { readBlobBytes } from "../../src/services/storage/snapshot";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const profileId = POCKET_2_12_4.id;
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function source() {
    const original = modelApplyFixtureBytes("MODELS/model07.yml");
    const draft = createInputInsertionDraft(original, { profileId });
    draft.append(3, "Ail");
    draft.append(0, "Ele");
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Insertions",
        files: [memoryFile("model07.yml", [original])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing source");
    return {
        props: { workspace, file, profileId, plan: draft.plan(), revision: 2, pending: false, busy: false },
        draft,
        original,
    };
}
async function review(wrapper: VueWrapper) {
    for (const box of wrapper.findAll('input[type="checkbox"]')) await box.setValue(true);
}
describe("independently reviewed complete insertion output", () => {
    it("prepares every insertion before download and invalidates pending/plan reviews without changing originals", async () => {
        const { props, draft, original } = await source();
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browser, "downloadOriginal")
            .mockRejectedValueOnce(new Error("Download failed"))
            .mockImplementation(async (request) => {
                downloaded = new Uint8Array(await readBlobBytes(await request.getBlob()));
            });
        const wrapper = mount(InputInsertionExportPanel, { props, global });
        expect(button(wrapper, "Prepare Inputs insertion output").attributes("disabled")).toBeDefined();
        await review(wrapper);
        await button(wrapper, "Prepare Inputs insertion output").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Prepared Inputs insertion output"]').exists()).toBe(true),
        );
        expect(downloaded).toBeUndefined();
        await button(wrapper, "Download Inputs insertion output").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Download failed"));
        await button(wrapper, "Download Inputs insertion output").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!)).toEqual(Array.from(draft.draftBytes()));
        expect(Array.from(new Uint8Array(await readBlobBytes(props.file.data!)))).toEqual(Array.from(original));
        expect(wrapper.text()).toContain("unconfirmed");
        expect(wrapper.text()).not.toContain("Download failed");
        draft.append(0, "Thr");
        await wrapper.setProps({ plan: draft.plan(), revision: 3 });
        expect(wrapper.find('[aria-label="Prepared Inputs insertion output"]').exists()).toBe(false);
        expect(wrapper.findAll<HTMLInputElement>('input[type="checkbox"]').every((box) => !box.element.checked)).toBe(
            true,
        );
        await wrapper.setProps({ pending: true });
        await review(wrapper);
        const prepare = button(wrapper, "Prepare Inputs insertion output");
        prepare.element.removeAttribute("disabled");
        await prepare.trigger("click");
        expect(wrapper.text()).toContain("Resolve pending");
        expect(wrapper.find('[aria-label="Prepared Inputs insertion output"]').exists()).toBe(false);
    });
    it("rejects forced busy/membership/profile/filename actions independently of disabled DOM", async () => {
        const { props } = await source();
        const wrapper = mount(InputInsertionExportPanel, { props, global });
        for (const change of [
            { busy: true },
            { busy: false, workspace: { ...props.workspace, entries: [] } },
            { workspace: props.workspace, profileId: "" },
        ]) {
            await wrapper.setProps(change);
            await review(wrapper);
            const prepare = button(wrapper, "Prepare Inputs insertion output");
            prepare.element.removeAttribute("disabled");
            await prepare.trigger("click");
            expect(wrapper.find('[aria-label="Prepared Inputs insertion output"]').exists()).toBe(false);
            prepare.element.setAttribute("disabled", "");
        }
        const file = { ...props.file, name: "model7.yml", path: "model7.yml" };
        await wrapper.setProps({ profileId, file, workspace: { ...props.workspace, entries: [file] } });
        await review(wrapper);
        expect(button(wrapper, "Prepare Inputs insertion output").attributes("disabled")).toBeDefined();
        expect(wrapper.text()).toContain("existing model00.yml");
    });
    it("rejects stale certificates and cannot publish a cancelled late result or release busy early", async () => {
        const { props } = await source();
        const stale = { ...props.plan, originalBytes: new Uint8Array(props.plan.originalBytes) };
        stale.originalBytes[0] = 0;
        const wrapper = mount(InputInsertionExportPanel, { props: { ...props, plan: stale }, global });
        await review(wrapper);
        await button(wrapper, "Prepare Inputs insertion output").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("exact captured original"));
        const prepared = await exporting.prepareInputInsertionExport(props.file, props);
        let release!: (value: exporting.PreparedInputInsertionExport) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(exporting, "prepareInputInsertionExport").mockImplementation((_file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        await wrapper.setProps({ plan: props.plan });
        await review(wrapper);
        await button(wrapper, "Prepare Inputs insertion output").trigger("click");
        await button(wrapper, "Cancel Inputs insertion output").trigger("click");
        expect(signal?.aborted).toBe(true);
        await wrapper.setProps({ revision: 3 });
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(prepared);
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
        expect(wrapper.find('[aria-label="Prepared Inputs insertion output"]').exists()).toBe(false);
    });
});
