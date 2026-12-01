import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import BackupPanel from "../../src/features/backups/BackupPanel.vue";
import WorkspacePanel from "../../src/features/workspaces/WorkspacePanel.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";
import * as backupArchive from "../../src/features/backups/archive";
import * as browserStorage from "../../src/services/storage/browser";
import { LocalAccessError } from "../../src/services/storage/local";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const globals = { stubs: { UButton: { template: "<button><slot /></button>" } } };
async function source() {
    return captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("RADIO", [{ kind: "file", file: memoryFile("radio.yml", ["opaque"]) }]),
            },
            { kind: "directory", directory: memoryDirectory("MODELS", []) },
            {
                kind: "directory",
                directory: memoryDirectory("SCRIPTS", [{ kind: "file", file: memoryFile("old-backup.zip", ["old"]) }]),
            },
        ]),
    });
}

describe("backup review UI", () => {
    it("shows exclusions and checks output naming/destination acknowledgement without creating an archive", async () => {
        const wrapper = mount(BackupPanel, {
            props: { workspace: await source(), active: true, busy: false },
            global: globals,
        });
        await wrapper.get('input[value="configuration"]').setValue();
        expect(wrapper.get('[aria-label="Backup inventory"]').text()).toContain("Excluded");
        await wrapper.get("#backup-inventory-filter").setValue("excluded");
        expect(wrapper.get('[aria-label="Backup inventory"]').text()).toContain("SCRIPTS/old-backup.zip");
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Backup review readiness"]').text()).toContain("satisfied"),
        );
        await wrapper.get("#backup-filename").setValue("OLD-BACKUP.ZIP");
        expect(wrapper.text()).toContain("matches a recorded source");
        expect(wrapper.get('[aria-label="Backup review readiness"]').text()).toContain("blocked");
        expect(wrapper.text()).toContain("No backup archive has been created");
    });

    it("preserves review settings between operation views, but resets them for a different workspace", async () => {
        const wrapper = mount(WorkspacePanel, { props: { workspace: await source(), busy: false }, global: globals });
        await wrapper
            .findAll("button")
            .find((b) => b.text() === "Backup")!
            .trigger("click");
        await wrapper.get('input[value="configuration"]').setValue();
        await wrapper.get("#backup-filename").setValue("unique.zip");
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await wrapper
            .findAll("button")
            .find((b) => b.text() === "Inventory")!
            .trigger("click");
        await wrapper
            .findAll("button")
            .find((b) => b.text() === "Backup")!
            .trigger("click");
        expect(wrapper.get<HTMLInputElement>('input[value="configuration"]').element.checked).toBe(true);
        expect(wrapper.get<HTMLInputElement>("#backup-filename").element.value).toBe("unique.zip");
        const next = await captureWorkspace({ kind: "directory", directory: memoryDirectory("NEXT", []) });
        await wrapper.setProps({ workspace: next });
        expect(wrapper.get<HTMLInputElement>('input[value="full"]').element.checked).toBe(true);
        expect(wrapper.get<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(false);
    });

    it("separates generation from download, surfaces download failure and releases stale archives", async () => {
        const download = vi
            .spyOn(browserStorage, "downloadOriginal")
            .mockRejectedValue(new LocalAccessError("failed", "Download unavailable"));
        const wrapper = mount(BackupPanel, {
            props: { workspace: await source(), active: true, busy: false },
            global: globals,
        });
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Backup review readiness"]').text()).toContain("satisfied"),
        );
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Create backup archive")!
            .trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Backup export status"]').text()).toContain("generated in RAM, not saved"),
        );
        expect(download).not.toHaveBeenCalled();
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Download backup archive")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("Download unavailable"));
        expect(wrapper.get('[aria-label="Backup export status"]').text()).toContain("No saved backup is confirmed");
        download.mockResolvedValue();
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Download backup archive")!
            .trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Backup export status"]').text()).toContain(
                "cannot confirm the save or destination",
            ),
        );
        await wrapper.get("#backup-filename").setValue("another.zip");
        expect(wrapper.findAll("button").some((button) => button.text() === "Download backup archive")).toBe(false);
        expect(wrapper.get('[aria-label="Backup export status"]').text()).toContain("choices changed");
    });

    it("cancels generation without exposing a partial download or leaving busy state set", async () => {
        vi.spyOn(backupArchive, "generateBackup").mockImplementation(
            (_workspace, options) =>
                new Promise((_resolve, reject) => {
                    options.signal?.addEventListener("abort", () =>
                        reject(new DOMException("Cancelled", "AbortError")),
                    );
                }),
        );
        const wrapper = mount(BackupPanel, {
            props: { workspace: await source(), active: true, busy: false },
            global: globals,
        });
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Backup review readiness"]').text()).toContain("satisfied"),
        );
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Create backup archive")!
            .trigger("click");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Cancel archive generation")!
            .trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Backup export status"]').text()).toContain("generation cancelled"),
        );
        expect(wrapper.findAll("button").some((button) => button.text() === "Download backup archive")).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
});
