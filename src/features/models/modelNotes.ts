import type { RawWorkspace } from "../workspaces/workspace";
import { portableName } from "../backups/inventory";

export interface ModelNotesMatch {
    readonly path: string;
    readonly kind: "file" | "directory";
    readonly association: "original-name" | "new-name" | "both";
    readonly capturedBytes: number | null;
    readonly diagnostics: readonly string[];
}

export interface ModelNotesReview {
    readonly originalPaths: readonly string[];
    readonly newPaths: readonly string[];
    readonly coverage: "captured-directory" | "incomplete-directory" | "selected-files";
    readonly matches: readonly ModelNotesMatch[];
    readonly warnings: readonly string[];
}

function notesNames(name: string): readonly string[] {
    // Pinned 2.12.4 model_notes.cpp tries underscore spaces first, then literal spaces.
    // Companion's getChecklistFilename lowercases the underscore form.
    return [...new Set([`${name.replaceAll(" ", "_")}.txt`, `${name}.txt`])];
}

export function reviewModelNotes(workspace: RawWorkspace, originalName: string, newName: string): ModelNotesReview {
    const originalNames = notesNames(originalName);
    const newNames = notesNames(newName);
    const selectedFiles = workspace.source.kind === "files";
    const key = (name: string) => portableName(selectedFiles ? name : `MODELS/${name}`);
    const oldKeys = new Set(originalNames.map(key));
    const newKeys = new Set(newNames.map(key));
    const matches: ModelNotesMatch[] = [];
    for (const entry of workspace.entries) {
        const path = portableName(selectedFiles ? entry.name : entry.path);
        const old = oldKeys.has(path);
        const next = newKeys.has(path);
        if (!old && !next) continue;
        matches.push(
            Object.freeze({
                path: entry.path,
                kind: entry.kind,
                association: old && next ? "both" : old ? "original-name" : "new-name",
                capturedBytes: entry.kind === "file" ? (entry.data?.size ?? null) : null,
                diagnostics: Object.freeze(entry.diagnostics.map((issue) => issue.message)),
            }),
        );
    }
    const warnings = [
        "Model export includes no notes/checklists. No associated file is copied, renamed, merged, deleted or overwritten.",
        "Only this captured selection is checked; the app cannot prove physical SD-card coverage or note ownership.",
    ];
    if (selectedFiles) {
        warnings.push(
            "Selected-file matches are basename hints only; their MODELS/ location and other associated files are unknown.",
        );
    } else if (workspace.status === "incomplete") {
        warnings.push(
            "The captured directory is incomplete. Missing, unreadable or unscanned notes cannot be ruled out.",
        );
    }
    if (!originalName || !newName) {
        warnings.push(
            "An empty name can use localized default/slot-based notes on the numbered radio. Those paths cannot be inferred here; MODELS/.txt is only the Companion-name candidate.",
        );
    }
    if (!matches.length)
        warnings.push("No matching notes were found in this captured selection; this does not prove that none exist.");
    if (originalName !== newName && matches.some((entry) => entry.association === "original-name")) {
        warnings.push(
            "Existing old-name notes will not follow the exported model name automatically. Review the association manually.",
        );
    }
    if (matches.some((entry) => entry.association === "new-name")) {
        warnings.push(
            "A new-name notes path already exists and may belong to another model. Do not overwrite or silently reassociate it.",
        );
    }
    if (
        matches.some((entry) => entry.kind === "directory" || entry.capturedBytes === null || entry.diagnostics.length)
    ) {
        warnings.push(
            "Some matching paths are directories, uncaptured or ambiguous. They are not confirmed readable notes.",
        );
    }
    return Object.freeze({
        originalPaths: Object.freeze(originalNames.map((name) => `MODELS/${name}`)),
        newPaths: Object.freeze(newNames.map((name) => `MODELS/${name}`)),
        coverage: selectedFiles
            ? "selected-files"
            : workspace.status === "complete"
              ? "captured-directory"
              : "incomplete-directory",
        matches: Object.freeze(matches),
        warnings: Object.freeze(warnings),
    });
}
