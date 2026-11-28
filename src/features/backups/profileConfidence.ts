import { inspectNativeYaml, NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../domain/edgetx/profile";
import { readBlobBytes, checkCaptureCancellation } from "../../services/storage/snapshot";
import type { RawWorkspace } from "../workspaces/workspace";
import { portableName } from "./inventory";

export interface ProfileConfidence {
    readonly level: "unknown" | "declared" | "format-match" | "mismatch";
    readonly message: string;
    readonly board?: string;
    readonly version?: string;
    readonly hardwareIdentity: "unverified";
}

function confidence(
    level: ProfileConfidence["level"],
    message: string,
    board?: string,
    version?: string,
): ProfileConfidence {
    return Object.freeze({ level, message, board, version, hardwareIdentity: "unverified" });
}

export async function inspectBackupProfile(
    workspace: RawWorkspace,
    selectedProfileId?: string,
    signal?: AbortSignal,
): Promise<ProfileConfidence> {
    checkCaptureCancellation(signal);
    const entries = workspace.entries.filter((entry) => portableName(entry.path) === "radio/radio.yml");
    if (entries.length !== 1)
        return confidence("unknown", "No unique RADIO/radio.yml entry is available. No radio identity is inferred.");
    const entry = entries[0];
    if (entry?.kind !== "file" || !entry.data || entry.diagnostics.length) {
        return confidence(
            "unknown",
            "The radio declaration is not safely captured; its bytes remain in the inventory.",
        );
    }
    if (entry.data.size > NATIVE_YAML_LIMITS.bytes) {
        return confidence("unknown", "Radio metadata exceeds the inspection limit; raw backup selection is unchanged.");
    }
    if (selectedProfileId && selectedProfileId !== profile.id) {
        return confidence("unknown", "The selected profile is not supported for inspection.");
    }
    let bytes: ArrayBuffer;
    try {
        bytes = await readBlobBytes(entry.data, signal);
    } catch {
        checkCaptureCancellation(signal);
        return confidence("unknown", "The captured radio metadata could not be read. Raw selection is unchanged.");
    }
    checkCaptureCancellation(signal);
    const document = inspectNativeYaml(new Uint8Array(bytes), { profileId: selectedProfileId || undefined });
    const policyOnly = new Set([
        "target-profile-required",
        "unsupported-version",
        "unsupported-board",
        "unsupported-rf-configuration",
        "manual-edit-marker",
        "checksum-mismatch",
        "unsupported-checksum",
        "unsupported-value",
    ]);
    if (
        document.kind !== "radio" ||
        !document.board ||
        !document.version ||
        document.board.length > 64 ||
        !/^[A-Za-z0-9_-]+$/.test(document.board) ||
        document.version.length > 64 ||
        !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?$/.test(document.version) ||
        document.diagnostics.some((diagnostic) => !policyOnly.has(diagnostic.code))
    ) {
        return confidence("unknown", "The radio declaration is ambiguous or unsupported; no profile is inferred.");
    }
    if (selectedProfileId && (document.board !== profile.board || document.version !== profile.version)) {
        return confidence(
            "mismatch",
            "File declarations do not match the profile you selected. Raw backup bytes are not converted.",
            document.board,
            document.version,
        );
    }
    if (selectedProfileId && document.mode === "verification-only") {
        return confidence(
            "format-match",
            "Radio-file subset and checksum checks match the explicitly selected profile. Hardware and models remain unverified.",
            document.board,
            document.version,
        );
    }
    return confidence(
        "declared",
        selectedProfileId
            ? `Declarations are available but selected-profile checks did not pass (${document.diagnostics[0]?.code}). Hardware remains unverified.`
            : "These are file declarations only. No target profile or checksum qualification has been applied.",
        document.board,
        document.version,
    );
}
