import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { parseBoundedJson } from "../../services/storage/boundedJson";
import { sha256Blob } from "../../services/storage/digest";
import { readBlobBytes } from "../../services/storage/snapshot";
import { openZip } from "../archives/zip";
import type { ZipMember } from "../archives/zip";
import { requireArtifactReview } from "./artifact";
import type { ArtifactReview } from "./artifact";
import { checkDownloadCancellation, DOWNLOAD_LIMITS } from "./request";

export const POCKET_FIRMWARE_REFERENCE = Object.freeze({
    tag: "v2.12.4",
    sourceCommit: POCKET_2_12_4.sourceCommit,
    bundleSha256: "cea098f12ac2710b3611a5bd9eff2ef73a35396c1aba0b433aff1fa3d339875b",
    manifestSha256: "3b5425842084a0c3b7f476eb9672e0cfa8f86fb6ef35ea6628cd58a7235cef65",
    memberName: "pocket-def35ad.bin",
    memberBytes: 519_580,
    memberSha256: "8e863307a61815588e2c6ffa68d2e0156b5481c9d2e03826afa65f9c47c357a4",
    targetName: "RadioMaster Pocket",
    targetPrefix: "pocket-",
});
export const FIRMWARE_LIMITS = Object.freeze({
    archiveBytes: DOWNLOAD_LIMITS.artifactBytes,
    manifestBytes: DOWNLOAD_LIMITS.metadataBytes,
    metadataBytes: 4 * 1024 * 1024,
    entries: 512,
    totalBytes: 256 * 1024 * 1024,
    binaryBytes: 8 * 1024 * 1024,
});
export interface FirmwareInspection {
    readonly artifact: ArtifactReview;
    readonly targetName: string;
    readonly targetPrefix: string;
    readonly memberName: string;
    readonly memberBytes: number;
    readonly indexedMembers: number;
}
export interface FirmwareMemberReview {
    readonly inspection: FirmwareInspection;
    readonly blob: Blob;
    readonly sha256: string;
    readonly filename: string;
}
const inspections = new WeakMap<
    FirmwareInspection,
    { index: Awaited<ReturnType<typeof openZip>>; member: ZipMember }
>();
const memberReviews = new WeakSet<FirmwareMemberReview>();

export function firmwareBundleIssue(artifact?: ArtifactReview): string | undefined {
    if (!artifact) return "Review a catalog-selected pinned firmware bundle first.";
    if (
        artifact.selection?.release.kind !== "firmware" ||
        artifact.selection.release.tag !== POCKET_FIRMWARE_REFERENCE.tag ||
        artifact.selection.asset.name !== "edgetx-firmware-v2.12.4.zip"
    )
        return "Only an explicitly catalog-selected official v2.12.4 whole firmware bundle is qualified for member review. Other artifacts remain opaque.";
    if (artifact.integrity !== "published-sha256-match" || artifact.sha256 !== POCKET_FIRMWARE_REFERENCE.bundleSha256)
        return "Both the published GitHub digest and pinned reference bundle SHA-256 must match. This artifact stays opaque.";
    return undefined;
}
export function validateFirmwareTargets(text: string): void {
    if (new TextEncoder().encode(text).byteLength > FIRMWARE_LIMITS.manifestBytes)
        throw new Error("Firmware manifest exceeds 2 MiB.");
    const data = parseBoundedJson(text, 20_000, 8);
    if (
        typeof data !== "object" ||
        data === null ||
        !("targets" in data) ||
        !Array.isArray(data.targets) ||
        !data.targets.length ||
        data.targets.length > DOWNLOAD_LIMITS.targets
    )
        throw new Error("Firmware fw.json requires a targets array of at most 256 [name, prefix] pairs.");
    const prefixes = new Set<string>();
    let pocket = false;
    for (const row of data.targets) {
        if (
            !Array.isArray(row) ||
            row.length !== 2 ||
            typeof row[0] !== "string" ||
            !row[0] ||
            row[0].length > 160 ||
            [...row[0]].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
            typeof row[1] !== "string" ||
            !/^[a-z0-9][a-z0-9-]{0,79}-$/u.test(row[1])
        )
            throw new Error("Invalid firmware target [name, prefix] pair.");
        if (prefixes.has(row[1])) throw new Error("Ambiguous duplicate firmware target prefix.");
        prefixes.add(row[1]);
        if (row[0] === POCKET_FIRMWARE_REFERENCE.targetName && row[1] === POCKET_FIRMWARE_REFERENCE.targetPrefix)
            pocket = true;
    }
    if (!pocket)
        throw new Error("The manifest does not declare the exact supported RadioMaster Pocket / pocket- claim.");
}
export async function inspectFirmwareBundle(
    artifact: ArtifactReview,
    signal?: AbortSignal,
): Promise<FirmwareInspection> {
    requireArtifactReview(artifact);
    const issue = firmwareBundleIssue(artifact);
    if (issue) throw new Error(issue);
    checkDownloadCancellation(signal);
    const index = await openZip(artifact.blob, {
        signal,
        unixExtras: true,
        limits: {
            archiveBytes: FIRMWARE_LIMITS.archiveBytes,
            totalBytes: FIRMWARE_LIMITS.totalBytes,
            metadataBytes: FIRMWARE_LIMITS.metadataBytes,
            entries: FIRMWARE_LIMITS.entries,
        },
    });
    if (index.members.some((member) => member.directory || member.path.includes("/")))
        throw new Error("Only the pinned flat, regular-file firmware ZIP layout is supported.");
    const manifest = index.members.find((member) => member.path === "fw.json");
    if (!manifest)
        throw new Error("The firmware bundle has no exact root fw.json; nested or renamed manifests are not guessed.");
    const manifestBlob = await index.read(manifest, { signal, maxBytes: FIRMWARE_LIMITS.manifestBytes });
    if ((await sha256Blob(manifestBlob, signal)) !== POCKET_FIRMWARE_REFERENCE.manifestSha256)
        throw new Error("Firmware manifest SHA-256 differs from the qualified pinned reference.");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await readBlobBytes(manifestBlob, signal));
    validateFirmwareTargets(text);
    const candidates = index.members.filter((member) => /^pocket-.*\.(bin|uf2)$/iu.test(member.path));
    const member = candidates[0];
    if (candidates.length !== 1 || member?.path !== POCKET_FIRMWARE_REFERENCE.memberName)
        throw new Error("Missing, ambiguous or non-pinned Pocket binary. No filename-only target inference.");
    if (member.size !== POCKET_FIRMWARE_REFERENCE.memberBytes || member.size > FIRMWARE_LIMITS.binaryBytes)
        throw new Error("Pocket binary size differs from the pinned reference or exceeds 8 MiB.");
    checkDownloadCancellation(signal);
    const result = Object.freeze({
        artifact,
        targetName: POCKET_FIRMWARE_REFERENCE.targetName,
        targetPrefix: POCKET_FIRMWARE_REFERENCE.targetPrefix,
        memberName: member.path,
        memberBytes: member.size,
        indexedMembers: index.members.length,
    });
    inspections.set(result, { index, member });
    return result;
}
export async function extractPocketFirmware(
    inspection: FirmwareInspection,
    selectedPrefix: string,
    signal?: AbortSignal,
): Promise<FirmwareMemberReview> {
    const source = inspections.get(inspection);
    if (!source) throw new Error("Inspect this genuine pinned bundle before selecting a firmware member.");
    if (selectedPrefix !== POCKET_FIRMWARE_REFERENCE.targetPrefix)
        throw new Error("Explicitly select the supported Pocket manifest claim; physical identity is not inferred.");
    const blob = await source.index.read(source.member, { signal, maxBytes: FIRMWARE_LIMITS.binaryBytes });
    const sha256 = await sha256Blob(blob, signal);
    checkDownloadCancellation(signal);
    if (sha256 !== POCKET_FIRMWARE_REFERENCE.memberSha256)
        throw new Error(
            "Pocket binary SHA-256 differs from the qualified pinned reference. No member download prepared.",
        );
    const result = Object.freeze({ inspection, blob, sha256, filename: source.member.path });
    memberReviews.add(result);
    return result;
}
export function preparePocketFirmware(
    result: FirmwareMemberReview,
    acknowledgements: { reviewed: boolean; outsideSource: boolean },
): FirmwareMemberReview {
    if (!memberReviews.has(result)) throw new Error("Extract and verify a new firmware member before preparation.");
    if (!acknowledgements.reviewed || !acknowledgements.outsideSource)
        throw new Error(
            "Acknowledge the firmware claim/unknown compatibility limits and an offline save away from source/radio.",
        );
    return result;
}
