import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { modelExportSha256, prepareModelNameExport } from "./modelNameExport";
import { createNotesDraft, MODEL_NOTES_MAX_BYTES } from "./notesDraft";
import type { NotesSelection } from "./notesDraft";
import { notesBundlePath } from "./modelNotes";
import { storedZip } from "../backups/storedZip";
import { checkCaptureCancellation, readBlobBytes } from "../../services/storage/snapshot";

export async function prepareModelNotes(
    workspace: RawWorkspace,
    originalName: string,
    name: string,
    options: {
        readonly notes: NotesSelection;
        readonly signal?: AbortSignal;
    },
) {
    const path = notesBundlePath(workspace, originalName, name, options.notes);
    const source =
        options.notes.sourceId === undefined
            ? undefined
            : workspace.entries.find((entry) => entry.id === options.notes.sourceId);
    let original: Uint8Array | undefined;
    if (source) {
        if (
            source.kind !== "file" ||
            !source.data ||
            source.diagnostics.length ||
            source.data.size !== source.size ||
            source.data.size > MODEL_NOTES_MAX_BYTES
        )
            throw new Error("The selected notes source is not complete, unambiguous supported text.");
        original = new Uint8Array(await readBlobBytes(source.data, options.signal));
    }
    const notes = createNotesDraft(original);
    notes.apply(options.notes.text);
    const notesBytes = notes.bytes();
    return { path, notesBytes, source };
}

export async function prepareModelBundle(
    workspace: RawWorkspace,
    file: WorkspaceFile,
    options: {
        readonly profileId: string;
        readonly name: string;
        readonly edits: readonly NativeEdit[];
        readonly notes: NotesSelection;
        readonly signal?: AbortSignal;
    },
) {
    if (!workspace.entries.includes(file)) throw new Error("The model is not in this captured workspace.");
    const model = await prepareModelNameExport(file, options);
    const { path, notesBytes, source } = await prepareModelNotes(workspace, model.originalName, model.name, options);
    const modelBytes = new Uint8Array(await readBlobBytes(model.blob, options.signal));
    checkCaptureCancellation(options.signal);
    const notesSha256 = await modelExportSha256(notesBytes);
    checkCaptureCancellation(options.signal);
    const zip = storedZip(2 * 1024 * 1024, options.signal);
    let blob: Blob;
    try {
        zip.add(`MODELS/${model.filename}`, modelBytes);
        zip.add(path, notesBytes);
        blob = zip.finish();
    } finally {
        zip.dispose();
    }
    const sha256 = await modelExportSha256(new Uint8Array(await readBlobBytes(blob, options.signal)));
    checkCaptureCancellation(options.signal);
    return Object.freeze({
        filename: `${model.filename}.model-notes.zip`,
        blob,
        sha256,
        model,
        notesPath: path,
        notesSha256,
        notesBytes: notesBytes.length,
        sourcePath: source?.path,
    });
}

export type PreparedModelBundle = Awaited<ReturnType<typeof prepareModelBundle>>;
