// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { unzipSync } from "fflate";
import { parseDocument } from "yaml";
import type { ModelOutputsDraft, ModelOutputsPlan, ModelOutputValues } from "../../src/features/models/modelOutputs";
import type { NativeModelNameBytes } from "../../src/features/models/modelNameExport";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "test-results/c04-outputs");
const kinds = [
    "insert-first",
    "insert-last",
    "names-direction-mode",
    "normal-bounds",
    "normal-zero-center-subtrim",
    "narrow-travel-subtrim",
    "extended-bounds",
    "disable-extended-corrections",
];
const names = ["native", "companion"].flatMap((origin) => kinds.map((kind) => `${origin}-outputs-${kind}`));
const generatedNames = [...names.flatMap((name) => [`${name}.yml`, `${name}.etx`]), "expected.json"];
const preserved = new Map<string, Buffer | undefined>();
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const parse = (bytes: Uint8Array) =>
    parseDocument(Buffer.from(bytes).toString("utf8"), {
        schema: "failsafe",
        version: "1.2",
        stringKeys: true,
    });
interface Prepared {
    original: Uint8Array;
    bytes: Uint8Array;
    archive: Uint8Array;
    seed: Uint8Array;
    plan: ModelOutputsPlan;
    publicBytes: Uint8Array;
    expected: unknown;
    record: {
        name: string;
        origin: string;
        kind: string;
        sourceSha256: string;
        seedSha256: string;
        modelSha256: string;
        publicModelSha256: string;
        sourceExtendedLimits: number;
        finalExtendedLimits: number;
        expectedModel: unknown;
        expectedTypedModelSha256: string;
        expectedOutputs: Record<string, ModelOutputValues>;
        completeFinalPlan: {
            extendedLimits?: 0 | 1;
            changes: { channel: number; kind: string; values: ModelOutputValues }[];
        };
        actualCompanionReexportRequired: string;
    };
}
interface Harness {
    buildOutputCases(server: ViteDevServer): Promise<{ prepared: Prepared[] }>;
    compareOutputCase(
        server: ViteDevServer,
        prepared: Prepared[],
        item: Prepared,
        returned: Uint8Array,
    ): Promise<string>;
    outputQualificationTree(server: ViteDevServer, bytes: Uint8Array): Promise<unknown>;
}
let server: ViteDevServer;
let harness: Harness;
let prepared: Prepared[];
let createDraft: (bytes: Uint8Array, options: { profileId: string }) => ModelOutputsDraft;
type PublicCreator = (
    bytes: Uint8Array,
    options: { filename: string; profileId: string; plan: ModelOutputsPlan },
) => NativeModelNameBytes;
let createPublicOutput: PublicCreator;
const options = { profileId: "pocket-elrs-2.12.4" };
function run(...args: string[]) {
    const result = spawnSync(process.execPath, ["scripts/model-output-verification.mjs", ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
    });
    if (result.error) throw result.error;
    return { status: result.status, text: result.stdout + result.stderr };
}
function item(kind: string, origin = "native") {
    const selected = prepared.find((entry) => entry.record.kind === kind && entry.record.origin === origin);
    if (!selected) throw new Error("Missing reviewed Output case.");
    return selected;
}
beforeAll(async () => {
    for (const name of generatedNames) {
        try {
            preserved.set(name, await readFile(resolve(output, name)));
        } catch (error) {
            if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
            preserved.set(name, undefined);
        }
    }
    server = await createServer({
        root,
        configFile: false,
        appType: "custom",
        logLevel: "error",
        optimizeDeps: { noDiscovery: true, include: [], entries: [] },
        server: { middlewareMode: true, hmr: false, watch: null },
    });
    const modulePath = resolve(root, "scripts/model-output-verification.mjs");
    harness = (await import(modulePath)) as Harness;
    ({ prepared } = await harness.buildOutputCases(server));
    ({ createModelOutputsDraft: createDraft } = await server.ssrLoadModule("/src/features/models/modelOutputs.ts"));
    ({ createOutputsExportBytes: createPublicOutput } = await server.ssrLoadModule(
        "/src/features/models/modelOutputsExport.ts",
    ));
});
afterAll(async () => {
    await server?.close();
    for (const [name, bytes] of preserved) {
        if (bytes) await writeFile(resolve(output, name), bytes);
        else await rm(resolve(output, name), { force: true });
    }
});

describe("Output-only independent test qualification tooling", () => {
    it("generates exactly 16 full-model, complete-plan, raw RAM and minimal ETX cases", async () => {
        const result = run();
        expect(result.status, result.text).toBe(0);
        const metadata = JSON.parse(await readFile(resolve(output, "expected.json"), "utf8"));
        expect(metadata.cases.map((entry: { name: string }) => entry.name)).toEqual(names);
        expect(metadata.warning).toContain("Never deploy");
        expect(metadata.status).toContain("NOT actual Companion");
        expect(metadata.scope).toContain("No source/radio writes");
        expect(metadata.scope).toContain("current-collection owners");
        expect(metadata.scope).toContain("never authenticates origin or hardware");
        expect(metadata.instructions).toContain("Pocket/Companion opening/display");
        for (const candidate of prepared) {
            const record = metadata.cases.find((entry: { name: string }) => entry.name === candidate.record.name);
            expect(record.expectedModel).toEqual(candidate.expected);
            expect(record.expectedTypedModelSha256).toBe(hash(JSON.stringify(candidate.expected)));
            expect(record.seedSha256).toBe(hash(candidate.seed));
            expect(record.publicModelSha256).toBe(hash(candidate.publicBytes));
            expect(record.publicModelSha256).toBe(record.modelSha256);
            expect(record.actualCompanionReexportRequired).toBe(`${record.name}-companion-export.yml`);
            const raw = await readFile(resolve(output, `${record.name}.yml`));
            expect(raw).toEqual(Buffer.from(candidate.bytes));
            expect(raw).toEqual(Buffer.from(candidate.publicBytes));
            const members = unzipSync(await readFile(resolve(output, `${record.name}.etx`)));
            expect(Object.keys(members)).toEqual(["RADIO/radio.yml", "MODELS/model07.yml"]);
            expect(Buffer.from(members["MODELS/model07.yml"]!)).toEqual(raw);
            expect(Buffer.from(members["RADIO/radio.yml"]!)).toEqual(
                await readFile(resolve(root, `tests/fixtures/pocket-2.12.4/${record.origin}/RADIO/radio.yml`)),
            );
        }
        expect(Object.keys(item("insert-first").record.expectedOutputs)).toEqual(["0"]);
        expect(Object.keys(item("insert-last").record.expectedOutputs)).toEqual(["31"]);
        for (const origin of ["native", "companion"]) {
            for (const kind of ["insert-first", "insert-last"]) {
                const candidate = item(kind, origin);
                expect(Buffer.from(candidate.seed)).toEqual(Buffer.from(candidate.original));
            }
        }
        expect(item("insert-first").record.completeFinalPlan.changes[0]).toMatchObject({
            channel: 0,
            kind: "materialized",
            values: { name: "FST1", offset: 37, min: 0, max: 0, curve: 0 },
        });
        expect(item("normal-zero-center-subtrim").record.expectedOutputs["0"]).toMatchObject({
            min: 1000,
            max: -1000,
            offset: 1000,
            ppmCenter: 500,
        });
        expect(item("narrow-travel-subtrim").record.expectedOutputs["0"]).toMatchObject({
            min: 900,
            max: -900,
            offset: 200,
        });
        expect(item("disable-extended-corrections").record.sourceExtendedLimits).toBe(1);
        expect(item("disable-extended-corrections").record.completeFinalPlan).toMatchObject({
            extendedLimits: 0,
            changes: [
                { channel: 0, kind: "existing" },
                { channel: 31, kind: "existing" },
            ],
        });
    });

    it("uses the actual public native creator for all 16 exact-seed complete plans", async () => {
        const path = "/src/features/models/modelOutputsExport.ts";
        const load = server.ssrLoadModule.bind(server);
        const module = await load(path);
        const creator = vi.fn(createPublicOutput);
        const loading = vi
            .spyOn(server, "ssrLoadModule")
            .mockImplementation((url, options) =>
                url === path ? Promise.resolve({ ...module, createOutputsExportBytes: creator }) : load(url, options),
            );
        try {
            const rebuilt = (await harness.buildOutputCases(server)).prepared;
            expect(creator).toHaveBeenCalledTimes(16);
            for (const [index, candidate] of rebuilt.entries()) {
                const [seed, input] = creator.mock.calls[index]!;
                expect(Buffer.from(seed)).toEqual(Buffer.from(candidate.seed));
                expect(input.filename).toBe("model07.yml");
                expect(input.profileId).toBe(options.profileId);
                expect(input.plan).toBe(candidate.plan);
                expect(Buffer.from(input.plan.originalBytes)).toEqual(Buffer.from(candidate.seed));
                expect(Buffer.from(candidate.publicBytes)).toEqual(Buffer.from(candidate.bytes));
                expect(Buffer.from(createPublicOutput(seed, input).bytes)).toEqual(Buffer.from(candidate.bytes));
            }
        } finally {
            loading.mockRestore();
        }
    });

    it("fails closed on public creation errors, mismatched bytes and foreign or invalid certificates", async () => {
        const path = "/src/features/models/modelOutputsExport.ts";
        const load = server.ssrLoadModule.bind(server);
        const module = await load(path);
        for (const [creator, reason] of [
            [
                vi.fn<PublicCreator>(() => {
                    throw new Error("Public creation refused.");
                }),
                "Public creation refused.",
            ],
            [
                vi.fn<PublicCreator>((seed, input) => {
                    const result = createPublicOutput(seed, input);
                    const bytes = new Uint8Array(result.bytes);
                    bytes[0] = bytes[0]! ^ 1;
                    return { ...result, bytes };
                }),
                "differs from WHOLE RAM",
            ],
        ] as const) {
            const loading = vi
                .spyOn(server, "ssrLoadModule")
                .mockImplementation((url, options) =>
                    url === path
                        ? Promise.resolve({ ...module, createOutputsExportBytes: creator })
                        : load(url, options),
                );
            try {
                await expect(harness.buildOutputCases(server)).rejects.toThrow(reason);
                expect(creator).toHaveBeenCalledTimes(1);
            } finally {
                loading.mockRestore();
            }
        }
        const candidate = item("disable-extended-corrections");
        const input = { filename: "model07.yml", profileId: options.profileId, plan: candidate.plan };
        expect(() => createPublicOutput(candidate.original, input)).toThrow();
        for (const plan of [
            { ...candidate.plan, profileId: "foreign-profile" },
            { ...candidate.plan, replacementBytes: candidate.bytes },
            {
                ...candidate.plan,
                changes: candidate.plan.changes.map((change) => ({
                    ...change,
                    kind: "materialized",
                })),
            },
            {
                ...candidate.plan,
                changes: candidate.plan.changes.map((change) => ({
                    ...change,
                    values: { ...change.values, curve: 1 },
                })),
            },
        ]) {
            expect(() =>
                createPublicOutput(candidate.seed, {
                    ...input,
                    plan: plan as ModelOutputsPlan,
                }),
            ).toThrow();
        }
    });

    it("compares every complete model without trusting or regenerating expected.json", async () => {
        const path = resolve(output, "expected.json");
        const before = await readFile(path);
        try {
            await writeFile(path, '{"notAnAuthority":true}\n');
            const rebuilt = (await harness.buildOutputCases(server)).prepared;
            for (const candidate of rebuilt)
                expect(await harness.compareOutputCase(server, rebuilt, candidate, candidate.bytes)).toBe(
                    "strict-complete-model",
                );
            expect(await readFile(path, "utf8")).toBe('{"notAnAuthority":true}\n');
        } finally {
            await writeFile(path, before);
        }
    }, 30_000);

    it("admits only the corresponding whole Companion model, never a hybrid normalization", async () => {
        for (const native of prepared.filter((entry) => entry.record.origin === "native")) {
            const counterpart = item(native.record.kind, "companion");
            expect(await harness.compareOutputCase(server, prepared, native, counterpart.bytes)).toBe(
                "pocket-2.12.4-outputs-complete-pinned-counterparts-v1",
            );
            await expect(harness.compareOutputCase(server, prepared, counterpart, native.bytes)).rejects.toThrow(
                "whole-model",
            );
            const hybrid = parse(native.bytes);
            hybrid.setIn(["header", "bitmap"], parse(counterpart.bytes).getIn(["header", "bitmap"]));
            await expect(
                harness.compareOutputCase(server, prepared, native, Buffer.from(hybrid.toString())),
            ).rejects.toThrow("whole-model");
        }
    }, 30_000);

    it("rejects changed Output fields, root mode, sparse shape and unrelated whole-model data", async () => {
        const candidate = item("extended-bounds");
        const mutations = [
            [["limitData", "0", "min"], "-499"],
            [["limitData", "31", "max"], "299"],
            [["limitData", "0", "offset"], "38"],
            [["limitData", "0", "ppmCenter"], "18"],
            [["limitData", "0", "revert"], "0"],
            [["limitData", "0", "symetrical"], "0"],
            [["limitData", "0", "name"], "BAD"],
            [["limitData", "0", "curve"], "1"],
            [["extendedLimits"], "0"],
            [["limitData", "31"], undefined],
            [["header", "name"], "Changed"],
            [["expoData", 0, "weight"], "75"],
            [["mixData", 0, "weight"], "75"],
        ] as const;
        for (const [path, value] of mutations) {
            const document = parse(candidate.bytes);
            if (value === undefined) document.deleteIn(path);
            else document.setIn(path, value);
            await expect(
                harness.compareOutputCase(server, prepared, candidate, Buffer.from(document.toString())),
            ).rejects.toThrow();
        }
        for (const value of [undefined, [], {}, "null"]) {
            const document = parse(candidate.bytes);
            if (value === undefined) document.delete("limitData");
            else document.set("limitData", value);
            await expect(
                harness.compareOutputCase(server, prepared, candidate, Buffer.from(document.toString())),
            ).rejects.toThrow();
        }
    });

    it("qualifies Outputs independently of Inputs and fails closed on incomplete or opaque Output contexts", async () => {
        const candidate = item("normal-bounds");
        const document = parse(candidate.bytes);
        document.delete("expoData");
        const bytes = Buffer.from(document.toString());
        const independent = { ...candidate, expected: await harness.outputQualificationTree(server, bytes) };
        expect(await harness.compareOutputCase(server, [independent], independent, bytes)).toBe(
            "strict-complete-model",
        );
        for (const [path, value] of [
            [["limitData", "0", "offset"], "GV1"],
            [["limitData", "0", "curve"], "-1"],
            [["limitData", "0", "name"], "Å"],
            [["limitData", "0", "ppmCenter"], undefined],
            [["limitData", "0", "offset"], "1001"],
            [["limitData", "0", "min"], "1"],
        ] as const) {
            const changed = parse(bytes);
            if (value === undefined) changed.deleteIn(path);
            else changed.setIn(path, value);
            await expect(
                harness.compareOutputCase(server, [independent], independent, Buffer.from(changed.toString())),
            ).rejects.toThrow();
        }
    });

    it("preserves omission, immutable source, no-op history, redo and exact reset without extra positive cases", () => {
        for (const origin of ["native", "companion"]) {
            const original = item("insert-first", origin).original;
            const unchanged = createDraft(original, options);
            expect(unchanged.state().rows.every((row) => !row.present)).toBe(true);
            const before = unchanged.state();
            expect(unchanged.apply({ rows: [] })).toBe(false);
            expect(unchanged.reset()).toBe(false);
            expect(unchanged.state()).toBe(before);
            expect(Buffer.from(unchanged.draftBytes())).toEqual(Buffer.from(original));
            const exportedOriginal = unchanged.originalBytes();
            exportedOriginal[0] = 0;
            expect(Buffer.from(unchanged.originalBytes())).toEqual(Buffer.from(original));
        }
        const original = item("insert-first").seed;
        const draft = createDraft(original, options);
        draft.materialize(0);
        expect(draft.state().rows[0]?.values).toEqual({
            min: 0,
            max: 0,
            revert: 0,
            offset: 0,
            ppmCenter: 0,
            symetrical: 0,
            name: "",
            curve: 0,
        });
        draft.update(0, { name: "FST1", offset: 37 });
        draft.undo();
        const undo = draft.state();
        expect(() => draft.update(0, { offset: 1001 })).toThrow();
        expect(draft.state()).toBe(undo);
        expect(draft.redo()).toBe(true);
        expect(Buffer.from(draft.draftBytes())).toEqual(Buffer.from(item("insert-first").bytes));
        expect(draft.reset()).toBe(true);
        expect(Buffer.from(draft.draftBytes())).toEqual(Buffer.from(original));
        expect(draft.plan().changes).toEqual([]);
    });

    it("rejects distant channel bounds and uncorrected disable atomically, preserving fresh-plan projection", () => {
        const candidate = item("disable-extended-corrections");
        const draft = createDraft(candidate.seed, options);
        const before = draft.state();
        for (const channel of [-33, -1, 32, 33]) expect(() => draft.materialize(channel)).toThrow();
        expect(() => draft.setExtendedLimits(0)).toThrow();
        expect(() =>
            draft.apply({ extendedLimits: 0, rows: [{ kind: "update", channel: 0, values: { min: 0, max: 0 } }] }),
        ).toThrow();
        expect(draft.state()).toBe(before);
        expect(Buffer.from(draft.draftBytes())).toEqual(Buffer.from(candidate.seed));
        draft.apply({
            extendedLimits: 0,
            rows: [
                { kind: "update", channel: 0, values: { min: 0, max: 0 } },
                { kind: "update", channel: 31, values: { min: 0, max: 0 } },
            ],
        });
        const fresh = createDraft(candidate.seed, options);
        expect(Buffer.from(fresh.project(draft.plan()))).toEqual(Buffer.from(candidate.bytes));
        expect(Buffer.from(fresh.draftBytes())).toEqual(Buffer.from(candidate.seed));
    });

    it("requires exactly one explicit absolute private directory and never writes during comparison", async () => {
        for (const args of [["--compare"], ["--compare", "relative"], ["--compare", root, "extra"], ["--unknown"]])
            expect(run(...args).text).toContain("Usage:");
        expect(run("--compare", root).text).toContain("outside the repository");
        expect(run("--compare", output).text).toContain("outside the repository");
        const before = await readFile(resolve(output, "expected.json"));
        expect(run("--compare", root).status).not.toBe(0);
        expect(await readFile(resolve(output, "expected.json"))).toEqual(before);
    });

    it("uses the shared bounded named-file reader without external private fixture writes", async () => {
        const modulePath = resolve(root, "scripts/model-verification-io.mjs");
        const { readPrivateModelReexport } = (await import(modulePath)) as {
            readPrivateModelReexport(directory: string, root: string, name: string, maximum: number): Promise<Buffer>;
        };
        const directory = resolve(output, `reader-fixture-${process.pid}`);
        await mkdir(directory);
        // A simulated repository boundary exercises the reader, never the CLI's real-root guard.
        const simulatedRoot = resolve(directory, "simulated-repository");
        const candidate = item("insert-first");
        const name = candidate.record.actualCompanionReexportRequired;
        const path = resolve(directory, name);
        try {
            await writeFile(path, candidate.bytes);
            expect(await readPrivateModelReexport(directory, simulatedRoot, name, 1024 * 1024)).toEqual(
                Buffer.from(candidate.bytes),
            );
            await writeFile(path, Buffer.alloc(1024 * 1024 + 1));
            await expect(readPrivateModelReexport(directory, simulatedRoot, name, 1024 * 1024)).rejects.toThrow(
                "at most 1 MiB",
            );
            await rm(path);
            await expect(readPrivateModelReexport(directory, simulatedRoot, name, 1024 * 1024)).rejects.toThrow(
                `${name}: File read failed`,
            );
            await mkdir(path);
            await expect(readPrivateModelReexport(directory, simulatedRoot, name, 1024 * 1024)).rejects.toThrow(
                "regular native model file",
            );
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    });
});
