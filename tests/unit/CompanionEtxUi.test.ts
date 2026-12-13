import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import ModelNameExport from "../../src/features/models/ModelNameExport.vue";
import * as etx from "../../src/features/companion/document";
import * as browser from "../../src/services/storage/browser";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { LocalAccessError } from "../../src/services/storage/local";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const fixture = () =>
    readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/companion/pocket.etx"));
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
async function select(wrapper: VueWrapper, selector: string, file: File) {
    const input = wrapper.get<HTMLInputElement>(selector);
    Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
    await input.trigger("change");
}
async function source() {
    const workspace = await etx.openEtxDocument(new Blob([new Uint8Array(fixture())]), "pocket.etx");
    const file = workspace.entries.find((entry) => entry.path === "MODELS/model07.yml");
    if (file?.kind !== "file") throw new Error("Missing model");
    return { workspace, file };
}
async function widget() {
    const context = await source();
    return mount(ModelNameExport, {
        props: {
            ...context,
            profileId: POCKET_2_12_4.id,
            originalName: "Trainer",
            appliedName: "Trainer",
            revision: 0,
            pendingInput: false,
            busy: false,
        },
        global,
    });
}
async function acknowledge(wrapper: VueWrapper) {
    for (const box of wrapper.findAll('input[type="checkbox"]')) await box.setValue(true);
}

describe("Companion archive review lifecycle", () => {
    it("uses a dedicated selector and preserves captured original bytes even when ZIP inspection fails", async () => {
        const wrapper = mount(LocalFilesPanel, { global });
        const original = new File([new Uint8Array(fixture())], "pocket.etx");
        await select(wrapper, "#local-file-input", original);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Workspace inventory"]').text()).toContain("pocket.etx"),
        );
        expect(wrapper.get('[aria-label="Workspace inventory"]').text()).not.toContain("model07.yml");
        await select(wrapper, "#companion-file-input", original);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Workspace inventory"]').text()).toContain("MODELS/model07.yml"),
        );
        await select(wrapper, "#companion-file-input", new File(["broken ZIP"], "broken.etx"));
        await vi.waitFor(() => expect(wrapper.text()).toContain("not a complete ZIP32"));
        expect(wrapper.get('[aria-label="Workspace inventory"]').text()).toContain("MODELS/model07.yml");
        expect(wrapper.text()).toContain("Captured Companion original: broken.etx");
        const download = vi.spyOn(browser, "downloadOriginal").mockImplementation(async (file) => {
            expect(file.name).toBe("broken.etx");
            expect(new TextDecoder().decode(await readBlobBytes(await file.getBlob()))).toBe("broken ZIP");
        });
        await button(wrapper, "Download original Companion archive").trigger("click");
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(wrapper.text()).toContain("saving are unconfirmed"));
    });

    it("guards archive replacement with dirty draft review and keeps the old original on cancelled inspection", async () => {
        const wrapper = mount(LocalFilesPanel, { global });
        await select(wrapper, "#companion-file-input", new File([new Uint8Array(fixture())], "pocket.etx"));
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Workspace inventory"]').exists()).toBe(true));
        await button(wrapper, "Models").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Read-only catalogue"));
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(wrapper.text()).toContain("Pinned subset checked"));
        await wrapper.get('button[aria-label="Inspect model file MODELS/model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Start RAM-only model draft"));
        await button(wrapper, "Start RAM-only model draft").trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
        await wrapper.get("#draft-model-name").setValue("Pending");
        const opening = vi.spyOn(etx, "openEtxDocument").mockImplementation(
            (_blob, _name, options) =>
                new Promise((_resolve, reject) => {
                    options?.signal?.addEventListener("abort", () =>
                        reject(new LocalAccessError("cancelled", "Companion inspection cancelled.")),
                    );
                }),
        );
        await select(wrapper, "#companion-file-input", new File([new Uint8Array(fixture())], "next.etx"));
        expect(opening).not.toHaveBeenCalled();
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Pending");
        await select(wrapper, "#companion-file-input", new File([new Uint8Array(fixture())], "next.etx"));
        await button(wrapper, "Discard draft and continue").trigger("click");
        await vi.waitFor(() => expect(opening).toHaveBeenCalledOnce());
        expect(wrapper.get("#companion-file-input").attributes("disabled")).toBeDefined();
        await button(wrapper, "Cancel capture").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Companion inspection cancelled"));
        expect(wrapper.text()).toContain("Captured Companion original: pocket.etx");
        expect(wrapper.text()).not.toContain("Captured Companion original: next.etx");
    });

    it("separates no-op native prepare/download and invalidates archive output/acknowledgements on review changes", async () => {
        const wrapper = await widget();
        const download = vi.spyOn(browser, "downloadOriginal").mockImplementation(async (file) => {
            expect(file.name).toBe("pocket.etx");
            expect(Array.from(new Uint8Array(await readBlobBytes(await file.getBlob())))).toEqual(
                Array.from(fixture()),
            );
        });
        expect(button(wrapper, "Prepare native Companion archive").attributes("disabled")).toBeDefined();
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native Companion archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Archive no-op: exact original"));
        expect(download).not.toHaveBeenCalled();
        await button(wrapper, "Download native Companion archive").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Saving, destination and filename are unconfirmed"));
        await wrapper.setProps({ pendingInput: true });
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        expect(wrapper.findAll<HTMLInputElement>('input[type="checkbox"]').every((box) => !box.element.checked)).toBe(
            true,
        );
    });

    it("never publishes a stale or cancelled native archive or releases shared busy before preparation settles", async () => {
        const context = await source();
        const prepared = await etx.prepareEtxExport(context.workspace, context.file, {
            profileId: POCKET_2_12_4.id,
            name: "Trainer",
        });
        let release!: (value: etx.PreparedEtxExport) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(etx, "prepareEtxExport").mockImplementation((_workspace, _file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        const wrapper = await widget();
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native Companion archive").trigger("click");
        await wrapper.setProps({ revision: 1 });
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(prepared);
        await flushPromises();
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
    });
});
