import { expect, test } from "@playwright/test";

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
