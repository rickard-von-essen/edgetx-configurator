import { describe, expect, it } from "vitest";
import { backupFilenameIssue, backupInventory } from "../../src/features/backups/inventory";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { LocalAccessError } from "../../src/services/storage/local";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

async function source() {
    return captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("RADIO", [
                    { kind: "file", file: memoryFile("radio.yml", ["radio"]) },
                    { kind: "file", file: memoryFile("future.dat", ["unknown"]) },
                ]),
            },
            {
                kind: "directory",
                directory: memoryDirectory("MODELS", [
                    { kind: "file", file: memoryFile("model07.yml", ["model"]) },
                    { kind: "file", file: memoryFile("Trainer.txt", ["notes"]) },
                    { kind: "directory", directory: memoryDirectory("EMPTY", []) },
                ]),
            },
            {
                kind: "directory",
                directory: memoryDirectory("SCRIPTS", [
                    { kind: "file", file: memoryFile("custom.lua", ["lua"]) },
                    { kind: "file", file: memoryFile("OLD-BACKUP.ZIP", ["zip"]) },
                ]),
            },
            { kind: "file", file: memoryFile("edgetx.sdcard.version", ["pack"]) },
            { kind: "file", file: memoryFile("edgetx.sdcard.target", ["pocket"]) },
            { kind: "file", file: memoryFile("custom.bin", ["binary"]) },
        ]),
    });
}

describe("backup scopes and complete inventory", () => {
    it("includes every raw/custom/unknown entry in full directory scope", async () => {
        const workspace = await source();
        const inventory = backupInventory(workspace, "full");

        expect(inventory.includedEntries).toEqual(workspace.entries);
        expect(inventory.excludedEntries).toBe(0);
        expect(inventory.emptyDirectories).toBe(1);
        expect(inventory.capturedBytes).toBe(workspace.capturedBytes);
        expect(inventory.blockers).toEqual([]);
        expect(inventory.warnings.join(" ")).toContain("Installed MCU");
    });

    it("keeps all RADIO/MODELS children and explicit markers while showing every configuration exclusion", async () => {
        const workspace = await source();
        const inventory = backupInventory(workspace, "configuration");
        const included = inventory.includedEntries.map((entry) => entry.path);

        expect(included).toContain("RADIO/future.dat");
        expect(included).toContain("MODELS/Trainer.txt");
        expect(included).toContain("MODELS/EMPTY");
        expect(included).toContain("edgetx.sdcard.version");
        expect(included).toContain("edgetx.sdcard.target");
        expect(included).not.toContain("SCRIPTS/custom.lua");
        expect(inventory.rows.filter((row) => !row.included).map((row) => row.entry.path)).toEqual([
            "SCRIPTS",
            "SCRIPTS/custom.lua",
            "SCRIPTS/OLD-BACKUP.ZIP",
            "custom.bin",
        ]);
        expect(inventory.rows).toHaveLength(workspace.entries.length);
        expect(inventory.warnings.join(" ")).toContain("not a full");
    });

    it("retains unreadable entries and blocks all export review for an incomplete capture", async () => {
        const workspace = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                { kind: "directory", directory: memoryDirectory("RADIO", []) },
                { kind: "unreadable-file", name: "denied.bin", error: new LocalAccessError("denied", "Read denied") },
            ]),
        });
        const full = backupInventory(workspace, "full");
        const config = backupInventory(workspace, "configuration");

        expect(full.includedEntries.some((entry) => entry.path === "denied.bin")).toBe(true);
        expect(full.uncapturedFiles).toBe(1);
        expect(full.unknownSizeFiles).toBe(1);
        expect(full.unknownEmptyDirectories).toBe(1);
        expect(full.blockers.join(" ")).toContain("incomplete");
        expect(config.blockers.join(" ")).toContain("incomplete");
        expect(config.rows.some((row) => row.entry.path === "denied.bin" && !row.included)).toBe(true);
    });

    it("does not pretend individually selected files or a models subfolder are a full SD configuration", async () => {
        const files = await captureWorkspace({
            kind: "files",
            name: "Files",
            files: [memoryFile("pocket.etx", ["opaque"])],
        });
        expect(backupInventory(files, "full").blockers.join(" ")).toContain("Individual files");
        const directory = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("MODELS", [{ kind: "file", file: memoryFile("model07.yml", ["model"]) }]),
        });
        expect(backupInventory(directory, "configuration").includedEntries).toEqual([]);
        expect(backupInventory(directory, "configuration").blockers.join(" ")).toContain("Select the SD-card root");
    });

    it("can represent an empty selected directory but not an empty configuration selection", async () => {
        const workspace = await captureWorkspace({ kind: "directory", directory: memoryDirectory("EMPTY", []) });
        expect(backupInventory(workspace, "full").blockers).toEqual([]);
        expect(backupInventory(workspace, "configuration").blockers.length).toBeGreaterThan(0);
    });

    it("reports an unsupported size sum rather than rounding or silently defaulting it", async () => {
        const large = { ...memoryFile("one", []), size: Number.MAX_SAFE_INTEGER };
        const workspace = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                { kind: "file", file: large },
                { kind: "file", file: { ...large, name: "two" } },
            ]),
        });
        const inventory = backupInventory(workspace, "full");
        expect(inventory.knownSourceBytes).toBeNull();
        expect(inventory.blockers.join(" ")).toContain("integer range");
    });

    it("checks all source names, including excluded paths, before allowing a portable output filename", async () => {
        const workspace = await source();
        expect(backupFilenameIssue(workspace, "old-backup.zip")).toContain("matches");
        expect(backupFilenameIssue(workspace, "../new.zip")).toContain("path separators");
        expect(backupFilenameIssue(workspace, "new\u007f.zip")).toContain("control characters");
        expect(backupFilenameIssue(workspace, "CON.zip")).toContain("portable");
        expect(backupFilenameIssue(workspace, "new?.zip")).toContain("portable");
        expect(backupFilenameIssue(workspace, "native.etx")).toContain("Use .zip");
        expect(backupFilenameIssue(workspace, "a".repeat(256) + ".zip")).toContain("too long");
        expect(backupFilenameIssue(workspace, "new-backup.zip")).toBeUndefined();
    });
});
