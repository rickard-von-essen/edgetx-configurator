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
        "Usage: npm run inputs:insertions:fixtures OR npm run inputs:insertions:compare -- /absolute/path/to/private-exports",
    );
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-insertions");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compareDirectory = compare ? await resolvePrivateReexportDirectory(root, args[1]) : undefined;
const baselinePins = {
    native: "41bb7010602d9331a15f348ac4cdb2f8ecb449d73777448c154e54ca3f813ae4",
    companion: "957707a99c5156ab210cd0ee7ea9fa3b1105301481fef39ee20eb89f74da9899",
};
const normalizationPolicy = {
    id: "pocket-2.12.4-input-insertions-paired-corpus-v1",
    expectedModelSha256: {
        baseline: baselinePins,
        "first-channel": {
            native: "8b559bfb42725f8d1083497e7eb14b7e5435263cbd309872c29f7a833f8dd0fc",
            companion: "3ba48630d0395d8ec436556314975850ec0dd28cf3df9f79853cff2b2e8162b6",
        },
        "last-channel": {
            native: "08f2a86d8ea84e4e985eb9f4b97cf7550d0b544c4df4c608f3fe565cd5251f85",
            companion: "820850bf2cdf6781f6b011bf10ff644ead425d57aa426a654127afa47bcb3af2",
        },
        restored: baselinePins,
    },
};
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    if (bytes.length > 1024 * 1024 || manifest.files.find((item) => item.path === path)?.sha256 !== hash(bytes))
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}`);
    return bytes;
}
async function buildCases(server) {
    const { createInputInsertionDraft, INPUT_INSERTION_DEFAULTS, INPUT_INSERTION_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputInsertion.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const { createInputInsertionExportBytes } = await server.ssrLoadModule(
        "/src/features/models/modelInputInsertionExport.ts",
    );
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const draft = createInputInsertionDraft(original, { profileId: profile.id });
        const baseline = draft.state();
        if (baseline.rows.length !== 4 || baseline.channels.length !== 4)
            throw new Error("Expected four reviewed original Inputs channels/lines.");
        const snapshots = [{ kind: "baseline", bytes: draft.draftBytes(), state: baseline, plan: draft.plan() }];
        draft.append(Number(baseline.channels[0]), "Ele");
        snapshots.push({ kind: "first-channel", bytes: draft.draftBytes(), state: draft.state(), plan: draft.plan() });
        draft.reset();
        draft.append(Number(baseline.channels.at(-1)), "Ail");
        snapshots.push({ kind: "last-channel", bytes: draft.draftBytes(), state: draft.state(), plan: draft.plan() });
        draft.reset();
        if (!Buffer.from(draft.draftBytes()).equals(original))
            throw new Error("Restored insertion source must remain byte-for-byte original.");
        snapshots.push({ kind: "restored", bytes: draft.draftBytes(), state: draft.state(), plan: draft.plan() });
        const projector = createInputInsertionDraft(original, { profileId: profile.id });
        const rawFields = (row) => row.fields.map(({ key, raw }) => [key, raw]);
        for (const item of snapshots) {
            if (!Buffer.from(projector.project(item.plan)).equals(Buffer.from(item.bytes)))
                throw new Error("The source-certified insertion plan must reproduce the complete RAM snapshot.");
            const publicModel = createInputInsertionExportBytes(original, {
                filename: "model07.yml",
                profileId: profile.id,
                plan: item.plan,
            });
            if (!Buffer.from(publicModel.bytes).equals(Buffer.from(item.bytes)))
                throw new Error(
                    "The source-bound insertion output must reproduce the complete qualified RAM snapshot.",
                );
            for (const row of item.state.rows.filter((row) => !row.created)) {
                const originalRow = baseline.rows[row.originIndex];
                if (
                    !originalRow ||
                    row.channel !== originalRow.channel ||
                    JSON.stringify(rawFields(row)) !== JSON.stringify(rawFields(originalRow)) ||
                    JSON.stringify(row.preserved) !== JSON.stringify(originalRow.preserved)
                )
                    throw new Error("Insertion changed an original Inputs line's fields.");
            }
            const name = `${origin}-insertions-${item.kind}`;
            const mtime = new Date(1980, 0, 1, 0, 0, 0);
            const archive = zipSync(
                {
                    "RADIO/radio.yml": [radio, { level: 0, mtime }],
                    "MODELS/model07.yml": [item.bytes, { level: 0, mtime }],
                },
                { level: 0, mtime },
            );
            cases.push({
                name,
                bytes: item.bytes,
                archive,
                record: {
                    name,
                    origin,
                    kind: item.kind,
                    sourceSha256: hash(original),
                    modelSha256: hash(item.bytes),
                    radioSha256: hash(radio),
                    archiveSha256: hash(archive),
                    rows: item.state.rows,
                    operations: item.state.operations,
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
        }
    }
    return { cases, profile, INPUT_INSERTION_DEFAULTS, INPUT_INSERTION_GATE };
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
    const { cases, profile, INPUT_INSERTION_DEFAULTS, INPUT_INSERTION_GATE } = await buildCases(server);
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
                            "The paired insertion-case normalization reference needs a separate fingerprint review.",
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
            console.log(`Inputs insertion data comparison passed: ${name} (${comparison})`);
        }
        console.log(
            "DATA COMPARISON ONLY. Companion origin is UNVERIFIED; confirm Companion 2.12.4 opening/display separately. Insertion output/collection requires independent complete-plan review; custom points/graphs, reference renumbering and source/radio writes remain blocked.",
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
                    defaultPolicy:
                        "Companion cleared new-line fields, mode3/weight100; explicit source; not firmware Expo1/dynamic mapping.",
                    defaults: INPUT_INSERTION_DEFAULTS,
                    warning: "TEST ONLY. Synthetic calibration and identifiers. Never deploy onto a radio.",
                    status: "Generated RAM-only insertion cases, not actual Companion reexports or hardware evidence.",
                    gate: INPUT_INSERTION_GATE,
                    comparisonNormalizationPolicy: normalizationPolicy,
                    instructions:
                        "Open all eight snapshots in Companion 2.12.4 offline. Check new/retained count/order/channel, explicit sources, mode3/weight100/other cleared defaults and retained input names/references/other fields. Keep the named reexports privately outside the repository; compare with npm run inputs:insertions:compare -- /absolute/path/to/private-exports. Data comparison cannot authenticate origin or grant insertion output/collection ownership or source/radio release.",
                    cases: cases.map((item) => item.record),
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Created eight TEST-ONLY RAM insertion cases in ${output}`);
        console.log(INPUT_INSERTION_GATE);
    }
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
