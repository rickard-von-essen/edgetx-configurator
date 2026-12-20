import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";

test("reviews complete source-bound curve output with explicit choices, undo, root guards and unchanged originals", async ({
    page,
}) => {
    const original = readFileSync(new URL("../fixtures/pocket-2.12.4/native/MODELS/model07.yml", import.meta.url));
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles({
        name: "model07.yml",
        mimeType: "application/yaml",
        buffer: original,
    });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only Inputs curve draft", exact: true }).click();
    async function output() {
        await page.getByRole("checkbox", { name: /I reviewed the complete curve type\/value plan/ }).check();
        await page.getByRole("checkbox", { name: /I will save curve output/ }).check();
        await page.getByRole("button", { name: "Prepare Inputs curve output", exact: true }).click();
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Download Inputs curve output", exact: true }).click(),
        ]);
        const path = await download.path();
        if (!path) throw new Error("Missing source-bound curve output");
        expect(download.suggestedFilename()).toBe("model07.yml");
        return readFileSync(path);
    }
    expect(await output()).toEqual(original);
    await expect(page.getByRole("img", { name: "Applied Inputs curve graph" })).toHaveCount(0);
    await expect(page.getByLabel("Captured line for RAM curve edit", { exact: true })).toHaveValue("");
    await expect(page.getByRole("button", { name: "Start RAM-only model draft", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Prepare native|Prepare Inputs line|Download native/ })).toHaveCount(
        0,
    );
    await page.getByLabel("Captured line for RAM curve edit", { exact: true }).selectOption("0");
    await expect(page.getByRole("img", { name: "Applied Inputs curve graph" })).toBeVisible();
    const appliedPreview = await page.getByLabel("Applied curve preview pair").textContent();
    await page.getByLabel("Explicit curve type", { exact: true }).selectOption("1");
    await page.getByLabel("Explicit curve value", { exact: true }).fill("25");
    await expect(page.getByLabel("Applied curve preview pair")).toHaveText(appliedPreview!);
    await expect(
        page.getByText("Preview uses the applied RAM pair only; pending curve text is not plotted."),
    ).toBeVisible();
    await expect(page.getByLabel("Prepared Inputs curve output")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Prepare Inputs curve output", exact: true })).toBeDisabled();
    const apply = page.getByRole("button", { name: "Apply reviewed Inputs curve pair to RAM", exact: true });
    await expect(apply).toBeDisabled();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Explicit curve value", { exact: true })).toHaveValue("25");
    await page.locator("#input-curve-reviewed").check();
    await apply.click();
    await expect(page.getByLabel("Applied curve preview pair")).toContainText("Expo; value 25");
    await expect(page.getByRole("table", { name: "Curve-only native samples" })).toContainText("416 / 40.625%");
    await expect(page.getByLabel("Inputs curve draft state")).toContainText("Unsaved RAM curve changes");
    await expect(
        page.getByRole("table", { name: "RAM Inputs curve parameters" }).locator("tbody tr").first(),
    ).toContainText("1 / 25");
    await expect(page.getByLabel("Inputs curve qualification gate")).toContainText("remain disabled");
    const expected = createInputCurveDraft(original, { profileId: "pocket-elrs-2.12.4" });
    expected.set(0, { type: 1, value: 25 });
    expect(await output()).toEqual(Buffer.from(expected.draftBytes()));
    await expect(page.getByLabel("Inputs curve draft state")).toContainText("Unsaved RAM curve changes");
    await page.getByRole("button", { name: "Undo Inputs curve edit", exact: true }).click();
    await expect(page.getByLabel("Applied curve preview pair")).toHaveText(appliedPreview!);
    await expect(page.getByLabel("Prepared Inputs curve output")).toHaveCount(0);
    await expect(page.getByLabel("Inputs curve draft state")).toContainText("Clean RAM curve draft");
    await page.getByRole("button", { name: "Redo Inputs curve edit", exact: true }).click();
    await page.getByLabel("Explicit curve type", { exact: true }).selectOption("2");
    await expect(page.getByLabel("Explicit curve value", { exact: true })).toHaveValue("");
    await page.getByLabel("Explicit curve value", { exact: true }).selectOption("3");
    await page.locator("#input-curve-reviewed").check();
    await apply.click();
    await expect(
        page.getByRole("table", { name: "RAM Inputs curve parameters" }).locator("tbody tr").first(),
    ).toContainText("2 / 3");
    expected.set(0, { type: 2, value: 3 });
    expect(await output()).toEqual(Buffer.from(expected.draftBytes()));
    await page.getByLabel("Explicit curve type", { exact: true }).selectOption("2");
    await page.getByLabel("Explicit curve value", { exact: true }).selectOption("6");
    await page.locator("#input-curve-reviewed").check();
    await apply.click();
    await expect(
        page.getByRole("table", { name: "Curve-only native samples" }).locator("tbody tr").nth(2),
    ).toContainText("-1024 / -100%");
    const stepPath = await page
        .getByRole("img", { name: "Applied Inputs curve graph" })
        .locator("path")
        .getAttribute("d");
    expect(stepPath?.match(/M/g)).toHaveLength(2);
    expected.set(0, { type: 2, value: 6 });
    expect(await output()).toEqual(Buffer.from(expected.draftBytes()));
    await page.getByRole("button", { name: "Reset Inputs curves to original", exact: true }).click();
    await expect(page.getByRole("img", { name: "Applied Inputs curve graph" })).toHaveCount(0);
    await page.getByRole("button", { name: "Close Inputs curve draft", exact: true }).click();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged curve source download");
    expect(readFileSync(path)).toEqual(original);
});
