import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";
import { isScalar, parseDocument } from "yaml";

if (process.argv.length !== 2)
    throw new Error(
        "Usage: npm run inputs:curves:fixtures (test-only generation; no curve comparator/output ownership)",
    );
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-curves");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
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
const server = await createServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [], entries: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
});
try {
    const { createInputCurveDraft, INPUT_CURVE_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputCurves.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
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
                status: "Generated RAM-only curve qualification cases, not actual Companion reexports or hardware evidence.",
                gate: INPUT_CURVE_GATE,
                instructions:
                    "Open all eight snapshots in Companion 2.12.4 offline. Check explicit type/value and displayed curve behavior, sources/rates/conditions, channel/order/count and all unrelated fields. Keep the named model reexports privately outside the repository. Actual comparison and output/collection ownership require a separate task; no comparator or radio/source-write release is provided here.",
                cases: cases.map((item) => item.record),
            },
            null,
            2,
        ) + "\n",
    );
    console.log(`Created eight TEST-ONLY RAM curve cases in ${output}`);
    console.log(INPUT_CURVE_GATE);
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
