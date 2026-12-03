import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { browseModels, inspectModelFile } from "../../src/features/models/catalogue";
import ModelBrowser from "../../src/features/models/ModelBrowser.vue";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { replaceRadioChecksum } from "../../src/domain/edgetx/checksum";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());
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
        expect(wrapper.text()).toContain("not enabled for any profile");
        await wrapper.setProps({ workspace: await captureWorkspace({ kind: "files", name: "Next", files: [] }) });
        await vi.waitFor(() => expect(wrapper.text()).toContain("No native YAML candidates"));
        expect(wrapper.find('[aria-label="Native scalar inventory"]').exists()).toBe(false);
    });
});
