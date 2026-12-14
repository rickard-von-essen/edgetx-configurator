import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import type { NativeDocument } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { readBlobBytes, checkCaptureCancellation } from "../../services/storage/snapshot";
import { sha256Blob } from "../../services/storage/digest";
import { createOfflineRecoveryStore, requireSyntheticModelTarget } from "../../services/storage/nativeRecovery";
import { qualifyPocketFiles } from "../companion/document";
import { inspectBackup, requireVerifiedBackup } from "../backups/inspection";
import type { VerifiedBackup } from "../backups/inspection";
import { WORKSPACE_LIMITS } from "../workspaces/workspace";
import type { RawWorkspace, WorkspaceEntry, WorkspaceFile } from "../workspaces/workspace";
import { captureFileTargetForReview, executeFilePlan, planFileOperations } from "../operations/operations";
import type { OperationReview, OperationTarget, ReviewedFilePlan } from "../operations/operations";
import { MODEL_LIFECYCLE_LIMITS, reviewModelRf, reviewModelRfConflicts } from "./modelLifecycle";
import { reviewModelNotes } from "./modelNotes";
import type { ModelNotesReview } from "./modelNotes";

export const MODEL_APPLY_RELEASE = Object.freeze({
    released: false,
    reason: "Public radio apply is disabled until R04 hardware qualification. Read-only review requests no write permission.",
});
export interface ApplyModelRow {
    readonly slot: number;
    readonly path: string;
    readonly name: string;
    readonly bytes: number;
    readonly sha256: string;
    readonly rf: readonly string[];
}
interface ApplyContext {
    readonly profileId: string;
    readonly activeSlot: number;
    readonly models: readonly ApplyModelRow[];
    readonly protectedSha256: string;
    readonly radioSha256: string;
    readonly hardwareIdentity: "unverified";
}
export interface ModelApplySource extends ApplyContext {
    readonly kind: "source";
}
export interface ModelApplyTarget extends ApplyContext {
    readonly kind: "target";
    readonly name: string;
    readonly baselineSha256: string;
    readonly protectedSettingsMatch: boolean;
}
interface QualifiedModel {
    readonly row: ApplyModelRow;
    readonly file: WorkspaceFile;
    readonly document: NativeDocument;
}
interface QualifiedContext {
    readonly backup: VerifiedBackup;
    readonly workspace: RawWorkspace;
    readonly models: ReadonlyMap<number, QualifiedModel>;
    readonly summary: ApplyContext;
}
const sources = new WeakMap<ModelApplySource, QualifiedContext>();
const targets = new WeakMap<
    ModelApplyTarget,
    { readonly context: QualifiedContext; readonly target: OperationTarget; readonly source: QualifiedContext }
>();
const encoder = new TextEncoder();
function modelPath(slot: number) {
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= MODEL_LIFECYCLE_LIMITS.slots)
        throw new Error("Select explicit Pocket model slots 0 through 59.");
    return `MODELS/model${String(slot).padStart(2, "0")}.yml`;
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
async function protectedContext(radio: NativeDocument) {
    const expectedCalibrations = ["LH", "LV", "RV", "RH", "P1"];
    const calibrationKeys = radio.childKeys(["calib"]);
    if (
        !calibrationKeys ||
        calibrationKeys.length !== expectedCalibrations.length ||
        expectedCalibrations.some((key) => !calibrationKeys.includes(key))
    )
        throw new Error(
            "Complete pinned Pocket calibration data is required; missing or unknown protected context is not guessed.",
        );
    for (const key of expectedCalibrations)
        for (const field of ["mid", "spanNeg", "spanPos"]) {
            const value = radio.scalarText(["calib", key, field]);
            if (value === undefined || !/^-?\d+$/u.test(value) || !Number.isSafeInteger(Number(value)))
                throw new Error(
                    "Calibration scalars must be complete and readable; no protected defaults are inferred.",
                );
        }
    if (
        radio.scalarText(["ownerRegistrationID"]) === undefined ||
        radio.scalarText(["potsConfig", "P1", "type"]) === undefined ||
        ["SA", "SB", "SC", "SD", "SE"].some((key) => radio.scalarText(["switchConfig", key, "type"]) === undefined)
    )
        throw new Error("Complete hardware-control and registration data is required for the protected-context guard.");
    const scalars = radio.readOnlyScalars(1000);
    if (scalars.length === 1000)
        throw new Error("Protected radio inspection exceeds its scalar bound; no truncated comparison.");
    const roots = [
        "calib",
        "ownerRegistrationID",
        "potsConfig",
        "switchConfig",
        "stickReverse",
        "txVoltageCalibration",
        "internalModule",
        "board",
    ];
    const fields = scalars
        .filter((item) => roots.includes(String(item.path[0])))
        .map((item) => ({ path: item.path.map(String), text: item.text }))
        .sort((a, b) =>
            JSON.stringify(a.path) < JSON.stringify(b.path)
                ? -1
                : JSON.stringify(a.path) > JSON.stringify(b.path)
                  ? 1
                  : 0,
        );
    const structure = roots.map((key) => ({
        key,
        children: radio.childKeys([key])?.map(String).sort() ?? null,
        scalar: radio.scalarText([key]) ?? null,
    }));
    return sha256Blob(new Blob([encoder.encode(JSON.stringify({ structure, fields }))]));
}
async function qualify(backup: VerifiedBackup, profileId: string, signal?: AbortSignal): Promise<QualifiedContext> {
    requireVerifiedBackup(backup);
    if (profileId !== POCKET_2_12_4.id)
        throw new Error("Explicit Pocket ELRS / EdgeTX v2.12.4 source and target context is required.");
    const workspace = backupWorkspace(backup);
    const issues = await qualifyPocketFiles(workspace, profileId, signal);
    if (issues.length) throw new Error(issues.join(" "));
    const radio = workspace.entries.find((entry) => entry.path === "RADIO/radio.yml");
    if (radio?.kind !== "file" || !radio.data) throw new Error("A complete saved RADIO/radio.yml is required.");
    const radioBytes = new Uint8Array(await readBlobBytes(radio.data, signal));
    const document = inspectNativeYaml(radioBytes, { profileId });
    const models = new Map<number, QualifiedModel>();
    for (const file of workspace.entries) {
        if (file.kind !== "file" || !/^MODELS\/model\d{2}\.yml$/u.test(file.path)) continue;
        const slot = Number(file.name.slice(5, 7));
        modelPath(slot);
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
    const summary: ApplyContext = Object.freeze({
        profileId,
        activeSlot: Number(active),
        models: Object.freeze([...models.values()].map((model) => model.row)),
        protectedSha256: await protectedContext(document),
        radioSha256: await sha256Blob(radio.data, signal),
        hardwareIdentity: "unverified",
    });
    checkCaptureCancellation(signal);
    return { backup, workspace, models, summary };
}
export async function qualifyModelApplySource(
    backup: VerifiedBackup,
    profileId: string,
    signal?: AbortSignal,
): Promise<ModelApplySource> {
    const context = await qualify(backup, profileId, signal);
    const result: ModelApplySource = Object.freeze({ ...context.summary, kind: "source" });
    sources.set(result, context);
    return result;
}
export async function reopenModelApplySource(
    backup: VerifiedBackup,
    archive: Blob,
    profileId: string,
    signal?: AbortSignal,
) {
    requireVerifiedBackup(backup);
    const reopened = await inspectBackup(archive, { signal });
    if (JSON.stringify(reopened.manifest) !== JSON.stringify(backup.manifest))
        throw new Error(
            "The retained source archive changed after inspection. Re-open and inspect it before model restore review.",
        );
    return qualifyModelApplySource(reopened, profileId, signal);
}
export async function inspectModelApplyTarget(
    source: ModelApplySource,
    target: OperationTarget,
    signal?: AbortSignal,
): Promise<ModelApplyTarget> {
    const selectedSource = sources.get(source);
    if (!selectedSource) throw new Error("Re-open and qualify a genuine inspected source backup first.");
    const captured = await captureFileTargetForReview(target, signal);
    const context = await qualify(captured.backup, source.profileId, signal);
    const result: ModelApplyTarget = Object.freeze({
        ...context.summary,
        kind: "target",
        name: target.name,
        baselineSha256: captured.sha256,
        protectedSettingsMatch: context.summary.protectedSha256 === selectedSource.summary.protectedSha256,
    });
    targets.set(result, { target, context, source: selectedSource });
    return result;
}
export interface ModelApplyAcknowledgements {
    readonly retainedBackup: boolean;
    readonly samePhysicalRadio: boolean;
    readonly rfReviewed: boolean;
    readonly notesReviewed: boolean;
    readonly writeConsent: boolean;
    readonly recoveryAccepted: boolean;
}
export interface ModelApplyChange {
    readonly slot: number;
    readonly path: string;
    readonly kind: "add" | "replace" | "delete" | "unchanged";
    readonly before: ApplyModelRow | null;
    readonly after: ApplyModelRow | null;
    readonly sourceNotes: ModelNotesReview | null;
    readonly targetNotes: ModelNotesReview;
}
export interface ModelApplyPlan {
    readonly id: string;
    readonly baselineSha256: string;
    readonly finalSha256: string;
    readonly activeSlot: number;
    readonly sourceRadioSha256: string;
    readonly targetRadioSha256: string;
    readonly protectedSha256: string;
    readonly changes: readonly ModelApplyChange[];
    readonly rfWarnings: readonly string[];
    readonly noOp: boolean;
    readonly hardwareIdentity: "unverified";
}
interface BoundApplyPlan {
    readonly core: ReviewedFilePlan;
    readonly target: OperationTarget;
    readonly source: QualifiedContext;
}
const plans = new WeakMap<ModelApplyPlan, BoundApplyPlan>();
export async function prepareModelApplyPlan(
    source: ModelApplySource,
    target: ModelApplyTarget,
    selection: { readonly sourceSlots: readonly number[]; readonly deleteTargetSlots: readonly number[] },
    acknowledgements: Pick<ModelApplyAcknowledgements, "retainedBackup" | "samePhysicalRadio">,
    signal?: AbortSignal,
): Promise<ModelApplyPlan> {
    const selectedSource = sources.get(source);
    const selectedTarget = targets.get(target);
    if (!selectedSource || !selectedTarget)
        throw new Error("Genuine qualified source/target contexts are required; copied flags are not trusted.");
    if (selectedTarget.source !== selectedSource)
        throw new Error("The source context changed after target review. Reinspect the target for this source backup.");
    if (!acknowledgements.retainedBackup || !acknowledgements.samePhysicalRadio)
        throw new Error(
            "Confirm the retained/re-opened backup and this same physical radio explicitly; fingerprints alone are not authentication.",
        );
    if (
        source.profileId !== target.profileId ||
        !target.protectedSettingsMatch ||
        source.protectedSha256 !== target.protectedSha256
    )
        throw new Error(
            "Protected calibration/hardware/registration context differs. Do not guess a same-unit restore or replace radio settings.",
        );
    const copied = Object.freeze([...selection.sourceSlots]);
    const deleted = Object.freeze([...selection.deleteTargetSlots]);
    if (!copied.length && !deleted.length)
        throw new Error("Explicitly select at least one source model or target-model deletion.");
    const seen = new Set<number>();
    for (const slot of [...copied, ...deleted]) {
        modelPath(slot);
        if (seen.has(slot))
            throw new Error(
                "Each explicit slot may appear only once; no swap, delete/replace or bulk-renumber shortcut.",
            );
        seen.add(slot);
    }
    for (const slot of copied)
        if (!selectedSource.models.has(slot)) throw new Error(`Source slot ${slot} is not in this qualified backup.`);
    for (const slot of deleted) {
        if (!selectedTarget.context.models.has(slot)) throw new Error(`Target slot ${slot} is not an existing model.`);
        if (slot === target.activeSlot)
            throw new Error(
                "Deleting the active model requires a protected radio active-reference update; blocked until R03.",
            );
    }
    const finalModels = new Map(selectedTarget.context.models);
    for (const slot of copied) finalModels.set(slot, selectedSource.models.get(slot)!);
    for (const slot of deleted) finalModels.delete(slot);
    if (!finalModels.size || finalModels.size > MODEL_LIFECYCLE_LIMITS.slots || !finalModels.has(target.activeSlot))
        throw new Error(
            "Final model membership must retain the active model within Pocket's 60 slots; no delete-all operation.",
        );
    const core = await planFileOperations(
        selectedSource.backup,
        selectedTarget.target,
        {
            files: copied.map(modelPath),
            deleteFiles: deleted.map(modelPath),
        },
        signal,
    );
    if (core.baselineSha256 !== target.baselineSha256)
        throw new Error(
            "The current target changed after context review. Reinspect the target before preparing a plan.",
        );
    const changes = [...copied, ...deleted].map((slot): ModelApplyChange => {
        const before = selectedTarget.context.models.get(slot)?.row ?? null;
        const after = copied.includes(slot) ? selectedSource.models.get(slot)!.row : null;
        return Object.freeze({
            slot,
            path: modelPath(slot),
            before,
            after,
            kind:
                after === null
                    ? "delete"
                    : before === null
                      ? "add"
                      : before.sha256 === after.sha256
                        ? "unchanged"
                        : "replace",
            sourceNotes: after ? reviewModelNotes(selectedSource.workspace, after.name, after.name) : null,
            targetNotes: reviewModelNotes(selectedTarget.context.workspace, before?.name ?? "", after?.name ?? ""),
        });
    });
    const result: ModelApplyPlan = Object.freeze({
        id: core.id,
        baselineSha256: core.baselineSha256,
        finalSha256: core.finalSha256,
        activeSlot: target.activeSlot,
        sourceRadioSha256: source.radioSha256,
        targetRadioSha256: target.radioSha256,
        protectedSha256: target.protectedSha256,
        changes: Object.freeze(changes),
        rfWarnings: reviewModelRfConflicts([...finalModels.values()].map((model) => model.row)),
        noOp: core.noOp,
        hardwareIdentity: "unverified",
    });
    checkCaptureCancellation(signal);
    plans.set(result, { core, target: selectedTarget.target, source: selectedSource });
    return result;
}
function reviewedPlan(plan: ModelApplyPlan, acknowledgements: ModelApplyAcknowledgements): BoundApplyPlan {
    const selected = plans.get(plan);
    if (!selected) throw new Error("A genuine prepared models-only plan is required.");
    if (
        !acknowledgements.retainedBackup ||
        !acknowledgements.samePhysicalRadio ||
        !acknowledgements.rfReviewed ||
        !acknowledgements.notesReviewed ||
        !acknowledgements.writeConsent ||
        !acknowledgements.recoveryAccepted
    )
        throw new Error(
            "Retained backup, same-radio, RF/notes, write-consent and independent recovery review are all required.",
        );
    return selected;
}
async function executeBoundModelPlan(bound: BoundApplyPlan, parent: unknown, review: OperationReview) {
    return executeFilePlan(
        bound.core,
        (target, id, signal) => createOfflineRecoveryStore(target, parent, id, signal),
        review,
    );
}
export async function executeModelApply(
    plan: ModelApplyPlan,
    parent: unknown,
    acknowledgements: ModelApplyAcknowledgements,
    review: OperationReview,
) {
    if (!MODEL_APPLY_RELEASE.released) throw new Error(MODEL_APPLY_RELEASE.reason);
    return executeBoundModelPlan(reviewedPlan(plan, acknowledgements), parent, review);
}
export async function executeSyntheticModelApply(
    plan: ModelApplyPlan,
    parent: unknown,
    acknowledgements: ModelApplyAcknowledgements,
    review: OperationReview,
) {
    const bound = reviewedPlan(plan, acknowledgements);
    await requireSyntheticModelTarget(bound.target, parent, review.signal);
    return executeBoundModelPlan(bound, parent, review);
}
