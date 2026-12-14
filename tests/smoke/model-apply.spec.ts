import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { build } from "vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

let harnessCode = "";
test.beforeAll(async () => {
    harnessCode = "";
    const built = await build({
        configFile: false,
        logLevel: "error",
        define: {
            __R02_RADIO__: JSON.stringify(
                readFileSync(new URL("../fixtures/pocket-2.12.4/native/RADIO/radio.yml", import.meta.url), "utf8"),
            ),
            __R02_MODEL__: JSON.stringify(
                readFileSync(new URL("../fixtures/pocket-2.12.4/native/MODELS/model07.yml", import.meta.url), "utf8"),
            ),
        },
        build: {
            write: false,
            emptyOutDir: false,
            minify: false,
            target: "es2022",
            lib: {
                entry: fileURLToPath(new URL("./helpers/modelApplyHarness.ts", import.meta.url)),
                name: "R02Harness",
                formats: ["iife"],
            },
        },
    });
    for (const result of Array.isArray(built) ? built : [built]) {
        if (!("output" in result)) throw new Error("Unexpected model harness build result.");
        for (const output of result.output) if (output.type === "chunk") harnessCode += output.code;
    }
    if (!harnessCode) throw new Error("Model restore harness was not built.");
});
async function load(page: Page) {
    await page.goto("/");
    await page.addScriptTag({ content: harnessCode });
}
test.beforeEach(async ({ page }) => load(page));

test("reopens retained model backups without target permission or automatic selection/apply", async ({ page }) => {
    const bytes = await page.evaluate(() => window.R02Harness.archiveBytes());
    await page
        .getByLabel("Select backup archive for inspection")
        .setInputFiles({ name: "models.zip", mimeType: "application/zip", buffer: Buffer.from(bytes) });
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Models-only restore/apply review", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Select current target read-only", exact: true })).toBeDisabled();
    await page.locator("#model-apply-retained").check();
    await page.locator("#model-apply-profile").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByLabel("Model restore status")).toContainText("Retained archive re-opened");
    await expect(page.getByRole("table", { name: "Models-only operation review" })).toHaveCount(0);
});

test("reviews read-only target changes and hard-blocks a forced public apply", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Native target review uses Chromium read-only handle capability.");
    await page.evaluate(() => window.R02Harness.installReadOnlyPicker());
    const bytes = await page.evaluate(() => window.R02Harness.archiveBytes());
    await page
        .getByLabel("Select backup archive for inspection")
        .setInputFiles({ name: "models.zip", mimeType: "application/zip", buffer: Buffer.from(bytes) });
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await page.locator("#model-apply-retained").check();
    await page.locator("#model-apply-profile").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Select current target read-only", exact: true }).click();
    await expect(page.locator("#model-apply-same-unit")).toBeVisible();
    expect(await page.evaluate(() => window.R02Harness.readOnlyPickerOptions())).toEqual({ mode: "read" });
    await expect(page.getByRole("button", { name: "Prepare models-only restore plan", exact: true })).toBeDisabled();
    await page.locator("#model-apply-same-unit").check();
    await page.getByRole("checkbox", { name: "Restore source slot 7: Restored", exact: true }).check();
    await page.getByRole("checkbox", { name: "Restore source slot 0: MODEL01", exact: true }).check();
    await expect(page.getByRole("checkbox", { name: "Delete target slot 7: Trainer", exact: true })).toBeDisabled();
    await page.getByRole("checkbox", { name: "Delete target slot 59: Target", exact: true }).check();
    await page.getByRole("button", { name: "Prepare models-only restore plan", exact: true }).click();
    await expect(page.getByRole("table", { name: "Models-only operation review" })).toContainText("replace");
    await expect(page.getByRole("table", { name: "Models-only operation review" })).toContainText("delete");
    const apply = page.getByRole("button", { name: "Apply selected models (disabled until R04)", exact: true });
    await expect(apply).toBeDisabled();
    await apply.evaluate((element) => element.removeAttribute("disabled"));
    await apply.click();
    expect((await page.evaluate(() => window.R02Harness.readOnlyPickerState())).models["model07.yml"]!.text).toContain(
        "Trainer",
    );
    await expect(page.getByLabel("Model restore status")).toContainText("not applied");
    await page.getByRole("checkbox", { name: "Restore source slot 0: MODEL01", exact: true }).uncheck();
    await expect(page.getByRole("table", { name: "Models-only operation review" })).toHaveCount(0);
});

test("executes qualified model-only changes solely in marked synthetic targets and retains radio/notes/assets", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Synthetic native execution is Chromium-only.");
    const prepared = await page.evaluate(() => window.R02Harness.prepare());
    const before = await page.evaluate((root) => window.R02Harness.state(root), prepared.testRoot);
    const report = await page.evaluate((id) => window.R02Harness.execute(id), prepared.id);
    expect(report.outcome).toBe("verified");
    const after = await page.evaluate((root) => window.R02Harness.state(root), prepared.testRoot);
    expect(after.models["model07.yml"]!.text).toContain("Restored");
    expect(after.models["model00.yml"]!.text).toContain("MODEL01");
    expect(after.models["model59.yml"]).toBeUndefined();
    expect(after.models["trainer.txt"]).toEqual(before.models["trainer.txt"]);
    expect(after.models["restored.txt"]).toBeUndefined();
    expect(after.radioSha256).toBe(before.radioSha256);
    expect(after.assetBytes).toEqual(before.assetBytes);
    expect(after.empty).toBe("EMPTY");
});

test("recovers a cancelled models-only operation after reload without touching radio or notes", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Synthetic native recovery is Chromium-only.");
    const prepared = await page.evaluate(() => window.R02Harness.prepare());
    const original = await page.evaluate((root) => window.R02Harness.state(root), prepared.testRoot);
    expect((await page.evaluate((id) => window.R02Harness.execute(id, true), prepared.id)).outcome).toBe("cancelled");
    await load(page);
    const resumed = await page.evaluate(({ id, testRoot }) => window.R02Harness.resume(id, testRoot), prepared);
    expect(resumed.report.outcome).toBe("verified");
    expect(resumed.inspection.verifiedFiles).toBe(1);
    expect(resumed.state.radioSha256).toBe(original.radioSha256);
    expect(resumed.state.models["trainer.txt"]).toEqual(original.models["trainer.txt"]);
});

test("rejects protected mismatches, unmarked native targets and public execution even with complete acknowledgements", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Synthetic native guard is Chromium-only.");
    await expect(page.evaluate(() => window.R02Harness.prepare({ mismatch: true }))).rejects.toThrow("Protected");
    const unmarked = await page.evaluate(() => window.R02Harness.prepare({ marked: false }));
    await expect(page.evaluate((id) => window.R02Harness.execute(id), unmarked.id)).rejects.toThrow("test-only");
    const prepared = await page.evaluate(() => window.R02Harness.prepare());
    await expect(page.evaluate((id) => window.R02Harness.publicApply(id), prepared.id)).rejects.toThrow("R04");
    expect(
        (await page.evaluate((root) => window.R02Harness.state(root), prepared.testRoot)).models["model07.yml"]!.text,
    ).toContain("Trainer");
});
