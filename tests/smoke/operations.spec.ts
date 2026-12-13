import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { build } from "vite";
import { fileURLToPath } from "node:url";

let harnessCode = "";
test.beforeAll(async ({ browserName }) => {
    test.skip(browserName !== "chromium", "Native OPFS handle bindings and Web Locks are qualified only in Chromium.");
    harnessCode = "";
    const built = await build({
        configFile: false,
        logLevel: "error",
        build: {
            write: false,
            emptyOutDir: false,
            minify: false,
            target: "es2022",
            lib: {
                entry: fileURLToPath(new URL("./helpers/recoveryHarness.ts", import.meta.url)),
                name: "R01Harness",
                formats: ["iife"],
            },
        },
    });
    const results = Array.isArray(built) ? built : [built];
    for (const result of results) {
        if (!("output" in result)) throw new Error("Unexpected recovery harness build result.");
        for (const output of result.output) if (output.type === "chunk") harnessCode += output.code;
    }
    if (!harnessCode) throw new Error("Recovery harness was not built.");
});
async function load(page: Page) {
    await page.goto("/");
    await page.addScriptTag({ content: harnessCode });
}
test.beforeEach(async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Native OPFS handle bindings and Web Locks are qualified only in Chromium.");
    await load(page);
});

test("retains an independent native backup/journal and verifies real synthetic file updates", async ({ page }) => {
    const prepared = await page.evaluate(() => window.R01Harness.prepare());
    const report = await page.evaluate((id) => window.R01Harness.execute(id), prepared.id);
    expect(report.outcome).toBe("verified");
    expect(report.entries.map((row) => row.state)).toEqual(["verified", "verified", "verified"]);
    expect(report.originalBackupRetained).toBe(true);
    expect(await page.evaluate((id) => window.R01Harness.retainedOriginal(id), prepared.id)).toBe("old");
    const state = await page.evaluate((root) => window.R01Harness.state(root), prepared.testRoot);
    expect(state).toMatchObject({
        one: "new",
        added: "added",
        removed: null,
        radio: "R01 TEST ONLY opaque calibration/registration",
        empty: "EMPTY",
    });
    await expect(page.getByRole("button", { name: /apply.*radio/i })).toHaveCount(0);
});

test("recovers from retained cancellation after a genuine page reload with the same bound handles", async ({
    page,
}) => {
    const prepared = await page.evaluate(() => window.R01Harness.prepare());
    const report = await page.evaluate((id) => window.R01Harness.execute(id, true), prepared.id);
    expect(report.outcome).toBe("cancelled");
    expect(report.entries[0]!.state).toBe("verified");
    expect((await page.evaluate((root) => window.R01Harness.state(root), prepared.testRoot)).added).toBeNull();
    await load(page);
    await page.evaluate(() => window.R01Harness.observeOneWriters());
    const resumed = await page.evaluate(({ id, testRoot }) => window.R01Harness.resume(id, testRoot), prepared);
    expect(resumed.inspection.verifiedFiles).toBe(1);
    expect(resumed.report.outcome).toBe("verified");
    expect(resumed.oneWriters).toBe(0);
    expect(resumed.state).toMatchObject({ one: "new", added: "added", removed: null });
});

test("recognizes a committed post-image after close failure without repeating the native write", async ({ page }) => {
    const prepared = await page.evaluate(() => window.R01Harness.prepare());
    await page.evaluate(() => window.R01Harness.observeOneWriters("after-close"));
    const report = await page.evaluate((id) => window.R01Harness.execute(id), prepared.id);
    expect(report.outcome).toBe("failed");
    expect(report.failure?.stage).toBe("close-target-writer");
    expect(report.abortFailure).toBeTruthy();
    await load(page);
    await page.evaluate(() => window.R01Harness.observeOneWriters());
    const resumed = await page.evaluate(({ id, testRoot }) => window.R01Harness.resume(id, testRoot), prepared);
    expect(resumed.inspection.intentImage).toBe("after");
    expect(resumed.report.outcome).toBe("verified");
    expect(resumed.oneWriters).toBe(0);
});

test("blocks unknown partial data, same-name cloned targets and missing browser bindings", async ({ page }) => {
    const prepared = await page.evaluate(() => window.R01Harness.prepare());
    await page.evaluate(() => window.R01Harness.observeOneWriters("partial"));
    expect((await page.evaluate((id) => window.R01Harness.execute(id), prepared.id)).outcome).toBe("failed");
    expect(await page.evaluate((id) => window.R01Harness.retainedOriginal(id), prepared.id)).toBe("old");
    await load(page);
    await expect(
        page.evaluate(({ id, testRoot }) => window.R01Harness.wrongTarget(id, testRoot), prepared),
    ).rejects.toThrow("same bound");
    await expect(page.evaluate(({ id, testRoot }) => window.R01Harness.resume(id, testRoot), prepared)).rejects.toThrow(
        "Unknown partial",
    );
    expect((await page.evaluate((root) => window.R01Harness.state(root), prepared.testRoot)).one).toBe(
        "unknown partial bytes",
    );
    await page.evaluate(() => window.R01Harness.forgetBindings());
    await expect(page.evaluate(({ id, testRoot }) => window.R01Harness.resume(id, testRoot), prepared)).rejects.toThrow(
        "missing or cleared",
    );
});

test("excludes concurrent native operations across separate pages in the same origin", async ({ page, context }) => {
    const prepared = await page.evaluate(() => window.R01Harness.prepare());
    const peer = await context.newPage();
    await load(peer);
    const other = await peer.evaluate(() => window.R01Harness.prepare());
    await page.evaluate((id) => window.R01Harness.holdLease(id), prepared.id);
    try {
        await expect(peer.evaluate((id) => window.R01Harness.execute(id), other.id)).rejects.toThrow(
            "Another operation",
        );
        expect((await peer.evaluate((root) => window.R01Harness.state(root), other.testRoot)).one).toBe("old");
    } finally {
        await page.evaluate(() => window.R01Harness.releaseLease());
        await peer.close();
    }
});

test("does not start another mutation from a forged cached completion flag", async ({ page }) => {
    const prepared = await page.evaluate(() => window.R01Harness.prepare());
    expect((await page.evaluate((id) => window.R01Harness.execute(id, true), prepared.id)).outcome).toBe("cancelled");
    await page.evaluate((id) => window.R01Harness.fakeCompletionFlag(id), prepared.id);
    const blocked = await page.evaluate((id) => window.R01Harness.newPlanForExisting(id), prepared.id);
    expect(blocked.outcome).toBe("failed");
    expect(blocked.failure?.message).toContain("cached completion flag");
    const state = await page.evaluate((root) => window.R01Harness.state(root), prepared.testRoot);
    expect(state).toMatchObject({ one: "new", added: null, removed: "remove" });
});
