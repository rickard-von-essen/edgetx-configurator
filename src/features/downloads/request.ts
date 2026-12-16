export const DOWNLOAD_LIMITS = Object.freeze({
    releases: 20,
    pages: 50,
    metadataBytes: 2 * 1024 * 1024,
    artifactBytes: 64 * 1024 * 1024,
    assets: 128,
    targets: 256,
    metadataTimeoutMs: 30_000,
    artifactTimeoutMs: 120_000,
});

export function checkDownloadCancellation(signal?: AbortSignal): void {
    if (signal?.aborted) throw new Error("Download operation cancelled. No new artifact is retained.");
}

export async function requestDownloadBytes(
    url: string,
    options: { artifact?: boolean; expectedSize?: number; signal?: AbortSignal } = {},
): Promise<Blob> {
    const limit = options.artifact ? DOWNLOAD_LIMITS.artifactBytes : DOWNLOAD_LIMITS.metadataBytes;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    checkDownloadCancellation(options.signal);
    options.signal?.addEventListener("abort", cancel, { once: true });
    let timedOut = false;
    const timer = setTimeout(
        () => {
            timedOut = true;
            controller.abort();
        },
        options.artifact ? DOWNLOAD_LIMITS.artifactTimeoutMs : DOWNLOAD_LIMITS.metadataTimeoutMs,
    );
    let reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;
    try {
        const response = await fetch(url, {
            method: "GET",
            mode: "cors",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            cache: "no-store",
            redirect: options.artifact ? "follow" : "error",
            signal: controller.signal,
        });
        checkDownloadCancellation(controller.signal);
        if (!response.ok) {
            const rate = response.status === 403 || response.status === 429;
            throw new Error(
                rate
                    ? `Official service refused the request (HTTP ${response.status}; possible API/rate limit). Wait before explicitly retrying; no automatic retry.`
                    : `Official resource unavailable (HTTP ${response.status}). No fallback source was used.`,
            );
        }
        if (response.type === "opaque" || response.type === "opaqueredirect")
            throw new Error("The browser did not expose a readable CORS response. No bypass was attempted.");
        const header = response.headers.get("content-length");
        if (header !== null) {
            if (!/^\d+$/u.test(header)) throw new Error("Invalid declared response size.");
            const declared = Number(header);
            if (!Number.isSafeInteger(declared) || declared < 1 || declared > limit)
                throw new Error(`Declared response exceeds the ${limit}-byte limit or is empty.`);
            if (options.expectedSize !== undefined && declared !== options.expectedSize)
                throw new Error("Declared response size does not match the selected catalog asset.");
        }
        if (!response.body) throw new Error("The official response has no readable body.");
        reader = response.body.getReader();
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        let total = 0;
        while (true) {
            checkDownloadCancellation(controller.signal);
            const chunk = await reader.read();
            checkDownloadCancellation(controller.signal);
            if (chunk.done) break;
            total += chunk.value.byteLength;
            if (total > limit || (options.expectedSize !== undefined && total > options.expectedSize))
                throw new Error("Received response exceeds the byte limit or selected catalog size.");
            chunks.push(chunk.value);
        }
        if (!total) throw new Error("The official response is empty.");
        if (options.expectedSize !== undefined && total !== options.expectedSize)
            throw new Error("Received response size does not match the selected catalog asset.");
        return new Blob(chunks, { type: options.artifact ? "application/octet-stream" : "application/json" });
    } catch (error) {
        if (timedOut) throw new Error("Official request timed out. No partial result is retained.", { cause: error });
        checkDownloadCancellation(options.signal);
        if (error instanceof TypeError)
            throw new Error(
                "Direct browser request failed (network or CORS). No proxy or bypass was used. For artifacts, use the official link and explicitly select the downloaded local file for review.",
                { cause: error },
            );
        throw error;
    } finally {
        controller.abort();
        reader?.releaseLock();
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", cancel);
    }
}
