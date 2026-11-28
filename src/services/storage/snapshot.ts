import { LocalAccessError } from "./local";

export function checkCaptureCancellation(signal?: AbortSignal): void {
    if (signal?.aborted) {
        throw new LocalAccessError("cancelled", "Workspace capture cancelled. Your previous workspace is unchanged.");
    }
}

export function readBlobBytes(blob: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
    checkCaptureCancellation(signal);
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        function cleanup() {
            signal?.removeEventListener("abort", cancel);
            reader.onload = null;
            reader.onerror = null;
            reader.onabort = null;
        }
        function cancel() {
            cleanup();
            reader.abort();
            reject(
                new LocalAccessError("cancelled", "Workspace capture cancelled. Your previous workspace is unchanged."),
            );
        }
        reader.onload = () => {
            cleanup();
            try {
                checkCaptureCancellation(signal);
                if (!(reader.result instanceof ArrayBuffer) || reader.result.byteLength !== blob.size) {
                    throw new Error("The source did not provide the expected binary file data.");
                }
                resolve(reader.result);
            } catch (error) {
                reject(error);
            }
        };
        reader.onerror = () => {
            cleanup();
            reject(reader.error ?? new Error("The file could not be read."));
        };
        reader.onabort = cancel;
        signal?.addEventListener("abort", cancel, { once: true });
        try {
            reader.readAsArrayBuffer(blob);
        } catch (error) {
            cleanup();
            reject(error);
        }
    });
}

export async function snapshotBlob(blob: Blob, signal?: AbortSignal): Promise<Blob> {
    const bytes = await readBlobBytes(blob, signal);
    checkCaptureCancellation(signal);
    // Materialize bytes: retaining a File or slice alone can still depend on a changing disk file.
    return new Blob([bytes], { type: blob.type });
}
