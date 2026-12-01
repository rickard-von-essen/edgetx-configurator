import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import { expect, test } from "@playwright/test";
import type { BackupManifest } from "../../src/features/backups/archive";

test("generates a lossless ZIP, downloads it separately and never claims confirmed retention", async ({ page }) => {
    await page.addInitScript(() => {
        let reads = 0;
        function file(name: string, data: string | Uint8Array<ArrayBuffer>) {
            return {
                kind: "file" as const,
                name,
                async getFile() {
                    reads++;
                    return new File([data], name);
                },
            };
        }
        function directory(name: string, children: unknown[]) {
            return {
                kind: "directory" as const,
                name,
                async *values() {
                    yield* children;
                },
            };
        }
        const source = directory("TEST-SD", [
            directory("RADIO", [file("radio.yml", "malformed: [")]),
            directory("MODELS", [directory("EMPTY", []), file("notes-\u00e5.txt", "notes\r\n")]),
            directory("SCRIPTS", [file("custom.bin", new Uint8Array([0, 255, 128, 1]))]),
            file("empty.dat", ""),
            file("manifest.json", '{"original":true}'),
        ]);
        Object.defineProperty(window, "backupSourceReads", { get: () => reads });
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: async (options: { mode: string }) => {
                if (options.mode !== "read") throw new Error("Unexpected source write permission");
                return source;
            },
        });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Select directory (read-only)" }).click();
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toBeVisible();
    const sourceReads = await page.evaluate(() => Reflect.get(window, "backupSourceReads"));
    await page.getByRole("button", { name: "Backup", exact: true }).click();
    await page.getByRole("checkbox", { name: /retain the backup outside/ }).check();
    await expect(page.getByLabel("Backup review readiness")).toContainText("satisfied");
    await page.getByRole("button", { name: "Create backup archive", exact: true }).click();
    await expect(page.getByLabel("Backup export status")).toContainText("generated in RAM, not saved");
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download backup archive", exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("edgetx-backup.zip");
    const path = await download.path();
    if (!path) throw new Error("No downloaded archive");
    const payload = unzipSync(readFileSync(path));
    const manifest: BackupManifest = JSON.parse(new TextDecoder().decode(payload["manifest.json"]));
    expect(manifest.formatVersion).toBe(1);
    expect(manifest.scope).toBe("full");
    expect(payload["payload/SCRIPTS/custom.bin"]).toEqual(new Uint8Array([0, 255, 128, 1]));
    expect(payload["payload/MODELS/EMPTY/"]).toHaveLength(0);
    expect(payload["payload/empty.dat"]).toHaveLength(0);
    expect(new TextDecoder().decode(payload["payload/manifest.json"])).toBe('{"original":true}');
    expect(new TextDecoder().decode(payload["payload/MODELS/notes-\u00e5.txt"])).toBe("notes\r\n");
    for (const entry of manifest.entries) {
        if (entry.kind !== "file") continue;
        const bytes = payload[`payload/${entry.path}`];
        expect(entry.size).toBe(bytes?.length);
        expect(entry.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
    await expect(page.getByLabel("Backup export status")).toContainText("cannot confirm the save or destination");
    expect(await page.evaluate(() => Reflect.get(window, "backupSourceReads"))).toBe(sourceReads);
    await page.getByRole("radio", { name: /Configuration only/ }).check();
    await expect(page.getByRole("button", { name: "Download backup archive", exact: true })).toHaveCount(0);

    // Inspection uses the saved bytes, not the live source or the generated archive reference.
    await page.evaluate(() => {
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: () => {
                throw new Error("Inspection must not request directory permission");
            },
        });
        Object.defineProperty(window, "showSaveFilePicker", {
            configurable: true,
            value: () => {
                throw new Error("Inspection must not request write permission");
            },
        });
    });
    await page.getByLabel("Select backup archive for inspection").setInputFiles(path);
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toContainText("SCRIPTS/custom.bin");
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toContainText("MODELS/EMPTY");
    await expect(page.getByLabel("Backup inspection status")).toContainText("Archive integrity verified");
    await expect(page.getByText("No destination is selected.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Close backup inspection", exact: true }).click();
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toHaveCount(0);

    payload["payload/SCRIPTS/custom.bin"] = new Uint8Array([1, 2, 3, 4]);
    await page.getByLabel("Select backup archive for inspection").setInputFiles({
        name: "corrupt.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(zipSync(payload, { level: 0 })),
    });
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("SHA-256 verification failed");
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toHaveCount(0);
    expect(await page.evaluate(() => Reflect.get(window, "backupSourceReads"))).toBe(sourceReads);
});
