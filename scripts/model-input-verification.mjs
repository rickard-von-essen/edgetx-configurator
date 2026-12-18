import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";

const args = process.argv.slice(2);
const compare = args[0] === "--compare" && args.length === 2 && isAbsolute(args[1]);
if (args.length && !compare)
    throw new Error("Usage: npm run inputs:fixtures OR npm run inputs:compare -- /absolute/path/to/private-exports");
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const outputDirectory = resolve(root, "test-results/c02-inputs");
function inside(directory, path) {
    const location = relative(directory, path);
    return !location || (!isAbsolute(location) && location !== ".." && !location.startsWith(`..${sep}`));
}
let compareDirectory;
if (compare) {
    compareDirectory = await realpath(args[1]);
    if (inside(root, compareDirectory))
        throw new Error("Private reexports must be retained outside the repository, including symlink targets.");
    if (!(await stat(compareDirectory)).isDirectory()) throw new Error("The reexport path must be a directory.");
}
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const normalizationPolicy = {
    id: "pocket-2.12.4-inputs-paired-corpus-v1",
    expectedModelSha256: {
        baseline: {
            native: "41bb7010602d9331a15f348ac4cdb2f8ecb449d73777448c154e54ca3f813ae4",
            companion: "957707a99c5156ab210cd0ee7ea9fa3b1105301481fef39ee20eb89f74da9899",
        },
        edited: {
            native: "df8419d5c0bc05b552827eb032e0150f08ce8fadca33bedbe6d8db8a7b584f1b",
            companion: "1e1c85df75c323add854f7f258c4c88761d42186578a24faa9997a1b3c72c810",
        },
    },
};
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    const record = manifest.files.find((item) => item.path === path);
    if (!record || bytes.length > 1024 * 1024 || sha256(bytes) !== record.sha256)
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}.`);
    return bytes;
}
async function readReexport(name, maximum) {
    let handle;
    try {
        const path = resolve(compareDirectory, name);
        const target = await realpath(path);
        if (!inside(compareDirectory, target) || inside(root, target))
            throw new Error("File symlink targets must stay inside the private directory and outside the repository.");
        const before = await stat(target);
        if (!before.isFile() || before.size > maximum)
            throw new Error("Reexport must be a regular native model file of at most 1 MiB.");
        handle = await open(target, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
        const info = await handle.stat();
        if (!info.isFile() || info.size > maximum || before.ino !== info.ino || before.dev !== info.dev)
            throw new Error("Reexport changed before reading; keep the file unchanged and retry.");
        const bytes = Buffer.alloc(maximum + 1);
        let length = 0;
        while (length < bytes.length) {
            const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
            if (!bytesRead) break;
            length += bytesRead;
        }
        const after = await handle.stat();
        if (
            length > maximum ||
            length !== info.size ||
            after.size !== info.size ||
            after.mtimeMs !== info.mtimeMs ||
            after.ctimeMs !== info.ctimeMs ||
            (await realpath(path)) !== target
        )
            throw new Error("Reexport changed while reading; keep the file unchanged and retry.");
        return bytes.subarray(0, length);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        const reason = "code" in error ? `File read failed (${error.code}).` : error.message;
        throw new Error(`${name}: ${reason}`, { cause: error });
    } finally {
        await handle?.close();
    }
}
async function buildCases(server) {
    const { createModelDraft } = await server.ssrLoadModule("/src/features/models/modelDraft.ts");
    const { createModelNameExportBytes } = await server.ssrLoadModule("/src/features/models/modelNameExport.ts");
    const { inspectModelInputs, validateModelDraftEditorEdits } = await server.ssrLoadModule(
        "/src/features/models/modelInputs.ts",
    );
    const { inspectNativeYaml } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const edits = [
        { path: ["expoData", 0, "srcRaw"], value: "Ele" },
        { path: ["expoData", 0, "weight"], value: 75 },
        { path: ["expoData", 0, "offset"], value: -10 },
        { path: ["expoData", 0, "swtch"], value: "SB0" },
        { path: ["expoData", 0, "flightModes"], value: "001000000" },
        { path: ["expoData", 1, "weight"], value: "gv(0)" },
    ];
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const baseline = inspectNativeYaml(original, { profileId: profile.id });
        const nameField = baseline.field(["header", "name"]);
        if (nameField.kind !== "text") throw new Error("A qualified original model name is required.");
        const context = inspectModelInputs(baseline, profile.id);
        if (baseline.mode !== "verification-only" || !context.editable || context.rows.length !== 4)
            throw new Error("Fingerprint-matched source is outside the expected four-line Inputs subset.");
        for (const edited of [false, true]) {
            const name = `${origin}-inputs-${edited ? "edited" : "baseline"}`;
            const draft = createModelDraft(original, { profileId: profile.id, historyLimit: 100 });
            validateModelDraftEditorEdits(baseline, edited ? edits : [], profile.id);
            draft.apply(edited ? edits : []);
            const candidate = createModelNameExportBytes(original, {
                filename: "model07.yml",
                profileId: profile.id,
                name: nameField.value,
                edits: edited ? edits : [],
            }).bytes;
            if (!Buffer.from(candidate).equals(draft.draftBytes()))
                throw new Error("Public native export differs from the already-qualified RAM candidate payload.");
            if (candidate.length > 1024 * 1024 || (!edited && !Buffer.from(candidate).equals(original)))
                throw new Error("Candidate exceeds native bounds or changes a baseline no-op.");
            const after = inspectModelInputs(inspectNativeYaml(candidate, { profileId: profile.id }), profile.id);
            if (!after.editable || after.rows.length !== context.rows.length)
                throw new Error("Candidate failed existing-line Inputs qualification.");
            for (let index = 0; index < context.rows.length; index++)
                if (
                    after.rows[index].channel !== context.rows[index].channel ||
                    JSON.stringify(after.rows[index].preserved) !== JSON.stringify(context.rows[index].preserved)
                )
                    throw new Error(
                        "Candidate changed channel/order/curve/trim/scale or other protected input metadata.",
                    );
            const mtime = new Date(1980, 0, 1, 0, 0, 0);
            const archive = zipSync(
                {
                    "RADIO/radio.yml": [radio, { level: 0, mtime }],
                    "MODELS/model07.yml": [candidate, { level: 0, mtime }],
                },
                { level: 0, mtime },
            );
            cases.push({
                candidate,
                archive,
                record: {
                    name,
                    origin,
                    edited,
                    sourceSha256: sha256(original),
                    modelSha256: sha256(candidate),
                    archiveSha256: sha256(archive),
                    radioSha256: sha256(radio),
                    modelName: nameField.value,
                    inputRows: after.rows,
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
        }
    }
    return { cases, profile };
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
    const { cases, profile } = await buildCases(server);
    if (compareDirectory) {
        const { compareModelInputQualification } = await server.ssrLoadModule(
            "/src/features/models/modelInputQualification.ts",
        );
        const { NativeCodecError } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
        const { NATIVE_YAML_LIMITS } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
        for (const { candidate, record } of cases) {
            const name = record.actualCompanionReexportRequired;
            const bytes = await readReexport(name, NATIVE_YAML_LIMITS.bytes);
            let comparison = "strict";
            try {
                try {
                    compareModelInputQualification(candidate, bytes);
                } catch (error) {
                    if (
                        record.origin !== "native" ||
                        !(error instanceof NativeCodecError) ||
                        error.code !== "inputs-qualification-mismatch"
                    )
                        throw error;
                    const reference = cases.find(
                        (item) => item.record.origin === "companion" && item.record.edited === record.edited,
                    );
                    const pins = normalizationPolicy.expectedModelSha256[record.edited ? "edited" : "baseline"];
                    if (
                        !reference ||
                        sha256(candidate) !== pins.native ||
                        sha256(reference.candidate) !== pins.companion
                    )
                        throw new Error(
                            "The paired-corpus normalization reference needs a separate fingerprint review.",
                            { cause: error },
                        );
                    // This is a second complete expected form, never per-field default insertion or repair.
                    compareModelInputQualification(reference.candidate, bytes);
                    comparison = normalizationPolicy.id;
                }
            } catch (error) {
                if (!(error instanceof Error)) throw error;
                const path = "path" in error ? JSON.stringify(error.path).slice(0, 256) : "[]";
                throw new Error(`${name} at ${path}: ${error.message}`, { cause: error });
            }
            console.log(`Inputs data comparison passed: ${name} (${comparison})`);
        }
        console.log(
            "DATA COMPARISON ONLY. Companion origin is UNVERIFIED. Companion 2.12.4 opening/display must be confirmed separately. Only supported existing Inputs scalars have offline export ownership; radio writes and broader ordered-line/curve operations remain blocked.",
        );
    } else {
        await mkdir(outputDirectory, { recursive: true });
        for (const { candidate, archive, record } of cases) {
            await writeFile(resolve(outputDirectory, `${record.name}.etx`), archive);
            await writeFile(resolve(outputDirectory, `${record.name}.yml`), candidate);
        }
        await writeFile(
            resolve(outputDirectory, "expected.json"),
            JSON.stringify(
                {
                    profileId: profile.id,
                    sourceCommit: profile.sourceCommit,
                    warning: "TEST ONLY. Synthetic calibration and identifiers. Never deploy onto a radio.",
                    status: "Generated candidate expectations only; not actual Companion or hardware qualification.",
                    publicInputsExport:
                        "Only existing qualified Inputs scalars. Public native export bytes are checked against the RAM candidate; source/radio writes and broader ordered-line/curve operations remain blocked.",
                    comparisonNormalizationPolicy: normalizationPolicy,
                    instructions:
                        "Open each .etx in Companion 2.12.4 without writing to a radio. Record original ordered channels and preserved mode/curve/trim/scale. Check edited source/75 percent/-10 offset/SB0/FM2-disabled/gv(0) weight. Retain the named actual model reexports privately outside this repository; generated .yml files are not reexports. Run npm run inputs:compare -- /absolute/path/to/private-exports. A data pass does not authenticate Companion origin or enable export.",
                    cases: cases.map(({ record }) => record),
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Created four test-only Inputs cases in ${outputDirectory}`);
        console.log(
            "Public native output matches the RAM candidates. These test-only files are not actual Companion reexports; never deploy them. Source/radio writes and broader ordered Inputs/curve operations remain blocked.",
        );
    }
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
