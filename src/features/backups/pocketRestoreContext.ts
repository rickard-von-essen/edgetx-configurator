import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import type { NativeDocument } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { protectedRadioContext } from "../../domain/edgetx/radioSettings";
import { readBlobBytes, checkCaptureCancellation } from "../../services/storage/snapshot";
import { sha256Blob } from "../../services/storage/digest";
import { qualifyPocketFiles } from "../companion/document";
import { reviewModelRf } from "../models/modelLifecycle";
import { requireVerifiedBackup } from "./inspection";
import type { VerifiedBackup } from "./inspection";
import { WORKSPACE_LIMITS } from "../workspaces/workspace";
import type { RawWorkspace, WorkspaceEntry, WorkspaceFile } from "../workspaces/workspace";

export interface ApplyModelRow {
    readonly slot: number;
    readonly path: string;
    readonly name: string;
    readonly bytes: number;
    readonly sha256: string;
    readonly rf: readonly string[];
}
export interface PocketRestoreSummary {
    readonly profileId: string;
    readonly activeSlot: number;
    readonly models: readonly ApplyModelRow[];
    readonly protectedSha256: string;
    readonly radioSha256: string;
    readonly hardwareIdentity: "unverified";
}
interface QualifiedModel {
    readonly row: ApplyModelRow;
    readonly file: WorkspaceFile;
    readonly document: NativeDocument;
}
export interface QualifiedPocketRestoreContext {
    readonly backup: VerifiedBackup;
    readonly workspace: RawWorkspace;
    readonly models: ReadonlyMap<number, QualifiedModel>;
    readonly radio: NativeDocument;
    readonly summary: PocketRestoreSummary;
}

function backupWorkspace(backup: VerifiedBackup): RawWorkspace {
    requireVerifiedBackup(backup);
    const entries: WorkspaceEntry[] = backup.entries.map(({ entry, data }, id) => {
        const base = {
            id,
            path: entry.path,
            name: entry.path.slice(entry.path.lastIndexOf("/") + 1),
            diagnostics: Object.freeze([]),
        };
        return Object.freeze(
            entry.kind === "directory"
                ? { ...base, kind: "directory" as const }
                : {
                      ...base,
                      kind: "file" as const,
                      size: entry.size,
                      data,
                      type: "",
                      lastModified: entry.lastModified,
                  },
        );
    });
    return Object.freeze({
        source: Object.freeze({
            kind: "directory",
            name: backup.manifest.source.name,
            readOnly: true,
            radioIdentity: "unverified",
        }),
        startedAt: backup.manifest.source.captureStartedAt,
        finishedAt: backup.manifest.source.captureFinishedAt,
        contentValidation: "not-run",
        status: "complete",
        limits: WORKSPACE_LIMITS,
        entries: Object.freeze(entries),
        diagnostics: Object.freeze([]),
        capturedBytes: backup.manifest.payloadBytes,
        capturedFiles: entries.filter((entry) => entry.kind === "file").length,
        issueCount: 0,
    });
}

export async function qualifyPocketRestoreBackup(
    backup: VerifiedBackup,
    profileId: string,
    signal?: AbortSignal,
): Promise<QualifiedPocketRestoreContext> {
    requireVerifiedBackup(backup);
    if (profileId !== POCKET_2_12_4.id)
        throw new Error("Explicit Pocket ELRS / EdgeTX v2.12.4 source and target context is required.");
    const workspace = backupWorkspace(backup);
    const issues = await qualifyPocketFiles(workspace, profileId, signal);
    if (issues.length) throw new Error(issues.join(" "));
    const radio = workspace.entries.find((entry) => entry.path === "RADIO/radio.yml");
    if (radio?.kind !== "file" || !radio.data) throw new Error("A complete saved RADIO/radio.yml is required.");
    const document = inspectNativeYaml(new Uint8Array(await readBlobBytes(radio.data, signal)), { profileId });
    const models = new Map<number, QualifiedModel>();
    for (const file of workspace.entries) {
        if (file.kind !== "file" || !/^MODELS\/model\d{2}\.yml$/u.test(file.path)) continue;
        const slot = Number(file.name.slice(5, 7));
        if (slot >= POCKET_2_12_4.modelSlots) throw new Error("Select explicit Pocket model slots 0 through 59.");
        if (!file.data) throw new Error(`Missing captured model bytes: ${file.path}.`);
        const document = inspectNativeYaml(new Uint8Array(await readBlobBytes(file.data, signal)), { profileId });
        const row = Object.freeze({
            slot,
            path: file.path,
            name: document.scalarText(["header", "name"])!,
            bytes: file.data.size,
            sha256: await sha256Blob(file.data, signal),
            rf: reviewModelRf(document),
        });
        models.set(slot, { file, document, row });
    }
    const active = document.scalarText(["currModel"]);
    if (active === undefined || !/^(0|[1-9]\d*)$/u.test(active) || !models.has(Number(active)))
        throw new Error(
            "The saved numeric active model must name an existing Pocket slot; no repair or filename-based identity is inferred.",
        );
    const summary: PocketRestoreSummary = Object.freeze({
        profileId,
        activeSlot: Number(active),
        models: Object.freeze([...models.values()].map((model) => model.row)),
        protectedSha256: await protectedRadioContext(document),
        radioSha256: await sha256Blob(radio.data, signal),
        hardwareIdentity: "unverified",
    });
    checkCaptureCancellation(signal);
    return { backup, workspace, models, radio: document, summary };
}
