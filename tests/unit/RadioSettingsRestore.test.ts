import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    executeRadioSettingsRestore,
    executeSyntheticRadioSettingsRestore,
    inspectRadioSettingsTarget,
    prepareRadioSettingsRestore,
    reopenRadioSettingsSource,
} from "../../src/features/radio/settingsRestore";
import {
    captureFileTargetForReview,
    executeFilePlan,
    inspectFileRecovery,
    planFileOperations,
    planRadioSettingsOperations,
    resumeFileRecovery,
} from "../../src/features/operations/operations";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { replaceRadioChecksum } from "../../src/domain/edgetx/checksum";
import { sha256Blob } from "../../src/services/storage/digest";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { blobText, MemoryRecoveryStore } from "./helpers/recoveryStorage";
import {
    applyArchive,
    applyRadio,
    applyTarget,
    modelApplyProfileId,
    sourceApplyFiles,
    targetApplyFiles,
} from "./helpers/modelApplyFixtures";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const operator = { retainedBackup: true, samePhysicalRadio: true };
const acknowledgements = {
    ...operator,
    settingsReviewed: true,
    rfReviewed: true,
    writeConsent: true,
    recoveryAccepted: true,
};
const selection = { restoreSpeakerVolume: true, activeSlot: 59 };
async function contexts(volume = 5) {
    const archive = await applyArchive({
        ...sourceApplyFiles(),
        "RADIO/radio.yml": applyRadio((text) => text.replace("speakerVolume: 3", `speakerVolume: ${volume}`)),
    });
    const source = await reopenRadioSettingsSource(archive.backup, archive.archive, modelApplyProfileId);
    const native = applyTarget({
        ...targetApplyFiles(),
        "RADIO/radio.yml": applyRadio((text) => text + "r03Future:\n  opaque: 'keep exactly'\n"),
    });
    const target = await inspectRadioSettingsTarget(source, native);
    return { ...archive, source, native, target };
}
async function coreContext(volume = 5) {
    const value = await contexts(volume);
    const core = await planRadioSettingsOperations(
        value.backup,
        value.native,
        modelApplyProfileId,
        selection,
        value.target.baselineSha256,
    );
    return { ...value, core };
}

describe("protected radio-settings restore", () => {
    it("reviews only selected source volume and an existing target active slot without copying models or radio bytes", async () => {
        const { source, target, native } = await contexts();
        const plan = await prepareRadioSettingsRestore(source, target, selection, operator);
        expect(plan.changes).toEqual([
            { field: "speakerVolume", before: 3, after: 5 },
            { field: "currModel", before: 7, after: 59 },
        ]);
        expect(plan.activeSlot).toBe(59);
        expect(plan.targetRadioSha256).toBe(target.radioSha256);
        expect(plan.candidateRadioSha256).not.toBe(source.radioSha256);
        expect(plan.rfWarnings.join(" ")).toContain("No model or RF/receiver ID is copied or rebound");
        expect(Object.isFrozen(plan.changes)).toBe(true);
        expect(native.attempts).toEqual([]);
        expect(await blobText(native.device.files.get("RADIO/radio.yml")!)).toContain("currModel: 7");
    });
    it("requires genuine retained source, exact source-bound target and explicit operator declarations", async () => {
        const { backup, archive, source, target, native } = await contexts();
        await expect(reopenRadioSettingsSource({ ...backup }, archive, modelApplyProfileId)).rejects.toThrow(
            "Inspect and verify",
        );
        await expect(inspectRadioSettingsTarget({ ...source }, native)).rejects.toThrow("genuine");
        await expect(prepareRadioSettingsRestore(source, { ...target }, selection, operator)).rejects.toThrow(
            "Genuine",
        );
        const another = await reopenRadioSettingsSource(backup, archive, modelApplyProfileId);
        await expect(prepareRadioSettingsRestore(another, target, selection, operator)).rejects.toThrow(
            "source changed",
        );
        for (const flags of [
            { ...operator, retainedBackup: false },
            { ...operator, samePhysicalRadio: false },
        ])
            await expect(prepareRadioSettingsRestore(source, target, selection, flags)).rejects.toThrow("Confirm");
        expect(native.attempts).toEqual([]);
    });
    it("rejects changed retained archives, unsupported profiles and corrupt/missing protected contexts", async () => {
        const { backup, source } = await contexts();
        const changed = await applyArchive();
        await expect(reopenRadioSettingsSource(backup, changed.archive, modelApplyProfileId)).rejects.toThrow(
            "changed after inspection",
        );
        await expect(reopenRadioSettingsSource(changed.backup, changed.archive, "")).rejects.toThrow("Explicit Pocket");
        const missing = await applyArchive({
            ...sourceApplyFiles(),
            "RADIO/radio.yml": applyRadio((text) => text.replace(/^ownerRegistrationID:.*(?:\r?\n|$)/mu, "")),
        });
        await expect(reopenRadioSettingsSource(missing.backup, missing.archive, modelApplyProfileId)).rejects.toThrow(
            "registration data",
        );
        await expect(
            inspectRadioSettingsTarget(
                source,
                applyTarget({
                    ...targetApplyFiles(),
                    "RADIO/radio.yml": new Blob(["board: pocket\nsemver: 2.12.4\n"]),
                }),
            ),
        ).rejects.toThrow("Unqualified");
    });
    it("blocks protected mismatches without copying calibration or offering an override", async () => {
        const { source } = await contexts();
        const native = applyTarget({
            ...targetApplyFiles(),
            "RADIO/radio.yml": applyRadio((text) => text.replace("mid: 1024", "mid: 1100")),
        });
        const target = await inspectRadioSettingsTarget(source, native);
        expect(target.protectedSettingsMatch).toBe(false);
        await expect(prepareRadioSettingsRestore(source, target, selection, operator)).rejects.toThrow("Protected");
        expect(native.attempts).toEqual([]);
    });
    it("requires explicit supported selections and never infers or inserts active membership", async () => {
        const { source, target, native } = await contexts();
        for (const choice of [
            { restoreSpeakerVolume: false, activeSlot: null },
            { restoreSpeakerVolume: false, activeSlot: 0 },
            { restoreSpeakerVolume: false, activeSlot: 60 },
            { restoreSpeakerVolume: false, activeSlot: 7.5 },
        ])
            await expect(prepareRadioSettingsRestore(source, target, choice, operator)).rejects.toThrow();
        const broader = { ...selection, calibrationOverride: true };
        await expect(prepareRadioSettingsRestore(source, target, broader, operator)).rejects.toThrow("Select");
        const activeOnly = await prepareRadioSettingsRestore(
            source,
            target,
            { restoreSpeakerVolume: false, activeSlot: 59 },
            operator,
        );
        expect(activeOnly.changes).toEqual([{ field: "currModel", before: 7, after: 59 }]);
        expect(native.attempts).toEqual([]);
    });
    it("does not insert absent source or target volume fields, while separate active-slot review remains possible", async () => {
        const archive = await applyArchive({
            ...sourceApplyFiles(),
            "RADIO/radio.yml": applyRadio((text) => text.replace(/^speakerVolume:.*(?:\r?\n|$)/mu, "")),
        });
        const source = await reopenRadioSettingsSource(archive.backup, archive.archive, modelApplyProfileId);
        const native = applyTarget({
            ...targetApplyFiles(),
            "RADIO/radio.yml": applyRadio((text) => text.replace(/^speakerVolume:.*(?:\r?\n|$)/mu, "")),
        });
        const target = await inspectRadioSettingsTarget(source, native);
        expect(source.speakerVolume).toBeNull();
        expect(target.speakerVolume).toBeNull();
        await expect(prepareRadioSettingsRestore(source, target, selection, operator)).rejects.toThrow("absent");
        expect(
            (
                await prepareRadioSettingsRestore(
                    source,
                    target,
                    { restoreSpeakerVolume: false, activeSlot: 59 },
                    operator,
                )
            ).changes,
        ).toHaveLength(1);
    });
    it("checks fresh full target baselines and cancellation before preparing a settings plan", async () => {
        const { source, target, native } = await contexts();
        native.device.files.set("ASSETS/opaque.bin", new Blob(["external"]));
        await expect(prepareRadioSettingsRestore(source, target, selection, operator)).rejects.toThrow(
            "target changed",
        );
        const abort = new AbortController();
        abort.abort();
        await expect(prepareRadioSettingsRestore(source, target, selection, operator, abort.signal)).rejects.toThrow();
        expect(native.attempts).toEqual([]);
    });
    it("hard-blocks public apply and rejects forged or incomplete synthetic execution review", async () => {
        const { source, target, native } = await contexts();
        const plan = await prepareRadioSettingsRestore(source, target, selection, operator);
        await expect(
            executeRadioSettingsRestore(plan, undefined, acknowledgements, { reviewed: true }),
        ).rejects.toThrow("R04");
        await expect(
            executeSyntheticRadioSettingsRestore({ ...plan }, undefined, acknowledgements, { reviewed: true }),
        ).rejects.toThrow("genuine");
        await expect(
            executeSyntheticRadioSettingsRestore(
                plan,
                undefined,
                { ...acknowledgements, settingsReviewed: false },
                { reviewed: true },
            ),
        ).rejects.toThrow("review");
        await expect(
            executeSyntheticRadioSettingsRestore(plan, undefined, acknowledgements, { reviewed: true }),
        ).rejects.toThrow("native handles");
        expect(native.attempts).toEqual([]);
    });
    it("retains target calibration, hardware and every unowned byte with a valid CRC through the specialized memory engine", async () => {
        const { core, native } = await coreContext();
        const originalFiles = new Map(native.device.files);
        const originalRadio = await blobText(originalFiles.get("RADIO/radio.yml")!);
        const store = new MemoryRecoveryStore(native, core.id);
        const report = await executeFilePlan(core, async () => store, { reviewed: true });
        expect(report.outcome).toBe("verified");
        expect(store.events).toEqual(["prepared", "intent", "verified", "complete"]);
        expect(JSON.parse(await blobText(store.artifacts.get("plan.json")!))).toMatchObject({
            version: 2,
            radioSettings: { profileId: modelApplyProfileId, speakerVolume: 5, activeSlot: 59 },
        });
        const bytes = new Uint8Array(await readBlobBytes(native.device.files.get("RADIO/radio.yml")!));
        const expected = replaceRadioChecksum(
            new TextEncoder().encode(
                originalRadio.replace("speakerVolume: 3", "speakerVolume: 5").replace("currModel: 7", "currModel: 59"),
            ),
        );
        expect(bytes).toEqual(expected);
        const document = inspectNativeYaml(bytes, { profileId: modelApplyProfileId });
        expect(document.mode).toBe("verification-only");
        expect(document.scalarText(["calib", "LH", "mid"])).toBe("1024");
        for (const [path, blob] of originalFiles)
            if (path !== "RADIO/radio.yml") expect(native.device.files.get(path)).toBe(blob);
        expect(native.device.directories.has("EMPTY")).toBe(true);
        expect(native.attempts).toEqual(["RADIO/radio.yml"]);
        await expect(
            planFileOperations((await contexts()).backup, native, { files: ["RADIO/radio.yml"], deleteFiles: [] }),
        ).rejects.toThrow("RADIO mutations are protected");
    });
    it("does not create recovery or call a writer for selected identical target values", async () => {
        const { backup, native, target } = await contexts(3);
        const core = await planRadioSettingsOperations(
            backup,
            native,
            modelApplyProfileId,
            { restoreSpeakerVolume: true, activeSlot: 7 },
            target.baselineSha256,
        );
        const create = vi.fn<() => Promise<MemoryRecoveryStore>>();
        expect(core.noOp).toBe(true);
        expect((await executeFilePlan(core, create, { reviewed: true })).outcome).toBe("no-op");
        expect(create).not.toHaveBeenCalled();
        expect(native.attempts).toEqual([]);
    });
    it("recovers a known settings post-image without rewriting after cancellation", async () => {
        const { core, native } = await coreContext();
        const store = new MemoryRecoveryStore(native, core.id);
        const abort = new AbortController();
        native.onApply = async (operation, payload) => {
            native.commit(operation, payload);
            abort.abort();
        };
        expect((await executeFilePlan(core, async () => store, { reviewed: true, signal: abort.signal })).outcome).toBe(
            "cancelled",
        );
        const inspected = await inspectFileRecovery(store, native);
        expect(inspected.intentImage).toBe("after");
        expect((await resumeFileRecovery(inspected, { reviewed: true })).outcome).toBe("verified");
        expect(native.attempts).toEqual(["RADIO/radio.yml"]);
    });
    it("replays retained settings policy and rejects protected payload changes even with newly anchored hashes", async () => {
        const { core, native } = await coreContext();
        const store = new MemoryRecoveryStore(native, core.id);
        const abort = new AbortController();
        await executeFilePlan(core, async () => store, {
            reviewed: true,
            signal: abort.signal,
            onProgress: () => abort.abort(),
        });
        const metadata = JSON.parse(await blobText(store.artifacts.get("plan.json")!)) as {
            operations: { after: { size: number; sha256: string }; payloadName: string }[];
        };
        const operation = metadata.operations[0]!;
        const altered = new Blob([
            replaceRadioChecksum(
                new TextEncoder().encode(
                    (await blobText(store.artifacts.get(operation.payloadName)!)).replace("mid: 1024", "mid: 1100"),
                ),
            ),
        ]);
        store.artifacts.set(operation.payloadName, altered);
        operation.after = { size: altered.size, sha256: await sha256Blob(altered) };
        const plan = new Blob([JSON.stringify(metadata)]);
        store.artifacts.set("plan.json", plan);
        await store.anchorPlan(await sha256Blob(plan));
        await expect(inspectFileRecovery(store, native)).rejects.toThrow("supported target-based settings policy");
    });
    it("does not admit RADIO mutations by altering version-1 metadata or broadening the settings schema", async () => {
        const { core, native } = await coreContext();
        const store = new MemoryRecoveryStore(native, core.id);
        const abort = new AbortController();
        await executeFilePlan(core, async () => store, {
            reviewed: true,
            signal: abort.signal,
            onProgress: () => abort.abort(),
        });
        const metadata = JSON.parse(await blobText(store.artifacts.get("plan.json")!)) as Record<string, unknown>;
        metadata.version = 1;
        delete metadata.radioSettings;
        let blob = new Blob([JSON.stringify(metadata)]);
        store.artifacts.set("plan.json", blob);
        await store.anchorPlan(await sha256Blob(blob));
        await expect(inspectFileRecovery(store, native)).rejects.toThrow("RADIO mutations are protected");
        metadata.version = 2;
        metadata.radioSettings = {
            profileId: modelApplyProfileId,
            speakerVolume: 5,
            activeSlot: 59,
            calibrationOverride: true,
        };
        blob = new Blob([JSON.stringify(metadata)]);
        store.artifacts.set("plan.json", blob);
        await store.anchorPlan(await sha256Blob(blob));
        await expect(inspectFileRecovery(store, native)).rejects.toThrow("schema fields");
        expect((await captureFileTargetForReview(native)).sha256).toBe(core.finalSha256);
    });
});
