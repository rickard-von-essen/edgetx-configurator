import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { browseModels, inspectModelFile } from "../../src/features/models/catalogue";
import ModelBrowser from "../../src/features/models/ModelBrowser.vue";
import ModelReferenceInspection from "../../src/features/models/ModelReferenceInspection.vue";
import ModelOutputsWorkbenchPanel from "../../src/features/models/ModelOutputsWorkbenchPanel.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { replaceRadioChecksum } from "../../src/domain/edgetx/checksum";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";
import * as snapshot from "../../src/services/storage/snapshot";
import { webcrypto } from "node:crypto";
import LocalFilesPanel from "../../src/features/local-files/LocalFilesPanel.vue";
import * as browserStorage from "../../src/services/storage/browser";
import { createModelOutputsDraft } from "../../src/features/models/modelOutputs";

enableAutoUnmount(afterEach);
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const model = `semver: 2.12.4
header:
  name: Trainer
  labels: Work,Test
  modelId:
    0:
      val: 42
timers:
  0:
    name: Tst
    mode: ON
    start: 60
expoData:
  - chn: 0
    srcRaw: Ail
    weight: 100
mixData:
  - destCh: 0
    srcRaw: I0
    weight: 75
limitData:
  0:
    name: Ail
moduleData:
  0:
    type: TYPE_CROSSFIRE
futureData:
  unowned: 00100
`;
const radio = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/native/RADIO/radio.yml"),
    "utf8",
);
async function source(radioData: BlobPart = radio) {
    return captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("RADIO", [{ kind: "file", file: memoryFile("radio.yml", [radioData]) }]),
            },
            {
                kind: "directory",
                directory: memoryDirectory("MODELS", [
                    { kind: "file", file: memoryFile("model07.yml", [model]) },
                    { kind: "file", file: memoryFile("model09.yml", [model]) },
                    { kind: "file", file: memoryFile("broken.yml", ["header: ["]) },
                    { kind: "file", file: memoryFile("future.yml", [model.replace("2.12.4", "99.0.0")]) },
                    {
                        kind: "file",
                        file: memoryFile("labels.yml", ["labels:\n  0:\n    name: Work\nfutureList: keep\n"]),
                    },
                ]),
            },
        ]),
    });
}

describe("read-only native model browsing", () => {
    it("keeps aggregate loading/export ownership and rejects late old-source busy events without feeding disabled back into its own export", async () => {
        const workspace = await source();
        const next = await captureWorkspace({
            kind: "files",
            name: "Replacement",
            files: [memoryFile("model00.yml", [model.replace("Trainer", "Current")])],
        });
        const file = workspace.entries.find((entry) => entry.name === "model07.yml");
        const replacement = next.entries[0];
        if (file?.kind !== "file" || replacement?.kind !== "file") throw new Error("Missing source");
        const wrapper = mount(ModelOutputsWorkbenchPanel, {
            props: { workspace, file, profileId: POCKET_2_12_4.id, busy: false },
            global: {
                stubs: {
                    UButton: { template: "<button><slot /></button>" },
                    ModelOutputsPanel: {
                        name: "ModelOutputsPanel",
                        props: ["document", "profileId", "disabled"],
                        emits: ["dirty", "change"],
                        template: "<section></section>",
                    },
                    OutputsExportPanel: {
                        name: "OutputsExportPanel",
                        props: ["workspace", "file", "profileId", "snapshot", "disabled"],
                        emits: ["busy"],
                        template: '<section data-test="export-stub"></section>',
                    },
                },
            },
        });
        await vi.waitFor(() => expect(wrapper.find('[data-test="export-stub"]').exists()).toBe(true));
        const oldExport = wrapper.findComponent({ name: "OutputsExportPanel" });
        oldExport.vm.$emit("busy", true);
        await wrapper.setProps({ busy: true });
        expect(oldExport.props("disabled")).toBe(false);
        expect(wrapper.findComponent({ name: "ModelOutputsPanel" }).props("disabled")).toBe(true);
        (wrapper.vm as unknown as { close(): void }).close();
        expect(wrapper.emitted("close")).toBeUndefined();
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(true);
        await wrapper.setProps({ workspace: next, file: replacement, busy: false });
        await vi.waitFor(() => expect(wrapper.find('[data-test="export-stub"]').exists()).toBe(true));
        const currentExport = wrapper.findComponent({ name: "OutputsExportPanel" });
        currentExport.vm.$emit("busy", true);
        oldExport.vm.$emit("busy", false);
        await wrapper.vm.$nextTick();
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(true);
        expect(currentExport.props("file")).toBe(replacement);
        currentExport.vm.$emit("busy", false);
        await wrapper.vm.$nextTick();
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(false);
        await wrapper.setProps({ busy: true });
        expect(currentExport.props("disabled")).toBe(true);
        wrapper.unmount();
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(false);
    });
    it("prepares and downloads complete native Outputs through root busy feedback without clearing applied dirty or source bytes", async () => {
        vi.stubGlobal("crypto", webcrypto);
        const original = new Uint8Array(
            readFileSync(
                resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/native/MODELS/model07.yml"),
            ),
        );
        const wrapper = mount(LocalFilesPanel, {
            global: { stubs: { UButton: { template: "<button><slot /></button>" } } },
        });
        const button = (name: string) => wrapper.findAll("button").find((item) => item.text() === name)!;
        const input = wrapper.get<HTMLInputElement>("#local-file-input");
        Object.defineProperty(input.element, "files", {
            configurable: true,
            value: [new File([original], "model07.yml")],
        });
        await input.trigger("change");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Workspace inventory"]').exists()).toBe(true));
        await button("Models").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#model-profile").attributes("disabled")).toBeUndefined());
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Pinned subset checked"),
        );
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        await button("Outputs RAM").trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        await wrapper.get("#outputs-channel").setValue("31");
        await wrapper.get("#outputs-materialize").trigger("click");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        await wrapper.get("#outputs-name").setValue("End");
        await wrapper.get("#outputs-offset").setValue("-0.1");
        await wrapper.get("#outputs-stage-row").trigger("click");
        await wrapper.get("#outputs-reviewed").setValue(true);
        await wrapper.get("#outputs-apply").trigger("click");
        await wrapper.get("#outputs-export-reviewed").setValue(true);
        await wrapper.get("#outputs-export-offline").setValue(true);
        let downloaded: Uint8Array | undefined;
        vi.spyOn(browserStorage, "downloadOriginal").mockImplementation(async (request) => {
            downloaded = new Uint8Array(await snapshot.readBlobBytes(await request.getBlob()));
        });
        await wrapper.get("#outputs-export-prepare").trigger("click");
        expect(button("Inventory").attributes("disabled")).toBeDefined();
        expect(wrapper.findComponent({ name: "OutputsExportPanel" }).props("disabled")).toBe(false);
        expect(wrapper.get("#outputs-name").attributes("disabled")).toBeDefined();
        await vi.waitFor(() => expect(wrapper.find('[data-testid="outputs-export-prepared"]').exists()).toBe(true));
        await wrapper.get("#outputs-export-download").trigger("click");
        await vi.waitFor(() => expect(downloaded).toBeDefined());
        const expected = createModelOutputsDraft(original, { profileId: POCKET_2_12_4.id });
        expected.materialize(31);
        expected.update(31, { name: "End", offset: -1 });
        expect(Array.from(downloaded!)).toEqual(Array.from(expected.draftBytes()));
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Unsaved");
        expect(
            Array.from(wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").originalBytes()),
        ).toEqual(Array.from(original));
        await button("Inventory").trigger("click");
        await button("Keep model draft").trigger("click");
        expect(wrapper.find("#outputs-channel").exists()).toBe(true);
    });
    it("propagates invalid pending Outputs text from a clean model before any command is staged or applied", async () => {
        const original = `semver: 2.12.4
header:
  name: Current
extendedLimits: 0
limitData:
  0:
    min: 0
    max: 0
    revert: 0
    offset: 0
    ppmCenter: 0
    symetrical: 0
    name: Ail
    curve: 0
`;
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Outputs sources",
            files: [memoryFile("model00.yml", [original]), memoryFile("model01.yml", [original])],
        });
        const wrapper = mount(ModelBrowser, {
            props: { workspace, busy: false },
            global: { stubs: { UButton: { template: "<button><slot /></button>" } } },
        });
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Model catalogue"]').exists()).toBe(true));
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Pinned subset checked"),
        );
        await wrapper.get('[aria-label="Inspect model file model00.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Outputs RAM")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.get("#outputs-channel").attributes("disabled")).toBeUndefined());
        await wrapper.get("#outputs-channel").setValue("0");
        await wrapper.get("#outputs-center").setValue("1500.1");
        await wrapper.get("#outputs-stage-row").trigger("click");
        expect(wrapper.get('[data-testid="outputs-error"]').text()).toContain("exact integer");
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("Clean applied Outputs RAM");
        expect(wrapper.get('[data-testid="outputs-state"]').text()).toContain("pending text");
        expect(wrapper.emitted("draftGuard")?.at(-1)?.[0]).toMatchObject({ dirty: true });
        await wrapper.get('[aria-label="Inspect model file model01.yml"]').trigger("click");
        await wrapper.get("#model-profile").setValue("");
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Close Outputs RAM")!
            .trigger("click");
        expect(wrapper.emitted("requestDiscard")).toHaveLength(3);
        expect(wrapper.get<HTMLInputElement>("#outputs-center").element.value).toBe("1500.1");
        expect(wrapper.get("#outputs-undo").attributes("disabled")).toBeDefined();
        await wrapper.get("#outputs-discard-pending").trigger("click");
        expect(wrapper.emitted("draftGuard")?.at(-1)?.[0]).toMatchObject({ dirty: false });
        expect(wrapper.get<HTMLInputElement>("#outputs-center").element.value).toBe("1500");
        expect(
            Array.from(wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").originalBytes()),
        ).toEqual(Array.from(new TextEncoder().encode(original)));
    });
    it("never publishes stale Outputs preparation after source replacement or unmount", async () => {
        const workspace = await source();
        const next = await captureWorkspace({
            kind: "files",
            name: "Replacement",
            files: [memoryFile("model00.yml", [model.replace("Trainer", "Current")])],
        });
        const oldFile = workspace.entries.find((entry) => entry.name === "model07.yml");
        const newFile = next.entries[0];
        if (oldFile?.kind !== "file" || newFile?.kind !== "file") throw new Error("Missing captured models");
        const reads: ((value: ArrayBuffer) => void)[] = [];
        vi.spyOn(snapshot, "readBlobBytes").mockImplementation(() => new Promise((resolve) => reads.push(resolve)));
        const wrapper = mount(ModelOutputsWorkbenchPanel, {
            props: { workspace, file: oldFile, profileId: POCKET_2_12_4.id, busy: false },
            global: {
                stubs: {
                    UButton: { template: "<button><slot /></button>" },
                    ModelOutputsPanel: {
                        name: "ModelOutputsPanel",
                        props: ["document", "profileId", "disabled"],
                        template: '<section data-test="outputs-stub"></section>',
                    },
                },
            },
        });
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(true);
        await wrapper.setProps({ workspace: next, file: newFile });
        reads[1]!(new TextEncoder().encode(model.replace("Trainer", "Current")).buffer);
        await vi.waitFor(() => expect(wrapper.find('[data-test="outputs-stub"]').exists()).toBe(true));
        reads[0]!(new TextEncoder().encode(model).buffer);
        await wrapper.vm.$nextTick();
        expect(
            wrapper.findComponent({ name: "ModelOutputsPanel" }).props("document").scalarText(["header", "name"]),
        ).toBe("Current");
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(false);
        await wrapper.setProps({ workspace, file: oldFile });
        wrapper.unmount();
        reads[2]!(new TextEncoder().encode(model).buffer);
        await Promise.resolve();
        expect(wrapper.emitted("guard")?.at(-1)?.[0]).toBeUndefined();
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(false);
    });
    it("opens an exclusive source-bound Outputs leaf and guards dirty model/profile/close handlers even without DOM disabling", async () => {
        const workspace = await source();
        const wrapper = mount(ModelBrowser, {
            props: { workspace, busy: false },
            global: {
                stubs: {
                    UButton: { template: "<button><slot /></button>" },
                    ModelOutputsPanel: {
                        name: "ModelOutputsPanel",
                        props: ["document", "profileId", "disabled"],
                        emits: ["dirty"],
                        template: '<section data-test="outputs-stub"></section>',
                    },
                },
            },
        });
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Model catalogue"]').exists()).toBe(true));
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Pinned subset checked"),
        );
        await wrapper.get('[aria-label="Inspect model file MODELS/model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Outputs RAM")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[data-test="outputs-stub"]').exists()).toBe(true));
        const leaf = wrapper.findComponent(ModelOutputsWorkbenchPanel);
        const panel = leaf.findComponent({ name: "ModelOutputsPanel" });
        expect(panel.props("profileId")).toBe(POCKET_2_12_4.id);
        expect(new TextDecoder().decode(panel.props("document").originalBytes())).toBe(model);
        expect(wrapper.text()).not.toContain("Start RAM-only model draft");
        expect(wrapper.text()).not.toContain("Start RAM Mixes workbench");
        panel.vm.$emit("dirty", true);
        await wrapper.vm.$nextTick();
        expect(wrapper.emitted("draftGuard")?.at(-1)?.[0]).toMatchObject({ dirty: true });
        await wrapper.get('[aria-label="Inspect model file MODELS/model09.yml"]').trigger("click");
        await wrapper.get("#model-profile").setValue("");
        await leaf
            .findAll("button")
            .find((item) => item.text() === "Close Outputs RAM")!
            .trigger("click");
        expect(wrapper.emitted("requestDiscard")?.map((event) => event[0])).toEqual([
            "inspect another model",
            "change the model format context",
            "close Outputs RAM",
        ]);
        expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe(POCKET_2_12_4.id);
        await wrapper.setProps({ busy: true });
        (wrapper.vm as unknown as { selectModel(id: number): void }).selectModel(
            workspace.entries.find((entry) => entry.name === "model09.yml")!.id,
        );
        (leaf.vm as unknown as { close(): void }).close();
        expect(wrapper.emitted("requestDiscard")).toHaveLength(3);
        expect(panel.props("disabled")).toBe(true);
        await wrapper.setProps({ busy: false });
        const root = wrapper.vm as unknown as { updateBusy(value: boolean): void; selectModel(id: number): void };
        root.updateBusy(true);
        root.selectModel(workspace.entries.find((entry) => entry.name === "model09.yml")!.id);
        expect(wrapper.emitted("requestDiscard")).toHaveLength(3);
        root.updateBusy(false);
        const discard = wrapper.emitted("draftGuard")?.at(-1)?.[0] as { discard(): void };
        discard.discard();
        await wrapper.vm.$nextTick();
        expect(wrapper.findComponent(ModelOutputsWorkbenchPanel).exists()).toBe(false);
        expect(wrapper.emitted("draftGuard")?.at(-1)?.[0]).toBeUndefined();
        expect(workspace.entries.find((entry) => entry.name === "model07.yml")?.kind).toBe("file");
    });
    it("passes unknown/unsupported Outputs context without fallback and releases the leaf on source replacement", async () => {
        const wrapper = mount(ModelBrowser, {
            props: { workspace: await source(), busy: false },
            global: {
                stubs: {
                    UButton: { template: "<button><slot /></button>" },
                    ModelOutputsPanel: {
                        name: "ModelOutputsPanel",
                        props: ["document", "profileId", "disabled"],
                        emits: ["dirty"],
                        template: '<section data-test="outputs-stub"></section>',
                    },
                },
            },
        });
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Model catalogue"]').exists()).toBe(true));
        await wrapper.get('[aria-label="Inspect model file MODELS/future.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Outputs RAM")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[data-test="outputs-stub"]').exists()).toBe(true));
        const panel = wrapper.findComponent({ name: "ModelOutputsPanel" });
        expect(panel.props("profileId")).toBeUndefined();
        expect(panel.props("document")).toMatchObject({ mode: "read-only", version: "99.0.0" });
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Close Outputs RAM")!
            .trigger("click");
        await wrapper.get("#model-profile").setValue(POCKET_2_12_4.id);
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Pinned subset checked"),
        );
        await wrapper.get('[aria-label="Inspect model file MODELS/future.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Outputs RAM")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[data-test="outputs-stub"]').exists()).toBe(true));
        const unsupported = wrapper.findComponent({ name: "ModelOutputsPanel" });
        expect(unsupported.props("profileId")).toBe(POCKET_2_12_4.id);
        expect(unsupported.props("document")).toMatchObject({ mode: "read-only", version: "99.0.0" });
        unsupported.vm.$emit("dirty", true);
        await wrapper.vm.$nextTick();
        await wrapper.setProps({ workspace: await captureWorkspace({ kind: "files", name: "Next", files: [] }) });
        await vi.waitFor(() => expect(wrapper.text()).toContain("No native YAML candidates"));
        expect(wrapper.find('[data-test="outputs-stub"]').exists()).toBe(false);
        expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe("");
        expect(wrapper.emitted("draftGuard")?.at(-1)?.[0]).toBeUndefined();
        expect(wrapper.emitted("busy")?.at(-1)?.[0]).toBe(false);
    });
    it("keeps bounded reference rows visible with truncation notices and retains the complete original raw value", async () => {
        const raw = "z".repeat(300);
        const original =
            `semver: 2.12.4\nheader:\n  name: Trainer\nmixData:\n  0:\n    srcRaw: I0\ncurves:\n  0:\n    name: ${raw}\nfuture:\n` +
            Array.from({ length: 505 }, (_, index) => `  key${index}: keep\n`).join("");
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Bounded references",
            files: [memoryFile("model07.yml", [original])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing model");
        const details = await inspectModelFile(file, POCKET_2_12_4.id);
        expect(details.scalarLimitReached).toBe(true);
        expect(details.references.find((row) => row.kind === "curve")?.raw).toBe(raw);
        const wrapper = mount(ModelReferenceInspection, {
            props: {
                rows: details.references,
                profileId: POCKET_2_12_4.id,
                prefix: "bounded",
                scalarLimitReached: details.scalarLimitReached,
            },
        });
        expect(wrapper.get('[aria-label="Native reference semantics"]').text()).toContain("Input 1");
        expect(wrapper.text()).toContain("first 500 scalar fields");
        expect(wrapper.text()).toContain("[display truncated; original retained]");
        expect(details.file.data).toBe(file.data);
    });
    it("shows raw unavailable curve/telemetry and source semantics without enabling edits or losing original values", async () => {
        const original =
            model.replace("srcRaw: I0", "srcRaw: future(001)") +
            "curves:\n  0:\n    name: <b>raw</b>\ntelemetrySensors:\n  0:\n    unit: future-unit\n";
        const workspace = await captureWorkspace({
            kind: "files",
            name: "References",
            files: [memoryFile("model07.yml", [original])],
        });
        const file = workspace.entries[0];
        if (file?.kind !== "file") throw new Error("Missing model");
        const details = await inspectModelFile(file, POCKET_2_12_4.id);
        expect(details.draftEligible).toBe(false);
        expect(details.references).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ raw: "Ail", kind: "source", available: true }),
                expect.objectContaining({ raw: "future(001)", kind: "source", available: false }),
                expect.objectContaining({ raw: "<b>raw</b>", kind: "curve", available: false }),
                expect.objectContaining({ raw: "future-unit", kind: "telemetry", unit: "unqualified" }),
            ]),
        );
        const wrapper = mount(ModelBrowser, {
            props: { workspace, busy: false },
            global: { stubs: { UButton: { template: "<button><slot /></button>" } } },
        });
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native reference semantics"]').exists()).toBe(true));
        expect(wrapper.get('[aria-label="Native reference semantics"]').text()).toContain("future(001)");
        expect(wrapper.get('[aria-label="Native reference semantics"]').text()).toContain("<b>raw</b>");
        expect(wrapper.find('[aria-label="Native reference semantics"] b').exists()).toBe(false);
        expect(
            wrapper.get<HTMLSelectElement>('[aria-label="Native reference semantics"] select').attributes("disabled"),
        ).toBeDefined();
        expect(details.file.data).toBe(file.data);
        const unknown = await inspectModelFile(file, "");
        expect(unknown.references.every((row) => !row.available)).toBe(true);
        const future = await captureWorkspace({
            kind: "files",
            name: "Future references",
            files: [memoryFile("model07.yml", [original.replace("2.12.4", "2.13.0")])],
        });
        const futureFile = future.entries[0];
        if (futureFile?.kind !== "file") throw new Error("Missing model");
        expect((await inspectModelFile(futureFile, POCKET_2_12_4.id)).references.every((row) => !row.available)).toBe(
            true,
        );
    });
    it("keeps filenames, indices, names, module IDs, labels, invalid and unsupported files distinct without auto-targeting", async () => {
        const workspace = await source();
        const result = await browseModels(workspace);
        expect(result.rows).toHaveLength(5);
        expect(result.activeEntryId).toBeUndefined();
        expect(result.rows.every((row) => !row.draftEligible)).toBe(true);
        expect(result.rows[0]).toMatchObject({
            name: "Trainer",
            filenameIndex: 7,
            labels: "Work,Test",
            receiverIds: [{ module: "0", value: "42" }],
            status: "Unqualified - read-only",
        });
        expect(result.warnings.join(" ")).toContain("Duplicate displayed names");
        expect(result.warnings.join(" ")).toContain("8..8");
        expect(result.rows[2]?.status).toContain("Invalid");
        expect(result.rows[3]?.diagnostics.join(" ")).toContain("unsupported-version");
        expect(result.rows[4]?.role).toBe("metadata");
        const details = await inspectModelFile(result.rows[0]!.file);
        expect(details.groups).toContainEqual({ name: "moduleData", count: 1 });
        expect(details.scalars).toContainEqual({ path: '["futureData","unowned"]', text: "00100" });
        expect(workspace.contentValidation).toBe("not-run");
    });

    it("resolves only the qualified explicit saved Pocket numbered reference and reports missing/ambiguous targets", async () => {
        const workspace = await source();
        const result = await browseModels(workspace, POCKET_2_12_4.id);
        expect(result.rows[0]?.status).toContain("Pinned subset checked");
        expect(result.rows[0]?.draftEligible).toBe(true);
        expect(result.rows[3]?.draftEligible).toBe(false);
        expect(result.rows[4]?.draftEligible).toBe(false);
        expect(result.activeEntryId).toBe(result.rows[0]?.file.id);
        const missing = { ...workspace, entries: workspace.entries.filter((entry) => entry.name !== "model07.yml") };
        expect((await browseModels(missing, POCKET_2_12_4.id)).warnings.join(" ")).toContain("missing or ambiguous");
        const badRadio = replaceRadioChecksum(new TextEncoder().encode(radio.replace("board: pocket", "board: zorro")));
        const mismatched = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                {
                    kind: "directory",
                    directory: memoryDirectory("RADIO", [{ kind: "file", file: memoryFile("radio.yml", [badRadio]) }]),
                },
                {
                    kind: "directory",
                    directory: memoryDirectory("MODELS", [{ kind: "file", file: memoryFile("model07.yml", [model]) }]),
                },
            ]),
        });
        expect((await browseModels(mismatched, POCKET_2_12_4.id)).activeEntryId).toBeUndefined();
        const conflicting = await source(
            replaceRadioChecksum(
                new TextEncoder().encode(radio.replace("currModel: 7", "currModelFilename: model09.yml\ncurrModel: 7")),
            ),
        );
        const declarations = await browseModels(conflicting, POCKET_2_12_4.id);
        expect(declarations.activeEntryId).toBe(declarations.rows[0]?.file.id);
        expect(declarations.warnings.join(" ")).toContain("does not override");
    });

    it("exposes only safe structural scalar views, never expands aliases or silently truncates large detail views", async () => {
        const doc = inspectNativeYaml(new TextEncoder().encode(model));
        expect(doc.structurallyReadable).toBe(true);
        expect(doc.childKeys(["mixData"])).toEqual([0]);
        expect(doc.readOnlyScalars(2)).toHaveLength(2);
        const alias = inspectNativeYaml(
            new TextEncoder().encode("semver: 2.12.4\nheader: &h\n  name: Test\nalias: *h\n"),
        );
        expect(alias.structurallyReadable).toBe(false);
        expect(alias.readOnlyScalars(500)).toEqual([]);
        const file = (
            await captureWorkspace({
                kind: "files",
                name: "Files",
                files: [
                    memoryFile("model.yml", [
                        model + Array.from({ length: 510 }, (_, i) => `unknown${i}: value\n`).join(""),
                    ]),
                ],
            })
        ).entries[0];
        if (file?.kind !== "file") throw new Error("Missing test model");
        const details = await inspectModelFile(file);
        expect(details.scalarLimitReached).toBe(true);
        expect(details.scalars).toHaveLength(500);
    });

    it("reports incomplete/missing metadata and never treats opaque archives as models", async () => {
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Files",
            files: [memoryFile("opaque.etx", ["opaque"])],
        });
        expect((await browseModels(workspace)).rows).toEqual([]);
        const result = await browseModels({ ...(await source()), status: "incomplete" });
        expect(result.warnings.join(" ")).toContain("Workspace incomplete");
        const controller = new AbortController();
        await expect(
            browseModels(await source(), undefined, controller.signal, () => controller.abort()),
        ).rejects.toMatchObject({ kind: "cancelled" });
    });

    it("retains oversized candidates and pages every file without assigning new slot numbers", async () => {
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Many models",
            files: [
                ...Array.from({ length: 100 }, (_, i) =>
                    memoryFile(`model${i}.yml`, [`semver: 2.12.4\nheader:\n  name: M${i}\n`]),
                ),
                memoryFile("oversized.yml", ["x".repeat(1024 * 1024 + 1)]),
            ],
        });
        const wrapper = mount(ModelBrowser, {
            props: { workspace, busy: false },
            global: { stubs: { UButton: { template: "<button><slot /></button>" } } },
        });
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Model catalogue"]').exists()).toBe(true));
        expect(wrapper.get('[aria-label="Model catalogue"]').findAll("tbody tr")).toHaveLength(100);
        await wrapper.get('[aria-label="Next model page"]').trigger("click");
        expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("oversized.yml");
        expect(wrapper.get('[aria-label="Model catalogue"]').text()).toContain("Not inspectable");
    });

    it("shows grouped/raw unknown details without edit controls, and resets for replacement workspaces", async () => {
        const wrapper = mount(ModelBrowser, {
            props: { workspace: await source(), busy: false },
            global: { stubs: { UButton: { template: "<button><slot /></button>" } } },
        });
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Model catalogue"]').exists()).toBe(true));
        expect(wrapper.get<HTMLSelectElement>("#model-profile").element.value).toBe("");
        await wrapper.get('[aria-label="Inspect model file MODELS/model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(true));
        expect(wrapper.get('[aria-label="Native scalar inventory"]').text()).toContain("00100");
        expect(wrapper.text()).toContain("Radio apply is not enabled");
        await wrapper.setProps({ workspace: await captureWorkspace({ kind: "files", name: "Next", files: [] }) });
        await vi.waitFor(() => expect(wrapper.text()).toContain("No native YAML candidates"));
        expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(false);
    });
});
