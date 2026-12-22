import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { zipSync, unzipSync } from "fflate";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { inspectRadioChecksum } from "../../src/domain/edgetx/checksum";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";

const original = readFileSync(new URL("../fixtures/pocket-2.12.4/companion/pocket.etx", import.meta.url));
const baseline = unzipSync(original);
const profileId = "pocket-elrs-2.12.4";
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const captured = (): Record<string, Uint8Array> => ({
    ...baseline,
    "MODELS/trainer.txt": new TextEncoder().encode("Checklist\r\n"),
    "OPAQUE/test.bin": new Uint8Array([0, 255, 128]),
    "EMPTY/": new Uint8Array(),
});
async function open(page: Page, input = original) {
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "lifecycle.etx", mimeType: "application/zip", buffer: Buffer.from(input) });
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toContainText("MODELS/model07.yml");
    await page.getByRole("button", { name: "Model lifecycle", exact: true }).click();
    await page.getByLabel("Explicit lifecycle context").selectOption(profileId);
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Trainer");
}
async function command(page: Page, op: string, slot = "", name = "") {
    await page.getByLabel("Lifecycle command", { exact: true }).selectOption(op);
    if (slot) await page.getByLabel("Explicit empty target slot (0..59)").fill(slot);
    if (name) await page.getByLabel("Reviewed model name (10 supported ASCII characters maximum)").fill(name);
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByLabel("Lifecycle command", { exact: true })).toHaveValue("");
}
async function download(page: Page) {
    await page.locator("#lifecycle-export-reviewed").check();
    await page.locator("#lifecycle-offline").check();
    await page.getByRole("button", { name: "Prepare native collection archive", exact: true }).click();
    await expect(page.getByLabel("Collection status")).toContainText("prepared and hashed");
    const [output] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download native collection archive", exact: true }).click(),
    ]);
    const path = await output.path();
    if (!path) throw new Error("Missing collection download");
    expect(output.suggestedFilename()).toBe("lifecycle.etx");
    return readFileSync(path);
}

test("commits independently reviewed complete Mixes fields and preserves prior collection commands on undo redo and output", async ({
    page,
}) => {
    const input = captured();
    await open(page, Buffer.from(zipSync(input, { level: 6 })));
    await command(page, "create", "0", "Default");
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection Mixes", exact: true }).click();
    await expect(page.getByRole("button", { name: "Prepare Mixes output", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("RAM Inputs curve draft")).toHaveCount(0);
    await page.getByLabel("Captured line for RAM Mixes edit", { exact: true }).selectOption("0");
    await page.getByLabel("Mix weight (-500..500 percent or native source)", { exact: true }).fill("75");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Mix weight (-500..500 percent or native source)", { exact: true })).toHaveValue("75");
    await page.getByRole("button", { name: "Apply pending Mixes fields to RAM", exact: true }).click();
    await page.getByLabel("Captured line for RAM Mixes edit", { exact: true }).selectOption("1");
    await page.getByLabel("Mix multiplex (native enum)", { exact: true }).selectOption("MUL");
    await page.getByRole("button", { name: "Apply pending Mixes fields to RAM", exact: true }).click();
    await expect(page.getByRole("button", { name: "Apply reviewed Mixes to collection", exact: true })).toBeDisabled();
    await page.locator("#collection-mixes-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Mixes to collection", exact: true }).click();
    await expect(page.getByLabel("RAM existing Mixes draft")).toHaveCount(0);
    const expected = createMixDraft(input["MODELS/model07.yml"]!, { profileId });
    expected.apply([
        { path: ["mixData", 0, "weight"], value: 75 },
        { path: ["mixData", 1, "mltpx"], value: "MUL" },
    ]);
    const edited = unzipSync(await download(page));
    expect(Buffer.from(edited["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(input))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(edited[path]!)).toEqual(Buffer.from(bytes));
    expect(edited["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    const undone = unzipSync(await download(page));
    expect(Buffer.from(undone["MODELS/model07.yml"]!)).toEqual(Buffer.from(input["MODELS/model07.yml"]!));
    expect(undone["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Redo collection command", exact: true }).click();
    const redone = unzipSync(await download(page));
    expect(Buffer.from(redone["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
});

test("commits complete ordered workbench copies and values with exclusive review, root guards and reversible collection output", async ({
    page,
}) => {
    const input = captured();
    await open(page, Buffer.from(zipSync(input, { level: 6 })));
    await command(page, "create", "0", "Default");
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection Mixes workbench", exact: true }).click();
    await expect(page.getByRole("button", { name: "Prepare Mixes workbench output", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("RAM existing Mixes draft")).toHaveCount(0);
    await page.getByLabel("Captured Mixes line", { exact: true }).selectOption("0");
    await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("copy-channel");
    await page.getByLabel("Explicit destination channel", { exact: true }).selectOption("31");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Explicit destination channel", { exact: true })).toHaveValue("31");
    await page.locator("#mix-workbench-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Mixes RAM command", exact: true }).click();
    await expect(
        page.getByRole("button", { name: "Apply reviewed Mixes workbench to collection", exact: true }),
    ).toBeDisabled();
    await page.locator("#collection-mix-workbench-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Mixes workbench to collection", exact: true }).click();
    await expect(page.getByLabel("RAM Mixes workbench", { exact: true })).toHaveCount(0);
    const expected = createMixWorkbench(input["MODELS/model07.yml"]!, { profileId });
    expected.assign(0, 31, "copy");
    const edited = unzipSync(await download(page));
    expect(Buffer.from(edited["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(input))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(edited[path]!)).toEqual(Buffer.from(bytes));
    expect(edited["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    const undone = unzipSync(await download(page));
    expect(Buffer.from(undone["MODELS/model07.yml"]!)).toEqual(Buffer.from(input["MODELS/model07.yml"]!));
    expect(undone["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Redo collection command", exact: true }).click();
    const redone = unzipSync(await download(page));
    expect(Buffer.from(redone["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
});

test("commits independently reviewed complete insertion plans and retains earlier collection commands on undo/redo", async ({
    page,
}) => {
    const input = captured();
    await open(page, Buffer.from(zipSync(input, { level: 6 })));
    await command(page, "create", "0", "Default");
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await page.getByRole("button", { name: "Insert lines in selected collection Inputs", exact: true }).click();
    await expect(page.getByRole("button", { name: "Prepare Inputs insertion output", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("RAM Inputs line draft")).toHaveCount(0);
    await expect(page.getByLabel("RAM Inputs curve draft")).toHaveCount(0);
    await page.getByLabel("Captured channel for new line", { exact: true }).selectOption("0");
    await page.getByLabel("Explicit source for new Inputs line", { exact: true }).selectOption("Ele");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Explicit source for new Inputs line", { exact: true })).toHaveValue("Ele");
    await page.locator("#input-insertion-reviewed").check();
    await page.getByRole("button", { name: "Append reviewed Inputs line to RAM", exact: true }).click();
    await expect(
        page.getByRole("button", { name: "Apply reviewed Inputs insertions to collection", exact: true }),
    ).toBeDisabled();
    await page.locator("#collection-insertions-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs insertions to collection", exact: true }).click();
    await expect(page.getByLabel("RAM Inputs insertion draft")).toHaveCount(0);
    const expected = createInputInsertionDraft(input["MODELS/model07.yml"]!, { profileId });
    expected.append(0, "Ele");
    const edited = unzipSync(await download(page));
    expect(Buffer.from(edited["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(input))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(edited[path]!)).toEqual(Buffer.from(bytes));
    expect(edited["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    const undone = unzipSync(await download(page));
    expect(Buffer.from(undone["MODELS/model07.yml"]!)).toEqual(Buffer.from(input["MODELS/model07.yml"]!));
    expect(undone["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Redo collection command", exact: true }).click();
    const redone = unzipSync(await download(page));
    expect(Buffer.from(redone["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
});

test("commits independently reviewed complete curve plans and preserves earlier collection commands on undo/redo", async ({
    page,
}) => {
    const input = captured();
    await open(page, Buffer.from(zipSync(input, { level: 6 })));
    await command(page, "create", "0", "Default");
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection Inputs curves", exact: true }).click();
    await expect(page.getByRole("button", { name: "Prepare Inputs curve output", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("RAM Inputs line draft")).toHaveCount(0);
    await page.getByLabel("Captured line for RAM curve edit", { exact: true }).selectOption("0");
    await page.getByLabel("Explicit curve type", { exact: true }).selectOption("2");
    await page.getByLabel("Explicit curve value", { exact: true }).selectOption("3");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByLabel("Explicit curve value", { exact: true })).toHaveValue("3");
    await page.locator("#input-curve-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs curve pair to RAM", exact: true }).click();
    await expect(
        page.getByRole("button", { name: "Apply reviewed Inputs curves to collection", exact: true }),
    ).toBeDisabled();
    await page.locator("#collection-curves-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs curves to collection", exact: true }).click();
    await expect(page.getByLabel("RAM Inputs curve draft")).toHaveCount(0);
    const expected = createInputCurveDraft(input["MODELS/model07.yml"]!, { profileId });
    expected.set(0, { type: 2, value: 3 });
    const edited = unzipSync(await download(page));
    expect(Buffer.from(edited["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(input))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(edited[path]!)).toEqual(Buffer.from(bytes));
    expect(edited["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    const undone = unzipSync(await download(page));
    expect(Buffer.from(undone["MODELS/model07.yml"]!)).toEqual(Buffer.from(input["MODELS/model07.yml"]!));
    expect(undone["MODELS/model00.yml"]).toBeDefined();
    await page.getByRole("button", { name: "Redo collection command", exact: true }).click();
    const redone = unzipSync(await download(page));
    expect(Buffer.from(redone["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
});

test("commits source-bound captured-channel lines through an independently reviewed reversible collection command", async ({
    page,
}) => {
    const input = captured();
    await open(page, Buffer.from(zipSync(input, { level: 6 })));
    await command(page, "create", "0", "Default");
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection Inputs lines", exact: true }).click();
    await expect(page.getByRole("button", { name: "Prepare Inputs line output", exact: true })).toHaveCount(0);
    await page.getByLabel("Captured line for RAM operation", { exact: true }).selectOption("0");
    await page.getByLabel("Inputs line RAM command", { exact: true }).selectOption("duplicate");
    await expect(
        page.getByRole("button", { name: "Apply reviewed Inputs lines to collection", exact: true }),
    ).toBeDisabled();
    await page.locator("#input-line-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }).click();
    await page.getByLabel("Captured line for RAM operation", { exact: true }).selectOption("4");
    await page.getByLabel("Inputs line RAM command", { exact: true }).selectOption("channel");
    await page.getByLabel("Captured target input channel", { exact: true }).selectOption("1");
    await page.locator("#input-line-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }).click();
    await page.locator("#collection-lines-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs lines to collection", exact: true }).click();
    await expect(page.getByLabel("RAM Inputs line draft")).toHaveCount(0);
    const result = unzipSync(await download(page));
    const expected = createInputLineDraft(input["MODELS/model07.yml"]!, { profileId });
    expected.duplicate(0);
    expected.moveToChannel(expected.state().rows[1]!.id, 1);
    expect(Buffer.from(result["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    expect(result["MODELS/model00.yml"]).toBeDefined();
    expect(Buffer.from(result["RADIO/radio.yml"]!)).toEqual(Buffer.from(input["RADIO/radio.yml"]!));
    expect(Buffer.from(result["MODELS/trainer.txt"]!)).toEqual(Buffer.from(input["MODELS/trainer.txt"]!));
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    const undone = unzipSync(await download(page));
    expect(Buffer.from(undone["MODELS/model07.yml"]!)).toEqual(Buffer.from(input["MODELS/model07.yml"]!));
    expect(undone["MODELS/model00.yml"]).toBeDefined();
});

test("downloads exact native no-op and a qualified reversible lifecycle with opaque assets preserved", async ({
    page,
}) => {
    const inputMembers = captured();
    const input = Buffer.from(zipSync(inputMembers, { level: 6 }));
    await open(page, input);
    expect(await download(page)).toEqual(input);
    await command(page, "create", "0", "Default");
    await page.getByRole("button", { name: "Select collection slot 0", exact: true }).click();
    await command(page, "duplicate", "59", "Copy");
    await command(page, "move", "1");
    await command(page, "active");
    await expect(page.getByText("Active native slot: 1.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Select collection slot 59", exact: true }).click();
    await command(page, "delete");
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Copy");
    await page.getByRole("button", { name: "Redo collection command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).not.toContainText("Copy");
    const result = unzipSync(await download(page));
    expect(Object.keys(result)).toEqual([...Object.keys(inputMembers), "MODELS/model01.yml"]);
    for (const [path, bytes] of Object.entries(inputMembers))
        if (path !== "RADIO/radio.yml") expect(Buffer.from(result[path]!)).toEqual(Buffer.from(bytes));
    const model = inspectNativeYaml(result["MODELS/model01.yml"]!, { profileId });
    expect(model.mode).toBe("verification-only");
    expect(model.scalarText(["header", "name"])).toBe("Default");
    expect(model.childKeys(["mixData"])).toHaveLength(4);
    expect(model.childKeys(["moduleData"])).toBeUndefined();
    const radio = result["RADIO/radio.yml"]!;
    expect(decode(radio).split("\n").slice(1).join("\n")).toBe(
        decode(baseline["RADIO/radio.yml"]!).split("\n").slice(1).join("\n").replace("currModel: 7", "currModel: 1"),
    );
    const crc = inspectRadioChecksum(radio)!;
    expect(crc.declared).toBe(crc.computed);
    await expect(page.getByLabel("Collection draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Default");
});

test("guards pending model text, commits model/Inputs/notes once and preserves earlier collection changes", async ({
    page,
}) => {
    await open(page, Buffer.from(zipSync(captured(), { level: 0 })));
    await command(page, "create", "0", "Default");
    await page.getByLabel("Lifecycle command", { exact: true }).selectOption("duplicate");
    await page.getByLabel("Explicit empty target slot (0..59)").fill("59");
    await page.getByLabel("Reviewed model name (10 supported ASCII characters maximum)").fill("Copied");
    await page.locator("#lifecycle-include-notes").check();
    await page.getByLabel("Notes source").selectOption({ label: "MODELS/trainer.txt" });
    await page.getByLabel("Notes text (2048 UTF-8 bytes maximum)", { exact: true }).fill("Copied checklist\n");
    await page.getByRole("button", { name: "Apply notes to RAM draft", exact: true }).click();
    await expect(page.getByLabel("Lifecycle notes association")).toContainText("MODELS/copied.txt");
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Copied");
    await page.getByRole("button", { name: "Edit selected collection model", exact: true }).click();
    await page.getByLabel("Draft model name", { exact: true }).fill("Pending");
    await page.getByRole("button", { name: "Select collection slot 0", exact: true }).click();
    await page.getByRole("button", { name: "Discard draft and continue", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Default");
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection model", exact: true }).click();
    await page.getByLabel("Draft model name", { exact: true }).fill("Edited");
    await page.getByLabel("Input line 0: source choices", { exact: true }).selectOption("Ele");
    await page.locator("#draft-input-0-weight").fill("75");
    await page.locator("#draft-input-0-flightModes").fill("001000000");
    await expect(
        page.getByRole("button", { name: "Apply reviewed model edits to collection", exact: true }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Apply name to RAM draft", exact: true }).click();
    await page.getByLabel("Notes source").selectOption({ label: "MODELS/trainer.txt" });
    await page.getByLabel("Notes text (2048 UTF-8 bytes maximum)", { exact: true }).fill("Reviewed\n");
    await page.getByRole("button", { name: "Apply notes to RAM draft", exact: true }).click();
    await page.getByRole("checkbox", { name: /I reviewed model changes and notes association/ }).check();
    await page.getByRole("button", { name: "Apply reviewed model edits to collection", exact: true }).click();
    await expect(page.getByLabel("Draft model name", { exact: true })).toHaveCount(0);
    const members = unzipSync(await download(page));
    expect(decode(members["MODELS/model07.yml"]!)).toContain('name: "Edited"');
    const editedModel = inspectNativeYaml(members["MODELS/model07.yml"]!, { profileId });
    expect(editedModel.scalarText(["expoData", 0, "srcRaw"])).toBe("Ele");
    expect(editedModel.field(["expoData", 0, "weight"]).value).toBe(75);
    expect(editedModel.scalarText(["expoData", 0, "flightModes"])).toBe("001000000");
    expect(decode(members["MODELS/edited.txt"]!)).toBe("Reviewed\r\n");
    expect(decode(members["MODELS/trainer.txt"]!)).toBe("Checklist\r\n");
    expect(decode(members["MODELS/copied.txt"]!)).toBe("Copied checklist\r\n");
    await page.getByRole("button", { name: "Undo collection command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Trainer");
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Default");
    await expect(page.locator("#lifecycle-offline")).not.toBeChecked();
    await page.getByRole("button", { name: "Select collection slot 7", exact: true }).click();
    await page.getByRole("button", { name: "Edit selected collection model", exact: true }).click();
    await expect(page.locator("#draft-input-0-weight")).toHaveValue("100");
    await expect(page.locator("#draft-input-0-srcRaw")).toHaveValue("Ail");
});

test("previews native import and rejects occupied slots without overwrites or consumed history", async ({ page }) => {
    await open(page);
    await page.getByLabel("Lifecycle command", { exact: true }).selectOption("import");
    await page.getByLabel("Explicit empty target slot (0..59)").fill("7");
    await page.getByLabel("Reviewed model name (10 supported ASCII characters maximum)").fill("Imported");
    await page.locator("#lifecycle-import").setInputFiles({
        name: "model07.yml",
        mimeType: "application/yaml",
        buffer: Buffer.from(baseline["MODELS/model07.yml"]!),
    });
    await expect(page.getByLabel("Incoming model review")).toContainText("Trainer");
    await expect(page.getByLabel("Incoming model review")).toContainText("RF");
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("occupied");
    await expect(page.getByRole("table", { name: "Collection models" })).not.toContainText("Imported");
    await page.getByLabel("Explicit empty target slot (0..59)").fill("59");
    await expect(page.locator("#lifecycle-reviewed")).not.toBeChecked();
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).toContainText("Imported");
    await page.getByLabel("Lifecycle command", { exact: true }).selectOption("delete");
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("replacement");
    await page
        .getByLabel("Explicit replacement when deleting active model")
        .selectOption({ label: "Slot 59: Imported" });
    await page.locator("#lifecycle-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed lifecycle command", exact: true }).click();
    await expect(page.getByRole("table", { name: "Collection models" })).not.toContainText("Trainer");
});
