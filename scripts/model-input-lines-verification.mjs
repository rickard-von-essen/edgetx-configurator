import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";

if (process.argv.length !== 2) throw new Error("Usage: npm run inputs:lines:fixtures");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-lines");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    if (bytes.length > 1024 * 1024 || manifest.files.find((item) => item.path === path)?.sha256 !== sha256(bytes))
        throw new Error(`Reviewed fixture fingerprint/size mismatch: ${path}`);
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
    const { createInputLineDraft, INPUT_LINE_EXPORT_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputLines.ts",
    );
    const { createModelDraft } = await server.ssrLoadModule("/src/features/models/modelDraft.ts");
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
                instructions:
                    "Open each case in Companion 2.12.4 without writing to a radio. Confirm opening without warnings, captured channels, line counts/order, copied/deleted data, all preserved metadata and unrelated model fields. Retain the named actual model reexports privately outside the repository. The move source is an explicit test-only scalar derivation, not a combined app editor workflow. No structural export ownership or hardware release is granted.",
                cases: cases.map(({ record }) => record),
            },
            null,
            2,
        ) + "\n",
    );
    console.log(`Created eight test-only RAM Inputs line cases in ${output}`);
    console.log(INPUT_LINE_EXPORT_GATE);
} finally {
    await server.close();
}
