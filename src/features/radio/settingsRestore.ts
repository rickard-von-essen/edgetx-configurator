import { inspectBackup, requireVerifiedBackup } from "../backups/inspection";
import type { VerifiedBackup } from "../backups/inspection";
import { qualifyPocketRestoreBackup } from "../backups/pocketRestoreContext";
import type { PocketRestoreSummary, QualifiedPocketRestoreContext } from "../backups/pocketRestoreContext";
import { captureFileTargetForReview, executeFilePlan, planRadioSettingsOperations } from "../operations/operations";
import type { OperationReview, OperationTarget, ReviewedFilePlan } from "../operations/operations";
import { createOfflineRecoveryStore, requireSyntheticSettingsTarget } from "../../services/storage/nativeRecovery";
import { checkCaptureCancellation } from "../../services/storage/snapshot";
import { reviewModelRfConflicts } from "../models/modelLifecycle";

export const RADIO_SETTINGS_RELEASE = Object.freeze({
    released: false,
    reason: "Public radio-settings apply is disabled until R04 hardware qualification. Review requests no write permission.",
});
export interface RadioSettingsSource extends PocketRestoreSummary {
    readonly speakerVolume: number | null;
}
export interface RadioSettingsTarget extends RadioSettingsSource {
    readonly name: string;
    readonly baselineSha256: string;
    readonly protectedSettingsMatch: boolean;
}
export interface RadioSettingsSelection {
    readonly restoreSpeakerVolume: boolean;
    readonly activeSlot: number | null;
}
export interface RadioSettingsAcknowledgements {
    readonly retainedBackup: boolean;
    readonly samePhysicalRadio: boolean;
    readonly settingsReviewed: boolean;
    readonly rfReviewed: boolean;
    readonly writeConsent: boolean;
    readonly recoveryAccepted: boolean;
}
export interface RadioSettingsChange {
    readonly field: "speakerVolume" | "currModel";
    readonly before: number;
    readonly after: number;
}
export interface RadioSettingsPlan {
    readonly id: string;
    readonly changes: readonly RadioSettingsChange[];
    readonly activeSlot: number;
    readonly baselineSha256: string;
    readonly finalSha256: string;
    readonly sourceRadioSha256: string;
    readonly targetRadioSha256: string;
    readonly candidateRadioSha256: string;
    readonly protectedSha256: string;
    readonly rfWarnings: readonly string[];
    readonly noOp: boolean;
    readonly hardwareIdentity: "unverified";
}
const sources = new WeakMap<RadioSettingsSource, QualifiedPocketRestoreContext>();
const targets = new WeakMap<
    RadioSettingsTarget,
    {
        readonly source: QualifiedPocketRestoreContext;
        readonly context: QualifiedPocketRestoreContext;
        readonly target: OperationTarget;
    }
>();
const plans = new WeakMap<RadioSettingsPlan, { readonly core: ReviewedFilePlan; readonly target: OperationTarget }>();

function summary(context: QualifiedPocketRestoreContext): RadioSettingsSource {
    const field =
        context.radio.scalarText(["speakerVolume"]) === undefined ? null : context.radio.field(["speakerVolume"]);
    if (field && field.kind !== "integer") throw new Error("The existing speaker volume is not a qualified integer.");
    return Object.freeze({
        ...context.summary,
        speakerVolume: field?.kind === "integer" ? field.value : null,
    });
}
export async function reopenRadioSettingsSource(
    backup: VerifiedBackup,
    archive: Blob,
    profileId: string,
    signal?: AbortSignal,
): Promise<RadioSettingsSource> {
    requireVerifiedBackup(backup);
    const reopened = await inspectBackup(archive, { signal });
    if (JSON.stringify(reopened.manifest) !== JSON.stringify(backup.manifest))
        throw new Error("The retained source archive changed after inspection. Reinspect it before settings restore.");
    const context = await qualifyPocketRestoreBackup(reopened, profileId, signal);
    const result = summary(context);
    sources.set(result, context);
    return result;
}
export async function inspectRadioSettingsTarget(
    source: RadioSettingsSource,
    target: OperationTarget,
    signal?: AbortSignal,
): Promise<RadioSettingsTarget> {
    const selectedSource = sources.get(source);
    if (!selectedSource) throw new Error("Reopen and qualify a genuine retained settings source first.");
    const captured = await captureFileTargetForReview(target, signal);
    const context = await qualifyPocketRestoreBackup(captured.backup, source.profileId, signal);
    const result: RadioSettingsTarget = Object.freeze({
        ...summary(context),
        name: target.name,
        baselineSha256: captured.sha256,
        protectedSettingsMatch: context.summary.protectedSha256 === selectedSource.summary.protectedSha256,
    });
    targets.set(result, { source: selectedSource, context, target });
    return result;
}
export async function prepareRadioSettingsRestore(
    source: RadioSettingsSource,
    target: RadioSettingsTarget,
    selection: RadioSettingsSelection,
    acknowledgements: Pick<RadioSettingsAcknowledgements, "retainedBackup" | "samePhysicalRadio">,
    signal?: AbortSignal,
): Promise<RadioSettingsPlan> {
    const selectedSource = sources.get(source);
    const selectedTarget = targets.get(target);
    if (!selectedSource || !selectedTarget)
        throw new Error(
            "Genuine qualified settings source/target contexts are required; copied flags are not trusted.",
        );
    if (selectedTarget.source !== selectedSource)
        throw new Error("The settings source changed after target review. Reinspect the target for this source.");
    if (!acknowledgements.retainedBackup || !acknowledgements.samePhysicalRadio)
        throw new Error("Confirm the retained/reopened backup and this same physical radio explicitly.");
    if (!target.protectedSettingsMatch || source.protectedSha256 !== target.protectedSha256)
        throw new Error("Protected calibration/hardware/registration context differs; settings restore is blocked.");
    const core = await planRadioSettingsOperations(
        selectedSource.backup,
        selectedTarget.target,
        source.profileId,
        { ...selection },
        target.baselineSha256,
        signal,
    );
    const changes: RadioSettingsChange[] = [];
    if (selection.restoreSpeakerVolume) {
        if (source.speakerVolume === null || target.speakerVolume === null)
            throw new Error("Only an existing qualified source and target speaker volume can be restored.");
        changes.push(
            Object.freeze({ field: "speakerVolume", before: target.speakerVolume, after: source.speakerVolume }),
        );
    }
    if (selection.activeSlot !== null)
        changes.push(Object.freeze({ field: "currModel", before: target.activeSlot, after: selection.activeSlot }));
    const activeSlot = selection.activeSlot ?? target.activeSlot;
    const active = selectedTarget.context.models.get(activeSlot)!;
    const result: RadioSettingsPlan = Object.freeze({
        id: core.id,
        changes: Object.freeze(changes),
        activeSlot,
        baselineSha256: core.baselineSha256,
        finalSha256: core.finalSha256,
        sourceRadioSha256: source.radioSha256,
        targetRadioSha256: target.radioSha256,
        candidateRadioSha256: core.operations[0]?.after?.sha256 ?? target.radioSha256,
        protectedSha256: target.protectedSha256,
        rfWarnings: Object.freeze([
            `Selected existing target slot ${activeSlot}: ${active.row.name}. No model or RF/receiver ID is copied or rebound.`,
            ...active.row.rf,
            ...reviewModelRfConflicts(target.models),
        ]),
        noOp: core.noOp,
        hardwareIdentity: "unverified",
    });
    checkCaptureCancellation(signal);
    plans.set(result, { core, target: selectedTarget.target });
    return result;
}
function reviewedPlan(plan: RadioSettingsPlan, acknowledgements: RadioSettingsAcknowledgements) {
    const bound = plans.get(plan);
    if (!bound) throw new Error("A genuine prepared radio-settings plan is required.");
    if (
        !acknowledgements.retainedBackup ||
        !acknowledgements.samePhysicalRadio ||
        !acknowledgements.settingsReviewed ||
        !acknowledgements.rfReviewed ||
        !acknowledgements.writeConsent ||
        !acknowledgements.recoveryAccepted
    )
        throw new Error(
            "Retained backup, same-unit, settings/RF, write-consent and independent recovery review are required.",
        );
    return bound;
}
async function executeBoundSettingsPlan(
    bound: { readonly core: ReviewedFilePlan; readonly target: OperationTarget },
    parent: unknown,
    review: OperationReview,
) {
    return executeFilePlan(
        bound.core,
        (target, id, signal) => createOfflineRecoveryStore(target, parent, id, signal),
        review,
    );
}
export async function executeRadioSettingsRestore(
    plan: RadioSettingsPlan,
    parent: unknown,
    acknowledgements: RadioSettingsAcknowledgements,
    review: OperationReview,
) {
    if (!RADIO_SETTINGS_RELEASE.released) throw new Error(RADIO_SETTINGS_RELEASE.reason);
    return executeBoundSettingsPlan(reviewedPlan(plan, acknowledgements), parent, review);
}
export async function executeSyntheticRadioSettingsRestore(
    plan: RadioSettingsPlan,
    parent: unknown,
    acknowledgements: RadioSettingsAcknowledgements,
    review: OperationReview,
) {
    const bound = reviewedPlan(plan, acknowledgements);
    await requireSyntheticSettingsTarget(bound.target, parent, review.signal);
    return executeBoundSettingsPlan(bound, parent, review);
}
