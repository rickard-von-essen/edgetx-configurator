import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import { protectedRadioContext } from "../../domain/edgetx/radioSettings";
import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { checkCaptureCancellation } from "../../services/storage/snapshot";

export async function createRadioPreferencesDraft(bytes: Uint8Array, profileId: string, signal?: AbortSignal) {
    checkCaptureCancellation(signal);
    if (profileId !== POCKET_2_12_4.id)
        throw new Error("Explicit Pocket ELRS / v2.12.4 preference context is required.");
    const original = inspectNativeYaml(bytes, { profileId });
    if (original.kind !== "radio" || original.mode !== "verification-only")
        throw new Error(`Unqualified radio preferences: ${original.diagnostics.map((item) => item.message).join(" ")}`);
    const field = original.field(["speakerVolume"]);
    if (field.kind !== "integer") throw new Error("An existing qualified integer speakerVolume is required.");
    const protectedSha256 = await protectedRadioContext(original);
    checkCaptureCancellation(signal);
    const baselineVolume = field.value;
    let history = [baselineVolume];
    let cursor = 0;
    let revision = 0;
    let discardedUndoSteps = 0;
    let currentBytes = original.originalBytes();
    function state() {
        return Object.freeze({
            revision,
            volume: history[cursor]!,
            originalVolume: baselineVolume,
            dirty: history[cursor] !== baselineVolume,
            undoSteps: cursor,
            redoSteps: history.length - 1 - cursor,
            discardedUndoSteps,
            protectedSha256,
        });
    }
    function candidate(volume: number) {
        return original.companionVerificationCandidate([{ path: ["speakerVolume"], value: volume }]);
    }
    function move(next: number) {
        if (next < 0 || next >= history.length) return false;
        const checked = candidate(history[next]!);
        currentBytes = checked;
        cursor = next;
        revision++;
        return true;
    }
    return Object.freeze({
        state,
        originalBytes: () => original.originalBytes(),
        draftBytes: () => new Uint8Array(currentBytes),
        apply(volume: number) {
            const checked = candidate(volume);
            if (volume === history[cursor]) return false;
            history = [...history.slice(0, cursor + 1), volume];
            if (history.length > 101) {
                history.shift();
                discardedUndoSteps++;
            }
            cursor = history.length - 1;
            currentBytes = checked;
            revision++;
            return true;
        },
        undo: () => move(cursor - 1),
        redo: () => move(cursor + 1),
        reset() {
            if (history.length === 1 && !discardedUndoSteps) return false;
            history = [baselineVolume];
            cursor = 0;
            currentBytes = original.originalBytes();
            discardedUndoSteps = 0;
            revision++;
            return true;
        },
    });
}
export type RadioPreferencesDraft = Awaited<ReturnType<typeof createRadioPreferencesDraft>>;
