import { parseBoundedJson } from "../../services/storage/boundedJson";
import { readBlobBytes } from "../../services/storage/snapshot";
import { checkDownloadCancellation, DOWNLOAD_LIMITS, requestDownloadBytes } from "./request";

export type CatalogKind = "firmware" | "sdcard";
const repositories: Record<CatalogKind, string> = {
    firmware: "EdgeTX/edgetx",
    sdcard: "EdgeTX/edgetx-sdcard",
};
export interface CatalogAsset {
    readonly id: number;
    readonly name: string;
    readonly size: number;
    readonly url: string;
    readonly sha256: string | null;
}
export interface CatalogRelease {
    readonly id: number;
    readonly kind: CatalogKind;
    readonly tag: string;
    readonly url: string;
    readonly assets: readonly CatalogAsset[];
}
export interface SdTarget {
    readonly name: string;
    readonly prefix: string;
    readonly asset: CatalogAsset;
}
const knownReleases = new WeakSet<CatalogRelease>();
function record(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new Error("Official metadata contains an invalid object.");
    return value as Record<string, unknown>;
}
function positiveId(value: unknown): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
        throw new Error("Official metadata contains an invalid ID or byte size.");
    return value;
}
export function artifactFilename(name: unknown): string {
    if (
        typeof name !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/u.test(name) ||
        name.endsWith(".") ||
        /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(name)
    )
        throw new Error("Artifact filename is not a portable bounded basename.");
    return name;
}
function json(text: string): unknown {
    if (new TextEncoder().encode(text).byteLength > DOWNLOAD_LIMITS.metadataBytes)
        throw new Error("Official metadata exceeds the 2 MiB limit.");
    return parseBoundedJson(text, 100_000, 16);
}
export function catalogPageUrl(kind: CatalogKind, page: number): string {
    if (!Object.hasOwn(repositories, kind)) throw new Error("Unknown official catalog.");
    if (!Number.isSafeInteger(page) || page < 1 || page > DOWNLOAD_LIMITS.pages)
        throw new Error("Choose an explicit release page from 1 to 50.");
    return `https://api.github.com/repos/${repositories[kind]}/releases?per_page=${DOWNLOAD_LIMITS.releases}&page=${page}`;
}
export function parseCatalog(text: string, kind: CatalogKind): readonly CatalogRelease[] {
    catalogPageUrl(kind, 1);
    const data = json(text);
    if (!Array.isArray(data) || data.length > DOWNLOAD_LIMITS.releases)
        throw new Error("Official catalog must be a page of at most 20 releases.");
    const tags = new Set<string>();
    const ids = new Set<number>();
    const releases: CatalogRelease[] = [];
    for (const value of data) {
        const row = record(value);
        if (typeof row.draft !== "boolean" || typeof row.prerelease !== "boolean")
            throw new Error("Release stability flags are missing or invalid.");
        if (row.draft || row.prerelease) continue;
        if (
            typeof row.tag_name !== "string" ||
            !/^v(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})$/u.test(row.tag_name)
        )
            continue;
        const tag = row.tag_name;
        const id = positiveId(row.id);
        if (tags.has(tag) || ids.has(id)) throw new Error("Duplicate official release tag or ID.");
        tags.add(tag);
        ids.add(id);
        const base = `https://github.com/${repositories[kind]}/releases`;
        if (row.html_url !== `${base}/tag/${tag}`) throw new Error("Release link is not the exact official tag URL.");
        if (!Array.isArray(row.assets) || row.assets.length > DOWNLOAD_LIMITS.assets)
            throw new Error("Release assets are missing or exceed the 128-asset limit.");
        const names = new Set<string>();
        const assetIds = new Set<number>();
        const assets: CatalogAsset[] = [];
        for (const value of row.assets) {
            const asset = record(value);
            const name = artifactFilename(asset.name);
            const assetId = positiveId(asset.id);
            const size = positiveId(asset.size);
            if (names.has(name.toLowerCase()) || assetIds.has(assetId))
                throw new Error("Duplicate or aliased official release asset.");
            names.add(name.toLowerCase());
            assetIds.add(assetId);
            const url = `${base}/download/${tag}/${name}`;
            if (asset.browser_download_url !== url)
                throw new Error("Asset link is not the exact official release download URL.");
            if (
                asset.digest !== null &&
                asset.digest !== undefined &&
                (typeof asset.digest !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(asset.digest))
            )
                throw new Error("Unsupported or malformed published asset digest.");
            if (kind === "firmware" ? name !== `edgetx-firmware-${tag}.zip` : !name.endsWith(".zip")) continue;
            assets.push(
                Object.freeze({
                    id: assetId,
                    name,
                    size,
                    url,
                    sha256: typeof asset.digest === "string" ? asset.digest.slice(7) : null,
                }),
            );
        }
        const release: CatalogRelease = Object.freeze({
            id,
            kind,
            tag,
            url: `${base}/tag/${tag}`,
            assets: Object.freeze(assets),
        });
        knownReleases.add(release);
        releases.push(release);
    }
    return Object.freeze(releases);
}
export function requireCatalogRelease(release: CatalogRelease): void {
    if (!knownReleases.has(release)) throw new Error("Load and explicitly select a validated official release.");
}
export function requireCatalogAsset(release: CatalogRelease, asset: CatalogAsset): void {
    requireCatalogRelease(release);
    if (!release.assets.includes(asset)) throw new Error("Select an asset belonging to this validated release.");
}
async function metadataText(url: string, signal?: AbortSignal): Promise<string> {
    const blob = await requestDownloadBytes(url, { signal });
    const bytes = await readBlobBytes(blob, signal);
    checkDownloadCancellation(signal);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
export async function loadCatalog(
    kind: CatalogKind,
    page: number,
    signal?: AbortSignal,
): Promise<readonly CatalogRelease[]> {
    return parseCatalog(await metadataText(catalogPageUrl(kind, page), signal), kind);
}
export function sdManifestUrl(release: CatalogRelease): string {
    requireCatalogRelease(release);
    if (release.kind !== "sdcard") throw new Error("SD target metadata requires an explicitly selected SD release.");
    return `https://raw.githubusercontent.com/${repositories.sdcard}/${release.tag}/sdcard.json`;
}
export function parseSdTargets(
    text: string,
    release: CatalogRelease,
): { readonly targets: readonly SdTarget[]; readonly unsupported: number } {
    sdManifestUrl(release);
    const data = record(json(text)).targets;
    if (!Array.isArray(data) || data.length > DOWNLOAD_LIMITS.targets)
        throw new Error("Official SD metadata requires a targets array of at most 256 tuples.");
    const prefixes = new Set<string>();
    const targets: SdTarget[] = [];
    let unsupported = 0;
    for (const value of data) {
        if (
            !Array.isArray(value) ||
            value.length !== 3 ||
            typeof value[0] !== "string" ||
            !value[0] ||
            value[0].length > 160 ||
            [...value[0]].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
            typeof value[1] !== "string" ||
            !/^[a-z0-9][a-z0-9._-]{0,79}$/u.test(value[1]) ||
            typeof value[2] !== "string" ||
            !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/u.test(value[2])
        )
            throw new Error("Invalid official SD [name, target prefix, asset stem] tuple.");
        if (prefixes.has(value[1])) throw new Error("Duplicate SD target prefix.");
        prefixes.add(value[1]);
        if (value[1] !== "pocket-" || value[0] !== "RadioMaster Pocket") {
            unsupported++;
            continue;
        }
        const asset = release.assets.find((asset) => asset.name === `${value[2]}.zip`);
        if (!asset) throw new Error("Pocket SD manifest mapping has no matching ZIP asset in the selected release.");
        targets.push(Object.freeze({ name: value[0], prefix: value[1], asset }));
    }
    return Object.freeze({ targets: Object.freeze(targets), unsupported });
}
export async function loadSdTargets(release: CatalogRelease, signal?: AbortSignal) {
    return parseSdTargets(await metadataText(sdManifestUrl(release), signal), release);
}
