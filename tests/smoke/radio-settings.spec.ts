import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { build } from "vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { replaceRadioChecksum } from "../../src/domain/edgetx/checksum";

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
                entry: fileURLToPath(new URL("./helpers/radioSettingsHarness.ts", import.meta.url)),
                name: "R03Harness",
                formats: ["iife"],
            },
        },
    });
    for (const result of Array.isArray(built) ? built : [built]) {
        if (!("output" in result)) throw new Error("Unexpected settings harness build result.");
        for (const output of result.output) if (output.type === "chunk") harnessCode += output.code;
    }
    if (!harnessCode) throw new Error("Settings restore harness was not built.");
});
async function load(page: Page) {
    await page.goto("/");
    await page.addScriptTag({ content: harnessCode });
}
test.beforeEach(async ({ page }) => load(page));

test("reopens retained settings sources without target permission or automatic settings selection", async ({
    page,
}) => {
    const bytes = await page.evaluate(() => window.R03Harness.archiveBytes());
    await page.getByLabel("Select backup archive for inspection").setInputFiles({
        name: "settings.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(bytes),
    });
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await expect(
        page.getByRole("heading", { name: "Protected radio-settings restore review", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Select settings target read-only", exact: true })).toBeDisabled();
    await page.locator("#radio-settings-retained").check();
    await page.locator("#radio-settings-profile").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByLabel("Radio settings restore status")).toContainText("Retained settings source re-opened");
    await expect(page.getByRole("table", { name: "Protected settings operation review" })).toHaveCount(0);
});

test("reviews read-only target settings with explicit choices and blocks forced public apply", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Native settings target review requires Chromium handles.");
    await page.evaluate(() => window.R03Harness.installReadOnlyPicker());
    const bytes = await page.evaluate(() => window.R03Harness.archiveBytes());
    await page.getByLabel("Select backup archive for inspection").setInputFiles({
        name: "settings.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(bytes),
    });
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await page.locator("#radio-settings-retained").check();
    await page.locator("#radio-settings-profile").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Select settings target read-only", exact: true }).click();
    await expect(page.locator("#radio-settings-same-unit")).toBeVisible();
    expect(await page.evaluate(() => window.R03Harness.readOnlyPickerOptions())).toEqual({ mode: "read" });
    await expect(page.locator("#radio-settings-volume")).not.toBeChecked();
    await expect(page.locator("#radio-settings-active")).toHaveValue("");
    const original = await page.evaluate(() => window.R03Harness.readOnlyPickerState());
    await page.locator("#radio-settings-same-unit").check();
    await page.locator("#radio-settings-volume").check();
    await page.locator("#radio-settings-active").selectOption("59");
    await page.getByRole("button", { name: "Prepare protected settings plan", exact: true }).click();
    await expect(page.getByRole("table", { name: "Protected settings operation review" })).toContainText(
        "speakerVolume",
    );
    await expect(page.getByRole("table", { name: "Protected settings operation review" })).toContainText("currModel");
    const apply = page.getByRole("button", { name: "Apply protected settings (disabled until R04)", exact: true });
    await expect(apply).toBeDisabled();
    await apply.evaluate((element) => element.removeAttribute("disabled"));
    await apply.click();
    expect(await page.evaluate(() => window.R03Harness.readOnlyPickerState())).toEqual(original);
    await expect(page.getByLabel("Radio settings restore status")).toContainText("not applied");
    await page.locator("#radio-settings-volume").uncheck();
    await expect(page.getByRole("table", { name: "Protected settings operation review" })).toHaveCount(0);
});

test("changes only selected target scalars and CRC in marked synthetic targets with all model/asset bytes retained", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Synthetic native settings execution is Chromium-only.");
    const prepared = await page.evaluate(() => window.R03Harness.prepare());
    const before = await page.evaluate((root) => window.R03Harness.state(root), prepared.testRoot);
    expect((await page.evaluate((id) => window.R03Harness.execute(id), prepared.id)).outcome).toBe("verified");
    const after = await page.evaluate((root) => window.R03Harness.state(root), prepared.testRoot);
    const expected = new TextDecoder().decode(
        replaceRadioChecksum(
            new TextEncoder().encode(
                before.radioText
                    .replace("speakerVolume: 3", "speakerVolume: 5")
                    .replace("currModel: 7", "currModel: 59"),
            ),
        ),
    );
    expect(after.radioText).toBe(expected);
    expect(after.radioMode).toBe("verification-only");
    expect(after.radioSha256).toBe(prepared.candidateRadioSha256);
    expect(after.models).toEqual(before.models);
    expect(after.assetBytes).toEqual(before.assetBytes);
    expect(after.empty).toBe("EMPTY");
});

test("recovers a cancelled protected-settings operation after a genuine page reload with the versioned policy intact", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Synthetic native settings recovery is Chromium-only.");
    const prepared = await page.evaluate(() => window.R03Harness.prepare());
    const original = await page.evaluate((root) => window.R03Harness.state(root), prepared.testRoot);
    expect((await page.evaluate((id) => window.R03Harness.execute(id, true), prepared.id)).outcome).toBe("cancelled");
    await load(page);
    const resumed = await page.evaluate(({ id, testRoot }) => window.R03Harness.resume(id, testRoot), prepared);
    expect(resumed.report.outcome).toBe("verified");
    expect(resumed.inspection.verifiedFiles).toBe(1);
    expect(resumed.state.radioSha256).toBe(prepared.candidateRadioSha256);
    expect(resumed.state.models).toEqual(original.models);
    expect(resumed.state.assetBytes).toEqual(original.assetBytes);
    expect(resumed.state.radioMode).toBe("verification-only");
});

test("rejects protected mismatches, unmarked native targets and public execution with complete acknowledgements", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Synthetic settings target admission is Chromium-only.");
    await expect(page.evaluate(() => window.R03Harness.prepare({ mismatch: true }))).rejects.toThrow("Protected");
    const unmarked = await page.evaluate(() => window.R03Harness.prepare({ marked: false }));
    await expect(page.evaluate((id) => window.R03Harness.execute(id), unmarked.id)).rejects.toThrow("test-only");
    const prepared = await page.evaluate(() => window.R03Harness.prepare());
    const before = await page.evaluate((root) => window.R03Harness.state(root), prepared.testRoot);
    await expect(page.evaluate((id) => window.R03Harness.publicApply(id), prepared.id)).rejects.toThrow("R04");
    expect(await page.evaluate((root) => window.R03Harness.state(root), prepared.testRoot)).toEqual(before);
});
