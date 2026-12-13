import { checkCaptureCancellation, readBlobBytes } from "./snapshot";

export async function sha256Bytes(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Blob(blob: Blob, signal?: AbortSignal): Promise<string> {
    const hash = await sha256Bytes(new Uint8Array(await readBlobBytes(blob, signal)));
    checkCaptureCancellation(signal);
    return hash;
}
