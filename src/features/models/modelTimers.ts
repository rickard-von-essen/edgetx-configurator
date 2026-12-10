import { NativeCodecError } from "../../domain/edgetx/fields";
import type { NativeEdit, NativeDocument } from "../../domain/edgetx/nativeYaml";

export const POCKET_TIMER_EDITOR_MAX_SECONDS = 32_399;
export const TIMER_FIELDS = Object.freeze([
    { key: "name", label: "Name (3 characters)", numeric: false },
    { key: "mode", label: "Mode: OFF, ON, START, THR, THR_REL, THR_START", numeric: false },
    { key: "start", label: "Start (seconds; Pocket editor 0..32399)", numeric: true },
    { key: "swtch", label: "Trigger (native switch token)", numeric: false },
    { key: "persistent", label: "Persistence: 0 off, 1 flight, 2 manual reset", numeric: true },
    { key: "countdownBeep", label: "Countdown: 0 silent, 1 beeps, 2 voice, 3 haptic", numeric: true },
    { key: "extraHaptic", label: "Extra haptic: 0 off, 1 with beeps/voice", numeric: true },
    { key: "countdownStart", label: "Countdown start: -2 = 5s, -1 = 10s, 0 = 20s, 1 = 30s", numeric: true },
    { key: "minuteBeep", label: "Minute announcement: 0 off, 1 on", numeric: true },
    { key: "showElapsed", label: "Announce elapsed: 0 off, 1 on", numeric: true },
]);

export function isModelEditorPath(path: NativeEdit["path"]): boolean {
    return (
        (path.length === 2 && path[0] === "header" && path[1] === "name") ||
        (path.length === 3 &&
            path[0] === "timers" &&
            /^[0-2]$/.test(String(path[1])) &&
            TIMER_FIELDS.some((field) => field.key === path[2]))
    );
}

export function validateModelEditorEdits(original: NativeDocument, edits: readonly NativeEdit[]): void {
    const seen = new Set<string>();
    for (const edit of edits) {
        const key = JSON.stringify(edit.path.map(String));
        if (seen.has(key)) {
            throw new NativeCodecError("duplicate-edit", "Each field may be edited only once.", edit.path);
        }
        seen.add(key);
        if (!isModelEditorPath(edit.path)) {
            throw new NativeCodecError(
                "model-export-unowned",
                "Native export accepts only existing model-name and supported timer scalars, never runtime, mixes or RF edits.",
                edit.path,
            );
        }
    }
    for (let slot = 0; slot < 3; slot++) {
        const countdown = edits.filter(
            (edit) =>
                edit.path[0] === "timers" &&
                String(edit.path[1]) === String(slot) &&
                ["countdownBeep", "extraHaptic"].includes(String(edit.path[2])),
        );
        if (!countdown.length) continue;
        const value = (key: string) => {
            const edit = countdown.find((item) => item.path[2] === key);
            return Number(edit ? edit.value : original.scalarText(["timers", slot, key]));
        };
        const beep = value("countdownBeep");
        const extra = value("extraHaptic");
        if (extra === 1 && beep !== 1 && beep !== 2) {
            throw new NativeCodecError(
                "unsupported-countdown-pair",
                "Extra haptic requires an explicit beeps (1) or voice (2) countdown. No companion field is reset or inserted automatically.",
                ["timers", slot],
            );
        }
    }
}
