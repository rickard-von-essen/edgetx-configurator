import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, validateBackupPath } from "./archive";
import type { BackupLimits, BackupManifest, BackupManifestEntry, BackupExcludedEntry } from "./archive";
import { WORKSPACE_LIMITS } from "../workspaces/workspace";
import { configurationEntry, portableName } from "./inventory";
import { BackupInspectionError } from "./inspectionError";
import { BoundedJsonError, parseBoundedJson as parseJson } from "../../services/storage/boundedJson";

function invalid(message: string): never {
    throw new BackupInspectionError("invalid", `Invalid backup manifest: ${message}`);
}

function parseBoundedJson(text: string, maxNodes: number): unknown {
    try {
        return parseJson(text, maxNodes, 12);
    } catch (error) {
        if (!(error instanceof BoundedJsonError)) throw error;
        if (error.kind === "limit")
            throw new BackupInspectionError("limit", "Manifest JSON exceeds its node or nesting limit.");
        return invalid(error.message);
    }
}

function record(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return invalid("object expected.");
    return value as Record<string, unknown>;
}
function keys(object: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) {
    if (required.some((key) => !Object.hasOwn(object, key))) invalid("required field is missing.");
    if (Object.keys(object).some((key) => !required.includes(key) && !optional.includes(key))) {
        throw new BackupInspectionError("unsupported", "The manifest contains unsupported schema fields.");
    }
}
function string(value: unknown, max = 4096): string {
    if (typeof value !== "string" || value.length > max) return invalid("invalid or over-limit text.");
    if (new TextDecoder().decode(new TextEncoder().encode(value)) !== value)
        invalid("text cannot be preserved as UTF-8.");
    return value;
}
function literal<T extends string>(value: unknown, expected: T): T {
    if (value !== expected) return invalid(`expected ${expected}.`);
    return expected;
}
function choice<const T extends readonly string[]>(value: unknown, choices: T): T[number] {
    if (typeof value !== "string" || !choices.includes(value)) return invalid("unsupported field value.");
    return value;
}
function integer(value: unknown, maximum: number, minimum = 0): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum)
        return invalid("integer outside supported bounds.");
    return value;
}
function date(value: unknown): string {
    const text = string(value, 32);
    const parsed = new Date(text);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== text) invalid("invalid timestamp.");
    return text;
}
function path(value: unknown, kind: "file" | "directory", limits: BackupLimits): string {
    const text = string(value, limits.maxPathBytes);
    try {
        validateBackupPath(text, limits);
    } catch {
        invalid("unsafe or over-limit relative path.");
    }
    const depth = text.split("/").length - (kind === "file" ? 1 : 0);
    if (depth > WORKSPACE_LIMITS.maxDirectoryDepth) invalid("directory depth exceeds supported limits.");
    return text;
}

export function inspectManifest(bytes: Uint8Array, limits: BackupLimits): BackupManifest {
    if (bytes.length > limits.maxManifestBytes)
        throw new BackupInspectionError("limit", "Manifest exceeds the inspection metadata limit.");
    let text: string;
    try {
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
        return invalid("manifest is not UTF-8.");
    }
    const root = record(parseBoundedJson(text, limits.maxEntries * 16 + 256));
    if (root.format !== BACKUP_FORMAT)
        throw new BackupInspectionError(
            "not-backup",
            "This is not a Configurator backup manifest. Native Companion .etx documents use a different format.",
        );
    if (root.formatVersion !== BACKUP_FORMAT_VERSION)
        throw new BackupInspectionError("unsupported", "This Configurator backup container version is unsupported.");
    keys(root, [
        "format",
        "formatVersion",
        "createdAt",
        "generator",
        "scope",
        "source",
        "profile",
        "integrity",
        "payloadBytes",
        "entries",
        "excludedEntries",
    ]);
    const scope = choice(root.scope, ["full", "configuration"]);
    const generator = record(root.generator);
    keys(generator, ["name", "version"]);
    const source = record(root.source);
    keys(source, [
        "kind",
        "name",
        "coverage",
        "captureStartedAt",
        "captureFinishedAt",
        "contentValidation",
        "hardwareIdentity",
    ]);
    const started = date(source.captureStartedAt);
    const finished = date(source.captureFinishedAt);
    if (Date.parse(finished) < Date.parse(started)) invalid("capture timestamps are out of order.");
    const sourceName = string(source.name, limits.maxPathBytes);
    if (new TextEncoder().encode(sourceName).length > limits.maxPathBytes)
        invalid("source name exceeds its metadata limit.");
    const profile = record(root.profile);
    keys(profile, ["level", "message", "hardwareIdentity", "selectedProfileId"], ["board", "version"]);
    const level = choice(profile.level, ["unknown", "declared", "format-match", "mismatch"]);
    const selectedProfileId = profile.selectedProfileId === null ? null : string(profile.selectedProfileId, 128);
    const board = profile.board === undefined ? undefined : string(profile.board, 64);
    const version = profile.version === undefined ? undefined : string(profile.version, 64);
    if (
        (board !== undefined && !/^[A-Za-z0-9_-]+$/.test(board)) ||
        (version !== undefined && !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?$/.test(version)) ||
        ((level === "format-match" || level === "mismatch") && (!selectedProfileId || !board || !version))
    )
        invalid("inconsistent profile metadata.");
    const integrity = record(root.integrity);
    keys(integrity, ["algorithm", "authenticity"]);
    if (
        !Array.isArray(root.entries) ||
        !Array.isArray(root.excludedEntries) ||
        root.entries.length + root.excludedEntries.length > limits.maxEntries
    )
        invalid("invalid or over-limit entry lists.");
    if (scope === "full" && root.excludedEntries.length) invalid("full-directory backups cannot declare exclusions.");
    if (scope === "configuration" && !root.entries.length) invalid("configuration selection is empty.");
    const paths = new Map<string, { path: string; kind: "file" | "directory"; included: boolean }>();
    let payloadBytes = 0;
    const parseEntry = (value: unknown, included: boolean) => {
        const object = record(value);
        const kind = choice(object.kind, ["file", "directory"]);
        if (!included) keys(object, ["kind", "path", "reason"]);
        else if (kind === "directory") keys(object, ["kind", "path"]);
        else keys(object, ["kind", "path", "size", "sha256"], ["lastModified"]);
        const entryPath = path(object.path, kind, limits);
        const key = portableName(entryPath);
        if (paths.has(key)) invalid("duplicate, overlapping or aliased manifest paths.");
        if (scope === "configuration" && configurationEntry({ path: entryPath, kind }) !== included)
            invalid("entry conflicts with configuration scope.");
        paths.set(key, { path: entryPath, kind, included });
        return { object, kind, path: entryPath };
    };
    const entries = root.entries.map((value): BackupManifestEntry => {
        const { object, kind, path } = parseEntry(value, true);
        if (kind === "directory") return Object.freeze({ kind, path });
        const size = integer(object.size, limits.maxFileBytes);
        payloadBytes += size;
        if (payloadBytes > limits.maxTotalBytes) invalid("payload exceeds its byte budget.");
        const sha256 = string(object.sha256, 64);
        if (!/^[a-f0-9]{64}$/.test(sha256)) invalid("invalid SHA-256 digest.");
        return Object.freeze({
            kind,
            path,
            size,
            sha256,
            ...(object.lastModified === undefined
                ? {}
                : { lastModified: integer(object.lastModified, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER) }),
        });
    });
    const excludedEntries = root.excludedEntries.map((value): BackupExcludedEntry => {
        const { object, kind, path } = parseEntry(value, false);
        return Object.freeze({ kind, path, reason: string(object.reason) });
    });
    for (const entry of paths.values()) {
        let parent = entry.path;
        for (let slash = parent.lastIndexOf("/"); slash >= 0; slash = parent.lastIndexOf("/")) {
            parent = parent.slice(0, slash);
            const directory = paths.get(portableName(parent));
            if (directory?.kind !== "directory" || directory.path !== parent || directory.included !== entry.included)
                invalid("missing, conflicting or aliased parent directory.");
        }
    }
    if (integer(root.payloadBytes, limits.maxTotalBytes) !== payloadBytes)
        invalid("payload size does not match the entry list.");
    return Object.freeze({
        format: BACKUP_FORMAT,
        formatVersion: BACKUP_FORMAT_VERSION,
        createdAt: date(root.createdAt),
        generator: Object.freeze({ name: string(generator.name, 128), version: string(generator.version, 128) }),
        scope,
        source: Object.freeze({
            kind: literal(source.kind, "directory"),
            name: sourceName,
            coverage: literal(source.coverage, "selected-directory-tree"),
            captureStartedAt: started,
            captureFinishedAt: finished,
            contentValidation: literal(source.contentValidation, "not-run"),
            hardwareIdentity: literal(source.hardwareIdentity, "unverified"),
        }),
        profile: Object.freeze({
            level,
            message: string(profile.message),
            hardwareIdentity: literal(profile.hardwareIdentity, "unverified"),
            selectedProfileId,
            ...(board === undefined ? {} : { board }),
            ...(version === undefined ? {} : { version }),
        }),
        integrity: Object.freeze({
            algorithm: literal(integrity.algorithm, "SHA-256"),
            authenticity: literal(integrity.authenticity, "unverified"),
        }),
        payloadBytes,
        entries: Object.freeze(entries),
        excludedEntries: Object.freeze(excludedEntries),
    });
}
