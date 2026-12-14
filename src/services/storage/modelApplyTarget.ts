import { accessError } from "./local";
import { createNativeOperationTarget } from "./nativeRecovery";
import type { OperationTarget } from "../../features/operations/operations";

export interface ModelApplyPickerHost {
    readonly isSecureContext: boolean;
    showDirectoryPicker?: (options: { mode: "read" }) => Promise<unknown>;
}
export function modelApplyTargetCapability(host: ModelApplyPickerHost = window) {
    return Object.freeze({
        available: host.isSecureContext && typeof host.showDirectoryPicker === "function",
        reason:
            host.isSecureContext && typeof host.showDirectoryPicker === "function"
                ? "Target selection is read-only. Select this radio's mounted root or a synthetic offline root; no write permission is requested."
                : "Read-only native target review needs HTTPS/localhost and a supporting Chromium browser. Public apply remains disabled.",
    });
}
export async function selectModelApplyTarget(host: ModelApplyPickerHost = window): Promise<OperationTarget> {
    const capability = modelApplyTargetCapability(host);
    if (!capability.available || !host.showDirectoryPicker) throw new Error(capability.reason);
    try {
        const handle = await host.showDirectoryPicker({ mode: "read" });
        return createNativeOperationTarget(handle);
    } catch (error) {
        throw accessError(error, "select and read the model-restore target");
    }
}
