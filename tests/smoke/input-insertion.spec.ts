import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("keeps explicit default insertion RAM-only with pending/root/history guards and unchanged original downloads", async ({
    page,
}) => {
    const original = readFileSync(new URL("../fixtures/pocket-2.12.4/native/MODELS/model07.yml", import.meta.url));
    await page.goto("/");
    await page
        .getByLabel("Select files or archives")
        .setInputFiles({ name: "model07.yml", mimeType: "application/yaml", buffer: original });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only Inputs insertion draft", exact: true }).click();
    await expect(page.getByLabel("Captured channel for new line", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Explicit source for new Inputs line", { exact: true })).toHaveValue("");
    await expect(
        page.getByRole("button", { name: /Prepare Inputs|Prepare native|Apply reviewed.*collection/ }),
    ).toHaveCount(0);
    await page.getByLabel("Captured channel for new line", { exact: true }).selectOption("0");
    await page.getByLabel("Explicit source for new Inputs line", { exact: true }).selectOption("Ele");
    const append = page.getByRole("button", { name: "Append reviewed Inputs line to RAM", exact: true });
    await expect(append).toBeDisabled();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Explicit source for new Inputs line", { exact: true })).toHaveValue("Ele");
    await page.locator("#input-insertion-reviewed").check();
    await append.click();
    const rows = page.getByRole("table", { name: "RAM inserted Inputs lines" }).locator("tbody tr");
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(1)).toContainText("New Companion default line");
    await expect(rows.nth(1)).toContainText("srcRaw: Ele");
    await expect(page.getByLabel("Inputs insertion qualification gate")).toContainText("remain disabled");
    await expect(page.getByLabel("Inputs insertion draft state")).toContainText("Unsaved RAM");
    await page.getByRole("button", { name: "Undo Inputs insertion", exact: true }).click();
    await expect(rows).toHaveCount(4);
    await page.getByRole("button", { name: "Redo Inputs insertion", exact: true }).click();
    await expect(rows).toHaveCount(5);
    await page.getByRole("button", { name: "Reset Inputs insertions to original", exact: true }).click();
    await page.getByRole("button", { name: "Close Inputs insertion draft", exact: true }).click();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged insertion source download");
    expect(readFileSync(path)).toEqual(original);
});
