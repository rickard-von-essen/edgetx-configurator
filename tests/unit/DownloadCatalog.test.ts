import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    artifactFilename,
    catalogPageUrl,
    loadCatalog,
    loadSdTargets,
    parseCatalog,
    parseSdTargets,
    sdManifestUrl,
} from "../../src/features/downloads/catalog";
import { fetchArtifact, inspectLocalArtifact, prepareArtifactDownload } from "../../src/features/downloads/artifact";
import { DOWNLOAD_LIMITS, requestDownloadBytes } from "../../src/features/downloads/request";
import { blobText } from "./helpers/recoveryStorage";
import * as digest from "../../src/services/storage/digest";
import { artifactHash, artifactText, releaseRow, sdManifest } from "../fixtures/downloads/catalog";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});
function selected(kind: "firmware" | "sdcard" = "firmware", digest: string | null = `sha256:${artifactHash}`) {
    const row = releaseRow(kind);
    row.assets[0]!.digest = digest;
    const release = parseCatalog(JSON.stringify([row]), kind)[0]!;
    return { release, asset: release.assets[0]! };
}
function response(text: string, init?: ResponseInit) {
    return new Response(new TextEncoder().encode(text), init);
}
describe("bounded explicit official release catalog", () => {
    it("keeps stable pages and official immutable whole assets, ignores additive metadata and never selects an unstable release", () => {
        const row = releaseRow();
        const result = parseCatalog(
            JSON.stringify([
                { ...row, prerelease: true, tag_name: "nightly" },
                { ...row, draft: true },
                row,
                { ...row, tag_name: "v2.13.0-rc1" },
            ]),
            "firmware",
        );
        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({ kind: "firmware", tag: "v2.12.4", assets: [{ sha256: artifactHash }] });
        expect(Object.isFrozen(result[0]?.assets[0])).toBe(true);
        expect(catalogPageUrl("firmware", 2)).toBe(
            "https://api.github.com/repos/EdgeTX/edgetx/releases?per_page=20&page=2",
        );
        expect(catalogPageUrl("sdcard", 1)).toContain("EdgeTX/edgetx-sdcard/releases?");
        for (const page of [0, 51, 1.5, Infinity]) expect(() => catalogPageUrl("firmware", page)).toThrow("page");
    });
    it("rejects duplicate keys/tags/assets, invalid schema/size/digest and nonofficial or encoded URL variants", () => {
        const row = releaseRow();
        expect(() => parseCatalog('[{"draft":false,"dr\\u0061ft":true}]', "firmware")).toThrow("duplicate");
        expect(() => parseCatalog(JSON.stringify([row, row]), "firmware")).toThrow("Duplicate");
        expect(() => parseCatalog(JSON.stringify(Array(21).fill(row)), "firmware")).toThrow("20 releases");
        for (const patch of [
            { id: -1 },
            { draft: "false" },
            { assets: null },
            { html_url: row.html_url + "?x=1" },
            { html_url: row.html_url.replace("github.com", "github.com.evil.invalid") },
        ])
            expect(() => parseCatalog(JSON.stringify([{ ...row, ...patch }]), "firmware")).toThrow();
        for (const patch of [
            { size: 0 },
            { size: Number.MAX_SAFE_INTEGER + 1 },
            { name: "../bad.zip" },
            { digest: "md5:" + "a".repeat(32) },
            { digest: "sha256:bad" },
            { browser_download_url: row.assets[0]!.browser_download_url + "?token=bad" },
            { browser_download_url: row.assets[0]!.browser_download_url.replace(".zip", "%2ezip") },
        ])
            expect(() =>
                parseCatalog(JSON.stringify([{ ...row, assets: [{ ...row.assets[0], ...patch }] }]), "firmware"),
            ).toThrow();
        expect(() =>
            parseCatalog(JSON.stringify([{ ...row, assets: [row.assets[0], row.assets[0]] }]), "firmware"),
        ).toThrow("Duplicate");
        expect(() => parseCatalog(" ".repeat(DOWNLOAD_LIMITS.metadataBytes + 1), "firmware")).toThrow("2 MiB");
        for (const name of ["CON.zip", "foo.", "/foo", "a\\b", "bad:name", "a\nb"])
            expect(() => artifactFilename(name)).toThrow("basename");
    });
    it("loads only on explicit calls with no credentials/referrer, and keeps missing published digests explicit", async () => {
        const row = releaseRow();
        row.assets[0]!.digest = null;
        const fetcher = vi.fn().mockResolvedValue(response(JSON.stringify([row])));
        vi.stubGlobal("fetch", fetcher);
        expect(fetcher).not.toHaveBeenCalled();
        const releases = await loadCatalog("firmware", 1);
        expect(releases[0]?.assets[0]?.sha256).toBeNull();
        expect(fetcher).toHaveBeenCalledOnce();
        expect(fetcher).toHaveBeenCalledWith(
            catalogPageUrl("firmware", 1),
            expect.objectContaining({
                method: "GET",
                mode: "cors",
                credentials: "omit",
                referrerPolicy: "no-referrer",
                cache: "no-store",
                redirect: "error",
                signal: expect.any(AbortSignal),
            }),
        );
        expect(Object.keys(fetcher.mock.calls[0]![1])).not.toContain("body");
    });
    it("loads the selected SD tag's exact Pocket tuple/ZIP without static fallback or version conversion", async () => {
        const selection = selected("sdcard");
        const mapped = parseSdTargets(JSON.stringify(sdManifest), selection.release);
        expect(mapped.targets).toMatchObject([
            { name: "RadioMaster Pocket", prefix: "pocket-", asset: selection.asset },
        ]);
        expect(mapped.unsupported).toBe(1);
        const fetcher = vi.fn().mockResolvedValue(response(JSON.stringify(sdManifest)));
        vi.stubGlobal("fetch", fetcher);
        await loadSdTargets(selection.release);
        expect(fetcher.mock.calls[0]![0]).toBe(
            "https://raw.githubusercontent.com/EdgeTX/edgetx-sdcard/v2.12.3/sdcard.json",
        );
        expect(() => sdManifestUrl(selected().release)).toThrow("SD release");
        expect(() => sdManifestUrl({ ...selection.release })).toThrow("validated");
        expect(
            parseSdTargets(JSON.stringify({ targets: sdManifest.targets.slice(1) }), selection.release).targets,
        ).toEqual([]);
        for (const invalid of [sdManifest.targets, {}, { targets: null }])
            expect(() => parseSdTargets(JSON.stringify(invalid), selection.release)).toThrow();
        for (const rows of [
            [sdManifest.targets[0], sdManifest.targets[0]],
            [["Pocket", "pocket-", "../bad"]],
            [["Pocket", "pocket-"]],
            [["RadioMaster Pocket", "pocket-", "missing"]],
            Array(257).fill(sdManifest.targets[0]),
        ])
            expect(() => parseSdTargets(JSON.stringify({ targets: rows }), selection.release)).toThrow();
    });
});
describe("direct-only response bounds and failures", () => {
    it.each([403, 429, 404, 500])("reports HTTP %s without retries or fallback", async (status) => {
        const fetcher = vi.fn().mockResolvedValue(response("error", { status }));
        vi.stubGlobal("fetch", fetcher);
        await expect(loadCatalog("firmware", 1)).rejects.toThrow(`HTTP ${status}`);
        expect(fetcher).toHaveBeenCalledOnce();
    });
    it("reports network/CORS, bad UTF-8/JSON, empty and oversized declared responses explicitly", async () => {
        const fetcher = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        vi.stubGlobal("fetch", fetcher);
        await expect(loadCatalog("firmware", 1)).rejects.toThrow("network or CORS");
        for (const headers of [{ "content-length": "2097153" }, { "content-length": "NaN" }]) {
            fetcher.mockResolvedValueOnce(response("[]", { headers }));
            await expect(loadCatalog("firmware", 1)).rejects.toThrow(/response size|limit/);
        }
        fetcher.mockResolvedValueOnce(new Response(new Uint8Array([0xff])));
        await expect(loadCatalog("firmware", 1)).rejects.toThrow();
        fetcher.mockResolvedValueOnce(response("broken"));
        await expect(loadCatalog("firmware", 1)).rejects.toThrow("JSON");
        fetcher.mockResolvedValueOnce(response(""));
        await expect(loadCatalog("firmware", 1)).rejects.toThrow("empty");
    });
    it("counts actual streamed bytes even without Content-Length and rejects truncation/overrun", async () => {
        const fetcher = vi.fn();
        vi.stubGlobal("fetch", fetcher);
        fetcher.mockResolvedValueOnce(
            new Response(
                new ReadableStream({
                    start(controller) {
                        controller.enqueue(new Uint8Array(DOWNLOAD_LIMITS.metadataBytes + 1));
                        controller.close();
                    },
                }),
            ),
        );
        await expect(loadCatalog("firmware", 1)).rejects.toThrow("Received response exceeds");
        for (const text of [artifactText + "overrun", "short"]) {
            fetcher.mockResolvedValueOnce(response(text));
            await expect(fetchArtifact(selected())).rejects.toThrow(/exceeds|does not match/);
        }
        fetcher.mockResolvedValueOnce(response(artifactText, { headers: { "content-length": "1" } }));
        await expect(fetchArtifact(selected())).rejects.toThrow("Declared response size does not match");
    });
    it("aborts pending network reads and times out without retrying", async () => {
        const fetcher = vi.fn(
            (_url: string, options: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
                }),
        );
        vi.stubGlobal("fetch", fetcher);
        const controller = new AbortController();
        const pending = loadCatalog("firmware", 1, controller.signal);
        const cancelled = expect(pending).rejects.toThrow("cancelled");
        controller.abort();
        await cancelled;
        vi.useFakeTimers();
        const timed = requestDownloadBytes(catalogPageUrl("firmware", 1));
        const timeout = expect(timed).rejects.toThrow("timed out");
        await vi.advanceTimersByTimeAsync(DOWNLOAD_LIMITS.metadataTimeoutMs);
        await timeout;
        expect(fetcher).toHaveBeenCalledTimes(2);
    });
});
describe("opaque artifact provenance and integrity", () => {
    it("retains unchanged anonymous-fetched bytes and compares size/SHA without interpreting ZIP contents", async () => {
        const fetcher = vi.fn().mockResolvedValue(response(artifactText));
        vi.stubGlobal("fetch", fetcher);
        const selection = selected();
        const result = await fetchArtifact(selection);
        expect(result).toMatchObject({ sha256: artifactHash, source: "direct", integrity: "published-sha256-match" });
        expect(await blobText(result.blob)).toBe(artifactText);
        expect(fetcher).toHaveBeenCalledWith(
            selection.asset.url,
            expect.objectContaining({
                credentials: "omit",
                referrerPolicy: "no-referrer",
                redirect: "follow",
                mode: "cors",
            }),
        );
        expect(() => prepareArtifactDownload(result, { reviewed: false, outsideSource: true })).toThrow("Acknowledge");
        expect(prepareArtifactDownload(result, { reviewed: true, outsideSource: true })).toBe(result);
        expect(() => prepareArtifactDownload({ ...result }, { reviewed: true, outsideSource: true })).toThrow(
            "new artifact review",
        );
    });
    it("distinguishes local catalog comparison, absent published digest and wholly unknown provenance", async () => {
        const file = new File([artifactText], "locally-renamed.bin");
        const matched = await inspectLocalArtifact(file, selected());
        expect(matched.filename).toBe("locally-renamed.bin");
        expect(matched.integrity).toBe("published-sha256-match");
        const missing = await inspectLocalArtifact(file, selected("firmware", null));
        expect(missing.integrity).toBe("size-only");
        const unknown = await inspectLocalArtifact(file);
        expect(unknown.integrity).toBe("unattributed");
        expect(unknown.selection).toBeUndefined();
        expect(await blobText(unknown.blob)).toBe(artifactText);
        await expect(inspectLocalArtifact(file, selected("firmware", "sha256:" + "0".repeat(64)))).rejects.toThrow(
            "SHA-256 does not match",
        );
        await expect(inspectLocalArtifact(new File(["short"], "file.zip"), selected())).rejects.toThrow(
            "size does not match",
        );
    });
    it("rejects huge/empty artifacts, forged release/asset associations and cancellation before reads/network", async () => {
        const fetcher = vi.fn();
        vi.stubGlobal("fetch", fetcher);
        const selection = selected();
        await expect(fetchArtifact({ ...selection, asset: { ...selection.asset } })).rejects.toThrow("belonging");
        await expect(fetchArtifact({ ...selection, release: { ...selection.release } })).rejects.toThrow("validated");
        const row = releaseRow();
        row.assets[0]!.size = DOWNLOAD_LIMITS.artifactBytes + 1;
        const release = parseCatalog(JSON.stringify([row]), "firmware")[0]!;
        await expect(fetchArtifact({ release, asset: release.assets[0]! })).rejects.toThrow("64 MiB");
        const file = new File(["small"], "file.zip");
        Object.defineProperty(file, "size", { value: DOWNLOAD_LIMITS.artifactBytes + 1 });
        await expect(inspectLocalArtifact(file)).rejects.toThrow("64 MiB");
        await expect(inspectLocalArtifact(new File([], "empty.zip"))).rejects.toThrow("nonempty");
        const controller = new AbortController();
        controller.abort();
        await expect(
            inspectLocalArtifact(new File([artifactText], "local.zip"), undefined, controller.signal),
        ).rejects.toThrow("cancelled");
        await expect(fetchArtifact(selection, controller.signal)).rejects.toThrow("cancelled");
        expect(fetcher).not.toHaveBeenCalled();
    });
    it("does not publish a local review cancelled during an uncancellable digest", async () => {
        let finish: ((hash: string) => void) | undefined;
        const hashing = vi.spyOn(digest, "sha256Blob").mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        const controller = new AbortController();
        const pending = inspectLocalArtifact(new File([artifactText], "local.zip"), undefined, controller.signal);
        const rejected = expect(pending).rejects.toThrow("cancelled");
        await vi.waitFor(() => expect(hashing).toHaveBeenCalledOnce());
        controller.abort();
        finish!(artifactHash);
        await rejected;
    });
});
