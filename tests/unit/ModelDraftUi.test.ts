import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import WorkspacePanel from "../../src/features/workspaces/WorkspacePanel.vue";
import ModelDraftPanel from "../../src/features/models/ModelDraftPanel.vue";
import ModelNameExport from "../../src/features/models/ModelNameExport.vue";
import * as exporting from "../../src/features/models/modelNameExport";
import type { PreparedModelNameExport } from "../../src/features/models/modelNameExport";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import type { RawWorkspace, WorkspaceFile } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import * as browser from "../../src/services/storage/browser";
import * as snapshot from "../../src/services/storage/snapshot";
import { LocalAccessError } from "../../src/services/storage/local";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("showDirectoryPicker", vi.fn());
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const original = "# keep\r\nsemver: 2.12.4\r\nheader:\r\n  name: Trainer # name comment\r\nfuture: 00100\r\n";
function button(wrapper: VueWrapper, text: string) {
    const result = wrapper.findAll("button").find((item) => item.text() === text);
    if (!result) throw new Error(`Missing button: ${text}`);
    return result;
}
async function selectFiles(wrapper: VueWrapper, files: File[]) {
    const input = wrapper.get<HTMLInputElement>("#local-file-input");
    Object.defineProperty(input.element, "files", { configurable: true, value: files });
    await input.trigger("change");
}
async function openRoot(notes: File[] = []) {
    const wrapper = mount(LocalFilesPanel, { global });
    await selectFiles(wrapper, [
        new File([original], "model07.yml"),
        new File([original], "model09.yml"),
        new File([original.replace("2.12.4", "99.0.0")], "future.yml"),
        ...notes,
    ]);
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Workspace inventory"]').exists()).toBe(true));
    await button(wrapper, "Models").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Model catalogue"]').exists()).toBe(true));
    return wrapper;
}
async function startDraft(wrapper: VueWrapper) {
    await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
    await vi.waitFor(() => expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Pinned subset"));
    await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
    await button(wrapper, "Start RAM-only model draft").trigger("click");
    await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
}
async function applyName(wrapper: VueWrapper, name = "Test") {
    await wrapper.get("#draft-model-name").setValue(name);
    await button(wrapper, "Apply name to RAM draft").trigger("click");
}
function unloadBlocked() {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
}
async function modelFile(text = original): Promise<{ workspace: RawWorkspace; file: WorkspaceFile }> {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Test",
        files: [memoryFile("model07.yml", [text])],
    });
    const entry = workspace.entries[0];
    if (entry?.kind !== "file") throw new Error("Missing model file");
    return { workspace, file: entry };
}

describe("RAM draft UI and discard protection", () => {
    it("protects unapplied notes and explicit empty notes creation through root navigation and beforeunload", async () => {
        const wrapper = await openRoot();
        await startDraft(wrapper);
        await wrapper.get("#notes-source").setValue("new");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-notes").exists()).toBe(true));
        await wrapper.get("#draft-model-notes").setValue("Unapplied notes");
        expect(unloadBlocked()).toBe(true);
        await button(wrapper, "Inventory").trigger("click");
        expect(wrapper.text()).toContain("Discard unsaved model draft?");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLTextAreaElement>("#draft-model-notes").element.value).toBe("Unapplied notes");
        await button(wrapper, "Discard unapplied notes text").trigger("click");
        expect(unloadBlocked()).toBe(false);
        await button(wrapper, "Apply notes to RAM draft").trigger("click");
        expect(unloadBlocked()).toBe(true);
        await button(wrapper, "Inventory").trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        expect(wrapper.find("#draft-model-notes").exists()).toBe(false);
        expect(unloadBlocked()).toBe(false);
    });

    it("validates names without truncation, reviews exact tokens, undoes/resets, and never changes captured originals", async () => {
        const download = vi.spyOn(browser, "downloadOriginal").mockResolvedValue();
        const wrapper = await openRoot();
        expect(wrapper.findAll("button").some((item) => item.text() === "Start RAM-only model draft")).toBe(false);
        await startDraft(wrapper);
        expect(unloadBlocked()).toBe(false);
        await applyName(wrapper);
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("Trainer");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("Test");
        expect(wrapper.get('[aria-label="Draft file review"]').text()).toContain('"Test"');
        expect(wrapper.get('[aria-label="Native scalar inventory"]').text()).toContain("Trainer");
        expect(unloadBlocked()).toBe(true);

        await wrapper.get("#draft-model-name").setValue("TooLongModel");
        await button(wrapper, "Apply name to RAM draft").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("TooLongModel");
        expect(wrapper.text()).toContain("without truncation");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("Test");
        expect(button(wrapper, "Undo draft command").attributes("disabled")).toBeDefined();
        await button(wrapper, "Discard unapplied text").trigger("click");
        await button(wrapper, "Undo draft command").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Trainer");
        expect(unloadBlocked()).toBe(false);
        await button(wrapper, "Redo draft command").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Test");
        await button(wrapper, "Reset draft to original").trigger("click");
        expect(wrapper.get('[aria-label="Draft file review"]').text()).toContain("identical");
        expect(unloadBlocked()).toBe(false);

        const workspace = wrapper.findComponent(WorkspacePanel).props("workspace");
        const file = workspace.entries.find((entry) => entry.kind === "file" && entry.name === "model07.yml");
        if (file?.kind !== "file" || !file.data) throw new Error("Missing captured original");
        expect(new TextDecoder().decode(await snapshot.readBlobBytes(file.data))).toBe(original);
        expect(download).not.toHaveBeenCalled();
        wrapper.unmount();
        expect(unloadBlocked()).toBe(false);
    });

    it.each(["model", "profile", "view", "draft", "workspace"] as const)(
        "reviews %s navigation, keeps the draft on cancel, and discards only after explicit confirmation",
        async (target) => {
            const wrapper = await openRoot();
            await startDraft(wrapper);
            await applyName(wrapper);
            async function navigate() {
                if (target === "model")
                    await wrapper.get('[aria-label="Inspect model file model09.yml"]').trigger("click");
                else if (target === "profile") await wrapper.get("#model-profile").setValue("");
                else
                    await button(
                        wrapper,
                        target === "view" ? "Inventory" : target === "draft" ? "Close model draft" : "Close workspace",
                    ).trigger("click");
            }
            await navigate();
            expect(wrapper.text()).toContain("Discard unsaved model draft?");
            expect(wrapper.get("#local-file-input").attributes("disabled")).toBeDefined();
            expect(wrapper.get("#draft-model-name").attributes("disabled")).toBeDefined();
            await button(wrapper, "Keep model draft").trigger("click");
            expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Test");
            expect(unloadBlocked()).toBe(true);
            await navigate();
            await button(wrapper, "Discard draft and continue").trigger("click");
            await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(false));
            expect(unloadBlocked()).toBe(false);
            if (target === "view") expect(wrapper.find('[aria-label="Workspace inventory"]').exists()).toBe(true);
            if (target === "workspace") expect(wrapper.findComponent(WorkspacePanel).exists()).toBe(false);
            if (target === "profile") expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe("");
            if (target === "model")
                await vi.waitFor(() => expect(wrapper.text()).toContain("Native model details: model09.yml"));
        },
    );

    it("protects unapplied invalid text from source replacement, before any new capture", async () => {
        const wrapper = await openRoot();
        await startDraft(wrapper);
        await wrapper.get("#draft-model-name").setValue("invalid-name-too-long");
        expect(unloadBlocked()).toBe(true);
        const next = new File(["next"], "other.txt");
        await selectFiles(wrapper, [next]);
        expect(wrapper.text()).toContain("replace the workspace with selected files");
        expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("model07.yml");
        await button(wrapper, "Keep model draft").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("invalid-name-too-long");
        await selectFiles(wrapper, [next]);
        await button(wrapper, "Discard draft and continue").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[aria-label="Workspace inventory"]').text()).toContain("other.txt"));
        expect(wrapper.get('[aria-label="Workspace inventory"]').text()).not.toContain("model07.yml");
        expect(unloadBlocked()).toBe(false);
    });

    it("defers directory permission selection until the explicit discard-and-continue action", async () => {
        const picker = vi.spyOn(browser, "selectDirectory").mockResolvedValue(memoryDirectory("NEXT", []));
        const wrapper = await openRoot();
        await startDraft(wrapper);
        await applyName(wrapper);
        await button(wrapper, "Select directory (read-only)").trigger("click");
        expect(picker).not.toHaveBeenCalled();
        await button(wrapper, "Keep model draft").trigger("click");
        expect(picker).not.toHaveBeenCalled();
        await button(wrapper, "Select directory (read-only)").trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Selected directory: NEXT"));
        expect(picker).toHaveBeenCalledOnce();
    });

    it("offers no draft for an unsupported model even with explicit Pocket context", async () => {
        const wrapper = await openRoot();
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() => expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Pinned subset"));
        await wrapper.get('[aria-label="Inspect model file future.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        expect(wrapper.text()).toContain("unsupported-version");
        expect(wrapper.findAll("button").some((item) => item.text() === "Start RAM-only model draft")).toBe(false);
    });

    it("keeps the original workspace when a picker is cancelled after explicit draft discard", async () => {
        vi.spyOn(browser, "selectDirectory").mockRejectedValue(
            new LocalAccessError("cancelled", "Selection cancelled."),
        );
        const wrapper = await openRoot();
        await startDraft(wrapper);
        await applyName(wrapper);
        const captured = wrapper.findComponent(WorkspacePanel).props("workspace");
        await button(wrapper, "Select directory (read-only)").trigger("click");
        await button(wrapper, "Discard draft and continue").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("Selection cancelled."));
        expect(wrapper.findComponent(WorkspacePanel).props("workspace")).toBe(captured);
        expect(wrapper.find("#draft-model-name").exists()).toBe(false);
        expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Trainer");
        expect(unloadBlocked()).toBe(false);
    });

    it("surfaces the approved history bound while retaining reset to the original", async () => {
        const source = await modelFile();
        const wrapper = mount(ModelDraftPanel, {
            props: { file: source.file, workspace: source.workspace, profileId: POCKET_2_12_4.id, busy: false },
            global,
        });
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
        for (let index = 0; index < 101; index++) await applyName(wrapper, `N${index}`);
        expect(wrapper.text()).toContain("100 undo steps");
        expect(wrapper.text()).toContain("1 oldest undo step(s) discarded");
        await button(wrapper, "Reset draft to original").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Trainer");
        expect(wrapper.text()).not.toContain("oldest undo step(s) discarded");
    });

    it("shares native preparation busy state across source, navigation, draft and inspection controls", async () => {
        vi.stubGlobal("crypto", webcrypto);
        const wrapper = await openRoot();
        await startDraft(wrapper);
        await applyName(wrapper);
        const workspace = wrapper.findComponent(WorkspacePanel).props("workspace");
        const file = workspace.entries.find((entry) => entry.kind === "file" && entry.name === "model07.yml");
        if (file?.kind !== "file") throw new Error("Missing captured model");
        const prepared = await exporting.prepareModelNameExport(file, { profileId: POCKET_2_12_4.id, name: "Test" });
        let release!: (value: PreparedModelNameExport) => void;
        vi.spyOn(exporting, "prepareModelNameExport").mockImplementation(
            () =>
                new Promise((resolve) => {
                    release = resolve;
                }),
        );
        const native = wrapper.findComponent(ModelNameExport);
        for (const box of native.findAll<HTMLInputElement>('input[type="checkbox"]')) await box.setValue(true);
        await button(wrapper, "Prepare native model file").trigger("click");
        expect(wrapper.get("#local-file-input").attributes("disabled")).toBeDefined();
        expect(wrapper.get("#backup-inspection-file").attributes("disabled")).toBeDefined();
        expect(wrapper.get("#draft-model-name").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Inventory").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Close workspace").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Cancel native preparation").attributes("disabled")).toBeUndefined();
        release(prepared);
        await vi.waitFor(() => expect(wrapper.get("#local-file-input").attributes("disabled")).toBeUndefined());
        expect(wrapper.get('[aria-label="Prepared native model file"]').text()).toContain("model07.yml");
        expect(wrapper.get('[aria-label="Model draft state"]').text()).toContain("Unsaved");
        expect(unloadBlocked()).toBe(true);
    });

    it("rejects late initialization after file replacement and aborts unfinished reads on unmount", async () => {
        const first = await modelFile();
        const secondText = original.replace("Trainer", "Other");
        const second = await modelFile(secondText);
        let release!: (bytes: ArrayBuffer) => void;
        let firstSignal: AbortSignal | undefined;
        const read = vi
            .spyOn(snapshot, "readBlobBytes")
            .mockImplementationOnce((_blob, signal) => {
                firstSignal = signal;
                return new Promise((resolve) => {
                    release = resolve;
                });
            })
            .mockResolvedValueOnce(new TextEncoder().encode(secondText).buffer);
        const wrapper = mount(ModelDraftPanel, {
            props: { file: first.file, workspace: first.workspace, profileId: POCKET_2_12_4.id, busy: false },
            global,
        });
        await wrapper.setProps({ file: second.file, workspace: second.workspace });
        await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
        expect(firstSignal?.aborted).toBe(true);
        release(new TextEncoder().encode(original).buffer);
        await flushPromises();
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Other");
        let lastSignal: AbortSignal | undefined;
        read.mockImplementationOnce((_blob, signal) => {
            lastSignal = signal;
            return new Promise(() => {});
        });
        await wrapper.setProps({ file: first.file, workspace: first.workspace });
        wrapper.unmount();
        expect(lastSignal?.aborted).toBe(true);
        expect(wrapper.emitted("guard")?.at(-1)).toEqual([undefined]);
    });
});
import { webcrypto } from "node:crypto";
