import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    executeModelApply,
    executeSyntheticModelApply,
    inspectModelApplyTarget,
    prepareModelApplyPlan,
    qualifyModelApplySource,
    reopenModelApplySource,
} from "../../src/features/models/modelApply";
import { blobText } from "./helpers/recoveryStorage";
import {
    applyArchive,
    applyRadio,
    applyTarget,
    modelApplyProfileId,
    namedApplyModel,
    sourceApplyFiles,
    targetApplyFiles,
} from "./helpers/modelApplyFixtures";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const operator = { retainedBackup: true, samePhysicalRadio: true };
const all = { ...operator, rfReviewed: true, notesReviewed: true, writeConsent: true, recoveryAccepted: true };
async function contexts() {
    const archive = await applyArchive();
    const source = await reopenModelApplySource(archive.backup, archive.archive, modelApplyProfileId);
    const native = applyTarget();
    const target = await inspectModelApplyTarget(source, native);
    return { ...archive, source, native, target };
}

describe("qualified models-only restore plans", () => {
    it("reopens retained data and prepares exact slot changes while retaining radio/active/notes context", async () => {
        const { source, target, native } = await contexts();
        const plan = await prepareModelApplyPlan(
            source,
            target,
            { sourceSlots: [7, 0], deleteTargetSlots: [59] },
            operator,
        );
        expect(plan.changes.map((row) => [row.slot, row.kind, row.path])).toEqual([
            [7, "replace", "MODELS/model07.yml"],
            [0, "add", "MODELS/model00.yml"],
            [59, "delete", "MODELS/model59.yml"],
        ]);
        expect(plan.activeSlot).toBe(7);
        expect(plan.targetRadioSha256).toBe(target.radioSha256);
        expect(plan.changes[0]!.targetNotes.matches.map((row) => row.path)).toContain("MODELS/trainer.txt");
        expect(plan.changes[0]!.sourceNotes?.matches.map((row) => row.path)).toContain("MODELS/restored.txt");
        expect(plan.rfWarnings.join(" ")).toContain("omitted");
        expect(Object.isFrozen(plan.changes)).toBe(true);
        expect(await blobText(native.device.files.get("MODELS/model07.yml")!)).toContain("Trainer");
        expect(native.attempts).toEqual([]);
    });
    it("requires genuine inspected source and target contexts, not flags or archive claims", async () => {
        const { backup, source, native, target } = await contexts();
        native.captures = 0;
        await expect(qualifyModelApplySource({ ...backup }, modelApplyProfileId)).rejects.toThrow("Inspect and verify");
        await expect(inspectModelApplyTarget({ ...source }, native)).rejects.toThrow("genuine");
        await expect(
            prepareModelApplyPlan(source, { ...target }, { sourceSlots: [7], deleteTargetSlots: [] }, operator),
        ).rejects.toThrow("Genuine");
        expect(native.captures).toBe(0);
        await expect(qualifyModelApplySource(backup, "")).rejects.toThrow("Explicit Pocket");
    });
    it("rejects a source archive changed after its original inspection", async () => {
        const first = await applyArchive();
        const next = await applyArchive({ ...sourceApplyFiles(), "MODELS/model07.yml": namedApplyModel("Changed") });
        await expect(reopenModelApplySource(first.backup, next.archive, modelApplyProfileId)).rejects.toThrow(
            "changed after inspection",
        );
    });
    it("requires fresh target review for a changed source context even when protected fingerprints match", async () => {
        const { backup, target, native } = await contexts();
        const source = await qualifyModelApplySource(backup, modelApplyProfileId);
        await expect(
            prepareModelApplyPlan(source, target, { sourceSlots: [7], deleteTargetSlots: [] }, operator),
        ).rejects.toThrow("source context changed");
        expect(native.attempts).toEqual([]);
    });
    it("blocks missing protected data and mismatched calibration/registration/hardware rather than inferring identity", async () => {
        const { source } = await contexts();
        for (const change of [
            (text: string) => text.replace("mid: 1024", "mid: 1030"),
            (text: string) => text.replace('ownerRegistrationID: ""', 'ownerRegistrationID: "Other"'),
            (text: string) => text.replace("type: 2POS", "type: 3POS"),
        ]) {
            const target = await inspectModelApplyTarget(
                source,
                applyTarget({ ...targetApplyFiles(), "RADIO/radio.yml": applyRadio(change) }),
            );
            expect(target.protectedSettingsMatch).toBe(false);
            await expect(
                prepareModelApplyPlan(source, target, { sourceSlots: [7], deleteTargetSlots: [] }, operator),
            ).rejects.toThrow("Protected");
        }
        const missing = await applyArchive({
            ...sourceApplyFiles(),
            "RADIO/radio.yml": applyRadio((text) => text.replace(/^ownerRegistrationID:.*(?:\r?\n|$)/mu, "")),
        });
        await expect(qualifyModelApplySource(missing.backup, modelApplyProfileId)).rejects.toThrow("registration data");
    });
    it("requires explicit same-unit/retention declarations even when protected fingerprints match", async () => {
        const { source, target } = await contexts();
        expect(target.protectedSettingsMatch).toBe(true);
        for (const flags of [
            { ...operator, samePhysicalRadio: false },
            { ...operator, retainedBackup: false },
        ])
            await expect(
                prepareModelApplyPlan(source, target, { sourceSlots: [7], deleteTargetSlots: [] }, flags),
            ).rejects.toThrow("Confirm");
    });
    it("allows unrelated radio settings to differ without copying them or treating names as authentication", async () => {
        const { source } = await contexts();
        const target = await inspectModelApplyTarget(
            source,
            applyTarget({
                ...targetApplyFiles(),
                "RADIO/radio.yml": applyRadio((text) => text.replace("speakerVolume: 3", "speakerVolume: 4")),
            }),
        );
        expect(target.protectedSettingsMatch).toBe(true);
        expect(target.radioSha256).not.toBe(source.radioSha256);
        const plan = await prepareModelApplyPlan(source, target, { sourceSlots: [7], deleteTargetSlots: [] }, operator);
        expect(plan.targetRadioSha256).toBe(target.radioSha256);
    });
    it("rejects out-of-range, duplicate, nonexistent, conflicting and active-deletion choices without mutation", async () => {
        const { source, target, native } = await contexts();
        const invalid = [
            { sourceSlots: [], deleteTargetSlots: [] },
            { sourceSlots: [60], deleteTargetSlots: [] },
            { sourceSlots: [7, 7], deleteTargetSlots: [] },
            { sourceSlots: [1], deleteTargetSlots: [] },
            { sourceSlots: [7], deleteTargetSlots: [7] },
            { sourceSlots: [], deleteTargetSlots: [7] },
            { sourceSlots: [], deleteTargetSlots: [1] },
        ];
        for (const selection of invalid)
            await expect(prepareModelApplyPlan(source, target, selection, operator)).rejects.toThrow();
        await expect(
            prepareModelApplyPlan(source, target, { sourceSlots: [], deleteTargetSlots: [7, 59] }, operator),
        ).rejects.toThrow("R03");
        expect(native.attempts).toEqual([]);
    });
    it("requalifies mixed/ambiguous/unsupported native data and actual active membership", async () => {
        const cases = [
            { ...sourceApplyFiles(), "MODELS/model60.yml": namedApplyModel("Invalid", 60) },
            { ...sourceApplyFiles(), "MODELS/labels.yml": new Blob(["labels: []"]) },
            { ...sourceApplyFiles(), "MODELS/model00.yml": new Blob(["semver: 2.13.0\nheader:\n  name: Other\n"]) },
            {
                ...sourceApplyFiles(),
                "RADIO/radio.yml": applyRadio((text) => text.replace("currModel: 7", "currModel: 59")),
            },
        ];
        for (const files of cases)
            await expect(
                qualifyModelApplySource((await applyArchive(files)).backup, modelApplyProfileId),
            ).rejects.toThrow();
    });
    it("detects a fresh target baseline changed since qualification before producing a plan", async () => {
        const { source, target, native } = await contexts();
        native.device.files.set("ASSETS/opaque.bin", new Blob(["external"]));
        await expect(
            prepareModelApplyPlan(source, target, { sourceSlots: [7], deleteTargetSlots: [] }, operator),
        ).rejects.toThrow("changed after context review");
        expect(native.attempts).toEqual([]);
    });
    it("reports copied RF conflicts and no-ops without rewriting identity fields", async () => {
        const appendRf = async (blob: Blob) =>
            new Blob([await blobText(blob), "\nmoduleData:\n  0:\n    type: TYPE_CROSSFIRE\n    modelId: 3\n"]);
        const files = sourceApplyFiles();
        files["MODELS/model00.yml"] = await appendRf(files["MODELS/model00.yml"]!);
        const source = await qualifyModelApplySource((await applyArchive(files)).backup, modelApplyProfileId);
        const targetFiles = targetApplyFiles();
        targetFiles["MODELS/model59.yml"] = await appendRf(targetFiles["MODELS/model59.yml"]!);
        const native = applyTarget(targetFiles);
        const target = await inspectModelApplyTarget(source, native);
        expect(
            (
                await prepareModelApplyPlan(source, target, { sourceSlots: [0], deleteTargetSlots: [] }, operator)
            ).rfWarnings.join(" "),
        ).toContain("Potential RF identity conflict");
        expect(await blobText(native.device.files.get("MODELS/model59.yml")!)).toContain("modelId: 3");
        const same = await qualifyModelApplySource(
            (await applyArchive(targetApplyFiles())).backup,
            modelApplyProfileId,
        );
        const sameTarget = await inspectModelApplyTarget(same, applyTarget());
        expect(
            (await prepareModelApplyPlan(same, sameTarget, { sourceSlots: [7], deleteTargetSlots: [] }, operator)).noOp,
        ).toBe(true);
    });
    it("hard-blocks public execution and synthetic execution on non-native/unmarked targets", async () => {
        const { source, target, native } = await contexts();
        const plan = await prepareModelApplyPlan(source, target, { sourceSlots: [7], deleteTargetSlots: [] }, operator);
        await expect(executeModelApply(plan, {}, all, { reviewed: true })).rejects.toThrow("R04");
        await expect(executeSyntheticModelApply(plan, {}, all, { reviewed: true })).rejects.toThrow("genuine native");
        await expect(executeSyntheticModelApply({ ...plan }, {}, all, { reviewed: true })).rejects.toThrow(
            "genuine prepared",
        );
        await expect(
            executeSyntheticModelApply(plan, {}, { ...all, rfReviewed: false }, { reviewed: true }),
        ).rejects.toThrow("all required");
        expect(native.attempts).toEqual([]);
    });
    it("cancels source/target review before retaining a stale result", async () => {
        const { backup, archive, source, native } = await contexts();
        const abort = new AbortController();
        abort.abort();
        await expect(reopenModelApplySource(backup, archive, modelApplyProfileId, abort.signal)).rejects.toThrow();
        await expect(inspectModelApplyTarget(source, native, abort.signal)).rejects.toThrow();
        expect(native.attempts).toEqual([]);
    });
});
