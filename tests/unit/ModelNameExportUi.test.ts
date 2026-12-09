import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelNameExport from "../../src/features/models/ModelNameExport.vue";
import * as exporting from "../../src/features/models/modelNameExport";
import type { PreparedModelNameExport } from "../../src/features/models/modelNameExport";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import * as browser from "../../src/services/storage/browser";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { LocalAccessError } from "../../src/services/storage/local";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const original =
    "semver: 2.12.4\r\nheader:\r\n  name: Old Plane # keep\r\n  modelId:\r\n    0:\r\n      val: 42\r\nfuture: 00100\r\n";
function button(wrapper: VueWrapper, text: string) {
    const result = wrapper.findAll("button").find((item) => item.text() === text);
    if (!result) throw new Error(`Missing button: ${text}`);
    return result;
}
async function source() {
    const workspace = await captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("MODELS", [
                    { kind: "file", file: memoryFile("model07.yml", [original]) },
                    { kind: "file", file: memoryFile("Old_Plane.txt", []) },
                    { kind: "file", file: memoryFile("New_Plane.txt", ["other notes"]) },
                ]),
            },
        ]),
    });
    const file = workspace.entries.find((entry) => entry.kind === "file" && entry.name === "model07.yml");
    if (file?.kind !== "file") throw new Error("Missing model");
    return { workspace, file };
}
async function widget() {
    const context = await source();
    const wrapper = mount(ModelNameExport, {
        props: {
            ...context,
            profileId: POCKET_2_12_4.id,
            originalName: "Old Plane",
            appliedName: "New Plane",
            revision: 1,
            pendingInput: false,
            busy: false,
        },
        global,
    });
    return { ...context, wrapper };
}
async function acknowledge(wrapper: VueWrapper) {
    const boxes = wrapper.findAll<HTMLInputElement>('input[type="checkbox"]');
    await boxes[0]!.setValue(true);
    await boxes[1]!.setValue(true);
}
async function prepare(wrapper: VueWrapper) {
    await acknowledge(wrapper);
    await button(wrapper, "Prepare native model file").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(true));
}

describe("reviewed native model-name export UI", () => {
    it("requires both reviews, separates prepare/download and reports browser failure or unconfirmed saving honestly", async () => {
        const download = vi
            .spyOn(browser, "downloadOriginal")
            .mockRejectedValue(new LocalAccessError("failed", "Download blocked"));
        const { wrapper, file } = await widget();
        expect(wrapper.get('[aria-label="Matching model notes"]').text()).toContain("captured empty file");
        expect(wrapper.get('[aria-label="Model notes warnings"]').text()).toContain("may belong to another model");
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
        await wrapper.findAll('input[type="checkbox"]')[0]!.setValue(true);
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
        await wrapper.findAll('input[type="checkbox"]')[1]!.setValue(true);
        await button(wrapper, "Prepare native model file").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("prepared in RAM, not saved"));
        expect(download).not.toHaveBeenCalled();
        await button(wrapper, "Download native model file").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("Download blocked"));
        download.mockImplementation(async (requested) => {
            expect(requested.name).toBe("model07.yml");
            const bytes = await readBlobBytes(await requested.getBlob());
            expect(new TextDecoder().decode(bytes)).toBe(original.replace("Old Plane #", '"New Plane" #'));
        });
        await button(wrapper, "Download native model file").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Native model export status"]').text()).toContain(
                "final filename are unconfirmed",
            ),
        );
        expect(new TextDecoder().decode(await readBlobBytes(file.data!))).toBe(original);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        await wrapper.findAll('input[type="checkbox"]')[0]!.setValue(false);
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
    });

    it("prepares no-op bytes exactly and releases output/acknowledgements for unapplied text or revision changes", async () => {
        const { wrapper } = await widget();
        await wrapper.setProps({ appliedName: "Old Plane" });
        await prepare(wrapper);
        expect(wrapper.get('[aria-label="Prepared native model file"]').text()).toContain(
            "exact original bytes retained",
        );
        await wrapper.setProps({ pendingInput: true });
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        expect(wrapper.findAll<HTMLInputElement>('input[type="checkbox"]').every((box) => !box.element.checked)).toBe(
            true,
        );
        await acknowledge(wrapper);
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
        await wrapper.setProps({ pendingInput: false });
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
        await prepare(wrapper);
        await wrapper.setProps({ revision: 2 });
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
    });

    it.each(["revision", "source", "profile"])(
        "cancels stale %s preparation without releasing busy before it settles",
        async (change) => {
            const context = await source();
            const result = await exporting.prepareModelNameExport(context.file, {
                profileId: POCKET_2_12_4.id,
                name: "New Plane",
            });
            let release!: (value: PreparedModelNameExport) => void;
            let signal: AbortSignal | undefined;
            vi.spyOn(exporting, "prepareModelNameExport").mockImplementation((_file, options) => {
                signal = options.signal;
                return new Promise((resolve) => {
                    release = resolve;
                });
            });
            const wrapper = mount(ModelNameExport, {
                props: {
                    ...context,
                    profileId: POCKET_2_12_4.id,
                    originalName: "Old Plane",
                    appliedName: "New Plane",
                    revision: 1,
                    pendingInput: false,
                    busy: false,
                },
                global,
            });
            await acknowledge(wrapper);
            await button(wrapper, "Prepare native model file").trigger("click");
            if (change === "source") await wrapper.setProps(await source());
            else if (change === "profile") await wrapper.setProps({ profileId: "" });
            else await wrapper.setProps({ revision: 2 });
            expect(signal?.aborted).toBe(true);
            expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
            release(result);
            await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
            expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        },
    );

    it("rejects a late successful result after explicit cancellation and aborts on unmount", async () => {
        const context = await source();
        const result = await exporting.prepareModelNameExport(context.file, {
            profileId: POCKET_2_12_4.id,
            name: "New Plane",
        });
        let release!: (value: PreparedModelNameExport) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(exporting, "prepareModelNameExport").mockImplementation((_file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        const wrapper = mount(ModelNameExport, {
            props: {
                ...context,
                profileId: POCKET_2_12_4.id,
                originalName: "Old Plane",
                appliedName: "New Plane",
                revision: 1,
                pendingInput: false,
                busy: false,
            },
            global,
        });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native model file").trigger("click");
        await button(wrapper, "Cancel native preparation").trigger("click");
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(result);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Native model export status"]').text()).toContain("preparation cancelled"),
        );
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        await button(wrapper, "Prepare native model file").trigger("click");
        wrapper.unmount();
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        release(result);
        await flushPromises();
    });

    it("blocks missing workspace identity or unsupported filenames and surfaces preparation/review mismatches", async () => {
        const { wrapper, file, workspace } = await widget();
        await wrapper.setProps({ workspace: { ...workspace, entries: [] } });
        await acknowledge(wrapper);
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
        expect(wrapper.text()).toContain("no longer belongs");
        const other = { ...file, name: "model7.yml", path: "MODELS/model7.yml" };
        await wrapper.setProps({ file: other, workspace: { ...workspace, entries: [other] } });
        expect(wrapper.text()).toContain("No filename or slot is invented");
        await wrapper.setProps({ file, workspace, originalName: "Wrong" });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native model file").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[role="alert"]').text()).toContain("differs from the reviewed original"),
        );
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        vi.spyOn(exporting, "prepareModelNameExport").mockRejectedValue(new Error("Captured data unavailable"));
        await wrapper.setProps({ originalName: "Old Plane" });
        await acknowledge(wrapper);
        await button(wrapper, "Prepare native model file").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("Captured data unavailable"));
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
});
