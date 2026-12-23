import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { Zip, ZipPassThrough, zipSync, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectEtxZip } from "../../src/features/companion/zip";
import {
    openEtxDocument,
    originalEtx,
    prepareEtxExport,
    prepareInputLineEtxExport,
    prepareInputCurveEtxExport,
    prepareInputInsertionEtxExport,
    prepareMixEtxExport,
    prepareMixWorkbenchEtxExport,
    prepareOutputsEtxExport,
    qualifyEtx,
} from "../../src/features/companion/document";
import { createInputLineDraft } from "../../src/features/models/modelInputLines";
import { createInputCurveDraft } from "../../src/features/models/modelInputCurves";
import { createInputInsertionDraft } from "../../src/features/models/modelInputInsertion";
import { inspectBackup } from "../../src/features/backups/inspection";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import type { RawWorkspace } from "../../src/features/workspaces/workspace";
import { createModelDraft } from "../../src/features/models/modelDraft";
import { createMixDraft } from "../../src/features/models/modelMixes";
import { createMixWorkbench } from "../../src/features/models/modelMixWorkbench";
import { createModelOutputsDraft } from "../../src/features/models/modelOutputs";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const profileId = POCKET_2_12_4.id;
const fixture = (path: string) =>
    new Uint8Array(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4", path)));
const toBlob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]);
const bytes = async (blob: Blob) => new Uint8Array(await readBlobBytes(blob));
const equalBytes = (a: Uint8Array, b: Uint8Array) => expect(Array.from(a)).toEqual(Array.from(b));
const files = (): Record<string, Uint8Array> => ({
    "RADIO/radio.yml": fixture("companion/RADIO/radio.yml"),
    "MODELS/model07.yml": fixture("companion/MODELS/model07.yml"),
    "MODELS/trainer.txt": new TextEncoder().encode("Before flight\r\n"),
    "OPAQUE/asset.bin": new Uint8Array([0, 255, 128, 1]),
    "EMPTY/": new Uint8Array(),
});
function centralOffsets(data: Uint8Array) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const result: number[] = [];
    let cursor = view.getUint32(data.length - 6, true);
    const count = view.getUint16(data.length - 12, true);
    for (let index = 0; index < count; index++) {
        result.push(cursor);
        cursor +=
            46 +
            view.getUint16(cursor + 28, true) +
            view.getUint16(cursor + 30, true) +
            view.getUint16(cursor + 32, true);
    }
    return result;
}
function mutate(change: (view: DataView, central: number, local: number, data: Uint8Array) => void, level: 0 | 6 = 0) {
    const data = zipSync({ "file.bin": new Uint8Array(100_000) }, { level });
    const view = new DataView(data.buffer);
    const central = centralOffsets(data)[0]!;
    change(view, central, view.getUint32(central + 42, true), data);
    return toBlob(data);
}
async function document(overrides: Record<string, Uint8Array> = {}, level: 0 | 6 = 6) {
    return openEtxDocument(toBlob(zipSync({ ...files(), ...overrides }, { level })), "test.etx");
}
function model(workspace: RawWorkspace) {
    const file = workspace.entries.find((entry) => entry.path === "MODELS/model07.yml");
    if (file?.kind !== "file") throw new Error("Missing test model");
    return file;
}

describe("source-bound qualified Outputs Companion output", () => {
    it.each([0, 6] as const)(
        "preserves the whole level %s archive on no-op and every other member for complete channel and global edits",
        async (level) => {
            const input = { ...files(), "MODELS/model08.yml": fixture("companion/MODELS/model07.yml") };
            const workspace = await document({ "MODELS/model08.yml": input["MODELS/model08.yml"] }, level);
            const file = model(workspace);
            const original = await bytes(file.data!);
            const draft = createModelOutputsDraft(original, { profileId });
            const noOp = await prepareOutputsEtxExport(workspace, file, { profileId, plan: draft.plan() });
            expect(noOp.blob).toBe(originalEtx(workspace).original);
            expect(noOp.noOp).toBe(true);
            equalBytes(await bytes(noOp.blob), await bytes(originalEtx(workspace).original));
            draft.materialize(0);
            draft.update(0, { name: "C04", offset: 37, ppmCenter: 17 });
            draft.materialize(31);
            draft.update(31, { name: "LAST", offset: 1 });
            draft.apply({
                extendedLimits: 1,
                rows: [
                    { kind: "update", channel: 0, values: { min: -500, max: 500 } },
                    { kind: "update", channel: 31, values: { min: -250, max: 300 } },
                ],
            });
            const output = await prepareOutputsEtxExport(workspace, file, { profileId, plan: draft.plan() });
            expect(output.noOp).toBe(false);
            const members = unzipSync(await bytes(output.blob));
            expect(Object.keys(members).sort()).toEqual(Object.keys(input).sort());
            equalBytes(members[file.path]!, draft.draftBytes());
            for (const [path, data] of Object.entries(input)) if (path !== file.path) equalBytes(members[path]!, data);
            equalBytes(await bytes(file.data!), original);
            draft.reset();
            const restored = await prepareOutputsEtxExport(workspace, file, { profileId, plan: draft.plan() });
            expect(restored.blob).toBe(originalEtx(workspace).original);
        },
    );

    it("rejects cloned provenance foreign members stale plans unsupported profiles and cancellation", async () => {
        const workspace = await document();
        const file = model(workspace);
        const original = await bytes(file.data!);
        const draft = createModelOutputsDraft(original, { profileId });
        draft.materialize(0);
        draft.update(0, { name: "C04", offset: 1 });
        await expect(
            prepareOutputsEtxExport({ ...workspace }, file, { profileId, plan: draft.plan() }),
        ).rejects.toThrow("flags");
        await expect(
            prepareOutputsEtxExport(workspace, { ...file }, { profileId, plan: draft.plan() }),
        ).rejects.toThrow("belong");
        const stale = draft.plan();
        stale.originalBytes[0] = 0;
        await expect(prepareOutputsEtxExport(workspace, file, { profileId, plan: stale })).rejects.toThrow();
        await expect(prepareOutputsEtxExport(workspace, file, { profileId: "", plan: draft.plan() })).rejects.toThrow(
            "Explicit Pocket",
        );
        const abort = new AbortController();
        abort.abort();
        await expect(
            prepareOutputsEtxExport(workspace, file, { profileId, plan: draft.plan(), signal: abort.signal }),
        ).rejects.toMatchObject({ kind: "cancelled" });
        equalBytes(await bytes(file.data!), original);
    });
});

describe("source-bound existing Mixes Companion output", () => {
    it.each([0, 6] as const)(
        "preserves genuine level %s archives and all unowned members for complete workbench and empty deletion plans",
        async (level) => {
            const workspace = await document({}, level);
            const file = model(workspace);
            const original = await bytes(file.data!);
            const draft = createMixWorkbench(original, { profileId });
            const noOp = await prepareMixWorkbenchEtxExport(workspace, file, { profileId, plan: draft.plan() });
            equalBytes(await bytes(noOp.blob), await bytes(originalEtx(workspace).original));
            draft.setTiming(0, "speed", { precision: 1, up: 1, down: 250 });
            draft.duplicate(0);
            draft.assign(4, 31, "move");
            for (const empty of [false, true]) {
                if (empty) for (const row of draft.state().rows) draft.remove(row.id);
                const output = await prepareMixWorkbenchEtxExport(workspace, file, { profileId, plan: draft.plan() });
                const members = unzipSync(await bytes(output.blob));
                equalBytes(members[file.path]!, draft.draftBytes());
                for (const [path, data] of Object.entries(files()))
                    if (path !== file.path) equalBytes(members[path]!, data);
            }
            await expect(
                prepareMixWorkbenchEtxExport({ ...workspace }, file, { profileId, plan: draft.plan() }),
            ).rejects.toThrow("flags");
            await expect(
                prepareMixWorkbenchEtxExport(workspace, { ...file }, { profileId, plan: draft.plan() }),
            ).rejects.toThrow("belong");
            const abort = new AbortController();
            abort.abort();
            await expect(
                prepareMixWorkbenchEtxExport(workspace, file, { profileId, plan: draft.plan(), signal: abort.signal }),
            ).rejects.toThrow("cancelled");
            equalBytes(await bytes(file.data!), original);
        },
    );
    it.each([0, 6] as const)(
        "retains exact level %s no-op and every unedited member while reconstructing complete Mixes",
        async (level) => {
            const workspace = await document({}, level);
            const file = model(workspace);
            const original = await bytes(file.data!);
            const mixes = createMixDraft(original, { profileId });
            const noOp = await prepareMixEtxExport(workspace, file, { profileId, plan: mixes.plan() });
            expect(noOp.blob).toBe(originalEtx(workspace).original);
            mixes.apply([
                { path: ["mixData", 0, "weight"], value: 75 },
                { path: ["mixData", 1, "mltpx"], value: "MUL" },
            ]);
            const output = await prepareMixEtxExport(workspace, file, { profileId, plan: mixes.plan() });
            const members = unzipSync(await bytes(output.blob));
            equalBytes(members[file.path]!, mixes.draftBytes());
            for (const [path, data] of Object.entries(files()))
                if (path !== file.path) equalBytes(members[path]!, data);
            equalBytes(await bytes(file.data!), original);
            await expect(
                prepareMixEtxExport({ ...workspace }, file, { profileId, plan: mixes.plan() }),
            ).rejects.toThrow("verified");
            await expect(
                prepareMixEtxExport(workspace, { ...file }, { profileId, plan: mixes.plan() }),
            ).rejects.toThrow("belong");
            const stale = mixes.plan();
            stale.originalBytes[0] = 0;
            await expect(prepareMixEtxExport(workspace, file, { profileId, plan: stale })).rejects.toThrow(
                "exact captured original",
            );
            const abort = new AbortController();
            abort.abort();
            await expect(
                prepareMixEtxExport(workspace, file, { profileId, plan: mixes.plan(), signal: abort.signal }),
            ).rejects.toMatchObject({ kind: "cancelled" });
        },
    );
});

describe("bounded native Companion ZIP32", () => {
    it.each([0, 6] as const)("verifies stored/deflate level %s, opaque bytes and empty directories", async (level) => {
        const input = files();
        const result = await inspectEtxZip(toBlob(zipSync(input, { level })));
        expect(result.map((member) => member.path)).toEqual(Object.keys(input).map((path) => path.replace(/\/$/u, "")));
        for (const member of result) {
            equalBytes(await bytes(member.data), input[member.directory ? `${member.path}/` : member.path]!);
        }
    });

    it("reads the reviewed actual Companion fixture and signed streaming stored output", async () => {
        const original = fixture("companion/pocket.etx");
        expect((await inspectEtxZip(toBlob(original))).map((entry) => entry.path)).toEqual([
            "RADIO/radio.yml",
            "MODELS/model07.yml",
        ]);
        const parts: Blob[] = [];
        const zip = new Zip((error, data) => {
            if (error) throw error;
            parts.push(toBlob(data));
        });
        const file = new ZipPassThrough("raw");
        zip.add(file);
        file.push(new Uint8Array([1, 2, 3]), true);
        zip.end();
        expect(await bytes((await inspectEtxZip(new Blob(parts)))[0]!.data)).toEqual(new Uint8Array([1, 2, 3]));
    });

    it.each(["../escape", "/absolute", "C:/escape", "bad\\path", "folder/..", "x.", "x ", "CON.txt"])(
        "rejects unsafe/nonportable path %s without normalizing",
        async (path) =>
            await expect(inspectEtxZip(toBlob(zipSync({ [path]: new Uint8Array() }, { level: 0 })))).rejects.toThrow(
                "path",
            ),
    );

    it("rejects case/NFC/type aliases and implicit file/parent conflicts", async () => {
        const inputs: Record<string, Uint8Array>[] = [
            { a: new Uint8Array(), A: new Uint8Array() },
            { "\u00e5": new Uint8Array(), "a\u030a": new Uint8Array() },
            { a: new Uint8Array(), "a/": new Uint8Array() },
            { a: new Uint8Array(), "a/child": new Uint8Array() },
        ];
        for (const input of inputs)
            await expect(inspectEtxZip(toBlob(zipSync(input, { level: 0 })))).rejects.toThrow(/collision|parent/u);
    });

    it("preflights entry/input/metadata/expanded budgets before any expansion", async () => {
        const blob = toBlob(zipSync({ a: new Uint8Array(30), b: new Uint8Array(30) }, { level: 6 }));
        for (const limits of [
            { entries: 1 },
            { archiveBytes: 10 },
            { metadataBytes: 1 },
            { memberBytes: 20 },
            { totalBytes: 50 },
        ])
            await expect(inspectEtxZip(blob, { limits })).rejects.toThrow(/limit/u);
        await expect(inspectEtxZip(blob, { limits: { entries: 20_001 } })).rejects.toThrow("only be lowered");
    });

    it("bounds actual DEFLATE expansion, rejects truncated streams and validates every member CRC", async () => {
        await expect(
            inspectEtxZip(
                mutate((view, central, local) => {
                    view.setUint32(central + 24, 1, true);
                    view.setUint32(local + 22, 1, true);
                }, 6),
            ),
        ).rejects.toThrow("actual expansion");
        await expect(
            inspectEtxZip(
                mutate((view, central, local, data) => {
                    data[local + 30 + view.getUint16(local + 26, true)] = 7;
                }, 6),
            ),
        ).rejects.toThrow();
        await expect(
            inspectEtxZip(
                mutate((view, _central, local, data) => {
                    data[local + 30 + view.getUint16(local + 26, true)] = 1;
                }),
            ),
        ).rejects.toThrow("CRC");
        await expect(
            inspectEtxZip(
                mutate((view, central, local) => {
                    view.setUint32(central + 16, 1, true);
                    view.setUint32(local + 14, 1, true);
                }, 6),
            ),
        ).rejects.toThrow("CRC");
    });

    it("rejects links, encryption, ZIP64, extra fields, local mismatches and hidden/overlapping data", async () => {
        for (const change of [
            (view: DataView, central: number) => view.setUint32(central + 38, 0xa0000000, true),
            (view: DataView, central: number) => view.setUint16(central + 8, 1, true),
            (view: DataView, central: number) => view.setUint32(central + 24, 0xffffffff, true),
            (view: DataView, central: number) => view.setUint16(central + 30, 1, true),
            (view: DataView, _central: number, local: number) => view.setUint16(local + 8, 8, true),
            (view: DataView, central: number) => view.setUint32(central + 42, 1, true),
        ])
            await expect(inspectEtxZip(mutate(change))).rejects.toThrow(/Companion ZIP/u);
        const original = zipSync(files(), { level: 0 });
        await expect(inspectEtxZip(toBlob(original.slice(0, -1)))).rejects.toThrow("end record");
        await expect(inspectEtxZip(new Blob([new Uint8Array(original), new Uint8Array([1])]))).rejects.toThrow(
            "end record",
        );
    });

    it("cancels without a partial result, and reports unavailable streaming DEFLATE", async () => {
        const abort = new AbortController();
        await expect(
            inspectEtxZip(toBlob(zipSync(files(), { level: 6 })), {
                signal: abort.signal,
                onProgress() {
                    abort.abort();
                },
            }),
        ).rejects.toMatchObject({ kind: "cancelled" });
        vi.stubGlobal("DecompressionStream", undefined);
        await expect(inspectEtxZip(toBlob(zipSync(files(), { level: 6 })))).rejects.toThrow("stream raw DEFLATE");
    });
});

describe("source-qualified native ETX document interchange", () => {
    it.each([0, 6] as const)(
        "retains genuine level %s insertion no-op and every unedited member for complete insertion output",
        async (level) => {
            const workspace = await document({}, level);
            const file = model(workspace);
            const original = await bytes(file.data!);
            const insertions = createInputInsertionDraft(original, { profileId });
            const noOp = await prepareInputInsertionEtxExport(workspace, file, { profileId, plan: insertions.plan() });
            expect(noOp.blob).toBe(originalEtx(workspace).original);
            insertions.append(3, "Ail");
            insertions.append(0, "Ele");
            const output = await prepareInputInsertionEtxExport(workspace, file, {
                profileId,
                plan: insertions.plan(),
            });
            const members = unzipSync(await bytes(output.blob));
            equalBytes(members[file.path]!, insertions.draftBytes());
            for (const [path, data] of Object.entries(files()))
                if (path !== file.path) equalBytes(members[path]!, data);
            equalBytes(await bytes(file.data!), original);
            await expect(
                prepareInputInsertionEtxExport({ ...workspace }, file, { profileId, plan: insertions.plan() }),
            ).rejects.toThrow("verified");
            const stale = { ...insertions.plan(), originalBytes: new Uint8Array(original) };
            stale.originalBytes[0] = 0;
            await expect(prepareInputInsertionEtxExport(workspace, file, { profileId, plan: stale })).rejects.toThrow(
                "exact captured original",
            );
            const abort = new AbortController();
            abort.abort();
            await expect(
                prepareInputInsertionEtxExport(workspace, file, {
                    profileId,
                    plan: insertions.plan(),
                    signal: abort.signal,
                }),
            ).rejects.toMatchObject({ kind: "cancelled" });
        },
    );
    it.each([0, 6] as const)("retains exact genuine level %s curve no-op and every unedited member", async (level) => {
        const workspace = await document({}, level);
        const file = model(workspace);
        const original = await bytes(file.data!);
        const curves = createInputCurveDraft(original, { profileId });
        const noOp = await prepareInputCurveEtxExport(workspace, file, { profileId, plan: curves.plan() });
        expect(noOp.blob).toBe(originalEtx(workspace).original);
        curves.set(0, { type: 2, value: 3 });
        curves.set(1, { type: 0, value: -30 });
        const edited = await prepareInputCurveEtxExport(workspace, file, { profileId, plan: curves.plan() });
        const members = unzipSync(await bytes(edited.blob));
        equalBytes(members[file.path]!, curves.draftBytes());
        for (const [path, data] of Object.entries(files())) if (path !== file.path) equalBytes(members[path]!, data);
        equalBytes(await bytes(file.data!), original);
        await expect(
            prepareInputCurveEtxExport({ ...workspace }, file, { profileId, plan: curves.plan() }),
        ).rejects.toThrow("verified");
        const stale = { ...curves.plan(), originalBytes: new Uint8Array(original) };
        stale.originalBytes[0] = 0;
        await expect(prepareInputCurveEtxExport(workspace, file, { profileId, plan: stale })).rejects.toThrow(
            "exact captured original",
        );
        const abort = new AbortController();
        abort.abort();
        await expect(
            prepareInputCurveEtxExport(workspace, file, { profileId, plan: curves.plan(), signal: abort.signal }),
        ).rejects.toMatchObject({ kind: "cancelled" });
    });
    it.each([0, 6] as const)(
        "preserves genuine level %s archives and all unedited members during source-bound line output",
        async (level) => {
            const workspace = await document({}, level);
            const file = model(workspace);
            const draft = createInputLineDraft(files()[file.path]!, { profileId });
            const noOp = await prepareInputLineEtxExport(workspace, file, { profileId, plan: draft.plan() });
            expect(noOp.blob).toBe(originalEtx(workspace).original);
            draft.duplicate(0);
            const output = await prepareInputLineEtxExport(workspace, file, { profileId, plan: draft.plan() });
            const members = unzipSync(await bytes(output.blob));
            equalBytes(members[file.path]!, draft.draftBytes());
            for (const [path, original] of Object.entries(files()))
                if (path !== file.path) equalBytes(members[path]!, original);
            draft.moveToChannel(draft.state().rows[1]!.id, 1);
            const channelOutput = await prepareInputLineEtxExport(workspace, file, { profileId, plan: draft.plan() });
            const channelMembers = unzipSync(await bytes(channelOutput.blob));
            equalBytes(channelMembers[file.path]!, draft.draftBytes());
            for (const [path, original] of Object.entries(files()))
                if (path !== file.path) equalBytes(channelMembers[path]!, original);
            await expect(
                prepareInputLineEtxExport({ ...workspace }, file, { profileId, plan: draft.plan() }),
            ).rejects.toThrow("verified");
            const stale = draft.plan();
            stale.originalBytes[0] = 0;
            await expect(prepareInputLineEtxExport(workspace, file, { profileId, plan: stale })).rejects.toThrow(
                "exact captured original",
            );
        },
    );

    it.each([
        { origin: "native", level: 0 },
        { origin: "native", level: 6 },
        { origin: "companion", level: 0 },
        { origin: "companion", level: 6 },
    ] as const)(
        "exports existing Inputs from $origin at level $level without dropping edits or changing any other member",
        async ({ origin, level }) => {
            const originals: Record<string, Uint8Array> = {
                ...files(),
                "RADIO/radio.yml": fixture(`${origin}/RADIO/radio.yml`),
                "MODELS/model07.yml": fixture(`${origin}/MODELS/model07.yml`),
            };
            const workspace = await document(originals, level);
            const file = model(workspace);
            const edits = [
                { path: ["expoData", 0, "srcRaw"], value: "Ele" },
                { path: ["expoData", 0, "weight"], value: 75 },
                { path: ["expoData", 0, "offset"], value: -10 },
                { path: ["expoData", 0, "swtch"], value: "SB0" },
                { path: ["expoData", 0, "flightModes"], value: "001000000" },
                { path: ["expoData", 1, "weight"], value: "gv(0)" },
            ];
            const noOp = await prepareEtxExport(workspace, file, {
                profileId,
                name: "Trainer",
                edits: [{ path: ["expoData", 0, "weight"], value: 100 }],
            });
            expect(noOp.blob).toBe(originalEtx(workspace).original);
            const expected = createModelDraft(originals[file.path]!, { profileId, historyLimit: 100 });
            expected.apply(edits);
            const output = await prepareEtxExport(workspace, file, { profileId, name: "Trainer", edits });
            const members = unzipSync(await bytes(output.blob));
            equalBytes(members[file.path]!, expected.draftBytes());
            for (const [path, original] of Object.entries(originals))
                if (path !== file.path) equalBytes(members[path]!, original);
            await expect(
                prepareEtxExport(workspace, file, {
                    profileId,
                    name: "Trainer",
                    edits: [{ path: ["expoData", 0, "srcRaw"], value: "NONE" }],
                }),
            ).rejects.toThrow("Source is outside");
            equalBytes(await bytes(file.data!), originals[file.path]!);
        },
    );

    it("retains the entire original archive exactly on no-op, never adds a Configurator namespace", async () => {
        const input = fixture("companion/pocket.etx");
        const workspace = await openEtxDocument(toBlob(input), "pocket.etx");
        const output = await prepareEtxExport(workspace, model(workspace), { profileId, name: "Trainer" });
        expect(output.noOp).toBe(true);
        expect(output.blob).toBe(originalEtx(workspace).original);
        expect(await bytes(output.blob)).toEqual(input);
        expect(output.sha256).toBe(output.originalSha256);
        expect(output.filename).toBe("pocket.etx");
        await expect(inspectBackup(output.blob)).rejects.toThrow("manifest/payload namespace");
    });

    it("reconstructs only reviewed model/notes commands and retains radio, old notes, unknown assets and empty directories", async () => {
        const workspace = await document();
        const file = model(workspace);
        const notes = workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt")!;
        const output = await prepareEtxExport(workspace, file, {
            profileId,
            name: "New Plane",
            notes: { sourceId: notes.id, text: "After flight\n" },
        });
        expect(output.noOp).toBe(false);
        const members = unzipSync(await bytes(output.blob));
        const expected = files();
        expect(Object.keys(members)).toEqual([...Object.keys(expected), "MODELS/new_plane.txt"]);
        for (const [path, data] of Object.entries(expected)) {
            if (path !== file.path) equalBytes(members[path]!, data);
        }
        expect(new TextDecoder().decode(members[file.path])).toBe(
            new TextDecoder().decode(expected[file.path]).replace(/name: "?Trainer"?/u, 'name: "New Plane"'),
        );
        expect(new TextDecoder().decode(members["MODELS/new_plane.txt"])).toBe("After flight\r\n");
        equalBytes(await bytes(file.data!), expected[file.path]!);
        await expect(openEtxDocument(output.blob, output.filename)).resolves.toMatchObject({
            source: { kind: "companion" },
        });
    });

    it("handles existing empty versus explicitly new empty notes and preserves exact no-op notes bytes", async () => {
        const workspace = await document({ "MODELS/trainer.txt": new Uint8Array() });
        const notes = workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt")!;
        const noOp = await prepareEtxExport(workspace, model(workspace), {
            profileId,
            name: "Trainer",
            notes: { sourceId: notes.id, text: "" },
        });
        expect(noOp.noOp).toBe(true);
        const created = await prepareEtxExport(workspace, model(workspace), {
            profileId,
            name: "New",
            notes: { sourceId: undefined, text: "" },
        });
        expect(unzipSync(await bytes(created.blob))["MODELS/new.txt"]).toEqual(new Uint8Array());
    });

    const invalidDocuments: Record<string, Uint8Array>[] = [
        { "MODELS/model08.yml": new TextEncoder().encode("semver: 2.13.0\nheader:\n  name: Other\n") },
        { "MODELS/model08.yml": new TextEncoder().encode("header: [") },
        { "MODELS/labels.yml": new TextEncoder().encode("labels: []") },
        { "RADIO/radio.yml": new TextEncoder().encode("bad checksum") },
        { "MODELS/model08.yml": new Uint8Array(1024 * 1024 + 1) },
    ];
    it.each(invalidDocuments)(
        "blocks the entire document for unqualified/mixed native context, preserving original access",
        async (overrides) => {
            const workspace = await document(overrides);
            expect(await qualifyEtx(workspace, profileId)).not.toEqual([]);
            await expect(prepareEtxExport(workspace, model(workspace), { profileId, name: "New" })).rejects.toThrow();
            expect(originalEtx(workspace).original.size).toBeGreaterThan(0);
        },
    );

    it("requires explicit profile and real provenance, and refuses missing radio/model/Configurator documents", async () => {
        const workspace = await document();
        await expect(prepareEtxExport(workspace, model(workspace), { profileId: "", name: "New" })).rejects.toThrow(
            "Explicit",
        );
        await expect(prepareEtxExport({ ...workspace }, model(workspace), { profileId, name: "New" })).rejects.toThrow(
            "flags are not trusted",
        );
        await expect(prepareEtxExport(workspace, { ...model(workspace) }, { profileId, name: "New" })).rejects.toThrow(
            "belong",
        );
        const missing = await openEtxDocument(
            toBlob(zipSync({ "MODELS/model07.yml": files()["MODELS/model07.yml"] })),
            "missing.etx",
        );
        expect(await qualifyEtx(missing, profileId)).toContain(
            "One captured RADIO/radio.yml and at least one existing numbered model are required.",
        );
        await expect(
            openEtxDocument(
                toBlob(zipSync({ "manifest.json": new Uint8Array(), "payload/": new Uint8Array() })),
                "backup.etx",
            ),
        ).rejects.toThrow("not native Companion");
    });

    it("blocks unsupported/arbitrary commands and notes target collisions rather than modifying unrelated bytes", async () => {
        const workspace = await document({ "MODELS/new.txt": new Uint8Array() });
        await expect(
            prepareEtxExport(workspace, model(workspace), {
                profileId,
                name: "New",
                edits: [{ path: ["moduleData", 0, "type"], value: "TYPE_NONE" }],
            }),
        ).rejects.toThrow();
        const notes = workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt")!;
        await expect(
            prepareEtxExport(workspace, model(workspace), {
                profileId,
                name: "New",
                notes: { sourceId: notes.id, text: "x" },
            }),
        ).rejects.toThrow("already captured");
        const abort = new AbortController();
        abort.abort();
        await expect(
            prepareEtxExport(workspace, model(workspace), {
                profileId,
                name: "Trainer",
                signal: abort.signal,
            }),
        ).rejects.toMatchObject({ kind: "cancelled" });
    });

    it("blocks a notes file that would replace an implicit archive parent directory", async () => {
        const workspace = await document({ "MODELS/new.txt/opaque.bin": new Uint8Array([1]) });
        await expect(
            prepareEtxExport(workspace, model(workspace), {
                profileId,
                name: "New",
                notes: { sourceId: undefined, text: "" },
            }),
        ).rejects.toThrow("archive directory or member parent");
    });
});
