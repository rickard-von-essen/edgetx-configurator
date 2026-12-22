import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import MixExportPanel from "../../src/features/models/MixExportPanel.vue";
import * as exporting from "../../src/features/models/modelMixExport";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";
import * as workbenchExporting from "../../src/features/models/modelMixWorkbenchExport";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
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
const profileId = "pocket-elrs-2.12.4";
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function source() {
    const original = modelApplyFixtureBytes("MODELS/model07.yml");
    const draft = createMixDraft(original, { profileId });
    draft.apply([
        { path: ["mixData", 0, "weight"], value: 75 },
        { path: ["mixData", 1, "mltpx"], value: "MUL" },
    ]);
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Mixes",
        files: [memoryFile("model07.yml", [original])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing source");
    return {
        props: { workspace, file, profileId, plan: draft.plan(), revision: 1, pending: false, busy: false },
        draft,
        original,
    };
}
async function review(wrapper: VueWrapper) {
    for (const box of wrapper.findAll('input[type="checkbox"]')) await box.setValue(true);
}
describe("independently reviewed complete Mixes output", () => {
    it("reviews complete workbench origins and values, downloads exact RAM bytes and invalidates pending or changed plans", async () => {
        const { props, original } = await source();
        const draft = createMixWorkbench(original, { profileId });
        draft.setTrim(0, 1);
        draft.duplicate(0);
        draft.assign(4, 31, "move");
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = new Uint8Array(await readBlobBytes(await request.getBlob()));
        });
        const wrapper = mount(MixExportPanel, { props: { ...props, plan: draft.plan() }, global });
        expect(wrapper.get('[aria-label="Complete Mixes workbench output plan"]').findAll("tbody tr")).toHaveLength(5);
        expect(wrapper.text()).toContain('"channel":31');
        await review(wrapper);
        await button(wrapper, "Prepare Mixes workbench output").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Prepared Mixes workbench output"]').exists()).toBe(true),
        );
        await button(wrapper, "Download Mixes workbench output").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!)).toEqual(Array.from(draft.draftBytes()));
        await wrapper.setProps({ pending: true });
        expect(wrapper.find('[aria-label="Prepared Mixes workbench output"]').exists()).toBe(false);
        await review(wrapper);
        const prepare = button(wrapper, "Prepare Mixes workbench output");
        prepare.element.removeAttribute("disabled");
        await prepare.trigger("click");
        expect(wrapper.find('[aria-label="Prepared Mixes workbench output"]').exists()).toBe(false);
        await wrapper.setProps({ pending: false });
        for (const row of draft.state().rows) draft.remove(row.id);
        await wrapper.setProps({ plan: draft.plan(), revision: 2 });
        expect(wrapper.text()).toContain("Complete deletion plan");
        await review(wrapper);
        await prepare.trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Prepared Mixes workbench output"]').exists()).toBe(true),
        );
    });
    it("cancels stale and unmounted workbench output without releasing busy early or publishing bytes", async () => {
        const { props, original } = await source();
        const plan = createMixWorkbench(original, { profileId }).plan();
        const prepared = await workbenchExporting.prepareMixWorkbenchExport(props.file, { profileId, plan });
        let release!: (value: typeof prepared) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(workbenchExporting, "prepareMixWorkbenchExport").mockImplementation((_file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        const wrapper = mount(MixExportPanel, { props: { ...props, plan }, global });
        await review(wrapper);
        await button(wrapper, "Prepare Mixes workbench output").trigger("click");
        await wrapper.setProps({ revision: 2 });
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(prepared);
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
        expect(wrapper.find('[aria-label="Prepared Mixes workbench output"]').exists()).toBe(false);
        await review(wrapper);
        await button(wrapper, "Prepare Mixes workbench output").trigger("click");
        wrapper.unmount();
        release(prepared);
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
    });
    it("reviews every applied field prepares before downloading and invalidates on pending plan source profile and revision changes", async () => {
        const { props, draft, original } = await source();
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = new Uint8Array(await readBlobBytes(await request.getBlob()));
        });
        const wrapper = mount(MixExportPanel, { props, global });
        expect(wrapper.get('[aria-label="Complete Mixes output plan"]').findAll("tbody tr")).toHaveLength(2);
        expect(button(wrapper, "Prepare Mixes output").attributes("disabled")).toBeDefined();
        await review(wrapper);
        await button(wrapper, "Prepare Mixes output").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared Mixes output"]').exists()).toBe(true));
        expect(downloaded).toBeUndefined();
        await button(wrapper, "Download Mixes output").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!)).toEqual(Array.from(draft.draftBytes()));
        expect(Array.from(new Uint8Array(await readBlobBytes(props.file.data!)))).toEqual(Array.from(original));
        expect(wrapper.text()).toContain("unconfirmed");
        draft.apply([{ path: ["mixData", 0, "offset"], value: -12 }]);
        await wrapper.setProps({ plan: draft.plan(), revision: 2 });
        expect(wrapper.find('[aria-label="Prepared Mixes output"]').exists()).toBe(false);
        expect(wrapper.findAll<HTMLInputElement>('input[type="checkbox"]').every((box) => !box.element.checked)).toBe(
            true,
        );
        await wrapper.setProps({ pending: true });
        await review(wrapper);
        const prepare = button(wrapper, "Prepare Mixes output");
        prepare.element.removeAttribute("disabled");
        await prepare.trigger("click");
        expect(wrapper.text()).toContain("Resolve pending");
        expect(wrapper.find('[aria-label="Prepared Mixes output"]').exists()).toBe(false);
    });
    it("guards forced busy membership profile filename and stale certificate actions independently of DOM disabled state", async () => {
        const { props } = await source();
        const wrapper = mount(MixExportPanel, { props, global });
        for (const change of [
            { busy: true },
            { busy: false, workspace: { ...props.workspace, entries: [] } },
            { workspace: props.workspace, profileId: "" },
        ]) {
            await wrapper.setProps(change);
            await review(wrapper);
            const prepare = button(wrapper, "Prepare Mixes output");
            prepare.element.removeAttribute("disabled");
            await prepare.trigger("click");
            expect(wrapper.find('[aria-label="Prepared Mixes output"]').exists()).toBe(false);
        }
        const file = { ...props.file, name: "model7.yml", path: "model7.yml" };
        await wrapper.setProps({ profileId, file, workspace: { ...props.workspace, entries: [file] } });
        await review(wrapper);
        expect(wrapper.text()).toContain("existing model00.yml");
        const stale = { ...props.plan, originalBytes: new Uint8Array(props.plan.originalBytes) };
        stale.originalBytes[0] = 0;
        wrapper.unmount();
        const staleWrapper = mount(MixExportPanel, { props: { ...props, plan: stale }, global });
        await review(staleWrapper);
        await button(staleWrapper, "Prepare Mixes output").trigger("click");
        await vi.waitFor(() => expect(staleWrapper.text()).toContain("exact captured original"));
    });
    it("never publishes cancelled stale or unmounted work and keeps shared busy until preparation settles", async () => {
        const { props } = await source();
        const prepared = await exporting.prepareMixExport(props.file, props);
        let release!: (value: exporting.PreparedMixExport) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(exporting, "prepareMixExport").mockImplementation((_file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        const wrapper = mount(MixExportPanel, { props, global });
        await review(wrapper);
        await button(wrapper, "Prepare Mixes output").trigger("click");
        await wrapper.setProps({ revision: 2 });
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(prepared);
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
        expect(wrapper.find('[aria-label="Prepared Mixes output"]').exists()).toBe(false);
        await review(wrapper);
        await button(wrapper, "Prepare Mixes output").trigger("click");
        await button(wrapper, "Cancel Mixes output").trigger("click");
        expect(signal?.aborted).toBe(true);
        wrapper.unmount();
        release(prepared);
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
    });
    it("reports download failure without clearing the prepared source-bound result and permits a reviewed retry", async () => {
        const { props } = await source();
        const download = vi
            .spyOn(browser, "downloadOriginal")
            .mockRejectedValueOnce(new Error("Download failed"))
            .mockResolvedValue(undefined);
        const wrapper = mount(MixExportPanel, { props, global });
        await review(wrapper);
        await button(wrapper, "Prepare Mixes output").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared Mixes output"]').exists()).toBe(true));
        await button(wrapper, "Download Mixes output").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Download failed"));
        expect(wrapper.find('[aria-label="Prepared Mixes output"]').exists()).toBe(true);
        await button(wrapper, "Download Mixes output").trigger("click");
        expect(download).toHaveBeenCalledTimes(2);
    });
});
