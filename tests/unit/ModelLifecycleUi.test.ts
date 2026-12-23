import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import { zipSync, unzipSync } from "fflate";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import * as browser from "../../src/services/storage/browser";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { pocketDefaultBytes } from "../../src/domain/edgetx/pocketDefault";
import * as lifecycle from "../../src/features/models/modelLifecycle";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";
import { createModelOutputsDraft } from "../../src/features/models/modelOutputs";
import { originalEtx } from "../../src/features/companion/document";
import type { ModelOutputsPlan } from "../../src/features/models/modelOutputs";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const baseline = unzipSync(
    new Uint8Array(
        readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/companion/pocket.etx"),
        ),
    ),
);
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function widget() {
    const wrapper = mount(LocalFilesPanel, { global });
    const input = wrapper.get<HTMLInputElement>("#companion-file-input");
    Object.defineProperty(input.element, "files", {
        configurable: true,
        value: [
            new File(
                [zipSync({ ...baseline, "MODELS/trainer.txt": new TextEncoder().encode("Checklist\r\n") })],
                "pocket.etx",
            ),
        ],
    });
    await input.trigger("change");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Workspace inventory"]').exists()).toBe(true));
    await button(wrapper, "Model lifecycle").trigger("click");
    await wrapper.get("#lifecycle-profile").setValue("pocket-elrs-2.12.4");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Collection models"]').exists()).toBe(true));
    return wrapper;
}
async function command(wrapper: VueWrapper, kind: string, slot = "", name = "") {
    await wrapper.get("#lifecycle-operation").setValue(kind);
    if (slot) await wrapper.get("#lifecycle-slot").setValue(slot);
    if (name) await wrapper.get("#lifecycle-name").setValue(name);
    await wrapper.get("#lifecycle-reviewed").setValue(true);
    await button(wrapper, "Apply reviewed lifecycle command").trigger("click");
    await vi.waitFor(() => expect(wrapper.get("#lifecycle-operation").element).toHaveProperty("value", ""));
}
async function acknowledge(wrapper: VueWrapper) {
    await wrapper.get("#lifecycle-export-reviewed").setValue(true);
    await wrapper.get("#lifecycle-offline").setValue(true);
}

describe("collection lifecycle root guards and export", () => {
    it("guards staged Outputs in an otherwise clean collection on unload and source replacement", async () => {
        const wrapper = await widget();
        const cleanUnload = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(cleanUnload);
        expect(cleanUnload.defaultPrevented).toBe(false);
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        await wrapper.get("#outputs-extended").setValue("1");
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Clean applied Outputs RAM");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
        const pendingUnload = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(pendingUnload);
        expect(pendingUnload.defaultPrevented).toBe(true);
        const input = wrapper.get<HTMLInputElement>("#local-file-input");
        Object.defineProperty(input.element, "files", {
            configurable: true,
            value: [new File(["new source"], "opaque.bin")],
        });
        await input.trigger("change");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#outputs-extended").element.value).toBe("1");
        expect(wrapper.find('[aria-label="Workspace inventory"]').exists()).toBe(false);
        await input.trigger("change");
        await button(wrapper, "Discard draft and continue").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Workspace inventory"]').text()).toContain("opaque.bin"),
        );
        expect(wrapper.find("#outputs-extended").exists()).toBe(false);
        const replacedUnload = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(replacedUnload);
        expect(replacedUnload.defaultPrevented).toBe(false);
    });
    it("keeps pending and applied Outputs exclusive, guards root changes, and discards only this current-model RAM leaf", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Default");
        await wrapper.get('[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        expect(wrapper.find("#draft-model-name").exists()).toBe(false);
        expect(wrapper.find("#mix-line").exists()).toBe(false);
        expect(wrapper.find('[aria-label="Collection native export"]').exists()).toBe(false);
        expect(wrapper.get('[aria-label="Collection Outputs qualification gate"]').text()).toContain(
            "independent complete applied-plan review",
        );
        await wrapper.get("#outputs-channel").setValue("31");
        expect(wrapper.get<HTMLSelectElement>("#outputs-channel").element.value).toBe("31");
        expect(wrapper.get("#outputs-materialize").attributes("disabled")).toBeUndefined();
        await wrapper.get("#outputs-materialize").trigger("click");
        expect(wrapper.get('[data-testid="outputs-batch-review"]').text()).toContain("CH32");
        expect(wrapper.findComponent({ name: "ModelOutputsPanel" }).emitted("dirty")?.at(-1)?.[0]).toBe(true);
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
        const unload = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(true);
        await wrapper.get('[aria-label="Select collection slot 0"]').trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#outputs-channel").element.value).toBe("31");
        await wrapper.get("#lifecycle-profile").setValue("");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#lifecycle-profile").element.value).toBe("pocket-elrs-2.12.4");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Unsaved");
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        await button(wrapper, "Close workspace").trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        await button(wrapper, "Close Outputs RAM").trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        expect(wrapper.find("#outputs-channel").exists()).toBe(false);
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).not.toContain("Default");
        await button(wrapper, "Redo collection command").trigger("click");
        await wrapper.get('[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        expect(
            Array.from(wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").originalBytes()),
        ).toEqual(Array.from(baseline["MODELS/model07.yml"]!));
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Clean");
        await wrapper.get("#outputs-channel").setValue("31");
        expect(wrapper.get("#outputs-materialize").attributes("disabled")).toBeUndefined();
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
    });
    it("inspects the exact current collection model, discards only the leaf and never invokes other editors or unreviewed Outputs", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Current");
        await wrapper.get('[aria-label="Select collection slot 0"]').trigger("click");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        const document = wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document");
        expect(document.scalarText(["header", "name"])).toBe("Current");
        expect(wrapper.get('[aria-label="Selected model Outputs RAM"]').text()).toContain("MODELS/model00.yml");
        const root = wrapper.findComponent({ name: "ModelLifecyclePanel" });
        await (
            root.vm as unknown as {
                commitModel(value: {
                    name: string;
                    edits: readonly { path: readonly (string | number)[]; value: string }[];
                    notes: undefined;
                }): Promise<void>;
            }
        ).commitModel({
            name: "Forbidden",
            edits: [{ path: ["header", "name"], value: "Forbidden" }],
            notes: undefined,
        });
        expect(wrapper.find("#outputs-channel").exists()).toBe(true);
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Current");
        expect(wrapper.get('[aria-label="Collection models"]').text()).not.toContain("Forbidden");
        await wrapper.get("#outputs-channel").setValue("0");
        await wrapper.get("#outputs-materialize").trigger("click");
        expect(wrapper.get('[data-testid="outputs-batch-review"]').text()).toContain("CH1");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        expect(wrapper.find('[aria-label="Collection native export"]').exists()).toBe(false);
        expect(button(wrapper, "Apply reviewed Outputs to collection").attributes("disabled")).toBeDefined();
        await button(wrapper, "Close Outputs RAM").trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        expect(
            Array.from(wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").originalBytes()),
        ).toEqual(Array.from(document.originalBytes()));
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Clean");
        await button(wrapper, "Close Outputs RAM").trigger("click");
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).not.toContain("Current");
    });
    it("independently reviews and commits complete current-model Outputs, preserves earlier frames and exports reversible exact collection bytes", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Current");
        await wrapper.get('[aria-label="Select collection slot 0"]').trigger("click");
        await button(wrapper, "Edit selected collection model").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
        await wrapper.get("#draft-model-name").setValue("Renamed");
        await button(wrapper, "Apply name to RAM draft").trigger("click");
        await wrapper.get('[aria-label="Collection model commit"] input[type="checkbox"]').setValue(true);
        await button(wrapper, "Apply reviewed model edits to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(false));
        await command(wrapper, "move", "3");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        const currentBytes = wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").originalBytes();
        expect(wrapper.get('[aria-label="Selected model Outputs RAM"]').text()).toContain("MODELS/model03.yml");
        expect(wrapper.find('[data-testid="outputs-export-panel"]').exists()).toBe(false);
        await wrapper.get("#outputs-channel").setValue("0");
        await wrapper.get("#outputs-materialize").trigger("click");
        await wrapper.get("#outputs-channel").setValue("31");
        await wrapper.get("#outputs-materialize").trigger("click");
        expect(wrapper.get("#collection-outputs-reviewed").attributes("disabled")).toBeDefined();
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        await wrapper.get("#outputs-name").setValue("End");
        await wrapper.get("#outputs-stage-row").trigger("click");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        const plan = wrapper
            .findComponent({ name: "ModelOutputsWorkbenchPanel" })
            .findComponent({ name: "ModelOutputsPanel" })
            .emitted("change")
            ?.at(-1)?.[0] as { plan: ModelOutputsPlan };
        const root = wrapper.findComponent({ name: "ModelLifecyclePanel" });
        await (root.vm as unknown as { commitOutputs(plan: ModelOutputsPlan): Promise<void> }).commitOutputs(plan.plan);
        expect(wrapper.find("#outputs-channel").exists()).toBe(true);
        expect(wrapper.get('[aria-label="Complete Outputs collection plan"]').text()).toContain("CH32");
        expect(button(wrapper, "Apply reviewed Outputs to collection").attributes("disabled")).toBeDefined();
        await wrapper.get("#collection-outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-name").setValue("ABCDE");
        await (root.vm as unknown as { commitOutputs(plan: ModelOutputsPlan): Promise<void> }).commitOutputs(plan.plan);
        expect(wrapper.find("#outputs-channel").exists()).toBe(true);
        expect(wrapper.get<HTMLInputElement>("#collection-outputs-reviewed").element.checked).toBe(false);
        expect(button(wrapper, "Apply reviewed Outputs to collection").attributes("disabled")).toBeDefined();
        await wrapper.get("#outputs-discard-pending").trigger("click");
        await wrapper.get("#collection-outputs-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Outputs to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#outputs-channel").exists()).toBe(false));
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
        const expected = createModelOutputsDraft(currentBytes, { profileId: "pocket-elrs-2.12.4" });
        expected.apply({
            rows: [
                { kind: "materialize", channel: 0 },
                { kind: "materialize", channel: 31 },
            ],
        });
        expected.update(31, { name: "End" });
        let downloaded: Record<string, Uint8Array> | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = unzipSync(new Uint8Array(await readBlobBytes(await request.getBlob())));
        });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!["MODELS/model03.yml"]!)).toEqual(Array.from(expected.draftBytes()));
        expect(downloaded!["MODELS/model00.yml"]).toBeUndefined();
        expect(Array.from(downloaded!["MODELS/model07.yml"]!)).toEqual(Array.from(baseline["MODELS/model07.yml"]!));
        expect(Array.from(downloaded!["RADIO/radio.yml"]!)).toEqual(Array.from(baseline["RADIO/radio.yml"]!));
        expect(new TextDecoder().decode(downloaded!["MODELS/trainer.txt"]!)).toBe("Checklist\r\n");
        await button(wrapper, "Undo collection command").trigger("click");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        expect(
            Array.from(wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").originalBytes()),
        ).toEqual(Array.from(currentBytes));
        await button(wrapper, "Close Outputs RAM").trigger("click");
        await button(wrapper, "Redo collection command").trigger("click");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        expect(
            Array.from(wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").originalBytes()),
        ).toEqual(Array.from(expected.draftBytes()));
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Clean applied Outputs RAM");
    });
    it("keeps reviewed Outputs and earlier collection frames through root cancellation and blocks forced handlers while busy", async () => {
        const create = lifecycle.createModelLifecycle;
        vi.spyOn(lifecycle, "createModelLifecycle").mockImplementation(async (...args) => {
            const engine = await create(...args);
            const editOutputs = vi.fn(engine.editOutputs).mockImplementationOnce(
                (_id, options) =>
                    new Promise((_resolve, reject) => {
                        options.signal?.addEventListener("abort", () =>
                            reject(new Error("Outputs command cancelled.")),
                        );
                    }),
            );
            return Object.freeze({ ...engine, editOutputs });
        });
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Earlier");
        await wrapper.get('[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Edit selected collection Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        await wrapper.get("#outputs-channel").setValue("31");
        await wrapper.get("#outputs-materialize").trigger("click");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        await wrapper.get("#collection-outputs-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Outputs to collection").trigger("click");
        expect(button(wrapper, "Inventory").attributes("disabled")).toBeDefined();
        const root = wrapper.findComponent({ name: "ModelLifecyclePanel" });
        (root.vm as unknown as { selectModel(id: number): void }).selectModel(0);
        (wrapper.findComponent({ name: "ModelOutputsWorkbenchPanel" }).vm as unknown as { close(): void }).close();
        expect(wrapper.find("#outputs-channel").exists()).toBe(true);
        expect(wrapper.find('[aria-labelledby="discard-draft-heading"]').exists()).toBe(false);
        await button(wrapper, "Cancel collection operation").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Collection operation cancelled"));
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Earlier");
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Unsaved");
        expect(wrapper.get<HTMLInputElement>("#collection-outputs-reviewed").element.checked).toBe(false);
        await wrapper.get("#collection-outputs-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Outputs to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#outputs-channel").exists()).toBe(false));
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Earlier");
    });
    it("prepares genuine standalone Outputs as exact whole-archive no-op and selected-member-only output without clearing dirty", async () => {
        const wrapper = await widget();
        const source = wrapper.findComponent({ name: "WorkspacePanel" }).props("workspace");
        const original = new Uint8Array(await readBlobBytes(originalEtx(source).original));
        await button(wrapper, "Models").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#model-profile").attributes("disabled")).toBeUndefined());
        await wrapper.get("#model-profile").setValue("pocket-elrs-2.12.4");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Pinned subset checked"),
        );
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file MODELS/model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get('[aria-label="Inspect model file MODELS/model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        await button(wrapper, "Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = new Uint8Array(await readBlobBytes(await request.getBlob()));
        });
        async function download() {
            await wrapper.get("#outputs-export-reviewed").setValue(true);
            await wrapper.get("#outputs-export-offline").setValue(true);
            await wrapper.get("#outputs-export-prepare").trigger("click");
            expect(button(wrapper, "Inventory").attributes("disabled")).toBeDefined();
            expect(wrapper.findComponent({ name: "OutputsExportPanel" }).props("disabled")).toBe(false);
            await vi.waitFor(() => expect(wrapper.find('[data-testid="outputs-export-prepared"]').exists()).toBe(true));
            await wrapper.get("#outputs-export-download").trigger("click");
            await vi.waitFor(() => expect(downloaded).toBeDefined());
        }
        await download();
        expect(Array.from(downloaded!)).toEqual(Array.from(original));
        downloaded = undefined;
        await wrapper.get("#outputs-channel").setValue("31");
        await wrapper.get("#outputs-materialize").trigger("click");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        await wrapper.get("#outputs-name").setValue("End");
        await wrapper.get("#outputs-stage-row").trigger("click");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        expect(wrapper.get("#outputs-export-prepare").attributes("disabled")).toBeDefined();
        await download();
        const expected = createModelOutputsDraft(baseline["MODELS/model07.yml"]!, { profileId: "pocket-elrs-2.12.4" });
        expected.materialize(31);
        expected.update(31, { name: "End" });
        const members = unzipSync(downloaded!);
        expect(Array.from(members["MODELS/model07.yml"]!)).toEqual(Array.from(expected.draftBytes()));
        for (const [path, bytes] of Object.entries(unzipSync(original)))
            if (path !== "MODELS/model07.yml") expect(Array.from(members[path]!)).toEqual(Array.from(bytes));
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Unsaved");
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.find("#outputs-channel").exists()).toBe(true);
    });
    it("commits an exclusive complete workbench plan with root guards and exact current collection output", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Default");
        await wrapper.get('[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Edit selected collection Mixes workbench").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#mix-workbench-line").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Mixes workbench output"]').exists()).toBe(false);
        expect(wrapper.find("#mix-line").exists()).toBe(false);
        await wrapper.get("#mix-workbench-line").setValue("0");
        await wrapper.get("#mix-workbench-command").setValue("copy-channel");
        await wrapper.get("#mix-workbench-channel").setValue("31");
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#mix-workbench-channel").element.value).toBe("31");
        await wrapper.get("#mix-workbench-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Mixes RAM command").trigger("click");
        expect(button(wrapper, "Apply reviewed Mixes workbench to collection").attributes("disabled")).toBeDefined();
        await wrapper.get("#collection-mix-workbench-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Mixes workbench to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#mix-workbench-line").exists()).toBe(false));
        const expected = createMixWorkbench(baseline["MODELS/model07.yml"]!, { profileId: "pocket-elrs-2.12.4" });
        expected.assign(0, 31, "copy");
        let downloaded: Record<string, Uint8Array> | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = unzipSync(new Uint8Array(await readBlobBytes(await request.getBlob())));
        });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!["MODELS/model07.yml"]!)).toEqual(Array.from(expected.draftBytes()));
        expect(downloaded!["MODELS/model00.yml"]).toBeDefined();
        expect(Array.from(downloaded!["RADIO/radio.yml"]!)).toEqual(Array.from(baseline["RADIO/radio.yml"]!));
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
        await button(wrapper, "Redo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
    });
    it("commits an exclusive independently reviewed Mixes leaf and preserves earlier collection commands and dirty guards", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Default");
        await wrapper.get('[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Edit selected collection Mixes").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#mix-line").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Mixes output"]').exists()).toBe(false);
        expect(wrapper.find("#draft-model-name").exists()).toBe(false);
        expect(wrapper.find("#input-curve-line").exists()).toBe(false);
        await wrapper.get("#mix-line").setValue("0");
        await wrapper.get("#mix-weight").setValue("75");
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#mix-weight").element.value).toBe("75");
        await button(wrapper, "Apply pending Mixes fields to RAM").trigger("click");
        expect(button(wrapper, "Apply reviewed Mixes to collection").attributes("disabled")).toBeDefined();
        await wrapper.get("#collection-mixes-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Mixes to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#mix-line").exists()).toBe(false));
        const expected = createMixDraft(baseline["MODELS/model07.yml"]!, { profileId: "pocket-elrs-2.12.4" });
        expected.apply([{ path: ["mixData", 0, "weight"], value: 75 }]);
        let downloaded: Record<string, Uint8Array> | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = unzipSync(new Uint8Array(await readBlobBytes(await request.getBlob())));
        });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!["MODELS/model07.yml"]!)).toEqual(Array.from(expected.draftBytes()));
        expect(downloaded!["MODELS/model00.yml"]).toBeDefined();
        expect(Array.from(downloaded!["RADIO/radio.yml"]!)).toEqual(Array.from(baseline["RADIO/radio.yml"]!));
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
        await button(wrapper, "Redo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
    });
    it("keeps insertion exclusive and commits the complete reviewed plan with reversible prior collection frames", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Default");
        await wrapper.get('[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Insert lines in selected collection Inputs").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#input-insertion-channel").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Inputs insertion output"]').exists()).toBe(false);
        expect(wrapper.find("#draft-model-name").exists()).toBe(false);
        expect(wrapper.find("#input-line-source").exists()).toBe(false);
        expect(wrapper.find("#input-curve-line").exists()).toBe(false);
        await wrapper.get("#input-insertion-channel").setValue("0");
        await wrapper.get("#input-insertion-source").setValue("Ele");
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#input-insertion-source").element.value).toBe("Ele");
        await wrapper.get("#input-insertion-reviewed").setValue(true);
        await button(wrapper, "Append reviewed Inputs line to RAM").trigger("click");
        expect(button(wrapper, "Apply reviewed Inputs insertions to collection").attributes("disabled")).toBeDefined();
        await wrapper.get("#collection-insertions-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs insertions to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#input-insertion-channel").exists()).toBe(false));
        const expected = createInputInsertionDraft(baseline["MODELS/model07.yml"]!, {
            profileId: "pocket-elrs-2.12.4",
        });
        expected.append(0, "Ele");
        let downloaded: Record<string, Uint8Array> | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = unzipSync(new Uint8Array(await readBlobBytes(await request.getBlob())));
        });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!["MODELS/model07.yml"]!)).toEqual(Array.from(expected.draftBytes()));
        expect(downloaded!["MODELS/model00.yml"]).toBeDefined();
        expect(Array.from(downloaded!["RADIO/radio.yml"]!)).toEqual(Array.from(baseline["RADIO/radio.yml"]!));
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
        await button(wrapper, "Redo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
    });
    it("keeps curve editing exclusive and commits the independently reviewed plan with reversible prior collection frames", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Default");
        await wrapper.get('[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Edit selected collection Inputs curves").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#input-curve-line").exists()).toBe(true));
        expect(wrapper.find('[aria-label="Reviewed Inputs curve output"]').exists()).toBe(false);
        expect(wrapper.find("#draft-model-name").exists()).toBe(false);
        expect(wrapper.find("#input-line-source").exists()).toBe(false);
        await wrapper.get("#input-curve-line").setValue("0");
        await wrapper.get("#input-curve-type").setValue("2");
        await wrapper.get("#input-curve-value").setValue("3");
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#input-curve-value").element.value).toBe("3");
        await wrapper.get("#input-curve-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs curve pair to RAM").trigger("click");
        expect(button(wrapper, "Apply reviewed Inputs curves to collection").attributes("disabled")).toBeDefined();
        await wrapper.get("#collection-curves-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed Inputs curves to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#input-curve-line").exists()).toBe(false));
        const expected = createInputCurveDraft(baseline["MODELS/model07.yml"]!, { profileId: "pocket-elrs-2.12.4" });
        expected.set(0, { type: 2, value: 3 });
        let downloaded: Record<string, Uint8Array> | undefined;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = unzipSync(new Uint8Array(await readBlobBytes(await request.getBlob())));
        });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        expect(Array.from(downloaded!["MODELS/model07.yml"]!)).toEqual(Array.from(expected.draftBytes()));
        expect(downloaded!["MODELS/model00.yml"]).toBeDefined();
        expect(Array.from(downloaded!["RADIO/radio.yml"]!)).toEqual(Array.from(baseline["RADIO/radio.yml"]!));
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
        await button(wrapper, "Redo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
    });
    it("cancels native preparation, retains the collection, and allows an explicit retry and failed-download retry", async () => {
        const create = lifecycle.createModelLifecycle;
        vi.spyOn(lifecycle, "createModelLifecycle").mockImplementation(async (...args) => {
            const engine = await create(...args);
            const prepareExport = vi.fn(engine.prepareExport).mockImplementationOnce(
                (options) =>
                    new Promise((_resolve, reject) => {
                        options.signal?.addEventListener("abort", () => reject(new Error("Cancelled preparation")));
                    }),
            );
            return Object.freeze({ ...engine, prepareExport });
        });
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Default");
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        expect(button(wrapper, "Inventory").attributes("disabled")).toBeDefined();
        await button(wrapper, "Cancel collection operation").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Collection export cancelled"));
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
        expect(button(wrapper, "Download native collection archive").attributes("disabled")).toBeDefined();
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        vi.spyOn(browser, "downloadOriginal")
            .mockRejectedValueOnce(new Error("Download failed"))
            .mockResolvedValue(undefined);
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Download failed"));
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Saving, destination and filename are unconfirmed"));
        expect(wrapper.text()).not.toContain("Download failed");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
    });
    it("explicitly copies selected notes for duplication while retaining old notes and blocks pending notes text", async () => {
        const wrapper = await widget();
        await wrapper.get("#lifecycle-operation").setValue("duplicate");
        await wrapper.get("#lifecycle-slot").setValue("0");
        await wrapper.get("#lifecycle-name").setValue("Copy");
        await wrapper.get("#lifecycle-include-notes").setValue(true);
        await wrapper.get("#notes-source").setValue(String(2));
        await vi.waitFor(() => expect(wrapper.find("#draft-model-notes").exists()).toBe(true));
        await wrapper.get("#draft-model-notes").setValue("Copied\n");
        await wrapper.get("#lifecycle-reviewed").setValue(true);
        expect(button(wrapper, "Apply reviewed lifecycle command").attributes("disabled")).toBeDefined();
        await button(wrapper, "Apply notes to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("MODELS/copy.txt");
        await wrapper.get("#lifecycle-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed lifecycle command").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Copy"));
        await acknowledge(wrapper);
        const download = vi.spyOn(browser, "downloadOriginal").mockImplementation(async (file) => {
            const members = unzipSync(new Uint8Array(await readBlobBytes(await file.getBlob())));
            expect(new TextDecoder().decode(members["MODELS/copy.txt"])).toBe("Copied\r\n");
            expect(new TextDecoder().decode(members["MODELS/trainer.txt"])).toBe("Checklist\r\n");
        });
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
    });
    it("qualifies incoming captured bytes and shows RF declarations before enabling reviewed import", async () => {
        const wrapper = await widget();
        await wrapper.get("#lifecycle-operation").setValue("import");
        await wrapper.get("#lifecycle-slot").setValue("0");
        await wrapper.get("#lifecycle-name").setValue("Imported");
        await wrapper.get("#lifecycle-reviewed").setValue(true);
        expect(button(wrapper, "Apply reviewed lifecycle command").attributes("disabled")).toBeDefined();
        const input = wrapper.get<HTMLInputElement>("#lifecycle-import");
        Object.defineProperty(input.element, "files", {
            configurable: true,
            value: [new File([pocketDefaultBytes()], "model00.yml")],
        });
        await input.trigger("change");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Incoming model review"]').exists()).toBe(true));
        expect(wrapper.get('[aria-label="Incoming model review"]').text()).toContain("omitted");
        expect(wrapper.get<HTMLInputElement>("#lifecycle-reviewed").element.checked).toBe(false);
        await wrapper.get("#lifecycle-reviewed").setValue(true);
        await button(wrapper, "Apply reviewed lifecycle command").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Imported"));
    });
    it("cancels an incoming capture without changing collection membership or history", async () => {
        const wrapper = await widget();
        await wrapper.get("#lifecycle-operation").setValue("import");
        vi.spyOn(lifecycle, "inspectLifecycleImport").mockImplementation(
            (_blob, _profile, signal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new Error("Cancelled capture")));
                }),
        );
        const input = wrapper.get<HTMLInputElement>("#lifecycle-import");
        Object.defineProperty(input.element, "files", {
            configurable: true,
            value: [new File([pocketDefaultBytes()], "model00.yml")],
        });
        await input.trigger("change");
        expect(button(wrapper, "Inventory").attributes("disabled")).toBeDefined();
        await button(wrapper, "Cancel collection operation").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Import preview cancelled"));
        expect(wrapper.find('[aria-label="Incoming model review"]').exists()).toBe(false);
        expect(wrapper.get('[aria-label="Collection models"]').text()).not.toContain("model00.yml");
        expect(wrapper.text()).toContain("0 undo / 0 redo");
    });
    it("guards pending operations, profile/view/source replacement and retains the draft when declined", async () => {
        const wrapper = await widget();
        await wrapper.get("#lifecycle-operation").setValue("create");
        await wrapper.get("#lifecycle-slot").setValue("0");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
        await button(wrapper, "Inventory").trigger("click");
        expect(wrapper.text()).toContain("Discard unsaved model draft?");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#lifecycle-slot").element.value).toBe("0");
        await wrapper.get("#lifecycle-profile").setValue("");
        expect(wrapper.text()).toContain("change lifecycle profile");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#lifecycle-profile").element.value).toBe("pocket-elrs-2.12.4");
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        expect(wrapper.find('[aria-label="Workspace inventory"]').exists()).toBe(true);
    });
    it("commits through the existing model editor and discards only leaf text without resetting applied collection commands", async () => {
        const wrapper = await widget();
        await command(wrapper, "create", "0", "Default");
        await wrapper.get('button[aria-label="Select collection slot 0"]').trigger("click");
        await button(wrapper, "Edit selected collection model").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
        expect(wrapper.text()).not.toContain("Prepare native Companion archive");
        await wrapper.get("#draft-model-name").setValue("Pending");
        await wrapper.get('button[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Pending");
        await wrapper.get('button[aria-label="Select collection slot 7"]').trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
        await button(wrapper, "Edit selected collection model").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
        await wrapper.get("#draft-model-name").setValue("Edited");
        expect(button(wrapper, "Apply reviewed model edits to collection").attributes("disabled")).toBeDefined();
        await button(wrapper, "Apply name to RAM draft").trigger("click");
        await wrapper.get('[aria-label="Collection model commit"] input[type="checkbox"]').setValue(true);
        await button(wrapper, "Apply reviewed model edits to collection").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(false));
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Edited");
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Trainer");
        expect(wrapper.get('[aria-label="Collection models"]').text()).toContain("Default");
    });
    it("separates native prepare/download and invalidates acknowledgement/output after a reversible command", async () => {
        const wrapper = await widget();
        await command(wrapper, "move", "59");
        expect(button(wrapper, "Prepare native collection archive").attributes("disabled")).toBeDefined();
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Changed native collection archive"));
        const download = vi.spyOn(browser, "downloadOriginal").mockImplementation(async (file) => {
            expect(file.name).toBe("pocket.etx");
            const members = unzipSync(new Uint8Array(await readBlobBytes(await file.getBlob())));
            expect(members["MODELS/model07.yml"]).toBeUndefined();
            expect(members["MODELS/model59.yml"]).toBeDefined();
        });
        expect(download).not.toHaveBeenCalled();
        await button(wrapper, "Download native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Saving, destination and filename are unconfirmed"));
        expect(wrapper.get('[aria-label="Collection draft state"]').text()).toContain("Unsaved");
        await button(wrapper, "Undo collection command").trigger("click");
        expect(wrapper.text()).not.toContain("Changed native collection archive");
        expect(wrapper.get<HTMLInputElement>("#lifecycle-offline").element.checked).toBe(false);
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native collection archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Archive no-op: exact original"));
    });
});
