import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelInputInsertionPanel from "../../src/features/models/ModelInputInsertionPanel.vue";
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
    "  - mode: 3\n    chn: 0\n    srcRaw: Ail\n    weight: 100\n    curve: {type: 1, value: 0}\nunknown: retained\n";
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function source() {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Insertions",
        files: [memoryFile("model07.yml", [original])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing source");
    return { workspace, file, profileId: POCKET_2_12_4.id, busy: false };
}
async function panel() {
    const props = await source();
    const wrapper = mount(ModelInputInsertionPanel, { props, global });
    await vi.waitFor(() => expect(wrapper.find("#input-insertion-channel").exists()).toBe(true));
    return { wrapper, ...props };
}
async function choose(wrapper: VueWrapper) {
    await wrapper.get("#input-insertion-channel").setValue("0");
    await wrapper.get("#input-insertion-source").setValue("Ele");
}
describe("exclusive reviewed default insertion in RAM", () => {
    it("requires explicit source/channel/default review, preserves originals and keeps output independently reviewed", async () => {
        const { wrapper, file } = await panel();
        expect(wrapper.get<HTMLSelectElement>("#input-insertion-channel").element.value).toBe("");
        expect(wrapper.get<HTMLSelectElement>("#input-insertion-source").element.value).toBe("");
        expect(wrapper.text()).toContain("Pocket firmware insertion instead");
        await choose(wrapper);
        const append = button(wrapper, "Append reviewed Inputs line to RAM");
        append.element.removeAttribute("disabled");
        await append.trigger("click");
        expect(wrapper.get('[aria-label="RAM inserted Inputs lines"]').findAll("tbody tr")).toHaveLength(1);
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        await wrapper.get("#input-insertion-reviewed").setValue(true);
        await append.trigger("click");
        expect(wrapper.get('[aria-label="RAM inserted Inputs lines"]').findAll("tbody tr")).toHaveLength(2);
        expect(wrapper.text()).toContain("New Companion default line");
        expect(wrapper.get('[aria-label="Inputs insertion qualification gate"]').text()).toContain("remain disabled");
        expect(wrapper.find('[aria-label="Reviewed Inputs insertion output"]').exists()).toBe(true);
        expect(button(wrapper, "Prepare Inputs insertion output").attributes("disabled")).toBeDefined();
        expect(wrapper.find('[aria-label="Prepared Inputs insertion output"]').exists()).toBe(false);
        expect(wrapper.find("#collection-insertions-reviewed").exists()).toBe(false);
        expect(wrapper.emitted("commit")).toBeUndefined();
        expect(await blobText(file.data!)).toBe(original);
        await button(wrapper, "Undo Inputs insertion").trigger("click");
        expect(wrapper.get('[aria-label="Inputs insertion draft state"]').text()).toContain("Clean RAM");
        await button(wrapper, "Redo Inputs insertion").trigger("click");
        expect(wrapper.get('[aria-label="Inputs insertion draft state"]').text()).toContain("Unsaved RAM");
        await button(wrapper, "Reset Inputs insertions to original").trigger("click");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
    });
    it("emits only an independently reviewed complete collection plan and invalidates pending/history reviews", async () => {
        const props = await source();
        const wrapper = mount(ModelInputInsertionPanel, { props: { ...props, collectionMode: true }, global });
        await vi.waitFor(() => expect(wrapper.find("#input-insertion-channel").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Inputs insertion output"]').exists()).toBe(false);
        await choose(wrapper);
        await wrapper.get("#input-insertion-reviewed").setValue(true);
        await button(wrapper, "Append reviewed Inputs line to RAM").trigger("click");
        const commit = button(wrapper, "Apply reviewed Inputs insertions to collection");
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#collection-insertions-reviewed").setValue(true);
        await choose(wrapper);
        expect(wrapper.get<HTMLInputElement>("#collection-insertions-reviewed").element.checked).toBe(false);
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#input-insertion-reviewed").setValue(true);
        await button(wrapper, "Append reviewed Inputs line to RAM").trigger("click");
        await wrapper.get("#collection-insertions-reviewed").setValue(true);
        await wrapper.setProps({ busy: true });
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.setProps({ busy: false });
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toMatchObject([
            [
                {
                    plan: {
                        insertions: [
                            { channel: 0, source: "Ele" },
                            { channel: 0, source: "Ele" },
                        ],
                    },
                },
            ],
        ]);
        await button(wrapper, "Undo Inputs insertion").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#collection-insertions-reviewed").element.checked).toBe(false);
        expect(await blobText(props.file.data!)).toBe(original);
    });
    it("rejects forged targets and forced busy/pending history actions without changing the last valid draft", async () => {
        const { wrapper } = await panel();
        await choose(wrapper);
        const select = wrapper.get<HTMLSelectElement>("#input-insertion-channel").element;
        select.add(new Option("Forged channel", "31"));
        await wrapper.get("#input-insertion-channel").setValue("31");
        await wrapper.get("#input-insertion-reviewed").setValue(true);
        await button(wrapper, "Append reviewed Inputs line to RAM").trigger("click");
        expect(wrapper.text()).toContain("already captured");
        expect(wrapper.get('[aria-label="Inputs insertion draft state"]').text()).toContain("undo 0");
        await wrapper.get("#input-insertion-channel").setValue("0");
        await wrapper.get("#input-insertion-reviewed").setValue(true);
        await wrapper.setProps({ busy: true });
        const append = button(wrapper, "Append reviewed Inputs line to RAM");
        append.element.removeAttribute("disabled");
        await append.trigger("click");
        expect(wrapper.get('[aria-label="Inputs insertion draft state"]').text()).toContain("undo 0");
        await wrapper.setProps({ busy: false });
        await append.trigger("click");
        await choose(wrapper);
        const undo = button(wrapper, "Undo Inputs insertion");
        undo.element.removeAttribute("disabled");
        await undo.trigger("click");
        expect(wrapper.text()).toContain("Resolve pending insertion");
        expect(wrapper.get('[aria-label="Inputs insertion draft state"]').text()).toContain("undo 1");
        await button(wrapper, "Discard pending Inputs insertion").trigger("click");
        await undo.trigger("click");
        expect(wrapper.get('[aria-label="Inputs insertion draft state"]').text()).toContain("Clean RAM");
    });
    it("cancels stale reads and cannot publish a late valid result into an unsupported profile", async () => {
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
        const wrapper = mount(ModelInputInsertionPanel, { props, global });
        await wrapper.setProps({ profileId: "" });
        await vi.waitFor(() => expect(wrapper.text()).toContain("explicitly qualified Pocket"));
        expect(signal?.aborted).toBe(true);
        release(new TextEncoder().encode(original).buffer);
        await flushPromises();
        expect(wrapper.find("#input-insertion-channel").exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        wrapper.unmount();
        expect(wrapper.emitted("guard")?.at(-1)).toEqual([undefined]);
    });
    it("handles explicit read cancellation and foreign capture metadata without publishing insertion controls", async () => {
        const props = await source();
        vi.spyOn(snapshot, "readBlobBytes").mockImplementation(
            (_blob, signal) =>
                new Promise((_resolve, reject) =>
                    signal?.addEventListener("abort", () => reject(new Error("cancelled"))),
                ),
        );
        const wrapper = mount(ModelInputInsertionPanel, { props, global });
        await button(wrapper, "Cancel Inputs insertion preparation").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Insertion preparation cancelled"));
        expect(wrapper.find("#input-insertion-channel").exists()).toBe(false);
        await wrapper.setProps({ file: { ...props.file, size: props.file.data!.size + 1 } });
        await vi.waitFor(() => expect(wrapper.text()).toContain("Complete, unambiguous"));
        expect(wrapper.find("#input-insertion-channel").exists()).toBe(false);
    });
    it("keeps insertion exclusive to other browser drafts and requires parent discard review for pending/profile/close transitions", async () => {
        const { workspace } = await source();
        const wrapper = mount(ModelBrowser, { props: { workspace, busy: false }, global });
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(wrapper.get("#model-profile").attributes("disabled")).toBeUndefined());
        await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Start RAM-only Inputs insertion draft"));
        await button(wrapper, "Start RAM-only Inputs insertion draft").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#input-insertion-channel").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Inputs curve output"]').exists()).toBe(false);
        expect(wrapper.find('[aria-label="Reviewed Inputs line output"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain("Start RAM-only model draft");
        await choose(wrapper);
        await wrapper.get("#model-profile").setValue("");
        expect(wrapper.emitted("requestDiscard")?.at(-1)?.[0]).toBe("change the model format context");
        expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe(POCKET_2_12_4.id);
        await button(wrapper, "Close Inputs insertion draft").trigger("click");
        const action = wrapper.emitted("requestDiscard")?.at(-1)?.[1];
        if (typeof action !== "function") throw new Error("Missing discard action");
        action();
        await flushPromises();
        expect(wrapper.find("#input-insertion-channel").exists()).toBe(false);
        expect(wrapper.text()).toContain("Start RAM-only model draft");
    });
});
