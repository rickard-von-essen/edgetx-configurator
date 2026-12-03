export interface RestoreWriter {
    write(data: Blob): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
}

export interface RestoreFileHandle {
    readonly kind: "file";
    readonly name: string;
    getFile(): Promise<File>;
    isSameEntry(other: RestoreFileHandle | RestoreDirectoryHandle): Promise<boolean>;
    createWritable(options: { keepExistingData: false }): Promise<RestoreWriter>;
}

export interface RestoreDirectoryHandle {
    readonly kind: "directory";
    readonly name: string;
    values(): AsyncIterable<RestoreDirectoryHandle | RestoreFileHandle>;
    isSameEntry(other: RestoreDirectoryHandle | RestoreFileHandle): Promise<boolean>;
    getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<RestoreDirectoryHandle>;
    getFileHandle(name: string, options?: { create?: boolean }): Promise<RestoreFileHandle>;
}

export interface RestorePickerHost {
    readonly isSecureContext: boolean;
    showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<RestoreDirectoryHandle>;
}

export function restoreCapability(host: RestorePickerHost = window) {
    if (!host.isSecureContext || typeof host.showDirectoryPicker !== "function") {
        return {
            available: false,
            reason: "Native offline restore needs HTTPS/localhost and a supporting Chromium browser. Use the manual-extraction ZIP instead.",
        };
    }
    return {
        available: true,
        reason: "Select an ordinary local parent folder, never a radio/SD card or source. Selection requests read/write permission but creates nothing.",
    };
}

export async function selectRestoreParent(host: RestorePickerHost = window): Promise<RestoreDirectoryHandle> {
    const capability = restoreCapability(host);
    if (!capability.available || !host.showDirectoryPicker) throw new Error(capability.reason);
    return host.showDirectoryPicker({ mode: "readwrite" });
}
