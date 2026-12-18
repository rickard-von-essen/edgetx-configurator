import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";

if (process.argv.length !== 2) throw new Error("Usage: npm run inputs:channels:fixtures");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c02-input-channels");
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
    const { createInputLineDraft, INPUT_CHANNEL_EXPORT_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelInputLines.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const cases = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const draft = createInputLineDraft(original, { profileId: profile.id });
        const snapshots = [{ kind: "baseline", bytes: draft.draftBytes(), state: draft.state() }];
        draft.duplicate(0);
        const copy = draft.state().rows[1].id;
        const duplicate = draft.draftBytes();
        snapshots.push({ kind: "duplicate", bytes: duplicate, state: draft.state() });
        draft.moveToChannel(copy, 1);
        if (draft.state().outputQualified) throw new Error("Channel-changing output must stay gated.");
        snapshots.push({ kind: "moved", bytes: draft.draftBytes(), state: draft.state() });
        draft.moveToChannel(copy, 0);
        if (!draft.state().outputQualified || !Buffer.from(draft.draftBytes()).equals(Buffer.from(duplicate)))
            throw new Error("Returning to the original channel must restore exact qualified fragments.");
        snapshots.push({ kind: "restored", bytes: draft.draftBytes(), state: draft.state() });
        for (const item of snapshots) {
            const name = `${origin}-channels-${item.kind}`;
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
                status: "Generated RAM channel experiments, not actual Companion/hardware qualification or channel output ownership.",
                gate: INPUT_CHANNEL_EXPORT_GATE,
                instructions:
                    "Open each snapshot in Companion 2.12.4 offline. Check channels/counts/order, source/rates/conditions and unrelated fields; keep channel IDs/references unchanged. Retain actual named model reexports privately outside the repository. These RAM-only cases do not qualify channel-changing export/collection or source/radio writes.",
                cases: cases.map((item) => item.record),
            },
            null,
            2,
        ) + "\n",
    );
    console.log(`Created eight test-only RAM channel cases in ${output}`);
    console.log(INPUT_CHANNEL_EXPORT_GATE);
} finally {
    await server.close();
}
