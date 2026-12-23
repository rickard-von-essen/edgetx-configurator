import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { createModelOutputsDraft } from "../../src/features/models/modelOutputs";
import { pocketDefaultBytes } from "../../src/domain/edgetx/pocketDefault";
import { createModelNameExportBytes } from "../../src/features/models/modelNameExport";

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
async function exclusive(page: Page, collection = false) {
    await expect(page.getByRole("button", { name: "Start RAM-only model draft", exact: true })).toHaveCount(0);
    if (collection) {
        await expect(page.getByTestId("outputs-export-panel")).toHaveCount(0);
        await expect(page.getByLabel("Collection native export", { exact: true })).toHaveCount(0);
        await expect(page.getByTestId("collection-outputs-commit")).toBeDisabled();
    } else await expect(page.getByTestId("outputs-export-panel")).toBeVisible();
}
async function output(page: Page, filename: string) {
    await page.getByTestId("outputs-export-reviewed").check();
    await page.getByTestId("outputs-export-offline").check();
    await page.getByTestId("outputs-export-prepare").click();
    await expect(page.getByTestId("outputs-export-prepared")).toBeVisible();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("outputs-export-download").click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing source-bound complete Outputs offline download");
    expect(download.suggestedFilename()).toBe(filename);
    return readFileSync(path);
}
async function collectionCommand(page: Page, kind: string, slot = "", name = "") {
    await page.getByLabel("Lifecycle command", { exact: true }).selectOption(kind);
    if (slot) await page.getByLabel("Explicit empty target slot (0..59)").fill(slot);
    if (name) await page.getByLabel("Reviewed model name (10 supported ASCII characters maximum)").fill(name);
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByLabel("Lifecycle command", { exact: true })).toHaveValue("");
}
async function collectionOutput(page: Page) {
    await page.locator("#lifecycle-export-reviewed").check();
    await page.locator("#lifecycle-offline").check();
    await page.getByRole("button", { name: "Prepare native collection archive", exact: true }).click();
    await expect(page.getByLabel("Collection status")).toContainText("prepared and hashed");
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download native collection archive", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing complete reviewed collection archive");
    return unzipSync(readFileSync(path));
}

for (const kind of ["native", "companion"] as const)
    test(`${kind} selected model explicitly materializes CH1/CH32 and independently downloads complete guarded Outputs with exact no-op preservation`, async ({
        page,
    }) => {
        const original = kind === "native" ? native : Buffer.from(unzipSync(companion)["MODELS/model07.yml"]!);
        expect(original.toString()).not.toContain("limitData:");
        await open(page, kind);
        await exclusive(page);
        await expect(page.getByTestId("outputs-export-prepare")).toBeDisabled();
        expect(await output(page, kind === "native" ? "model07.yml" : "outputs.etx")).toEqual(
            kind === "native" ? native : companion,
        );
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
        const expected = createModelOutputsDraft(original, { profileId });
        expected.apply({
            rows: [
                { kind: "materialize", channel: 0 },
                { kind: "materialize", channel: 31 },
            ],
        });
        expected.apply({
            rows: [
                { kind: "update", channel: 0, values: { min: 1, max: -1, offset: -1, name: "Ail" } },
                { kind: "update", channel: 31, values: { name: "End" } },
            ],
        });
        const edited = await output(page, kind === "native" ? "model07.yml" : "outputs.etx");
        if (kind === "native") expect(edited).toEqual(Buffer.from(expected.draftBytes()));
        else {
            const members = unzipSync(edited);
            expect(Buffer.from(members["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
            for (const [path, bytes] of Object.entries(unzipSync(companion)))
                if (path !== "MODELS/model07.yml") expect(Buffer.from(members[path]!)).toEqual(Buffer.from(bytes));
        }
        await expect(page.getByTestId("outputs-state")).toContainText("Unsaved");
        await page.getByTestId("outputs-undo").click();
        await expect(page.getByTestId("outputs-export-prepared")).toHaveCount(0);
        await page.getByLabel("Output channel", { exact: true }).selectOption("0");
        await expect(page.getByTestId("outputs-name")).toHaveValue("");
        await page.getByTestId("outputs-redo").click();
        await expect(page.getByTestId("outputs-name")).toHaveValue("Ail");
        await page.getByRole("button", { name: "Close Outputs RAM", exact: true }).click();
        await keep(page);
        await page.getByTestId("outputs-reset").click();
        await expect(page.getByTestId("outputs-state")).toContainText("Clean");
        expect(await output(page, kind === "native" ? "model07.yml" : "outputs.etx")).toEqual(
            kind === "native" ? native : companion,
        );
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
    await exclusive(page);
    const expected = createModelOutputsDraft(native, { profileId });
    expected.apply({
        rows: [
            { kind: "materialize", channel: 0 },
            { kind: "materialize", channel: 31 },
        ],
    });
    expected.update(0, { offset: -1, ppmCenter: 1, name: "Ail" });
    expect(await output(page, "model07.yml")).toEqual(Buffer.from(expected.draftBytes()));
    await page.getByTestId("outputs-reset").click();
    await expect(page.getByTestId("outputs-state")).toContainText("Clean");
});

test("collection Outputs inspects the current RAM slot, requires separate review and leaf discard preserves earlier frames", async ({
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
        "independent complete applied-plan review",
    );
    await materialize(page);
    await exclusive(page, true);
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

test("commits the whole current renamed/moved Outputs plan once and downloads reversible collection frames without touching original members", async ({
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
    await collectionCommand(page, "create", "0", "Current");
    await page.getByRole("button", { name: "Select collection slot 0", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection model", exact: true }).click();
    await page.locator("#draft-model-name").fill("Renamed");
    await page.getByRole("button", { name: "Apply name to RAM draft", exact: true }).click();
    await page.getByLabel("Collection model commit", { exact: true }).getByRole("checkbox").check();
    await page.getByRole("button", { name: "Apply reviewed model edits to collection", exact: true }).click();
    await expect(page.locator("#draft-model-name")).toHaveCount(0);
    await collectionCommand(page, "move", "3");
    const current = createModelNameExportBytes(pocketDefaultBytes(), {
        filename: "model00.yml",
        profileId,
        name: "Renamed",
    }).bytes;
    await page.getByRole("button", { name: "Edit selected collection Outputs RAM", exact: true }).click();
    await expect(page.getByLabel("Selected model Outputs RAM", { exact: true })).toContainText("MODELS/model03.yml");
    await materialize(page);
    await page.getByTestId("outputs-extended").selectOption("1");
    await page.getByLabel("Output channel", { exact: true }).selectOption("0");
    await page.getByTestId("outputs-min").fill("-125");
    await page.getByTestId("outputs-max").fill("125");
    await page.getByTestId("outputs-offset").fill("0.1");
    await page.getByTestId("outputs-name").fill("Ail");
    await page.getByTestId("outputs-stage-row").click();
    await page.getByLabel("Output channel", { exact: true }).selectOption("31");
    await page.getByTestId("outputs-center").fill("1501");
    await page.getByTestId("outputs-name").fill("End");
    await page.getByTestId("outputs-stage-row").click();
    await expect(page.getByTestId("collection-outputs-reviewed")).toBeDisabled();
    await apply(page);
    await exclusive(page, true);
    await page.getByTestId("collection-outputs-reviewed").check();
    await page.getByTestId("collection-outputs-commit").click();
    await expect(page.getByLabel("RAM Outputs editor", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Collection draft state")).toContainText("Unsaved");
    const expected = createModelOutputsDraft(current, { profileId });
    expected.apply({
        rows: [
            { kind: "materialize", channel: 0 },
            { kind: "materialize", channel: 31 },
        ],
    });
    expected.apply({
        extendedLimits: 1,
        rows: [
            { kind: "update", channel: 0, values: { min: -250, max: 250, offset: 1, name: "Ail" } },
            { kind: "update", channel: 31, values: { ppmCenter: 1, name: "End" } },
        ],
    });
    const edited = await collectionOutput(page);
    expect(Buffer.from(edited["MODELS/model03.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    expect(edited["MODELS/model00.yml"]).toBeUndefined();
    for (const [path, bytes] of Object.entries(unzipSync(companion)))
        expect(Buffer.from(edited[path]!)).toEqual(Buffer.from(bytes));
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    const undone = await collectionOutput(page);
    expect(Buffer.from(undone["MODELS/model03.yml"]!)).toEqual(Buffer.from(current));
    await page.getByRole("button", { name: "Redo collection command", exact: true }).click();
    const redone = await collectionOutput(page);
    expect(Buffer.from(redone["MODELS/model03.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    await page.getByRole("button", { name: "Edit selected collection Outputs RAM", exact: true }).click();
    await expect(page.getByTestId("outputs-state")).toContainText("Clean applied Outputs RAM");
    await page.getByTestId("collection-outputs-reviewed").check();
    await page.getByTestId("collection-outputs-commit").click();
    await expect(page.getByLabel("Collection command review").locator("li")).toHaveCount(4);
    await expect(page.getByLabel("Collection draft state")).toContainText("Unsaved");
});

test("unknown and unsupported Outputs profiles cannot prepare offline bytes or acquire a hidden plan", async ({
    page,
}) => {
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles({
        name: "model07.yml",
        mimeType: "application/yaml",
        buffer: Buffer.from(native.toString().replace("2.12.4", "99.0.0")),
    });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: "Inspect model file model07.yml", exact: true }).click();
    await page.getByRole("button", { name: "Outputs RAM", exact: true }).click();
    await expect(page.getByTestId("outputs-export-prepare")).toBeDisabled();
    await expect(page.getByTestId("outputs-error")).toContainText("explicit source-qualified");
    await expect(page.getByLabel("Output channel", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Close Outputs RAM", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page.getByRole("button", { name: "Inspect model file model07.yml", exact: true }).click();
    await page.getByRole("button", { name: "Outputs RAM", exact: true }).click();
    await expect(page.getByTestId("outputs-export-prepare")).toBeDisabled();
    await expect(page.getByTestId("outputs-export-prepared")).toHaveCount(0);
});
