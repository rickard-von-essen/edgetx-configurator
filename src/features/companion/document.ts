import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { checkCaptureCancellation, readBlobBytes, snapshotBlob } from "../../services/storage/snapshot";
import { WORKSPACE_LIMITS } from "../workspaces/workspace";
import type { RawWorkspace, WorkspaceEntry, WorkspaceFile } from "../workspaces/workspace";
import { inspectEtxZip, ETX_LIMITS, etxPath } from "./zip";
import { storedZip } from "../backups/storedZip";
import { portableName } from "../backups/inventory";
import { modelExportSha256, nativeModelFilenameIndex, prepareModelNameExport } from "../models/modelNameExport";
import type { PreparedModelNameExport } from "../models/modelNameExport";
import { prepareInputLineExport } from "../models/modelInputLineExport";
import type { InputLinePlan } from "../models/modelInputLines";
import { prepareInputCurveExport } from "../models/modelInputCurveExport";
import type { InputCurvePlan } from "../models/modelInputCurves";
import { prepareInputInsertionExport } from "../models/modelInputInsertionExport";
import type { InputInsertionPlan } from "../models/modelInputInsertion";
import { prepareMixExport } from "../models/modelMixExport";
import type { MixPlan } from "../models/modelMixes";
import { prepareMixWorkbenchExport } from "../models/modelMixWorkbenchExport";
import type { MixWorkbenchPlan } from "../models/modelMixWorkbench";
import { prepareOutputsExport } from "../models/modelOutputsExport";
import type { ModelOutputsPlan } from "../models/modelOutputs";
import { prepareModelNotes } from "../models/modelBundle";
import type { NotesSelection } from "../models/notesDraft";

interface DocumentSource {
    readonly original: Blob;
    readonly filename: string;
}
const documents = new WeakMap<RawWorkspace, DocumentSource>();

function source(workspace: RawWorkspace): DocumentSource {
    const document = documents.get(workspace);
    if (!document)
        throw new Error("A verified, captured Companion archive is required; archive flags are not trusted.");
    return document;
}

export async function openEtxDocument(
    blob: Blob,
    filename: string,
    options: { signal?: AbortSignal; onProgress?: (path: string) => void } = {},
): Promise<RawWorkspace> {
    if (!/\.etx$/iu.test(filename) || /[/\\]/u.test(filename))
        throw new Error("Select an existing .etx document; a Configurator backup is not a Companion document.");
    if (blob.size > ETX_LIMITS.archiveBytes) throw new Error("Companion input exceeds the 64 MiB archive limit.");
    const startedAt = new Date().toISOString();
    const original = await snapshotBlob(blob, options.signal);
    const members = await inspectEtxZip(original, options);
    if (members.some((entry) => ["manifest.json", "payload"].includes(portableName(entry.path).split("/")[0]!)))
        throw new Error("Configurator manifest/payload archives are not native Companion documents.");
    const entries: WorkspaceEntry[] = members.map((member, id) => {
        const base = {
            id,
            path: member.path,
            name: member.path.slice(member.path.lastIndexOf("/") + 1),
            diagnostics: Object.freeze([]),
        };
        return Object.freeze(
            member.directory
                ? { ...base, kind: "directory" as const }
                : { ...base, kind: "file" as const, size: member.data.size, type: "", data: member.data },
        );
    });
    const workspace: RawWorkspace = Object.freeze({
        source: Object.freeze({ kind: "companion", name: filename, readOnly: true, radioIdentity: "unverified" }),
        startedAt,
        finishedAt: new Date().toISOString(),
        contentValidation: "not-run",
        status: "complete",
        limits: WORKSPACE_LIMITS,
        entries: Object.freeze(entries),
        diagnostics: Object.freeze([]),
        capturedBytes: members.reduce((sum, member) => sum + member.data.size, 0),
        capturedFiles: members.filter((member) => !member.directory).length,
        issueCount: 0,
    });
    documents.set(workspace, Object.freeze({ original, filename }));
    return workspace;
}

export function originalEtx(workspace: RawWorkspace) {
    return source(workspace);
}

export async function qualifyEtx(workspace: RawWorkspace, profileId: string, signal?: AbortSignal) {
    source(workspace);
    return qualifyPocketFiles(workspace, profileId, signal);
}

export async function qualifyPocketFiles(workspace: RawWorkspace, profileId: string, signal?: AbortSignal) {
    const issues: string[] = [];
    if (profileId !== POCKET_2_12_4.id)
        issues.push("Explicit Pocket ELRS / v2.12.4 context is required for ETX editing/export.");
    let radios = 0;
    let models = 0;
    for (const entry of workspace.entries) {
        checkCaptureCancellation(signal);
        const path = portableName(entry.path);
        if (entry.kind === "directory") continue;
        if (
            /^(models\/(labels|models)\.ya?ml|radio\/(labels|models)\.ya?ml)$/u.test(path) ||
            (path.startsWith("models/") && /\.ya?ml$/u.test(path) && !/^MODELS\/model\d{2}\.yml$/u.test(entry.path))
        ) {
            issues.push(`Unsupported or ambiguous native organization: ${entry.path}.`);
            continue;
        }
        const radio = path === "radio/radio.yml";
        const model = /^models\/model\d{2}\.yml$/u.test(path);
        if (!radio && !model) {
            if (/^(radio|models)\/.*\.ya?ml$/u.test(path))
                issues.push(`Unsupported native YAML member: ${entry.path}.`);
            continue;
        }
        if (radio) radios++;
        if (model) models++;
        if (
            (radio && entry.path !== "RADIO/radio.yml") ||
            (model && (entry.path !== `MODELS/${entry.name}` || nativeModelFilenameIndex(entry.name) === undefined)) ||
            !entry.data ||
            entry.data.size > NATIVE_YAML_LIMITS.bytes
        ) {
            issues.push(`Native member path/size is outside the pinned subset: ${entry.path}.`);
            continue;
        }
        const doc = inspectNativeYaml(new Uint8Array(await readBlobBytes(entry.data, signal)), { profileId });
        if (doc.kind !== (radio ? "radio" : "model") || doc.mode !== "verification-only")
            issues.push(`Unqualified ${entry.path}: ${doc.diagnostics.map((issue) => issue.message).join(" ")}`);
        if (model && doc.scalarText(["header", "labels"]))
            issues.push(`Label-based organization is not qualified: ${entry.path}.`);
    }
    if (radios !== 1 || models === 0)
        issues.push("One captured RADIO/radio.yml and at least one existing numbered model are required.");
    checkCaptureCancellation(signal);
    return Object.freeze(issues);
}

export function checkedCompanionNotesPath(workspace: RawWorkspace, path: string): string {
    const notesPath = `MODELS/${path.slice(7).toLowerCase()}`;
    etxPath(notesPath);
    const key = portableName(notesPath);
    if (
        workspace.entries.some((entry) => {
            const existing = portableName(entry.path);
            return (
                existing.startsWith(`${key}/`) ||
                (entry.kind === "directory" && existing === key) ||
                (entry.kind === "file" && key.startsWith(`${existing}/`))
            );
        })
    )
        throw new Error(
            "The notes target conflicts with an archive directory or member parent. No replacement is allowed.",
        );
    const alias = workspace.entries.find((entry) => portableName(entry.path) === key);
    if (alias && alias.path !== notesPath)
        throw new Error(
            "Companion lower-case notes lookup conflicts with a captured case/Unicode alias. No rename or overwrite is inferred.",
        );
    return notesPath;
}

export async function prepareEtxExport(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: {
        readonly profileId: string;
        readonly name: string;
        readonly edits?: readonly NativeEdit[];
        readonly notes?: NotesSelection;
        readonly signal?: AbortSignal;
    },
) {
    const document = await exportModelSource(workspace, file, options.profileId, options.signal);
    const model = await prepareModelNameExport(file, options);
    const replacements = new Map<string, Blob>();
    if (!model.noOp) replacements.set(file.path, model.blob);
    if (options.notes) {
        const notes = await prepareModelNotes(workspace, model.originalName, model.name, {
            notes: options.notes,
            signal: options.signal,
        });
        const notesPath = checkedCompanionNotesPath(workspace, notes.path);
        const data = new Blob([notes.notesBytes]);
        const old = workspace.entries.find((entry) => entry.path === notesPath);
        if (
            !old ||
            old.kind !== "file" ||
            !old.data ||
            (await modelExportSha256(new Uint8Array(await readBlobBytes(old.data, options.signal)))) !==
                (await modelExportSha256(notes.notesBytes))
        )
            replacements.set(notesPath, data);
    }
    return finishEtxExport(workspace, document, model, replacements, options.signal);
}

async function exportModelSource(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    profileId: string,
    signal?: AbortSignal,
) {
    const document = source(workspace);
    const issues = await qualifyEtx(workspace, profileId, signal);
    if (issues.length) throw new Error(issues.join(" "));
    if (!workspace.entries.includes(file) || !/^MODELS\/model\d{2}\.yml$/u.test(file.path))
        throw new Error("The existing model must belong to this verified ETX document.");
    return document;
}

export async function prepareInputLineEtxExport(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: InputLinePlan; readonly signal?: AbortSignal },
) {
    const document = await exportModelSource(workspace, file, options.profileId, options.signal);
    const model = await prepareInputLineExport(file, options);
    const replacements = new Map<string, Blob>();
    if (!model.noOp) replacements.set(file.path, model.blob);
    return finishEtxExport(workspace, document, model, replacements, options.signal);
}

export async function prepareInputCurveEtxExport(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: InputCurvePlan; readonly signal?: AbortSignal },
) {
    const document = await exportModelSource(workspace, file, options.profileId, options.signal);
    const model = await prepareInputCurveExport(file, options);
    const replacements = new Map<string, Blob>();
    if (!model.noOp) replacements.set(file.path, model.blob);
    return finishEtxExport(workspace, document, model, replacements, options.signal);
}

export async function prepareMixEtxExport(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: MixPlan; readonly signal?: AbortSignal },
) {
    const document = await exportModelSource(workspace, file, options.profileId, options.signal);
    const model = await prepareMixExport(file, options);
    const replacements = new Map<string, Blob>();
    if (!model.noOp) replacements.set(file.path, model.blob);
    return finishEtxExport(workspace, document, model, replacements, options.signal);
}

export async function prepareInputInsertionEtxExport(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: InputInsertionPlan; readonly signal?: AbortSignal },
) {
    const document = await exportModelSource(workspace, file, options.profileId, options.signal);
    const model = await prepareInputInsertionExport(file, options);
    const replacements = new Map<string, Blob>();
    if (!model.noOp) replacements.set(file.path, model.blob);
    return finishEtxExport(workspace, document, model, replacements, options.signal);
}

export async function prepareMixWorkbenchEtxExport(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: MixWorkbenchPlan; readonly signal?: AbortSignal },
) {
    const document = await exportModelSource(workspace, file, options.profileId, options.signal);
    const model = await prepareMixWorkbenchExport(file, options);
    const replacements = new Map<string, Blob>();
    if (!model.noOp) replacements.set(file.path, model.blob);
    return finishEtxExport(workspace, document, model, replacements, options.signal);
}

export async function prepareOutputsEtxExport(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: ModelOutputsPlan; readonly signal?: AbortSignal },
) {
    const document = await exportModelSource(workspace, file, options.profileId, options.signal);
    const model = await prepareOutputsExport(file, options);
    const replacements = new Map<string, Blob>();
    if (!model.noOp) replacements.set(file.path, model.blob);
    return finishEtxExport(workspace, document, model, replacements, options.signal);
}

async function finishEtxExport(
    workspace: RawWorkspace,
    document: DocumentSource,
    model: PreparedModelNameExport,
    replacements: Map<string, Blob>,
    signal?: AbortSignal,
) {
    let blob = document.original;
    if (replacements.size) {
        if (
            workspace.entries.length +
                [...replacements.keys()].filter((path) => !workspace.entries.some((entry) => entry.path === path))
                    .length >
            ETX_LIMITS.entries
        )
            throw new Error("ETX notes copy exceeds the member count limit.");
        const zip = storedZip(ETX_LIMITS.outputBytes, signal);
        let total = 0;
        try {
            for (const entry of workspace.entries) {
                checkCaptureCancellation(signal);
                if (entry.kind === "directory") zip.add(`${entry.path}/`, new Uint8Array(), true);
                else {
                    const data = replacements.get(entry.path) ?? entry.data;
                    if (!data) throw new Error(`Missing verified ETX bytes: ${entry.path}.`);
                    total += data.size;
                    if (total > ETX_LIMITS.totalBytes) throw new Error("ETX output exceeds the expanded byte limit.");
                    zip.add(entry.path, new Uint8Array(await readBlobBytes(data, signal)));
                }
                replacements.delete(entry.path);
            }
            for (const [path, data] of replacements) {
                total += data.size;
                if (total > ETX_LIMITS.totalBytes) throw new Error("ETX output exceeds the expanded byte limit.");
                zip.add(path, new Uint8Array(await readBlobBytes(data, signal)));
            }
            blob = zip.finish();
        } finally {
            zip.dispose();
        }
    }
    checkCaptureCancellation(signal);
    const originalSha256 = await modelExportSha256(new Uint8Array(await readBlobBytes(document.original, signal)));
    const sha256 = await modelExportSha256(new Uint8Array(await readBlobBytes(blob, signal)));
    checkCaptureCancellation(signal);
    return Object.freeze({
        filename: document.filename,
        blob,
        noOp: blob === document.original,
        originalSha256,
        sha256,
        model,
    });
}
export type PreparedEtxExport = Awaited<ReturnType<typeof prepareEtxExport>>;
