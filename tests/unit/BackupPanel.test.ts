import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import BackupPanel from "../../src/features/backups/BackupPanel.vue";
import WorkspacePanel from "../../src/features/workspaces/WorkspacePanel.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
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
});
