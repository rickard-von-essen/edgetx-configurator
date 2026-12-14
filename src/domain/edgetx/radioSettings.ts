import { isScalar, parseDocument } from "yaml";
import { inspectNativeYaml } from "./nativeYaml";
import type { NativeDocument } from "./nativeYaml";
import { replaceRadioChecksum } from "./checksum";
import { POCKET_2_12_4 } from "./profile";
import { sha256Blob } from "../../services/storage/digest";

export interface PocketRadioSettingsEdits {
    readonly speakerVolume: number | null;
    readonly activeSlot: number | null;
}

function qualifiedRadio(bytes: Uint8Array, profileId: string) {
    const document = inspectNativeYaml(bytes, { profileId });
    if (document.kind !== "radio" || document.mode !== "verification-only")
        throw new Error(`Unqualified radio: ${document.diagnostics.map((item) => item.message).join(" ")}`);
    return document;
}

export function patchPocketActiveSlot(bytes: Uint8Array, slot: number, profileId: string) {
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= POCKET_2_12_4.modelSlots)
        throw new Error("Pocket model slots must be explicit integers 0 through 59.");
    const original = qualifiedRadio(bytes, profileId);
    if (original.scalarText(["currModel"]) === String(slot)) return new Uint8Array(bytes);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const yaml = parseDocument(text, { schema: "failsafe", keepSourceTokens: true });
    const node = yaml.get("currModel", true);
    if (!isScalar(node) || !node.range || !/^\d+$/u.test(String(node.value)))
        throw new Error("Only an existing qualified numeric currModel scalar may change.");
    const candidate = replaceRadioChecksum(
        new TextEncoder().encode(text.slice(0, node.range[0]) + String(slot) + text.slice(node.range[1])),
    );
    if (qualifiedRadio(candidate, profileId).scalarText(["currModel"]) !== String(slot))
        throw new Error("Active-slot verification failed.");
    return candidate;
}

export function pocketRadioSettingsCandidate(bytes: Uint8Array, profileId: string, edits: PocketRadioSettingsEdits) {
    const original = qualifiedRadio(bytes, profileId);
    if (edits.speakerVolume === null && edits.activeSlot === null)
        throw new Error("Select at least one supported radio setting explicitly.");
    const volume =
        edits.speakerVolume === null
            ? original.originalBytes()
            : original.companionVerificationCandidate([{ path: ["speakerVolume"], value: edits.speakerVolume }]);
    return edits.activeSlot === null ? volume : patchPocketActiveSlot(volume, edits.activeSlot, profileId);
}

export async function protectedRadioContext(radio: NativeDocument) {
    const expectedCalibrations = ["LH", "LV", "RV", "RH", "P1"];
    const calibrationKeys = radio.childKeys(["calib"]);
    if (
        !calibrationKeys ||
        calibrationKeys.length !== expectedCalibrations.length ||
        expectedCalibrations.some((key) => !calibrationKeys.includes(key))
    )
        throw new Error(
            "Complete pinned Pocket calibration data is required; missing or unknown protected context is not guessed.",
        );
    for (const key of expectedCalibrations)
        for (const field of ["mid", "spanNeg", "spanPos"]) {
            const value = radio.scalarText(["calib", key, field]);
            if (value === undefined || !/^-?\d+$/u.test(value) || !Number.isSafeInteger(Number(value)))
                throw new Error(
                    "Calibration scalars must be complete and readable; no protected defaults are inferred.",
                );
        }
    if (
        radio.scalarText(["ownerRegistrationID"]) === undefined ||
        radio.scalarText(["potsConfig", "P1", "type"]) === undefined ||
        ["SA", "SB", "SC", "SD", "SE"].some((key) => radio.scalarText(["switchConfig", key, "type"]) === undefined)
    )
        throw new Error("Complete hardware-control and registration data is required for the protected-context guard.");
    const scalars = radio.readOnlyScalars(1000);
    if (scalars.length === 1000)
        throw new Error("Protected radio inspection exceeds its scalar bound; no truncated comparison.");
    const roots = [
        "calib",
        "ownerRegistrationID",
        "potsConfig",
        "switchConfig",
        "stickReverse",
        "txVoltageCalibration",
        "internalModule",
        "board",
    ];
    const fields = scalars
        .filter((item) => roots.includes(String(item.path[0])))
        .map((item) => ({ path: item.path.map(String), text: item.text }))
        .sort((a, b) =>
            JSON.stringify(a.path) < JSON.stringify(b.path)
                ? -1
                : JSON.stringify(a.path) > JSON.stringify(b.path)
                  ? 1
                  : 0,
        );
    const structure = roots.map((key) => ({
        key,
        children: radio.childKeys([key])?.map(String).sort() ?? null,
        scalar: radio.scalarText([key]) ?? null,
    }));
    return sha256Blob(new Blob([new TextEncoder().encode(JSON.stringify({ structure, fields }))]));
}
