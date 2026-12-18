import { afterEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelInputLinesPanel from "../../src/features/models/ModelInputLinesPanel.vue";
import InputLineExportPanel from "../../src/features/models/InputLineExportPanel.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import * as snapshot from "../../src/services/storage/snapshot";
import { memoryFile } from "./helpers/memoryStorage";
import { blobText } from "./helpers/recoveryStorage";

enableAutoUnmount(afterEach);
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const row = (source: string, channel: number) =>
    `  - mode: 3\n    chn: ${channel}\n    srcRaw: ${source}\n    weight: 100\n    offset: 0\n    swtch: NONE\n    flightModes: 000000000\n    curve: {type: 1, value: 0}\n`;
const original =
    "semver: 2.12.4\nheader: {name: Trainer}\nexpoData:\n" +
    row("Ail", 0) +
    row("Ele", 0) +
    row("Thr", 1) +
    "opaque: retained\n";
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function source() {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Lines",
        files: [memoryFile("model07.yml", [original])],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing source");
    return { workspace, file, profileId: POCKET_2_12_4.id, busy: false };
}
async function panel(collectionMode = false) {
    const props = await source();
    const wrapper = mount(ModelInputLinesPanel, { props: { ...props, collectionMode }, global });
    await vi.waitFor(() => expect(wrapper.find("#input-line-source").exists()).toBe(true));
    return { wrapper, ...props };
}
async function command(wrapper: VueWrapper, id: string, operation: string) {
    await wrapper.get("#input-line-source").setValue(id);
    await wrapper.get("#input-line-operation").setValue(operation);
    await wrapper.get("#input-line-reviewed").setValue(true);
    await button(wrapper, "Apply reviewed Inputs line command to RAM").trigger("click");
}

describe("exclusive RAM-only Inputs line UI", () => {
    it("requires an explicit captured target and separately reviewed complete channel output/collection plans", async () => {
        vi.stubGlobal("crypto", webcrypto);
        const { wrapper, file } = await panel();
        const output = wrapper.get('[aria-label="Reviewed Inputs line output"]');
        for (const box of output.findAll('input[type="checkbox"]')) await box.setValue(true);
        await button(wrapper, "Prepare Inputs line output").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(true));
        await wrapper.get("#input-line-source").setValue("0");
        await wrapper.get("#input-line-operation").setValue("channel");
        expect(wrapper.get<HTMLSelectElement>("#input-line-target-channel").element.value).toBe("");
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
        await wrapper.get("#input-line-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs line command to RAM").trigger("click");
        expect(wrapper.text()).toContain("explicit captured target");
        await wrapper.get("#input-line-target-channel").setValue("1");
        await wrapper.get("#input-line-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs line command to RAM").trigger("click");
        expect(wrapper.find('[aria-label="Reviewed Inputs line output"]').exists()).toBe(true);
        expect(wrapper.find('[aria-label="Prepared Inputs line output"]').exists()).toBe(false);
        expect(wrapper.findComponent(InputLineExportPanel).props("plan")).toMatchObject({
            origins: [1, 2, 0],
            channels: [0, 1, 1],
        });
        expect(wrapper.get('[aria-label="Inputs line export qualification gate"]').text()).toContain("source-bound");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        await button(wrapper, "Undo Inputs line command").trigger("click");
        expect(wrapper.find('[aria-label="Reviewed Inputs line output"]').exists()).toBe(true);
        const collection = await panel(true);
        await collection.wrapper.get("#input-line-source").setValue("0");
        await collection.wrapper.get("#input-line-operation").setValue("channel");
        await collection.wrapper.get("#input-line-target-channel").setValue("1");
        await collection.wrapper.get("#input-line-reviewed").setValue(true);
        await button(collection.wrapper, "Apply reviewed Inputs line command to RAM").trigger("click");
        const commit = button(collection.wrapper, "Apply reviewed Inputs lines to collection");
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(collection.wrapper.emitted("commit")).toBeUndefined();
        expect(collection.wrapper.text()).toContain("review the complete line plan");
        await collection.wrapper.get("#collection-lines-reviewed").setValue(true);
        await commit.trigger("click");
        expect(collection.wrapper.emitted("commit")).toMatchObject([
            [{ plan: { origins: [1, 2, 0], channels: [0, 1, 1] } }],
        ]);
        await collection.wrapper.get("#input-line-operation").setValue("duplicate");
        await commit.trigger("click");
        expect(collection.wrapper.emitted("commit")).toHaveLength(1);
        expect(await blobText(file.data!)).toBe(original);
    });

    it("requires a separate idle/pending-free collection review and emits only a complete source-bound plan", async () => {
        const { wrapper } = await panel(true);
        expect(wrapper.find('[aria-label="Reviewed Inputs line output"]').exists()).toBe(false);
        await wrapper.get("#input-line-source").setValue("0");
        await wrapper.get("#input-line-operation").setValue("duplicate");
        const commit = button(wrapper, "Apply reviewed Inputs lines to collection");
        commit.element.removeAttribute("disabled");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#input-line-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs line command to RAM").trigger("click");
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toBeUndefined();
        await wrapper.get("#collection-lines-reviewed").setValue(true);
        await commit.trigger("click");
        expect(wrapper.emitted("commit")).toMatchObject([[{ plan: { origins: [0, 0, 1, 2] } }]]);
        await wrapper.setProps({ busy: true });
        const busy = button(wrapper, "Apply reviewed Inputs lines to collection");
        busy.element.removeAttribute("disabled");
        await busy.trigger("click");
        expect(wrapper.emitted("commit")).toHaveLength(1);
    });

    it("requires explicit choices/review, preserves originals, and supports reversible same-channel commands without output", async () => {
        const { wrapper, file } = await panel();
        expect(wrapper.get<HTMLSelectElement>("#input-line-source").element.value).toBe("");
        expect(wrapper.get('[aria-label="RAM ordered Inputs lines"]').findAll("tbody tr")).toHaveLength(3);
        await wrapper.get("#input-line-source").setValue("0");
        await wrapper.get("#input-line-operation").setValue("duplicate");
        const apply = button(wrapper, "Apply reviewed Inputs line command to RAM");
        apply.element.removeAttribute("disabled");
        await apply.trigger("click");
        expect(wrapper.get('[aria-label="Inputs line draft state"]').text()).toContain("undo 0");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        await wrapper.get("#input-line-reviewed").setValue(true);
        await apply.trigger("click");
        expect(wrapper.get('[aria-label="RAM ordered Inputs lines"]').findAll("tbody tr")).toHaveLength(4);
        await command(wrapper, "1", "up");
        expect(wrapper.get('[aria-label="RAM ordered Inputs lines"]').findAll("tbody tr")[1]!.text()).toContain(
            "srcRaw: Ele",
        );
        await command(wrapper, "3", "delete");
        expect(wrapper.get('[aria-label="Inputs line draft state"]').text()).toContain("Clean RAM line draft");
        await button(wrapper, "Undo Inputs line command").trigger("click");
        expect(wrapper.get('[aria-label="RAM ordered Inputs lines"]').findAll("tbody tr")).toHaveLength(4);
        await button(wrapper, "Redo Inputs line command").trigger("click");
        expect(wrapper.get('[aria-label="RAM ordered Inputs lines"]').findAll("tbody tr")).toHaveLength(3);
        expect(wrapper.get('[aria-label="Inputs line export qualification gate"]').text()).toContain(
            "separately reviewed offline",
        );
        expect(
            wrapper
                .findAll("button")
                .some((item) =>
                    /Prepare native|Download native|Apply reviewed model edits to collection/.test(item.text()),
                ),
        ).toBe(false);
        expect(await blobText(file.data!)).toBe(original);
    });

    it("rejects forged cross-channel/deletion choices and forced busy or pending-history actions", async () => {
        const { wrapper } = await panel();
        await command(wrapper, "2", "delete");
        expect(wrapper.text()).toContain("last line cannot be deleted");
        await command(wrapper, "2", "up");
        expect(wrapper.text()).toContain("cannot cross captured channel");
        await wrapper.get("#input-line-source").setValue("0");
        await wrapper.get("#input-line-operation").setValue("duplicate");
        await wrapper.get("#input-line-reviewed").setValue(true);
        await wrapper.setProps({ busy: true });
        const apply = button(wrapper, "Apply reviewed Inputs line command to RAM");
        apply.element.removeAttribute("disabled");
        await apply.trigger("click");
        expect(wrapper.get('[aria-label="Inputs line draft state"]').text()).toContain("undo 0");
        await wrapper.setProps({ busy: false });
        await apply.trigger("click");
        await wrapper.get("#input-line-operation").setValue("duplicate");
        const undo = button(wrapper, "Undo Inputs line command");
        undo.element.removeAttribute("disabled");
        await undo.trigger("click");
        expect(wrapper.text()).toContain("Resolve pending operation");
        expect(wrapper.get('[aria-label="Inputs line draft state"]').text()).toContain("undo 1");
        await button(wrapper, "Discard pending Inputs line command").trigger("click");
        await button(wrapper, "Undo Inputs line command").trigger("click");
        expect(wrapper.get('[aria-label="Inputs line draft state"]').text()).toContain("Clean RAM line draft");
    });

    it("cancels a stale captured read and cannot publish a late valid result into an unsupported profile", async () => {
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
        const wrapper = mount(ModelInputLinesPanel, { props, global });
        await wrapper.setProps({ profileId: "" });
        await vi.waitFor(() => expect(wrapper.text()).toContain("explicitly qualified Pocket"));
        expect(signal?.aborted).toBe(true);
        release(new TextEncoder().encode(original).buffer);
        await flushPromises();
        expect(wrapper.find("#input-line-source").exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        wrapper.unmount();
        expect(wrapper.emitted("guard")?.at(-1)).toEqual([undefined]);
    });
});
