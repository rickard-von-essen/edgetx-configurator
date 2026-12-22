import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelMixWorkbenchPanel from "../../src/features/models/ModelMixWorkbenchPanel.vue";
import ModelBrowser from "../../src/features/models/ModelBrowser.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import * as snapshot from "../../src/services/storage/snapshot";
import { memoryFile } from "./helpers/memoryStorage";
import { blobText } from "./helpers/recoveryStorage";

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());
const original =
    "semver: 2.12.4\nheader: {name: Trainer}\nmixData:\n" +
    "  - destCh: 0\n    srcRaw: I0\n    weight: 100\n    mltpx: ADD\n    carryTrim: 0\n    delayPrec: 0\n    delayUp: 17\n    delayDown: 250\n    speedPrec: 1\n    speedUp: 23\n    speedDown: 0\n    name: captured\nopaque: retained\n";
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function source(text = original) {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Mixes",
        files: [memoryFile("model07.yml", [text])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing source");
    return { workspace, file, profileId: POCKET_2_12_4.id, busy: false };
}
async function panel(text = original) {
    const props = await source(text);
    const wrapper = mount(ModelMixWorkbenchPanel, { props, global });
    await vi.waitFor(() => expect(wrapper.find("#mix-workbench-line").exists()).toBe(true));
    return { wrapper, ...props };
}
async function apply(wrapper: VueWrapper) {
    await wrapper.get("#mix-workbench-reviewed").setValue(true);
    await button(wrapper, "Apply reviewed Mixes RAM command").trigger("click");
}
describe("guarded source-bound Mixes workbench UI", () => {
    it("requires explicit complete timing/trim commands and review, shows exact units and separately gates output", async () => {
        const { wrapper, file } = await panel();
        expect(wrapper.get<HTMLSelectElement>("#mix-workbench-line").element.value).toBe("");
        await wrapper.get("#mix-workbench-line").setValue("0");
        await wrapper.get("#mix-workbench-command").setValue("delay");
        expect(wrapper.get<HTMLInputElement>("#mix-workbench-up").element.value).toBe("");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        await apply(wrapper);
        expect(wrapper.get('[role="alert"]').text()).toContain("explicit integer");
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("undo 0");
        await wrapper.get("#mix-workbench-precision").setValue("1");
        await wrapper.get("#mix-workbench-up").setValue("250");
        await wrapper.get("#mix-workbench-down").setValue("1");
        expect(wrapper.get<HTMLInputElement>("#mix-workbench-reviewed").element.checked).toBe(false);
        expect(wrapper.get('[aria-label="Mixes timing seconds"]').text()).toContain("up 2.50 s, down 0.01 s");
        const applyButton = button(wrapper, "Apply reviewed Mixes RAM command");
        applyButton.element.removeAttribute("disabled");
        await applyButton.trigger("click");
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("undo 0");
        await apply(wrapper);
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("undo 1");
        expect(wrapper.get('[aria-label="Ordered Mixes workbench inventory"]').text()).toContain("delayPrec: 1");
        await wrapper.get("#mix-workbench-command").setValue("trim");
        await wrapper.get("#mix-workbench-trim").setValue("1");
        await apply(wrapper);
        expect(wrapper.get('[aria-label="Ordered Mixes workbench inventory"]').text()).toContain("Trim: No");
        expect(wrapper.find('[aria-label="Reviewed Mixes workbench output"]').exists()).toBe(true);
        expect(button(wrapper, "Prepare Mixes workbench output").attributes("disabled")).toBeDefined();
        expect(wrapper.findAll("button").some((item) => /Download Mixes workbench/.test(item.text()))).toBe(false);
        expect(wrapper.emitted("commit")).toBeUndefined();
        expect(await blobText(file.data!)).toBe(original);
    });
    it("reviews explicit channel targets, deletion and order commands and resets byte-preserving history", async () => {
        const { wrapper } = await panel();
        await wrapper.get("#mix-workbench-line").setValue("0");
        await wrapper.get("#mix-workbench-command").setValue("copy-channel");
        expect(wrapper.get<HTMLSelectElement>("#mix-workbench-channel").element.value).toBe("");
        await apply(wrapper);
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("1/64 lines");
        await wrapper.get("#mix-workbench-channel").setValue("31");
        await apply(wrapper);
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("2/64 lines");
        expect(wrapper.get('[aria-label="Ordered Mixes workbench inventory"]').text()).toContain("CH32");
        await wrapper.get("#mix-workbench-line").setValue("1");
        await wrapper.get("#mix-workbench-command").setValue("delete");
        expect(wrapper.get('[aria-label="Mixes command review"]').text()).toContain("last line");
        await apply(wrapper);
        expect(wrapper.get<HTMLSelectElement>("#mix-workbench-line").element.value).toBe("");
        await button(wrapper, "Undo Mixes workbench").trigger("click");
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("2/64 lines");
        await button(wrapper, "Redo Mixes workbench").trigger("click");
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("1/64 lines");
        await button(wrapper, "Reset Mixes workbench to original").trigger("click");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("undo 0");
    });
    it("blocks forced pending selection/history and busy actions, keeps failed text and redo, and releases close through the parent", async () => {
        const { wrapper } = await panel();
        await wrapper.get("#mix-workbench-line").setValue("0");
        await wrapper.get("#mix-workbench-command").setValue("duplicate");
        await apply(wrapper);
        await button(wrapper, "Undo Mixes workbench").trigger("click");
        await wrapper.get("#mix-workbench-command").setValue("speed");
        await wrapper.get("#mix-workbench-precision").setValue("1");
        await wrapper.get("#mix-workbench-up").setValue("251");
        await wrapper.get("#mix-workbench-down").setValue("0");
        await apply(wrapper);
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("redo 1");
        const line = wrapper.get("#mix-workbench-line");
        line.element.removeAttribute("disabled");
        await line.setValue("");
        expect(wrapper.get<HTMLSelectElement>("#mix-workbench-line").element.value).toBe("0");
        const redo = button(wrapper, "Redo Mixes workbench");
        redo.element.removeAttribute("disabled");
        await redo.trigger("click");
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("redo 1");
        await wrapper.setProps({ busy: true });
        for (const name of [
            "Apply reviewed Mixes RAM command",
            "Clear pending Mixes command",
            "Reset Mixes workbench to original",
            "Close Mixes workbench",
        ]) {
            const action = button(wrapper, name);
            action.element.removeAttribute("disabled");
            await action.trigger("click");
        }
        expect(wrapper.emitted("requestDiscard")).toBeUndefined();
        expect(wrapper.get<HTMLInputElement>("#mix-workbench-up").element.value).toBe("251");
        await wrapper.setProps({ busy: false });
        await button(wrapper, "Close Mixes workbench").trigger("click");
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toContain("close the RAM");
        await button(wrapper, "Clear pending Mixes command").trigger("click");
        await redo.trigger("click");
        expect(wrapper.get('[aria-label="Mixes workbench state"]').text()).toContain("2/64 lines");
    });
    it("keeps unsupported groups read-only and rejects stale source/profile reads, foreign captures and cancellation", async () => {
        const { wrapper } = await panel(
            original.replace("carryTrim: 0", "carryTrim: 2").replace("delayUp: 17", "delayUp: 251"),
        );
        await wrapper.get("#mix-workbench-line").setValue("0");
        expect(wrapper.get('option[value="trim"]').attributes("disabled")).toBeDefined();
        expect(wrapper.get('option[value="delay"]').attributes("disabled")).toBeDefined();
        const props = await source();
        const read = snapshot.readBlobBytes;
        let release!: (value: ArrayBuffer) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(snapshot, "readBlobBytes")
            .mockImplementationOnce((_blob, abort) => {
                signal = abort;
                return new Promise((resolve) => {
                    release = resolve;
                });
            })
            .mockImplementation(read);
        const stale = mount(ModelMixWorkbenchPanel, { props, global });
        await stale.setProps({ profileId: "" });
        await vi.waitFor(() => expect(stale.text()).toContain("Explicit Pocket"));
        expect(signal?.aborted).toBe(true);
        release(new TextEncoder().encode(original).buffer);
        await flushPromises();
        expect(stale.find("#mix-workbench-line").exists()).toBe(false);
        await stale.setProps({ profileId: props.profileId, file: { ...props.file } });
        await vi.waitFor(() => expect(stale.text()).toContain("Complete, unambiguous"));
        stale.unmount();
        expect(stale.emitted("guard")?.at(-1)).toEqual([undefined]);
        expect(stale.emitted("busy")?.at(-1)).toEqual([false]);
        vi.mocked(snapshot.readBlobBytes).mockImplementation(
            (_blob, abort) =>
                new Promise((_resolve, reject) => {
                    abort?.addEventListener("abort", () => reject(new Error("cancelled")));
                }),
        );
        const cancelled = mount(ModelMixWorkbenchPanel, { props, global });
        await button(cancelled, "Cancel Mixes workbench preparation").trigger("click");
        await vi.waitFor(() => expect(cancelled.text()).toContain("preparation cancelled"));
        expect(cancelled.find("#mix-workbench-line").exists()).toBe(false);
    });
    it("uses an exclusive browser mode and preserves parent profile/root discard guards for pending commands", async () => {
        const { workspace } = await source();
        const wrapper = mount(ModelBrowser, { props: { workspace, busy: false }, global });
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(wrapper.get("#model-profile").attributes("disabled")).toBeUndefined());
        await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Start RAM Mixes workbench"));
        await button(wrapper, "Start RAM Mixes workbench").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#mix-workbench-line").exists()).toBe(true));
        expect(wrapper.find("#mix-line").exists()).toBe(false);
        expect(wrapper.find("#draft-model-name").exists()).toBe(false);
        await wrapper.get("#mix-workbench-line").setValue("0");
        await wrapper.get("#mix-workbench-command").setValue("delete");
        await wrapper.get("#model-profile").setValue("");
        expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe(POCKET_2_12_4.id);
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toContain("model format context");
        const action = wrapper.emitted("requestDiscard")?.at(-1)?.[1];
        if (typeof action !== "function") throw new Error("Missing discard action");
        action();
        await flushPromises();
        expect(wrapper.find("#mix-workbench-line").exists()).toBe(false);
        expect(wrapper.emitted("draftGuard")?.at(-1)).toEqual([undefined]);
    });
    it("hides standalone output in collection mode and requires a complete independent idle plan review", async () => {
        const props = await source();
        const wrapper = mount(ModelMixWorkbenchPanel, { props: { ...props, collectionMode: true }, global });
        await vi.waitFor(() => expect(wrapper.find("#mix-workbench-line").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Mixes workbench output"]').exists()).toBe(false);
        await wrapper.get("#mix-workbench-line").setValue("0");
        await wrapper.get("#mix-workbench-command").setValue("copy-channel");
        await wrapper.get("#mix-workbench-channel").setValue("31");
        await apply(wrapper);
        const commit = button(wrapper, "Apply reviewed Mixes workbench to collection");
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#collection-mix-workbench-reviewed").setValue(true);
        await commit.trigger("click");
        expect(wrapper.emitted("commit")?.[0]?.[0]).toMatchObject({
            plan: {
                lines: [
                    { originIndex: 0, channel: 0 },
                    { originIndex: 0, channel: 31 },
                ],
            },
        });
        await wrapper.get("#mix-workbench-command").setValue("delete");
        expect(wrapper.get<HTMLInputElement>("#collection-mix-workbench-reviewed").element.checked).toBe(false);
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
        await button(wrapper, "Clear pending Mixes command").trigger("click");
        await wrapper.get("#collection-mix-workbench-reviewed").setValue(true);
        await wrapper.setProps({ busy: true });
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
    });
});
