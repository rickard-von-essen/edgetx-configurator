import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { zipSync, unzipSync } from "fflate";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";

const original = readFileSync(new URL("../fixtures/pocket-2.12.4/companion/pocket.etx", import.meta.url));
const baseline = unzipSync(original);
function captured() {
    const text = baseline["MODELS/model07.yml"]!;
    return {
        ...baseline,
        "MODELS/model07.yml": new TextEncoder().encode(
            new TextDecoder().decode(text) +
                "\ntimers:\n  0:\n    name: T01\n    mode: OFF\n    start: 120\n    value: -7\n",
        ),
        "MODELS/trainer.txt": new TextEncoder().encode("Before flight\r\nCheck controls\r\n"),
        "ASSETS/opaque.bin": new Uint8Array([0, 255, 128, 1]),
        "EMPTY/": new Uint8Array(),
    };
}

test("exports complete workbench and empty deletion plans from a genuine ETX while preserving every other member", async ({
    page,
}) => {
    const members = captured();
    const input = Buffer.from(zipSync(members, { level: 6 }));
    const profileId = "pocket-elrs-2.12.4";
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "workbench.etx", mimeType: "application/zip", buffer: input });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page.getByRole("button", { name: "Inspect model file MODELS/model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM Mixes workbench", exact: true }).click();
    async function output() {
        await page.getByRole("checkbox", { name: /I reviewed the complete Mixes workbench plan/ }).check();
        await page.getByRole("checkbox", { name: /I will save Mixes workbench output/ }).check();
        await page.getByRole("button", { name: "Prepare Mixes workbench output", exact: true }).click();
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Download Mixes workbench output", exact: true }).click(),
        ]);
        const path = await download.path();
        if (!path) throw new Error("Missing complete workbench archive");
        expect(download.suggestedFilename()).toBe("workbench.etx");
        return readFileSync(path);
    }
    expect(await output()).toEqual(input);
    await page.getByLabel("Captured Mixes line", { exact: true }).selectOption("0");
    await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("trim");
    await page.getByLabel("New trim setting", { exact: true }).selectOption("1");
    await page.locator("#mix-workbench-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Mixes RAM command", exact: true }).click();
    await expect(page.getByLabel("Prepared Mixes workbench output")).toHaveCount(0);
    const expected = createMixWorkbench(members["MODELS/model07.yml"]!, { profileId });
    expected.setTrim(0, 1);
    let result = unzipSync(await output());
    expect(Buffer.from(result["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const row of expected.state().rows) {
        await page.getByLabel("Captured Mixes line", { exact: true }).selectOption(String(row.id));
        await page.getByLabel("Mixes workbench command", { exact: true }).selectOption("delete");
        await page.locator("#mix-workbench-reviewed").check();
        await page.getByRole("button", { name: "Apply reviewed Mixes RAM command", exact: true }).click();
        expected.remove(row.id);
    }
    result = unzipSync(await output());
    expect(Buffer.from(result["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(members))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(result[path]!)).toEqual(Buffer.from(bytes));
    await expect(page.getByLabel("Mixes workbench state")).toContainText("0/64 lines");
    await expect(page.getByLabel("Mixes workbench state")).toContainText("Unsaved");
});

test("downloads exact genuine Mixes archive no-op and complete source-bound field changes with every other member retained", async ({
    page,
}) => {
    const members = captured();
    const input = Buffer.from(zipSync(members, { level: 6 }));
    const profileId = "pocket-elrs-2.12.4";
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "mixes.etx", mimeType: "application/zip", buffer: input });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page.getByRole("button", { name: "Inspect model file MODELS/model07.yml" }).click();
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
        if (!path) throw new Error("Missing source-bound Mixes archive");
        expect(download.suggestedFilename()).toBe("mixes.etx");
        return readFileSync(path);
    }
    expect(await output()).toEqual(input);
    await page.getByLabel("Captured line for RAM Mixes edit", { exact: true }).selectOption("0");
    await page.getByLabel("Mix weight (-500..500 percent or native source)", { exact: true }).fill("75");
    await expect(page.getByLabel("Prepared Mixes output")).toHaveCount(0);
    await page.getByRole("button", { name: "Apply pending Mixes fields to RAM", exact: true }).click();
    await page.getByLabel("Captured line for RAM Mixes edit", { exact: true }).selectOption("1");
    await page.getByLabel("Mix multiplex (native enum)", { exact: true }).selectOption("MUL");
    await page.getByRole("button", { name: "Apply pending Mixes fields to RAM", exact: true }).click();
    const expected = createMixDraft(members["MODELS/model07.yml"]!, { profileId });
    expected.apply([
        { path: ["mixData", 0, "weight"], value: 75 },
        { path: ["mixData", 1, "mltpx"], value: "MUL" },
    ]);
    const result = unzipSync(await output());
    expect(Buffer.from(result["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(members))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(result[path]!)).toEqual(Buffer.from(bytes));
    await expect(page.getByLabel("Mixes draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Undo Mixes edit", exact: true }).click();
    await expect(page.getByLabel("Prepared Mixes output")).toHaveCount(0);
    await page.getByRole("button", { name: "Redo Mixes edit", exact: true }).click();
});

test("downloads exact genuine insertion archive no-op and all reviewed insertions with other members retained", async ({
    page,
}) => {
    const members = captured();
    const input = Buffer.from(zipSync(members, { level: 6 }));
    const profileId = "pocket-elrs-2.12.4";
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "insertions.etx", mimeType: "application/zip", buffer: input });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page.getByRole("button", { name: "Inspect model file MODELS/model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only Inputs insertion draft", exact: true }).click();
    async function output() {
        await page.getByRole("checkbox", { name: /I reviewed every inserted line/ }).check();
        await page.getByRole("checkbox", { name: /I will save insertion output/ }).check();
        await page.getByRole("button", { name: "Prepare Inputs insertion output", exact: true }).click();
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Download Inputs insertion output", exact: true }).click(),
        ]);
        const path = await download.path();
        if (!path) throw new Error("Missing source-bound insertion archive");
        expect(download.suggestedFilename()).toBe("insertions.etx");
        return readFileSync(path);
    }
    expect(await output()).toEqual(input);
    const expected = createInputInsertionDraft(members["MODELS/model07.yml"]!, { profileId });
    for (const [channel, source] of [
        ["3", "Ail"],
        ["0", "Ele"],
    ]) {
        await page.getByLabel("Captured channel for new line", { exact: true }).selectOption(channel!);
        await page.getByLabel("Explicit source for new Inputs line", { exact: true }).selectOption(source!);
        await expect(page.getByLabel("Prepared Inputs insertion output")).toHaveCount(0);
        await page.locator("#input-insertion-reviewed").check();
        await page.getByRole("button", { name: "Append reviewed Inputs line to RAM", exact: true }).click();
        expected.append(Number(channel), source!);
    }
    const result = unzipSync(await output());
    expect(Buffer.from(result["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(members))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(result[path]!)).toEqual(Buffer.from(bytes));
    await expect(page.getByLabel("Inputs insertion draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await page.getByRole("button", { name: "Undo Inputs insertion", exact: true }).click();
    await expect(page.getByLabel("Prepared Inputs insertion output")).toHaveCount(0);
    await page.getByRole("button", { name: "Redo Inputs insertion", exact: true }).click();
});

test("downloads exact genuine curve archive no-op and complete reviewed curve pairs with all other members retained", async ({
    page,
}) => {
    const members = captured();
    const input = Buffer.from(zipSync(members, { level: 6 }));
    const profileId = "pocket-elrs-2.12.4";
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "curves.etx", mimeType: "application/zip", buffer: input });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page.getByRole("button", { name: "Inspect model file MODELS/model07.yml" }).click();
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
        if (!path) throw new Error("Missing source-bound curve archive");
        expect(download.suggestedFilename()).toBe("curves.etx");
        return readFileSync(path);
    }
    expect(await output()).toEqual(input);
    for (const [line, type, value] of [
        ["0", "2", "3"],
        ["1", "0", "-30"],
    ]) {
        await page.getByLabel("Captured line for RAM curve edit", { exact: true }).selectOption(line!);
        await page.getByLabel("Explicit curve type", { exact: true }).selectOption(type!);
        const field = page.getByLabel("Explicit curve value", { exact: true });
        if (type === "2") await field.selectOption(value!);
        else await field.fill(value!);
        await expect(page.getByLabel("Prepared Inputs curve output")).toHaveCount(0);
        await page.locator("#input-curve-reviewed").check();
        await page.getByRole("button", { name: "Apply reviewed Inputs curve pair to RAM", exact: true }).click();
    }
    const expected = createInputCurveDraft(members["MODELS/model07.yml"]!, { profileId });
    expected.set(0, { type: 2, value: 3 });
    expected.set(1, { type: 0, value: -30 });
    const result = unzipSync(await output());
    expect(Buffer.from(result["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(members))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(result[path]!)).toEqual(Buffer.from(bytes));
    await expect(page.getByLabel("Inputs curve draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await page.getByRole("button", { name: "Undo Inputs curve edit", exact: true }).click();
    await expect(page.getByLabel("Prepared Inputs curve output")).toHaveCount(0);
    await page.getByRole("button", { name: "Redo Inputs curve edit", exact: true }).click();
});

test("downloads exact structural archive no-op and source-bound same-channel changes with other members retained", async ({
    page,
}) => {
    const members = captured();
    const compressed = Buffer.from(zipSync(members, { level: 6 }));
    const profileId = "pocket-elrs-2.12.4";
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "lines.etx", mimeType: "application/zip", buffer: compressed });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption(profileId);
    await page.getByRole("button", { name: "Inspect model file MODELS/model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only Inputs line draft", exact: true }).click();
    async function output() {
        await page.getByRole("checkbox", { name: /I reviewed final line order/ }).check();
        await page.getByRole("checkbox", { name: /I will save line output/ }).check();
        await page.getByRole("button", { name: "Prepare Inputs line output", exact: true }).click();
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Download Inputs line output", exact: true }).click(),
        ]);
        const path = await download.path();
        if (!path) throw new Error("Missing structural archive download");
        expect(download.suggestedFilename()).toBe("lines.etx");
        return readFileSync(path);
    }
    expect(await output()).toEqual(compressed);
    await page.getByLabel("Captured line for RAM operation", { exact: true }).selectOption("0");
    await page.getByLabel("Inputs line RAM command", { exact: true }).selectOption("duplicate");
    await expect(page.getByLabel("Prepared Inputs line output")).toHaveCount(0);
    await page.locator("#input-line-reviewed").check();
    await page.getByRole("button", { name: "Apply reviewed Inputs line command to RAM", exact: true }).click();
    const result = unzipSync(await output());
    const expected = createInputLineDraft(members["MODELS/model07.yml"]!, { profileId });
    expected.duplicate(0);
    expect(Buffer.from(result["MODELS/model07.yml"]!)).toEqual(Buffer.from(expected.draftBytes()));
    for (const [path, bytes] of Object.entries(members))
        if (path !== "MODELS/model07.yml") expect(Buffer.from(result[path]!)).toEqual(Buffer.from(bytes));
    await expect(page.getByLabel("Inputs line draft state")).toContainText("Unsaved");
});

test("opens stored/deflated native ETX and downloads exact no-op then reviewed model/timer/Inputs/notes edits", async ({
    page,
}) => {
    const members = captured();
    const compressed = zipSync(members, { level: 6 });
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "test.etx", mimeType: "application/zip", buffer: Buffer.from(compressed) });
    const inventory = page.getByRole("table", { name: "Workspace inventory" });
    await expect(inventory).toContainText("ASSETS/opaque.bin");
    await expect(inventory).not.toContainText("manifest.json");
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await expect(page.getByLabel("Companion edit and export blockers")).toContainText("Explicit Pocket");
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByLabel("Companion edit and export blockers")).toHaveCount(0);
    await page.getByRole("button", { name: "Inspect model file MODELS/model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    const name = page.getByLabel("Draft model name", { exact: true });
    await expect(name).toHaveValue("Trainer");
    const notesReview = page.getByRole("checkbox", { name: /I reviewed notes\/checklist associations/ });
    const offline = page.getByRole("checkbox", { name: /I will save into a new empty offline folder/ });
    await notesReview.check();
    await offline.check();
    await page.getByRole("button", { name: "Prepare native Companion archive" }).click();
    await expect(page.getByLabel("Prepared native model file")).toContainText(
        "Archive no-op: exact original archive bytes",
    );
    const [noOp] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download native Companion archive", exact: true }).click(),
    ]);
    const noOpPath = await noOp.path();
    if (!noOpPath) throw new Error("Missing native no-op download");
    expect(noOp.suggestedFilename()).toBe("test.etx");
    expect(readFileSync(noOpPath)).toEqual(Buffer.from(compressed));

    await name.fill("New Plane");
    await page.getByLabel("Name (3 characters)", { exact: true }).fill("A01");
    await page.getByLabel("Start (seconds; Pocket editor 0..32399)", { exact: true }).fill("240");
    await page.getByLabel("Input line 0: source choices", { exact: true }).selectOption("Ele");
    await page.locator("#draft-input-0-weight").fill("75");
    await page.locator("#draft-input-0-offset").fill("-10");
    await page.getByLabel("Input line 0: switch choices", { exact: true }).selectOption("SB0");
    await page.locator("#draft-input-0-flightModes").fill("001000000");
    await page.locator("#draft-input-1-weight").fill("gv(0)");
    await expect(page.getByRole("button", { name: "Prepare native Companion archive" })).toBeDisabled();
    await page.getByRole("button", { name: "Apply timers to RAM draft", exact: true }).click();
    await expect(page.getByRole("button", { name: "Download native Companion archive", exact: true })).toHaveCount(0);
    await page.getByLabel("Notes source").selectOption({ label: "MODELS/trainer.txt" });
    await page
        .getByLabel("Notes text (2048 UTF-8 bytes maximum)", { exact: true })
        .fill("After flight\nCheck controls\n");
    await page.getByRole("button", { name: "Apply notes to RAM draft", exact: true }).click();
    await page.getByLabel("Native output").selectOption("bundle");
    await page.getByRole("checkbox", { name: /I reviewed the selected notes/ }).check();
    await offline.check();
    await page.getByRole("button", { name: "Prepare native Companion archive" }).click();
    await expect(page.getByLabel("Prepared native model file")).toContainText("Edited native archive");
    const [edited] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download native Companion archive", exact: true }).click(),
    ]);
    const editedPath = await edited.path();
    if (!editedPath) throw new Error("Missing edited native download");
    const output = unzipSync(readFileSync(editedPath));
    expect(Object.keys(output)).toEqual([...Object.keys(members), "MODELS/new_plane.txt"]);
    for (const [path, data] of Object.entries(members)) {
        if (path !== "MODELS/model07.yml") expect(Buffer.from(output[path]!)).toEqual(Buffer.from(data));
    }
    const originalModel = new TextDecoder().decode(members["MODELS/model07.yml"]);
    const start = originalModel.indexOf("expoData:");
    expect(new TextDecoder().decode(output["MODELS/model07.yml"])).toBe(
        originalModel.slice(0, start).replace("name: Trainer", 'name: "New Plane"') +
            originalModel
                .slice(start)
                .replace("srcRaw: Ail", 'srcRaw: "Ele"')
                .replace("weight: 100", "weight: 75")
                .replace("weight: 100", 'weight: "gv(0)"')
                .replace("offset: 0", "offset: -10")
                .replace("swtch: NONE", 'swtch: "SB0"')
                .replace("flightModes: 000000000", 'flightModes: "001000000"')
                .replace("name: T01", 'name: "A01"')
                .replace("start: 120", "start: 240"),
    );
    expect(new TextDecoder().decode(output["MODELS/new_plane.txt"])).toBe("After flight\r\nCheck controls\r\n");
    await expect(page.getByLabel("Model draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(name).toHaveValue("New Plane");
});

test("keeps malformed and mixed-version native archives read-only with captured originals available", async ({
    page,
}) => {
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "bad.etx", mimeType: "application/zip", buffer: Buffer.from("not ZIP") });
    await expect(page.getByRole("alert")).toContainText("not a complete ZIP32");
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download original Companion archive", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing malformed original download");
    expect(readFileSync(path, "utf8")).toBe("not ZIP");
    const mixed = {
        ...captured(),
        "MODELS/model08.yml": new TextEncoder().encode("semver: 2.13.0\nheader:\n  name: Other\n"),
    };
    await page.getByLabel("Open Companion .etx document").setInputFiles({
        name: "mixed.etx",
        mimeType: "application/zip",
        buffer: Buffer.from(zipSync(mixed, { level: 0 })),
    });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByLabel("Companion edit and export blockers")).toContainText("Unqualified MODELS/model08.yml");
    await page.getByRole("button", { name: "Inspect model file MODELS/model07.yml" }).click();
    await expect(
        page.getByRole("heading", { name: "Native model details: MODELS/model07.yml", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Start RAM-only model draft" })).toHaveCount(0);
});
