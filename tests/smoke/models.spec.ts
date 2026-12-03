import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";

test("browses individually selected models read-only without silently assigning a profile", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        {
            name: "model07.yml",
            mimeType: "text/plain",
            buffer: Buffer.from(
                "semver: 2.12.4\nheader:\n  name: Trainer\n  modelId:\n    0:\n      val: 42\nfutureSetting: 00100\n",
            ),
        },
        {
            name: "model09.yml",
            mimeType: "text/plain",
            buffer: Buffer.from("semver: 2.12.4\nheader:\n  name: Trainer\n"),
        },
        { name: "broken.yml", mimeType: "text/plain", buffer: Buffer.from("header: [") },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    const catalogue = page.getByRole("table", { name: "Model catalogue" });
    await expect(catalogue).toContainText("model07.yml");
    await expect(catalogue).toContainText("broken.yml");
    await expect(catalogue).toContainText("42 (not slot index)");
    await expect(page.getByLabel("Model format context")).toHaveValue("");
    await expect(page.getByRole("list", { name: "Model browser warnings" })).toContainText("Duplicate displayed names");
    await expect(page.getByLabel("Saved active model reference")).not.toContainText("resolves to the marked file");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await expect(page.getByRole("table", { name: "Native scalar inventory" })).toContainText("futureSetting");
    await expect(page.getByRole("table", { name: "Native scalar inventory" })).toContainText("00100");
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(catalogue).toContainText("Pinned subset checked");
    await expect(page.getByRole("button", { name: /Apply|Save model|Edit model/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toContainText("model07.yml");
});

const draftOriginal = "# keep\r\nsemver: 2.12.4\r\nheader:\r\n  name: Trainer # name comment\r\nfuture: 00100\r\n";
async function openDraft(page: Page) {
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        { name: "model07.yml", mimeType: "text/plain", buffer: Buffer.from(draftOriginal) },
        { name: "model09.yml", mimeType: "text/plain", buffer: Buffer.from(draftOriginal) },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByRole("table", { name: "Model catalogue" })).toContainText("Pinned subset checked");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only name draft" }).click();
    await expect(page.getByLabel("Draft model name", { exact: true })).toHaveValue("Trainer");
}

test("validates RAM-only drafts and guards model/profile/view changes without altering original downloads", async ({
    page,
}) => {
    await openDraft(page);
    const name = page.getByLabel("Draft model name", { exact: true });
    await name.fill("NewName");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    const changes = page.getByRole("table", { name: "Draft semantic changes" });
    await expect(changes).toContainText("Trainer");
    await expect(changes).toContainText("NewName");
    await expect(page.getByRole("table", { name: "Native scalar inventory" })).toContainText("Trainer");
    await name.fill("TooLongModel");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    await expect(page.getByRole("alert")).toContainText("without truncation");
    await expect(name).toHaveValue("TooLongModel");
    await expect(changes).toContainText("NewName");
    await expect(page.getByRole("button", { name: "Undo draft command" })).toBeDisabled();
    await page.getByRole("button", { name: "Discard unapplied text" }).click();
    await page.getByRole("button", { name: "Undo draft command" }).click();
    await expect(name).toHaveValue("Trainer");
    await expect(page.getByLabel("Draft file review")).toContainText("identical");
    await page.getByRole("button", { name: "Redo draft command" }).click();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeFocused();
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(name).toHaveValue("NewName");
    await page.getByRole("button", { name: "Inspect model file model09.yml" }).click();
    await page.getByRole("button", { name: "Discard draft and continue" }).click();
    await expect(page.getByRole("heading", { name: "Native model details: model09.yml", exact: true })).toBeVisible();
    await expect(name).toHaveCount(0);
    await page.getByRole("button", { name: "Start RAM-only name draft" }).click();
    await name.fill("NotSaved");
    await page.getByLabel("Model format context").selectOption("");
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(page.getByLabel("Model format context")).toHaveValue("pocket-elrs-2.12.4");
    await expect(name).toHaveValue("NotSaved");
    await page.getByLabel("Model format context").selectOption("");
    await page.getByRole("button", { name: "Discard draft and continue" }).click();
    await expect(name).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged original download");
    expect(readFileSync(path, "utf8")).toBe(draftOriginal);
    await expect(page.getByRole("button", { name: /Export draft|Download draft|Apply to radio/ })).toHaveCount(0);
});

test("warns before real browser reload, retains a cancelled draft and drops it only after confirmed reload", async ({
    page,
    browserName,
}) => {
    test.skip(
        browserName !== "chromium",
        "Real beforeunload dialog coverage uses Chromium; guards are unit-tested cross-context.",
    );
    await openDraft(page);
    const name = page.getByLabel("Draft model name", { exact: true });
    await name.fill("Pending");
    const pendingDialog = page.waitForEvent("dialog");
    const cancelledReload = page.evaluate(() => window.location.reload());
    const dialog = await pendingDialog;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await cancelledReload;
    await expect(name).toHaveValue("Pending");
    const confirmedDialog = page.waitForEvent("dialog");
    const confirmedReload = page.reload();
    await (await confirmedDialog).accept();
    await confirmedReload;
    await expect(name).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toHaveCount(0);
});

test("opens a read-only source picker with fresh activation after a delayed draft discard review", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Native source picker activation targets Chromium.");
    await page.addInitScript(() => {
        Reflect.set(window, "draftPickerCalls", 0);
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: async (options: { mode: string }) => {
                if (options.mode !== "read") throw new Error("Unexpected source write permission");
                Reflect.set(window, "draftPickerCalls", Reflect.get(window, "draftPickerCalls") + 1);
                Reflect.set(window, "draftPickerActive", navigator.userActivation.isActive);
                return { kind: "directory", name: "NEXT-READ-ONLY", async *values() {} };
            },
        });
    });
    await openDraft(page);
    await page.getByLabel("Draft model name", { exact: true }).fill("Changed");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    await page.getByRole("button", { name: "Select directory (read-only)" }).click();
    expect(await page.evaluate(() => Reflect.get(window, "draftPickerCalls"))).toBe(0);
    // Repeated driver evaluations refresh activation; wait with an in-page poll instead.
    await page.waitForFunction(() => !navigator.userActivation.isActive, null, { timeout: 10000 });
    await page.getByRole("button", { name: "Discard draft and continue" }).click();
    await expect(page.getByText("Selected directory: NEXT-READ-ONLY", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, "draftPickerCalls"))).toBe(1);
    expect(await page.evaluate(() => Reflect.get(window, "draftPickerActive"))).toBe(true);
});
