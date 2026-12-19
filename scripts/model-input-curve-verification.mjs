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
    throw new Error(
        "Usage: npm run inputs:curves:fixtures OR npm run inputs:curves:compare -- /absolute/path/to/private-exports",
    );
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-curves");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compareDirectory = compare ? await resolvePrivateReexportDirectory(root, args[1]) : undefined;
const normalizationPolicy = {
    id: "pocket-2.12.4-input-curves-paired-corpus-v1",
    expectedModelSha256: {
        baseline: {
            native: "41bb7010602d9331a15f348ac4cdb2f8ecb449d73777448c154e54ca3f813ae4",
            companion: "957707a99c5156ab210cd0ee7ea9fa3b1105301481fef39ee20eb89f74da9899",
        },
        expo25: {
            native: "029ea5ca25932860e3f193966f2d8fe2ca5e8a4a70b24f69af4ad8e8cc96f905",
            companion: "28c0f676925cf0f113f3c9f02ba337f9349477fccd50ca2ae36baca412b95f15",
        },
        "diff-minus30": {
            native: "a5c9d25d4c1421d0dc3a6ec009b9576243f1553b9c7fb4120d7e90c4bb97306d",
            companion: "3ea827b5f706d0876f37b6ff6d45f22715cc239065e7a56e5b9aa2ef6f867b54",
        },
        function3: {
            native: "c1a2f56dc6165a38acd60d3a5db0b5177a76d33e1a248acefd7c0c32b4b7bece",
            companion: "09b2f1ca9cf8ffb15698fddec24afb9e8400161150190daf5f8b2205077f89a4",
        },
    },
};
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    if (bytes.length > 1024 * 1024 || manifest.files.find((item) => item.path === path)?.sha256 !== hash(bytes))
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}`);
    return bytes;
}
function expectedPair(original, pair) {
    const text = original.toString("utf8");
    const document = parseDocument(text, { schema: "failsafe", version: "1.2", stringKeys: true });
    const patches = ["type", "value"].map((field) => {
        const node = document.getIn(["expoData", 0, "curve", field], true);
        if (!isScalar(node) || !node.range)
            throw new Error("The reviewed corpus must contain both original curve scalar spans.");
        return {
            start: node.range[0],
            end: node.range[1],
            token: Number(node.value) === pair[field] ? text.slice(node.range[0], node.range[1]) : String(pair[field]),
        };
    });
    let expected = text;
    for (const patch of patches.sort((a, b) => b.start - a.start))
        expected = expected.slice(0, patch.start) + patch.token + expected.slice(patch.end);
    return Buffer.from(expected);
}
async function buildCases(server) {
    const { createInputCurveDraft, INPUT_CURVE_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputCurves.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const { createInputCurveExportBytes } = await server.ssrLoadModule("/src/features/models/modelInputCurveExport.ts");
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const draft = createInputCurveDraft(original, { profileId: profile.id });
        if (draft.state().rows.length !== 4 || !draft.state().rows[0].pair)
            throw new Error("Expected four captured Inputs lines and a literal existing first curve pair.");
        for (const [kind, pair] of [
            ["baseline", draft.state().rows[0].pair],
            ["expo25", { type: 1, value: 25 }],
            ["diff-minus30", { type: 0, value: -30 }],
            ["function3", { type: 2, value: 3 }],
        ]) {
            draft.reset();
            draft.set(0, pair);
            const bytes = draft.draftBytes();
            if (!expectedPair(original, pair).equals(Buffer.from(bytes)))
                throw new Error("Curve RAM output changed bytes outside the exact two original scalar spans.");
            const projected = createInputCurveExportBytes(original, {
                filename: "model07.yml",
                profileId: profile.id,
                plan: draft.plan(),
            });
            if (!Buffer.from(projected.bytes).equals(Buffer.from(bytes)))
                throw new Error("Public source-bound curve output differs from the qualified RAM case.");
            const name = `${origin}-curves-${kind}`;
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
                    sourceSha256: hash(original),
                    modelSha256: hash(bytes),
                    archiveSha256: hash(archive),
                    radioSha256: hash(radio),
                    editedLine: 0,
                    pair,
                    rows: draft.state().rows,
                    operations: draft.state().operations,
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
        }
    }
    return { cases, profile, INPUT_CURVE_GATE };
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
    const { cases, profile, INPUT_CURVE_GATE } = await buildCases(server);
    if (compareDirectory) {
        const { compareModelInputQualification } = await server.ssrLoadModule(
            "/src/features/models/modelInputQualification.ts",
        );
        const { NativeCodecError } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
        const { NATIVE_YAML_LIMITS } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
        for (const item of cases) {
            const name = item.record.actualCompanionReexportRequired;
            const bytes = await readPrivateModelReexport(compareDirectory, root, name, NATIVE_YAML_LIMITS.bytes);
            let comparison = "strict";
            try {
                try {
                    compareModelInputQualification(item.bytes, bytes);
                } catch (error) {
                    if (
                        item.record.origin !== "native" ||
                        !(error instanceof NativeCodecError) ||
                        error.code !== "inputs-qualification-mismatch"
                    )
                        throw error;
                    const reference = cases.find(
                        (entry) => entry.record.origin === "companion" && entry.record.kind === item.record.kind,
                    );
                    const pins = normalizationPolicy.expectedModelSha256[item.record.kind];
                    if (
                        !reference ||
                        !pins ||
                        hash(item.bytes) !== pins.native ||
                        hash(reference.bytes) !== pins.companion
                    )
                        throw new Error(
                            "The paired curve-case normalization reference needs a separate fingerprint review.",
                            { cause: error },
                        );
                    compareModelInputQualification(reference.bytes, bytes);
                    comparison = normalizationPolicy.id;
                }
            } catch (error) {
                if (!(error instanceof Error)) throw error;
                const path = "path" in error ? JSON.stringify(error.path).slice(0, 256) : "[]";
                throw new Error(`${name} at ${path}: ${error.message}`, { cause: error });
            }
            console.log(`Inputs curve data comparison passed: ${name} (${comparison})`);
        }
        console.log(
            "DATA COMPARISON ONLY. Companion origin is UNVERIFIED; confirm Companion 2.12.4 opening/display separately. Only separately reviewed source-bound literal curve plans have offline/RAM collection ownership; custom points/graphs, reference renumbering and source/radio writes remain blocked.",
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
                    status: "Generated test-only curve cases; public source-bound output equals qualified RAM model bytes. These are not actual Companion reexports or hardware evidence.",
                    gate: INPUT_CURVE_GATE,
                    comparisonNormalizationPolicy: normalizationPolicy,
                    instructions:
                        "Open all eight snapshots in Companion 2.12.4 offline. Check explicit type/value and displayed curve behavior, sources/rates/conditions, channel/order/count and all unrelated fields. Keep the named model reexports privately outside the repository; compare with npm run inputs:curves:compare -- /absolute/path/to/private-exports. Data comparison cannot authenticate Companion origin or grant unrelated ownership/hardware release. Only separately reviewed source-bound literal curve plans have offline/RAM collection ownership; no source/radio writes.",
                    cases: cases.map((item) => item.record),
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Created eight TEST-ONLY RAM curve cases in ${output}`);
        console.log(INPUT_CURVE_GATE);
    }
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
