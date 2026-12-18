import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import type { NativeEdit } from "../../domain/edgetx/nativeYaml";
import { NativeCodecError } from "../../domain/edgetx/fields";
import { validateModelDraftEditorEdits } from "./modelInputs";
import type { WorkspaceFile } from "../workspaces/workspace";
import { checkCaptureCancellation, readBlobBytes } from "../../services/storage/snapshot";
import { sha256Bytes as modelExportSha256 } from "../../services/storage/digest";

export { modelExportSha256 };

export interface NativeModelNameBytes {
    readonly filename: string;
    readonly filenameIndex: number;
    readonly originalName: string;
    readonly name: string;
    readonly noOp: boolean;
    readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface PreparedModelNameExport {
    readonly filename: string;
    readonly filenameIndex: number;
    readonly originalPath: string;
    readonly originalName: string;
    readonly name: string;
    readonly noOp: boolean;
    readonly originalSha256: string;
    readonly outputSha256: string;
    readonly blob: Blob;
}

export function nativeModelFilenameIndex(filename: string): number | undefined {
    // Pinned sdcard_yaml.cpp numbers Pocket storage as model[00-99].yml.
    // This is a filename declaration, not proof of slot capacity or hardware identity.
    const match = /^model(\d{2})\.yml$/iu.exec(filename);
    return match ? Number(match[1]) : undefined;
}

export function createModelNameExportBytes(
    bytes: Uint8Array,
    options: {
        readonly filename: string;
        readonly profileId: string;
        readonly name: string;
        readonly edits?: readonly NativeEdit[];
    },
): NativeModelNameBytes {
    const index = nativeModelFilenameIndex(options.filename);
    if (index === undefined) {
        throw new NativeCodecError(
            "unsupported-model-filename",
            "Native model export preserves an existing numbered model00.yml through model99.yml filename; it never invents or changes a slot.",
        );
    }
    if (bytes.byteLength > NATIVE_YAML_LIMITS.bytes) {
        throw new NativeCodecError("model-export-byte-limit", "Native model export is limited to 1 MiB.");
    }
    const original = inspectNativeYaml(bytes, { profileId: options.profileId });
    if (original.kind !== "model" || original.mode !== "verification-only") {
        throw new NativeCodecError(
            "model-export-unqualified",
            `Only explicitly qualified pinned model documents can prepare native model exports. ${original.diagnostics.map((issue) => issue.message).join(" ")}`.trim(),
        );
    }
    const field = original.field(["header", "name"]);
    if (field.kind !== "text") {
        throw new NativeCodecError("model-export-name", "The model name is not a qualified text scalar.");
    }
    validateModelDraftEditorEdits(original, options.edits ?? [], options.profileId);
    const nameEdit = options.edits?.find(
        (edit) => edit.path.length === 2 && edit.path[0] === "header" && edit.path[1] === "name",
    );
    if (nameEdit && nameEdit.value !== options.name) {
        throw new NativeCodecError("model-export-name", "The model-name command differs from the reviewed name.");
    }
    const edits = [
        { path: ["header", "name"], value: options.name },
        ...(options.edits ?? []).filter(
            (edit) => !(edit.path.length === 2 && edit.path[0] === "header" && edit.path[1] === "name"),
        ),
    ];
    validateModelDraftEditorEdits(original, edits, options.profileId);
    const candidate = original.companionVerificationCandidate(edits);
    return Object.freeze({
        filename: options.filename,
        filenameIndex: index,
        originalName: field.value,
        name: options.name,
        noOp: candidate.length === bytes.length && candidate.every((byte, position) => byte === bytes[position]),
        bytes: candidate,
    });
}

export async function readModelExportSource(file: WorkspaceFile, signal?: AbortSignal) {
    checkCaptureCancellation(signal);
    if (
        !file.data ||
        file.diagnostics.length ||
        file.data.size !== file.size ||
        file.data.size > NATIVE_YAML_LIMITS.bytes
    ) {
        throw new NativeCodecError(
            "model-export-capture",
            "Complete, unambiguous captured model bytes within the codec limit are required.",
        );
    }
    if (file.path.slice(file.path.lastIndexOf("/") + 1) !== file.name) {
        throw new NativeCodecError("model-export-path", "The captured model path and filename do not agree.");
    }
    if (typeof globalThis.crypto?.subtle?.digest !== "function") {
        throw new NativeCodecError(
            "model-export-unsupported",
            "SHA-256 is unavailable. Use HTTPS or localhost in a supported browser.",
        );
    }
    const bytes = new Uint8Array(await readBlobBytes(file.data, signal));
    checkCaptureCancellation(signal);
    return bytes;
}

export async function prepareModelNameExport(
    file: WorkspaceFile,
    options: {
        readonly profileId: string;
        readonly name: string;
        readonly edits?: readonly NativeEdit[];
        readonly signal?: AbortSignal;
    },
): Promise<PreparedModelNameExport> {
    const bytes = await readModelExportSource(file, options.signal);
    const prepared = createModelNameExportBytes(bytes, {
        filename: file.name,
        profileId: options.profileId,
        name: options.name,
        edits: options.edits,
    });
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
