import { Zip, ZipPassThrough } from "fflate";
import { checkCaptureCancellation } from "../../services/storage/snapshot";

export function storedZip(maxBytes: number, signal?: AbortSignal) {
    const parts: Blob[] = [];
    let size = 0;
    let finished = false;
    const zip = new Zip((error, bytes, final) => {
        checkCaptureCancellation(signal);
        if (error) throw error;
        size += bytes.byteLength;
        if (size > maxBytes) throw new Error("The generated archive exceeds its output limit.");
        if (bytes.byteLength) parts.push(new Blob([bytes]));
        finished = final;
    });
    return {
        add(path: string, bytes: Uint8Array, directory = false) {
            checkCaptureCancellation(signal);
            const file = new ZipPassThrough(path);
            // fflate writes the central header later; retain the same per-entry generation time.
            file.mtime = new Date();
            if (directory) file.attrs = 0x10;
            zip.add(file);
            file.push(bytes, true);
        },
        finish(): Blob {
            checkCaptureCancellation(signal);
            zip.end();
            checkCaptureCancellation(signal);
            if (!finished) throw new Error("The archive did not finish completely.");
            return new Blob(parts, { type: "application/zip" });
        },
        dispose() {
            zip.terminate();
            parts.length = 0;
        },
    };
}
