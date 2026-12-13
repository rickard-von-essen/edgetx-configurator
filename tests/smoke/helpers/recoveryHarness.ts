import {
    executeFilePlan,
    inspectFileRecovery,
    planFileOperations,
    resumeFileRecovery,
} from "../../../src/features/operations/operations";
import type { OperationTarget, RecoveryStore, ReviewedFilePlan } from "../../../src/features/operations/operations";
import {
    createNativeOperationTarget,
    createOfflineRecoveryStore,
    openOfflineRecoveryStore,
    RECOVERY_DATABASE_NAME,
} from "../../../src/services/storage/nativeRecovery";
import { verifiedSource } from "../../unit/helpers/recoveryStorage";
import { inspectBackup } from "../../../src/features/backups/inspection";
import { sha256Blob } from "../../../src/services/storage/digest";
import { BACKUP_LIMITS } from "../../../src/features/backups/archive";

declare global {
    interface Window {
        R01Harness: typeof import("./recoveryHarness");
    }
}
interface Context {
    readonly testRoot: string;
    readonly targetHandle: FileSystemDirectoryHandle;
    readonly recoveryParent: FileSystemDirectoryHandle;
    readonly target: OperationTarget;
    readonly plan: ReviewedFilePlan;
    store?: RecoveryStore;
}
const contexts = new Map<string, Context>();
const original = {
    "RADIO/radio.yml": new Blob(["R01 TEST ONLY opaque calibration/registration"]),
    "MODELS/one.bin": new Blob(["old"]),
    "MODELS/remove.bin": new Blob(["remove"]),
    "ASSETS/data.bin": new Blob([new Uint8Array([0, 255, 128])]),
};
async function seed(root: FileSystemDirectoryHandle, files: Record<string, Blob>) {
    for (const [path, blob] of Object.entries(files)) {
        const parts = path.split("/");
        const name = parts.pop()!;
        let parent = root;
        for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
        const handle = await parent.getFileHandle(name, { create: true });
        const writer = await handle.createWritable();
        await writer.write(blob);
        await writer.close();
    }
    await root.getDirectoryHandle("EMPTY", { create: true });
}
function context(id: string) {
    const value = contexts.get(id);
    if (!value) throw new Error("Missing synthetic test context.");
    return value;
}
async function handles(testRoot: string) {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(testRoot);
    return {
        root,
        targetHandle: await root.getDirectoryHandle("target"),
        recoveryParent: await root.getDirectoryHandle("recovery"),
    };
}
export async function prepare() {
    const testRoot = `r01-test-${crypto.randomUUID()}`;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(testRoot, { create: true });
    const targetHandle = await root.getDirectoryHandle("target", { create: true });
    const recoveryParent = await root.getDirectoryHandle("recovery", { create: true });
    await seed(targetHandle, original);
    const target = createNativeOperationTarget(targetHandle);
    const source = await verifiedSource({ "MODELS/one.bin": new Blob(["new"]), "MODELS/add.bin": new Blob(["added"]) });
    const plan = await planFileOperations(source, target, {
        files: ["MODELS/one.bin", "MODELS/add.bin"],
        deleteFiles: ["MODELS/remove.bin"],
    });
    contexts.set(plan.id, { testRoot, targetHandle, recoveryParent, target, plan });
    return { id: plan.id, testRoot };
}
export async function execute(id: string, cancelAfterFirst = false) {
    const value = context(id);
    const abort = new AbortController();
    const report = await executeFilePlan(
        value.plan,
        async (target, session, signal) => {
            const store = await createOfflineRecoveryStore(target, value.recoveryParent, session, signal);
            value.store = store;
            return store;
        },
        { reviewed: true, signal: abort.signal, onProgress: cancelAfterFirst ? () => abort.abort() : undefined },
    );
    return report;
}
async function contents(root: FileSystemDirectoryHandle) {
    const models = await root.getDirectoryHandle("MODELS");
    async function text(name: string) {
        try {
            return await (await (await models.getFileHandle(name)).getFile()).text();
        } catch (error) {
            if (error instanceof Error && error.name === "NotFoundError") return null;
            throw error;
        }
    }
    return {
        one: await text("one.bin"),
        added: await text("add.bin"),
        removed: await text("remove.bin"),
        radio: await (
            await (await (await root.getDirectoryHandle("RADIO")).getFileHandle("radio.yml")).getFile()
        ).text(),
        assetSha256: await sha256Blob(
            await (await (await root.getDirectoryHandle("ASSETS")).getFileHandle("data.bin")).getFile(),
        ),
        empty: (await root.getDirectoryHandle("EMPTY")).name,
    };
}
export async function state(testRoot: string) {
    return contents((await handles(testRoot)).targetHandle);
}
export async function retainedOriginal(id: string) {
    const store = context(id).store;
    if (!store) throw new Error("No recovery store was created.");
    const original = await inspectBackup(await store.readArtifact("original.zip", BACKUP_LIMITS.maxArchiveBytes));
    const file = original.entries.find((item) => item.entry.path === "MODELS/one.bin");
    if (!file?.data) throw new Error("Original backup model is missing.");
    return file.data.text();
}
export async function resume(id: string, testRoot: string) {
    const { targetHandle, recoveryParent } = await handles(testRoot);
    const target = createNativeOperationTarget(targetHandle);
    const store = await openOfflineRecoveryStore(id, target, recoveryParent);
    const inspection = await inspectFileRecovery(store, target);
    const report = await resumeFileRecovery(inspection, { reviewed: true });
    return { inspection, report, state: await contents(targetHandle), oneWriters };
}
let oneWriters = 0;
export function observeOneWriters(failure: "none" | "after-close" | "partial" = "none") {
    oneWriters = 0;
    const originalCreate = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
        const writer = await originalCreate.call(this, options);
        if (this.name === "one.bin") {
            oneWriters++;
            if (failure !== "none") {
                writer.abort = async () => {
                    throw new DOMException("Synthetic writer abort failure.", "InvalidStateError");
                };
                const close = writer.close.bind(writer);
                writer.close = async () => {
                    await close();
                    if (failure === "partial") {
                        const partial = await originalCreate.call(this, { keepExistingData: false });
                        await partial.write(new Blob(["unknown partial bytes"]));
                        await partial.close();
                    }
                    throw new DOMException("Synthetic target close failure.", "QuotaExceededError");
                };
            }
        }
        return writer;
    };
}
export async function wrongTarget(id: string, testRoot: string) {
    const { root, recoveryParent, targetHandle } = await handles(testRoot);
    const copyParent = await root.getDirectoryHandle("copy", { create: true });
    const clone = await copyParent.getDirectoryHandle("target", { create: true });
    const current = await contents(targetHandle);
    await seed(clone, { ...original, "MODELS/one.bin": new Blob([current.one!]) });
    return openOfflineRecoveryStore(id, createNativeOperationTarget(clone), recoveryParent);
}
export async function forgetBindings() {
    await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(RECOVERY_DATABASE_NAME);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("Test binding deletion is blocked."));
    });
}
export async function fakeCompletionFlag(id: string) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(RECOVERY_DATABASE_NAME, 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction("bindings", "readwrite");
            const store = tx.objectStore("bindings");
            const request = store.get(id);
            request.onsuccess = () => store.put({ ...request.result, complete: true });
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
            tx.onerror = () => reject(tx.error);
        });
    } finally {
        db.close();
    }
}
export async function newPlanForExisting(id: string) {
    const value = context(id);
    const source = await verifiedSource({ "MODELS/one.bin": new Blob(["new"]), "MODELS/add.bin": new Blob(["added"]) });
    const plan = await planFileOperations(source, value.target, {
        files: ["MODELS/one.bin", "MODELS/add.bin"],
        deleteFiles: ["MODELS/remove.bin"],
    });
    return executeFilePlan(
        plan,
        (target, session, signal) => createOfflineRecoveryStore(target, value.recoveryParent, session, signal),
        { reviewed: true },
    );
}
let lease: { release: () => void; done: Promise<void> } | undefined;
export async function holdLease(id: string) {
    if (lease) throw new Error("A test lease is already held.");
    let acquired: () => void = () => {
        throw new Error("Test admission was not initialized.");
    };
    const ready = new Promise<void>((resolve) => {
        acquired = resolve;
    });
    let release: () => void = () => {
        throw new Error("Test lease was not initialized.");
    };
    const waiting = new Promise<void>((resolve) => {
        release = resolve;
    });
    const done = context(id).target.exclusive(async () => {
        acquired();
        await waiting;
    });
    lease = { release, done };
    await ready;
}
export async function releaseLease() {
    if (!lease) throw new Error("No test lease is held.");
    const active = lease;
    lease = undefined;
    active.release();
    await active.done;
}
