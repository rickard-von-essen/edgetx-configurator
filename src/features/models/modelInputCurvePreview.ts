import { NativeCodecError } from "../../domain/edgetx/fields";
import { isSupportedInputCurvePair } from "./modelInputCurves";
import type { InputCurvePair } from "./modelInputCurves";

export const INPUT_CURVE_PREVIEW_SOURCE = "def35ad324896b45d6607d4778536b1bc5360d20";
export const INPUT_CURVE_PREVIEW_RESOLUTION = 1024;
export const INPUT_CURVE_PREVIEW_SCOPE =
    "Read-only curve math, not firmware simulation. Applied literal Diff/Expo/function only; no pending values, source/GVar references, custom points, weights/offsets, modes/switches, trims, mixes, outputs or hardware behavior.";

export interface InputCurvePoint {
    readonly x: number;
    readonly y: number;
}
const inputs = Object.freeze(
    [...Array.from({ length: 65 }, (_, index) => -1024 + index * 32), -1, 1].sort((a, b) => a - b),
);
function validate(pair: InputCurvePair) {
    if (!isSupportedInputCurvePair(pair))
        throw new NativeCodecError(
            "input-curve-preview-pair",
            "Preview requires a literal Diff/Expo -100..100 or built-in function 0..6; no references or custom fallback.",
        );
}
function positiveExpo(x: number, k: number) {
    const coefficient = Math.floor((k * 256 + 50) / 100);
    // Preserve each native integer shift; a floating-point cubic rounds differently.
    let value = Math.floor((x * x * coefficient) / 256);
    value *= x;
    value = Math.floor(value / 4096);
    value += (256 - coefficient) * x + 128;
    return Math.floor(value / 256);
}
function calculate(x: number, pair: InputCurvePair): number {
    const { type, value } = pair;
    if (type === 0) {
        const result =
            value > 0 && x < 0
                ? Math.trunc((x * (100 - value)) / 100)
                : value < 0 && x > 0
                  ? Math.trunc((x * (100 + value)) / 100)
                  : x;
        return result === 0 ? 0 : result;
    }
    if (type === 1) {
        if (value === 0) return x;
        const magnitude = Math.abs(x);
        const result =
            value < 0
                ? INPUT_CURVE_PREVIEW_RESOLUTION - positiveExpo(INPUT_CURVE_PREVIEW_RESOLUTION - magnitude, -value)
                : positiveExpo(magnitude, value);
        return result === 0 ? 0 : x < 0 ? -result : result;
    }
    switch (value) {
        case 0:
            return x;
        case 1:
            return x < 0 ? 0 : x;
        case 2:
            return x > 0 ? 0 : x;
        case 3:
            return Math.abs(x);
        case 4:
            return x > 0 ? INPUT_CURVE_PREVIEW_RESOLUTION : 0;
        case 5:
            return x < 0 ? -INPUT_CURVE_PREVIEW_RESOLUTION : 0;
        case 6:
            return x > 0 ? INPUT_CURVE_PREVIEW_RESOLUTION : -INPUT_CURVE_PREVIEW_RESOLUTION;
    }
    throw new NativeCodecError("input-curve-preview-pair", "The validated curve function is unavailable.");
}
export function evaluateInputCurve(x: number, pair: InputCurvePair): number {
    validate(pair);
    if (!Number.isSafeInteger(x) || x < -INPUT_CURVE_PREVIEW_RESOLUTION || x > INPUT_CURVE_PREVIEW_RESOLUTION)
        throw new NativeCodecError("input-curve-preview-input", "Preview inputs must be native integers -1024..1024.");
    return calculate(x === 0 ? 0 : x, pair);
}
export function sampleInputCurve(pair: InputCurvePair): readonly InputCurvePoint[] {
    validate(pair);
    return Object.freeze(inputs.map((x) => Object.freeze({ x, y: calculate(x, pair) })));
}
