import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import InputLineExportPanel from "../../src/features/models/InputLineExportPanel.vue";
import * as exporting from "../../src/features/models/modelInputLineExport";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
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
    const draft = createInputLineDraft(original, { profileId });
    draft.duplicate(0);
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Lines",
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
describe("reviewed same-channel structural output UI", () => {
    it("downloads the complete captured-channel projection and invalidates it on target-plan changes", async () => {
        const { props, draft, original } = await source();
        const copy = draft.state().rows[1]!.id;
        draft.moveToChannel(copy, 1);
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = new Uint8Array(await readBlobBytes(await request.getBlob()));
        });
        const wrapper = mount(InputLineExportPanel, {
            props: { ...props, plan: draft.plan(), revision: 2 },
            global,
        });
        await review(wrapper);
        await button(wrapper, "Prepare Inputs line output").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(true));
        await button(wrapper, "Download Inputs line output").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(downloaded).toEqual(draft.draftBytes());
        expect(new Uint8Array(await readBlobBytes(props.file.data!))).toEqual(original);
        draft.moveToChannel(copy, 2);
        await wrapper.setProps({ plan: draft.plan(), revision: 3 });
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
        expect(wrapper.findAll<HTMLInputElement>('input[type="checkbox"]').every((box) => !box.element.checked)).toBe(
            true,
        );
    });
    it("blocks stale workspace membership, unsupported profile and invalid filenames independently of forced buttons", async () => {
        const { props } = await source();
        const wrapper = mount(InputLineExportPanel, { props, global });
        await wrapper.setProps({ workspace: { ...props.workspace, entries: [] } });
        await review(wrapper);
        const prepare = button(wrapper, "Prepare Inputs line output");
        prepare.element.removeAttribute("disabled");
        await prepare.trigger("click");
        expect(wrapper.text()).toContain("no longer belongs");
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
        prepare.element.setAttribute("disabled", "");
        await wrapper.setProps({ workspace: props.workspace, profileId: "" });
        await review(wrapper);
        expect(button(wrapper, "Prepare Inputs line output").attributes("disabled")).toBeDefined();
        expect(wrapper.text()).toContain("Explicit Pocket");
        const file = { ...props.file, name: "model7.yml", path: "model7.yml" };
        await wrapper.setProps({ profileId, file, workspace: { ...props.workspace, entries: [file] } });
        await review(wrapper);
        expect(button(wrapper, "Prepare Inputs line output").attributes("disabled")).toBeDefined();
        expect(wrapper.text()).toContain("existing model00.yml");
    });

    it("separates source-bound prepare/download, preserves originals and blocks forced pending output", async () => {
        const { props, draft, original } = await source();
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            expect(request.name).toBe("model07.yml");
            downloaded = new Uint8Array(await readBlobBytes(await request.getBlob()));
        });
        const wrapper = mount(InputLineExportPanel, { props, global });
        expect(button(wrapper, "Prepare Inputs line output").attributes("disabled")).toBeDefined();
        await review(wrapper);
        await button(wrapper, "Prepare Inputs line output").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(true));
        expect(downloaded).toBeUndefined();
        await button(wrapper, "Download Inputs line output").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(downloaded).toEqual(draft.draftBytes());
        expect(new Uint8Array(await readBlobBytes(props.file.data!))).toEqual(original);
        expect(wrapper.text()).toContain("unconfirmed");
        await wrapper.setProps({ pending: true });
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
        await review(wrapper);
        const prepare = button(wrapper, "Prepare Inputs line output");
        prepare.element.removeAttribute("disabled");
        await prepare.trigger("click");
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
        expect(wrapper.text()).toContain("Resolve pending");
    });
    it("rejects stale source plans and invalidates a late result without releasing busy early", async () => {
        const { props } = await source();
        const stale = { ...props.plan, originalBytes: new Uint8Array(props.plan.originalBytes) };
        stale.originalBytes[0] = 0;
        const wrapper = mount(InputLineExportPanel, { props: { ...props, plan: stale }, global });
        await review(wrapper);
        await button(wrapper, "Prepare Inputs line output").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("exact captured original"));
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
        const prepared = await exporting.prepareInputLineExport(props.file, props);
        let release!: (value: exporting.PreparedInputLineExport) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(exporting, "prepareInputLineExport").mockImplementation((_file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        await wrapper.setProps({ plan: props.plan });
        await review(wrapper);
        await button(wrapper, "Prepare Inputs line output").trigger("click");
        await wrapper.setProps({ revision: 2 });
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(prepared);
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
    });
});
