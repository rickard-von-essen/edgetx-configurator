import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";
import { resolvePrivateReexportDirectory, readPrivateModelReexport } from "./model-verification-io.mjs";

const args = process.argv.slice(2);
const compare = args[0] === "--compare" && args.length === 2 && isAbsolute(args[1]);
if (args.length && !compare)
    throw new Error(
        "Usage: npm run inputs:lines:fixtures OR npm run inputs:lines:compare -- /absolute/path/to/private-exports",
    );
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-lines");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compareDirectory = compare ? await resolvePrivateReexportDirectory(root, args[1]) : undefined;
const baselinePins = {
    native: "41bb7010602d9331a15f348ac4cdb2f8ecb449d73777448c154e54ca3f813ae4",
    companion: "957707a99c5156ab210cd0ee7ea9fa3b1105301481fef39ee20eb89f74da9899",
};
const normalizationPolicy = {
    id: "pocket-2.12.4-input-lines-paired-corpus-v1",
    expectedModelSha256: {
        baseline: baselinePins,
        delete: baselinePins,
        duplicate: {
            native: "b8f8f54e57362a87c31a96c3168a9e018ab11d0d65a53c43c3024808f8d77abc",
            companion: "85124fc0229074291ceec3d7a85bfab412cc01d1c460fc858b61c7f4940189c0",
        },
        move: {
            native: "b08e2389a6515db28d4c8fc6c3972149ff7716af7131fb3816956559b1b9c78f",
            companion: "6527f8bdc8b6fa8fe9d5827a8c265ee27138a6426ed46e58c03e86c845d29603",
        },
    },
};
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    if (bytes.length > 1024 * 1024 || manifest.files.find((item) => item.path === path)?.sha256 !== sha256(bytes))
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}`);
    return bytes;
}
async function buildCases(server) {
    const { createInputLineDraft, INPUT_LINE_EXPORT_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputLines.ts",
    );
    const { createModelDraft } = await server.ssrLoadModule("/src/features/models/modelDraft.ts");
    const { createInputLineExportBytes } = await server.ssrLoadModule("/src/features/models/modelInputLineExport.ts");
    const { validateModelDraftEditorEdits } = await server.ssrLoadModule("/src/features/models/modelInputs.ts");
    const { inspectNativeYaml } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const baseline = createInputLineDraft(original, { profileId: profile.id });
        if (baseline.state().rows.length !== 4) throw new Error("Expected four reviewed original Inputs lines.");
        const duplicate = createInputLineDraft(original, { profileId: profile.id });
        duplicate.duplicate(0);
        const duplicatedBytes = duplicate.draftBytes();
        const duplicatedState = duplicate.state();
        const copiedId = duplicate.state().rows[1].id;
        duplicate.remove(copiedId);
        if (!Buffer.from(duplicate.draftBytes()).equals(original))
            throw new Error("Duplicate/delete failed exact baseline recovery.");
        const edits = [
            { path: ["expoData", 1, "srcRaw"], value: "Ele" },
            { path: ["expoData", 1, "weight"], value: 75 },
            { path: ["expoData", 1, "offset"], value: -10 },
            { path: ["expoData", 1, "swtch"], value: "SB0" },
            { path: ["expoData", 1, "flightModes"], value: "001000000" },
        ];
        const scalar = createModelDraft(duplicatedBytes, { profileId: profile.id, historyLimit: 100 });
        validateModelDraftEditorEdits(inspectNativeYaml(duplicatedBytes, { profileId: profile.id }), edits, profile.id);
        scalar.apply(edits);
        const moveSource = scalar.draftBytes();
        const moved = createInputLineDraft(moveSource, { profileId: profile.id });
        moved.move(1, "up");
        for (const [kind, source, bytes, state, derivation] of [
            ["baseline", original, original, baseline.state(), []],
            [
                "duplicate",
                original,
                duplicatedBytes,
                duplicatedState,
                ["Duplicate captured line 0 adjacent within channel 0."],
            ],
            [
                "delete",
                original,
                duplicate.draftBytes(),
                duplicate.state(),
                ["Duplicate line 0, then delete the copy; exact original recovery."],
            ],
            [
                "move",
                moveSource,
                moved.draftBytes(),
                moved.state(),
                [
                    "Duplicate original line 0, apply the five qualified scalar edits to the copy in a separate test-only RAM source, then move that distinct line up within channel 0.",
                ],
            ],
        ]) {
            const name = `${origin}-lines-${kind}`;
            const publicOutput = createInputLineExportBytes(source, {
                filename: "model07.yml",
                profileId: profile.id,
                plan: { originalBytes: source, origins: state.rows.map((row) => row.originIndex) },
            });
            if (!Buffer.from(publicOutput.bytes).equals(Buffer.from(bytes)))
                throw new Error("Public line output differs from the already-qualified RAM case.");
            const checked = createInputLineDraft(bytes, { profileId: profile.id });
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
                    derivation,
                    reviewedSourceSha256: sha256(original),
                    sourceSha256: sha256(source),
                    modelSha256: sha256(bytes),
                    archiveSha256: sha256(archive),
                    radioSha256: sha256(radio),
                    orderedRows: checked.state().rows.map((row) => ({
                        index: row.index,
                        channel: row.channel,
                        fields: row.fields,
                        preserved: row.preserved,
                    })),
                    commandHistory: state.operations,
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
        }
    }
    return { cases, profile, INPUT_LINE_EXPORT_GATE };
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
    const { cases, profile, INPUT_LINE_EXPORT_GATE } = await buildCases(server);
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
                        sha256(item.bytes) !== pins.native ||
                        sha256(reference.bytes) !== pins.companion
                    )
                        throw new Error(
                            "The paired line-case normalization reference needs a separate fingerprint review.",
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
            console.log(`Inputs line data comparison passed: ${name} (${comparison})`);
        }
        console.log(
            "DATA COMPARISON ONLY. Companion origin is UNVERIFIED; confirm Companion 2.12.4 opening/display separately. Only validated source-bound captured-line/channel plans have offline/RAM collection ownership; broader edits and source/radio writes remain blocked.",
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
                    sourceCommit: profile.sourceCommit,
                    warning: "TEST ONLY. Synthetic calibration and identifiers. Never deploy onto a radio.",
                    status: "Generated RAM line experiments, not actual Companion or hardware qualification.",
                    structuralExportGate: INPUT_LINE_EXPORT_GATE,
                    comparisonNormalizationPolicy: normalizationPolicy,
                    instructions:
                        "Open each case in Companion 2.12.4 without writing to a radio. Confirm opening without warnings, captured channels, line counts/order, copied/deleted data, all preserved metadata and unrelated model fields. Retain the named actual model reexports privately outside the repository; compare with npm run inputs:lines:compare -- /absolute/path/to/private-exports. The move source is an explicit test-only scalar derivation, not a combined app editor workflow. Data comparison cannot authenticate Companion origin or grant structural export ownership/hardware release.",
                    cases: cases.map(({ record }) => record),
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Created eight test-only RAM Inputs line cases in ${output}`);
        console.log(INPUT_LINE_EXPORT_GATE);
    }
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
