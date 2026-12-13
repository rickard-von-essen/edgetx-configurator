import type { RawWorkspace } from "../workspaces/workspace";
import { portableName } from "../backups/inventory";
import type { NotesSelection } from "./notesDraft";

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
    readonly coverage: "captured-directory" | "incomplete-directory" | "selected-files" | "captured-archive";
    readonly matches: readonly ModelNotesMatch[];
    readonly warnings: readonly string[];
}

function notesNames(name: string): readonly string[] {
    // Manual lookup prefers underscores; startup lookup reverses this order.
    return [...new Set([`${name.replaceAll(" ", "_")}.txt`, `${name}.txt`])];
}

export function notesBundlePath(
    workspace: RawWorkspace,
    originalName: string,
    name: string,
    selection: NotesSelection,
): string {
    if (!name || !/^[ A-Za-z0-9_,.-]+$/u.test(name)) {
        throw new Error("A nonempty supported model name is required; localized default notes names are not inferred.");
    }
    const review = reviewModelNotes(workspace, originalName, name);
    const source =
        selection.sourceId === undefined
            ? undefined
            : workspace.entries.find((entry) => entry.id === selection.sourceId);
    if (
        selection.sourceId !== undefined &&
        (!source ||
            source.kind !== "file" ||
            source.diagnostics.length ||
            source.path.slice(source.path.lastIndexOf("/") + 1) !== source.name ||
            !review.matches.some((match) => match.path === source.path && match.association !== "new-name"))
    ) {
        throw new Error("Select an explicit original-name notes source from this captured workspace.");
    }
    const filename = source && originalName === name ? source.name : `${name.replaceAll(" ", "_")}.txt`;
    if (
        /[/\\<>:"|?*]/u.test(filename) ||
        /[ .]$/u.test(filename) ||
        /^(con|prn|aux|nul|conin\$|conout\$|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(filename) ||
        new TextEncoder().encode(filename).length > 255
    ) {
        throw new Error("The associated notes filename is not portable. It is not renamed automatically.");
    }
    if (source && originalName === name) return `MODELS/${filename}`;
    const targetKeys = new Set(review.newPaths.map(portableName));
    for (const entry of workspace.entries) {
        const path = workspace.source.kind === "files" ? `MODELS/${entry.name}` : entry.path;
        if (targetKeys.has(portableName(path)) && entry !== source) {
            throw new Error(
                "A target notes name or case/Unicode alias is already captured. Association copy is blocked; no overwrite, merge or ownership is inferred.",
            );
        }
    }
    return `MODELS/${filename}`;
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
        "Model-only export includes no notes/checklists. No associated file is copied, renamed, merged, deleted or overwritten by that action.",
        "Only this captured selection is checked; the app cannot prove physical SD-card coverage or note ownership.",
    ];
    if (selectedFiles) {
        warnings.push(
            "Selected-file matches are basename hints only; their MODELS/ location and other associated files are unknown.",
        );
    } else if (workspace.source.kind === "companion") {
        warnings.push(
            "Only captured Companion archive membership is checked, not SD-card coverage or notes ownership.",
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
            : workspace.source.kind === "companion"
              ? "captured-archive"
              : workspace.status === "complete"
                ? "captured-directory"
                : "incomplete-directory",
        matches: Object.freeze(matches),
        warnings: Object.freeze(warnings),
    });
}
