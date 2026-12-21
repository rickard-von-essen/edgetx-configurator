import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";

test("inspects model special-function source positions without executing actions or mapping other modes and flags", async ({
    page,
}) => {
    const original =
        'semver: 2.12.4\nheader:\n  name: Trainer\ncustomFn:\n  0:\n    swtch: I0\n    func: VOLUME\n    def: "I0,1"\n  1:\n    func: PLAY_VALUE\n    def: "!I31,1,1x"\n  2:\n    func: ADJUST_GVAR\n    def: "8,Src,I0,1"\n  3:\n    func: ADJUST_GVAR\n    def: "0,SrcRaw,!I31,0"\n  4:\n    func: BACKLIGHT\n    def: "I0,1"\n  5:\n    func: ADJUST_GVAR\n    def: "0,GVar,I0,1"\n  6:\n    func: OVERRIDE_CHANNEL\n    def: "I0,I31,1"\n  7:\n    func: PLAY_SCRIPT\n    def: "I0,1,On"\n  8:\n    func: VOLUME\n    def: I0\n  9:\n    func: PLAY_VALUE\n    def: "I0,1x"\n  10:\n    func: VOLUME\n    def: "65537,1"\n  11:\n    func: VOLUME\n    def: "I0,I31"\n';
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles({
        name: "model07.yml",
        mimeType: "application/yaml",
        buffer: Buffer.from(original),
    });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    let inventory = page.getByLabel("Read-only Inputs reference inventory", { exact: true });
    const label = "Native Input for read-only affected-location inspection";
    await expect(inventory.getByLabel(label)).toBeDisabled();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    inventory = page.getByLabel("Read-only Inputs reference inventory", { exact: true });
    await expect(inventory.getByLabel("Recognized Inputs location counts")).toContainText(
        "6 recognized Input references",
    );
    await expect(inventory.getByLabel(label)).toHaveValue("");
    await inventory.getByLabel(label).selectOption("0");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "4 recognized affected reference locations",
    );
    const table = inventory.getByRole("table", { name: "Recognized Inputs definitions and references" });
    await expect(table).toContainText('["customFn","2","def"]');
    await expect(table).toContainText("Special-function source / VOLUME");
    await expect(table).toContainText("Special-function source / ADJUST_GVAR");
    await expect(table).toContainText("SrcRaw");
    await expect(table).toContainText("source operand 3");
    await expect(table).toContainText("0,SrcRaw,!I31,0 / I31 (inverted)");
    await expect(table).not.toContainText("PLAY_SCRIPT");
    await expect(table).not.toContainText("OVERRIDE_CHANNEL");
    const unresolved = inventory.getByRole("table", { name: "Unresolved Inputs reference locations" });
    await expect(unresolved).toContainText("PLAY_SCRIPT");
    await expect(unresolved).toContainText("Only explicit Src/SrcRaw modes");
    await expect(unresolved).toContainText("legacy omissions");
    await expect(unresolved).toContainText("Enable operand is not explicit 0/1");
    await expect(inventory).toContainText("no function, script, switch state, flag or hardware behavior");
    await inventory.getByLabel(label).selectOption("31");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "2 recognized affected reference locations",
    );
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged special-function source model download");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("inspects Diff Expo source parameters read-only while leaving literal function custom and unknown curve forms unmapped", async ({
    page,
}) => {
    const original =
        'semver: 2.12.4\nheader:\n  name: Trainer\nexpoData:\n  - mode: 3\n    chn: 0\n    srcRaw: Ail\n    weight: 100\n    curve: {type: 0, value: I0}\n  - mode: 3\n    chn: 31\n    srcRaw: Ele\n    weight: 100\n    curve: {type: 1, value: "!I31"}\nmixData:\n  - srcRaw: Ail\n    curve: {type: 1, value: I0}\n  - srcRaw: Thr\n    curve: {type: 2, value: I0}\n  - srcRaw: Rud\n    curve: {type: 3, value: I31}\n  - srcRaw: Ail\n    curve: {type: 1, value: 65537}\n  - srcRaw: Ele\n    curve: {type: 01, value: I0}\n  - srcRaw: Thr\n    curve: {type: 1, value: NONE}\n';
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles({
        name: "model07.yml",
        mimeType: "application/yaml",
        buffer: Buffer.from(original),
    });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    let inventory = page.getByLabel("Read-only Inputs reference inventory", { exact: true });
    const label = "Native Input for read-only affected-location inspection";
    await expect(inventory.getByLabel(label)).toBeDisabled();
    await expect(inventory).toContainText("Unqualified context");
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    inventory = page.getByLabel("Read-only Inputs reference inventory", { exact: true });
    await expect(inventory.getByLabel("Recognized Inputs location counts")).toContainText(
        "3 recognized Input references",
    );
    await expect(inventory.getByLabel(label)).toHaveValue("");
    await inventory.getByLabel(label).selectOption("0");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "2 recognized affected reference locations",
    );
    const table = inventory.getByRole("table", { name: "Recognized Inputs definitions and references" });
    await expect(table).toContainText('["expoData",0,"curve","value"]');
    await expect(table).toContainText("Curve parameter source / Diff (native type 0)");
    await expect(table).toContainText("Curve parameter source / Expo (native type 1)");
    await expect(table).toContainText("!I31 / I31 (inverted)");
    await expect(table).not.toContainText("65537");
    const unresolved = inventory.getByRole("table", { name: "Unresolved Inputs reference locations" });
    await expect(unresolved).toContainText("Function/custom/missing/unknown curve context");
    await expect(unresolved).toContainText("NONE is ambiguous with literal zero");
    await expect(inventory).toContainText("Bare numeric values are retained without decoding Input IDs");
    await expect(page.getByRole("img", { name: "Applied Inputs curve graph" })).toHaveCount(0);
    await inventory.getByLabel(label).selectOption("31");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "1 recognized affected reference locations",
    );
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged curve source-parameter model download");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("inspects function-declared logical Input operands without guessing switches thresholds or unknown definitions", async ({
    page,
}) => {
    const original =
        'semver: 2.12.4\nheader:\n  name: Trainer\nlogicalSw:\n  0:\n    func: FUNC_EQUAL\n    def: "I0,!I0"\n  1:\n    func: FUNC_VPOS\n    def: "!I31,7"\n  2:\n    func: FUNC_AND\n    def: I0,I31\n  3:\n    func: FUNC_TIMER\n    def: I0,I31\n  4:\n    func: FUNC_FUTURE\n    def: I0,I31\n  5:\n    func: FUNC_VPOS\n    def: I0,I31\n  6:\n    func: FUNC_EQUAL\n    def: lua(0,0),I0\n';
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles({
        name: "model07.yml",
        mimeType: "application/yaml",
        buffer: Buffer.from(original),
    });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    const inventory = page.getByLabel("Read-only Inputs reference inventory", { exact: true });
    await expect(inventory.getByLabel("Recognized Inputs location counts")).toContainText(
        "4 recognized Input references",
    );
    await expect(inventory).toContainText("counted individually at the original def scalar path");
    const choice = inventory.getByLabel("Native Input for read-only affected-location inspection");
    await expect(choice).toHaveValue("");
    await choice.selectOption("0");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "3 recognized affected reference locations",
    );
    const references = inventory.getByRole("table", { name: "Recognized Inputs definitions and references" });
    await expect(references).toContainText('["logicalSw","0","def"]');
    await expect(references).toContainText("Source operand 1 / FUNC_EQUAL");
    await expect(references).toContainText("Source operand 2 / FUNC_EQUAL");
    await expect(references).toContainText("Operand raw value: !I0");
    await expect(references).not.toContainText("FUNC_AND");
    await expect(references).not.toContainText("FUNC_TIMER");
    const unresolved = inventory.getByRole("table", { name: "Unresolved Inputs reference locations" });
    await expect(unresolved).toContainText("FUNC_FUTURE");
    await expect(unresolved).toContainText("Threshold operand is not a numeric literal");
    await expect(unresolved).toContainText("lua(0,0),I0");
    await choice.selectOption("31");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "1 recognized affected reference locations",
    );
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged logical-switch reference source download");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("inspects partial Inputs reference impact with explicit indices, original bytes and unchanged dirty guards", async ({
    page,
}) => {
    const original =
        'semver: 2.12.4\nheader:\n  name: Trainer\nexpoData:\n  - chn: 0\n    mode: 3\n    srcRaw: Ail\n    weight: I0\nmixData:\n  - srcRaw: "!I0"\n  - srcRaw: I31\nlogicalSw:\n  0:\n    val1: I0\n';
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        { name: "model07.yml", mimeType: "application/yaml", buffer: Buffer.from(original) },
        { name: "model08.yml", mimeType: "application/yaml", buffer: Buffer.from(original) },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    let inventory = page.getByLabel("Read-only Inputs reference inventory", { exact: true });
    const label = "Native Input for read-only affected-location inspection";
    await expect(inventory.getByLabel(label)).toBeDisabled();
    await expect(inventory).toContainText("Unqualified context");
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    inventory = page.getByLabel("Read-only Inputs reference inventory", { exact: true });
    await expect(inventory.getByLabel(label)).toHaveValue("");
    await expect(inventory).toContainText("Coverage is partial");
    await expect(inventory.getByLabel("Recognized Inputs location counts")).toContainText(
        "3 recognized Input references",
    );
    await inventory.getByLabel(label).selectOption("0");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "2 recognized affected reference locations",
    );
    await expect(inventory.getByRole("table", { name: "Recognized Inputs definitions and references" })).toContainText(
        "!I0 / I0 (inverted)",
    );
    await page.getByRole("button", { name: "Start RAM-only model draft", exact: true }).click();
    await page.getByLabel("Draft model name", { exact: true }).fill("Pending");
    await inventory.getByLabel(label).selectOption("31");
    await expect(inventory.getByLabel("Selected Input recognized impact")).toContainText(
        "1 recognized affected reference locations",
    );
    await expect(page.getByLabel("Draft model name", { exact: true })).toHaveValue("Pending");
    await expect(inventory).toContainText("captured original");
    await page.getByRole("button", { name: "Inspect model file model08.yml" }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep model draft", exact: true }).click();
    await expect(inventory.getByLabel(label)).toHaveValue("31");
    await page.getByRole("button", { name: "Reset draft to original", exact: true }).click();
    await page.getByRole("button", { name: "Inspect model file model08.yml" }).click();
    await expect(inventory.getByLabel(label)).toHaveValue("");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged Inputs reference source download");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("exports reviewed existing Inputs with atomic notes/history, pending-text guards and unchanged originals", async ({
    page,
}) => {
    const original =
        readFileSync(new URL("../fixtures/pocket-2.12.4/native/MODELS/model07.yml", import.meta.url), "utf8") +
        "\r\ntimers:\r\n  0:\r\n    start: 0030\r\n    mode: ON\r\n    swtch: NONE\r\n    value: -7\r\n";
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        { name: "model07.yml", mimeType: "application/yaml", buffer: Buffer.from(original) },
        { name: "Trainer.txt", mimeType: "text/plain", buffer: Buffer.from("Original\r\nnotes\r\n") },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    await expect(page.getByLabel("Existing Inputs RAM editor")).toContainText("captured channel 0 (display I1)");
    await expect(page.locator("#draft-input-0-chn")).toHaveCount(0);
    await expect(page.locator('#draft-input-0-srcRaw-picker option[value="I0"]')).toHaveCount(0);
    await page.getByRole("checkbox", { name: /I reviewed notes\/checklist associations/ }).check();
    await page.getByRole("checkbox", { name: /I will save into a new empty offline folder/ }).check();
    await page.getByRole("button", { name: "Prepare native model file" }).click();
    await expect(page.getByLabel("Prepared native model file")).toBeVisible();
    await page.getByLabel("Notes source", { exact: true }).selectOption("1");
    const notes = page.getByLabel("Notes text (2048 UTF-8 bytes maximum)", { exact: true });
    await notes.fill("Pending notes");
    await page.getByLabel("Draft model name", { exact: true }).fill("InputTest");
    await page.getByLabel("Input line 0: source choices", { exact: true }).selectOption("Ele");
    await page.locator("#draft-input-0-weight").fill("75");
    await page.locator("#draft-input-0-offset").fill("-10");
    await page.getByLabel("Input line 0: switch choices", { exact: true }).selectOption("SB0");
    await page.locator("#draft-input-0-flightModes").fill("001000000");
    await page.locator("#draft-input-1-weight").fill("gv(0)");
    await page.locator("#draft-timer-0-start").fill("");
    await expect(page.getByRole("button", { name: "Prepare native model file" })).toBeDisabled();
    await expect(page.getByLabel("Prepared native model file")).toHaveCount(0);
    await page.getByRole("button", { name: "Apply Inputs to RAM draft", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("enter an integer");
    await expect(page.getByRole("table", { name: "Draft semantic changes" })).not.toContainText("InputTest");
    await page.locator("#draft-timer-0-start").fill("90");
    await page.getByRole("button", { name: "Apply timers to RAM draft", exact: true }).click();
    await expect(page.getByRole("table", { name: "Draft semantic changes" })).toContainText("expoData");
    await expect(notes).toHaveValue("Pending notes");
    await expect(page.getByRole("button", { name: "Download native model file" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Undo draft command" })).toBeDisabled();
    await page.getByRole("button", { name: "Apply notes to RAM draft" }).click();
    await page.getByLabel("Native output").selectOption("bundle");
    await page.getByRole("checkbox", { name: /I reviewed the selected notes/ }).check();
    await page.getByRole("checkbox", { name: /I will save into a new empty offline folder/ }).check();
    await page.getByRole("button", { name: "Prepare model and notes bundle" }).click();
    const [edited] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model and notes bundle", exact: true }).click(),
    ]);
    const editedPath = await edited.path();
    if (!editedPath) throw new Error("Missing reviewed Inputs bundle download");
    const members = unzipSync(readFileSync(editedPath));
    expect(Object.keys(members)).toEqual(["MODELS/model07.yml", "MODELS/InputTest.txt"]);
    const start = original.indexOf("expoData:");
    expect(new TextDecoder().decode(members["MODELS/model07.yml"])).toBe(
        original.slice(0, start).replace('name: "Trainer"', 'name: "InputTest"') +
            original
                .slice(start)
                .replace('srcRaw: "Ail"', 'srcRaw: "Ele"')
                .replace("weight: 100", "weight: 75")
                .replace("weight: 100", 'weight: "gv(0)"')
                .replace("offset: 0", "offset: -10")
                .replace('swtch: "NONE"', 'swtch: "SB0"')
                .replace("flightModes: 000000000", 'flightModes: "001000000"')
                .replace("start: 0030", "start: 90"),
    );
    expect(new TextDecoder().decode(members["MODELS/InputTest.txt"])).toBe("Pending notes");
    await expect(page.getByLabel("Model draft state")).toContainText("Unsaved");
    await page.getByRole("button", { name: "Undo draft command" }).click();
    await expect(page.locator("#draft-input-0-srcRaw")).toHaveValue("Ail");
    await expect(page.locator("#draft-input-0-weight")).toHaveValue("100");
    await expect(page.getByRole("button", { name: "Prepare model and notes bundle" })).toBeVisible();
    await page.getByRole("button", { name: "Redo draft command" }).click();
    await expect(page.getByRole("button", { name: "Prepare model and notes bundle" })).toBeDisabled();
    await expect(page.getByLabel("Prepared native model file")).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(page.locator("#draft-input-0-weight")).toHaveValue("75");
    await page.getByRole("button", { name: "Reset draft to original" }).click();
    await expect(page.getByLabel("Model draft state")).toContainText("Clean RAM draft");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged Inputs source download");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("rejects pending Inputs sources/rates/masks and unsupported order without defaults or history mutation", async ({
    page,
}) => {
    const head = "semver: 2.12.4\nheader:\n  name: Trainer\n";
    const row = (channel: number) =>
        ` -\n   mode: 3\n   chn: ${channel}\n   srcRaw: Ail\n   weight: 100\n   offset: 0\n   swtch: NONE\n   flightModes: 000000000\n`;
    async function open(original: string) {
        await page.goto("/");
        await page
            .getByLabel("Select files or archives")
            .setInputFiles({ name: "model07.yml", mimeType: "application/yaml", buffer: Buffer.from(original) });
        await page.getByRole("button", { name: "Models", exact: true }).click();
        await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
        await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
        await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    }
    await open(head + "expoData:\n" + row(0));
    await page.locator("#draft-input-0-srcRaw").fill("I0");
    await page.getByRole("button", { name: "Apply Inputs to RAM draft", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("outside the pinned Inputs context");
    await expect(page.locator("#draft-input-0-srcRaw")).toHaveValue("I0");
    await expect(page.getByRole("table", { name: "Draft semantic changes" })).not.toContainText("expoData");
    await page.locator("#draft-input-0-srcRaw").fill("Ail");
    await page.locator("#draft-input-0-weight").fill("101");
    await page.getByRole("button", { name: "Apply Inputs to RAM draft", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("within +/-100");
    await page.locator("#draft-input-0-weight").fill("100");
    await page.locator("#draft-input-0-flightModes").fill("0000");
    await page.getByRole("button", { name: "Apply Inputs to RAM draft", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("9 ordered binary");
    await page.getByRole("button", { name: "Discard unapplied text" }).click();
    await expect(page.getByLabel("Model draft state")).toContainText("Clean RAM draft");
    const original = head + "expoData:\n" + row(1) + row(0);
    await open(original);
    await expect(page.getByLabel("Inputs editing limitations")).toContainText("no remapping or sorting");
    await expect(page.locator("#draft-input-0-weight")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Apply Inputs to RAM draft", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing original unsupported-order download");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("inspects typed native sources and raw unavailable curve/telemetry values read-only without rewriting downloads", async ({
    page,
}) => {
    const original =
        "semver: 2.12.4\nheader:\n  name: Trainer\nmixData:\n  0:\n    srcRaw: I0\n    weight: gv(8)\n  1:\n    srcRaw: future(001)\ncurves:\n  0:\n    name: <b>raw</b>\ntelemetrySensors:\n  0:\n    unit: future-unit\n";
    await page.goto("/");
    await page
        .getByLabel("Select files or archives")
        .setInputFiles({ name: "model07.yml", mimeType: "application/yaml", buffer: Buffer.from(original) });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    let references = page.getByRole("table", { name: "Native reference semantics" });
    await expect(references).toContainText("Explicit Pocket");
    await expect(references).toContainText("future(001)");
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    references = page.getByRole("table", { name: "Native reference semantics" });
    await expect(references).toContainText("Input 1");
    await expect(references).toContainText("zero-based index 0");
    await expect(references).toContainText("GV 9");
    await expect(references).toContainText("Unavailable raw token");
    await expect(references).toContainText("<b>raw</b>");
    await expect(references).toContainText("future-unit");
    await expect(references.locator("b")).toHaveCount(0);
    for (const picker of await references.locator("select").all()) await expect(picker).toBeDisabled();
    await expect(page.getByRole("button", { name: "Start RAM-only model draft" })).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged reference-source download");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("selects typed timer switches with legacy no-op, atomic undo/export and root dirty guards intact", async ({
    page,
}) => {
    const original =
        "# C01\r\nsemver: 2.12.4\r\nheader:\r\n  name: Trainer\r\ntimers:\r\n  0:\r\n    start: 0030\r\n    mode: ON\r\n    swtch: \\!SB0\r\n    value: -7\r\nfuture: 00100\r\n";
    await page.goto("/");
    await page
        .getByLabel("Select files or archives")
        .setInputFiles({ name: "model07.yml", mimeType: "application/yaml", buffer: Buffer.from(original) });
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    const picker = page.getByLabel("Timer 1 trigger: qualified native switch choices", { exact: true });
    await expect(picker).toHaveValue("\\!SB0");
    await picker.selectOption("\\!SB0");
    await expect(page.getByLabel("Model draft state")).toContainText("Clean RAM draft");
    await picker.selectOption("!SC1");
    await expect(page.locator("#draft-timer-0-swtch")).toHaveValue("!SC1");
    await expect(page.getByRole("button", { name: "Undo draft command" })).toBeDisabled();
    await page.locator("#draft-timer-0-start").fill("");
    await page.getByRole("button", { name: "Apply timers to RAM draft" }).click();
    await expect(page.getByRole("alert")).toContainText("enter an integer");
    await expect(page.getByRole("table", { name: "Draft semantic changes" })).not.toContainText("!SC1");
    await page.locator("#draft-timer-0-start").fill("90");
    await page.getByRole("button", { name: "Apply timers to RAM draft" }).click();
    await expect(page.getByRole("table", { name: "Draft semantic changes" })).toContainText("!SC1");
    await page.getByRole("button", { name: "Undo draft command" }).click();
    await expect(picker).toHaveValue("\\!SB0");
    await page.getByRole("button", { name: "Redo draft command" }).click();
    await expect(picker).toHaveValue("!SC1");
    await page.getByRole("checkbox", { name: /I reviewed notes\/checklist associations/ }).check();
    await page.getByRole("checkbox", { name: /I will save into a new empty offline folder/ }).check();
    await page.getByRole("button", { name: "Prepare native model file" }).click();
    const [native] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download native model file" }).click(),
    ]);
    const nativePath = await native.path();
    if (!nativePath) throw new Error("Missing typed-trigger native export");
    expect(readFileSync(nativePath, "utf8")).toBe(
        original.replace("start: 0030", "start: 90").replace("swtch: \\!SB0", 'swtch: "!SC1"'),
    );
    await picker.selectOption("L64");
    await expect(page.getByRole("button", { name: "Download native model file" })).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(picker).toHaveValue("L64");
    await page.getByRole("button", { name: "Reset draft to original" }).click();
    await expect(picker).toHaveValue("\\!SB0");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing untouched original after typed-trigger editing");
    expect(readFileSync(path, "utf8")).toBe(original);
});

test("browses individually selected models read-only without silently assigning a profile", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        {
            name: "model07.yml",
            mimeType: "text/plain",
            buffer: Buffer.from(
                "semver: 2.12.4\nheader:\n  name: Trainer\n  modelId:\n    0:\n      val: 42\nfutureSetting: 00100\n",
            ),
        },
        {
            name: "model09.yml",
            mimeType: "text/plain",
            buffer: Buffer.from("semver: 2.12.4\nheader:\n  name: Trainer\n"),
        },
        { name: "broken.yml", mimeType: "text/plain", buffer: Buffer.from("header: [") },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    const catalogue = page.getByRole("table", { name: "Model catalogue" });
    await expect(catalogue).toContainText("model07.yml");
    await expect(catalogue).toContainText("broken.yml");
    await expect(catalogue).toContainText("42 (not slot index)");
    await expect(page.getByLabel("Model format context")).toHaveValue("");
    await expect(page.getByRole("list", { name: "Model browser warnings" })).toContainText("Duplicate displayed names");
    await expect(page.getByLabel("Saved active model reference")).not.toContainText("resolves to the marked file");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await expect(page.getByRole("table", { name: "Native scalar inventory" })).toContainText("futureSetting");
    await expect(page.getByRole("table", { name: "Native scalar inventory" })).toContainText("00100");
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(catalogue).toContainText("Pinned subset checked");
    await expect(page.getByRole("button", { name: /Apply|Save model|Edit model/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toContainText("model07.yml");
});

const draftOriginal = "# keep\r\nsemver: 2.12.4\r\nheader:\r\n  name: Trainer # name comment\r\nfuture: 00100\r\n";
async function openDraft(page: Page) {
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        { name: "model07.yml", mimeType: "text/plain", buffer: Buffer.from(draftOriginal) },
        { name: "model09.yml", mimeType: "text/plain", buffer: Buffer.from(draftOriginal) },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByRole("table", { name: "Model catalogue" })).toContainText("Pinned subset checked");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    await expect(page.getByLabel("Draft model name", { exact: true })).toHaveValue("Trainer");
}

test("validates RAM-only drafts and guards model/profile/view changes without altering original downloads", async ({
    page,
}) => {
    await openDraft(page);
    const name = page.getByLabel("Draft model name", { exact: true });
    await name.fill("NewName");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    const changes = page.getByRole("table", { name: "Draft semantic changes" });
    await expect(changes).toContainText("Trainer");
    await expect(changes).toContainText("NewName");
    await expect(page.getByRole("table", { name: "Native scalar inventory" })).toContainText("Trainer");
    await name.fill("TooLongModel");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    await expect(page.getByRole("alert")).toContainText("without truncation");
    await expect(name).toHaveValue("TooLongModel");
    await expect(changes).toContainText("NewName");
    await expect(page.getByRole("button", { name: "Undo draft command" })).toBeDisabled();
    await page.getByRole("button", { name: "Discard unapplied text" }).click();
    await page.getByRole("button", { name: "Undo draft command" }).click();
    await expect(name).toHaveValue("Trainer");
    await expect(page.getByLabel("Draft file review")).toContainText("identical");
    await page.getByRole("button", { name: "Redo draft command" }).click();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved model draft?" })).toBeFocused();
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(name).toHaveValue("NewName");
    await page.getByRole("button", { name: "Inspect model file model09.yml" }).click();
    await page.getByRole("button", { name: "Discard draft and continue" }).click();
    await expect(page.getByRole("heading", { name: "Native model details: model09.yml", exact: true })).toBeVisible();
    await expect(name).toHaveCount(0);
    await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    await name.fill("NotSaved");
    await page.getByLabel("Model format context").selectOption("");
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(page.getByLabel("Model format context")).toHaveValue("pocket-elrs-2.12.4");
    await expect(name).toHaveValue("NotSaved");
    await page.getByLabel("Model format context").selectOption("");
    await page.getByRole("button", { name: "Discard draft and continue" }).click();
    await expect(name).toHaveCount(0);
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model07.yml", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged original download");
    expect(readFileSync(path, "utf8")).toBe(draftOriginal);
    await expect(page.getByRole("button", { name: /Export draft|Download draft|Apply to radio/ })).toHaveCount(0);
});

test("warns before real browser reload, retains a cancelled draft and drops it only after confirmed reload", async ({
    page,
    browserName,
}) => {
    test.skip(
        browserName !== "chromium",
        "Real beforeunload dialog coverage uses Chromium; guards are unit-tested cross-context.",
    );
    await openDraft(page);
    const name = page.getByLabel("Draft model name", { exact: true });
    await name.fill("Pending");
    const pendingDialog = page.waitForEvent("dialog");
    const cancelledReload = page.evaluate(() => window.location.reload());
    const dialog = await pendingDialog;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await cancelledReload;
    await expect(name).toHaveValue("Pending");
    const confirmedDialog = page.waitForEvent("dialog");
    const confirmedReload = page.reload();
    await (await confirmedDialog).accept();
    await confirmedReload;
    await expect(name).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toHaveCount(0);
});

test("opens a read-only source picker with fresh activation after a delayed draft discard review", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Native source picker activation targets Chromium.");
    await page.addInitScript(() => {
        Reflect.set(window, "draftPickerCalls", 0);
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: async (options: { mode: string }) => {
                if (options.mode !== "read") throw new Error("Unexpected source write permission");
                Reflect.set(window, "draftPickerCalls", Reflect.get(window, "draftPickerCalls") + 1);
                Reflect.set(window, "draftPickerActive", navigator.userActivation.isActive);
                return { kind: "directory", name: "NEXT-READ-ONLY", async *values() {} };
            },
        });
    });
    await openDraft(page);
    await page.getByLabel("Draft model name", { exact: true }).fill("Changed");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    await page.getByRole("button", { name: "Select directory (read-only)" }).click();
    expect(await page.evaluate(() => Reflect.get(window, "draftPickerCalls"))).toBe(0);
    // Repeated driver evaluations refresh activation; wait with an in-page poll instead.
    await page.waitForFunction(() => !navigator.userActivation.isActive, null, { timeout: 10000 });
    await page.getByRole("button", { name: "Discard draft and continue" }).click();
    await expect(page.getByText("Selected directory: NEXT-READ-ONLY", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, "draftPickerCalls"))).toBe(1);
    expect(await page.evaluate(() => Reflect.get(window, "draftPickerActive"))).toBe(true);
});

test("downloads exact no-op and name-only native models after notes/offline review without changing the saved baseline", async ({
    page,
}) => {
    const original = readFileSync(new URL("../fixtures/pocket-2.12.4/native/MODELS/model07.yml", import.meta.url));
    const expected = Buffer.from(
        original.toString("utf8").replace(/(^[ \t]+name: )(?:"Trainer"|Trainer)(\r?)$/m, '$1"TenChars10"$2'),
    );
    expect(expected).not.toEqual(original);
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        { name: "model07.yml", mimeType: "application/yaml", buffer: original },
        { name: "Trainer.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
        { name: "TenChars10.txt", mimeType: "text/plain", buffer: Buffer.from("other model notes") },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByRole("table", { name: "Model catalogue" })).toContainText("Pinned subset checked");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    const name = page.getByLabel("Draft model name", { exact: true });
    await expect(name).toHaveValue("Trainer");
    const prepare = page.getByRole("button", { name: "Prepare native model file" });
    const download = page.getByRole("button", { name: "Download native model file" });
    const notes = page.getByRole("checkbox", { name: /I reviewed notes\/checklist associations/ });
    const offline = page.getByRole("checkbox", { name: /I will save into a new empty offline folder/ });
    await expect(prepare).toBeDisabled();
    await expect(page.getByLabel("Matching model notes")).toContainText("captured empty file");
    await expect(page.getByLabel("Model notes warnings")).toContainText("basename hints only");
    await notes.check();
    await expect(prepare).toBeDisabled();
    await offline.check();
    await prepare.click();
    await expect(page.getByLabel("Prepared native model file")).toContainText("exact original bytes retained");
    const [noOp] = await Promise.all([page.waitForEvent("download"), download.click()]);
    expect(noOp.suggestedFilename()).toBe("model07.yml");
    const noOpPath = await noOp.path();
    if (!noOpPath) throw new Error("Missing no-op native download");
    expect(readFileSync(noOpPath)).toEqual(original);
    await name.fill("TooLongModel");
    await expect(download).toHaveCount(0);
    await expect(prepare).toBeDisabled();
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    await expect(page.getByRole("alert")).toContainText("without truncation");
    await expect(name).toHaveValue("TooLongModel");
    await name.fill("TenChars10");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    await expect(notes).not.toBeChecked();
    await expect(offline).not.toBeChecked();
    await expect(page.getByLabel("Model notes warnings")).toContainText("may belong to another model");
    await notes.check();
    await offline.check();
    await prepare.click();
    await expect(page.getByLabel("Native model export status")).toContainText("prepared in RAM, not saved");
    const [changed] = await Promise.all([page.waitForEvent("download"), download.click()]);
    expect(changed.suggestedFilename()).toBe("model07.yml");
    const changedPath = await changed.path();
    if (!changedPath) throw new Error("Missing changed native download");
    const bytes = readFileSync(changedPath);
    expect(bytes).toEqual(expected);
    await expect(page.getByLabel("Prepared native model file")).toContainText(
        createHash("sha256").update(bytes).digest("hex"),
    );
    await expect(page.getByLabel("Native model export status")).toContainText("final filename are unconfirmed");
    await expect(page.getByLabel("Model draft state")).toContainText("Unsaved");
    await expect(page.getByRole("table", { name: "Native scalar inventory" })).toContainText("Trainer");
    await page.getByRole("button", { name: "Undo draft command" }).click();
    await expect(download).toHaveCount(0);
    await expect(prepare).toBeDisabled();
    await page.getByRole("button", { name: "Reset draft to original" }).click();
});

test("edits timers and literal notes atomically, guards pending notes and downloads a reviewed two-file bundle", async ({
    page,
}) => {
    const original =
        "semver: 2.12.4\r\nheader:\r\n  name: Old Plane\r\ntimers:\r\n  0:\r\n    start: 0030\r\n    mode: ON\r\n    swtch: SA0\r\n    value: -7\r\nfuture: 00100\r\n";
    await page.goto("/");
    await page.getByLabel("Select files or archives").setInputFiles([
        { name: "model07.yml", mimeType: "application/yaml", buffer: Buffer.from(original) },
        { name: "Old_Plane.txt", mimeType: "text/plain", buffer: Buffer.from("Original\r\nnotes\r\n") },
        { name: "Old Plane.txt", mimeType: "text/plain", buffer: Buffer.from("Alternate notes") },
    ]);
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await page.getByLabel("Model format context").selectOption("pocket-elrs-2.12.4");
    await expect(page.getByRole("table", { name: "Model catalogue" })).toContainText("Pinned subset checked");
    await page.getByRole("button", { name: "Inspect model file model07.yml" }).click();
    await page.getByRole("button", { name: "Start RAM-only model draft" }).click();
    await expect(page.getByLabel("Notes source", { exact: true })).toHaveValue("");
    await expect(page.locator("#draft-model-notes")).toHaveCount(0);
    await page.getByLabel("Notes source", { exact: true }).selectOption("1");
    const notesText = page.getByLabel("Notes text (2048 UTF-8 bytes maximum)", { exact: true });
    await expect(notesText).toHaveValue("Original\nnotes\n");
    await notesText.fill("<b>literal notes</b>\n");
    await page.getByLabel("Draft model name", { exact: true }).fill("New Plane");
    await page.locator("#draft-timer-0-start").fill("");
    await page.getByRole("button", { name: "Apply timers to RAM draft" }).click();
    await expect(page.getByRole("alert")).toContainText("enter an integer, not blank text");
    await expect(page.getByRole("table", { name: "Draft semantic changes" })).not.toContainText("New Plane");
    await page.locator("#draft-timer-0-start").fill("90");
    await page.getByRole("button", { name: "Apply name to RAM draft" }).click();
    await expect(notesText).toHaveValue("<b>literal notes</b>\n");
    await expect(page.getByRole("table", { name: "Draft semantic changes" })).toContainText("90");
    await expect(page.getByRole("button", { name: "Undo draft command" })).toBeDisabled();
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "Keep model draft" }).click();
    await expect(notesText).toHaveValue("<b>literal notes</b>\n");
    await page.getByRole("button", { name: "Apply notes to RAM draft" }).click();
    await expect(page.locator('[aria-label="Model notes editor"] b')).toHaveCount(0);
    await page.getByLabel("Native output", { exact: true }).selectOption("bundle");
    await page.getByRole("checkbox", { name: /I reviewed the selected notes/ }).check();
    await page.getByRole("checkbox", { name: /I will save into a new empty offline folder/ }).check();
    await page.getByRole("button", { name: "Prepare model and notes bundle" }).click();
    await expect(page.getByLabel("Prepared native model file")).toContainText("MODELS/New_Plane.txt");
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download model and notes bundle" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("model07.yml.model-notes.zip");
    const path = await download.path();
    if (!path) throw new Error("Missing model/notes bundle download");
    const zip = readFileSync(path);
    const members = unzipSync(zip);
    expect(Object.keys(members)).toEqual(["MODELS/model07.yml", "MODELS/New_Plane.txt"]);
    expect(new TextDecoder().decode(members["MODELS/model07.yml"])).toBe(
        original.replace("name: Old Plane", 'name: "New Plane"').replace("start: 0030", "start: 90"),
    );
    expect(new TextDecoder().decode(members["MODELS/New_Plane.txt"])).toBe("<b>literal notes</b>\r\n");
    await expect(page.getByLabel("Prepared native model file")).toContainText(
        createHash("sha256").update(zip).digest("hex"),
    );
    await expect(page.getByLabel("Native model export status")).toContainText("Saving and extraction are unconfirmed");
    await expect(page.getByLabel("Model draft state")).toContainText("Unsaved");
    await notesText.fill("Pending after download");
    await expect(page.getByRole("button", { name: "Download model and notes bundle" })).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /I reviewed the selected notes/ })).not.toBeChecked();
});
