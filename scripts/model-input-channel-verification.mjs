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
        "Usage: npm run inputs:channels:fixtures OR npm run inputs:channels:compare -- /absolute/path/to/private-exports",
    );
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-channels");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compareDirectory = compare ? await resolvePrivateReexportDirectory(root, args[1]) : undefined;
const baselinePins = {
    native: "41bb7010602d9331a15f348ac4cdb2f8ecb449d73777448c154e54ca3f813ae4",
    companion: "957707a99c5156ab210cd0ee7ea9fa3b1105301481fef39ee20eb89f74da9899",
};
const duplicatePins = {
    native: "b8f8f54e57362a87c31a96c3168a9e018ab11d0d65a53c43c3024808f8d77abc",
    companion: "85124fc0229074291ceec3d7a85bfab412cc01d1c460fc858b61c7f4940189c0",
};
const normalizationPolicy = {
    id: "pocket-2.12.4-input-channels-paired-corpus-v1",
    expectedModelSha256: {
        baseline: baselinePins,
        duplicate: duplicatePins,
        moved: {
            native: "cde642fc41abbb5dbcccc480c591b141c00f05689fff9b49c9aa731d58195a8f",
            companion: "aa37026536bb831bb59b9d072653e7f2aee71e24ee4e1757be29096ff809400b",
        },
        restored: duplicatePins,
    },
};
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    if (bytes.length > 1024 * 1024 || manifest.files.find((item) => item.path === path)?.sha256 !== hash(bytes))
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}`);
    return bytes;
}
async function buildCases(server) {
    const { createInputLineDraft, INPUT_CHANNEL_EXPORT_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputLines.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const { createInputLineExportBytes } = await server.ssrLoadModule("/src/features/models/modelInputLineExport.ts");
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const draft = createInputLineDraft(original, { profileId: profile.id });
        if (draft.state().rows.length !== 4) throw new Error("Expected four reviewed original Inputs lines.");
        const snapshots = [{ kind: "baseline", bytes: draft.draftBytes(), state: draft.state(), plan: draft.plan() }];
        draft.duplicate(0);
        const copy = draft.state().rows[1].id;
        const duplicate = draft.draftBytes();
        snapshots.push({ kind: "duplicate", bytes: duplicate, state: draft.state(), plan: draft.plan() });
        draft.moveToChannel(copy, 1);
        if (!draft.state().outputQualified) throw new Error("Captured-channel source projection is unavailable.");
        snapshots.push({ kind: "moved", bytes: draft.draftBytes(), state: draft.state(), plan: draft.plan() });
        draft.moveToChannel(copy, 0);
        if (!draft.state().outputQualified || !Buffer.from(draft.draftBytes()).equals(Buffer.from(duplicate)))
            throw new Error("Returning to the original channel must restore exact qualified fragments.");
        snapshots.push({ kind: "restored", bytes: draft.draftBytes(), state: draft.state(), plan: draft.plan() });
        for (const item of snapshots) {
            const name = `${origin}-channels-${item.kind}`;
            const projected = createInputLineExportBytes(original, {
                filename: "model07.yml",
                profileId: profile.id,
                plan: item.plan,
            });
            if (!Buffer.from(projected.bytes).equals(Buffer.from(item.bytes)))
                throw new Error("Public captured-channel projection differs from the qualified RAM case.");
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
                    archiveSha256: hash(archive),
                    radioSha256: hash(radio),
                    outputQualified: item.state.outputQualified,
                    orderedRows: item.state.rows.map((row) => ({
                        index: row.index,
                        channel: row.channel,
                        fields: row.fields,
                        preserved: row.preserved,
                    })),
                    operations: item.state.operations,
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
        }
    }
    return { cases, profile, INPUT_CHANNEL_EXPORT_GATE };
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
    const { cases, profile, INPUT_CHANNEL_EXPORT_GATE } = await buildCases(server);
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
                            "The paired channel-case normalization reference needs a separate fingerprint review.",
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
            console.log(`Inputs channel data comparison passed: ${name} (${comparison})`);
        }
        console.log(
            "DATA COMPARISON ONLY. Companion origin is UNVERIFIED; confirm Companion 2.12.4 opening/display separately. Only separately reviewed source-bound captured-line/channel plans have offline/RAM collection ownership; broader edits and source/radio writes remain blocked.",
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
                    warning: "TEST ONLY. Synthetic calibration and identifiers. Never deploy onto a radio.",
                    status: "Generated test-only channel cases; source-bound output equals the qualified RAM model bytes. These are not actual Companion reexports or hardware qualification.",
                    gate: INPUT_CHANNEL_EXPORT_GATE,
                    comparisonNormalizationPolicy: normalizationPolicy,
                    instructions:
                        "Open each snapshot in Companion 2.12.4 offline. Check channels/counts/order, source/rates/conditions and unrelated fields; keep channel IDs/references unchanged. Retain actual named model reexports privately outside the repository; compare with npm run inputs:channels:compare -- /absolute/path/to/private-exports. Data comparison cannot authenticate Companion origin or grant output ownership/hardware release. Only separately reviewed source-bound captured-channel plans have offline/RAM collection ownership; no source/radio writes.",
                    cases: cases.map((item) => item.record),
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Created eight test-only RAM channel cases in ${output}`);
        console.log(INPUT_CHANNEL_EXPORT_GATE);
    }
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
