import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";

if (process.argv.length !== 2)
    throw new Error("Usage: npm run inputs:insertions:fixtures (test-only generation; insertion output remains gated)");
const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-insertions");
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    if (bytes.length > 1024 * 1024 || manifest.files.find((item) => item.path === path)?.sha256 !== hash(bytes))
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
    const { createInputInsertionDraft, INPUT_INSERTION_DEFAULTS, INPUT_INSERTION_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputInsertion.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const draft = createInputInsertionDraft(original, { profileId: profile.id });
        const baseline = draft.state();
        if (baseline.rows.length !== 4 || baseline.channels.length !== 4)
            throw new Error("Expected four reviewed original Inputs channels/lines.");
        const snapshots = [{ kind: "baseline", bytes: draft.draftBytes(), state: baseline }];
        draft.append(Number(baseline.channels[0]), "Ele");
        snapshots.push({ kind: "first-channel", bytes: draft.draftBytes(), state: draft.state() });
        draft.reset();
        draft.append(Number(baseline.channels.at(-1)), "Ail");
        snapshots.push({ kind: "last-channel", bytes: draft.draftBytes(), state: draft.state() });
        draft.reset();
        if (!Buffer.from(draft.draftBytes()).equals(original))
            throw new Error("Restored insertion source must remain byte-for-byte original.");
        snapshots.push({ kind: "restored", bytes: draft.draftBytes(), state: draft.state() });
        const rawFields = (row) => row.fields.map(({ key, raw }) => [key, raw]);
        for (const item of snapshots) {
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
                instructions:
                    "Open all eight snapshots in Companion 2.12.4 offline. Check new/retained count/order/channel, explicit sources, mode3/weight100/other cleared defaults and retained input names/references/other fields. Keep the named reexports privately outside the repository. Actual insertion qualification and source-bound ownership require a separate task; no insertion comparator/output/collection/source-radio release.",
                cases: cases.map((item) => item.record),
            },
            null,
            2,
        ) + "\n",
    );
    console.log(`Created eight TEST-ONLY RAM insertion cases in ${output}`);
    console.log(INPUT_INSERTION_GATE);
} catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await server.close();
}
