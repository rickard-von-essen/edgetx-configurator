import { describe, expect, it } from "vitest";
import { evaluateInputCurve, sampleInputCurve } from "../../src/features/models/modelInputCurvePreview";

describe("pinned non-extended integer Inputs curve math", () => {
    it("matches independent pinned Diff/Expo vectors including truncation, coefficient rounding and negative expo", () => {
        const inputs = [-1024, -513, -512, -1, 0, 1, 512, 513, 1024];
        for (const [pair, outputs] of [
            [{ type: 0, value: 30 }, [-716, -359, -358, 0, 0, 1, 512, 513, 1024]],
            [{ type: 0, value: -30 }, [-1024, -513, -512, -1, 0, 0, 358, 359, 716]],
            [{ type: 1, value: 25 }, [-1024, -417, -416, -1, 0, 1, 416, 417, 1024]],
            [{ type: 1, value: -25 }, [-1024, -609, -608, -1, 0, 1, 608, 609, 1024]],
            [{ type: 1, value: 100 }, [-1024, -129, -128, 0, 0, 0, 128, 129, 1024]],
            [{ type: 1, value: -100 }, [-1024, -897, -896, -3, 0, 3, 896, 897, 1024]],
        ] as const)
            expect(inputs.map((x) => evaluateInputCurve(x, pair))).toEqual(outputs);
        expect(evaluateInputCurve(512, { type: 1, value: 13 })).toBe(463);
        expect(evaluateInputCurve(512, { type: 1, value: -13 })).toBe(561);
        expect(evaluateInputCurve(-1, { type: 1, value: 100 })).toBe(0);
        for (const type of [0, 1]) expect(inputs.map((x) => evaluateInputCurve(x, { type, value: 0 }))).toEqual(inputs);
    });
    it("matches every built-in function at endpoints and around zero, including native negative steps", () => {
        const inputs = [-1024, -1, 0, 1, 1024];
        const outputs = [
            [-1024, -1, 0, 1, 1024],
            [0, 0, 0, 1, 1024],
            [-1024, -1, 0, 0, 0],
            [1024, 1, 0, 1, 1024],
            [0, 0, 0, 1024, 1024],
            [-1024, -1024, 0, 0, 0],
            [-1024, -1024, -1024, 1024, 1024],
        ];
        for (const [value, expected] of outputs.entries())
            expect(inputs.map((x) => evaluateInputCurve(x, { type: 2, value }))).toEqual(expected);
    });
    it("rejects out-of-domain inputs and unsupported/custom/source pairs rather than guessing an identity curve", () => {
        for (const input of [-1025, 1025, 0.5, NaN, Infinity])
            expect(() => evaluateInputCurve(input, { type: 1, value: 25 })).toThrow("native integers");
        for (const pair of [
            undefined,
            null,
            {},
            { type: 0, value: -101 },
            { type: 1, value: 101 },
            { type: 1, value: 0.5 },
            { type: 1, value: NaN },
            { type: 1, value: "gv(0)" },
            { type: 2, value: -1 },
            { type: 2, value: 7 },
            { type: 3, value: 1 },
            { type: 9, value: 0 },
        ]) {
            expect(() => Reflect.apply(evaluateInputCurve, undefined, [0, pair])).toThrow("literal");
            expect(() => Reflect.apply(sampleInputCurve, undefined, [pair])).toThrow("literal");
        }
    });
    it("samples a bounded ordered native domain with exact endpoints, zero neighbors and applied values", () => {
        const pair = { type: 1, value: 25 };
        const points = sampleInputCurve(pair);
        expect(points).toHaveLength(67);
        expect(points[0]).toEqual({ x: -1024, y: -1024 });
        expect(points.at(-1)).toEqual({ x: 1024, y: 1024 });
        expect(points.filter((point) => Math.abs(point.x) <= 1)).toEqual([
            { x: -1, y: -1 },
            { x: 0, y: 0 },
            { x: 1, y: 1 },
        ]);
        expect(points.find((point) => point.x === 512)).toEqual({ x: 512, y: 416 });
        expect(points.every((point, index) => index === 0 || point.x > points[index - 1]!.x)).toBe(true);
        expect(pair).toEqual({ type: 1, value: 25 });
    });
});
