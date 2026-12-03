import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import { expect, test } from "@playwright/test";
import type { BackupManifest } from "../../src/features/backups/archive";

test("generates a lossless ZIP, downloads it separately and never claims confirmed retention", async ({ page }) => {
    await page.addInitScript(() => {
        let reads = 0;
        function file(name: string, data: string | Uint8Array<ArrayBuffer>) {
            return {
                kind: "file" as const,
                name,
                async getFile() {
                    reads++;
                    return new File([data], name);
                },
            };
        }
        function directory(name: string, children: unknown[]) {
            return {
                kind: "directory" as const,
                name,
                async *values() {
                    yield* children;
                },
            };
        }
        const source = directory("TEST-SD", [
            directory("RADIO", [file("radio.yml", "malformed: [")]),
            directory("MODELS", [directory("EMPTY", []), file("notes-\u00e5.txt", "notes\r\n")]),
            directory("SCRIPTS", [file("custom.bin", new Uint8Array([0, 255, 128, 1]))]),
            file("empty.dat", ""),
            file("manifest.json", '{"original":true}'),
        ]);
        Object.defineProperty(window, "backupSourceReads", { get: () => reads });
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: async (options: { mode: string }) => {
                if (options.mode !== "read") throw new Error("Unexpected source write permission");
                return source;
            },
        });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Select directory (read-only)" }).click();
    await expect(page.getByRole("table", { name: "Workspace inventory" })).toBeVisible();
    const sourceReads = await page.evaluate(() => Reflect.get(window, "backupSourceReads"));
    await page.getByRole("button", { name: "Backup", exact: true }).click();
    await page.getByRole("checkbox", { name: /retain the backup outside/ }).check();
    await expect(page.getByLabel("Backup review readiness")).toContainText("satisfied");
    await page.getByRole("button", { name: "Create backup archive", exact: true }).click();
    await expect(page.getByLabel("Backup export status")).toContainText("generated in RAM, not saved");
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download backup archive", exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("edgetx-backup.zip");
    const path = await download.path();
    if (!path) throw new Error("No downloaded archive");
    const payload = unzipSync(readFileSync(path));
    const manifest: BackupManifest = JSON.parse(new TextDecoder().decode(payload["manifest.json"]));
    expect(manifest.formatVersion).toBe(1);
    expect(manifest.scope).toBe("full");
    expect(payload["payload/SCRIPTS/custom.bin"]).toEqual(new Uint8Array([0, 255, 128, 1]));
    expect(payload["payload/MODELS/EMPTY/"]).toHaveLength(0);
    expect(payload["payload/empty.dat"]).toHaveLength(0);
    expect(new TextDecoder().decode(payload["payload/manifest.json"])).toBe('{"original":true}');
    expect(new TextDecoder().decode(payload["payload/MODELS/notes-\u00e5.txt"])).toBe("notes\r\n");
    for (const entry of manifest.entries) {
        if (entry.kind !== "file") continue;
        const bytes = payload[`payload/${entry.path}`];
        expect(entry.size).toBe(bytes?.length);
        expect(entry.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
    await expect(page.getByLabel("Backup export status")).toContainText("cannot confirm the save or destination");
    expect(await page.evaluate(() => Reflect.get(window, "backupSourceReads"))).toBe(sourceReads);
    await page.getByRole("radio", { name: /Configuration only/ }).check();
    await expect(page.getByRole("button", { name: "Download backup archive", exact: true })).toHaveCount(0);

    // Inspection uses the saved bytes, not the live source or the generated archive reference.
    await page.evaluate(() => {
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: () => {
                throw new Error("Inspection must not request directory permission");
            },
        });
        Object.defineProperty(window, "showSaveFilePicker", {
            configurable: true,
            value: () => {
                throw new Error("Inspection must not request write permission");
            },
        });
    });
    await page.getByLabel("Select backup archive for inspection").setInputFiles(path);
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toContainText("SCRIPTS/custom.bin");
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toContainText("MODELS/EMPTY");
    await expect(page.getByLabel("Backup inspection status")).toContainText("Archive integrity verified");
    await expect(page.getByText("No destination is selected by inspection.", { exact: false })).toBeVisible();
    await page.getByRole("checkbox", { name: /I will save away from the source/ }).check();
    await page.getByRole("button", { name: "Prepare extraction ZIP", exact: true }).click();
    await expect(page.getByLabel("Offline extraction status")).toContainText("prepared in RAM, not saved or restored");
    const [extractionDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download extraction ZIP", exact: true }).click(),
    ]);
    const extractionPath = await extractionDownload.path();
    if (!extractionPath) throw new Error("Missing extraction download");
    const extracted = unzipSync(readFileSync(extractionPath));
    expect(Object.keys(extracted).sort()).toEqual(
        manifest.entries.map((entry) => entry.path + (entry.kind === "directory" ? "/" : "")).sort(),
    );
    for (const entry of manifest.entries) {
        if (entry.kind === "directory") expect(extracted[`${entry.path}/`]).toHaveLength(0);
        else expect(createHash("sha256").update(extracted[entry.path]).digest("hex")).toBe(entry.sha256);
    }
    await expect(page.getByLabel("Offline extraction status")).toContainText("verification are unconfirmed");
    await page.getByRole("button", { name: "Close backup inspection", exact: true }).click();
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toHaveCount(0);

    payload["payload/SCRIPTS/custom.bin"] = new Uint8Array([1, 2, 3, 4]);
    await page.getByLabel("Select backup archive for inspection").setInputFiles({
        name: "corrupt.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(zipSync(payload, { level: 0 })),
    });

    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("SHA-256 verification failed");
    await expect(page.getByRole("table", { name: "Verified restore inventory" })).toHaveCount(0);
    expect(await page.evaluate(() => Reflect.get(window, "backupSourceReads"))).toBe(sourceReads);
});

test("reconstructs into a new real Chromium filesystem child only after destination review and verifies readback", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Native restoration targets supporting Chromium browsers.");
    await page.addInitScript(() => {
        function file(name: string, data: string | Uint8Array<ArrayBuffer>) {
            return {
                kind: "file",
                name,
                async getFile() {
                    return new File([data], name);
                },
            };
        }
        function directory(name: string, entries: unknown[]) {
            return {
                kind: "directory",
                name,
                async *values() {
                    yield* entries;
                },
            };
        }
        const source = directory("SYNTHETIC-NOT-A-RADIO", [
            directory("EMPTY", []),
            directory("nested", [file("zero.bin", ""), file("notes-\u00e5.txt", "notes\r\n")]),
            file("unknown.bin", new Uint8Array([0, 255, 128, 1])),
            file("manifest.json", '{"original":true}'),
        ]);
        Object.defineProperty(window, "showDirectoryPicker", {
            configurable: true,
            value: async (options: { mode: string }) => {
                if (options.mode === "read") return source;
                if (options.mode !== "readwrite") throw new Error("Unexpected destination picker options");
                const root = await navigator.storage.getDirectory();
                return root.getDirectoryHandle("TEST-ONLY-OFFLINE-PARENT", { create: true });
            },
        });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Select directory (read-only)" }).click();
    await page.getByRole("button", { name: "Backup", exact: true }).click();
    await page.getByRole("checkbox", { name: /retain the backup outside/ }).check();
    await page.getByRole("button", { name: "Create backup archive", exact: true }).click();
    await expect(page.getByLabel("Backup export status")).toContainText("generated in RAM, not saved");
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download backup archive", exact: true }).click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("Missing synthetic backup download");
    const manifest: BackupManifest = JSON.parse(
        new TextDecoder().decode(unzipSync(readFileSync(path))["manifest.json"]),
    );
    await page.getByLabel("Select backup archive for inspection").setInputFiles(path);
    await page.getByRole("button", { name: "Inspect backup archive", exact: true }).click();
    await expect(page.getByLabel("Backup inspection status")).toContainText("Archive integrity verified");
    const select = page.getByRole("button", { name: "Select offline parent (read/write)" });
    await expect(select).toBeDisabled();
    await page.getByRole("checkbox", { name: /I will select an offline local parent/ }).check();
    await select.click();
    await expect(page.getByLabel("Native restore status")).toContainText("No folder has been created");
    expect(
        await page.evaluate(async () => {
            const root = await navigator.storage.getDirectory();
            const parent = await root.getDirectoryHandle("TEST-ONLY-OFFLINE-PARENT");
            const entries: string[] = [];
            for await (const entry of parent.values()) entries.push(entry.name);
            return entries;
        }),
    ).toEqual([]);
    await page.getByRole("button", { name: "Create and verify new offline folder" }).click();
    await expect(page.getByLabel("Native restore status")).toContainText("Offline folder verified");
    const restored = await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const parent = await root.getDirectoryHandle("TEST-ONLY-OFFLINE-PARENT");
        const children = [];
        for await (const entry of parent.values()) children.push(entry);
        if (children.length !== 1 || children[0].kind !== "directory") throw new Error("Unexpected output tree");
        const entries: { path: string; kind: string; size?: number; sha256?: string }[] = [];
        async function walk(directory: FileSystemDirectoryHandle, prefix: string) {
            for await (const entry of directory.values()) {
                const path = prefix ? `${prefix}/${entry.name}` : entry.name;
                if (entry.kind === "directory") {
                    entries.push({ path, kind: entry.kind });
                    await walk(entry, path);
                } else {
                    const file = await entry.getFile();
                    const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
                    entries.push({
                        path,
                        kind: entry.kind,
                        size: file.size,
                        sha256: Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join(""),
                    });
                }
            }
        }
        await walk(children[0], "");
        return { name: children[0].name, entries };
    });
    expect(restored.name).toMatch(/^edgetx-offline-/);
    expect(restored.entries.sort((a, b) => a.path.localeCompare(b.path))).toEqual(
        manifest.entries
            .map((entry) =>
                entry.kind === "directory"
                    ? { path: entry.path, kind: entry.kind }
                    : { path: entry.path, kind: entry.kind, size: entry.size, sha256: entry.sha256 },
            )
            .sort((a, b) => a.path.localeCompare(b.path)),
    );
    const [reportDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download restore report" }).click(),
    ]);
    const reportPath = await reportDownload.path();
    if (!reportPath) throw new Error("Missing restore report download");
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    expect(report.outcome).toBe("verified");
    expect(report.entries.every((entry: { state: string }) => entry.state === "verified")).toBe(true);
    await page.getByRole("button", { name: "Review another new folder" }).click();
    await expect(page.getByText(`New child to create: ${restored.name}`, { exact: false })).toHaveCount(0);
    await page.getByRole("button", { name: "Close backup inspection", exact: true }).click();
    await expect(page.getByRole("table", { name: "Offline restore report" })).toHaveCount(0);
});
