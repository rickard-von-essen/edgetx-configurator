import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";
import { isScalar, parseDocument } from "yaml";
import { resolvePrivateReexportDirectory, readPrivateModelReexport } from "./model-verification-io.mjs";

const args = process.argv.slice(2);
const compare = args[0] === "--compare" && args.length === 2 && isAbsolute(args[1]);
if (args.length && !compare)
    throw new Error("Usage: npm run mixes:fixtures OR npm run mixes:compare -- /absolute/path/to/private-exports");
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c03-mixes");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compareDirectory = compare ? await resolvePrivateReexportDirectory(root, args[1]) : undefined;
const changes = Object.freeze([
    { kind: "baseline", fields: [] },
    {
        kind: "rates-source",
        fields: [
            ["srcRaw", "!I1"],
            ["weight", 75],
            ["offset", -12],
        ],
    },
    {
        kind: "conditions",
        fields: [
            ["swtch", "!SB0"],
            ["flightModes", "100000001"],
        ],
    },
    { kind: "multiply", fields: [["mltpx", "MUL"]] },
    { kind: "replace", fields: [["mltpx", "REPL"]] },
]);
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    const record = manifest.files.find((item) => item.path === path);
    if (bytes.length > 1024 * 1024 || record?.size !== bytes.length || record.sha256 !== hash(bytes))
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}`);
    return bytes;
}
function expectedBytes(original, edits) {
    const text = original.toString("utf8");
    const document = parseDocument(text, { schema: "failsafe", version: "1.2", stringKeys: true });
    const patches = edits.map(({ path, value }) => {
        const node = document.getIn(path, true);
        if (!isScalar(node) || !node.range)
            throw new Error("The reviewed corpus must contain the exact existing Mixes scalar spans.");
        const equal = typeof value === "number" ? Number(node.value) === value : node.value === value;
        return {
            start: node.range[0],
            end: node.range[1],
            token: equal
                ? text.slice(node.range[0], node.range[1])
                : typeof value === "number"
                  ? String(value)
                  : JSON.stringify(value),
        };
    });
    let expected = text;
    for (const patch of patches.sort((a, b) => b.start - a.start))
        expected = expected.slice(0, patch.start) + patch.token + expected.slice(patch.end);
    return Buffer.from(expected);
}
async function buildCases(server) {
    const { createMixDraft, MIX_GATE } = await server.ssrLoadModule("/src/features/models/modelMixes.ts");
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const draft = createMixDraft(original, { profileId: profile.id });
        const baseline = draft.state();
        if (baseline.rows.length !== 4 || baseline.rows.some((row) => !row.editable))
            throw new Error("Expected four qualified captured Mixes lines.");
        for (const { kind, fields } of changes) {
            draft.reset();
            const edits = fields.map(([key, value]) => ({ path: ["mixData", 0, key], value }));
            draft.apply(edits);
            const bytes = draft.draftBytes();
            if (!expectedBytes(original, edits).equals(Buffer.from(bytes)))
                throw new Error("Mixes RAM output differs from the exact existing scalar-span patches.");
            const state = draft.state();
            if (
                state.rows.length !== baseline.rows.length ||
                state.rows.some((row, index) => row.channel !== baseline.rows[index].channel)
            )
                throw new Error("A captured Mixes line or output channel changed.");
            const name = `${origin}-mixes-${kind}`;
            const mtime = new Date(1980, 0, 1, 0, 0, 0);
            const archive = zipSync(
                {
                    "RADIO/radio.yml": [radio, { level: 0, mtime }],
                    "MODELS/model07.yml": [bytes, { level: 0, mtime }],
                },
                { level: 0, mtime },
            );
            cases.push({
                name,
                bytes,
                archive,
                record: {
                    name,
                    origin,
                    kind,
                    edits,
                    rows: state.rows,
                    sourceSha256: hash(original),
                    modelSha256: hash(bytes),
                    radioSha256: hash(radio),
                    archiveSha256: hash(archive),
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
        }
        draft.reset();
        if (!Buffer.from(draft.draftBytes()).equals(original))
            throw new Error("Reset Mixes must remain byte-for-byte original.");
    }
    return { cases, profile, MIX_GATE };
}
const server = await createServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [], entries: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
});
try {
    const { cases, profile, MIX_GATE } = await buildCases(server);
    if (compareDirectory) {
        const { compareModelInputQualification } = await server.ssrLoadModule(
            "/src/features/models/modelInputQualification.ts",
        );
        for (const item of cases) {
            const name = item.record.actualCompanionReexportRequired;
            const bytes = await readPrivateModelReexport(compareDirectory, root, name, 1024 * 1024);
            try {
                compareModelInputQualification(item.bytes, bytes);
            } catch (error) {
                if (!(error instanceof Error)) throw error;
                const path = "path" in error ? JSON.stringify(error.path).slice(0, 256) : "[]";
                throw new Error(`${name} at ${path}: ${error.message}`, { cause: error });
            }
            console.log(`Mixes data comparison passed: ${name} (strict)`);
        }
        console.log(
            "DATA COMPARISON ONLY. Companion origin is UNVERIFIED; confirm Companion 2.12.4 opening/display separately. No paired-metadata normalization is admitted. Mixes export/collection, simulation and source/radio writes remain disabled.",
        );
    } else {
        await mkdir(output, { recursive: true });
        for (const item of cases) {
            await writeFile(resolve(output, `${item.name}.yml`), item.bytes);
            await writeFile(resolve(output, `${item.name}.etx`), item.archive);
        }
        await writeFile(
            resolve(output, "expected.json"),
            JSON.stringify(
                {
                    profileId: profile.id,
                    sourceCommit: "def35ad324896b45d6607d4778536b1bc5360d20",
                    warning: "TEST ONLY. Synthetic calibration and identifiers. Never deploy onto a radio.",
                    status: "Generated RAM-only Mixes cases, not actual Companion reexports or hardware evidence.",
                    gate: MIX_GATE,
                    comparisonPolicy: "Strict complete-model typed comparison only; no paired-metadata normalization.",
                    instructions:
                        "Open all ten snapshots in Companion 2.12.4 offline. Verify the first mix's explicit source/weight/offset, switch/nine disabled-mode bits and ADD/MUL/REPL tokens, plus unchanged channel/order/count/trim/timing/curves/names/other fields. Keep all ten named model reexports privately outside the repository. Run npm run mixes:compare -- /absolute/path/to/private-exports only with the operator-provided path. Native/Companion metadata differences are not automatically accepted; report any mismatch for separate investigation. Data equality cannot authenticate origin, prove firmware mixing behavior or grant export/collection/hardware ownership.",
                    cases: cases.map((item) => item.record),
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Created ten TEST-ONLY RAM Mixes cases in ${output}`);
        console.log(MIX_GATE);
    }
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
