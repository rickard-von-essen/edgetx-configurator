import type { RawWorkspace, WorkspaceEntry } from "../workspaces/workspace";

export type BackupScope = "full" | "configuration";

export interface BackupInventoryRow {
    readonly entry: WorkspaceEntry;
    readonly included: boolean;
    readonly reason: string;
    readonly emptyDirectory: boolean | null;
}

export interface BackupInventory {
    readonly scope: BackupScope;
    readonly rows: readonly BackupInventoryRow[];
    readonly includedEntries: readonly WorkspaceEntry[];
    readonly includedFiles: number;
    readonly includedDirectories: number;
    readonly emptyDirectories: number;
    readonly unknownEmptyDirectories: number;
    readonly knownSourceBytes: number | null;
    readonly unknownSizeFiles: number;
    readonly capturedBytes: number;
    readonly uncapturedFiles: number;
    readonly excludedEntries: number;
    readonly blockers: readonly string[];
    readonly warnings: readonly string[];
}

export function portableName(value: string): string {
    return value.normalize("NFC").toLowerCase();
}

export function configurationEntry(entry: Pick<WorkspaceEntry, "path" | "kind">) {
    const path = portableName(entry.path);
    return (
        path === "radio" ||
        path.startsWith("radio/") ||
        path === "models" ||
        path.startsWith("models/") ||
        (entry.kind === "file" && ["edgetx.sdcard.version", "edgetx.sdcard.target"].includes(path))
    );
}

export function backupInventory(workspace: RawWorkspace, scope: BackupScope): BackupInventory {
    const parents = new Set<string>();
    for (const entry of workspace.entries) {
        let path = portableName(entry.path);
        for (let slash = path.lastIndexOf("/"); slash >= 0; slash = path.lastIndexOf("/")) {
            path = path.slice(0, slash);
            parents.add(path);
        }
    }
    const rows = workspace.entries.map((entry): BackupInventoryRow => {
        const included = scope === "full" || configurationEntry(entry);
        const hasChildren = parents.has(portableName(entry.path));
        return Object.freeze({
            entry,
            included,
            reason: included
                ? scope === "full"
                    ? workspace.source.kind === "directory"
                        ? "Entire selected directory"
                        : "Recorded individual file; not a full SD tree"
                    : "RADIO/MODELS tree or declared root metadata"
                : "Outside RADIO/MODELS and the declared root SD-pack metadata",
            emptyDirectory:
                entry.kind !== "directory" || hasChildren ? false : workspace.status === "complete" ? true : null,
        });
    });
    const includedEntries = rows.filter((row) => row.included).map((row) => row.entry);
    let includedFiles = 0;
    let knownSourceBytes: number | null = 0;
    let unknownSizeFiles = 0;
    let capturedBytes = 0;
    let uncapturedFiles = 0;
    for (const entry of includedEntries) {
        if (entry.kind !== "file") continue;
        includedFiles++;
        if (entry.size === null) {
            unknownSizeFiles++;
        } else if (knownSourceBytes !== null) {
            const sum: number = knownSourceBytes + entry.size;
            knownSourceBytes = Number.isSafeInteger(sum) ? sum : null;
        }
        if (entry.data) capturedBytes += entry.data.size;
        else uncapturedFiles++;
    }
    const blockers: string[] = [];
    const warnings = [
        "Only the selected directory tree is covered; the app cannot prove it is the entire SD card.",
        "Installed MCU, bootloader and RF-module firmware are not captured, even when firmware files exist in the tree.",
        "Archive generation uses captured bytes and writes nothing to the source. A generated archive is not a confirmed save.",
    ];
    if (workspace.source.kind !== "directory") {
        blockers.push(
            "Open an SD-card root directory to plan these backup scopes. Individual files and opaque archives are not a full SD tree.",
        );
    }
    if (workspace.status !== "complete") {
        blockers.push("The source capture is incomplete. Unreadable or unscanned data must be resolved before export.");
    }
    if (knownSourceBytes === null) blockers.push("The total source size exceeds the supported integer range.");
    if (scope === "configuration") {
        warnings.push(
            "Configuration-only excludes images, sounds, scripts, logs, firmware files and other root content. It is not a full or self-contained SD backup.",
        );
        if (!includedEntries.length)
            blockers.push("No RADIO/MODELS paths or declared root metadata were found. Select the SD-card root.");
        if (!includedEntries.some((entry) => portableName(entry.path) === "radio/radio.yml" && entry.kind === "file")) {
            warnings.push("RADIO/radio.yml is absent from this selection; radio settings are not included.");
        }
    }
    return Object.freeze({
        scope,
        rows: Object.freeze(rows),
        includedEntries: Object.freeze(includedEntries),
        includedFiles,
        includedDirectories: includedEntries.length - includedFiles,
        emptyDirectories: rows.filter(
            (row) => row.included && row.entry.kind === "directory" && row.emptyDirectory === true,
        ).length,
        unknownEmptyDirectories: rows.filter(
            (row) => row.included && row.entry.kind === "directory" && row.emptyDirectory === null,
        ).length,
        knownSourceBytes,
        unknownSizeFiles,
        capturedBytes,
        uncapturedFiles,
        excludedEntries: rows.filter((row) => !row.included).length,
        blockers: Object.freeze(blockers),
        warnings: Object.freeze(warnings),
    });
}

export function backupFilenameIssue(workspace: RawWorkspace, name: string): string | undefined {
    return archiveFilenameIssue(
        name,
        workspace.entries.map((entry) => entry.name),
    );
}

export function archiveFilenameIssue(name: string, sourceNames: readonly string[]): string | undefined {
    if (
        !name ||
        name === "." ||
        name === ".." ||
        /[/\\]/u.test(name) ||
        [...name].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    ) {
        return "Use a filename without path separators or control characters.";
    }
    if (!/\.zip$/i.test(name)) return "Use .zip for archive output, not the native Companion .etx format.";
    if (
        /[<>:"|?*]/u.test(name) ||
        /[ .]$/u.test(name) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[ .]|$)/i.test(name)
    ) {
        return "Use a portable archive filename without reserved characters, device names or trailing spaces/dots.";
    }
    if (new TextDecoder().decode(new TextEncoder().encode(name)) !== name) {
        return "The archive filename cannot be preserved as UTF-8.";
    }
    if (new TextEncoder().encode(name).byteLength > 255) return "The output filename is too long for a portable file.";
    if (sourceNames.some((source) => portableName(source) === portableName(name))) {
        return "That name matches a recorded source file or directory. Choose a distinct backup filename.";
    }
    return undefined;
}
