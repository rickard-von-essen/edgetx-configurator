import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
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
});
