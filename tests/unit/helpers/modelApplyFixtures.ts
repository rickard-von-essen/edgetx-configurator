import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { captureWorkspace } from "../../../src/features/workspaces/workspace";
import { generateBackup } from "../../../src/features/backups/archive";
import { inspectBackup } from "../../../src/features/backups/inspection";
import { POCKET_2_12_4 } from "../../../src/domain/edgetx/profile";
import { pocketDefaultBytes } from "../../../src/domain/edgetx/pocketDefault";
import { replaceRadioChecksum } from "../../../src/domain/edgetx/checksum";
import { createModelNameExportBytes } from "../../../src/features/models/modelNameExport";
import { readBlobBytes } from "../../../src/services/storage/snapshot";
import { MemoryDevice, MemoryTarget } from "./recoveryStorage";

export const modelApplyProfileId = POCKET_2_12_4.id;
export const modelApplyFixtureBytes = (path: string) =>
    new Uint8Array(
        readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../fixtures/pocket-2.12.4/native", path)),
    );
export function namedApplyModel(name: string, slot = 7) {
    return new Blob([
        createModelNameExportBytes(modelApplyFixtureBytes("MODELS/model07.yml"), {
            filename: `model${String(slot).padStart(2, "0")}.yml`,
            profileId: modelApplyProfileId,
            name,
        }).bytes,
    ]);
}
export function applyRadio(change: (text: string) => string = (text) => text) {
    return new Blob([
        replaceRadioChecksum(
            new TextEncoder().encode(change(new TextDecoder().decode(modelApplyFixtureBytes("RADIO/radio.yml")))),
        ),
    ]);
}
export function targetApplyFiles(): Record<string, Blob> {
    return {
        "RADIO/radio.yml": applyRadio(),
        "MODELS/model07.yml": namedApplyModel("Trainer"),
        "MODELS/model59.yml": namedApplyModel("Target", 59),
        "MODELS/trainer.txt": new Blob(["Target checklist\r\n"]),
        "ASSETS/opaque.bin": new Blob([new Uint8Array([0, 255, 128])]),
    };
}
export function sourceApplyFiles(): Record<string, Blob> {
    return {
        "RADIO/radio.yml": applyRadio(),
        "MODELS/model07.yml": namedApplyModel("Restored"),
        "MODELS/model00.yml": new Blob([pocketDefaultBytes()]),
        "MODELS/restored.txt": new Blob(["Source checklist\n"]),
    };
}
export async function applyArchive(files: Record<string, Blob> = sourceApplyFiles()) {
    const device = new MemoryDevice(files);
    const workspace = await captureWorkspace({ kind: "directory", directory: device.directory("", "source") });
    const generated = await generateBackup(workspace, {
        scope: "full",
        filename: "source.zip",
        outsideSource: true,
        selectedProfileId: modelApplyProfileId,
    });
    const backup = await inspectBackup(generated.blob);
    const archive = new File([new Uint8Array(await readBlobBytes(generated.blob))], "source.zip");
    return { backup, archive, device };
}
export function applyTarget(files = targetApplyFiles()) {
    return new MemoryTarget(new MemoryDevice(files, ["EMPTY"]));
}
