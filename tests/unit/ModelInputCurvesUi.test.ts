import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelInputCurvesPanel from "../../src/features/models/ModelInputCurvesPanel.vue";
import ModelBrowser from "../../src/features/models/ModelBrowser.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import * as snapshot from "../../src/services/storage/snapshot";
import { memoryFile } from "./helpers/memoryStorage";
import { blobText } from "./helpers/recoveryStorage";

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());
const original =
    "semver: 2.12.4\nheader: {name: Trainer}\nexpoData:\n" +
    "  - {mode: 3, chn: 0, srcRaw: Ail, weight: 100, curve: {type: 1, value: 0}}\n" +
    "  - {mode: 3, chn: 1, srcRaw: Ele, weight: 100, curve: {type: 3, value: 1}}\nopaque: retained\n";
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function source() {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Curves",
        files: [memoryFile("model07.yml", [original])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing source");
    return { workspace, file, profileId: POCKET_2_12_4.id, busy: false };
}
async function panel(collectionMode = false) {
    const props = await source();
    const wrapper = mount(ModelInputCurvesPanel, { props: { ...props, collectionMode }, global });
    await vi.waitFor(() => expect(wrapper.find("#input-curve-line").exists()).toBe(true));
    return { wrapper, ...props };
}
async function choices(wrapper: VueWrapper, type = "1", value = "25") {
    await wrapper.get("#input-curve-line").setValue("0");
    await wrapper.get("#input-curve-type").setValue(type);
    await wrapper.get("#input-curve-value").setValue(value);
}
describe("exclusive RAM-only Inputs curve UI", () => {
    it("previews only an explicitly selected applied pair, never pending/custom values, and follows reversible history", async () => {
        const { wrapper, file } = await panel();
        expect(wrapper.find('[aria-label="Applied Inputs curve graph"]').exists()).toBe(false);
        await wrapper.get("#input-curve-line").setValue("0");
        expect(wrapper.get('[aria-label="Applied curve preview pair"]').text()).toContain("Expo; value 0");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        await wrapper.get("#input-curve-type").setValue("1");
        await wrapper.get("#input-curve-value").setValue("25");
        expect(wrapper.get('[aria-label="Applied curve preview pair"]').text()).toContain("Expo; value 0");
        expect(wrapper.text()).toContain("pending curve text is not plotted");
        await wrapper.get("#input-curve-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs curve pair to RAM").trigger("click");
        expect(wrapper.get('[aria-label="Applied curve preview pair"]').text()).toContain("Expo; value 25");
        await button(wrapper, "Undo Inputs curve edit").trigger("click");
        expect(wrapper.get('[aria-label="Applied curve preview pair"]').text()).toContain("Expo; value 0");
        await button(wrapper, "Redo Inputs curve edit").trigger("click");
        expect(wrapper.get('[aria-label="Applied curve preview pair"]').text()).toContain("Expo; value 25");
        await button(wrapper, "Reset Inputs curves to original").trigger("click");
        expect(wrapper.find('[aria-label="Applied Inputs curve graph"]').exists()).toBe(false);
        const custom = wrapper.get<HTMLSelectElement>("#input-curve-line").element.options[2]!;
        custom.disabled = false;
        await wrapper.get("#input-curve-line").setValue("1");
        expect(wrapper.find('[aria-label="Applied Inputs curve graph"]').exists()).toBe(false);
        expect(wrapper.get('[aria-label="RAM Inputs curve parameters"]').text()).toContain("Read-only");
        expect(await blobText(file.data!)).toBe(original);
    });
    it("requires explicit pairs/review, clears value on type change, and separately reviews complete source-bound output", async () => {
        const { wrapper, file } = await panel();
        expect(wrapper.get<HTMLSelectElement>("#input-curve-line").element.value).toBe("");
        expect(wrapper.get('[aria-label="RAM Inputs curve parameters"]').text()).toContain("Read-only");
        await choices(wrapper);
        expect(wrapper.get("#input-curve-line").attributes("disabled")).toBeDefined();
        const apply = button(wrapper, "Apply reviewed Inputs curve pair to RAM");
        apply.element.removeAttribute("disabled");
        await apply.trigger("click");
        expect(wrapper.get('[aria-label="Inputs curve draft state"]').text()).toContain("undo 0");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        await wrapper.get("#input-curve-reviewed").setValue(true);
        await wrapper.get("#input-curve-type").setValue("2");
        expect(wrapper.get<HTMLSelectElement>("#input-curve-value").element.value).toBe("");
        expect(wrapper.get<HTMLInputElement>("#input-curve-reviewed").element.checked).toBe(false);
        await wrapper.get("#input-curve-value").setValue("3");
        await wrapper.get("#input-curve-reviewed").setValue(true);
        await apply.trigger("click");
        expect(wrapper.get('[aria-label="RAM Inputs curve parameters"]').text()).toContain("2 / 3");
        expect(wrapper.get('[aria-label="Inputs curve draft state"]').text()).toContain("undo 1");
        expect(wrapper.get('[aria-label="Inputs curve qualification gate"]').text()).toContain("remain disabled");
        expect(wrapper.find('[aria-label="Reviewed Inputs curve output"]').exists()).toBe(true);
        expect(
            wrapper
                .findAll("button")
                .some((item) =>
                    /Prepare native|Prepare Inputs line|Apply reviewed Inputs curves to collection/.test(item.text()),
                ),
        ).toBe(false);
        expect(wrapper.emitted("commit")).toBeUndefined();
        expect(await blobText(file.data!)).toBe(original);
    });
    it("requires a separate idle/pending-free collection review and emits only the complete source-bound plan", async () => {
        const { wrapper, file } = await panel(true);
        expect(wrapper.find('[aria-label="Reviewed Inputs curve output"]').exists()).toBe(false);
        await choices(wrapper);
        const commit = button(wrapper, "Apply reviewed Inputs curves to collection");
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#input-curve-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs curve pair to RAM").trigger("click");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#collection-curves-reviewed").setValue(true);
        await commit.trigger("click");
        expect(wrapper.emitted("commit")?.[0]?.[0]).toMatchObject({
            plan: { changes: [{ index: 0, type: 1, value: 25 }] },
        });
        await wrapper.get("#input-curve-type").setValue("2");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
        await button(wrapper, "Discard pending Inputs curve text").trigger("click");
        await wrapper.get("#collection-curves-reviewed").setValue(true);
        await wrapper.setProps({ busy: true });
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
        expect(await blobText(file.data!)).toBe(original);
    });
    it("rejects invalid and forced busy actions and preserves pending/history/reset guards", async () => {
        const { wrapper } = await panel();
        await choices(wrapper, "1", "101");
        await wrapper.get("#input-curve-reviewed").setValue(true);
        const apply = button(wrapper, "Apply reviewed Inputs curve pair to RAM");
        await apply.trigger("click");
        expect(wrapper.text()).toContain("-100..100");
        expect(wrapper.get('[aria-label="Inputs curve draft state"]').text()).toContain("undo 0");
        await wrapper.get("#input-curve-value").setValue("25");
        await wrapper.get("#input-curve-reviewed").setValue(true);
        await wrapper.setProps({ busy: true });
        apply.element.removeAttribute("disabled");
        await apply.trigger("click");
        expect(wrapper.get('[aria-label="Inputs curve draft state"]').text()).toContain("undo 0");
        await wrapper.setProps({ busy: false });
        await apply.trigger("click");
        await wrapper.get("#input-curve-type").setValue("0");
        const undo = button(wrapper, "Undo Inputs curve edit");
        undo.element.removeAttribute("disabled");
        await undo.trigger("click");
        expect(wrapper.text()).toContain("Resolve pending");
        expect(wrapper.get('[aria-label="Inputs curve draft state"]').text()).toContain("undo 1");
        await button(wrapper, "Discard pending Inputs curve text").trigger("click");
        await undo.trigger("click");
        expect(wrapper.get('[aria-label="Inputs curve draft state"]').text()).toContain("Clean RAM");
        await button(wrapper, "Redo Inputs curve edit").trigger("click");
        expect(wrapper.get('[aria-label="Inputs curve draft state"]').text()).toContain("Unsaved RAM");
        await button(wrapper, "Reset Inputs curves to original").trigger("click");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
    });
    it("cancels stale reads and never publishes a late result into an unsupported context", async () => {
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
        const wrapper = mount(ModelInputCurvesPanel, { props, global });
        await wrapper.setProps({ profileId: "" });
        await vi.waitFor(() => expect(wrapper.text()).toContain("explicitly qualified Pocket"));
        expect(signal?.aborted).toBe(true);
        release(new TextEncoder().encode(original).buffer);
        await flushPromises();
        expect(wrapper.find("#input-curve-line").exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        wrapper.unmount();
        expect(wrapper.emitted("guard")?.at(-1)).toEqual([undefined]);
    });
    it("handles explicit cancellation and foreign/incomplete captured files without publishing a draft", async () => {
        const props = await source();
        vi.spyOn(snapshot, "readBlobBytes").mockImplementation(
            (_blob, signal) =>
                new Promise((_resolve, reject) =>
                    signal?.addEventListener("abort", () => reject(new Error("cancelled"))),
                ),
        );
        const wrapper = mount(ModelInputCurvesPanel, { props, global });
        await button(wrapper, "Cancel Inputs curve preparation").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("preparation cancelled"));
        expect(wrapper.find("#input-curve-line").exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        await wrapper.setProps({ file: { ...props.file, size: props.file.data!.size + 1 } });
        await vi.waitFor(() => expect(wrapper.text()).toContain("Complete, unambiguous"));
        expect(wrapper.find("#input-curve-line").exists()).toBe(false);
    });
    it("keeps browser modes exclusive and requires parent discard review for pending/profile/close transitions", async () => {
        const { workspace } = await source();
        const wrapper = mount(ModelBrowser, { props: { workspace, busy: false }, global });
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(wrapper.get("#model-profile").attributes("disabled")).toBeUndefined());
        await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Start RAM-only Inputs curve draft"));
        await button(wrapper, "Start RAM-only Inputs curve draft").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#input-curve-line").exists()).toBe(true));
        expect(wrapper.find('[aria-label="RAM Inputs line draft"]').exists()).toBe(false);
        expect(wrapper.find('[aria-label="RAM model draft"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain("Start RAM-only model draft");
        await choices(wrapper);
        await wrapper.get("#model-profile").setValue("");
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toBe("change the model format context");
        expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe(POCKET_2_12_4.id);
        await button(wrapper, "Close Inputs curve draft").trigger("click");
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toBe("close the RAM Inputs curve draft");
        const action = wrapper.emitted("requestDiscard")?.at(-1)?.[1];
        if (typeof action !== "function") throw new Error("Missing discard action");
        action();
        await flushPromises();
        expect(wrapper.find("#input-curve-line").exists()).toBe(false);
        expect(wrapper.text()).toContain("Start RAM-only model draft");
    });
});
