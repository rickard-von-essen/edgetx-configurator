import { sha256Blob } from "../../services/storage/digest";
import { snapshotBlob } from "../../services/storage/snapshot";
import { artifactFilename, requireCatalogAsset } from "./catalog";
import type { CatalogAsset, CatalogRelease } from "./catalog";
import { checkDownloadCancellation, DOWNLOAD_LIMITS, requestDownloadBytes } from "./request";

export interface ArtifactSelection {
    readonly release: CatalogRelease;
    readonly asset: CatalogAsset;
}
export interface ArtifactReview {
    readonly filename: string;
    readonly blob: Blob;
    readonly sha256: string;
    readonly source: "direct" | "local";
    readonly selection?: ArtifactSelection;
    readonly integrity: "published-sha256-match" | "size-only" | "unattributed";
}
const reviews = new WeakSet<ArtifactReview>();
export function requireArtifactReview(result: ArtifactReview): void {
    if (!reviews.has(result)) throw new Error("Complete a new artifact review before preparation.");
}
function checkSize(size: number) {
    if (!Number.isSafeInteger(size) || size < 1 || size > DOWNLOAD_LIMITS.artifactBytes)
        throw new Error("Artifact must be nonempty and at most 64 MiB. No partial artifact is retained.");
}
function checkSelection(selection?: ArtifactSelection) {
    if (!selection) return;
    requireCatalogAsset(selection.release, selection.asset);
    checkSize(selection.asset.size);
}
async function review(
    blob: Blob,
    filename: string,
    source: ArtifactReview["source"],
    selection?: ArtifactSelection,
    signal?: AbortSignal,
): Promise<ArtifactReview> {
    checkDownloadCancellation(signal);
    checkSize(blob.size);
    if (selection && blob.size !== selection.asset.size)
        throw new Error("Artifact byte size does not match the selected official catalog asset.");
    const sha256 = await sha256Blob(blob, signal);
    checkDownloadCancellation(signal);
    if (selection?.asset.sha256 && sha256 !== selection.asset.sha256)
        throw new Error("Artifact SHA-256 does not match the published GitHub catalog digest. Review blocked.");
    const result: ArtifactReview = Object.freeze({
        filename,
        blob,
        sha256,
        source,
        selection: selection ? Object.freeze({ ...selection }) : undefined,
        integrity: selection?.asset.sha256 ? "published-sha256-match" : selection ? "size-only" : "unattributed",
    });
    reviews.add(result);
    return result;
}
export async function fetchArtifact(selection: ArtifactSelection, signal?: AbortSignal): Promise<ArtifactReview> {
    checkSelection(selection);
    const blob = await requestDownloadBytes(selection.asset.url, {
        artifact: true,
        expectedSize: selection.asset.size,
        signal,
    });
    return review(blob, selection.asset.name, "direct", selection, signal);
}
export async function inspectLocalArtifact(
    file: File,
    selection?: ArtifactSelection,
    signal?: AbortSignal,
): Promise<ArtifactReview> {
    checkDownloadCancellation(signal);
    checkSelection(selection);
    artifactFilename(file.name);
    checkSize(file.size);
    if (selection && file.size !== selection.asset.size)
        throw new Error("Local artifact size does not match the selected catalog asset.");
    return review(await snapshotBlob(file, signal), file.name, "local", selection, signal);
}
export function prepareArtifactDownload(
    result: ArtifactReview,
    acknowledgements: { reviewed: boolean; outsideSource: boolean },
): ArtifactReview {
    requireArtifactReview(result);
    if (!acknowledgements.reviewed || !acknowledgements.outsideSource)
        throw new Error(
            "Acknowledge the integrity/unknown compatibility review and an offline save away from source/radio.",
        );
    return result;
}
