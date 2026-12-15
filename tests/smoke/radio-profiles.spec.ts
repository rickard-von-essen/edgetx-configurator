import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { APP_RADIO_PROFILES_KEY } from "../../src/services/storage/appRadioProfiles";

test("retains only explicitly consented minimal app profiles and requires fresh consent/load after reload", async ({
    page,
}) => {
    await page.goto("/");
    const profiles = page.getByRole("region", { name: "App radio profiles (not radio identity)" });
    await profiles.locator("#app-radio-profile-alias").fill("Bench Pocket");
    await profiles.locator("#app-radio-profile-volume").fill("5");
    await profiles.getByRole("button", { name: "Add RAM app profile", exact: true }).click();
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBeNull();
    await profiles.locator("#app-radio-profile-consent").check();
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBeNull();
    await profiles.locator("#app-radio-profile-replace").check();
    await profiles.getByRole("button", { name: "Load retained app profiles", exact: true }).click();
    await profiles.locator("#app-radio-profile-alias").fill("Retained bench");
    await profiles.locator("#app-radio-profile-volume").fill("6");
    await profiles.getByRole("button", { name: "Add RAM app profile", exact: true }).click();
    await profiles.getByRole("button", { name: "Save app profiles to this browser", exact: true }).click();
    await expect(page.getByLabel("App radio profile status")).toContainText("saved and read back");
    const raw = await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY);
    if (!raw) throw new Error("Missing explicitly retained app profiles");
    const data = JSON.parse(raw) as { format: string; version: number; profiles: Record<string, unknown>[] };
    expect(data.format).toBe("edgetx-app-radio-profiles");
    expect(data.version).toBe(1);
    expect(data.profiles).toHaveLength(1);
    expect(Object.keys(data.profiles[0]!)).toEqual(["id", "alias", "formatContext", "speakerVolume"]);
    expect(data.profiles[0]).toMatchObject({
        alias: "Retained bench",
        formatContext: "pocket-elrs-2.12.4",
        speakerVolume: 6,
    });
    await page.reload();
    await expect(profiles.locator("#app-radio-profile-consent")).not.toBeChecked();
    await expect(profiles.locator("#app-radio-profile-select option")).toHaveCount(1);
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBe(raw);
    await profiles.locator("#app-radio-profile-consent").check();
    await expect(profiles.locator("#app-radio-profile-select option")).toHaveCount(1);
    await profiles.getByRole("button", { name: "Load retained app profiles", exact: true }).click();
    await expect(profiles.locator("#app-radio-profile-select")).toHaveValue("");
    await expect(profiles.locator("#app-radio-profile-select")).toContainText("Retained bench");
    await profiles.locator("#app-radio-profile-consent").uncheck();
    await expect(profiles.locator("#app-radio-profile-select option")).toHaveCount(1);
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBe(raw);
    await profiles.locator("#app-radio-profile-consent").check();
    await profiles.locator("#app-radio-profile-delete-confirm").check();
    await profiles.getByRole("button", { name: "Delete retained app profiles", exact: true }).click();
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBeNull();
    await expect(page.getByLabel("App radio profile status")).toContainText("absence verified");
});

test("keeps app profile defaults separate from protected radio RAM preferences and original archive/model bytes", async ({
    page,
}) => {
    const original = readFileSync(new URL("../fixtures/pocket-2.12.4/companion/pocket.etx", import.meta.url));
    const members = unzipSync(original);
    const radio = new TextDecoder().decode(members["RADIO/radio.yml"]);
    const matched = /^speakerVolume:\s*(-?\d+)/mu.exec(radio);
    if (!matched) throw new Error("Missing curated original volume");
    const originalVolume = matched[1]!;
    const desired = originalVolume === "5" ? "6" : "5";
    await page.goto("/");
    await page
        .getByLabel("Open Companion .etx document")
        .setInputFiles({ name: "bench.etx", mimeType: "application/zip", buffer: original });
    await page.getByRole("button", { name: "Radio preferences", exact: true }).click();
    const preference = page.getByRole("region", { name: "Radio preferences (RAM only)" });
    await expect(preference.locator("#radio-preferences-context")).toHaveValue("");
    await page.locator("#app-radio-profile-alias").fill("Bench suggestion");
    await page.locator("#app-radio-profile-volume").fill(desired);
    await page.getByRole("button", { name: "Add RAM app profile", exact: true }).click();
    await expect(preference.locator("#radio-preferences-context")).toHaveValue("");
    await expect(preference.locator("#radio-preferences-volume")).toHaveCount(0);
    await preference.locator("#radio-preferences-context").selectOption("pocket-elrs-2.12.4");
    await expect(preference.locator("#radio-preferences-volume")).toHaveValue(originalVolume);
    await page.locator("#app-radio-profile-volume").fill("7");
    await page.getByRole("button", { name: "Update selected RAM app profile", exact: true }).click();
    await expect(preference.locator("#radio-preferences-volume")).toHaveValue(originalVolume);
    await preference.getByRole("button", { name: "Copy app-profile volume to pending input", exact: true }).click();
    await expect(preference.locator("#radio-preferences-volume")).toHaveValue("7");
    await expect(page.getByLabel("Radio preference draft review")).toContainText(
        `RAM applied native volume ${originalVolume}`,
    );
    await preference.getByRole("button", { name: "Apply volume to RAM draft", exact: true }).click();
    await expect(page.getByLabel("Radio preference draft review")).toContainText("RAM applied native volume 7");
    await preference.getByRole("button", { name: "Undo radio preference command", exact: true }).click();
    await expect(preference.locator("#radio-preferences-volume")).toHaveValue(originalVolume);
    await preference.getByRole("button", { name: "Redo radio preference command", exact: true }).click();
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await expect(page.getByRole("alert", { name: "Discard unsaved radio preferences?" })).toBeFocused();
    await page.getByRole("button", { name: "Keep radio preferences", exact: true }).click();
    await expect(preference.locator("#radio-preferences-volume")).toHaveValue("7");
    await preference.locator("#radio-preferences-volume").fill("");
    await preference.getByRole("button", { name: "Apply volume to RAM draft", exact: true }).click();
    await expect(preference.getByRole("alert")).toContainText("blank text is not zero");
    await preference.getByRole("button", { name: "Reset radio preference draft", exact: true }).click();
    await page.getByRole("button", { name: "Models", exact: true }).click();
    await expect(page.getByLabel("Model format context")).toHaveValue("");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download original Companion archive", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing unchanged Companion archive download");
    expect(readFileSync(path)).toEqual(original);
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBeNull();
});

test("reports corrupt or concurrently changed profile data without silent reset or overwrite", async ({ page }) => {
    await page.goto("/");
    await page.evaluate((key) => localStorage.setItem(key, "{broken"), APP_RADIO_PROFILES_KEY);
    await page.locator("#app-radio-profile-consent").check();
    await page.getByRole("button", { name: "Load retained app profiles", exact: true }).click();
    await expect(
        page.getByRole("region", { name: "App radio profiles (not radio identity)" }).getByRole("alert"),
    ).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBe("{broken");
    await expect(page.getByRole("button", { name: "Save app profiles to this browser", exact: true })).toBeDisabled();
    await page.locator("#app-radio-profile-delete-confirm").check();
    await page.getByRole("button", { name: "Delete retained app profiles", exact: true }).click();
    await page.locator("#app-radio-profile-alias").fill("Bench");
    await page.getByRole("button", { name: "Add RAM app profile", exact: true }).click();
    await page.evaluate((key) => localStorage.setItem(key, "external change"), APP_RADIO_PROFILES_KEY);
    await page.getByRole("button", { name: "Save app profiles to this browser", exact: true }).click();
    await expect(
        page.getByRole("region", { name: "App radio profiles (not radio identity)" }).getByRole("alert"),
    ).toContainText("changed since load");
    expect(await page.evaluate((key) => localStorage.getItem(key), APP_RADIO_PROFILES_KEY)).toBe("external change");
    await expect(page.getByRole("button", { name: "Save app profiles to this browser", exact: true })).toBeDisabled();
});
