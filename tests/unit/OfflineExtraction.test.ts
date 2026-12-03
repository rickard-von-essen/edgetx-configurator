import { createHash, webcrypto } from "node:crypto";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { generateBackup } from "../../src/features/backups/archive";
import { inspectBackup } from "../../src/features/backups/inspection";
import * as extraction from "../../src/features/backups/extraction";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";
import OfflineExtraction from "../../src/features/backups/OfflineExtraction.vue";
import * as browserStorage from "../../src/services/storage/browser";
import { LocalAccessError } from "../../src/services/storage/local";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };

async function backup(scope: "full" | "configuration" = "full", empty = false, extraName?: string) {
    const workspace = await captureWorkspace({
        kind: "directory",
        directory: memoryDirectory(
            "SD",
            empty
                ? []
                : [
                      {
                          kind: "directory",
                          directory: memoryDirectory("MODELS", [
                              { kind: "directory", directory: memoryDirectory("EMPTY", []) },
                              { kind: "file", file: memoryFile("notes-\u00e5.txt", ["notes\r\n"]) },
                              { kind: "file", file: memoryFile("zero.bin", []) },
                          ]),
                      },
                      { kind: "file", file: memoryFile("manifest.json", ['{"original":true}']) },
                      { kind: "file", file: memoryFile("unknown.bin", [new Uint8Array([0, 128, 255])]) },
                      ...(extraName ? [{ kind: "file" as const, file: memoryFile(extraName, []) }] : []),
                  ],
        ),
    });
    const generated = await generateBackup(workspace, { scope, filename: "saved.zip", outsideSource: true });
    return inspectBackup(generated.blob);
}

describe("verified write-free extraction output", () => {
    it("reconstructs exact root paths, original bytes and empty directories without adding container metadata", async () => {
        const verified = await backup();
        const blob = await extraction.generateExtractionZip(verified);
        const files = unzipSync(new Uint8Array(await readBlobBytes(blob)));
        expect(Object.keys(files).sort()).toEqual(
            verified.manifest.entries.map((entry) => entry.path + (entry.kind === "directory" ? "/" : "")).sort(),
        );
        expect(new TextDecoder().decode(files["manifest.json"])).toBe('{"original":true}');
        expect(files["MODELS/EMPTY/"]).toHaveLength(0);
        expect(files["MODELS/zero.bin"]).toHaveLength(0);
        for (const entry of verified.manifest.entries) {
            if (entry.kind !== "file") continue;
            const bytes = files[entry.path];
            expect(bytes.length).toBe(entry.size);
            expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
        }
    });

    it("respects configuration exclusions and supports a truly empty working tree", async () => {
        const configuration = await backup("configuration");
        const files = unzipSync(
            new Uint8Array(await readBlobBytes(await extraction.generateExtractionZip(configuration))),
        );
        expect(files["unknown.bin"]).toBeUndefined();
        expect(files["manifest.json"]).toBeUndefined();
        expect(files["MODELS/notes-\u00e5.txt"]).toBeDefined();
        const empty = await backup("full", true);
        expect(unzipSync(new Uint8Array(await readBlobBytes(await extraction.generateExtractionZip(empty))))).toEqual(
            {},
        );
    });

    it("requires a real successful inspection result, not a copied manifest or an asserted verified flag", async () => {
        const verified = await backup();
        await expect(extraction.generateExtractionZip({ ...verified })).rejects.toThrow("Inspect and verify");
    });

    it.each(["CON", "alias.", "bad?.txt"])(
        "blocks nonportable extraction path %s rather than renaming or losing entries",
        async (name) => {
            await expect(extraction.generateExtractionZip(await backup("full", false, name))).rejects.toThrow(
                "not portable",
            );
        },
    );

    it("does not produce a partial extraction archive after cancellation or byte-read failure", async () => {
        const verified = await backup();
        const controller = new AbortController();
        await expect(
            extraction.generateExtractionZip(verified, {
                signal: controller.signal,
                onProgress() {
                    controller.abort();
                },
            }),
        ).rejects.toMatchObject({ kind: "cancelled" });
        vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(() => {
            throw new Error("Read failed");
        });
        await expect(extraction.generateExtractionZip(verified)).rejects.toThrow("Read failed");
    });

    it("requires a distinct name and acknowledgement, separates generation/download, and reports download failures honestly", async () => {
        const download = vi
            .spyOn(browserStorage, "downloadOriginal")
            .mockRejectedValue(new LocalAccessError("failed", "Download blocked"));
        const wrapper = mount(OfflineExtraction, {
            props: { backup: await backup(), sourceArchiveName: "saved.zip", busy: false },
            global,
        });
        const create = () => wrapper.findAll("button").find((button) => button.text() === "Prepare extraction ZIP")!;
        expect(create().attributes("disabled")).toBeDefined();
        await wrapper.get("#extraction-filename").setValue("SAVED.ZIP");
        expect(wrapper.text()).toContain("matches a recorded source");
        await wrapper.get("#extraction-filename").setValue("new-output.zip");
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await create().trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Offline extraction status"]').text()).toContain(
                "prepared in RAM, not saved or restored",
            ),
        );
        expect(download).not.toHaveBeenCalled();
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Download extraction ZIP")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("Download blocked"));
        download.mockResolvedValue();
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Download extraction ZIP")!
            .trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Offline extraction status"]').text()).toContain(
                "verification are unconfirmed",
            ),
        );
        await wrapper.get('input[type="checkbox"]').setValue(false);
        expect(wrapper.findAll("button").some((button) => button.text() === "Download extraction ZIP")).toBe(false);
    });

    it("cancels preparation without retaining stale output or busy state", async () => {
        const verified = await backup();
        vi.spyOn(extraction, "generateExtractionZip").mockImplementation(
            (_backup, options) =>
                new Promise((_resolve, reject) => {
                    options?.signal?.addEventListener("abort", () =>
                        reject(new DOMException("Cancelled", "AbortError")),
                    );
                }),
        );
        const wrapper = mount(OfflineExtraction, {
            props: { backup: verified, sourceArchiveName: "saved.zip", busy: false },
            global,
        });
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Prepare extraction ZIP")!
            .trigger("click");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        await wrapper
            .findAll("button")
            .find((button) => button.text() === "Cancel extraction preparation")!
            .trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Offline extraction status"]').text()).toContain("cancelled"),
        );
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        expect(wrapper.findAll("button").some((button) => button.text() === "Download extraction ZIP")).toBe(false);
    });
});
