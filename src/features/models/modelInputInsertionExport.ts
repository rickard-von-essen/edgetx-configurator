import { NativeCodecError } from "../../domain/edgetx/fields";
import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import { createInputInsertionDraft } from "./modelInputInsertion";
import type { InputInsertionPlan } from "./modelInputInsertion";
import { modelExportSha256, nativeModelFilenameIndex, readModelExportSource } from "./modelNameExport";
import type { NativeModelNameBytes, PreparedModelNameExport } from "./modelNameExport";
import type { WorkspaceFile } from "../workspaces/workspace";
import { checkCaptureCancellation } from "../../services/storage/snapshot";

export type PreparedInputInsertionExport = PreparedModelNameExport;

export function createInputInsertionExportBytes(
    bytes: Uint8Array,
    options: { readonly filename: string; readonly profileId: string; readonly plan: InputInsertionPlan },
): NativeModelNameBytes {
    const index = nativeModelFilenameIndex(options.filename);
    if (index === undefined)
        throw new NativeCodecError(
            "unsupported-model-filename",
            "Insertion output preserves an existing model00.yml through model99.yml filename; it never changes a slot.",
        );
    const draft = createInputInsertionDraft(bytes, { profileId: options.profileId });
    const candidate = draft.project(options.plan);
    const name = inspectNativeYaml(bytes, { profileId: options.profileId }).scalarText(["header", "name"]);
    if (name === undefined)
        throw new NativeCodecError("input-insertion-export-name", "The captured model name is unavailable.");
    return Object.freeze({
        filename: options.filename,
        filenameIndex: index,
        originalName: name,
        name,
        noOp: candidate.length === bytes.length && candidate.every((byte, position) => byte === bytes[position]),
        bytes: candidate,
    });
}

export async function prepareInputInsertionExport(
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: InputInsertionPlan; readonly signal?: AbortSignal },
): Promise<PreparedInputInsertionExport> {
    const bytes = await readModelExportSource(file, options.signal);
    const prepared = createInputInsertionExportBytes(bytes, { ...options, filename: file.name });
    const originalSha256 = await modelExportSha256(bytes);
    checkCaptureCancellation(options.signal);
    const outputSha256 = await modelExportSha256(prepared.bytes);
    checkCaptureCancellation(options.signal);
    return Object.freeze({
        filename: prepared.filename,
        filenameIndex: prepared.filenameIndex,
        originalPath: file.path,
        originalName: prepared.originalName,
        name: prepared.name,
        noOp: prepared.noOp,
        originalSha256,
        outputSha256,
        blob: new Blob([prepared.bytes], { type: "application/yaml" }),
    });
}
