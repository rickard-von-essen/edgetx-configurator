import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";

const profileId = "pocket-elrs-2.12.4";
const native = readFileSync(new URL("../fixtures/pocket-2.12.4/native/MODELS/model07.yml", import.meta.url));
const companion = readFileSync(new URL("../fixtures/pocket-2.12.4/companion/pocket.etx", import.meta.url));

async function open(page: Page, kind: "native" | "companion") {
    await page.goto("/");
    if (kind === "companion")
        await page.getByLabel("Open Companion .etx document").setInputFiles({
            name: "outputs.etx",
            mimeType: "application/zip",
            buffer: companion,
        });
    else
        await page.getByLabel("Select files or archives").setInputFiles([
            { name: "model07.yml", mimeType: "application/yaml", buffer: native },
            { name: "model09.yml", mimeType: "application/yaml", buffer: native },
        ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page
        .getByRole("button", { name: `Inspect model file ${kind === "companion" ? "MODELS/" : ""}model07.yml` })
        .click();
    await page.getByRole("button", { name: "Outputs RAM", exact: true }).click();
    await expect(page.getByLabel("Output channel", { exact: true })).toHaveValue("");
}
async function apply(page: Page) {
    await page.getByTestId("outputs-reviewed").check();
    await page.getByTestId("outputs-apply").click();
}
async function materialize(page: Page) {
    await page.getByLabel("Output channel", { exact: true }).selectOption("0");
    await expect(page.getByTestId("outputs-batch-review")).toContainText("No commands staged");
    await expect(page.getByTestId("outputs-selected-state")).toContainText("selection does not insert");
    await page.getByTestId("outputs-materialize").click();
    await page.getByLabel("Output channel", { exact: true }).selectOption("31");
    await page.getByTestId("outputs-materialize").click();
    await expect(page.getByTestId("outputs-batch-review")).toContainText("CH1");
    await expect(page.getByTestId("outputs-batch-review")).toContainText("CH32");
    await apply(page);
}
async function keep(page: Page) {
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
}
async function noWriter(page: Page) {
    await expect(
        page.getByRole("button", {
            name: /Prepare .*output|Download .*output|Apply reviewed .*collection|Prepare native|Download native/i,
        }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start RAM-only model draft", exact: true })).toHaveCount(0);
}

for (const kind of ["native", "companion"] as const)
    test(`${kind} selected model explicitly materializes CH1/CH32 and edits reviewed Outputs only in guarded RAM`, async ({
        page,
    }) => {
        const original = kind === "native" ? native : Buffer.from(unzipSync(companion)["MODELS/model07.yml"]!);
        expect(original.toString()).not.toContain("limitData:");
        await open(page, kind);
        await noWriter(page);
        await materialize(page);
        await expect(page.getByTestId("outputs-state")).toContainText("Unsaved");
        await page.getByLabel("Output channel", { exact: true }).selectOption("0");
        await expect(page.getByTestId("outputs-min")).toHaveValue("-100.0");
        await expect(page.getByTestId("outputs-max")).toHaveValue("100.0");
        await expect(page.getByTestId("outputs-center")).toHaveValue("1500");
        await page.getByTestId("outputs-min").fill("-99.9");
        await page.getByTestId("outputs-max").fill("99.9");
        await page.getByTestId("outputs-offset").fill("-0.1");
        await page.getByTestId("outputs-name").fill("Ail");
        await expect(page.getByTestId("outputs-undo")).toBeDisabled();
        if (kind === "native") {
            await page.getByRole("button", { name: "Inspect model file model09.yml", exact: true }).click();
            await keep(page);
            await expect(page.getByTestId("outputs-name")).toHaveValue("Ail");
        }
        await page.getByLabel("Model format context").selectOption("");
        await keep(page);
        await expect(page.getByLabel("Model format context")).toHaveValue(profileId);
        await page.getByRole("button", { name: "Inventory", exact: true }).click();
        await keep(page);
        await page.getByTestId("outputs-stage-row").click();
        await page.getByLabel("Output channel", { exact: true }).selectOption("31");
        await page.getByTestId("outputs-name").fill("End");
        await page.getByTestId("outputs-stage-row").click();
        await expect(page.getByTestId("outputs-batch-review")).toContainText("Ail");
        await expect(page.getByTestId("outputs-batch-review")).toContainText("End");
        await apply(page);
        await expect(page.getByTestId("outputs-applied-plan")).toContainText("Ail");
        await expect(page.getByTestId("outputs-applied-plan")).toContainText("End");
        await expect(page.getByTestId("outputs-applied-0")).toContainText("Minimum: 1 native; -99.9%");
        await expect(page.getByTestId("outputs-applied-0")).toContainText("Maximum: -1 native; 99.9%");
        await expect(page.getByTestId("outputs-applied-0")).toContainText("Subtrim: -1 native; -0.1%");
        await page.getByTestId("outputs-undo").click();
        await page.getByLabel("Output channel", { exact: true }).selectOption("0");
        await expect(page.getByTestId("outputs-name")).toHaveValue("");
        await page.getByTestId("outputs-redo").click();
        await expect(page.getByTestId("outputs-name")).toHaveValue("Ail");
        await page.getByRole("button", { name: "Close Outputs RAM", exact: true }).click();
        await keep(page);
        await page.getByTestId("outputs-reset").click();
        await expect(page.getByTestId("outputs-state")).toContainText("Clean");
        await page.getByRole("button", { name: "Close Outputs RAM", exact: true }).click();
        await page.getByRole("button", { name: "Inventory", exact: true }).click();
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            page
                .getByRole("button", {
                    name: `Download ${kind === "companion" ? "MODELS/" : ""}model07.yml`,
                    exact: true,
                })
                .click(),
        ]);
        const path = await download.path();
        if (!path) throw new Error("Missing unchanged captured Outputs model download");
        expect(readFileSync(path)).toEqual(original);
    });

test("stages global Extended and distant-channel endpoint corrections as one exact atomic batch and rejects invalid text", async ({
    page,
}) => {
    await open(page, "native");
    await materialize(page);
    await page.getByTestId("outputs-extended").selectOption("1");
    await page.getByLabel("Output channel", { exact: true }).selectOption("0");
    await page.getByTestId("outputs-min").fill("-150");
    await page.getByTestId("outputs-stage-row").click();
    await page.getByLabel("Output channel", { exact: true }).selectOption("31");
    await page.getByTestId("outputs-max").fill("150");
    await page.getByTestId("outputs-stage-row").click();
    await apply(page);
    await page.getByTestId("outputs-extended").selectOption("0");
    await apply(page);
    await expect(page.getByTestId("outputs-state")).toContainText("Unsaved");
    await expect(page.getByTestId("outputs-error")).toBeVisible();
    await expect(page.getByTestId("outputs-status")).toContainText("Entire batch rejected");
    await expect(page.getByTestId("outputs-state")).toContainText("undo 2");
    await expect(page.getByTestId("outputs-applied-plan")).toContainText("Current Extended limits: 1");
    await expect(page.getByTestId("outputs-max")).toHaveValue("150.0");
    await expect(page.getByTestId("outputs-batch-review")).toContainText("0");
    await page.getByLabel("Output channel", { exact: true }).selectOption("0");
    await expect(page.getByTestId("outputs-min")).toHaveValue("-150.0");
    await page.getByTestId("outputs-min").fill("-100");
    await page.getByTestId("outputs-stage-row").click();
    await page.getByLabel("Output channel", { exact: true }).selectOption("31");
    await page.getByTestId("outputs-max").fill("100");
    await page.getByTestId("outputs-stage-row").click();
    await expect(page.getByTestId("outputs-batch-review")).toContainText("CH1");
    await expect(page.getByTestId("outputs-batch-review")).toContainText("CH32");
    await apply(page);
    await expect(page.getByTestId("outputs-extended")).toHaveValue("");
    await expect(page.getByTestId("outputs-applied-plan")).toContainText("Current Extended limits: 0");
    await page.getByLabel("Output channel", { exact: true }).selectOption("0");
    for (const [id, invalid, valid] of [
        ["outputs-offset", "-0.01", "-0.1"],
        ["outputs-center", "1500.1", "1501"],
        ["outputs-name", "ABCDE", "Ail"],
    ] as const) {
        await page.getByTestId(id).fill(invalid);
        await page.getByTestId("outputs-stage-row").click();
        await expect(page.getByTestId("outputs-error")).toBeVisible();
        await expect(page.getByTestId("outputs-undo")).toBeDisabled();
        await page.getByRole("button", { name: "Inspect model file model09.yml", exact: true }).click();
        await keep(page);
        await expect(page.getByTestId(id)).toHaveValue(invalid);
        await page.getByTestId(id).fill(valid);
    }
    await page.getByTestId("outputs-stage-row").click();
    await apply(page);
    await expect(page.getByTestId("outputs-applied-0")).toContainText("Center: 1 native; 1501 µs");
    await expect(page.getByTestId("outputs-applied-0")).toContainText("Subtrim: -1 native; -0.1%");
    await noWriter(page);
    await page.getByTestId("outputs-reset").click();
    await expect(page.getByTestId("outputs-state")).toContainText("Clean");
});

test("collection Outputs inspects the current RAM slot, gates all output and commit, and leaf discard preserves earlier frames", async ({
    page,
}) => {
    await page.goto("/");
    await page.getByLabel("Open Companion .etx document").setInputFiles({
        name: "outputs.etx",
        mimeType: "application/zip",
        buffer: companion,
    });
    await page.getByRole("button", { name: "Model lifecycle", exact: true }).click();
    await page.getByLabel("Explicit lifecycle context").selectOption(profileId);
    await page.getByLabel("Lifecycle command", { exact: true }).selectOption("create");
    await page.getByLabel("Explicit empty target slot (0..59)").fill("0");
    await page.getByLabel("Reviewed model name (10 supported ASCII characters maximum)").fill("Current");
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByLabel("Lifecycle command", { exact: true })).toHaveValue("");
    await page.getByRole("button", { name: "Select collection slot 0", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection Outputs RAM", exact: true }).click();
    await expect(page.getByLabel("Selected model Outputs RAM", { exact: true })).toContainText("MODELS/model00.yml");
    await expect(page.getByLabel("Collection Outputs qualification gate")).toContainText(
        "unavailable until actual Companion",
    );
    await materialize(page);
    await noWriter(page);
    await expect(page.getByLabel("Collection native export", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await keep(page);
    await page.getByLabel("Explicit lifecycle context").selectOption("");
    await keep(page);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await keep(page);
    await page.getByRole("button", { name: "Close Outputs RAM", exact: true }).click();
    await page.getByRole("button", { name: "Discard draft and continue", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Current");
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).not.toContainText("Current");
    await page.getByRole("button", { name: "Redo collection command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Current");
    await page.getByRole("button", { name: "Edit selected collection Outputs RAM", exact: true }).click();
    await expect(page.getByTestId("outputs-state")).toContainText("Clean");
    await expect(page.getByLabel("Output channel", { exact: true })).toHaveValue("");
});
