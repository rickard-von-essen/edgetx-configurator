import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { zipSync } from "fflate";
import { isScalar, parseDocument } from "yaml";
import { createServer } from "vite";
import { readPrivateModelReexport, resolvePrivateReexportDirectory } from "./model-verification-io.mjs";

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c03-mixes-workbench");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const parse = (bytes) =>
    parseDocument(Buffer.from(bytes).toString("utf8"), { schema: "failsafe", version: "1.2", stringKeys: true });
const cases = [
    { kind: "baseline", commands: [] },
    { kind: "trim-no", commands: [["trim", 0, 1]] },
    {
        kind: "timing-coarse",
        commands: [
            ["delay", 0, 0, 250, 1],
            ["speed", 0, 0, 1, 250],
        ],
    },
    {
        kind: "timing-fine",
        commands: [
            ["delay", 0, 1, 250, 1],
            ["speed", 0, 1, 1, 250],
        ],
    },
    { kind: "duplicate", commands: [["duplicate", 1]] },
    {
        kind: "order-add-mul-repl",
        commands: [
            ["assign", 1, 0, "move"],
            ["assign", 2, 0, "move"],
        ],
    },
    {
        kind: "order-add-repl-mul",
        commands: [
            ["assign", 1, 0, "move"],
            ["assign", 2, 0, "move"],
            ["up", 2],
        ],
    },
    { kind: "boundary-up", commands: [["up", 2]] },
    { kind: "boundary-down", commands: [["down", 0]] },
    { kind: "copy-last", commands: [["assign", 0, 31, "copy"]] },
    { kind: "move-last", commands: [["assign", 0, 31, "move"]] },
    { kind: "delete-line", commands: [["delete", 1]] },
    {
        kind: "delete-all",
        commands: [
            ["delete", 0],
            ["delete", 1],
            ["delete", 2],
            ["delete", 3],
        ],
    },
];
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    const pin = manifest.files.find((item) => item.path === path);
    if (bytes.length > 1024 * 1024 || pin?.size !== bytes.length || pin.sha256 !== hash(bytes))
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}`);
    return bytes;
}
function seedOracle(original) {
    let text = original.toString("utf8");
    const document = parse(original);
    const patches = [
        [1, "MUL"],
        [2, "REPL"],
    ].map(([index, value]) => {
        const node = document.getIn(["mixData", index, "mltpx"], true);
        if (!isScalar(node) || !node.range) throw new Error("Expected existing seed multiplex scalar.");
        return { start: node.range[0], end: node.range[1], token: JSON.stringify(value) };
    });
    for (const patch of patches.sort((a, b) => b.start - a.start))
        text = text.slice(0, patch.start) + patch.token + text.slice(patch.end);
    return Buffer.from(text);
}
// Independent semantic oracle: full plain mappings, not workbench rows, fragments or history.
function expectedTree(seed, commands) {
    const tree = parse(seed).toJSON();
    let lines = tree.mixData.map((value, id) => ({ id, value }));
    let nextId = lines.length;
    for (const [command, id, a, b, c] of commands) {
        const index = lines.findIndex((line) => line.id === id);
        if (index < 0) throw new Error("Oracle command selected a missing line.");
        const line = lines[index];
        if (command === "trim") line.value.carryTrim = String(a);
        else if (command === "delay" || command === "speed") {
            line.value[`${command}Prec`] = String(a);
            line.value[`${command}Up`] = String(b);
            line.value[`${command}Down`] = String(c);
        } else if (command === "delete") lines.splice(index, 1);
        else if (command === "duplicate")
            lines.splice(index + 1, 0, { id: nextId++, value: structuredClone(line.value) });
        else if (command === "assign") {
            const copy = { id: b === "copy" ? nextId++ : line.id, value: structuredClone(line.value) };
            copy.value.destCh = String(a);
            if (b === "move") lines.splice(index, 1);
            const target = lines.findIndex((item) => Number(item.value.destCh) > a);
            lines.splice(target < 0 ? lines.length : target, 0, copy);
        } else {
            const step = command === "up" ? -1 : 1;
            const other = lines[index + step];
            if (other?.value.destCh === line.value.destCh) [lines[index], lines[index + step]] = [other, line];
            else line.value.destCh = String(Number(line.value.destCh) + step);
        }
    }
    tree.mixData = lines.map((line) => line.value);
    return tree;
}
function apply(draft, commands) {
    for (const [command, id, a, b, c] of commands) {
        if (command === "trim") draft.setTrim(id, a);
        else if (command === "delay" || command === "speed")
            draft.setTiming(id, command, { precision: a, up: b, down: c });
        else if (command === "duplicate") draft.duplicate(id);
        else if (command === "delete") draft.remove(id);
        else if (command === "assign") draft.assign(id, a, b);
        else draft.move(id, command);
    }
}
export async function buildMixWorkbenchCases(server) {
    const { createMixWorkbench, MIX_WORKBENCH_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelMixWorkbench.ts",
    );
    const { createMixDraft } = await server.ssrLoadModule("/src/features/models/modelMixes.ts");
    const { createMixWorkbenchExportBytes } = await server.ssrLoadModule(
        "/src/features/models/modelMixWorkbenchExport.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const prepared = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const seedDraft = createMixDraft(original, { profileId: profile.id });
        seedDraft.apply([
            { path: ["mixData", 1, "mltpx"], value: "MUL" },
            { path: ["mixData", 2, "mltpx"], value: "REPL" },
        ]);
        const seed = seedDraft.draftBytes();
        if (!seedOracle(original).equals(Buffer.from(seed)))
            throw new Error("Synthetic ADD/MUL/REPL seed differs from the independent existing-span oracle.");
        for (const { kind, commands } of cases) {
            const draft = createMixWorkbench(seed, { profileId: profile.id });
            apply(draft, commands);
            const bytes = draft.draftBytes();
            const plan = draft.plan();
            const projector = createMixWorkbench(seed, { profileId: profile.id });
            if (!Buffer.from(projector.project(plan)).equals(Buffer.from(bytes)))
                throw new Error(`Complete source-bound RAM projection mismatch: ${origin}/${kind}`);
            const exported = createMixWorkbenchExportBytes(seed, {
                profileId: profile.id,
                filename: "model07.yml",
                plan,
            });
            if (!Buffer.from(exported.bytes).equals(Buffer.from(bytes)))
                throw new Error(`Complete public Mixes workbench output differs from RAM: ${origin}/${kind}`);
            const oracle = expectedTree(seed, commands);
            if (!isDeepStrictEqual(parse(bytes).toJSON(), oracle))
                throw new Error(`Complete model oracle mismatch: ${origin}/${kind}`);
            if (!commands.length && !Buffer.from(seed).equals(Buffer.from(bytes)))
                throw new Error("Baseline bytes changed.");
            const name = `${origin}-mix-workbench-${kind}`;
            const mtime = new Date(1980, 0, 1, 0, 0, 0);
            const archive = zipSync(
                { "RADIO/radio.yml": [radio, { level: 0, mtime }], "MODELS/model07.yml": [bytes, { level: 0, mtime }] },
                { level: 0, mtime },
            );
            prepared.push({
                bytes,
                archive,
                record: {
                    name,
                    origin,
                    kind,
                    commands,
                    sourceSha256: hash(original),
                    seedSha256: hash(seed),
                    modelSha256: hash(bytes),
                    radioSha256: hash(radio),
                    archiveSha256: hash(archive),
                    expectedMixes: oracle.mixData,
                    sourceBoundLines: plan.lines,
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
            draft.reset();
            if (!Buffer.from(draft.draftBytes()).equals(Buffer.from(seed)))
                throw new Error("Workbench reset changed seed bytes.");
        }
    }
    return { prepared, profile, MIX_WORKBENCH_GATE };
}

export async function compareMixWorkbenchCase(server, prepared, item, returned) {
    const { compareModelInputQualification } = await server.ssrLoadModule(
        "/src/features/models/modelInputQualification.ts",
    );
    const { NativeCodecError } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
    const { compareEmptyMixesQualification } = await server.ssrLoadModule(
        "/src/features/models/modelMixWorkbenchQualification.ts",
    );
    function compareExpected(bytes) {
        try {
            compareModelInputQualification(bytes, returned);
            return "strict";
        } catch (error) {
            if (
                item.record.kind !== "delete-all" ||
                !(error instanceof NativeCodecError) ||
                error.code !== "inputs-qualification-mismatch" ||
                error.path?.length !== 1 ||
                error.path[0] !== "mixData"
            )
                throw error;
            compareEmptyMixesQualification(bytes, returned);
            return "empty-mixData-omission-v1";
        }
    }
    try {
        return compareExpected(item.bytes);
    } catch (error) {
        if (
            item.record.origin !== "native" ||
            !(error instanceof NativeCodecError) ||
            error.code !== "inputs-qualification-mismatch"
        )
            throw error;
        const counterpart = prepared.find(
            (entry) => entry.record.origin === "companion" && entry.record.kind === item.record.kind,
        );
        if (!counterpart) throw error;
        const comparison = compareExpected(counterpart.bytes);
        return `pocket-2.12.4-mix-workbench-pinned-fixture-counterparts-v1${comparison === "strict" ? "" : `/${comparison}`}`;
    }
}

async function runVerification(server, directory) {
    const { prepared, profile, MIX_WORKBENCH_GATE } = await buildMixWorkbenchCases(server);
    const policy = "pocket-2.12.4-mix-workbench-pinned-fixture-counterparts-v1";
    if (directory) {
        for (const item of prepared) {
            const name = item.record.actualCompanionReexportRequired;
            const returned = await readPrivateModelReexport(directory, root, name, 1024 * 1024);
            let mode;
            try {
                mode = await compareMixWorkbenchCase(server, prepared, item, returned);
            } catch (error) {
                if (!(error instanceof Error)) throw error;
                throw new Error(`${name} at ${"path" in error ? JSON.stringify(error.path) : "[]"}: ${error.message}`, {
                    cause: error,
                });
            }
            console.log(`Mixes workbench data comparison passed: ${name} (${mode})`);
        }
        console.log(
            "DATA COMPARISON ONLY. Companion origin is UNVERIFIED. Confirm opening/display in Companion 2.12.4 separately. Exact complete pinned-fixture counterparts only; no ignored fields, source/radio writes or qualification grant.",
        );
    } else {
        await mkdir(output, { recursive: true });
        for (const item of prepared) {
            await writeFile(resolve(output, `${item.record.name}.yml`), item.bytes);
            await writeFile(resolve(output, `${item.record.name}.etx`), item.archive);
        }
        await writeFile(
            resolve(output, "expected.json"),
            JSON.stringify(
                {
                    profileId: profile.id,
                    sourceCommit: "def35ad324896b45d6607d4778536b1bc5360d20",
                    warning:
                        "TEST ONLY. Synthetic ADD/MUL/REPL seeds, calibration and identifiers. Never deploy onto a radio.",
                    status: "Generated TEST-ONLY RAM cases, NOT actual Companion exports or hardware evidence.",
                    gate: MIX_WORKBENCH_GATE,
                    comparisonPolicy: policy,
                    emptyMixesPolicy:
                        "Only the exact delete-all case may omit its expected empty mixData sequence; every other model field/container still compares completely.",
                    instructions:
                        "Open all 26 ETX cases offline in Companion 2.12.4. Verify trim Yes/No, coarse/fine timing seconds, both ordered ADD/MUL/REPL sequences, complete copies, boundary destination changes, CH32 assignments and single/all deletion; compare unchanged model/radio metadata. Save every named model reexport privately outside the repository. Run mixes:workbench:compare only against an operator-provided directory. Native cases may match only their strict complete model or the corresponding complete Companion-fixture case reconstructed from fingerprint-checked public sources. Equality does not authenticate origin, evaluate mixing, authorize deployment or widen application exports.",
                    cases: prepared.map((item) => item.record),
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Created 26 TEST-ONLY Mixes workbench cases in ${output}`);
        console.log(MIX_WORKBENCH_GATE);
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const compare = args[0] === "--compare" && args.length === 2 && isAbsolute(args[1]);
    if (args.length && !compare)
        throw new Error(
            "Usage: npm run mixes:workbench:fixtures OR npm run mixes:workbench:compare -- /absolute/path/to/private-exports",
        );
    const directory = compare ? await resolvePrivateReexportDirectory(root, args[1]) : undefined;
    const server = await createServer({
        root,
        configFile: false,
        appType: "custom",
        logLevel: "error",
        optimizeDeps: { noDiscovery: true, include: [], entries: [] },
        server: { middlewareMode: true, hmr: false, watch: null },
    });
    try {
        await runVerification(server, directory);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        console.error(error.message);
        process.exitCode = 1;
    } finally {
        await server.close();
    }
}
