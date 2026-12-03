import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { generateBackup } from "../../src/features/backups/archive";
import { inspectBackup } from "../../src/features/backups/inspection";
import { newRestoreFolderName, restoreNative } from "../../src/features/backups/nativeRestore";
import * as native from "../../src/features/backups/nativeRestore";
import { restoreCapability, selectRestoreParent } from "../../src/services/storage/destination";
import * as destination from "../../src/services/storage/destination";
import type { RestoreDirectoryHandle, RestoreFileHandle, RestoreWriter } from "../../src/services/storage/destination";
import NativeRestore from "../../src/features/backups/NativeRestore.vue";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

type Hook = (operation: string, path: string, handle: Directory | DestinationFile) => void | Promise<void>;
class Directory implements RestoreDirectoryHandle {
    readonly kind = "directory";
    readonly children = new Map<string, Directory | DestinationFile>();
    constructor(
        readonly name: string,
        readonly path = "",
        readonly hook: Hook = () => {},
    ) {}
    async isSameEntry(other: RestoreDirectoryHandle | RestoreFileHandle) {
        return this === other;
    }
    async *values() {
        await this.hook("list", this.path, this);
        yield* this.children.values();
    }
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
        const path = `${this.path}/${name}`;
        await this.hook(options?.create ? "create-directory" : "find-directory", path, this);
        let child = this.children.get(name);
        if (!child && options?.create) {
            child = new Directory(name, path, this.hook);
            this.children.set(name, child);
        }
        if (!child) throw new DOMException("Missing", "NotFoundError");
        if (child.kind !== "directory") throw new DOMException("Existing file", "TypeMismatchError");
        return child;
    }
    async getFileHandle(name: string, options?: { create?: boolean }) {
        const path = `${this.path}/${name}`;
        await this.hook(options?.create ? "create-file" : "find-file", path, this);
        let child = this.children.get(name);
        if (!child && options?.create) {
            child = new DestinationFile(name, path, this.hook);
            this.children.set(name, child);
        }
        if (!child) throw new DOMException("Missing", "NotFoundError");
        if (child.kind !== "file") throw new DOMException("Existing directory", "TypeMismatchError");
        return child;
    }
}
class DestinationFile implements RestoreFileHandle {
    readonly kind = "file";
    data = new Blob();
    constructor(
        readonly name: string,
        readonly path: string,
        readonly hook: Hook,
    ) {}
    async isSameEntry(other: RestoreDirectoryHandle | RestoreFileHandle) {
        return this === other;
    }
    async getFile() {
        await this.hook("read", this.path, this);
        return new File([this.data], this.name);
    }
    async createWritable(options: { keepExistingData: false }): Promise<RestoreWriter> {
        expect(options).toEqual({ keepExistingData: false });
        await this.hook("open", this.path, this);
        let pending = new Blob();
        return {
            write: async (data) => {
                await this.hook("write", this.path, this);
                pending = data;
            },
            close: async () => {
                await this.hook("close", this.path, this);
                this.data = pending;
            },
            abort: async () => {
                await this.hook("abort", this.path, this);
            },
        };
    }
}

async function backup(scope: "full" | "configuration" = "full", name = "unknown.bin", empty = false) {
    const workspace = await captureWorkspace({
        kind: "directory",
        directory: memoryDirectory(
            "SD",
            empty
                ? []
                : [
                      {
                          kind: "directory",
                          directory: memoryDirectory("MODELS", [
                              { kind: "directory", directory: memoryDirectory("EMPTY", []) },
                              { kind: "file", file: memoryFile("zero.bin", []) },
                          ]),
                      },
                      { kind: "file", file: memoryFile(name, [new Uint8Array([0, 255, 128, 1])]) },
                      { kind: "file", file: memoryFile("manifest.json", ['{"original":true}']) },
                  ],
        ),
    });
    const generated = await generateBackup(workspace, { scope, filename: "saved.zip", outsideSource: true });
    return inspectBackup(generated.blob);
}
enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("showDirectoryPicker", vi.fn());
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };

describe("destination-only native offline restoration", () => {
    it("reconstructs and reads back every original file and empty directory without container metadata", async () => {
        const parent = new Directory("OFFLINE");
        const verified = await backup();
        const name = newRestoreFolderName();
        const report = await restoreNative(verified, parent, name);
        expect(report.outcome).toBe("verified");
        expect(report.entries.every((entry) => entry.state === "verified")).toBe(true);
        expect([...parent.children.keys()]).toEqual([name]);
        const root = await parent.getDirectoryHandle(name);
        expect([...root.children.keys()].sort()).toEqual(["MODELS", "manifest.json", "unknown.bin"]);
        expect((await (await root.getDirectoryHandle("MODELS")).getDirectoryHandle("EMPTY")).children.size).toBe(0);
        expect((await (await root.getFileHandle("unknown.bin")).getFile()).size).toBe(4);
        expect((await (await (await root.getDirectoryHandle("MODELS")).getFileHandle("zero.bin")).getFile()).size).toBe(
            0,
        );
    });

    it("respects scope exclusions and supports a completely empty tree", async () => {
        const parent = new Directory("OFFLINE");
        const name = newRestoreFolderName();
        expect((await restoreNative(await backup("configuration"), parent, name)).outcome).toBe("verified");
        expect([...(await parent.getDirectoryHandle(name)).children.keys()]).toEqual(["MODELS"]);
        const emptyName = newRestoreFolderName();
        expect((await restoreNative(await backup("full", "unused", true), parent, emptyName)).outcome).toBe("verified");
        expect((await parent.getDirectoryHandle(emptyName)).children.size).toBe(0);
    });

    it("preflights real verification, portable paths and the reviewed name before creating anything", async () => {
        const parent = new Directory("OFFLINE");
        const verified = await backup();
        for (const [payload, name] of [
            [{ ...verified }, newRestoreFolderName()],
            [await backup("full", "CON.txt"), newRestoreFolderName()],
            [verified, "../unsafe"],
        ] as const) {
            expect((await restoreNative(payload, parent, name)).folderState).toBe("not-created");
        }
        expect(parent.children.size).toBe(0);
    });

    it("refuses existing/aliased child names and never resumes a completed or partial destination", async () => {
        const parent = new Directory("OFFLINE");
        const verified = await backup();
        const name = newRestoreFolderName();
        const existing = new Directory(name.toUpperCase());
        parent.children.set(existing.name, existing);
        expect((await restoreNative(verified, parent, name)).folderState).toBe("not-created");
        expect(existing.children.size).toBe(0);
        parent.children.clear();
        expect((await restoreNative(verified, parent, name)).outcome).toBe("verified");
        expect((await restoreNative(verified, parent, name)).folderState).toBe("not-created");
    });

    it("stops if an apparently new folder is nonempty or a file appears before creation", async () => {
        const verified = await backup();
        const name = newRestoreFolderName();
        const parent = new Directory("OFFLINE", "", (op, path, handle) => {
            if (op === "create-directory" && path === `/${name}` && handle instanceof Directory) {
                const raced = new Directory(name, path);
                raced.children.set("existing.txt", new DestinationFile("existing.txt", "", () => {}));
                handle.children.set(name, raced);
            }
        });
        const report = await restoreNative(verified, parent, name);
        expect(report.outcome).toBe("failed");
        expect(report.failure?.message).toContain("not empty");
        expect((await parent.getDirectoryHandle(name)).children.size).toBe(1);

        const conflict = new Directory("OFFLINE", "", (op, path, handle) => {
            if (op === "find-directory" && path.endsWith("/unknown.bin") && handle instanceof Directory) {
                const file = new DestinationFile("unknown.bin", path, () => {});
                file.data = new Blob(["existing"]);
                handle.children.set("unknown.bin", file);
            }
        });
        const failed = await restoreNative(verified, conflict, newRestoreFolderName());
        expect(failed.failure?.stage).toBe("conflict-check");
        expect(failed.entries.find((entry) => entry.path === "unknown.bin")?.state).toBe("pending");
    });

    it.each(["open", "write", "close", "read"])(
        "reports %s failures, partial output and untouched entries",
        async (operation) => {
            const verified = await backup();
            let reads = 0;
            const parent = new Directory("OFFLINE", "", (op, _path, handle) => {
                if (op === "read") reads++;
                if (op === operation && (operation !== "read" || reads === 2)) {
                    throw new DOMException("Destination disconnected or permission lost", "NotAllowedError");
                }
                if (op === "abort" && handle instanceof DestinationFile && operation === "write") {
                    throw new Error("Abort also failed");
                }
            });
            const report = await restoreNative(verified, parent, newRestoreFolderName());
            expect(report.outcome).toBe("failed");
            expect(report.folderState).toBe("created");
            expect(report.failure?.message).toContain("permission lost");
            expect(report.entries.some((entry) => entry.state === "pending")).toBe(true);
            expect(report.entries.some((entry) => entry.state === "failed")).toBe(true);
            if (operation === "write") expect(report.abortFailure).toBe("Abort also failed");
            expect(parent.children.size).toBe(1);
        },
    );

    it("aborts an open writer on cancellation and keeps an honest partial report", async () => {
        const verified = await backup();
        const abort = new AbortController();
        const operations: string[] = [];
        const parent = new Directory("OFFLINE", "", (op) => {
            operations.push(op);
            if (op === "write") abort.abort();
        });
        const report = await restoreNative(verified, parent, newRestoreFolderName(), { signal: abort.signal });
        expect(report.outcome).toBe("cancelled");
        expect(report.failure?.stage).toBe("write");
        expect(operations).toContain("abort");
        expect(operations).not.toContain("close");
        expect(report.entries.some((entry) => entry.state === "pending")).toBe(true);
        expect(parent.children.size).toBe(1);
    });

    it("distinguishes no-write cancellation/denial from uncertain folder creation failures", async () => {
        const verified = await backup();
        const abort = new AbortController();
        abort.abort();
        const parent = new Directory("OFFLINE");
        const cancelled = await restoreNative(verified, parent, newRestoreFolderName(), { signal: abort.signal });
        expect(cancelled).toMatchObject({ outcome: "cancelled", folderState: "not-created" });
        for (const [operation, folderState] of [
            ["list", "not-created"],
            ["create-directory", "creation-attempted"],
        ]) {
            const denied = new Directory("OFFLINE", "", (op) => {
                if (op === operation) throw new DOMException("Permission denied", "NotAllowedError");
            });
            expect(await restoreNative(verified, denied, newRestoreFolderName())).toMatchObject({
                outcome: "failed",
                folderState,
                failure: { message: expect.stringContaining("Permission denied") },
            });
            expect(denied.children.size).toBe(0);
        }
    });

    it("stops further writes if the new root is replaced during reconstruction", async () => {
        const verified = await backup();
        const parent = new Directory("OFFLINE");
        const name = newRestoreFolderName();
        const replacement = new Directory(name);
        const report = await restoreNative(verified, parent, name, {
            onProgress() {
                parent.children.set(name, replacement);
            },
        });
        expect(report.outcome).toBe("failed");
        expect(report.failure?.message).toContain("replaced or renamed");
        expect(replacement.children.size).toBe(0);
        expect(report.entries.some((entry) => entry.state === "pending")).toBe(true);
    });

    it("detects corrupt readback and later injected or missing entries instead of reporting success", async () => {
        const verified = await backup();
        let closed = false;
        const corrupted = new Directory("OFFLINE", "", (op, _path, handle) => {
            if (op === "close") closed = true;
            if (op === "read" && closed && handle instanceof DestinationFile) handle.data = new Blob(["xxxx"]);
        });
        expect((await restoreNative(verified, corrupted, newRestoreFolderName())).failure?.message).toContain(
            "SHA-256",
        );
        for (const mutation of ["extra", "missing"] as const) {
            const parent = new Directory("OFFLINE");
            const name = newRestoreFolderName();
            const report = await restoreNative(verified, parent, name, {
                onProgress(_path, completed, total) {
                    if (completed !== total) return;
                    const root = parent.children.get(name);
                    if (!(root instanceof Directory)) throw new Error("Missing test root");
                    if (mutation === "extra") root.children.set("unexpected", new Directory("unexpected"));
                    else root.children.delete("unknown.bin");
                },
            });
            expect(report.outcome).toBe("failed");
            expect(report.failure?.stage).toBe("verify-tree");
            expect(report.failure?.message).toMatch(/Unexpected|Missing/);
        }
    });

    it("uses only the explicit destination picker with readwrite mode, never the source port", async () => {
        const parent = new Directory("OFFLINE");
        const picker = vi.fn().mockResolvedValue(parent);
        expect(await selectRestoreParent({ isSecureContext: true, showDirectoryPicker: picker })).toBe(parent);
        expect(picker).toHaveBeenCalledWith({ mode: "readwrite" });
        expect(restoreCapability({ isSecureContext: false, showDirectoryPicker: picker }).available).toBe(false);
    });

    it("separates permission selection, review, start and single-use retry names in the UI", async () => {
        const parent = new Directory("OFFLINE");
        const picker = vi.spyOn(destination, "selectRestoreParent").mockResolvedValue(parent);
        const wrapper = mount(NativeRestore, { props: { backup: await backup(), busy: false }, global });
        const button = (text: string) => wrapper.findAll("button").find((item) => item.text() === text)!;
        expect(button("Select offline parent (read/write)").attributes("disabled")).toBeDefined();
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await button("Select offline parent (read/write)").trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("New child to create:"));
        expect(picker).toHaveBeenCalledOnce();
        expect(parent.children.size).toBe(0);
        await button("Create and verify new offline folder").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Native restore status"]').text()).toContain("Offline folder verified"),
        );
        expect(wrapper.get('[aria-label="Offline restore report"]').text()).toContain("verified");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        expect(button("Create and verify new offline folder").attributes("disabled")).toBeDefined();
        const first = [...parent.children.keys()][0];
        await button("Review another new folder").trigger("click");
        expect(wrapper.text()).not.toContain(`New child to create: ${first}`);
        await wrapper.setProps({ backup: await backup("configuration") });
        expect(wrapper.find('[aria-label="Offline restore report"]').exists()).toBe(false);
        expect(parent.children.size).toBe(1);
    });

    it("surfaces picker cancellation and denied write permission without creating output", async () => {
        const picker = vi.spyOn(destination, "selectRestoreParent");
        const wrapper = mount(NativeRestore, { props: { backup: await backup(), busy: false }, global });
        await wrapper.get('input[type="checkbox"]').setValue(true);
        const select = () =>
            wrapper.findAll("button").find((item) => item.text() === "Select offline parent (read/write)")!;
        picker.mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
        await select().trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Native restore status"]').text()).toContain("selection cancelled"),
        );
        picker.mockRejectedValueOnce(new DOMException("Write permission denied", "NotAllowedError"));
        await select().trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("Write permission denied"));
        expect(wrapper.text()).not.toContain("New child to create:");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
    });

    it("aborts a running restore on backup change without publishing stale success or releasing busy early", async () => {
        const parent = new Directory("OFFLINE");
        vi.spyOn(destination, "selectRestoreParent").mockResolvedValue(parent);
        let release!: () => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(native, "restoreNative").mockImplementation(async (_backup, _parent, folderName, options) => {
            signal = options?.signal;
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return { parentName: parent.name, folderName, outcome: "verified", folderState: "created", entries: [] };
        });
        const wrapper = mount(NativeRestore, { props: { backup: await backup(), busy: false }, global });
        await wrapper.get('input[type="checkbox"]').setValue(true);
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Select offline parent (read/write)")!
            .trigger("click");
        await vi.waitFor(() => expect(wrapper.text()).toContain("New child to create:"));
        await wrapper
            .findAll("button")
            .find((item) => item.text() === "Create and verify new offline folder")!
            .trigger("click");
        const next = await backup("configuration");
        await wrapper.setProps({ backup: next });
        expect(signal?.aborted).toBe(true);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release();
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
        expect(wrapper.find('[aria-label="Offline restore report"]').exists()).toBe(false);
    });
});
