import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { createModelDraft } from "../../src/features/models/modelDraft";

test("downloads the independently reviewed complete captured-channel projection and keeps history/originals unchanged", async ({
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
    await page.getByRole("button", { name: "Start RAM-only Inputs line draft", exact: true }).click();
    const source = page.getByLabel("Captured line for RAM operation", { exact: true });
    const operation = page.getByLabel("Inputs line RAM command", { exact: true });
    await source.selectOption("0");
    await operation.selectOption("duplicate");
    await page.locator("#input-line-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }).click();
    await source.selectOption("4");
    await operation.selectOption("channel");
    const target = page.getByLabel("Captured target input channel", { exact: true });
    await expect(target).toHaveValue("");
    await target.selectOption("1");
    await page.locator("#input-line-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }).click();
    await expect(page.getByLabel("Inputs line export qualification gate")).toContainText("source-bound");
    await expect(page.getByRole("button", { name: "Prepare Inputs line output", exact: true })).toBeDisabled();
    await page.getByRole("checkbox", { name: /I reviewed final line order/ }).check();
    await page.getByRole("checkbox", { name: /I will save line output/ }).check();
    await page.getByRole("button", { name: "Prepare Inputs line output", exact: true }).click();
    const [channelOutput] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download Inputs line output", exact: true }).click(),
    ]);
    const channelPath = await channelOutput.path();
    if (!channelPath) throw new Error("Missing source-bound channel download");
    const expected = createInputLineDraft(original, { profileId: "pocket-elrs-2.12.4" });
    expected.duplicate(0);
    expected.moveToChannel(expected.state().rows[1]!.id, 1);
    expect(readFileSync(channelPath)).toEqual(Buffer.from(expected.draftBytes()));
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Inputs line draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Undo Inputs line command", exact: true }).click();
    await expect(page.getByLabel("Prepared Inputs line output")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Prepare Inputs line output", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Reset Inputs lines to original", exact: true }).click();
    await page.getByRole("button", { name: "Close Inputs line draft", exact: true }).click();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged channel source download");
    expect(readFileSync(path)).toEqual(original);
});

test("keeps same-channel drafts exclusive and reversible with reviewed source-bound output, pending/root guards and unchanged originals", async ({
    page,
}) => {
    const profileId = "pocket-elrs-2.12.4";
    const base = readFileSync(new URL("../fixtures/pocket-2.12.4/native/MODELS/model07.yml", import.meta.url));
    const lines = createInputLineDraft(base, { profileId });
    lines.duplicate(0);
    const scalar = createModelDraft(lines.draftBytes(), { profileId, historyLimit: 100 });
    scalar.apply([
        { path: ["expoData", 1, "srcRaw"], value: "Ele" },
        { path: ["expoData", 1, "weight"], value: 75 },
    ]);
    const original = Buffer.from(scalar.draftBytes());
    await page.goto("/");
    await page
        .getByLabel("Select files or archives")
        .setInputFiles({ name: "model07.yml", mimeType: "application/yaml", buffer: original });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only Inputs line draft", exact: true }).click();
    await expect(page.getByLabel("Captured line for RAM operation", { exact: true })).toHaveValue("");
    await expect(page.getByRole("button", { name: "Start RAM-only model draft", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Prepare native model file", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Inputs line export qualification gate")).toContainText("separately reviewed offline");
    await expect(page.getByRole("button", { name: "Prepare Inputs line output", exact: true })).toBeDisabled();
    const source = page.getByLabel("Captured line for RAM operation", { exact: true });
    const operation = page.getByLabel("Inputs line RAM command", { exact: true });
    async function command(id: string, op: string) {
        await source.selectOption(id);
        await operation.selectOption(op);
        await page.locator("#input-line-reviewed").check();
        await page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }).click();
    }
    await source.selectOption("0");
    await operation.selectOption("duplicate");
    await expect(
        page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(operation).toHaveValue("duplicate");
    await page.locator("#input-line-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }).click();
    await expect(page.getByRole("table", { name: "RAM ordered Inputs lines" }).locator("tbody tr")).toHaveCount(6);
    await command("1", "up");
    await expect(
        page.getByRole("table", { name: "RAM ordered Inputs lines" }).locator("tbody tr").nth(1),
    ).toContainText("weight: 75");
    await page.getByRole("checkbox", { name: /I reviewed final line order/ }).check();
    await page.getByRole("checkbox", { name: /I will save line output/ }).check();
    await page.getByRole("button", { name: "Prepare Inputs line output", exact: true }).click();
    const [lineOutput] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download Inputs line output", exact: true }).click(),
    ]);
    const linePath = await lineOutput.path();
    if (!linePath) throw new Error("Missing reviewed structural model download");
    const expected = createInputLineDraft(original, { profileId });
    expected.duplicate(0);
    expected.move(1, "up");
    expect(readFileSync(linePath)).toEqual(Buffer.from(expected.draftBytes()));
    await expect(page.getByLabel("Inputs line draft state")).toContainText("Unsaved");
    await command("5", "delete");
    await expect(page.getByLabel("Prepared Inputs line output")).toHaveCount(0);
    await expect(page.getByLabel("Inputs line draft state")).toContainText("Clean RAM line draft");
    await page.getByRole("button", { name: "Undo Inputs line command", exact: true }).click();
    await expect(page.getByRole("table", { name: "RAM ordered Inputs lines" }).locator("tbody tr")).toHaveCount(6);
    await page.getByRole("button", { name: "Redo Inputs line command", exact: true }).click();
    await expect(page.getByRole("table", { name: "RAM ordered Inputs lines" }).locator("tbody tr")).toHaveCount(5);
    await source.selectOption("4");
    await expect(operation.locator('option[value="delete"]')).toBeDisabled();
    await page.getByRole("button", { name: "Close Inputs line draft", exact: true }).click();
    await page.getByRole("button", { name: "Start RAM-only model draft", exact: true }).click();
    await page.getByRole("checkbox", { name: /I reviewed notes\/checklist associations/ }).check();
    await page.getByRole("checkbox", { name: /I will save into a new empty offline folder/ }).check();
    await page.getByRole("button", { name: "Prepare native model file", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download native model file", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged scalar output after closing the line experiment");
    expect(readFileSync(path)).toEqual(original);
});
