import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { readBlobBytes, checkCaptureCancellation } from "../../services/storage/snapshot";
import type { RawWorkspace, WorkspaceFile } from "../workspaces/workspace";
import { portableName } from "../backups/inventory";
import { inspectNativeReferenceScalars } from "../../domain/edgetx/referenceOptions";
import type { NativeReferenceInspection } from "../../domain/edgetx/referenceOptions";
import { inspectModelInputReferences } from "./modelInputReferences";
import type { ModelInputReferenceInventory } from "./modelInputReferences";

export interface ModelRow {
    readonly file: WorkspaceFile;
    readonly role: "model" | "metadata";
    readonly name: string | undefined;
    readonly nameTruncated: boolean;
    readonly version: string | undefined;
    readonly labels: string | undefined;
    readonly receiverIds: readonly { readonly module: string; readonly value: string }[];
    readonly filenameIndex: number | undefined;
    readonly status: string;
    readonly diagnostics: readonly string[];
    readonly groups: readonly { readonly name: string; readonly count: number | undefined }[];
    readonly scalars: readonly { readonly path: string; readonly text: string }[];
    readonly scalarLimitReached: boolean;
    readonly references: readonly NativeReferenceInspection[];
    readonly inputReferences: ModelInputReferenceInventory | undefined;
    readonly draftEligible: boolean;
}
export interface ModelCatalogue {
    readonly rows: readonly ModelRow[];
    readonly warnings: readonly string[];
    readonly activeReference: string;
    readonly activeEntryId: number | undefined;
}

function display(value: string) {
    return value.length > 256 ? `${value.slice(0, 256)} [display truncated; original retained]` : value;
}
function indexFromName(name: string) {
    const match = /^model(\d+)\.yml$/i.exec(name);
    const index = match ? Number(match[1]) : NaN;
    return Number.isSafeInteger(index) ? index : undefined;
}
export function modelCandidates(workspace: RawWorkspace): readonly WorkspaceFile[] {
    return workspace.entries.filter(
        (entry): entry is WorkspaceFile =>
            entry.kind === "file" &&
            /\.ya?ml$/i.test(entry.name) &&
            (workspace.source.kind === "files" || /^MODELS\/[^/]+$/i.test(entry.path)),
    );
}

export async function inspectModelFile(
    file: WorkspaceFile,
    profileId?: string,
    signal?: AbortSignal,
    details = true,
): Promise<ModelRow> {
    checkCaptureCancellation(signal);
    const role = /^(labels|models)\.yml$/i.test(file.name) ? "metadata" : "model";
    const base: Omit<ModelRow, "status" | "diagnostics"> = {
        file,
        role,
        filenameIndex: role === "model" ? indexFromName(file.name) : undefined,
        name: undefined,
        nameTruncated: false,
        version: undefined,
        labels: undefined,
        receiverIds: Object.freeze([]),
        groups: Object.freeze([]),
        scalars: Object.freeze([]),
        scalarLimitReached: false,
        references: Object.freeze([]),
        inputReferences: undefined,
        draftEligible: false,
    };
    if (!file.data || file.diagnostics.length || file.data.size > NATIVE_YAML_LIMITS.bytes) {
        return Object.freeze({
            ...base,
            status: "Not inspectable",
            diagnostics: Object.freeze([
                "Bytes missing, path ambiguous, capture issue, or file exceeds the 1 MiB inspection limit.",
                ...file.diagnostics.map((issue) => issue.message),
            ]),
        });
    }
    let bytes: ArrayBuffer;
    try {
        bytes = await readBlobBytes(file.data, signal);
    } catch {
        checkCaptureCancellation(signal);
        return Object.freeze({
            ...base,
            status: "Read failed",
            diagnostics: Object.freeze(["Captured bytes could not be read; original remains in the workspace."]),
        });
    }
    checkCaptureCancellation(signal);
    const doc = inspectNativeYaml(new Uint8Array(bytes), { profileId });
    const diagnostics = doc.diagnostics.map((issue) => `${issue.code}: ${issue.message}`);
    if (!doc.structurallyReadable)
        return Object.freeze({
            ...base,
            status: "Invalid / unsupported structure",
            diagnostics: Object.freeze(diagnostics),
        });
    const name = doc.scalarText(["header", "name"]);
    const labels = doc.scalarText(["header", "labels"]);
    const modules = doc.childKeys(["header", "modelId"]) ?? [];
    if (modules.length > 8)
        diagnostics.push("Only the first eight declared module/receiver IDs are displayed; original data is retained.");
    if (role === "model" && name === undefined)
        diagnostics.push("header.name is missing or not a scalar; no name or valid model header is assumed.");
    if (role === "model" && doc.kind !== "model")
        diagnostics.push("Not identified as a model document; no filename-based target is inferred.");
    if (role === "metadata")
        diagnostics.push(
            "Organization metadata is shown as raw declarations; no label-capable profile or ordering is inferred.",
        );
    const scalars = details ? doc.readOnlyScalars(501) : [];
    return Object.freeze({
        ...base,
        name: name === undefined ? undefined : display(name),
        nameTruncated: name !== undefined && name.length > 256,
        version: doc.version === undefined ? undefined : display(doc.version),
        labels: labels === undefined ? undefined : display(labels),
        receiverIds: Object.freeze(
            modules.slice(0, 8).map((module) =>
                Object.freeze({
                    module: display(String(module)),
                    value: display(doc.scalarText(["header", "modelId", module, "val"]) ?? "(missing/non-scalar)"),
                }),
            ),
        ),
        status:
            role === "metadata"
                ? "Raw metadata only"
                : doc.kind !== "model"
                  ? "Not a model"
                  : doc.mode === "verification-only"
                    ? "Pinned subset checked - read-only"
                    : "Unqualified - read-only",
        diagnostics: Object.freeze(diagnostics),
        groups: Object.freeze(
            ["header", "timers", "expoData", "mixData", "limitData", "moduleData"].map((group) =>
                Object.freeze({ name: group, count: doc.childKeys([group])?.length }),
            ),
        ),
        scalars: Object.freeze(
            scalars.slice(0, 500).map((scalar) =>
                Object.freeze({
                    path: display(JSON.stringify(scalar.path)),
                    text: display(scalar.text),
                }),
            ),
        ),
        scalarLimitReached: scalars.length > 500,
        references: inspectNativeReferenceScalars(
            doc.kind,
            scalars.slice(0, 500),
            doc.version === POCKET_2_12_4.version ? profileId : undefined,
        ),
        inputReferences: details && role === "model" ? inspectModelInputReferences(doc, profileId, scalars) : undefined,
        draftEligible: role === "model" && doc.kind === "model" && doc.mode === "verification-only",
    });
}

export async function browseModels(
    workspace: RawWorkspace,
    profileId?: string,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
): Promise<ModelCatalogue> {
    const candidates = modelCandidates(workspace);
    const rows: ModelRow[] = [];
    for (const file of candidates) {
        rows.push(await inspectModelFile(file, profileId, signal, false));
        onProgress?.(rows.length, candidates.length);
    }
    const warnings = [
        "The catalogue and captured originals are read-only; RAM drafts are separate. File declarations and selected format context do not identify a physical radio.",
    ];
    if (workspace.status === "incomplete")
        warnings.push("Workspace incomplete: missing or unscanned models cannot be ruled out.");
    const names = new Map<string, number>();
    const indices = new Map<number, number>();
    for (const row of rows.filter((row) => row.role === "model")) {
        if (row.name !== undefined && !row.nameTruncated)
            names.set(portableName(row.name), (names.get(portableName(row.name)) ?? 0) + 1);
        if (row.filenameIndex !== undefined) indices.set(row.filenameIndex, (indices.get(row.filenameIndex) ?? 0) + 1);
    }
    if ([...names.values()].some((count) => count > 1))
        warnings.push("Duplicate displayed names (case/NFC-normalized) exist. Filenames remain separate.");
    if ([...indices.values()].some((count) => count > 1))
        warnings.push("Multiple filenames claim the same numeric filename index; no slot is merged.");
    const gaps: string[] = [];
    let previous = -1;
    for (const index of [...indices.keys()].sort((a, b) => a - b)) {
        if (index > previous + 1 && gaps.length < 20) gaps.push(`${previous + 1}..${index - 1}`);
        previous = index;
    }
    if (gaps.length)
        warnings.push(`Numeric filename gaps (first 20 ranges, not proof of empty radio slots): ${gaps.join(", ")}.`);
    const metadata = rows.filter((row) => row.role === "metadata");
    if (!metadata.length)
        warnings.push(
            "No labels.yml/models.yml metadata captured. Pocket uses numbered slots; other organization profiles are not qualified.",
        );
    let activeReference = "Unknown: no qualified saved-radio reference. No active model is inferred from filenames.";
    let activeEntryId: number | undefined;
    const radio = workspace.entries.filter((entry) => portableName(entry.path) === "radio/radio.yml");
    if (
        radio.length === 1 &&
        radio[0]?.kind === "file" &&
        radio[0].data &&
        !radio[0].diagnostics.length &&
        radio[0].data.size <= NATIVE_YAML_LIMITS.bytes
    ) {
        let radioBytes: ArrayBuffer | undefined;
        try {
            radioBytes = await readBlobBytes(radio[0].data, signal);
        } catch {
            checkCaptureCancellation(signal);
            warnings.push(
                "Saved radio metadata could not be read. Model rows remain available; no active reference is inferred.",
            );
        }
        if (radioBytes) {
            const doc = inspectNativeYaml(new Uint8Array(radioBytes), { profileId });
            if (!doc.structurallyReadable)
                warnings.push(
                    "Saved radio metadata is structurally ambiguous/unsupported; no active reference is inferred.",
                );
            else {
                const indexText = doc.scalarText(["currModel"]);
                const filename = doc.scalarText(["currModelFilename"]);
                activeReference = `Saved declarations only: currModel=${display(indexText ?? "(absent)")}; currModelFilename=${display(filename ?? "(absent)")}.`;
                if (
                    profileId === POCKET_2_12_4.id &&
                    doc.mode === "verification-only" &&
                    indexText &&
                    /^\d+$/.test(indexText)
                ) {
                    const index = Number(indexText);
                    const matching = rows.filter((row) => row.role === "model" && row.filenameIndex === index);
                    if (matching.length === 1 && workspace.source.kind !== "files") {
                        activeEntryId = matching[0]?.file.id;
                        activeReference +=
                            " Pinned Pocket numbered-slot reference resolves to the marked file, not a connected radio.";
                    } else warnings.push("Saved active model reference is missing or ambiguous in this selection.");
                    if (filename)
                        warnings.push(
                            "currModelFilename is retained as a separate declaration; it does not override Pocket's numbered currModel reference.",
                        );
                }
            }
        }
    }
    checkCaptureCancellation(signal);
    return Object.freeze({
        rows: Object.freeze(rows),
        warnings: Object.freeze(warnings),
        activeReference,
        activeEntryId,
    });
}
