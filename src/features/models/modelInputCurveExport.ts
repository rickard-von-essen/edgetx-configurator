import { NativeCodecError } from "../../domain/edgetx/fields";
import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import { createInputCurveDraft } from "./modelInputCurves";
import type { InputCurvePlan } from "./modelInputCurves";
import { modelExportSha256, nativeModelFilenameIndex, readModelExportSource } from "./modelNameExport";
import type { NativeModelNameBytes, PreparedModelNameExport } from "./modelNameExport";
import type { WorkspaceFile } from "../workspaces/workspace";
import { checkCaptureCancellation } from "../../services/storage/snapshot";

export type PreparedInputCurveExport = PreparedModelNameExport;

export function createInputCurveExportBytes(
    bytes: Uint8Array,
    options: { readonly filename: string; readonly profileId: string; readonly plan: InputCurvePlan },
): NativeModelNameBytes {
    const index = nativeModelFilenameIndex(options.filename);
    if (index === undefined)
        throw new NativeCodecError(
            "unsupported-model-filename",
            "Curve output preserves an existing model00.yml through model99.yml filename; it never changes a slot.",
        );
    const draft = createInputCurveDraft(bytes, { profileId: options.profileId });
    const candidate = draft.project(options.plan);
    const name = inspectNativeYaml(bytes, { profileId: options.profileId }).scalarText(["header", "name"]);
    if (name === undefined)
        throw new NativeCodecError("input-curves-export-name", "The captured model name is unavailable.");
    return Object.freeze({
        filename: options.filename,
        filenameIndex: index,
        originalName: name,
        name,
        noOp: candidate.length === bytes.length && candidate.every((byte, position) => byte === bytes[position]),
        bytes: candidate,
    });
}

export async function prepareInputCurveExport(
    file: WorkspaceFile,
    options: { readonly profileId: string; readonly plan: InputCurvePlan; readonly signal?: AbortSignal },
): Promise<PreparedInputCurveExport> {
    const bytes = await readModelExportSource(file, options.signal);
    const prepared = createInputCurveExportBytes(bytes, { ...options, filename: file.name });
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
