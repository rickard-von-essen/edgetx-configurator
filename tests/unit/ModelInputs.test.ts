import { describe, expect, it } from "vitest";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import type { NativeEdit } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { createModelDraft } from "../../src/features/models/modelDraft";
import { createModelNameExportBytes } from "../../src/features/models/modelNameExport";
import {
    inspectModelInputs,
    validateInputEditorEdits,
    validateModelDraftEditorEdits,
} from "../../src/features/models/modelInputs";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";

const profileId = POCKET_2_12_4.id;
const bytes = () => modelApplyFixtureBytes("MODELS/model07.yml");
const document = (text: string) => inspectNativeYaml(new TextEncoder().encode(text), { profileId });
const head = "semver: 2.12.4\nheader:\n  name: Trainer\n";
const row = (channel = 0, source = "Ail") =>
    ` -\n   mode: 3\n   chn: ${channel}\n   srcRaw: ${source}\n   weight: 100\n   offset: 0\n   swtch: NONE\n   flightModes: 000000000\n`;
const edits: NativeEdit[] = [
    { path: ["expoData", 0, "srcRaw"], value: "Ele" },
    { path: ["expoData", 0, "weight"], value: 75 },
    { path: ["expoData", 0, "offset"], value: -12 },
    { path: ["expoData", 0, "swtch"], value: "!SB0" },
    { path: ["expoData", 0, "flightModes"], value: "100000000" },
];
describe("existing ordered Inputs RAM fields", () => {
    it("reads captured order/channels rather than assuming AETR and retains protected input metadata", () => {
        const original = new TextDecoder().decode(bytes()).replace('srcRaw: "Ail"', 'srcRaw: "Rud"');
        const context = inspectModelInputs(document(original), profileId);
        expect(context.editable).toBe(true);
        expect(context.rows.map((line) => line.channel)).toEqual(["0", "1", "2", "3"]);
        expect(context.rows[0]!.fields.find((field) => field.key === "srcRaw")?.raw).toBe("Rud");
        expect(context.rows[0]!.preserved).toEqual(
            expect.arrayContaining([
                { name: "mode", raw: "3" },
                { name: "scale", raw: "0" },
                { name: "trimSource", raw: "0" },
                { name: "curve.type", raw: "1" },
                { name: "curve.value", raw: "0" },
            ]),
        );
        expect(inspectModelInputs(document(original), "").editable).toBe(false);
    });
    it("patches only selected existing scalars while retaining every other native byte and ordered line", () => {
        const original = bytes();
        const draft = createModelDraft(original, { profileId, historyLimit: 100 });
        validateModelDraftEditorEdits(inspectNativeYaml(original, { profileId }), edits, profileId);
        draft.apply(edits);
        const text = new TextDecoder().decode(original);
        const start = text.indexOf("expoData:");
        const expected =
            text.slice(0, start) +
            text
                .slice(start)
                .replace('srcRaw: "Ail"', 'srcRaw: "Ele"')
                .replace("weight: 100", "weight: 75")
                .replace("offset: 0", "offset: -12")
                .replace('swtch: "NONE"', 'swtch: "!SB0"')
                .replace("flightModes: 000000000", 'flightModes: "100000000"');
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(new TextEncoder().encode(expected)));
        const exported = createModelNameExportBytes(original, {
            filename: "model07.yml",
            profileId,
            name: "Trainer",
            edits,
        });
        expect(Array.from(exported.bytes)).toEqual(Array.from(new TextEncoder().encode(expected)));
        expect(inspectModelInputs(draft, profileId).rows.map((line) => line.channel)).toEqual(["0", "1", "2", "3"]);
        draft.undo();
        expect(draft.draftBytes()).toEqual(original);
        draft.redo();
        expect(Array.from(draft.draftBytes())).toEqual(Array.from(new TextEncoder().encode(expected)));
    });
    it("preserves exact no-op spelling/history and rejects invalid mixed commands atomically", () => {
        const original = bytes();
        const native = inspectNativeYaml(original, { profileId });
        const draft = createModelDraft(original, { profileId, historyLimit: 100 });
        const noOp = [{ path: ["expoData", 0, "weight"], value: 100 }];
        validateModelDraftEditorEdits(native, noOp, profileId);
        expect(draft.apply(noOp)).toBe(false);
        expect(draft.draftBytes()).toEqual(original);
        const exported = createModelNameExportBytes(original, {
            filename: "model07.yml",
            profileId,
            name: "Trainer",
            edits: noOp,
        });
        expect(exported.noOp).toBe(true);
        expect(exported.bytes).toEqual(original);
        const state = draft.state();
        expect(() =>
            validateModelDraftEditorEdits(
                native,
                [
                    { path: ["header", "name"], value: "InputTest" },
                    { path: ["expoData", 0, "weight"], value: 101 },
                ],
                profileId,
            ),
        ).toThrow("within +/-100");
        expect(() =>
            createModelNameExportBytes(original, {
                filename: "model07.yml",
                profileId,
                name: "InputTest",
                edits: [{ path: ["expoData", 0, "weight"], value: 101 }],
            }),
        ).toThrow("within +/-100");
        expect(draft.state()).toBe(state);
        expect(draft.draftBytes()).toEqual(original);
    });
    it("enforces input-source versus numeric-source contexts and native switch/mask limits", () => {
        const original = inspectNativeYaml(bytes(), { profileId });
        for (const edit of [
            { path: ["expoData", 0, "srcRaw"], value: "NONE" },
            { path: ["expoData", 0, "srcRaw"], value: "!I0" },
            { path: ["expoData", 0, "weight"], value: "NONE" },
            { path: ["expoData", 0, "offset"], value: 101 },
            { path: ["expoData", 0, "swtch"], value: "SA1" },
            { path: ["expoData", 0, "flightModes"], value: "0000" },
            { path: ["expoData", 0, "flightModes"], value: "00000000x" },
        ])
            expect(() => validateInputEditorEdits(original, [edit], profileId)).toThrow();
        const dynamic = [
            { path: ["expoData", 0, "weight"], value: "gv(0)" },
            { path: ["expoData", 0, "offset"], value: "!I0" },
        ];
        validateInputEditorEdits(original, dynamic, profileId);
        const draft = createModelDraft(bytes(), { profileId, historyLimit: 100 });
        draft.apply(dynamic);
        expect(draft.field(["expoData", 0, "weight"])).toMatchObject({
            kind: "percent",
            value: { kind: "global-variable", indexZeroBased: 0 },
        });
    });
    it("does not normalize missing/map/oversized/out-of-order or inactive collections into editable Inputs", () => {
        for (const text of [
            head,
            head + "expoData:\n  0:\n    mode: 3\n    chn: 0\n    srcRaw: Ail\n",
            head + "expoData:\n" + row().repeat(65),
            head + "expoData:\n" + row(1) + row(0),
            head + "expoData:\n" + row().replace("mode: 3", "mode: 0"),
            head + "expoData:\n" + row().replace("   chn: 0\n", ""),
            head + "expoData:\n" + row(0, "I0"),
        ]) {
            const original = document(text);
            expect(inspectModelInputs(original, profileId).editable).toBe(false);
            expect(() => validateInputEditorEdits(original, [edits[1]!], profileId)).toThrow();
            expect(() =>
                createModelNameExportBytes(original.originalBytes(), {
                    filename: "model07.yml",
                    profileId,
                    name: "Trainer",
                    edits: [edits[1]!],
                }),
            ).toThrow();
            expect(new TextDecoder().decode(original.originalBytes())).toBe(text);
        }
    });
    it("rejects channel/curve/trim/scale/order and absent-field edits rather than widening ownership", () => {
        const original = inspectNativeYaml(bytes(), { profileId });
        for (const edit of [
            { path: ["expoData", 0, "chn"], value: 1 },
            { path: ["expoData", 0, "scale"], value: 1 },
            { path: ["expoData", 0, "trimSource"], value: 1 },
            { path: ["expoData", 0, "curve", "value"], value: 1 },
            { path: ["expoData", 64, "weight"], value: 75 },
            { path: ["mixData", 0, "weight"], value: 75 },
        ]) {
            expect(() => validateModelDraftEditorEdits(original, [edit], profileId)).toThrow("Only existing");
            expect(() =>
                createModelNameExportBytes(original.originalBytes(), {
                    filename: "model07.yml",
                    profileId,
                    name: "Trainer",
                    edits: [edit],
                }),
            ).toThrow("Only existing");
        }
        const missing = document(head + "expoData:\n" + row().replace("   offset: 0\n", ""));
        expect(
            inspectModelInputs(missing, profileId).rows[0]!.fields.find((field) => field.key === "offset")?.raw,
        ).toBeUndefined();
        expect(() =>
            validateInputEditorEdits(missing, [{ path: ["expoData", 0, "offset"], value: 1 }], profileId),
        ).toThrow("Absent input fields");
        expect(() =>
            createModelNameExportBytes(missing.originalBytes(), {
                filename: "model07.yml",
                profileId,
                name: "Trainer",
                edits: [{ path: ["expoData", 0, "offset"], value: 1 }],
            }),
        ).toThrow("Absent input fields");
    });
    it("rejects duplicate aliases in both RAM commands and the scoped public export whitelist", () => {
        const original = inspectNativeYaml(bytes(), { profileId });
        expect(() =>
            validateModelDraftEditorEdits(
                original,
                [edits[1]!, { path: ["expoData", "0", "weight"], value: 80 }],
                profileId,
            ),
        ).toThrow("Each field");
        expect(() =>
            createModelNameExportBytes(bytes(), {
                filename: "model07.yml",
                profileId,
                name: "Trainer",
                edits: [edits[1]!, { path: ["expoData", "0", "weight"], value: 80 }],
            }),
        ).toThrow("Each field");
    });
});
