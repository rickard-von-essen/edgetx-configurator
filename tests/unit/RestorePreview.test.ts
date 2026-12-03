import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import RestorePreview from "../../src/features/backups/RestorePreview.vue";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import { generateBackup } from "../../src/features/backups/archive";
import * as inspection from "../../src/features/backups/inspection";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };

async function archive(many = false) {
    const workspace = await captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("MODELS", [
                    { kind: "directory", directory: memoryDirectory("EMPTY", []) },
                    ...Array.from({ length: many ? 101 : 1 }, (_, index) => ({
                        kind: "file" as const,
                        file: memoryFile(`notes-${index}.txt`, ["notes"]),
                    })),
                ]),
            },
            { kind: "file", file: memoryFile("excluded.bin", [new Uint8Array([0, 255])]) },
        ]),
    });
    const generated = await generateBackup(workspace, {
        scope: "configuration",
        filename: "backup.zip",
        outsideSource: true,
    });
    return new File([generated.blob], "saved.zip", { type: "application/zip" });
}

describe("read-only restore preview", () => {
    it("publishes only verified payload inventory/exclusions, paginates it, and clears stale previews on a new invalid file", async () => {
        const wrapper = mount(RestorePreview, { props: { busy: false }, global });
        const input = wrapper.get<HTMLInputElement>("#backup-inspection-file");
        Object.defineProperty(input.element, "files", { configurable: true, value: [await archive(true)] });
        await input.trigger("change");
        expect(wrapper.find('[aria-label="Verified restore inventory"]').exists()).toBe(false);
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Inspect backup archive")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Verified restore inventory"]').exists()).toBe(true));
        expect(wrapper.get('[aria-label="Verified restore inventory"]').findAll("tbody tr")).toHaveLength(100);
        expect(wrapper.get('[aria-label="Restore exclusions"]').text()).toContain("excluded.bin");
        expect(wrapper.text()).toContain("not authenticity");
        expect(wrapper.text()).toContain("not requalified");
        expect(wrapper.text()).toContain("Radio restore/apply remains disabled");
        await wrapper.get('[aria-label="Next restore inventory page"]').trigger("click");
        expect(wrapper.get('[aria-label="Verified restore inventory"]').findAll("tbody tr")).toHaveLength(3);
        Object.defineProperty(input.element, "files", { value: [new File(["bad"], "broken.zip")] });
        await input.trigger("change");
        expect(wrapper.find('[aria-label="Verified restore inventory"]').exists()).toBe(false);
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Inspect backup archive")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("Backup rejected"));
        expect(wrapper.find('[aria-label="Verified restore inventory"]').exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });

    it("cancels inspection, releases busy gating, and never opens a folder or publishes a partial preview", async () => {
        const file = await archive();
        const picker = vi.fn(() => {
            throw new Error("No write or directory access is allowed");
        });
        vi.stubGlobal("showDirectoryPicker", picker);
        vi.spyOn(inspection, "inspectBackup").mockImplementation(
            (_blob, options) =>
                new Promise((_resolve, reject) => {
                    options?.signal?.addEventListener("abort", () =>
                        reject(new DOMException("Cancelled", "AbortError")),
                    );
                }),
        );
        const wrapper = mount(LocalFilesPanel, { global });
        const input = wrapper.get<HTMLInputElement>("#backup-inspection-file");
        Object.defineProperty(input.element, "files", { value: [file] });
        await input.trigger("change");
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Inspect backup archive")!
            .trigger("click");
        expect(wrapper.get("#local-file-input").attributes("disabled")).toBeDefined();
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Cancel backup inspection")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#local-file-input").attributes("disabled")).toBeUndefined());
        expect(wrapper.get('[aria-label="Backup inspection status"]').text()).toContain("cancelled");
        expect(wrapper.find('[aria-label="Verified restore inventory"]').exists()).toBe(false);
        expect(picker).not.toHaveBeenCalled();
    });

    it("rejects late results after unmounting and aborts their byte reads", async () => {
        const file = await archive();
        let signal: AbortSignal | undefined;
        vi.spyOn(inspection, "inspectBackup").mockImplementation((_blob, options) => {
            signal = options?.signal;
            return new Promise((_resolve, reject) =>
                signal?.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError"))),
            );
        });
        const wrapper = mount(RestorePreview, { props: { busy: false }, global });
        const input = wrapper.get<HTMLInputElement>("#backup-inspection-file");
        Object.defineProperty(input.element, "files", { value: [file] });
        await input.trigger("change");
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Inspect backup archive")!
            .trigger("click");
        wrapper.unmount();
        expect(signal?.aborted).toBe(true);
    });
});
