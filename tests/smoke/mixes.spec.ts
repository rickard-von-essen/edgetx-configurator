import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";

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
    async function output() {
        await page.getByRole("checkbox", { name: /I reviewed the complete Mixes plan/ }).check();
        await page.getByRole("checkbox", { name: /I will save Mixes output/ }).check();
        await page.getByRole("button", { name: "Prepare Mixes output", exact: true }).click();
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Download Mixes output", exact: true }).click(),
        ]);
        const path = await download.path();
        if (!path) throw new Error("Missing source-bound Mixes output");
        expect(download.suggestedFilename()).toBe("model07.yml");
        return readFileSync(path);
    }
    expect(await output()).toEqual(original);
    await expect(page.getByLabel("Captured line for RAM Mixes edit", { exact: true })).toHaveValue("");
    await expect(
        page.getByRole("button", { name: /Start RAM-only|Prepare native|Download native|collection/i }),
    ).toHaveCount(0);
    await page.getByLabel("Captured line for RAM Mixes edit", { exact: true }).selectOption("0");
    await page.getByLabel("Mix weight (-500..500 percent or native source)", { exact: true }).fill("500");
    await page.getByLabel("Mix offset (-500..500 percent or native source)", { exact: true }).fill("-500");
    await page.getByLabel("Mix line 0: source choices", { exact: true }).selectOption("!I31");
    await page.getByLabel("Mix multiplex (native enum)", { exact: true }).selectOption("REPL");
    await expect(page.getByLabel("Prepared Mixes output")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Prepare Mixes output", exact: true })).toBeDisabled();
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
    const expected = createMixDraft(original, { profileId: "pocket-elrs-2.12.4" });
    expected.apply([
        { path: ["mixData", 0, "weight"], value: 500 },
        { path: ["mixData", 0, "offset"], value: -500 },
        { path: ["mixData", 0, "srcRaw"], value: "!I31" },
        { path: ["mixData", 0, "mltpx"], value: "REPL" },
    ]);
    expect(await output()).toEqual(Buffer.from(expected.draftBytes()));
    await expect(page.getByLabel("Mixes draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Undo Mixes edit", exact: true }).click();
    await expect(page.getByLabel("Prepared Mixes output")).toHaveCount(0);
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

test("reviews complete source-bound trim, timing and ordered Mixes output in an exclusive guarded RAM workbench", async ({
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
    await page.getByRole("button", { name: "Start RAM Mixes workbench", exact: true }).click();
    const workbench = page.getByRole("region", { name: "RAM Mixes workbench", exact: true });
    const inventory = page.getByRole("table", { name: "Ordered Mixes workbench inventory" });
    await expect(page.getByLabel("Captured Mixes line", { exact: true })).toHaveValue("");
    await expect(workbench.getByRole("button", { name: "Prepare Mixes workbench output", exact: true })).toBeDisabled();
    await expect(workbench.getByRole("button", { name: "Download Mixes workbench output", exact: true })).toHaveCount(
        0,
    );
    await expect(page.getByRole("button", { name: "Start RAM-only Mixes draft", exact: true })).toHaveCount(0);
    await page.getByLabel("Captured Mixes line", { exact: true }).selectOption("0");
    await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("delay");
    await page.getByLabel("New timing precision", { exact: true }).selectOption("1");
    await page.getByLabel("New up raw ticks (0..250)", { exact: true }).fill("250");
    await page.getByLabel("New down raw ticks (0..250)", { exact: true }).fill("1");
    await expect(page.getByLabel("Mixes timing seconds")).toContainText("up 2.50 s, down 0.01 s");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    async function apply() {
        await page.getByRole("checkbox", { name: /I reviewed this complete RAM-only command/ }).check();
        await page.getByRole("button", { name: "Apply reviewed Mixes RAM command", exact: true }).click();
    }
    await apply();
    await expect(inventory.locator("tbody tr").first()).toContainText("delayUp: 250");
    await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("trim");
    await page.getByLabel("New trim setting", { exact: true }).selectOption("1");
    await apply();
    await expect(inventory.locator("tbody tr").first()).toContainText("Trim: No");
    await page.getByRole("button", { name: "Undo Mixes workbench", exact: true }).click();
    await expect(inventory.locator("tbody tr").first()).toContainText("Trim: Yes");
    await page.getByRole("button", { name: "Redo Mixes workbench", exact: true }).click();
    await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("copy-channel");
    await expect(page.getByLabel("Explicit destination channel", { exact: true })).toHaveValue("");
    await page.getByLabel("Explicit destination channel", { exact: true }).selectOption("31");
    await apply();
    await expect(inventory.locator("tbody tr")).toHaveCount(5);
    await expect(inventory.locator("tbody tr").last()).toContainText("CH32");
    await page.getByLabel("Captured Mixes line", { exact: true }).selectOption("4");
    await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("delete");
    await apply();
    await expect(inventory.locator("tbody tr")).toHaveCount(4);
    await page.getByLabel("Captured Mixes line", { exact: true }).selectOption("0");
    await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("down");
    await apply();
    await expect(inventory.locator("tbody tr").first()).toContainText("CH2");
    await expect(page.getByLabel("Mixes workbench qualification gate")).toContainText("No source/radio writes");
    await page.getByRole("checkbox", { name: /I reviewed the complete Mixes workbench plan/ }).check();
    await page.getByRole("checkbox", { name: /I will save Mixes workbench output/ }).check();
    await page.getByRole("button", { name: "Prepare Mixes workbench output", exact: true }).click();
    const [workbenchDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download Mixes workbench output", exact: true }).click(),
    ]);
    const workbenchPath = await workbenchDownload.path();
    if (!workbenchPath) throw new Error("Missing complete Mixes workbench output");
    const expected = createMixWorkbench(original, { profileId: "pocket-elrs-2.12.4" });
    expected.setTiming(0, "delay", { precision: 1, up: 250, down: 1 });
    expected.setTrim(0, 1);
    expected.assign(0, 31, "copy");
    expected.remove(4);
    expected.move(0, "down");
    expect(readFileSync(workbenchPath)).toEqual(Buffer.from(expected.draftBytes()));
    await expect(page.getByLabel("Mixes workbench state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Close Mixes workbench", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await page.getByRole("button", { name: "Reset Mixes workbench to original", exact: true }).click();
    await expect(page.getByLabel("Mixes workbench state")).toContainText("Clean RAM Mixes");
    await page.getByRole("button", { name: "Close Mixes workbench", exact: true }).click();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged source download");
    expect(readFileSync(path)).toEqual(original);
});
