import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import InputCurveExportPanel from "../../src/features/models/InputCurveExportPanel.vue";
import * as exporting from "../../src/features/models/modelInputCurveExport";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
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
    const draft = createInputCurveDraft(original, { profileId });
    draft.set(0, { type: 2, value: 3 });
    draft.set(1, { type: 0, value: -30 });
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Curves",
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
describe("independently reviewed source-bound curve output", () => {
    it("prepares before download, includes every curve change, retains originals and invalidates pending/plan reviews", async () => {
        const { props, draft, original } = await source();
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = new Uint8Array(await readBlobBytes(await request.getBlob()));
        });
        const wrapper = mount(InputCurveExportPanel, { props, global });
        expect(button(wrapper, "Prepare Inputs curve output").attributes("disabled")).toBeDefined();
        await review(wrapper);
        await button(wrapper, "Prepare Inputs curve output").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared Inputs curve output"]').exists()).toBe(true));
        expect(downloaded).toBeUndefined();
        await button(wrapper, "Download Inputs curve output").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!)).toEqual(Array.from(draft.draftBytes()));
        expect(Array.from(new Uint8Array(await readBlobBytes(props.file.data!)))).toEqual(Array.from(original));
        expect(wrapper.text()).toContain("unconfirmed");
        draft.set(0, { type: 1, value: 25 });
        await wrapper.setProps({ plan: draft.plan(), revision: 3 });
        expect(wrapper.find('[aria-label="Prepared Inputs curve output"]').exists()).toBe(false);
        expect(wrapper.findAll<HTMLInputElement>('input[type="checkbox"]').every((box) => !box.element.checked)).toBe(
            true,
        );
        await wrapper.setProps({ pending: true });
        await review(wrapper);
        const prepare = button(wrapper, "Prepare Inputs curve output");
        prepare.element.removeAttribute("disabled");
        await prepare.trigger("click");
        expect(wrapper.text()).toContain("Resolve pending");
        expect(wrapper.find('[aria-label="Prepared Inputs curve output"]').exists()).toBe(false);
    });
    it("rejects forced busy/membership/profile/filename actions independently of disabled DOM", async () => {
        const { props } = await source();
        const wrapper = mount(InputCurveExportPanel, { props, global });
        for (const change of [
            { busy: true },
            { busy: false, workspace: { ...props.workspace, entries: [] } },
            { workspace: props.workspace, profileId: "" },
        ]) {
            await wrapper.setProps(change);
            await review(wrapper);
            const prepare = button(wrapper, "Prepare Inputs curve output");
            prepare.element.removeAttribute("disabled");
            await prepare.trigger("click");
            expect(wrapper.find('[aria-label="Prepared Inputs curve output"]').exists()).toBe(false);
            prepare.element.setAttribute("disabled", "");
        }
        const file = { ...props.file, name: "model7.yml", path: "model7.yml" };
        await wrapper.setProps({ profileId, file, workspace: { ...props.workspace, entries: [file] } });
        await review(wrapper);
        expect(button(wrapper, "Prepare Inputs curve output").attributes("disabled")).toBeDefined();
        expect(wrapper.text()).toContain("existing model00.yml");
    });
    it("rejects stale certificates and cannot publish a late cancelled result or release busy early", async () => {
        const { props } = await source();
        const stale = { ...props.plan, originalBytes: new Uint8Array(props.plan.originalBytes) };
        stale.originalBytes[0] = 0;
        const wrapper = mount(InputCurveExportPanel, { props: { ...props, plan: stale }, global });
        await review(wrapper);
        await button(wrapper, "Prepare Inputs curve output").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("exact captured original"));
        const prepared = await exporting.prepareInputCurveExport(props.file, props);
        let release!: (value: exporting.PreparedInputCurveExport) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(exporting, "prepareInputCurveExport").mockImplementation((_file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        await wrapper.setProps({ plan: props.plan });
        await review(wrapper);
        await button(wrapper, "Prepare Inputs curve output").trigger("click");
        await wrapper.setProps({ revision: 3 });
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(prepared);
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
        expect(wrapper.find('[aria-label="Prepared Inputs curve output"]').exists()).toBe(false);
    });
});
