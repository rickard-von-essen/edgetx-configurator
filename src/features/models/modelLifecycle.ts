import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import type { NativeDocument, NativeEdit } from "../../domain/edgetx/nativeYaml";
import { patchPocketActiveSlot } from "../../domain/edgetx/radioSettings";
import { pocketDefaultBytes, POCKET_DEFAULT_SOURCE } from "../../domain/edgetx/pocketDefault";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { checkCaptureCancellation, readBlobBytes, snapshotBlob } from "../../services/storage/snapshot";
import { checkedCompanionNotesPath, originalEtx, qualifyEtx } from "../companion/document";
import { ETX_LIMITS, etxPath } from "../companion/zip";
import { portableName } from "../backups/inventory";
import { storedZip } from "../backups/storedZip";
import type { RawWorkspace, WorkspaceEntry, WorkspaceFile } from "../workspaces/workspace";
import { createModelNameExportBytes, modelExportSha256, prepareModelNameExport } from "./modelNameExport";
import { prepareModelNotes } from "./modelBundle";
import { prepareInputLineExport } from "./modelInputLineExport";
import type { InputLinePlan } from "./modelInputLines";
import { prepareInputCurveExport } from "./modelInputCurveExport";
import type { InputCurvePlan } from "./modelInputCurves";
import { prepareInputInsertionExport } from "./modelInputInsertionExport";
import type { InputInsertionPlan } from "./modelInputInsertion";
import { prepareMixExport } from "./modelMixExport";
import type { MixPlan } from "./modelMixes";
import { prepareMixWorkbenchExport } from "./modelMixWorkbenchExport";
import type { MixWorkbenchPlan } from "./modelMixWorkbench";
import { createOutputsExportBytes } from "./modelOutputsExport";
import type { ModelOutputsPlan } from "./modelOutputs";
import type { NotesSelection } from "./notesDraft";

export const MODEL_LIFECYCLE_LIMITS = Object.freeze({ slots: POCKET_2_12_4.modelSlots, history: 100 });
export interface LifecycleModel {
    readonly id: number;
    readonly slot: number;
    readonly name: string;
    readonly file: WorkspaceFile;
    readonly rf: readonly string[];
}

export async function inspectLifecycleImport(blob: Blob, profileId: string, signal?: AbortSignal) {
    if (blob.size > NATIVE_YAML_LIMITS.bytes) throw new Error("Model import is limited to 1 MiB.");
    const captured = await snapshotBlob(blob, signal);
    const bytes = new Uint8Array(await readBlobBytes(captured, signal));
    const doc = qualified(bytes, profileId, "model");
    const record = modelRecord(
        Object.freeze({
            id: 0,
            kind: "file",
            path: slotPath(0),
            name: "model00.yml",
            size: captured.size,
            type: "",
            data: captured,
            diagnostics: Object.freeze([]),
        }),
        0,
        doc,
    );
    const sha256 = await modelExportSha256(bytes);
    checkCaptureCancellation(signal);
    return Object.freeze({ blob: captured, name: record.name, rf: record.rf, sha256 });
}
interface Frame {
    readonly workspace: RawWorkspace;
    readonly models: readonly LifecycleModel[];
    readonly activeId: number;
    readonly dirty: boolean;
}
export interface LifecycleState extends Frame {
    readonly revision: number;
    readonly undoSteps: number;
    readonly redoSteps: number;
    readonly discardedUndoSteps: number;
    readonly operations: readonly string[];
    readonly warnings: readonly string[];
}
export interface LifecycleReview {
    readonly reviewed: boolean;
    readonly signal?: AbortSignal;
}
export interface LifecycleEdit extends LifecycleReview {
    readonly name: string;
    readonly edits?: readonly NativeEdit[];
    readonly notes?: NotesSelection;
}

function slotPath(slot: number) {
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= MODEL_LIFECYCLE_LIMITS.slots)
        throw new Error("Pocket model slots must be explicit integers 0 through 59.");
    return `MODELS/model${String(slot).padStart(2, "0")}.yml`;
}
function qualified(bytes: Uint8Array, profileId: string, kind: "model" | "radio") {
    const doc = inspectNativeYaml(bytes, { profileId });
    if (
        doc.kind !== kind ||
        doc.mode !== "verification-only" ||
        (kind === "model" && doc.scalarText(["header", "labels"]))
    )
        throw new Error(`Unqualified ${kind}: ${doc.diagnostics.map((item) => item.message).join(" ")}`);
    return doc;
}
export function reviewModelRf(doc: NativeDocument): readonly string[] {
    const rf: string[] = [];
    const modules = doc.childKeys(["moduleData"]);
    if (!modules?.length)
        rf.push(
            doc.childKeys(["header", "modelId"]) === undefined
                ? "RF/module and receiver-ID declarations are omitted; no binding, enabled RF or absence of conflicts is inferred."
                : "RF modules are omitted but receiver IDs are present; identity/protocol and potential conflicts are unknown.",
        );
    for (const key of modules ?? []) {
        const type = doc.scalarText(["moduleData", key, "type"]);
        const id = doc.scalarText(["moduleData", key, "modelId"]) ?? doc.scalarText(["header", "modelId", key]);
        rf.push(
            type && id && /^\d+$/u.test(id)
                ? `Module ${key}: ${type}, receiver ID ${id} (unchanged).`
                : `Module ${key}: identity/protocol unknown; compatibility and conflicts cannot be ruled out.`,
        );
        if (type !== "TYPE_CROSSFIRE")
            rf.push(
                `Module ${key}: protocol/hardware compatibility is unqualified; potential conflicts remain unknown.`,
            );
    }
    return Object.freeze(rf);
}
function modelRecord(file: WorkspaceFile, slot: number, doc: NativeDocument): LifecycleModel {
    return Object.freeze({
        id: file.id,
        slot,
        name: doc.scalarText(["header", "name"])!,
        file,
        rf: reviewModelRf(doc),
    });
}
export function reviewModelRfConflicts(models: readonly Pick<LifecycleModel, "slot" | "rf">[]) {
    const result = [
        "RF fields and receiver IDs are never rebound, enabled or rewritten. Review all copied identities; hardware compatibility is unverified.",
        "Notes and unknown assets are retained. Name association does not prove ownership; deletion removes model membership only.",
    ];
    const identities = new Map<string, number>();
    for (const model of models)
        for (const rf of model.rf) {
            result.push(`Slot ${model.slot}: ${rf}`);
            const match = /: (.+), receiver ID (\d+) /u.exec(rf);
            if (!match) continue;
            const key = `${match[1]}:${Number(match[2])}`;
            const other = identities.get(key);
            if (other !== undefined && other !== model.slot)
                result.push(`Potential RF identity conflict between slots ${other} and ${model.slot}: ${key}.`);
            identities.set(key, model.slot);
        }
    return Object.freeze(result);
}
function checkPaths(entries: readonly WorkspaceEntry[]) {
    if (entries.length > ETX_LIMITS.entries) throw new Error("ETX member count limit exceeded.");
    const paths = new Map<string, WorkspaceEntry>();
    let metadataBytes = 0;
    for (const entry of entries) {
        etxPath(entry.path);
        metadataBytes += 46 + new TextEncoder().encode(entry.path).length + (entry.kind === "directory" ? 1 : 0);
        if (metadataBytes > ETX_LIMITS.metadataBytes) throw new Error("ETX central metadata limit exceeded.");
        const key = portableName(entry.path);
        if (paths.has(key)) throw new Error(`ETX path/type/case/Unicode collision: ${entry.path}.`);
        paths.set(key, entry);
    }
    for (const [key, entry] of paths) {
        const parts = key.split("/");
        for (let count = 1; count < parts.length; count++)
            if (paths.get(parts.slice(0, count).join("/"))?.kind === "file")
                throw new Error(`ETX member parent is a file: ${entry.path}.`);
    }
}
function workspaceWith(original: RawWorkspace, entries: readonly WorkspaceEntry[]): RawWorkspace {
    checkPaths(entries);
    let capturedBytes = 0;
    let capturedFiles = 0;
    for (const entry of entries)
        if (entry.kind === "file") {
            if (!entry.data || entry.size !== entry.data.size || entry.data.size > ETX_LIMITS.memberBytes)
                throw new Error(`Incomplete or over-limit member: ${entry.path}.`);
            capturedBytes += entry.data.size;
            capturedFiles++;
        }
    if (capturedBytes > ETX_LIMITS.totalBytes) throw new Error("ETX expanded byte limit exceeded.");
    return Object.freeze({ ...original, entries: Object.freeze([...entries]), capturedBytes, capturedFiles });
}
function fileWith(file: WorkspaceFile, path: string, data: Blob, id = file.id): WorkspaceFile {
    return Object.freeze({ ...file, id, path, name: path.slice(path.lastIndexOf("/") + 1), size: data.size, data });
}
async function sameInventory(a: RawWorkspace, b: RawWorkspace, signal?: AbortSignal) {
    if (a.entries.length !== b.entries.length) return false;
    const other = new Map(b.entries.map((entry) => [entry.path, entry]));
    for (const entry of a.entries) {
        checkCaptureCancellation(signal);
        const match = other.get(entry.path);
        if (!match || match.kind !== entry.kind) return false;
        if (entry.kind !== "file" || match.kind !== "file" || entry.data === match.data) continue;
        if (entry.size !== match.size || !entry.data || !match.data) return false;
        if (
            (await modelExportSha256(new Uint8Array(await readBlobBytes(entry.data, signal)))) !==
            (await modelExportSha256(new Uint8Array(await readBlobBytes(match.data, signal))))
        )
            return false;
    }
    return true;
}
export async function createModelLifecycle(workspace: RawWorkspace, profileId: string, signal?: AbortSignal) {
    const source = originalEtx(workspace);
    const issues = await qualifyEtx(workspace, profileId, signal);
    if (issues.length) throw new Error(issues.join(" "));
    const foundRadio = workspace.entries.find((entry) => entry.path === "RADIO/radio.yml");
    if (foundRadio?.kind !== "file" || !foundRadio.data) throw new Error("Missing captured radio.");
    const radio: WorkspaceFile = foundRadio;
    const radioBytes = new Uint8Array(await readBlobBytes(foundRadio.data, signal));
    const radioDoc = qualified(radioBytes, profileId, "radio");
    const models: LifecycleModel[] = [];
    for (const entry of workspace.entries) {
        if (entry.kind !== "file" || !/^MODELS\/model\d{2}\.yml$/u.test(entry.path)) continue;
        const slot = Number(entry.name.slice(5, 7));
        slotPath(slot);
        if (!entry.data) throw new Error("Missing captured model bytes.");
        models.push(
            modelRecord(
                entry,
                slot,
                qualified(new Uint8Array(await readBlobBytes(entry.data, signal)), profileId, "model"),
            ),
        );
    }
    const activeText = radioDoc.scalarText(["currModel"]);
    const active =
        activeText && /^(0|[1-9]\d*)$/u.test(activeText)
            ? models.find((model) => model.slot === Number(activeText))
            : undefined;
    if (!active)
        throw new Error(
            "Initial currModel must reference an existing Pocket slot 0 through 59; no repair is inferred.",
        );
    const originalActiveSlot = active.slot;
    const baseline: Frame = Object.freeze({
        workspace,
        models: Object.freeze(models),
        activeId: active.id,
        dirty: false,
    });
    let frames = [baseline];
    let labels: string[] = [];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;
    let nextId = Math.max(...workspace.entries.map((entry) => entry.id)) + 1;
    let busy = false;
    const current = () => frames[cursor]!;
    const state = (): LifecycleState =>
        Object.freeze({
            ...current(),
            revision,
            undoSteps: cursor,
            redoSteps: frames.length - 1 - cursor,
            discardedUndoSteps,
            operations: Object.freeze(labels.slice(0, cursor)),
            warnings: reviewModelRfConflicts(current().models),
        });
    function selected(id: number) {
        const model = current().models.find((item) => item.id === id);
        if (!model) throw new Error("Select an existing model identity from this collection.");
        return model;
    }
    function empty(slot: number) {
        const path = slotPath(slot);
        if (current().models.some((model) => model.slot === slot))
            throw new Error("Target slot is occupied; swaps and overwrites are not supported.");
        checkPaths([
            ...current().workspace.entries,
            Object.freeze({ ...radio, id: nextId, path, name: path.slice(7) }),
        ]);
        return path;
    }
    async function command(label: string, review: LifecycleReview, change: () => Promise<Omit<Frame, "dirty">>) {
        checkCaptureCancellation(review.signal);
        if (!review.reviewed) throw new Error("Explicit operation, RF identity and retained-notes review is required.");
        if (busy) throw new Error("A collection operation is already in progress.");
        busy = true;
        try {
            const candidate = await change();
            const activeModel = candidate.models.find((model) => model.id === candidate.activeId);
            if (!activeModel) throw new Error("The active model must remain in the collection.");
            let entries = candidate.workspace.entries;
            const targetRadio =
                activeModel.slot === originalActiveSlot
                    ? radio
                    : fileWith(
                          radio,
                          radio.path,
                          new Blob([patchPocketActiveSlot(radioBytes, activeModel.slot, profileId)]),
                      );
            entries = entries.map((entry) => (entry.id === radio.id ? targetRadio : entry));
            const nextWorkspace = workspaceWith(workspace, entries);
            if (await sameInventory(nextWorkspace, current().workspace, review.signal)) return false;
            const dirty = !(await sameInventory(nextWorkspace, workspace, review.signal));
            checkCaptureCancellation(review.signal);
            frames = [
                ...frames.slice(0, cursor + 1),
                Object.freeze({
                    ...candidate,
                    workspace: nextWorkspace,
                    models: Object.freeze([...candidate.models]),
                    dirty,
                }),
            ];
            labels = [...labels.slice(0, cursor), label];
            if (frames.length > MODEL_LIFECYCLE_LIMITS.history + 1) {
                frames.shift();
                labels.shift();
                discardedUndoSteps++;
            }
            cursor = frames.length - 1;
            revision++;
            return true;
        } finally {
            busy = false;
        }
    }
    async function add(bytes: Uint8Array, slot: number, options: LifecycleEdit, label: string) {
        return command(label, options, async () => {
            const path = empty(slot);
            const originalName = qualified(bytes, profileId, "model").scalarText(["header", "name"])!;
            const candidate = createModelNameExportBytes(bytes, {
                filename: path.slice(7),
                profileId,
                name: options.name,
                edits: options.edits,
            });
            const doc = qualified(candidate.bytes, profileId, "model");
            const file = fileWith(radio, path, new Blob([candidate.bytes]), nextId++);
            let nextWorkspace = workspaceWith(workspace, [...current().workspace.entries, file]);
            if (options.notes)
                nextWorkspace = await withNotes(nextWorkspace, originalName, options.name, options, true);
            return {
                workspace: nextWorkspace,
                models: [...current().models, modelRecord(file, slot, doc)],
                activeId: current().activeId,
            };
        });
    }
    async function withNotes(
        nextWorkspace: RawWorkspace,
        originalName: string,
        name: string,
        options: LifecycleEdit,
        copyOnly = false,
    ) {
        if (!options.notes) return nextWorkspace;
        const notes = await prepareModelNotes(current().workspace, originalName, name, {
            notes: options.notes,
            signal: options.signal,
        });
        const path = checkedCompanionNotesPath(nextWorkspace, notes.path);
        const existing = nextWorkspace.entries.find((entry) => entry.path === path);
        if (copyOnly && existing)
            throw new Error(
                "Notes copy target already exists; retain the original and choose an unoccupied association.",
            );
        const data = new Blob([notes.notesBytes]);
        const file = fileWith(existing?.kind === "file" ? existing : radio, path, data, existing?.id ?? nextId++);
        return workspaceWith(
            workspace,
            existing
                ? nextWorkspace.entries.map((entry) => (entry === existing ? file : entry))
                : [...nextWorkspace.entries, file],
        );
    }
    const lifecycle = Object.freeze({
        state,
        async create(slot: number, options: LifecycleEdit) {
            if (
                radioDoc.scalarText(["templateSetup"]) !== POCKET_DEFAULT_SOURCE.templateSetup ||
                profileId !== POCKET_2_12_4.id
            )
                throw new Error(
                    "Default creation requires the captured Pocket v2.12.4 channel-order context (templateSetup 21). No fallback is inferred.",
                );
            return add(pocketDefaultBytes(), slot, options, `Create default in slot ${slot}`);
        },
        async duplicate(id: number, slot: number, options: LifecycleEdit) {
            const started = revision;
            const model = selected(id);
            if (!model.file.data) throw new Error("Missing model bytes.");
            const bytes = new Uint8Array(await readBlobBytes(model.file.data, options.signal));
            if (started !== revision)
                throw new Error("The collection changed during model capture; review the current collection again.");
            return add(bytes, slot, options, `Duplicate slot ${model.slot} to ${slot}`);
        },
        async importModel(blob: Blob, slot: number, options: LifecycleEdit) {
            const started = revision;
            if (blob.size > NATIVE_YAML_LIMITS.bytes) throw new Error("Model import is limited to 1 MiB.");
            const captured = await snapshotBlob(blob, options.signal);
            const bytes = new Uint8Array(await readBlobBytes(captured, options.signal));
            if (started !== revision)
                throw new Error("The collection changed during model capture; review the current collection again.");
            return add(bytes, slot, options, `Import qualified model to slot ${slot}`);
        },
        async move(id: number, slot: number, review: LifecycleReview) {
            return command(`Move model to slot ${slot}`, review, async () => {
                const model = selected(id);
                slotPath(slot);
                if (model.slot === slot) return current();
                const path = empty(slot);
                const file = fileWith(model.file, path, model.file.data!);
                return {
                    workspace: workspaceWith(
                        workspace,
                        current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                    ),
                    models: current().models.map((item) =>
                        item.id === id ? Object.freeze({ ...model, slot, file }) : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        async remove(id: number, replacementId: number | undefined, review: LifecycleReview) {
            return command("Delete model membership (retain notes/assets)", review, async () => {
                selected(id);
                if (current().models.length === 1) throw new Error("Deleting the last model is blocked.");
                const activeId = current().activeId === id ? replacementId : current().activeId;
                if (activeId === undefined || activeId === id)
                    throw new Error("Deleting the active model requires an explicit different existing replacement.");
                selected(activeId);
                return {
                    workspace: workspaceWith(
                        workspace,
                        current().workspace.entries.filter((entry) => entry.id !== id),
                    ),
                    models: current().models.filter((model) => model.id !== id),
                    activeId,
                };
            });
        },
        async setActive(id: number, review: LifecycleReview) {
            return command("Set explicit active model", review, async () => {
                selected(id);
                return { ...current(), activeId: id };
            });
        },
        async edit(id: number, options: LifecycleEdit) {
            return command("Apply reviewed name/timers/Inputs/notes edits", options, async () => {
                const model = selected(id);
                const prepared = await prepareModelNameExport(model.file, { profileId, ...options });
                const file = prepared.noOp ? model.file : fileWith(model.file, model.file.path, prepared.blob);
                let nextWorkspace = workspaceWith(
                    workspace,
                    current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                );
                nextWorkspace = await withNotes(nextWorkspace, model.name, options.name, options);
                const doc = qualified(
                    new Uint8Array(await readBlobBytes(file.data!, options.signal)),
                    profileId,
                    "model",
                );
                return {
                    workspace: nextWorkspace,
                    models: current().models.map((item) =>
                        item.id === id ? modelRecord(file, model.slot, doc) : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        async editInputLines(id: number, options: LifecycleReview & { readonly plan: InputLinePlan }) {
            return command("Apply reviewed captured-line/channel Inputs plan", options, async () => {
                const model = selected(id);
                const prepared = await prepareInputLineExport(model.file, { profileId, ...options });
                const file = prepared.noOp ? model.file : fileWith(model.file, model.file.path, prepared.blob);
                const nextWorkspace = workspaceWith(
                    workspace,
                    current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                );
                const doc = qualified(
                    new Uint8Array(await readBlobBytes(file.data!, options.signal)),
                    profileId,
                    "model",
                );
                return {
                    workspace: nextWorkspace,
                    models: current().models.map((item) =>
                        item.id === id ? modelRecord(file, model.slot, doc) : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        async editInputCurves(id: number, options: LifecycleReview & { readonly plan: InputCurvePlan }) {
            return command("Apply reviewed source-bound Inputs curve plan", options, async () => {
                const model = selected(id);
                const prepared = await prepareInputCurveExport(model.file, { profileId, ...options });
                const file = prepared.noOp ? model.file : fileWith(model.file, model.file.path, prepared.blob);
                const nextWorkspace = workspaceWith(
                    workspace,
                    current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                );
                const doc = qualified(
                    new Uint8Array(await readBlobBytes(file.data!, options.signal)),
                    profileId,
                    "model",
                );
                return {
                    workspace: nextWorkspace,
                    models: current().models.map((item) =>
                        item.id === id ? modelRecord(file, model.slot, doc) : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        async editMixes(id: number, options: LifecycleReview & { readonly plan: MixPlan }) {
            return command("Apply reviewed source-bound Mixes plan", options, async () => {
                const model = selected(id);
                const prepared = await prepareMixExport(model.file, { profileId, ...options });
                const file = prepared.noOp ? model.file : fileWith(model.file, model.file.path, prepared.blob);
                const nextWorkspace = workspaceWith(
                    workspace,
                    current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                );
                const doc = qualified(
                    new Uint8Array(await readBlobBytes(file.data!, options.signal)),
                    profileId,
                    "model",
                );
                return {
                    workspace: nextWorkspace,
                    models: current().models.map((item) =>
                        item.id === id ? modelRecord(file, model.slot, doc) : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        async insertInputLines(id: number, options: LifecycleReview & { readonly plan: InputInsertionPlan }) {
            return command("Apply reviewed source-bound Inputs insertion plan", options, async () => {
                const model = selected(id);
                const prepared = await prepareInputInsertionExport(model.file, { profileId, ...options });
                const file = prepared.noOp ? model.file : fileWith(model.file, model.file.path, prepared.blob);
                const nextWorkspace = workspaceWith(
                    workspace,
                    current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                );
                const doc = qualified(
                    new Uint8Array(await readBlobBytes(file.data!, options.signal)),
                    profileId,
                    "model",
                );
                return {
                    workspace: nextWorkspace,
                    models: current().models.map((item) =>
                        item.id === id ? modelRecord(file, model.slot, doc) : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        async editMixWorkbench(id: number, options: LifecycleReview & { readonly plan: MixWorkbenchPlan }) {
            return command("Apply reviewed complete Mixes workbench plan", options, async () => {
                const model = selected(id);
                const prepared = await prepareMixWorkbenchExport(model.file, { profileId, ...options });
                const file = prepared.noOp ? model.file : fileWith(model.file, model.file.path, prepared.blob);
                const nextWorkspace = workspaceWith(
                    workspace,
                    current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                );
                const doc = qualified(
                    new Uint8Array(await readBlobBytes(file.data!, options.signal)),
                    profileId,
                    "model",
                );
                return {
                    workspace: nextWorkspace,
                    models: current().models.map((item) =>
                        item.id === id ? modelRecord(file, model.slot, doc) : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        async editOutputs(id: number, options: LifecycleReview & { readonly plan: ModelOutputsPlan }) {
            if (options.reviewed !== true) throw new Error("Explicit complete Outputs plan review is required.");
            return command("Apply reviewed complete Outputs plan", options, async () => {
                const model = selected(id);
                if (!model.file.data) throw new Error("Missing current collection model bytes.");
                const bytes = new Uint8Array(await readBlobBytes(model.file.data, options.signal));
                const candidate = createOutputsExportBytes(bytes, {
                    filename: model.file.name,
                    profileId,
                    plan: options.plan,
                });
                checkCaptureCancellation(options.signal);
                const file = candidate.noOp
                    ? model.file
                    : fileWith(model.file, model.file.path, new Blob([candidate.bytes], { type: "application/yaml" }));
                return {
                    workspace: workspaceWith(
                        workspace,
                        current().workspace.entries.map((entry) => (entry.id === id ? file : entry)),
                    ),
                    models: current().models.map((item) =>
                        item.id === id
                            ? modelRecord(file, model.slot, qualified(candidate.bytes, profileId, "model"))
                            : item,
                    ),
                    activeId: current().activeId,
                };
            });
        },
        undo() {
            if (busy) throw new Error("A collection operation is in progress.");
            if (!cursor) return false;
            cursor--;
            revision++;
            return true;
        },
        redo() {
            if (busy) throw new Error("A collection operation is in progress.");
            if (cursor + 1 >= frames.length) return false;
            cursor++;
            revision++;
            return true;
        },
        reset() {
            if (busy) throw new Error("A collection operation is in progress.");
            if (frames.length === 1 && !current().dirty && !discardedUndoSteps) return false;
            frames = [baseline];
            labels = [];
            cursor = 0;
            discardedUndoSteps = 0;
            revision++;
            return true;
        },
        async prepareExport(options: LifecycleReview & { readonly offlineAcknowledged: boolean }) {
            checkCaptureCancellation(options.signal);
            if (!options.reviewed || !options.offlineAcknowledged)
                throw new Error(
                    "Review the collection, active-slot/CRC, RF/notes warnings and a new empty offline destination before export.",
                );
            if (busy) throw new Error("A collection operation is in progress.");
            busy = true;
            try {
                const frame = current();
                let blob = source.original;
                if (frame.dirty) {
                    const zip = storedZip(ETX_LIMITS.outputBytes, options.signal);
                    try {
                        for (const entry of frame.workspace.entries) {
                            checkCaptureCancellation(options.signal);
                            zip.add(
                                entry.path + (entry.kind === "directory" ? "/" : ""),
                                entry.kind === "file"
                                    ? new Uint8Array(await readBlobBytes(entry.data!, options.signal))
                                    : new Uint8Array(),
                                entry.kind === "directory",
                            );
                        }
                        blob = zip.finish();
                    } finally {
                        zip.dispose();
                    }
                }
                const originalSha256 = await modelExportSha256(
                    new Uint8Array(await readBlobBytes(source.original, options.signal)),
                );
                const sha256 = await modelExportSha256(new Uint8Array(await readBlobBytes(blob, options.signal)));
                checkCaptureCancellation(options.signal);
                return Object.freeze({
                    blob,
                    filename: source.filename,
                    noOp: blob === source.original,
                    originalSha256,
                    sha256,
                    revision,
                    state: state(),
                });
            } finally {
                busy = false;
            }
        },
    });
    checkCaptureCancellation(signal);
    return lifecycle;
}
export type ModelLifecycle = Awaited<ReturnType<typeof createModelLifecycle>>;
export type PreparedLifecycleExport = Awaited<ReturnType<ModelLifecycle["prepareExport"]>>;
