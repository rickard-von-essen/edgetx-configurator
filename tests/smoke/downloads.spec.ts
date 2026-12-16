import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { artifactText, releaseRow, sdManifest } from "../fixtures/downloads/catalog";

async function mockCatalog(page: Page) {
    const requested: { url: string; method: string; body: string | null; cookie?: string; referrer?: string }[] = [];
    await page.route(/https:\/\/(?:api\.github\.com|raw\.githubusercontent\.com|github\.com)\//u, async (route) => {
        const request = route.request();
        const headers = await request.allHeaders();
        requested.push({
            url: request.url(),
            method: request.method(),
            body: request.postData(),
            cookie: headers.cookie,
            referrer: headers.referer,
        });
        if (request.url().includes("api.github.com")) {
            const kind = request.url().includes("edgetx-sdcard") ? "sdcard" : "firmware";
            await route.fulfill({
                contentType: "application/json",
                body: JSON.stringify([
                    { ...releaseRow(kind), prerelease: true, tag_name: "nightly" },
                    releaseRow(kind),
                ]),
            });
        } else if (request.url().includes("raw.githubusercontent.com")) {
            await route.fulfill({ contentType: "application/json", body: JSON.stringify(sdManifest) });
        } else {
            await route.fulfill({ contentType: "application/octet-stream", body: artifactText });
        }
    });
    return requested;
}
test("loads no catalog automatically, explicitly reviews a whole artifact and downloads identical opaque bytes", async ({
    page,
}) => {
    const requested = await mockCatalog(page);
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Official downloads (review only)", exact: true });
    await expect(panel).toBeVisible();
    expect(requested).toEqual([]);
    await page.reload();
    expect(requested).toEqual([]);
    await panel.getByRole("button", { name: "Load first stable release page", exact: true }).click();
    await expect(panel.locator("#download-release option")).toHaveCount(2);
    await expect(panel.locator("#download-release")).toHaveValue("");
    await panel.locator("#download-release").selectOption("100");
    await expect(panel.locator("#download-asset")).toHaveValue("");
    await panel.locator("#download-asset").selectOption("200");
    await panel.getByRole("button", { name: "Fetch selected whole archive for review", exact: true }).click();
    const review = panel.getByRole("region", { name: "Artifact integrity review", exact: true });
    await expect(review).toContainText("published GitHub SHA-256 match");
    await expect(review).toContainText("not a vendor signature");
    await expect(panel.getByRole("button", { name: "Download reviewed artifact", exact: true })).toBeDisabled();
    await panel.locator("#download-reviewed").check();
    await panel.locator("#download-outside-source").check();
    await panel.getByRole("button", { name: "Prepare unchanged artifact", exact: true }).click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        panel.getByRole("button", { name: "Download reviewed artifact", exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("edgetx-firmware-v2.12.4.zip");
    const path = await download.path();
    if (!path) throw new Error("Missing opaque artifact download");
    expect(readFileSync(path).toString()).toBe(artifactText);
    await expect(panel.getByLabel("Official download status")).toContainText("not confirmed saved");
    expect(requested).toHaveLength(2);
    for (const request of requested) {
        expect(request.method).toBe("GET");
        expect(request.body).toBeNull();
        expect(request.cookie).toBeUndefined();
        expect(request.referrer).toBeUndefined();
    }
    await panel.locator("#download-reviewed").uncheck();
    await panel.locator("#download-reviewed").check();
    await expect(panel.getByRole("button", { name: "Download reviewed artifact", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "Prepare unchanged artifact", exact: true }).click();
    await panel.locator("#download-asset").selectOption("");
    await expect(review).toHaveCount(0);
    await expect(page.getByLabel("Model format context")).toHaveCount(0);
});

test("reports blocked direct fetch without proxy and reviews explicit local files with mismatch replacement protection", async ({
    page,
}) => {
    const requested = await mockCatalog(page);
    await page.route("https://github.com/EdgeTX/edgetx/releases/download/**", (route) => route.abort("failed"));
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Official downloads (review only)", exact: true });
    await panel.getByRole("button", { name: "Load first stable release page", exact: true }).click();
    await panel.locator("#download-release").selectOption("100");
    await panel.locator("#download-asset").selectOption("200");
    await panel.getByRole("button", { name: "Fetch selected whole archive for review", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("network or CORS");
    const link = panel.getByRole("link", { name: "Official asset link", exact: false });
    await expect(link).toHaveAttribute("href", releaseRow().assets[0]!.browser_download_url);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    const file = { name: "renamed-local.zip", mimeType: "application/zip", buffer: Buffer.from(artifactText) };
    await panel.locator("#download-local-artifact").setInputFiles(file);
    const review = panel.getByRole("region", { name: "Artifact integrity review", exact: true });
    await expect(review).toContainText("explicit local snapshot");
    await expect(review).toContainText("published GitHub SHA-256 match");
    await panel.locator("#download-reviewed").check();
    await panel.locator("#download-outside-source").check();
    await panel.getByRole("button", { name: "Prepare unchanged artifact", exact: true }).click();
    await panel.locator("#download-local-artifact").evaluate((input) => input.dispatchEvent(new Event("cancel")));
    await expect(panel.getByRole("button", { name: "Download reviewed artifact", exact: true })).toBeEnabled();
    await panel
        .locator("#download-local-artifact")
        .setInputFiles({ ...file, buffer: Buffer.from("x".repeat(Buffer.byteLength(artifactText))) });
    await expect(review).toHaveCount(0);
    await expect(panel.getByRole("alert")).toContainText("SHA-256 does not match");
    expect(requested).toHaveLength(1);
    await panel.locator("#download-asset").selectOption("");
    await panel.locator("#download-local-artifact").setInputFiles(file);
    await expect(review).toContainText("unknown provenance");
    await expect(review).toContainText("unverified integrity");
    expect(requested).toHaveLength(1);
    await page.reload();
    await expect(review).toHaveCount(0);
    await expect(panel.locator("#download-release option")).toHaveCount(1);
    expect(requested).toHaveLength(1);
});

test("loads selected-tag SD targets explicitly and keeps target/archive/version claims separate", async ({ page }) => {
    const requested = await mockCatalog(page);
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Official downloads (review only)", exact: true });
    await panel.locator("#download-catalog-kind").selectOption("sdcard");
    expect(requested).toHaveLength(0);
    await panel.getByRole("button", { name: "Load first stable release page", exact: true }).click();
    await panel.locator("#download-release").selectOption("100");
    expect(requested).toHaveLength(1);
    await panel.getByRole("button", { name: "Load selected release SD targets", exact: true }).click();
    await expect(panel.locator("#download-target option")).toHaveCount(2);
    await expect(panel.locator("#download-target")).toHaveValue("");
    expect(requested[1]?.url).toBe("https://raw.githubusercontent.com/EdgeTX/edgetx-sdcard/v2.12.3/sdcard.json");
    await panel.locator("#download-target").selectOption("pocket-");
    await expect(panel.locator("#download-asset")).toHaveValue("");
    await panel.locator("#download-asset").selectOption("200");
    await panel.getByRole("button", { name: "Fetch selected whole archive for review", exact: true }).click();
    await expect(panel.getByLabel("Artifact integrity review")).toContainText("sdcard v2.12.3 / bw128x64.zip");
    await expect(panel).toContainText("Pocket ELRS/v2.12.4 configuration codec");
    await panel.locator("#download-target").selectOption("");
    await expect(panel.getByLabel("Artifact integrity review")).toHaveCount(0);
    await page.route("https://raw.githubusercontent.com/**", (route) =>
        route.fulfill({ status: 404, body: "unavailable" }),
    );
    await panel.getByRole("button", { name: "Load selected release SD targets", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("HTTP 404");
    await expect(panel.locator("#download-target option")).toHaveCount(1);
    await expect(panel.locator("#download-asset option")).toHaveCount(1);
});

test("cancels a pending real fetch without publishing it, then requires an explicit retry after rate limiting", async ({
    page,
}) => {
    let respond: (() => void) | undefined;
    let requested = 0;
    const gate = new Promise<void>((resolve) => {
        respond = resolve;
    });
    await page.route("https://api.github.com/**", async (route) => {
        requested++;
        if (requested === 1) {
            await gate;
            await route.fulfill({ contentType: "application/json", body: JSON.stringify([releaseRow()]) });
        } else if (requested === 2) {
            await route.fulfill({ status: 429, body: "rate limited" });
        } else {
            const row = releaseRow();
            row.assets[0]!.digest = null;
            await route.fulfill({ contentType: "application/json", body: JSON.stringify([row]) });
        }
    });
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Official downloads (review only)", exact: true });
    await panel.getByRole("button", { name: "Load first stable release page", exact: true }).click();
    await expect.poll(() => requested).toBe(1);
    await panel.getByRole("button", { name: "Cancel download operation", exact: true }).click();
    await expect(panel.getByLabel("Official download status")).toContainText("cancelled");
    respond!();
    await expect(panel.locator("#download-release option")).toHaveCount(1);
    expect(requested).toBe(1);
    await panel.getByRole("button", { name: "Load first stable release page", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("HTTP 429");
    expect(requested).toBe(2);
    await expect(panel.locator("#download-release option")).toHaveCount(1);
    await panel.getByRole("button", { name: "Load first stable release page", exact: true }).click();
    await panel.locator("#download-release").selectOption("100");
    await panel.locator("#download-asset").selectOption("200");
    await panel.locator("#download-local-artifact").setInputFiles({
        name: "local.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(artifactText),
    });
    await expect(panel.getByLabel("Artifact integrity review")).toContainText("no published SHA-256");
    await expect(panel.getByLabel("Artifact integrity review")).toContainText("Integrity remains unverified");
    expect(requested).toBe(3);
});
