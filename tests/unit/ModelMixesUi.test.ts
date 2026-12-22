import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelMixesPanel from "../../src/features/models/ModelMixesPanel.vue";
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
    "  - {destCh: 3, srcRaw: I0, weight: 100, offset: 0, swtch: NONE, flightModes: 000000000, mltpx: ADD, carryTrim: 2, speedDown: 23, curve: {type: 3, value: 9}}\n" +
    "  - {destCh: 1, srcRaw: NONE, weight: 100}\nopaque: retained\n";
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
    const wrapper = mount(ModelMixesPanel, { props, global });
    await vi.waitFor(() => expect(wrapper.find("#mix-line").exists()).toBe(true));
    return { wrapper, ...props };
}
describe("exclusive RAM-only Mixes UI", () => {
    it("selects no line/default and applies pending fields atomically while requiring independent output preparation", async () => {
        const { wrapper, file } = await panel();
        expect(wrapper.get<HTMLSelectElement>("#mix-line").element.value).toBe("");
        expect(wrapper.find("#mix-weight").exists()).toBe(false);
        await wrapper.get("#mix-line").setValue("0");
        expect(wrapper.get<HTMLInputElement>("#mix-weight").element.value).toBe("100");
        expect(wrapper.text()).toContain("speedDown: 23 (retained/read-only)");
        expect(wrapper.text()).toContain("curve.value: 9 (retained/read-only)");
        expect(wrapper.find("#mix-destCh").exists()).toBe(false);
        expect(wrapper.find("#mix-srcRaw-picker option[value='I31']").exists()).toBe(true);
        await wrapper.get("#mix-srcRaw-picker").setValue("!I31");
        await wrapper.get("#mix-weight").setValue("500");
        await wrapper.get("#mix-offset").setValue("-500");
        await wrapper.get("#mix-swtch-picker").setValue("!SB0");
        await wrapper.get("#mix-flightModes").setValue("100000001");
        await wrapper.get("#mix-mltpx").setValue("REPL");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        expect(wrapper.get('[aria-label="Applied RAM Mixes fields"]').text()).toContain("weight: 100");
        await button(wrapper, "Apply pending Mixes fields to RAM").trigger("click");
        expect(wrapper.get('[aria-label="Mixes draft state"]').text()).toContain("undo 1");
        expect(wrapper.get('[aria-label="Applied RAM Mixes fields"]').text()).toContain("srcRaw: !I31");
        expect(wrapper.get('[aria-label="Applied RAM Mixes fields"]').text()).toContain("mltpx: REPL");
        expect(
            wrapper.findAll("button").some((item) => /export|download|collection|native model/i.test(item.text())),
        ).toBe(false);
        expect(wrapper.emitted("commit")).toBeUndefined();
        expect(wrapper.find('[aria-label="Reviewed Mixes output"]').exists()).toBe(true);
        expect(button(wrapper, "Prepare Mixes output").attributes("disabled")).toBeDefined();
        expect(wrapper.get('[aria-label="Mixes qualification gate"]').text()).toContain("remain disabled");
        expect(await blobText(file.data!)).toBe(original);
    });
    it("hides standalone output in collection mode and emits only a complete independently reviewed idle plan", async () => {
        const props = await source();
        const wrapper = mount(ModelMixesPanel, { props: { ...props, collectionMode: true }, global });
        await vi.waitFor(() => expect(wrapper.find("#mix-line").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Mixes output"]').exists()).toBe(false);
        await wrapper.get("#mix-line").setValue("0");
        await wrapper.get("#mix-weight").setValue("75");
        const commit = button(wrapper, "Apply reviewed Mixes to collection");
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await button(wrapper, "Apply pending Mixes fields to RAM").trigger("click");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#collection-mixes-reviewed").setValue(true);
        await commit.trigger("click");
        expect(wrapper.emitted("commit")?.[0]?.[0]).toMatchObject({
            plan: { edits: [{ path: ["mixData", 0, "weight"], value: 75 }] },
        });
        await wrapper.get("#mix-offset").setValue("-12");
        expect(wrapper.get<HTMLInputElement>("#collection-mixes-reviewed").element.checked).toBe(false);
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
        await button(wrapper, "Discard pending Mixes text").trigger("click");
        await wrapper.get("#collection-mixes-reviewed").setValue(true);
        await wrapper.setProps({ busy: true });
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
    });
    it("retains rejected pending text and redo, rejects forced pending selection/history/busy/close actions, and resets exactly", async () => {
        const { wrapper } = await panel();
        await wrapper.get("#mix-line").setValue("0");
        await wrapper.get("#mix-weight").setValue("75");
        await button(wrapper, "Apply pending Mixes fields to RAM").trigger("click");
        await button(wrapper, "Undo Mixes edit").trigger("click");
        await wrapper.get("#mix-weight").setValue("501");
        await wrapper.get("#mix-offset").setValue("7");
        await button(wrapper, "Apply pending Mixes fields to RAM").trigger("click");
        expect(wrapper.text()).toContain("within +/-500");
        expect(wrapper.get<HTMLInputElement>("#mix-weight").element.value).toBe("501");
        expect(wrapper.get('[aria-label="Mixes draft state"]').text()).toContain("redo 1");
        const select = wrapper.get("#mix-line");
        select.element.removeAttribute("disabled");
        await select.setValue("1");
        expect(wrapper.get<HTMLSelectElement>("#mix-line").element.value).toBe("0");
        const redo = button(wrapper, "Redo Mixes edit");
        redo.element.removeAttribute("disabled");
        await redo.trigger("click");
        expect(wrapper.text()).toContain("Resolve pending Mixes text");
        expect(wrapper.get('[aria-label="Mixes draft state"]').text()).toContain("redo 1");
        await wrapper.setProps({ busy: true });
        for (const name of [
            "Apply pending Mixes fields to RAM",
            "Discard pending Mixes text",
            "Reset Mixes to original",
            "Close Mixes draft",
        ]) {
            const action = button(wrapper, name);
            action.element.removeAttribute("disabled");
            await action.trigger("click");
        }
        expect(wrapper.emitted("requestDiscard")).toBeUndefined();
        const input = wrapper.get("#mix-weight");
        input.element.removeAttribute("disabled");
        await input.setValue("60");
        expect(wrapper.text()).toContain("busy, absent or read-only");
        expect(wrapper.get('[aria-label="Mixes draft state"]').text()).toContain("redo 1");
        await wrapper.setProps({ busy: false });
        await button(wrapper, "Discard pending Mixes text").trigger("click");
        await redo.trigger("click");
        expect(wrapper.get<HTMLInputElement>("#mix-weight").element.value).toBe("75");
        await button(wrapper, "Reset Mixes to original").trigger("click");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        expect(wrapper.get<HTMLSelectElement>("#mix-line").element.value).toBe("");
    });
    it("preserves no-op choices, leaves inactive lines and absent fields read-only and never inserts missing data", async () => {
        const { wrapper } = await panel(original.replace("offset: 0, ", ""));
        await wrapper.get("#mix-line").setValue("0");
        await wrapper.get("#mix-srcRaw-picker").setValue("I0");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        expect(wrapper.find("#mix-offset").exists()).toBe(false);
        expect(wrapper.text()).toContain("offset: absent / read-only");
        await wrapper.get("#mix-line").setValue("1");
        expect(wrapper.get("#mix-weight").attributes("disabled")).toBeDefined();
        const input = wrapper.get("#mix-weight");
        input.element.removeAttribute("disabled");
        await input.setValue("75");
        const apply = button(wrapper, "Apply pending Mixes fields to RAM");
        apply.element.removeAttribute("disabled");
        await apply.trigger("click");
        expect(wrapper.get('[aria-label="Mixes draft state"]').text()).toContain("undo 0");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
    });
    it("cancels stale source/profile reads, releases guards on unmount and rejects foreign/incomplete captures", async () => {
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
        const wrapper = mount(ModelMixesPanel, { props, global });
        await wrapper.setProps({ profileId: "" });
        await vi.waitFor(() => expect(wrapper.text()).toContain("explicitly qualified Pocket"));
        expect(signal?.aborted).toBe(true);
        release(new TextEncoder().encode(original).buffer);
        await flushPromises();
        expect(wrapper.find("#mix-line").exists()).toBe(false);
        await wrapper.setProps({ profileId: props.profileId, file: { ...props.file } });
        await vi.waitFor(() => expect(wrapper.text()).toContain("Complete, unambiguous"));
        expect(wrapper.find("#mix-line").exists()).toBe(false);
        wrapper.unmount();
        expect(wrapper.emitted("guard")?.at(-1)).toEqual([undefined]);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
    it("handles explicit cancellation without a success-shaped RAM draft", async () => {
        const props = await source();
        vi.spyOn(snapshot, "readBlobBytes").mockImplementation(
            (_blob, signal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new Error("cancelled")));
                }),
        );
        const wrapper = mount(ModelMixesPanel, { props, global });
        await button(wrapper, "Cancel Mixes preparation").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Mixes preparation cancelled"));
        expect(wrapper.find("#mix-line").exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
    it("keeps browser modes exclusive and requires parent discard handling for pending close/profile changes", async () => {
        const { workspace } = await source();
        const wrapper = mount(ModelBrowser, { props: { workspace, busy: false }, global });
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(wrapper.get("#model-profile").attributes("disabled")).toBeUndefined());
        await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Start RAM-only Mixes draft"));
        await button(wrapper, "Start RAM-only Mixes draft").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#mix-line").exists()).toBe(true));
        expect(wrapper.find("#draft-model-name").exists()).toBe(false);
        expect(wrapper.find("#input-curve-line").exists()).toBe(false);
        expect(
            wrapper.findAll("button").some((item) => /Start RAM-only|Prepare native|collection/.test(item.text())),
        ).toBe(false);
        await wrapper.get("#mix-line").setValue("0");
        await wrapper.get("#mix-weight").setValue("75");
        await button(wrapper, "Close Mixes draft").trigger("click");
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toContain("close the RAM Mixes draft");
        await wrapper.get("#model-profile").setValue("");
        expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe(POCKET_2_12_4.id);
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toContain("model format context");
        const action = wrapper.emitted("requestDiscard")?.at(-1)?.[1];
        if (typeof action !== "function") throw new Error("Missing discard action");
        action();
        await flushPromises();
        expect(wrapper.find("#mix-line").exists()).toBe(false);
        expect(wrapper.emitted("draftGuard")?.at(-1)).toEqual([undefined]);
    });
});
