import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";

if (process.argv.length !== 2) throw new Error("Usage: npm run inputs:fixtures");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const outputDirectory = resolve(root, "test-results/c02-inputs");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    const record = manifest.files.find((item) => item.path === path);
    if (!record || bytes.length > 1024 * 1024 || sha256(bytes) !== record.sha256)
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}.`);
    return bytes;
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
    const { createModelDraft } = await server.ssrLoadModule("/src/features/models/modelDraft.ts");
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
    await mkdir(outputDirectory, { recursive: true });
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
            const candidate = draft.draftBytes();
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
            await writeFile(resolve(outputDirectory, `${name}.etx`), archive);
            await writeFile(resolve(outputDirectory, `${name}.yml`), candidate);
            cases.push({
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
            });
        }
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
                    "BLOCKED pending matching Companion 2.12.4 opening/display and actual private reexport comparison.",
                instructions:
                    "Open each .etx in Companion 2.12.4 without writing to a radio. Record original ordered channels and preserved mode/curve/trim/scale. Check edited source/75 percent/-10 offset/SB0/FM2-disabled/gv(0) weight. Retain the named actual model reexports privately outside this repository; generated .yml files are not reexports.",
                cases,
            },
            null,
            2,
        ) + "\n",
    );
    console.log(`Created four test-only Inputs cases in ${outputDirectory}`);
    console.log("Inputs native export/collection commits remain blocked. Actual Companion checks are still required.");
} finally {
    await server.close();
}
