import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import { unzipSync } from "fflate";
import ModelDraftPanel from "../../src/features/models/ModelDraftPanel.vue";
import ModelNameExport from "../../src/features/models/ModelNameExport.vue";
import ModelNotesEditor from "../../src/features/models/ModelNotesEditor.vue";
import * as bundling from "../../src/features/models/modelBundle";
import type { PreparedModelBundle } from "../../src/features/models/modelBundle";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import * as snapshot from "../../src/services/storage/snapshot";
import * as browser from "../../src/services/storage/browser";
import { memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const profileId = POCKET_2_12_4.id;
const model =
    "semver: 2.12.4\r\nheader:\r\n  name: Old Plane\r\ntimers:\r\n  0:\r\n    start: 0030\r\n    mode: ON\r\n    swtch: SA0\r\n    value: -7\r\n";
function button(wrapper: VueWrapper, text: string) {
    const result = wrapper.findAll("button").find((item) => item.text() === text);
    if (!result) throw new Error(`Missing button: ${text}`);
    return result;
}
async function source(notes: BlobPart[] = ["Original\r\nnotes\r\n"]) {
    const workspace = await captureWorkspace({
        kind: "files",
        name: "Test",
        files: [
            memoryFile("model07.yml", [model]),
            memoryFile("Old_Plane.txt", notes),
            memoryFile("Old Plane.txt", ["alternate notes"]),
        ],
    });
    const file = workspace.entries[0];
    if (file?.kind !== "file") throw new Error("Missing model");
    return { workspace, file };
}
async function panel() {
    const context = await source();
    const wrapper = mount(ModelDraftPanel, { props: { ...context, profileId, busy: false }, global });
    await vi.waitFor(() => expect(wrapper.find("#draft-model-name").exists()).toBe(true));
    return { wrapper, ...context };
}
async function reviews(wrapper: VueWrapper) {
    for (const box of wrapper.findAll('input[type="checkbox"]')) await box.setValue(true);
}

describe("timer/notes UI and reviewed bundle lifecycle", () => {
    it("shares typed trigger choices with raw pending input and preserves atomic notes/history guards", async () => {
        const { wrapper } = await panel();
        const picker = wrapper.get("#draft-timer-0-swtch-picker");
        expect(wrapper.get<HTMLSelectElement>("#draft-timer-0-swtch-picker").element.value).toBe("SA0");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        await picker.setValue("!SC1");
        expect(wrapper.get<HTMLInputElement>("#draft-timer-0-swtch").element.value).toBe("!SC1");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        expect(button(wrapper, "Undo draft command").attributes("disabled")).toBeDefined();
        await wrapper.get("#notes-source").setValue("1");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-notes").exists()).toBe(true));
        await wrapper.get("#draft-model-notes").setValue("Pending notes");
        await wrapper.get("#draft-timer-0-start").setValue("");
        await button(wrapper, "Apply timers to RAM draft").trigger("click");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').findAll("tbody tr")).toHaveLength(0);
        expect(wrapper.get<HTMLSelectElement>("#draft-timer-0-swtch-picker").element.value).toBe("!SC1");
        await wrapper.get("#draft-timer-0-start").setValue("120");
        await button(wrapper, "Apply timers to RAM draft").trigger("click");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("!SC1");
        expect(wrapper.get<HTMLTextAreaElement>("#draft-model-notes").element.value).toBe("Pending notes");
        await button(wrapper, "Apply notes to RAM draft").trigger("click");
        await button(wrapper, "Undo draft command").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-timer-0-swtch").element.value).toBe("SA0");
        expect(wrapper.get<HTMLSelectElement>("#draft-timer-0-swtch-picker").element.value).toBe("SA0");
        await button(wrapper, "Redo draft command").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#draft-timer-0-swtch-picker").element.value).toBe("!SC1");
        const download = vi.spyOn(browser, "downloadOriginal").mockImplementation(async (file) => {
            expect(new TextDecoder().decode(await snapshot.readBlobBytes(await file.getBlob()))).toBe(
                model.replace("start: 0030", "start: 120").replace("swtch: SA0", 'swtch: "!SC1"'),
            );
        });
        const exporting = wrapper.findComponent(ModelNameExport);
        await reviews(exporting);
        await button(wrapper, "Prepare native model file").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(true));
        await button(wrapper, "Download native model file").trigger("click");
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
        await picker.setValue("L64");
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        expect(button(wrapper, "Prepare native model file").attributes("disabled")).toBeDefined();
    });
    it("does not normalize a current legacy trigger or insert pickers for absent timer fields", async () => {
        const context = await source();
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Legacy trigger",
            files: [memoryFile("model07.yml", [model.replace("swtch: SA0", "swtch: \\!SB0")])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing model");
        const wrapper = mount(ModelDraftPanel, {
            props: { ...context, workspace, file, profileId, busy: false },
            global,
        });
        await vi.waitFor(() => expect(wrapper.find("#draft-timer-0-swtch-picker").exists()).toBe(true));
        await wrapper.get("#draft-timer-0-swtch-picker").setValue("\\!SB0");
        expect(wrapper.get<HTMLInputElement>("#draft-timer-0-swtch").element.value).toBe("\\!SB0");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        expect(wrapper.find("#draft-timer-1-swtch-picker").exists()).toBe(false);
        await wrapper.setProps({ busy: true });
        expect(wrapper.get("#draft-timer-0-swtch-picker").attributes("disabled")).toBeDefined();
    });
    it("validates all pending model fields atomically without discarding notes text, and keeps missing fields explicit", async () => {
        const { wrapper } = await panel();
        expect(wrapper.find("#draft-model-notes").exists()).toBe(false);
        expect(wrapper.get('[aria-label="Model timer editor"]').text()).toContain("persistent: absent / read-only");
        await wrapper.get("#notes-source").setValue("1");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-notes").exists()).toBe(true));
        expect(wrapper.get<HTMLTextAreaElement>("#draft-model-notes").element.value).toBe("Original\nnotes\n");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
        await wrapper.get("#draft-model-notes").setValue("<b>pending notes</b>");
        await wrapper.get("#draft-model-name").setValue("New Plane");
        await wrapper.get("#draft-timer-0-start").setValue("");
        await button(wrapper, "Apply name to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("enter an integer, not blank text");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').findAll("tbody tr")).toHaveLength(0);
        await wrapper.get("#draft-timer-0-start").setValue("40000");
        await button(wrapper, "Apply timers to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("0..32399");
        await wrapper.get("#draft-timer-0-start").setValue("120");
        await button(wrapper, "Apply timers to RAM draft").trigger("click");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("New Plane");
        expect(wrapper.get('[aria-label="Draft semantic changes"]').text()).toContain("120");
        expect(wrapper.get<HTMLTextAreaElement>("#draft-model-notes").element.value).toBe("<b>pending notes</b>");
        expect(wrapper.find('[aria-label="Model notes editor"] b').exists()).toBe(false);
        expect(button(wrapper, "Undo draft command").attributes("disabled")).toBeDefined();
        await button(wrapper, "Apply notes to RAM draft").trigger("click");
        await button(wrapper, "Undo draft command").trigger("click");
        expect(wrapper.get<HTMLInputElement>("#draft-model-name").element.value).toBe("Old Plane");
        expect(wrapper.get<HTMLTextAreaElement>("#draft-model-notes").element.value).toBe("<b>pending notes</b>");
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: true }]);
        await button(wrapper, "Reset draft to original").trigger("click");
        expect(wrapper.get<HTMLSelectElement>("#notes-source").element.value).toBe("");
        expect(wrapper.find("#draft-model-notes").exists()).toBe(false);
        expect(wrapper.emitted("guard")?.at(-1)).toMatchObject([{ dirty: false }]);
    });

    it("requires explicit ambiguous source selection, downloads only reviewed members and invalidates on later notes input", async () => {
        const { wrapper } = await panel();
        const download = vi.spyOn(browser, "downloadOriginal").mockImplementation(async (file) => {
            const members = unzipSync(new Uint8Array(await snapshot.readBlobBytes(await file.getBlob())));
            expect(Object.keys(members)).toEqual(["MODELS/model07.yml", "MODELS/New_Plane.txt"]);
            expect(new TextDecoder().decode(members["MODELS/New_Plane.txt"])).toBe("Changed\r\nnotes\r\n");
            expect(new TextDecoder().decode(members["MODELS/model07.yml"])).toBe(
                model.replace("Old Plane", '"New Plane"'),
            );
        });
        await wrapper.get("#model-export-kind").setValue("bundle");
        expect(wrapper.text()).toContain("Select and apply a supported notes draft");
        await wrapper.get("#notes-source").setValue("1");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-notes").exists()).toBe(true));
        await wrapper.get("#draft-model-name").setValue("New Plane");
        await button(wrapper, "Apply name to RAM draft").trigger("click");
        await wrapper.get("#draft-model-notes").setValue("Changed\nnotes\n");
        await button(wrapper, "Apply notes to RAM draft").trigger("click");
        const exporting = wrapper.findComponent(ModelNameExport);
        await reviews(exporting);
        await button(wrapper, "Prepare model and notes bundle").trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(true));
        expect(download).not.toHaveBeenCalled();
        await button(wrapper, "Download model and notes bundle").trigger("click");
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
        expect(wrapper.get('[aria-label="Model draft state"]').text()).toContain("Unsaved");
        await wrapper.get("#draft-model-notes").setValue("Later unapplied text");
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        expect(exporting.findAll<HTMLInputElement>('input[type="checkbox"]').every((box) => !box.element.checked)).toBe(
            true,
        );
        expect(button(wrapper, "Prepare model and notes bundle").attributes("disabled")).toBeDefined();
    });

    it("keeps oversized notes read-only with raw-original download and creates new empty notes only after explicit Apply", async () => {
        const context = await source(["x".repeat(2049)]);
        const wrapper = mount(ModelNotesEditor, {
            props: {
                workspace: context.workspace,
                originalName: "Old Plane",
                appliedName: "New Plane",
                busy: false,
                resetRevision: 0,
            },
            global,
        });
        const download = vi.spyOn(browser, "downloadOriginal").mockResolvedValue();
        await wrapper.get("#notes-source").setValue("1");
        await vi.waitFor(() => expect(wrapper.text()).toContain("2048-byte reader limit"));
        expect(wrapper.find("#draft-model-notes").exists()).toBe(false);
        await button(wrapper, "Download original notes bytes").trigger("click");
        expect(download).toHaveBeenCalledOnce();
        await wrapper.get("#notes-source").setValue("new");
        await vi.waitFor(() => expect(wrapper.find("#draft-model-notes").exists()).toBe(true));
        expect(wrapper.text()).toContain("file is absent until explicitly applied");
        await button(wrapper, "Apply notes to RAM draft").trigger("click");
        expect(wrapper.text()).toContain("file exists in this RAM draft");
        expect(wrapper.emitted("change")?.at(-1)).toMatchObject([
            { dirty: true, selection: { sourceId: undefined, text: "" } },
        ]);
        await button(wrapper, "Undo notes command").trigger("click");
        expect(wrapper.emitted("change")?.at(-1)).toMatchObject([{ dirty: false, selection: undefined }]);
    });

    it("rejects stale notes reads without releasing shared busy before the operation settles", async () => {
        const context = await source();
        let release!: (value: ArrayBuffer) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(snapshot, "readBlobBytes").mockImplementation((_blob, passedSignal) => {
            signal = passedSignal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        const wrapper = mount(ModelNotesEditor, {
            props: {
                workspace: context.workspace,
                originalName: "Old Plane",
                appliedName: "New Plane",
                busy: false,
                resetRevision: 0,
            },
            global,
        });
        await wrapper.get("#notes-source").setValue("1");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        await wrapper.setProps({ resetRevision: 1 });
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(new TextEncoder().encode("Late notes").buffer);
        await flushPromises();
        expect(wrapper.find("#draft-model-notes").exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });

    it.each(["notes", "cancel", "unmount"])("does not publish a late bundle after %s changes", async (change) => {
        const context = await source();
        const selection = { sourceId: 1, text: "Original\nnotes\n" };
        const result = await bundling.prepareModelBundle(context.workspace, context.file, {
            profileId,
            name: "New Plane",
            edits: [],
            notes: selection,
        });
        let release!: (value: PreparedModelBundle) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(bundling, "prepareModelBundle").mockImplementation((_workspace, _file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        const wrapper = mount(ModelNameExport, {
            props: {
                ...context,
                profileId,
                originalName: "Old Plane",
                appliedName: "New Plane",
                revision: 1,
                pendingInput: false,
                busy: false,
                notesSelection: selection,
            },
            global,
        });
        await wrapper.get("#model-export-kind").setValue("bundle");
        await reviews(wrapper);
        await button(wrapper, "Prepare model and notes bundle").trigger("click");
        if (change === "notes") await wrapper.setProps({ notesSelection: { ...selection, text: "Changed" } });
        else if (change === "cancel") await button(wrapper, "Cancel native preparation").trigger("click");
        else wrapper.unmount();
        expect(signal?.aborted).toBe(true);
        if (change !== "unmount") expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(result);
        await flushPromises();
        expect(wrapper.find('[aria-label="Prepared native model file"]').exists()).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });
});
