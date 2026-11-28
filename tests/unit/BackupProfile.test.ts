import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { inspectBackupProfile } from "../../src/features/backups/profileConfidence";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { replaceRadioChecksum } from "../../src/domain/edgetx/checksum";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { backupInventory } from "../../src/features/backups/inventory";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

const original = new Uint8Array(
    readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/native/RADIO/radio.yml")),
);
async function source(bytes = original) {
    return captureWorkspace({
        kind: "directory",
        directory: memoryDirectory("SD", [
            {
                kind: "directory",
                directory: memoryDirectory("RADIO", [{ kind: "file", file: memoryFile("radio.yml", [bytes]) }]),
            },
        ]),
    });
}

describe("explicit backup source confidence", () => {
    it("shows file declarations without silently selecting a profile or identifying hardware", async () => {
        const workspace = await source();
        const result = await inspectBackupProfile(workspace);
        expect(result).toMatchObject({
            level: "declared",
            board: "pocket",
            version: "2.12.4",
            hardwareIdentity: "unverified",
        });
        expect(result.message).toContain("No target profile");
        expect(workspace.source.radioIdentity).toBe("unverified");
        expect(workspace.contentValidation).toBe("not-run");
    });

    it("performs subset/checksum checks only after explicit profile selection", async () => {
        const result = await inspectBackupProfile(await source(), POCKET_2_12_4.id);
        expect(result.level).toBe("format-match");
        expect(result.message).toContain("Hardware and models remain unverified");
    });

    it("keeps mismatch or corrupted metadata available as raw backup bytes without converting it", async () => {
        const text = new TextDecoder().decode(original);
        const changed = replaceRadioChecksum(new TextEncoder().encode(text.replace("board: pocket", "board: zorro")));
        const workspace = await source(changed);
        expect((await inspectBackupProfile(workspace, POCKET_2_12_4.id)).level).toBe("mismatch");
        expect(backupInventory(workspace, "full").includedFiles).toBe(1);
        const bad = await source(new TextEncoder().encode(text.replace(/^checksum: \d+/, "checksum: 1")));
        const result = await inspectBackupProfile(bad, POCKET_2_12_4.id);
        expect(result.level).toBe("declared");
        expect(result.message).toContain("checksum-mismatch");
    });

    it("does not turn malformed or conflicting radio paths into a confident profile", async () => {
        expect(
            (await inspectBackupProfile(await source(new TextEncoder().encode("header: [")), POCKET_2_12_4.id)).level,
        ).toBe("unknown");
        const duplicate = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                {
                    kind: "directory",
                    directory: memoryDirectory("RADIO", [
                        { kind: "file", file: memoryFile("radio.yml", [original]) },
                        { kind: "file", file: memoryFile("RADIO.YML", [original]) },
                    ]),
                },
            ]),
        });
        expect((await inspectBackupProfile(duplicate, POCKET_2_12_4.id)).level).toBe("unknown");
    });

    it("aborts metadata reads rather than publishing stale confidence as an unknown success", async () => {
        const workspace = await source();
        const controller = new AbortController();
        const read = vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(() => controller.abort());
        try {
            await expect(inspectBackupProfile(workspace, POCKET_2_12_4.id, controller.signal)).rejects.toMatchObject({
                kind: "cancelled",
            });
        } finally {
            read.mockRestore();
        }
    });
});
