import { captureWorkspace } from "../../../src/features/workspaces/workspace";
import { generateBackup } from "../../../src/features/backups/archive";
import { inspectBackup } from "../../../src/features/backups/inspection";
import type {
    FileOperation,
    OperationTarget,
    RecoveryCheckpoint,
    RecoveryStore,
} from "../../../src/features/operations/operations";
import { recoveryEventName } from "../../../src/features/operations/operations";
import { sha256Blob } from "../../../src/services/storage/digest";
import { readBlobBytes } from "../../../src/services/storage/snapshot";
import type { LocalDirectory, LocalEntry } from "../../../src/services/storage/local";

export const blobText = async (blob: Blob) => new TextDecoder().decode(await readBlobBytes(blob));
export class MemoryDevice {
    readonly files = new Map<string, Blob>();
    readonly directories = new Set<string>();
    constructor(files: Record<string, Blob>, directories: readonly string[] = []) {
        for (const [path, blob] of Object.entries(files)) {
            this.files.set(path, blob);
            const parts = path.split("/");
            parts.pop();
            for (let count = 1; count <= parts.length; count++) this.directories.add(parts.slice(0, count).join("/"));
        }
        for (const path of directories) this.directories.add(path);
    }
    directory(prefix = "", name = "target"): LocalDirectory {
        const directories = this.directories;
        const files = this.files;
        const childDirectory = (path: string, childName: string) => this.directory(path, childName);
        return {
            name,
            async *entries() {
                const children: LocalEntry[] = [];
                const base = prefix ? `${prefix}/` : "";
                for (const path of directories) {
                    const tail = path.slice(base.length);
                    if (path.startsWith(base) && tail && !tail.includes("/"))
                        children.push({ kind: "directory", directory: childDirectory(path, tail) });
                }
                for (const [path, data] of files) {
                    const tail = path.slice(base.length);
                    if (path.startsWith(base) && tail && !tail.includes("/"))
                        children.push({
                            kind: "file",
                            file: {
                                name: tail,
                                size: data.size,
                                type: data.type,
                                async getBlob() {
                                    return data;
                                },
                            },
                        });
                }
                yield* children;
            },
        };
    }
}
export class MemoryTarget implements OperationTarget {
    readonly name = "target";
    captures = 0;
    readonly attempts: string[] = [];
    onApply?: (operation: FileOperation, payload: Blob | null) => Promise<void>;
    onCapture?: () => void;
    private busy = false;
    constructor(readonly device: MemoryDevice) {}
    async exclusive<T>(action: () => Promise<T>) {
        if (this.busy) throw new Error("Target lease is busy.");
        this.busy = true;
        try {
            return await action();
        } finally {
            this.busy = false;
        }
    }
    async capture(signal?: AbortSignal) {
        this.captures++;
        this.onCapture?.();
        return captureWorkspace({ kind: "directory", directory: this.device.directory() }, { signal });
    }
    async readFile(path: string) {
        if (this.device.directories.has(path)) throw new Error("Target kind changed to directory.");
        return this.device.files.get(path) ?? null;
    }
    async applyFile(operation: FileOperation, payload: Blob | null) {
        this.attempts.push(operation.path);
        const current = this.device.files.get(operation.path);
        if (
            operation.before
                ? !current ||
                  current.size !== operation.before.size ||
                  (await sha256Blob(current)) !== operation.before.sha256
                : Boolean(current)
        )
            throw new Error("Target baseline changed at writer admission.");
        if (this.onApply) return this.onApply(operation, payload);
        this.commit(operation, payload);
    }
    commit(operation: FileOperation, payload: Blob | null) {
        if (operation.kind === "delete") this.device.files.delete(operation.path);
        else if (payload) this.device.files.set(operation.path, payload);
        else throw new Error("Missing replacement bytes.");
    }
}
export class MemoryRecoveryStore implements RecoveryStore {
    readonly artifacts = new Map<string, Blob>();
    readonly events: string[] = [];
    readonly location: string;
    head: RecoveryCheckpoint = { planSha256: "", sequence: -1, sha256: null, journalBytes: 0 };
    failEvent?: string;
    partialEvent?: string;
    failArtifact?: string;
    bindingsAvailable = true;
    constructor(
        readonly target: MemoryTarget,
        id: string,
    ) {
        this.location = `offline/edgetx-recovery-${id}`;
    }
    async retainArtifact(name: string, blob: Blob) {
        if (this.failArtifact === name) throw new DOMException("Recovery quota failed.", "QuotaExceededError");
        if (this.artifacts.has(name)) throw new Error("Recovery overwrite is blocked.");
        this.artifacts.set(name, blob);
    }
    async readArtifact(name: string, maximum: number) {
        const data = this.artifacts.get(name);
        if (!data || data.size > maximum) throw new Error(`Missing/over-limit artifact: ${name}.`);
        return data;
    }
    async listArtifacts() {
        return [...this.artifacts.keys()];
    }
    async anchorPlan(sha256: string) {
        this.head = { ...this.head, planSha256: sha256 };
    }
    async checkpoint() {
        if (!this.bindingsAvailable) throw new Error("Recovery handle bindings were cleared.");
        return Object.freeze({ ...this.head });
    }
    async appendEvent(blob: Blob, expected: RecoveryCheckpoint) {
        const event = JSON.parse(await blobText(blob)) as {
            kind: string;
            sequence: number;
            previousSha256: string | null;
        };
        if (expected.sequence !== this.head.sequence || expected.sha256 !== this.head.sha256)
            throw new Error("Checkpoint changed.");
        if (this.failEvent === event.kind) throw new Error("Journal persistence failed.");
        const name = recoveryEventName(event.sequence);
        if (this.artifacts.has(name)) throw new Error("Journal overwrite blocked.");
        this.artifacts.set(name, blob);
        if (this.partialEvent === event.kind) throw new Error("Journal file retained but checkpoint failed.");
        this.events.push(event.kind);
        this.head = {
            ...this.head,
            sequence: event.sequence,
            sha256: await sha256Blob(blob),
            journalBytes: this.head.journalBytes + blob.size,
        };
    }
    async assertTarget(target: OperationTarget) {
        if (!this.bindingsAvailable) throw new Error("Recovery handle bindings were cleared.");
        if (!(target instanceof MemoryTarget) || target.device !== this.target.device)
            throw new Error("The same bound target is required; names are not identity.");
    }
}
export async function verifiedSource(files: Record<string, Blob>) {
    const device = new MemoryDevice(files);
    const workspace = await captureWorkspace({ kind: "directory", directory: device.directory("", "source") });
    const generated = await generateBackup(workspace, { scope: "full", filename: "source.zip", outsideSource: true });
    return inspectBackup(generated.blob);
}
