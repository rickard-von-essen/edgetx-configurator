import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    executeFilePlan,
    inspectFileRecovery,
    planFileOperations,
    resumeFileRecovery,
    RECOVERY_LIMITS,
} from "../../src/features/operations/operations";
import type { FileOperation, RecoveryStoreFactory } from "../../src/features/operations/operations";
import { inspectBackup } from "../../src/features/backups/inspection";
import { sha256Blob } from "../../src/services/storage/digest";
import { MemoryDevice, MemoryRecoveryStore, MemoryTarget, verifiedSource, blobText } from "./helpers/recoveryStorage";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const b = (text: string) => new Blob([text]);
const review = { reviewed: true };
async function setup() {
    const device = new MemoryDevice(
        {
            "RADIO/radio.yml": b("opaque calibration/registration"),
            "MODELS/one.bin": b("old"),
            "MODELS/remove.bin": b("remove"),
            "ASSETS/data.bin": new Blob([new Uint8Array([0, 255, 128])]),
        },
        ["EMPTY"],
    );
    const target = new MemoryTarget(device);
    const source = await verifiedSource({ "MODELS/one.bin": b("new"), "MODELS/add.bin": b("added") });
    const plan = await planFileOperations(source, target, {
        files: ["MODELS/one.bin", "MODELS/add.bin"],
        deleteFiles: ["MODELS/remove.bin"],
    });
    const store = new MemoryRecoveryStore(target, plan.id);
    const createStore: RecoveryStoreFactory = async () => store;
    return { device, target, source, plan, store, createStore };
}
async function assertOriginal(store: MemoryRecoveryStore) {
    const original = await inspectBackup(store.artifacts.get("original.zip")!);
    const file = original.entries.find((item) => item.entry.path === "MODELS/one.bin");
    if (!file?.data) throw new Error("Missing retained original.");
    expect(await blobText(file.data)).toBe("old");
}

describe("reviewed file operation core", () => {
    it.each(["NotAllowedError", "QuotaExceededError"])(
        "reports %s at mutation with retained originals and recoverable pre-images",
        async (name) => {
            const { target, plan, store, createStore } = await setup();
            target.onApply = async () => {
                throw new DOMException("Target write rejected.", name);
            };
            const report = await executeFilePlan(plan, createStore, review);
            expect(report.outcome).toBe("failed");
            expect(report.failure).toMatchObject({ stage: "target-operation", path: "MODELS/one.bin" });
            expect(report.originalBackupRetained).toBe(true);
            await assertOriginal(store);
            target.onApply = undefined;
            const inspection = await inspectFileRecovery(store, target);
            expect(inspection.intentImage).toBe("before");
            expect((await resumeFileRecovery(inspection, review)).outcome).toBe("verified");
        },
    );
    it("reports denied fresh capture before recovery creation and cancellation before any storage or target mutation", async () => {
        const { target, plan, createStore } = await setup();
        target.onCapture = () => {
            throw new DOMException("Target permission lost.", "NotAllowedError");
        };
        const factory = vi.fn(createStore);
        expect((await executeFilePlan(plan, factory, review)).outcome).toBe("failed");
        expect(factory).not.toHaveBeenCalled();
        target.onCapture = undefined;
        const abort = new AbortController();
        abort.abort();
        expect((await executeFilePlan(plan, factory, { ...review, signal: abort.signal })).outcome).toBe("cancelled");
        expect(factory).not.toHaveBeenCalled();
        expect(target.attempts).toEqual([]);
    });
    it("rejects incorrect readback and leaves unknown partial target bytes untouched for manual recovery", async () => {
        const { device, target, plan, store, createStore } = await setup();
        target.onApply = async (operation) => {
            device.files.set(operation.path, b("wrong readback"));
        };
        const report = await executeFilePlan(plan, createStore, review);
        expect(report.outcome).toBe("failed");
        expect(report.failure).toMatchObject({ stage: "target-readback", path: "MODELS/one.bin" });
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("Unknown partial");
        expect(await blobText(device.files.get("MODELS/one.bin")!)).toBe("wrong readback");
        await assertOriginal(store);
    });
    it("stops when retained originals are changed between operations and withdraws their verification", async () => {
        const { target, plan, store, createStore } = await setup();
        const report = await executeFilePlan(plan, createStore, {
            ...review,
            onProgress: () => store.artifacts.set("original.zip", b("corrupted recovery backup")),
        });
        expect(report.outcome).toBe("failed");
        expect(report.originalBackupRetained).toBe(false);
        expect(report.failure?.path).toBe("original.zip");
        expect(target.attempts).toEqual(["MODELS/one.bin"]);
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("original backup changed");
    });
    it("rechecks a completed target and records completion after a final journal failure without repeating writes", async () => {
        const { target, plan, store, createStore } = await setup();
        store.failEvent = "complete";
        const report = await executeFilePlan(plan, createStore, review);
        expect(report.outcome).toBe("failed");
        expect(report.entries.every((row) => row.state === "verified")).toBe(true);
        store.failEvent = undefined;
        const reopened = new MemoryTarget(target.device);
        const inspection = await inspectFileRecovery(store, reopened);
        expect(inspection.complete).toBe(false);
        expect((await resumeFileRecovery(inspection, review)).outcome).toBe("verified");
        expect(reopened.attempts).toEqual([]);
    });
    it("rejects duplicate/escaped recovery keys and unsupported versions before target capture", async () => {
        const { target, plan, store, createStore } = await setup();
        store.failEvent = "intent";
        await executeFilePlan(plan, createStore, review);
        const original = store.artifacts.get("plan.json")!;
        const value = await blobText(original);
        const duplicate = b(value.replace('"version":1', '"version":1,"ver\\u0073ion":1'));
        store.artifacts.set("plan.json", duplicate);
        store.head = { ...store.head, planSha256: await sha256Blob(duplicate) };
        target.captures = 0;
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("duplicate JSON");
        expect(target.captures).toBe(0);
        const unsupported = b(value.replace('"version":1', '"version":2'));
        store.artifacts.set("plan.json", unsupported);
        store.head = { ...store.head, planSha256: await sha256Blob(unsupported) };
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("Unsupported");
        expect(target.captures).toBe(0);
    });
    it("builds immutable explicit deltas, retains backup/intents before writes and preserves unselected bytes/directories", async () => {
        const { device, target, plan, store, createStore } = await setup();
        expect(plan.operations.map((item) => item.kind)).toEqual(["change", "add", "delete"]);
        expect(Object.isFrozen(plan.operations)).toBe(true);
        target.onApply = async (operation, payload) => {
            expect(store.events.at(-1)).toBe("intent");
            await assertOriginal(store);
            expect(store.artifacts.has("plan.json")).toBe(true);
            target.commit(operation, payload);
        };
        const report = await executeFilePlan(plan, createStore, review);
        expect(report.outcome).toBe("verified");
        expect(report.entries.map((row) => row.state)).toEqual(["verified", "verified", "verified"]);
        expect(store.events).toEqual([
            "prepared",
            "intent",
            "verified",
            "intent",
            "verified",
            "intent",
            "verified",
            "complete",
        ]);
        expect(await blobText(device.files.get("MODELS/one.bin")!)).toBe("new");
        expect(await blobText(device.files.get("RADIO/radio.yml")!)).toBe("opaque calibration/registration");
        expect(await sha256Blob(device.files.get("ASSETS/data.bin")!)).toBe(
            await sha256Blob(new Blob([new Uint8Array([0, 255, 128])])),
        );
        expect(device.directories.has("EMPTY")).toBe(true);
        expect(device.files.has("MODELS/remove.bin")).toBe(false);
        expect(Object.isFrozen(report.entries[0])).toBe(true);
        await assertOriginal(store);
    });
    it("rejects forged source/plan flags and unreviewed execution before granting target access", async () => {
        const { target, source, plan, createStore } = await setup();
        target.captures = 0;
        await expect(planFileOperations({ ...source }, target, { files: [], deleteFiles: [] })).rejects.toThrow(
            "Inspect and verify",
        );
        await expect(executeFilePlan({ ...plan }, createStore, review)).rejects.toThrow("genuine");
        await expect(executeFilePlan(plan, createStore, { reviewed: false })).rejects.toThrow("review");
        expect(target.captures).toBe(0);
        expect(target.attempts).toEqual([]);
    });
    it("rejects protected RADIO, unsafe/duplicate paths, missing parents and target aliases without writes", async () => {
        const { target, source } = await setup();
        for (const request of [
            { files: ["RADIO/radio.yml"], deleteFiles: [] },
            { files: ["../escape"], deleteFiles: [] },
            { files: ["MODELS/one.bin"], deleteFiles: ["MODELS/ONE.bin"] },
        ])
            await expect(planFileOperations(source, target, request)).rejects.toThrow();
        const nested = await verifiedSource({ "NESTED/file.bin": b("new") });
        await expect(
            planFileOperations(nested, target, { files: ["NESTED/file.bin"], deleteFiles: [] }),
        ).rejects.toThrow("parent");
        target.device.files.set("MODELS/ONE.bin", target.device.files.get("MODELS/one.bin")!);
        target.device.files.delete("MODELS/one.bin");
        await expect(
            planFileOperations(source, target, { files: ["MODELS/one.bin"], deleteFiles: [] }),
        ).rejects.toThrow("alias");
        expect(target.attempts).toEqual([]);
    });
    it("bounds requested operations before capture and leaves no-op plans entirely write-free", async () => {
        const { target, source } = await setup();
        target.captures = 0;
        await expect(
            planFileOperations(source, target, {
                files: Array(RECOVERY_LIMITS.operations + 1).fill("MODELS/one.bin"),
                deleteFiles: [],
            }),
        ).rejects.toThrow("count");
        expect(target.captures).toBe(0);
        const same = await verifiedSource({ "MODELS/one.bin": b("old") });
        const plan = await planFileOperations(same, target, { files: ["MODELS/one.bin"], deleteFiles: [] });
        const create = vi.fn<RecoveryStoreFactory>();
        expect((await executeFilePlan(plan, create, review)).outcome).toBe("no-op");
        expect(create).not.toHaveBeenCalled();
        expect(target.attempts).toEqual([]);
    });
    it("stops on fresh baseline changes before recovery-folder creation, including unselected content", async () => {
        const { device, target, plan } = await setup();
        device.files.set("ASSETS/data.bin", b("external"));
        const create = vi.fn<RecoveryStoreFactory>();
        const report = await executeFilePlan(plan, create, review);
        expect(report.outcome).toBe("failed");
        expect(report.failure?.stage).toBe("fresh-baseline");
        expect(create).not.toHaveBeenCalled();
        expect(target.attempts).toEqual([]);
    });
    it.each(["original.zip", "payload-00000.bin", "plan.json"])(
        "never opens a target writer when retaining %s fails",
        async (name) => {
            const { target, plan, store, createStore } = await setup();
            store.failArtifact = name;
            const report = await executeFilePlan(plan, createStore, review);
            expect(report.outcome).toBe("failed");
            expect(report.failure?.message).toContain("quota");
            expect(report.mutationPossible).toBe(false);
            expect(target.attempts).toEqual([]);
        },
    );
    it("does not mutate without retained intent and can explicitly resume a prepared journal", async () => {
        const { target, plan, store, createStore } = await setup();
        store.failEvent = "intent";
        const report = await executeFilePlan(plan, createStore, review);
        expect(report.outcome).toBe("failed");
        expect(report.journalFailure).toContain("persistence");
        expect(target.attempts).toEqual([]);
        store.failEvent = undefined;
        const inspection = await inspectFileRecovery(store, new MemoryTarget(target.device));
        expect(inspection.verifiedFiles).toBe(0);
        expect((await resumeFileRecovery(inspection, review)).outcome).toBe("verified");
    });
    it("keeps cancellation reversible without pretending hardware writes were undone", async () => {
        const { device, target, plan, store, createStore } = await setup();
        const abort = new AbortController();
        const report = await executeFilePlan(plan, createStore, {
            ...review,
            signal: abort.signal,
            onProgress: () => abort.abort(),
        });
        expect(report.outcome).toBe("cancelled");
        expect(report.entries[0]!.state).toBe("verified");
        expect(report.entries[1]!.state).toBe("pending");
        expect(await blobText(device.files.get("MODELS/one.bin")!)).toBe("new");
        expect(device.files.has("MODELS/add.bin")).toBe(false);
        await assertOriginal(store);
        const inspection = await inspectFileRecovery(store, new MemoryTarget(target.device));
        await expect(resumeFileRecovery({ ...inspection }, review)).rejects.toThrow("genuine");
        await expect(resumeFileRecovery(inspection, { reviewed: false })).rejects.toThrow("review");
        expect((await resumeFileRecovery(inspection, review)).outcome).toBe("verified");
        expect(target.attempts.filter((path) => path === "MODELS/one.bin")).toHaveLength(1);
    });
    it.each(["before", "after"] as const)(
        "reports close/write/abort failures and resumes only a known %s image",
        async (when) => {
            const { target, plan, store, createStore } = await setup();
            target.onApply = async (operation, payload) => {
                if (when === "after") target.commit(operation, payload);
                throw Object.assign(new Error("Writer close failed."), {
                    stage: "close-target-writer",
                    abortFailure: "Writer abort also failed.",
                });
            };
            const report = await executeFilePlan(plan, createStore, review);
            expect(report.outcome).toBe("failed");
            expect(report.failure?.stage).toBe("close-target-writer");
            expect(report.abortFailure).toContain("abort");
            target.onApply = undefined;
            const resumedTarget = new MemoryTarget(target.device);
            const inspection = await inspectFileRecovery(store, resumedTarget);
            expect(inspection.intentImage).toBe(when);
            expect((await resumeFileRecovery(inspection, review)).outcome).toBe("verified");
            expect(resumedTarget.attempts.includes("MODELS/one.bin")).toBe(when === "before");
        },
    );
    it("blocks unknown partial bytes and different same-name targets; neither is automatically rolled back", async () => {
        const { device, target, plan, store, createStore } = await setup();
        target.onApply = async (operation) => {
            device.files.set(operation.path, b("partial"));
            throw new Error("Disconnect");
        };
        const report = await executeFilePlan(plan, createStore, review);
        expect(report.outcome).toBe("failed");
        const other = new MemoryTarget(new MemoryDevice(Object.fromEntries(device.files), [...device.directories]));
        await expect(inspectFileRecovery(store, other)).rejects.toThrow("same bound");
        expect(other.captures).toBe(0);
        await expect(inspectFileRecovery(store, new MemoryTarget(device))).rejects.toThrow("Unknown partial");
        expect(await blobText(device.files.get("MODELS/one.bin")!)).toBe("partial");
        await assertOriginal(store);
    });
    it("preserves readback progress when journal completion fails and never repeats a known post-image write", async () => {
        const { target, plan, store, createStore } = await setup();
        store.failEvent = "verified";
        const report = await executeFilePlan(plan, createStore, review);
        expect(report.outcome).toBe("failed");
        expect(report.entries[0]!.state).toBe("mutation-attempted");
        expect(report.journalFailure).toContain("persistence");
        store.failEvent = undefined;
        const resumedTarget = new MemoryTarget(target.device);
        const inspection = await inspectFileRecovery(store, resumedTarget);
        expect(inspection.intentImage).toBe("after");
        expect((await resumeFileRecovery(inspection, review)).outcome).toBe("verified");
        expect(resumedTarget.attempts).not.toContain("MODELS/one.bin");
    });
    it("blocks unanchored/truncated journal files and cleared identity bindings even with a readable backup", async () => {
        const { target, plan, store, createStore } = await setup();
        store.partialEvent = "intent";
        const report = await executeFilePlan(plan, createStore, review);
        expect(report.outcome).toBe("failed");
        expect(target.attempts).toEqual([]);
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("unanchored");
        store.bindingsAvailable = false;
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("cleared");
        await assertOriginal(store);
    });
    it("detects retained backup/payload tampering and stale recovery reviews before additional target mutations", async () => {
        const { device, target, plan, store, createStore } = await setup();
        store.failEvent = "intent";
        await executeFilePlan(plan, createStore, review);
        store.failEvent = undefined;
        const inspection = await inspectFileRecovery(store, target);
        device.files.set("MODELS/one.bin", b("external"));
        expect((await resumeFileRecovery(inspection, review)).outcome).toBe("failed");
        expect(target.attempts).toEqual([]);
        device.files.set("MODELS/one.bin", b("old"));
        store.artifacts.set("payload-00000.bin", b("tampered"));
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("replacement");
    });
    it("stops on per-file baseline changes and reports final unselected-content changes without overwriting them", async () => {
        const { device, target, plan, store, createStore } = await setup();
        const report = await executeFilePlan(plan, createStore, {
            ...review,
            onProgress: () => device.files.set("ASSETS/data.bin", b("external")),
        });
        expect(report.outcome).toBe("failed");
        expect(report.failure?.stage).toBe("verify-final-inventory");
        expect(await blobText(device.files.get("ASSETS/data.bin")!)).toBe("external");
        await expect(inspectFileRecovery(store, target)).rejects.toThrow("unselected");
        const second = await setup();
        const stopped = await executeFilePlan(second.plan, second.createStore, {
            ...review,
            onProgress: () => second.device.files.set("MODELS/add.bin", b("external")),
        });
        expect(stopped.outcome).toBe("failed");
        expect(second.target.attempts).toEqual(["MODELS/one.bin"]);
        expect(await blobText(second.device.files.get("MODELS/add.bin")!)).toBe("external");
    });
    it("holds admission across capture/retention/mutation and rejects overlapping operations", async () => {
        const { target, source, plan, createStore } = await setup();
        let release: () => void = () => {
            throw new Error("Not waiting");
        };
        const waiting = new Promise<void>((resolve) => {
            release = resolve;
        });
        target.onApply = async (operation: FileOperation, payload: Blob | null) => {
            await waiting;
            target.commit(operation, payload);
        };
        const running = executeFilePlan(plan, createStore, review);
        await vi.waitFor(() => expect(target.attempts).toHaveLength(1));
        await expect(executeFilePlan(plan, createStore, review)).rejects.toThrow("in progress");
        await expect(planFileOperations(source, target, { files: [], deleteFiles: [] })).rejects.toThrow("in progress");
        release();
        expect((await running).outcome).toBe("verified");
    });
});
