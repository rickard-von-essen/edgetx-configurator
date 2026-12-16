import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { syntheticFirmware, syntheticReference as reference } from "../fixtures/downloads/firmware";

async function setup(page: Page, binaryMatch = true) {
    const fixture = syntheticFirmware();
    const oracle = { ...fixture.oracle };
    if (!binaryMatch)
        for (const key of Object.keys(oracle)) if (oracle[key] === reference.memberSha256) delete oracle[key];
    // Synthetic UI fixtures cannot have real release hashes. No oracle is shipped in the app.
    await page.addInitScript((hashes) => {
        const original = crypto.subtle.digest.bind(crypto.subtle);
        crypto.subtle.digest = async (algorithm, data) => {
            const result = await original(algorithm, data);
            const hex = Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, "0")).join("");
            const replacement = hashes[hex];
            return replacement
                ? Uint8Array.from(replacement.match(/../gu)!, (byte) => parseInt(byte, 16)).buffer
                : result;
        };
    }, oracle);
    await page.route("https://api.github.com/**", (route) =>
        route.fulfill({ contentType: "application/json", body: JSON.stringify([fixture.row]) }),
    );
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Official downloads (review only)", exact: true });
    await panel.getByRole("button", { name: "Load first stable release page", exact: true }).click();
    await panel.locator("#download-release").selectOption("100");
    await panel.locator("#download-asset").selectOption("200");
    await panel.locator("#download-local-artifact").setInputFiles({
        name: "synthetic-bundle.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(fixture.bytes),
    });
    await expect(panel.getByLabel("Artifact integrity review")).toContainText("published GitHub SHA-256 match");
    return { fixture, panel };
}
test("reviews a synthetic pinned member with a test-only digest oracle and downloads unchanged selected bytes", async ({
    page,
}) => {
    const { fixture, panel } = await setup(page);
    const firmware = panel.getByRole("region", { name: "Pinned Pocket firmware member (offline only)", exact: true });
    await expect(firmware.locator("#firmware-member-target")).toHaveCount(0);
    await firmware.getByRole("button", { name: "Inspect pinned firmware bundle manifest", exact: true }).click();
    await expect(firmware.locator("#firmware-member-target")).toHaveValue("");
    await expect(
        firmware.getByRole("button", { name: "Extract selected Pocket member for review", exact: true }),
    ).toBeDisabled();
    await firmware.locator("#firmware-member-target").selectOption("pocket-");
    await expect(firmware.getByLabel("Pinned firmware binary review")).toHaveCount(0);
    await firmware.getByRole("button", { name: "Extract selected Pocket member for review", exact: true }).click();
    await expect(firmware.getByLabel("Pinned firmware binary review")).toContainText("not a vendor signature");
    await expect(firmware.getByRole("button", { name: "Download reviewed Pocket binary", exact: true })).toBeDisabled();
    await firmware.locator("#firmware-member-reviewed").check();
    await firmware.locator("#firmware-member-outside").check();
    await firmware.getByRole("button", { name: "Prepare pinned firmware binary", exact: true }).click();
    await panel.locator("#download-local-artifact").evaluate((input) => input.dispatchEvent(new Event("cancel")));
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        firmware.getByRole("button", { name: "Download reviewed Pocket binary", exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(reference.memberName);
    const path = await download.path();
    if (!path) throw new Error("Missing synthetic member download");
    expect(readFileSync(path)).toEqual(Buffer.from(fixture.binary));
    await expect(firmware.getByLabel("Firmware member status")).toContainText("not confirmed saved");
    await firmware.locator("#firmware-member-reviewed").uncheck();
    await firmware.locator("#firmware-member-reviewed").check();
    await expect(firmware.getByRole("button", { name: "Download reviewed Pocket binary", exact: true })).toBeDisabled();
    await firmware.locator("#firmware-member-target").selectOption("");
    await expect(firmware.getByLabel("Pinned firmware binary review")).toHaveCount(0);
    await panel.locator("#download-asset").selectOption("");
    await expect(firmware).toHaveCount(0);
    await expect(panel.getByLabel("Artifact integrity review")).toHaveCount(0);
});
test("blocks a wrong member digest without preparing a binary or changing the opaque bundle review", async ({
    page,
}) => {
    const { panel } = await setup(page, false);
    const firmware = panel.getByRole("region", { name: "Pinned Pocket firmware member (offline only)", exact: true });
    await firmware.getByRole("button", { name: "Inspect pinned firmware bundle manifest", exact: true }).click();
    await firmware.locator("#firmware-member-target").selectOption("pocket-");
    await firmware.getByRole("button", { name: "Extract selected Pocket member for review", exact: true }).click();
    await expect(firmware.getByRole("alert")).toContainText("binary SHA-256");
    await expect(firmware.getByRole("button", { name: "Download reviewed Pocket binary", exact: true })).toHaveCount(0);
    await expect(panel.getByLabel("Artifact integrity review")).toContainText("published GitHub SHA-256 match");
    await expect(panel.locator("#download-asset")).toBeEnabled();
    await panel.getByRole("button", { name: "Release artifact from RAM", exact: true }).click();
    await expect(firmware).toHaveCount(0);
});
