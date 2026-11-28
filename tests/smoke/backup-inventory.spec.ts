import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const radio = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/native/RADIO/radio.yml"),
    "utf8",
);

test("does not treat an opaque selected file as a complete SD backup", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles({
        name: "pocket.etx",
        mimeType: "application/zip",
        buffer: Buffer.from("opaque"),
    });
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toBeVisible();
    await page.getByRole("button", { name: "Backup", exact: true }).click();

    await expect(page.getByRole("list", { name: "Backup review blockers" })).toContainText("Individual files");
    await expect(page.getByLabel("Backup review readiness")).toContainText("blocked");
    await expect(page.getByText("No backup archive has been created.", { exact: false })).toBeVisible();
});

test("reviews directory scopes, exclusions, explicit profile checks and source-name collision guards", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Native directory workflows target supporting Chromium browsers.");
    await page.addInitScript((radioText) => {
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: async (options: { mode: string }) => {
                if (options.mode !== "read") throw new Error("Unexpected source write permission.");
                const root = await navigator.storage.getDirectory();
                const source = await root.getDirectoryHandle("BACKUP-REVIEW", { create: true });
                const radioDir = await source.getDirectoryHandle("RADIO", { create: true });
                const modelDir = await source.getDirectoryHandle("MODELS", { create: true });
                await modelDir.getDirectoryHandle("EMPTY", { create: true });
                const scripts = await source.getDirectoryHandle("SCRIPTS", { create: true });
                for (const [directory, name, content] of [
                    [radioDir, "radio.yml", radioText],
                    [scripts, "edgetx-backup.zip", "existing source archive"],
                    [source, "custom.bin", "unknown"],
                    [source, "edgetx.sdcard.version", "2.12"],
                ] as const) {
                    const file = await directory.getFileHandle(name, { create: true });
                    const writer = await file.createWritable();
                    await writer.write(content);
                    await writer.close();
                }
                return source;
            },
        });
    }, radio);
    await page.goto("/");
    await page.getByRole("button", { name: "Select directory (read-only)" }).click();
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toBeVisible();
    await page.getByRole("button", { name: "Backup", exact: true }).click();
    const inventory = page.getByRole("table", { name: "Backup inventory" });
    await expect(inventory).toContainText("custom.bin");
    await expect(inventory).toContainText("MODELS/EMPTY");
    await expect(page.getByLabel("Source profile confidence")).toContainText("Confidence: declared");
    await expect(page.getByLabel("Optional source profile")).toHaveValue("");

    await page.getByRole("radio", { name: /Configuration only/ }).check();
    await page.getByLabel("Inventory filter").selectOption("excluded");
    await expect(inventory).toContainText("SCRIPTS/edgetx-backup.zip");
    await expect(inventory).not.toContainText("RADIO/radio.yml");
    await page.getByLabel("Optional source profile").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByLabel("Source profile confidence")).toContainText("Confidence: format-match");
    await expect(page.getByLabel("Source profile confidence")).toContainText("Hardware and models remain unverified");
    await page.getByRole("checkbox", { name: /retain the backup outside/ }).check();
    await expect(page.getByLabel("Backup review readiness")).toContainText("blocked");
    await page.getByLabel("Proposed archive filename").fill("new-backup.zip");
    await expect(page.getByLabel("Backup review readiness")).toContainText("satisfied");
    await expect(page.getByText("No backup archive has been created.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Backup", exact: true }).click();
    await expect(page.getByRole("radio", { name: /Configuration only/ })).toBeChecked();
    await expect(page.getByLabel("Proposed archive filename")).toHaveValue("new-backup.zip");
});
