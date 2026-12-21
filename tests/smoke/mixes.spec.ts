import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("edits only existing Mixes in RAM with atomic history, exclusive modes, root guards and unchanged original downloads", async ({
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
    await page.getByRole("button", { name: "Start RAM-only Mixes draft", exact: true }).click();
    await expect(page.getByLabel("Captured line for RAM Mixes edit", { exact: true })).toHaveValue("");
    await expect(
        page.getByRole("button", { name: /Start RAM-only|Prepare native|Download native|collection/i }),
    ).toHaveCount(0);
    await page.getByLabel("Captured line for RAM Mixes edit", { exact: true }).selectOption("0");
    await page.getByLabel("Mix weight (-500..500 percent or native source)", { exact: true }).fill("500");
    await page.getByLabel("Mix offset (-500..500 percent or native source)", { exact: true }).fill("-500");
    await page.getByLabel("Mix line 0: source choices", { exact: true }).selectOption("!I31");
    await page.getByLabel("Mix multiplex (native enum)", { exact: true }).selectOption("REPL");
    await expect(
        page.getByRole("table", { name: "Applied RAM Mixes fields" }).locator("tbody tr").first(),
    ).toContainText("weight: 100");
    await expect(page.getByRole("button", { name: "Undo Mixes edit", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Mix weight (-500..500 percent or native source)", { exact: true })).toHaveValue(
        "500",
    );
    await page.getByRole("button", { name: "Apply pending Mixes fields to RAM", exact: true }).click();
    await expect(page.getByLabel("Mixes draft state")).toContainText("undo 1");
    await expect(
        page.getByRole("table", { name: "Applied RAM Mixes fields" }).locator("tbody tr").first(),
    ).toContainText("srcRaw: !I31");
    await expect(
        page.getByRole("table", { name: "Applied RAM Mixes fields" }).locator("tbody tr").first(),
    ).toContainText("offset: -500");
    await expect(page.getByLabel("Mixes qualification gate")).toContainText("remain disabled");
    await page.getByRole("button", { name: "Undo Mixes edit", exact: true }).click();
    await expect(page.getByLabel("Mixes draft state")).toContainText("Clean RAM Mixes draft");
    await page.getByRole("button", { name: "Redo Mixes edit", exact: true }).click();
    await page.getByLabel("Mix weight (-500..500 percent or native source)", { exact: true }).fill("501");
    await page.getByRole("button", { name: "Apply pending Mixes fields to RAM", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "within +/-500" })).toBeVisible();
    await expect(page.getByLabel("Mixes draft state")).toContainText("undo 1");
    await page.getByRole("button", { name: "Discard pending Mixes text", exact: true }).click();
    await page.getByRole("button", { name: "Close Mixes draft", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await page.getByRole("button", { name: "Reset Mixes to original", exact: true }).click();
    await expect(page.getByLabel("Mixes draft state")).toContainText("Clean RAM Mixes draft");
    await page.getByRole("button", { name: "Close Mixes draft", exact: true }).click();
    await expect(page.getByRole("button", { name: "Start RAM-only model draft", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged Mixes source download");
    expect(readFileSync(path)).toEqual(original);
});
