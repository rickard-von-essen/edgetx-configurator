import { BACKUP_LIMITS, generateBackup, validateBackupPath } from "../backups/archive";
import type { BackupManifestEntry } from "../backups/archive";
import { inspectBackup, requireVerifiedBackup } from "../backups/inspection";
import type { VerifiedBackup } from "../backups/inspection";
import { validateRestorePath, validateRestorePayload } from "../backups/extraction";
import { portableName } from "../backups/inventory";
import type { RawWorkspace } from "../workspaces/workspace";
import { checkCaptureCancellation, readBlobBytes } from "../../services/storage/snapshot";
import { sha256Blob } from "../../services/storage/digest";
import { parseBoundedJson } from "../../services/storage/boundedJson";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { pocketRadioSettingsCandidate } from "../../domain/edgetx/radioSettings";
import type { PocketRadioSettingsEdits } from "../../domain/edgetx/radioSettings";
import { qualifyPocketRestoreBackup } from "../backups/pocketRestoreContext";

export const RECOVERY_LIMITS = Object.freeze({
    operations: 2 * BACKUP_LIMITS.maxEntries,
    metadataBytes: BACKUP_LIMITS.maxManifestBytes,
    eventBytes: 16 * 1024,
    events: 8 * BACKUP_LIMITS.maxEntries + 8,
    journalBytes: BACKUP_LIMITS.maxManifestBytes,
    sessions: BACKUP_LIMITS.maxEntries,
});
export interface FileFingerprint {
    readonly size: number;
    readonly sha256: string;
}
export interface FileOperation {
    readonly kind: "add" | "change" | "delete";
    readonly path: string;
    readonly before: FileFingerprint | null;
    readonly after: FileFingerprint | null;
    readonly payloadName: string | null;
}
export interface OperationTarget {
    readonly name: string;
    capture(signal?: AbortSignal): Promise<RawWorkspace>;
    readFile(path: string, signal?: AbortSignal): Promise<Blob | null>;
    applyFile(operation: FileOperation, payload: Blob | null, signal?: AbortSignal): Promise<void>;
    exclusive<T>(action: () => Promise<T>): Promise<T>;
}
export interface RecoveryCheckpoint {
    readonly planSha256: string;
    readonly sequence: number;
    readonly sha256: string | null;
    readonly journalBytes: number;
}
export interface RecoveryStore {
    readonly location: string;
    retainArtifact(name: string, blob: Blob, signal?: AbortSignal): Promise<void>;
    readArtifact(name: string, maximum: number, signal?: AbortSignal): Promise<Blob>;
    listArtifacts(signal?: AbortSignal): Promise<readonly string[]>;
    anchorPlan(sha256: string, signal?: AbortSignal): Promise<void>;
    checkpoint(signal?: AbortSignal): Promise<RecoveryCheckpoint>;
    appendEvent(blob: Blob, expected: RecoveryCheckpoint, signal?: AbortSignal): Promise<void>;
    assertTarget(target: OperationTarget, signal?: AbortSignal): Promise<void>;
}
export type RecoveryStoreFactory = (
    target: OperationTarget,
    id: string,
    signal?: AbortSignal,
) => Promise<RecoveryStore>;
interface BasePlanMetadata {
    readonly format: "edgetx-file-recovery";
    readonly id: string;
    readonly targetName: string;
    readonly originalBackupSha256: string;
    readonly baselineSha256: string;
    readonly finalSha256: string;
    readonly operations: readonly FileOperation[];
}
interface RadioSettingsPolicy extends PocketRadioSettingsEdits {
    readonly profileId: string;
}
type PlanMetadata = BasePlanMetadata &
    (
        | { readonly version: 1; readonly radioSettings?: never }
        | { readonly version: 2; readonly radioSettings: RadioSettingsPolicy }
    );
export interface ReviewedFilePlan {
    readonly id: string;
    readonly targetName: string;
    readonly operations: readonly FileOperation[];
    readonly baselineSha256: string;
    readonly finalSha256: string;
    readonly noOp: boolean;
    readonly hardwareIdentity: "unverified";
}
interface PlanSource {
    readonly target: OperationTarget;
    readonly original: VerifiedBackup;
    readonly originalBlob: Blob;
    readonly payloads: ReadonlyMap<string, Blob>;
    readonly metadata: PlanMetadata;
}
const plans = new WeakMap<ReviewedFilePlan, PlanSource>();
let admitted = false;
async function exclusive<T>(target: OperationTarget, action: () => Promise<T>) {
    if (admitted) throw new Error("Another operation or plan capture is in progress.");
    admitted = true;
    try {
        return await target.exclusive(action);
    } finally {
        admitted = false;
    }
}
const encoder = new TextEncoder();
const hashPattern = /^[0-9a-f]{64}$/u;
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
export const recoveryPayloadName = (index: number) => `payload-${String(index).padStart(5, "0")}.bin`;
export const recoveryEventName = (sequence: number) => `journal-${String(sequence).padStart(6, "0")}.json`;
const fingerprint = (entry: Extract<BackupManifestEntry, { kind: "file" }>): FileFingerprint =>
    Object.freeze({ size: entry.size, sha256: entry.sha256 });
const equal = (a: FileFingerprint | null, b: FileFingerprint | null) =>
    a === null || b === null ? a === b : a.size === b.size && a.sha256 === b.sha256;
function fileInventory(backup: VerifiedBackup) {
    return new Map(
        backup.manifest.entries.map((entry) => [entry.path, entry.kind === "file" ? fingerprint(entry) : null]),
    );
}
async function inventoryHash(inventory: ReadonlyMap<string, FileFingerprint | null>) {
    const items = [...inventory].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return sha256Blob(new Blob([encoder.encode(JSON.stringify(items))]));
}
function applyImage(inventory: Map<string, FileFingerprint | null>, operation: FileOperation) {
    if (operation.after === null) inventory.delete(operation.path);
    else inventory.set(operation.path, operation.after);
}
function beforeImage(inventory: ReadonlyMap<string, FileFingerprint | null>, path: string) {
    if (inventory.has(path) && inventory.get(path) === null)
        throw new Error(`A directory cannot be a file operation: ${path}.`);
    return inventory.get(path) ?? null;
}
function changedPaths(a: ReadonlyMap<string, FileFingerprint | null>, b: ReadonlyMap<string, FileFingerprint | null>) {
    return Object.freeze(
        [...new Set([...a.keys(), ...b.keys()])].filter(
            (path) => a.has(path) !== b.has(path) || !equal(a.get(path) ?? null, b.get(path) ?? null),
        ),
    );
}
function project(inventory: ReadonlyMap<string, FileFingerprint | null>, operations: readonly FileOperation[]) {
    const expected = new Map(inventory);
    const aliases = new Map([...inventory.keys()].map((path) => [portableName(path), path]));
    for (const operation of operations) {
        if (!equal(beforeImage(inventory, operation.path), operation.before))
            throw new Error("Operation baseline differs from the original inventory.");
        if (aliases.has(portableName(operation.path)) && aliases.get(portableName(operation.path)) !== operation.path)
            throw new Error("Operation aliases an existing target path.");
        const parent = operation.path.slice(0, operation.path.lastIndexOf("/"));
        if (operation.path.includes("/") && (!inventory.has(parent) || inventory.get(parent) !== null))
            throw new Error("An existing parent directory is required for each file operation.");
        applyImage(expected, operation);
    }
    if (
        expected.size > BACKUP_LIMITS.maxEntries ||
        [...expected.values()].reduce((sum, entry) => sum + (entry?.size ?? 0), 0) > BACKUP_LIMITS.maxTotalBytes
    )
        throw new Error("Final target inventory exceeds backup limits.");
    return expected;
}
function checkedOperationPath(path: string) {
    if (typeof path !== "string") throw new Error("An explicit file path is required.");
    validateBackupPath(path, BACKUP_LIMITS);
    validateRestorePath(path);
    if (portableName(path).split("/")[0] === "radio")
        throw new Error("RADIO mutations are protected and excluded from this unreleased file engine.");
}
async function capturedBackup(target: OperationTarget, signal?: AbortSignal) {
    const workspace = await target.capture(signal);
    checkCaptureCancellation(signal);
    if (workspace.status !== "complete") {
        const issue = workspace.diagnostics[0];
        throw Object.assign(
            new Error(
                `Target capture is incomplete (${workspace.issueCount} issues). ${issue?.message ?? "No complete target bytes are available."}`,
            ),
            { stage: "capture-target", path: issue?.path ?? "" },
        );
    }
    const result = await generateBackup(workspace, {
        scope: "full",
        filename: `r01-snapshot-${crypto.randomUUID()}.zip`,
        outsideSource: true,
        signal,
    });
    const verified = await inspectBackup(result.blob, { signal });
    validateRestorePayload(verified);
    return { blob: result.blob, verified };
}
export async function captureFileTargetForReview(target: OperationTarget, signal?: AbortSignal) {
    return exclusive(target, async () => {
        const captured = await capturedBackup(target, signal);
        const sha256 = await inventoryHash(fileInventory(captured.verified));
        checkCaptureCancellation(signal);
        return Object.freeze({ backup: captured.verified, sha256 });
    });
}

async function finishFilePlan(
    target: OperationTarget,
    original: Awaited<ReturnType<typeof capturedBackup>>,
    operations: readonly FileOperation[],
    payloads: ReadonlyMap<string, Blob>,
    signal?: AbortSignal,
    radioSettings?: RadioSettingsPolicy,
): Promise<ReviewedFilePlan> {
    const inventory = fileInventory(original.verified);
    const expected = project(inventory, operations);
    const id = crypto.randomUUID();
    const metadata: PlanMetadata = Object.freeze({
        format: "edgetx-file-recovery",
        ...(radioSettings ? { version: 2 as const, radioSettings } : { version: 1 as const }),
        id,
        targetName: target.name,
        originalBackupSha256: await sha256Blob(original.blob, signal),
        baselineSha256: await inventoryHash(inventory),
        finalSha256: await inventoryHash(expected),
        operations: Object.freeze([...operations]),
    });
    const encoded = new Blob([encoder.encode(JSON.stringify(metadata))]);
    if (encoded.size > RECOVERY_LIMITS.metadataBytes) throw new Error("Recovery metadata limit exceeded.");
    const largestStep = encoder.encode(
        JSON.stringify({
            sequence: RECOVERY_LIMITS.events - 1,
            previousSha256: "f".repeat(64),
            kind: "verified",
            index: RECOVERY_LIMITS.operations - 1,
            detail: null,
        }),
    ).length;
    if (
        2 * operations.length + 3 >= RECOVERY_LIMITS.events ||
        (2 * operations.length + 3) * largestStep + RECOVERY_LIMITS.eventBytes > RECOVERY_LIMITS.journalBytes
    )
        throw new Error("The planned operation journal exceeds its known retention budget.");
    checkCaptureCancellation(signal);
    const plan: ReviewedFilePlan = Object.freeze({
        id,
        targetName: target.name,
        operations: metadata.operations,
        baselineSha256: metadata.baselineSha256,
        finalSha256: metadata.finalSha256,
        noOp: operations.length === 0,
        hardwareIdentity: "unverified",
    });
    plans.set(plan, { target, original: original.verified, originalBlob: original.blob, metadata, payloads });
    return plan;
}

export async function planFileOperations(
    source: VerifiedBackup,
    target: OperationTarget,
    request: { readonly files: readonly string[]; readonly deleteFiles: readonly string[] },
    signal?: AbortSignal,
): Promise<ReviewedFilePlan> {
    requireVerifiedBackup(source);
    validateRestorePayload(source);
    const selected = Object.freeze([...request.files]);
    const deleted = Object.freeze([...request.deleteFiles]);
    if (selected.length + deleted.length > RECOVERY_LIMITS.operations)
        throw new Error("Operation count limit exceeded.");
    const seen = new Set<string>();
    for (const path of [...selected, ...deleted]) {
        checkedOperationPath(path);
        const key = portableName(path);
        if (seen.has(key)) throw new Error("Duplicate/case/Unicode operation paths are not allowed.");
        seen.add(key);
    }
    return exclusive(target, async () => {
        checkCaptureCancellation(signal);
        const original = await capturedBackup(target, signal);
        const inventory = fileInventory(original.verified);
        const aliases = new Map([...inventory.keys()].map((path) => [portableName(path), path]));
        const operations: FileOperation[] = [];
        const payloads = new Map<string, Blob>();
        for (const path of selected) {
            const item = source.entries.find((item) => item.entry.path === path);
            if (item?.entry.kind !== "file" || !item.data) throw new Error(`Select a verified source file: ${path}.`);
            if (aliases.has(portableName(path)) && aliases.get(portableName(path)) !== path)
                throw new Error(`Target case/Unicode alias blocks replacement: ${path}.`);
            const parent = path.slice(0, path.lastIndexOf("/"));
            if (path.includes("/") && (!inventory.has(parent) || inventory.get(parent) !== null))
                throw new Error(`The existing target parent directory is required: ${path}.`);
            const before = beforeImage(inventory, path);
            const after = fingerprint(item.entry);
            if (equal(before, after)) continue;
            const payloadName = recoveryPayloadName(operations.length);
            const operation = Object.freeze({
                kind: before ? ("change" as const) : ("add" as const),
                path,
                before,
                after,
                payloadName,
            });
            operations.push(operation);
            payloads.set(payloadName, item.data);
        }
        for (const path of deleted) {
            const before = beforeImage(inventory, path);
            if (!before) throw new Error(`Deletion requires an explicit existing file: ${path}.`);
            const operation = Object.freeze({ kind: "delete" as const, path, before, after: null, payloadName: null });
            operations.push(operation);
        }
        return finishFilePlan(target, original, operations, payloads, signal);
    });
}

export async function planRadioSettingsOperations(
    source: VerifiedBackup,
    target: OperationTarget,
    profileId: string,
    request: { readonly restoreSpeakerVolume: boolean; readonly activeSlot: number | null },
    expectedBaselineSha256: string,
    signal?: AbortSignal,
): Promise<ReviewedFilePlan> {
    const selectedSource = await qualifyPocketRestoreBackup(source, profileId, signal);
    if (
        Object.keys(request).length !== 2 ||
        !Object.hasOwn(request, "restoreSpeakerVolume") ||
        !Object.hasOwn(request, "activeSlot") ||
        typeof request.restoreSpeakerVolume !== "boolean" ||
        (!request.restoreSpeakerVolume && request.activeSlot === null)
    )
        throw new Error("Select source speaker volume or an explicit existing target active slot.");
    const volume = request.restoreSpeakerVolume ? selectedSource.radio.field(["speakerVolume"]) : null;
    if (volume && volume.kind !== "integer") throw new Error("The source speaker volume is not a qualified integer.");
    const policy: RadioSettingsPolicy = Object.freeze({
        profileId,
        speakerVolume: volume?.kind === "integer" ? volume.value : null,
        activeSlot: request.activeSlot,
    });
    return exclusive(target, async () => {
        const original = await capturedBackup(target, signal);
        const inventory = fileInventory(original.verified);
        if ((await inventoryHash(inventory)) !== expectedBaselineSha256)
            throw new Error("The current target changed after settings review. Reinspect it before preparing a plan.");
        const context = await qualifyPocketRestoreBackup(original.verified, profileId, signal);
        if (context.summary.protectedSha256 !== selectedSource.summary.protectedSha256)
            throw new Error(
                "Protected calibration/hardware/registration context differs; settings restore is blocked.",
            );
        if (policy.activeSlot !== null && !context.models.has(policy.activeSlot))
            throw new Error("Select an existing target active-model slot; no model is copied or membership repaired.");
        const payload = new Blob([pocketRadioSettingsCandidate(context.radio.originalBytes(), profileId, policy)]);
        const path = "RADIO/radio.yml";
        const before = beforeImage(inventory, path);
        if (!before) throw new Error("Settings restore requires an existing qualified target radio file.");
        const after = Object.freeze({ size: payload.size, sha256: await sha256Blob(payload, signal) });
        const operations: FileOperation[] = equal(before, after)
            ? []
            : [Object.freeze({ kind: "change", path, before, after, payloadName: recoveryPayloadName(0) })];
        const payloads = new Map(operations.length ? [[recoveryPayloadName(0), payload]] : []);
        return finishFilePlan(target, original, operations, payloads, signal, policy);
    });
}

type EventKind = "prepared" | "intent" | "verified" | "failed" | "cancelled" | "resuming" | "complete";
interface RecoveryEvent {
    readonly sequence: number;
    readonly previousSha256: string | null;
    readonly kind: EventKind;
    readonly index: number | null;
    readonly detail: OperationFailure | null;
}
export interface OperationFailure {
    readonly stage: string;
    readonly path: string;
    readonly message: string;
}
export interface OperationRow {
    readonly path: string;
    readonly kind: FileOperation["kind"];
    state: "pending" | "intent-retained" | "mutation-attempted" | "verified";
}
export interface OperationReport {
    readonly id: string;
    readonly targetName: string;
    readonly entries: readonly OperationRow[];
    outcome: "verified" | "no-op" | "failed" | "cancelled";
    originalBackupRetained: boolean;
    recoveryLocation?: string;
    lastRetainedSequence: number;
    mutationPossible: boolean;
    failure?: OperationFailure;
    journalFailure?: string;
    abortFailure?: string;
    unexpectedChanges?: readonly string[];
}
export interface OperationReview {
    readonly reviewed: boolean;
    readonly signal?: AbortSignal;
    readonly onProgress?: (report: OperationReport) => void;
}
function failureMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}
function makeReport(metadata: PlanMetadata): OperationReport {
    return {
        id: metadata.id,
        targetName: metadata.targetName,
        entries: metadata.operations.map((operation) => ({
            path: operation.path,
            kind: operation.kind,
            state: "pending",
        })),
        outcome: "failed",
        originalBackupRetained: false,
        lastRetainedSequence: -1,
        mutationPossible: false,
    };
}
async function retained(store: RecoveryStore, name: string, blob: Blob, maximum: number, signal?: AbortSignal) {
    if (blob.size > maximum) throw new Error(`Recovery artifact exceeds its limit: ${name}.`);
    await store.retainArtifact(name, blob, signal);
    const readback = await store.readArtifact(name, maximum, signal);
    if (readback.size !== blob.size || (await sha256Blob(readback, signal)) !== (await sha256Blob(blob, signal)))
        throw new Error(`Recovery artifact readback mismatch: ${name}.`);
}
function sameCheckpoint(a: RecoveryCheckpoint, b: RecoveryCheckpoint) {
    return (
        a.planSha256 === b.planSha256 &&
        a.sequence === b.sequence &&
        a.sha256 === b.sha256 &&
        a.journalBytes === b.journalBytes
    );
}
async function append(
    store: RecoveryStore,
    checkpoint: RecoveryCheckpoint,
    kind: EventKind,
    index: number | null = null,
    detail: OperationFailure | null = null,
    signal?: AbortSignal,
) {
    const event: RecoveryEvent = {
        sequence: checkpoint.sequence + 1,
        previousSha256: checkpoint.sha256,
        kind,
        index,
        detail,
    };
    inspectRecoveryEvent(event);
    const blob = new Blob([encoder.encode(JSON.stringify(event))]);
    if (
        event.sequence >= RECOVERY_LIMITS.events ||
        blob.size > RECOVERY_LIMITS.eventBytes ||
        checkpoint.journalBytes + blob.size > RECOVERY_LIMITS.journalBytes
    )
        throw new Error("Recovery journal limit exceeded.");
    await store.appendEvent(blob, checkpoint, signal);
    const expected: RecoveryCheckpoint = {
        ...checkpoint,
        sequence: event.sequence,
        sha256: await sha256Blob(blob, signal),
        journalBytes: checkpoint.journalBytes + blob.size,
    };
    const actual = await store.checkpoint(signal);
    const returned = await store.readArtifact(recoveryEventName(event.sequence), RECOVERY_LIMITS.eventBytes, signal);
    if (
        !sameCheckpoint(expected, actual) ||
        returned.size !== blob.size ||
        (await sha256Blob(returned, signal)) !== expected.sha256
    )
        throw new Error("Journal record/checkpoint readback failed; no next target operation is allowed.");
    return actual;
}
async function image(target: OperationTarget, path: string, signal?: AbortSignal): Promise<FileFingerprint | null> {
    const blob = await target.readFile(path, signal);
    if (blob === null) return null;
    if (blob.size > BACKUP_LIMITS.maxFileBytes) throw new Error(`Target file limit exceeded: ${path}.`);
    return { size: blob.size, sha256: await sha256Blob(blob, signal) };
}
class RetainedOriginalError extends Error {}
async function verifyRetained(
    source: PlanSource,
    store: RecoveryStore,
    checkpoint: RecoveryCheckpoint,
    operation?: FileOperation,
    signal?: AbortSignal,
) {
    try {
        if (
            (await sha256Blob(
                await store.readArtifact("original.zip", BACKUP_LIMITS.maxArchiveBytes, signal),
                signal,
            )) !== source.metadata.originalBackupSha256
        )
            throw new Error("Retained original backup changed; no further target mutation is allowed.");
    } catch (error) {
        throw new RetainedOriginalError(failureMessage(error), { cause: error });
    }
    if (
        (await sha256Blob(await store.readArtifact("plan.json", RECOVERY_LIMITS.metadataBytes, signal), signal)) !==
        checkpoint.planSha256
    )
        throw new Error("Retained plan changed; no further target mutation is allowed.");
    const items = operation ? [operation] : source.metadata.operations;
    for (const item of items)
        if (item.payloadName) {
            const blob = await store.readArtifact(item.payloadName, BACKUP_LIMITS.maxFileBytes, signal);
            if (blob.size !== item.after!.size || (await sha256Blob(blob, signal)) !== item.after!.sha256)
                throw new Error(`Retained replacement changed: ${item.path}.`);
        }
}
function reportSnapshot(report: OperationReport): OperationReport {
    return Object.freeze({ ...report, entries: Object.freeze(report.entries.map((row) => Object.freeze({ ...row }))) });
}
async function perform(
    source: PlanSource,
    store: RecoveryStore,
    checkpoint: RecoveryCheckpoint,
    report: OperationReport,
    start: number,
    review: OperationReview,
    knownPostImage = false,
) {
    let stage = "target-preflight";
    let path = "";
    let journalUsable = true;
    try {
        for (let index = start; index < source.metadata.operations.length; index++) {
            checkCaptureCancellation(review.signal);
            stage = "target-preflight";
            const operation = source.metadata.operations[index]!;
            const row = report.entries[index]!;
            path = operation.path;
            const current = await image(source.target, path, review.signal);
            if (knownPostImage && index === start) {
                if (!equal(current, operation.after)) throw new Error("Target changed after recovery review.");
            } else {
                if (!equal(current, operation.before)) throw new Error(`Fresh target baseline changed: ${path}.`);
                stage = "verify-retained-recovery";
                await verifyRetained(source, store, checkpoint, operation, review.signal);
                stage = "retain-intent";
                try {
                    checkpoint = await append(store, checkpoint, "intent", index, null, review.signal);
                } catch (error) {
                    journalUsable = false;
                    throw error;
                }
                row.state = "intent-retained";
                report.lastRetainedSequence = checkpoint.sequence;
                checkCaptureCancellation(review.signal);
                stage = "target-operation";
                row.state = "mutation-attempted";
                report.mutationPossible = true;
                await source.target.applyFile(
                    operation,
                    operation.payloadName ? source.payloads.get(operation.payloadName)! : null,
                    review.signal,
                );
                checkCaptureCancellation(review.signal);
                stage = "target-readback";
                if (!equal(await image(source.target, path, review.signal), operation.after))
                    throw new Error(`Target readback mismatch: ${path}.`);
            }
            stage = "retain-completion";
            try {
                checkpoint = await append(store, checkpoint, "verified", index, null, review.signal);
            } catch (error) {
                journalUsable = false;
                throw error;
            }
            row.state = "verified";
            report.lastRetainedSequence = checkpoint.sequence;
            review.onProgress?.(reportSnapshot(report));
            if ((index + 1) % 32 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        checkCaptureCancellation(review.signal);
        stage = "verify-final-inventory";
        path = "";
        const final = await capturedBackup(source.target, review.signal);
        if ((await inventoryHash(fileInventory(final.verified))) !== source.metadata.finalSha256) {
            report.unexpectedChanges = changedPaths(
                project(fileInventory(source.original), source.metadata.operations),
                fileInventory(final.verified),
            );
            path = report.unexpectedChanges[0] ?? "";
            throw new Error("Final target inventory changed, including unselected content.");
        }
        stage = "verify-final-recovery";
        await verifyRetained(source, store, checkpoint, undefined, review.signal);
        stage = "retain-final-completion";
        try {
            checkpoint = await append(store, checkpoint, "complete", null, null, review.signal);
        } catch (error) {
            journalUsable = false;
            throw error;
        }
        report.lastRetainedSequence = checkpoint.sequence;
        report.outcome = "verified";
    } catch (error) {
        report.outcome =
            review.signal?.aborted || (error instanceof Error && error.name === "AbortError") ? "cancelled" : "failed";
        if (typeof error === "object" && error !== null && "stage" in error && typeof error.stage === "string")
            stage = error.stage;
        if (typeof error === "object" && error !== null && "path" in error && typeof error.path === "string")
            path = error.path;
        if (error instanceof RetainedOriginalError) {
            report.originalBackupRetained = false;
            path = "original.zip";
        }
        report.failure = { stage, path, message: failureMessage(error) };
        if (
            typeof error === "object" &&
            error !== null &&
            "abortFailure" in error &&
            typeof error.abortFailure === "string"
        )
            report.abortFailure = error.abortFailure;
        if (journalUsable) {
            try {
                const detail = {
                    ...report.failure,
                    message:
                        report.failure.message.length > 1024
                            ? report.failure.message.slice(0, 1024) +
                              " [truncated in retained journal; full error is in the report]"
                            : report.failure.message,
                };
                checkpoint = await append(store, checkpoint, report.outcome, null, detail);
                report.lastRetainedSequence = checkpoint.sequence;
            } catch (journalError) {
                report.journalFailure = failureMessage(journalError);
            }
        } else report.journalFailure = failureMessage(error);
    }
    return reportSnapshot(report);
}
export async function executeFilePlan(
    plan: ReviewedFilePlan,
    createStore: RecoveryStoreFactory,
    review: OperationReview,
): Promise<OperationReport> {
    const source = plans.get(plan);
    if (!source)
        throw new Error(
            "A genuine in-session reviewed plan is required; copied flags and replacement bytes are not trusted.",
        );
    if (!review.reviewed) throw new Error("Explicit operation/backup/recovery review is required before execution.");
    return exclusive(source.target, async () => {
        const report = makeReport(source.metadata);
        let stage = "fresh-baseline";
        let path = "";
        try {
            checkCaptureCancellation(review.signal);
            const fresh = await capturedBackup(source.target, review.signal);
            if ((await inventoryHash(fileInventory(fresh.verified))) !== source.metadata.baselineSha256) {
                report.unexpectedChanges = changedPaths(fileInventory(source.original), fileInventory(fresh.verified));
                path = report.unexpectedChanges[0] ?? "";
                throw new Error("The target changed after plan review. Capture and review a new plan.");
            }
            if (plan.noOp) {
                report.outcome = "no-op";
                return reportSnapshot(report);
            }
            stage = "create-recovery-folder";
            path = `edgetx-recovery-${source.metadata.id}`;
            const store = await createStore(source.target, source.metadata.id, review.signal);
            report.recoveryLocation = store.location;
            stage = "retain-original-backup";
            path = "original.zip";
            await retained(store, "original.zip", source.originalBlob, BACKUP_LIMITS.maxArchiveBytes, review.signal);
            const reopened = await inspectBackup(
                await store.readArtifact("original.zip", BACKUP_LIMITS.maxArchiveBytes, review.signal),
                { signal: review.signal },
            );
            validateRestorePayload(reopened);
            if ((await inventoryHash(fileInventory(reopened))) !== source.metadata.baselineSha256)
                throw new Error("Retained original backup inventory mismatch.");
            report.originalBackupRetained = true;
            stage = "retain-payloads";
            for (const [name, blob] of source.payloads) {
                path = name;
                await retained(store, name, blob, BACKUP_LIMITS.maxFileBytes, review.signal);
            }
            stage = "retain-plan";
            path = "plan.json";
            const metadata = new Blob([encoder.encode(JSON.stringify(source.metadata))]);
            await retained(store, "plan.json", metadata, RECOVERY_LIMITS.metadataBytes, review.signal);
            const planSha256 = await sha256Blob(metadata, review.signal);
            await store.anchorPlan(planSha256, review.signal);
            await store.assertTarget(source.target, review.signal);
            let checkpoint = await store.checkpoint(review.signal);
            if (
                checkpoint.planSha256 !== planSha256 ||
                checkpoint.sequence !== -1 ||
                checkpoint.sha256 !== null ||
                checkpoint.journalBytes !== 0
            )
                throw new Error("The new recovery checkpoint is not empty and bound to this plan.");
            stage = "retain-prepared";
            path = recoveryEventName(0);
            checkpoint = await append(store, checkpoint, "prepared", null, null, review.signal);
            report.lastRetainedSequence = checkpoint.sequence;
            return perform(source, store, checkpoint, report, 0, review);
        } catch (error) {
            report.outcome =
                review.signal?.aborted || (error instanceof Error && error.name === "AbortError")
                    ? "cancelled"
                    : "failed";
            if (typeof error === "object" && error !== null) {
                if ("stage" in error && typeof error.stage === "string") stage = error.stage;
                if ("path" in error && typeof error.path === "string") path = error.path;
                if ("abortFailure" in error && typeof error.abortFailure === "string")
                    report.abortFailure = error.abortFailure;
            }
            report.failure = { stage, path, message: failureMessage(error) };
            if (
                typeof error === "object" &&
                error !== null &&
                "recoveryLocation" in error &&
                typeof error.recoveryLocation === "string"
            )
                report.recoveryLocation = error.recoveryLocation;
            return reportSnapshot(report);
        }
    });
}

function object(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new Error("Recovery JSON object required.");
    return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: readonly string[]) {
    if (Object.keys(value).length !== expected.length || expected.some((key) => !Object.hasOwn(value, key)))
        throw new Error("Unknown, duplicate or missing recovery schema fields.");
}
function text(value: unknown, maximum = 4096): string {
    if (
        typeof value !== "string" ||
        value.length > maximum ||
        new TextDecoder().decode(encoder.encode(value)) !== value
    )
        throw new Error("Invalid recovery text.");
    return value;
}
function hash(value: unknown): string {
    const result = text(value, 64);
    if (!hashPattern.test(result)) throw new Error("Invalid recovery SHA-256.");
    return result;
}
function integer(value: unknown, maximum: number, minimum = 0): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum)
        throw new Error("Invalid recovery integer.");
    return value;
}
function parsedFingerprint(value: unknown): FileFingerprint | null {
    if (value === null) return null;
    const item = object(value);
    keys(item, ["size", "sha256"]);
    return Object.freeze({ size: integer(item.size, BACKUP_LIMITS.maxFileBytes), sha256: hash(item.sha256) });
}
async function readJson(store: RecoveryStore, name: string, maximum: number, nodes: number, signal?: AbortSignal) {
    const blob = await store.readArtifact(name, maximum, signal);
    if (blob.size > maximum) throw new Error(`Recovery JSON exceeds its byte limit: ${name}.`);
    const bytes = new Uint8Array(await readBlobBytes(blob, signal));
    const value = parseBoundedJson(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), nodes, 12);
    return { value, blob };
}
function parseMetadata(value: unknown): PlanMetadata {
    const item = object(value);
    if (
        item.format !== "edgetx-file-recovery" ||
        (item.version !== 1 && item.version !== 2) ||
        (item.version === 2 && !Object.hasOwn(item, "radioSettings"))
    )
        throw new Error("Unsupported recovery schema/version.");
    keys(item, [
        "format",
        "version",
        "id",
        "targetName",
        "originalBackupSha256",
        "baselineSha256",
        "finalSha256",
        "operations",
        ...(item.version === 2 ? ["radioSettings"] : []),
    ]);
    let radioSettings: RadioSettingsPolicy | undefined;
    if (item.version === 2) {
        const settings = object(item.radioSettings);
        keys(settings, ["profileId", "speakerVolume", "activeSlot"]);
        if (settings.profileId !== POCKET_2_12_4.id) throw new Error("Unsupported radio-settings recovery profile.");
        const speakerVolume =
            settings.speakerVolume === null
                ? null
                : integer(settings.speakerVolume, POCKET_2_12_4.speakerVolumeMax, POCKET_2_12_4.speakerVolumeMin);
        const activeSlot =
            settings.activeSlot === null ? null : integer(settings.activeSlot, POCKET_2_12_4.modelSlots - 1);
        if (speakerVolume === null && activeSlot === null)
            throw new Error("Radio-settings recovery requires explicit supported field selections.");
        radioSettings = Object.freeze({ profileId: POCKET_2_12_4.id, speakerVolume, activeSlot });
    }
    const id = text(item.id, 36);
    if (!idPattern.test(id)) throw new Error("Invalid recovery session identity.");
    if (
        !Array.isArray(item.operations) ||
        !item.operations.length ||
        item.operations.length > RECOVERY_LIMITS.operations
    )
        throw new Error("Invalid recovery operation list.");
    const operationValues = item.operations;
    const seen = new Set<string>();
    const operations = operationValues.map((value, index): FileOperation => {
        const operation = object(value);
        keys(operation, ["kind", "path", "before", "after", "payloadName"]);
        const path = text(operation.path);
        if (radioSettings) {
            if (operationValues.length !== 1 || path !== "RADIO/radio.yml" || operation.kind !== "change")
                throw new Error("Radio-settings recovery permits only one existing RADIO/radio.yml replacement.");
        } else checkedOperationPath(path);
        const key = portableName(path);
        if (seen.has(key)) throw new Error("Recovery operation path collision.");
        seen.add(key);
        const before = parsedFingerprint(operation.before);
        const after = parsedFingerprint(operation.after);
        const kind = operation.kind;
        if (kind !== "add" && kind !== "change" && kind !== "delete")
            throw new Error("Unsupported recovery operation kind.");
        const payloadName = operation.payloadName === null ? null : text(operation.payloadName, 32);
        if (
            (kind === "add" && (before !== null || after === null)) ||
            (kind === "change" && (before === null || after === null || equal(before, after))) ||
            (kind === "delete" && (before === null || after !== null)) ||
            payloadName !== (kind === "delete" ? null : recoveryPayloadName(index))
        )
            throw new Error("Inconsistent recovery operation.");
        return Object.freeze({ kind, path, before, after, payloadName });
    });
    return Object.freeze({
        format: "edgetx-file-recovery",
        ...(radioSettings ? { version: 2 as const, radioSettings } : { version: 1 as const }),
        id,
        targetName: text(item.targetName),
        originalBackupSha256: hash(item.originalBackupSha256),
        baselineSha256: hash(item.baselineSha256),
        finalSha256: hash(item.finalSha256),
        operations: Object.freeze(operations),
    });
}
export function inspectRecoveryEvent(value: unknown): RecoveryEvent {
    const item = object(value);
    keys(item, ["sequence", "previousSha256", "kind", "index", "detail"]);
    const kind = item.kind;
    if (
        kind !== "prepared" &&
        kind !== "intent" &&
        kind !== "verified" &&
        kind !== "failed" &&
        kind !== "cancelled" &&
        kind !== "resuming" &&
        kind !== "complete"
    )
        throw new Error("Unsupported journal event.");
    const index = item.index === null ? null : integer(item.index, RECOVERY_LIMITS.operations - 1);
    if ((kind === "intent" || kind === "verified") !== (index !== null))
        throw new Error("Invalid journal operation index.");
    let detail: OperationFailure | null = null;
    if (item.detail !== null) {
        const failure = object(item.detail);
        keys(failure, ["stage", "path", "message"]);
        detail = { stage: text(failure.stage, 256), path: text(failure.path), message: text(failure.message, 1200) };
    }
    if ((kind === "failed" || kind === "cancelled") !== (detail !== null))
        throw new Error("Invalid journal failure record.");
    return {
        sequence: integer(item.sequence, RECOVERY_LIMITS.events - 1),
        previousSha256: item.previousSha256 === null ? null : hash(item.previousSha256),
        kind,
        index,
        detail,
    };
}
export interface InspectedFileRecovery {
    readonly id: string;
    readonly location: string;
    readonly operations: readonly FileOperation[];
    readonly verifiedFiles: number;
    readonly intentImage: "before" | "after" | null;
    readonly currentSha256: string;
    readonly complete: boolean;
    readonly hardwareIdentity: "unverified";
}
interface RecoverySource {
    readonly source: PlanSource;
    readonly store: RecoveryStore;
    readonly checkpoint: RecoveryCheckpoint;
}
const recoveries = new WeakMap<InspectedFileRecovery, RecoverySource>();
export async function inspectFileRecovery(
    store: RecoveryStore,
    target: OperationTarget,
    signal?: AbortSignal,
): Promise<InspectedFileRecovery> {
    return exclusive(target, async () => {
        await store.assertTarget(target, signal);
        const checkpoint = await store.checkpoint(signal);
        if (checkpoint.sequence < 0 || checkpoint.sequence >= RECOVERY_LIMITS.events || checkpoint.sha256 === null)
            throw new Error("Recovery setup was not durably prepared; no target resumption is allowed.");
        const decoded = await readJson(
            store,
            "plan.json",
            RECOVERY_LIMITS.metadataBytes,
            RECOVERY_LIMITS.operations * 32 + 256,
            signal,
        );
        if ((await sha256Blob(decoded.blob, signal)) !== checkpoint.planSha256)
            throw new Error("Bound recovery plan hash mismatch.");
        const metadata = parseMetadata(decoded.value);
        const originalBlob = await store.readArtifact("original.zip", BACKUP_LIMITS.maxArchiveBytes, signal);
        if ((await sha256Blob(originalBlob, signal)) !== metadata.originalBackupSha256)
            throw new Error("Retained original backup changed.");
        const original = await inspectBackup(originalBlob, { signal });
        validateRestorePayload(original);
        const expected = fileInventory(original);
        if ((await inventoryHash(expected)) !== metadata.baselineSha256)
            throw new Error("Recovery original inventory mismatch.");
        const payloads = new Map<string, Blob>();
        const artifacts = new Set(["original.zip", "plan.json"]);
        const final = project(expected, metadata.operations);
        for (const operation of metadata.operations) {
            if (!equal(beforeImage(expected, operation.path), operation.before))
                throw new Error("Recovery baseline does not match the original backup.");
            if (operation.payloadName) {
                const blob = await store.readArtifact(operation.payloadName, BACKUP_LIMITS.maxFileBytes, signal);
                if (blob.size !== operation.after!.size || (await sha256Blob(blob, signal)) !== operation.after!.sha256)
                    throw new Error(`Retained replacement payload changed: ${operation.path}.`);
                payloads.set(operation.payloadName, blob);
                artifacts.add(operation.payloadName);
            }
            if (metadata.version === 2) {
                const context = await qualifyPocketRestoreBackup(original, metadata.radioSettings.profileId, signal);
                if (
                    metadata.radioSettings.activeSlot !== null &&
                    !context.models.has(metadata.radioSettings.activeSlot)
                )
                    throw new Error("Retained settings policy references a missing target model.");
                const candidate = new Blob([
                    pocketRadioSettingsCandidate(
                        context.radio.originalBytes(),
                        metadata.radioSettings.profileId,
                        metadata.radioSettings,
                    ),
                ]);
                const operation = metadata.operations[0]!;
                const payload = payloads.get(operation.payloadName!)!;
                if (
                    candidate.size !== payload.size ||
                    (await sha256Blob(candidate, signal)) !== (await sha256Blob(payload, signal))
                )
                    throw new Error("Retained radio payload differs from the supported target-based settings policy.");
            }
        }
        if ((await inventoryHash(final)) !== metadata.finalSha256)
            throw new Error("Recovery final inventory mismatch.");
        let verifiedFiles = 0;
        let intent: number | null = null;
        let phase: EventKind | null = null;
        let previousSha256: string | null = null;
        let journalBytes = 0;
        for (let sequence = 0; sequence <= checkpoint.sequence; sequence++) {
            checkCaptureCancellation(signal);
            const name = recoveryEventName(sequence);
            artifacts.add(name);
            const decoded = await readJson(store, name, RECOVERY_LIMITS.eventBytes, 128, signal);
            journalBytes += decoded.blob.size;
            if (journalBytes > RECOVERY_LIMITS.journalBytes) throw new Error("Recovery journal byte limit exceeded.");
            const event = inspectRecoveryEvent(decoded.value);
            if (event.sequence !== sequence || event.previousSha256 !== previousSha256)
                throw new Error("Journal sequence/hash chain mismatch.");
            if (sequence === 0) {
                if (event.kind !== "prepared") throw new Error("The first recovery event must be prepared.");
            } else if (event.kind === "prepared" || phase === "complete")
                throw new Error("Unexpected event after preparation/completion.");
            else if (event.kind === "resuming") {
                if (phase === null) throw new Error("Invalid recovery resumption.");
            } else if (event.kind === "intent") {
                if (
                    phase === "failed" ||
                    phase === "cancelled" ||
                    event.index !== verifiedFiles ||
                    verifiedFiles >= metadata.operations.length
                )
                    throw new Error("Out-of-order or unreviewed journal intent.");
                intent = event.index;
            } else if (event.kind === "verified") {
                if (
                    phase === "failed" ||
                    phase === "cancelled" ||
                    intent !== verifiedFiles ||
                    event.index !== verifiedFiles
                )
                    throw new Error("Journal completion has no matching intent.");
                verifiedFiles++;
                intent = null;
            } else if (
                event.kind === "complete" &&
                (verifiedFiles !== metadata.operations.length ||
                    intent !== null ||
                    phase === "failed" ||
                    phase === "cancelled")
            )
                throw new Error("Premature all-files completion.");
            else if (
                (event.kind === "failed" || event.kind === "cancelled") &&
                (phase === "failed" || phase === "cancelled")
            )
                throw new Error("Repeated terminal event without reviewed resumption.");
            phase = event.kind;
            previousSha256 = await sha256Blob(decoded.blob, signal);
        }
        if (previousSha256 !== checkpoint.sha256 || journalBytes !== checkpoint.journalBytes)
            throw new Error("Retained journal checkpoint mismatch.");
        const actualArtifacts = await store.listArtifacts(signal);
        if (
            actualArtifacts.length !== artifacts.size ||
            actualArtifacts.some((name) => !artifacts.delete(name)) ||
            artifacts.size
        )
            throw new Error("Unexpected, missing or unanchored recovery artifacts; resumption is blocked.");
        const current = await capturedBackup(target, signal);
        const currentInventory = fileInventory(current.verified);
        for (let index = 0; index < verifiedFiles; index++) applyImage(expected, metadata.operations[index]!);
        let intentImage: InspectedFileRecovery["intentImage"] = null;
        if (intent !== null) {
            const operation = metadata.operations[intent]!;
            const actual = beforeImage(currentInventory, operation.path);
            if (equal(actual, operation.after)) {
                intentImage = "after";
                applyImage(expected, operation);
            } else if (equal(actual, operation.before)) intentImage = "before";
            else throw new Error("Unknown partial target bytes or changed baseline; no automatic rollback/resumption.");
        }
        const currentSha256 = await inventoryHash(currentInventory);
        if (currentSha256 !== (await inventoryHash(expected)))
            throw new Error("Recovery target changed, including unselected content.");
        if (!sameCheckpoint(checkpoint, await store.checkpoint(signal)))
            throw new Error("Recovery journal changed during inspection.");
        checkCaptureCancellation(signal);
        const result: InspectedFileRecovery = Object.freeze({
            id: metadata.id,
            location: store.location,
            operations: metadata.operations,
            verifiedFiles,
            intentImage,
            currentSha256,
            complete: phase === "complete",
            hardwareIdentity: "unverified",
        });
        recoveries.set(result, { store, checkpoint, source: { target, metadata, original, originalBlob, payloads } });
        return result;
    });
}
export async function resumeFileRecovery(
    inspection: InspectedFileRecovery,
    review: OperationReview,
): Promise<OperationReport> {
    const bound = recoveries.get(inspection);
    if (!bound) throw new Error("A genuine fresh recovery inspection is required.");
    if (!review.reviewed) throw new Error("Explicit same-target/current-image recovery review is required.");
    const { source, store } = bound;
    return exclusive(source.target, async () => {
        const report = makeReport(source.metadata);
        report.originalBackupRetained = true;
        report.recoveryLocation = store.location;
        report.lastRetainedSequence = bound.checkpoint.sequence;
        for (let index = 0; index < inspection.verifiedFiles; index++) report.entries[index]!.state = "verified";
        report.mutationPossible = inspection.verifiedFiles > 0 || inspection.intentImage !== null;
        try {
            checkCaptureCancellation(review.signal);
            await store.assertTarget(source.target, review.signal);
            if (!sameCheckpoint(bound.checkpoint, await store.checkpoint(review.signal)))
                throw new Error("Recovery journal changed after review.");
            const current = await capturedBackup(source.target, review.signal);
            if ((await inventoryHash(fileInventory(current.verified))) !== inspection.currentSha256)
                throw new Error("Recovery target changed after review.");
            if (inspection.complete) {
                report.outcome = "verified";
                return reportSnapshot(report);
            }
            const checkpoint = await append(store, bound.checkpoint, "resuming", null, null, review.signal);
            report.lastRetainedSequence = checkpoint.sequence;
            return perform(
                source,
                store,
                checkpoint,
                report,
                inspection.verifiedFiles,
                review,
                inspection.intentImage === "after",
            );
        } catch (error) {
            report.outcome =
                review.signal?.aborted || (error instanceof Error && error.name === "AbortError")
                    ? "cancelled"
                    : "failed";
            report.failure = { stage: "verify-recovery-review", path: "", message: failureMessage(error) };
            return reportSnapshot(report);
        }
    });
}
