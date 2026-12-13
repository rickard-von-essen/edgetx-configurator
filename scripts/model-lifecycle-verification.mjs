import { createHash } from "node:crypto";
import { mkdir, open, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { unzipSync, zipSync } from "fflate";

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const outputDirectory = resolve(root, "test-results/e06-model-lifecycle");
const args = process.argv.slice(2);
if (args.length && (args[0] !== "--compare" || args.length !== 2))
    throw new Error("Use lifecycle:fixtures or lifecycle:compare -- /absolute/path/to/private-reexports.");
let compareDirectory;
if (args.length) {
    if (!isAbsolute(args[1])) throw new Error("Use an absolute private Companion reexport directory.");
    compareDirectory = await realpath(args[1]);
    const location = relative(root, compareDirectory);
    if (!location || (!isAbsolute(location) && location !== ".." && !location.startsWith(`..${sep}`)))
        throw new Error("Actual Companion reexports must remain outside the repository.");
}
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const original = new Uint8Array(await readFile(resolve(corpus, "companion/pocket.etx")));
const fingerprint = manifest.files.find((entry) => entry.path === "companion/pocket.etx");
if (!fingerprint || original.length !== fingerprint.size || sha256(original) !== fingerprint.sha256)
    throw new Error("Reviewed native ETX fixture fingerprint mismatch.");
async function readReexport(filename, maximum) {
    const handle = await open(resolve(compareDirectory, filename), "r");
    try {
        const before = await handle.stat();
        if (!before.isFile() || before.size > maximum) throw new Error(`Not a regular bounded ETX: ${filename}.`);
        const buffer = Buffer.alloc(before.size + 1);
        let size = 0;
        while (size < buffer.length) {
            const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
            if (!bytesRead) break;
            size += bytesRead;
        }
        const after = await handle.stat();
        if (size !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
            throw new Error(`Reexport changed during reading: ${filename}.`);
        return buffer.subarray(0, size);
    } finally {
        await handle.close();
    }
}
const previousReader = globalThis.FileReader;
// Test-only adapter for Node-owned Blobs; production capture remains FileReader-based.
globalThis.FileReader = class {
    result = null;
    error = null;
    onload = null;
    onerror = null;
    onabort = null;
    readAsArrayBuffer(blob) {
        blob.arrayBuffer().then(
            (bytes) => {
                this.result = bytes;
                this.onload?.();
            },
            (error) => {
                this.error = error;
                this.onerror?.();
            },
        );
    }
    abort() {
        this.onabort?.();
    }
};
const server = await createServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [], entries: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
});
try {
    const { openEtxDocument, qualifyEtx } = await server.ssrLoadModule("/src/features/companion/document.ts");
    const { createModelLifecycle } = await server.ssrLoadModule("/src/features/models/modelLifecycle.ts");
    const { POCKET_DEFAULT_SOURCE, pocketDefaultBytes } = await server.ssrLoadModule(
        "/src/domain/edgetx/pocketDefault.ts",
    );
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const { inspectNativeYaml } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
    const { inspectRadioChecksum } = await server.ssrLoadModule("/src/domain/edgetx/checksum.ts");
    const { fieldRule } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
    const { inspectNotesText } = await server.ssrLoadModule("/src/features/models/notesDraft.ts");
    const { ETX_LIMITS } = await server.ssrLoadModule("/src/features/companion/zip.ts");
    if (sha256(pocketDefaultBytes()) !== POCKET_DEFAULT_SOURCE.modelSha256)
        throw new Error("Actual Companion new-default fingerprint mismatch.");
    const baseline = unzipSync(original);
    if (Object.keys(baseline).length !== 2 || !baseline["RADIO/radio.yml"] || !baseline["MODELS/model07.yml"])
        throw new Error("Unexpected native source membership.");
    const review = { reviewed: true };
    const encode = (text) => new TextEncoder().encode(text);
    const synthetic = {
        ...baseline,
        "MODELS/trainer.txt": encode("Before flight\r\nCheck controls\r\n"),
        "OPAQUE/test.bin": new Uint8Array([0, 255, 128, 1]),
        "EMPTY/": new Uint8Array(),
    };
    const scenarios = [
        { id: "noop", slots: [7], active: 7 },
        { id: "defaults", slots: [0, 7, 59], active: 7 },
        { id: "copy-move", slots: [0, 59], active: 59 },
        { id: "delete-active", slots: [0], active: 0 },
        { id: "import-edit-notes", slots: [7, 59], active: 7 },
    ];
    const records = [];
    for (const scenario of scenarios) {
        const filename = `e06-${scenario.id}.TEST-ONLY.etx`;
        const reexport = `e06-${scenario.id}-companion-export.etx`;
        const input = scenario.id === "noop" ? original : zipSync(synthetic, { level: 6, mtime: new Date(1980, 0, 1) });
        const workspace = await openEtxDocument(new Blob([input]), filename);
        const engine = await createModelLifecycle(workspace, profile.id);
        const originalId = engine.state().activeId;
        if (scenario.id === "defaults") {
            await engine.create(0, { ...review, name: "Default" });
            await engine.create(59, { ...review, name: "Last" });
        } else if (scenario.id === "copy-move") {
            await engine.duplicate(originalId, 0, { ...review, name: "Copy" });
            await engine.move(originalId, 59, review);
        } else if (scenario.id === "delete-active") {
            await engine.create(0, { ...review, name: "Replace" });
            const replacement = engine.state().models.find((model) => model.slot === 0);
            await engine.remove(originalId, replacement.id, review);
        } else if (scenario.id === "import-edit-notes") {
            const incoming = encode(
                new TextDecoder().decode(baseline["MODELS/model07.yml"]) +
                    "\ntimers:\n  0:\n    name: T01\n    mode: OFF\n    start: 120\n    value: -7\n",
            );
            await engine.importModel(new Blob([incoming]), 59, { ...review, name: "Trainer" });
            const imported = engine.state().models.find((model) => model.slot === 59);
            const notes = engine.state().workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt");
            await engine.edit(imported.id, {
                ...review,
                name: "Edited",
                edits: [
                    { path: ["timers", 0, "name"], value: "A01" },
                    { path: ["timers", 0, "mode"], value: "START" },
                    { path: ["timers", 0, "start"], value: 240 },
                ],
                notes: { sourceId: notes.id, text: "After flight\nCheck controls\n" },
            });
        }
        const output = await engine.prepareExport({ ...review, offlineAcknowledged: true });
        const bytes = new Uint8Array(await output.blob.arrayBuffer());
        const members = unzipSync(bytes);
        const state = engine.state();
        const slots = state.models.map((model) => model.slot).sort((a, b) => a - b);
        const activeSlot = state.models.find((model) => model.id === state.activeId)?.slot;
        if (JSON.stringify(slots) !== JSON.stringify(scenario.slots) || activeSlot !== scenario.active)
            throw new Error(`Incorrect expected slot/active plan: ${scenario.id}.`);
        const paths = state.workspace.entries.map((entry) => entry.path + (entry.kind === "directory" ? "/" : ""));
        if (JSON.stringify(Object.keys(members)) !== JSON.stringify(paths) || sha256(bytes) !== output.sha256)
            throw new Error(`Native collection inventory/digest mismatch: ${scenario.id}.`);
        for (const entry of state.workspace.entries)
            if (
                entry.kind === "file" &&
                sha256(members[entry.path]) !== sha256(new Uint8Array(await entry.data.arrayBuffer()))
            )
                throw new Error(`Native collection member differs from immutable engine state: ${entry.path}.`);
        const radio = members["RADIO/radio.yml"];
        const crc = inspectRadioChecksum(radio);
        const body = new TextDecoder().decode(radio).split("\n").slice(1).join("\n");
        const oldBody = new TextDecoder().decode(baseline["RADIO/radio.yml"]).split("\n").slice(1).join("\n");
        if (
            !crc ||
            crc.declared !== crc.computed ||
            body !== oldBody.replace("currModel: 7", `currModel: ${scenario.active}`)
        )
            throw new Error(`Radio changed outside numeric active-slot/CRC patch: ${scenario.id}.`);
        if (scenario.id === "noop" && (!output.noOp || sha256(bytes) !== sha256(original)))
            throw new Error("Whole-archive no-op verification failed.");
        if (scenario.id !== "noop")
            for (const path of ["MODELS/trainer.txt", "OPAQUE/test.bin", "EMPTY/"])
                if (sha256(members[path]) !== sha256(synthetic[path]))
                    throw new Error(`Retained asset changed: ${path}.`);
        const models = state.models.map((model) => {
            const doc = inspectNativeYaml(members[model.file.path], { profileId: profile.id });
            const scalars = doc.readOnlyScalars(1000);
            if (doc.mode !== "verification-only" || scalars.length === 1000)
                throw new Error(`Unqualified or truncated model review: ${model.file.path}.`);
            return {
                slot: model.slot,
                path: model.file.path,
                name: model.name,
                fields: scalars
                    .filter(({ path }) => fieldRule("model", path))
                    .map(({ path }) => ({ path, value: doc.field(path).value })),
                rfScalars: scalars.filter(
                    ({ path }) => path[0] === "moduleData" || (path[0] === "header" && path[1] === "modelId"),
                ),
                rfWarnings: model.rf,
            };
        });
        const expectedNotes = scenario.id === "import-edit-notes" ? "After flight\nCheck controls\n" : undefined;
        if (compareDirectory) {
            const returned = await openEtxDocument(
                new Blob([await readReexport(reexport, ETX_LIMITS.archiveBytes)]),
                reexport,
            );
            const issues = await qualifyEtx(returned, profile.id);
            if (issues.length)
                throw new Error(`Unqualified actual Companion reexport ${reexport}: ${issues.join(" ")}`);
            const returnedModels = returned.entries.filter(
                (entry) => entry.kind === "file" && /^MODELS\/model\d{2}\.yml$/u.test(entry.path),
            );
            if (
                JSON.stringify(returnedModels.map((entry) => Number(entry.name.slice(5, 7))).sort((a, b) => a - b)) !==
                JSON.stringify(scenario.slots)
            )
                throw new Error(`Companion changed slot membership: ${reexport}.`);
            const returnedRadio = returned.entries.find((entry) => entry.path === "RADIO/radio.yml");
            const radioDoc = inspectNativeYaml(new Uint8Array(await returnedRadio.data.arrayBuffer()), {
                profileId: profile.id,
            });
            if (radioDoc.scalarText(["currModel"]) !== String(scenario.active))
                throw new Error(`Companion changed active slot: ${reexport}.`);
            for (const model of models) {
                const file = returnedModels.find((entry) => entry.path === model.path);
                const doc = inspectNativeYaml(new Uint8Array(await file.data.arrayBuffer()), { profileId: profile.id });
                for (const field of model.fields)
                    if (JSON.stringify(doc.field(field.path).value) !== JSON.stringify(field.value))
                        throw new Error(`Companion changed ${reexport}/${model.path}: ${field.path.join(".")}.`);
                for (const scalar of model.rfScalars)
                    if (doc.scalarText(scalar.path) !== scalar.text)
                        throw new Error(`Companion changed copied RF identity: ${reexport}/${model.path}.`);
                const rfScalars = doc
                    .readOnlyScalars(1000)
                    .filter(({ path }) => path[0] === "moduleData" || (path[0] === "header" && path[1] === "modelId"));
                if (rfScalars.length !== model.rfScalars.length)
                    throw new Error(`Companion added/removed RF identity declarations: ${reexport}/${model.path}.`);
            }
            if (expectedNotes) {
                const notes = returned.entries.find((entry) => entry.path === "MODELS/edited.txt");
                const edited = returnedModels.find((entry) => entry.path === "MODELS/model59.yml");
                const doc = inspectNativeYaml(new Uint8Array(await edited.data.arrayBuffer()), {
                    profileId: profile.id,
                });
                if (
                    notes?.kind !== "file" ||
                    inspectNotesText(new Uint8Array(await notes.data.arrayBuffer())).text !== expectedNotes ||
                    Number(doc.scalarText(["timers", 0, "value"])) !== -7
                )
                    throw new Error(`Companion changed reviewed notes or saved timer runtime: ${reexport}.`);
            }
            console.log(`Actual Companion collection/active/model/notes comparison passed: ${reexport}`);
        } else {
            await mkdir(outputDirectory, { recursive: true });
            await writeFile(resolve(outputDirectory, filename), bytes);
            records.push({
                id: scenario.id,
                filename,
                companionReexport: reexport,
                activeSlot: scenario.active,
                models,
                notesPath: expectedNotes ? "MODELS/edited.txt" : null,
                notesText: expectedNotes ?? null,
                timer: expectedNotes ? { name: "A01", mode: "START", start: 240, savedRuntime: -7 } : null,
                noOp: output.noOp,
                originalSha256: output.originalSha256,
                sha256: output.sha256,
                memberPaths: paths,
            });
        }
    }
    if (!compareDirectory) {
        await writeFile(
            resolve(outputDirectory, "expected.json"),
            JSON.stringify(
                {
                    profileId: profile.id,
                    defaultProvenance: POCKET_DEFAULT_SOURCE,
                    warning:
                        "TEST ONLY. Synthetic calibration/timers/assets; never deploy to a radio. Actual matching Companion opening/display/full-document reexports are still required.",
                    records,
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Generated five actual E06 engine cases in ${outputDirectory}`);
        console.log(
            "Open all five *.TEST-ONLY.etx in Companion 2.12.4 / Pocket ELRS without warnings. Check slots, active slot, names, default AETR inputs/mixes and edited timer/notes against expected.json.",
        );
        console.log(
            "Save As full documents outside the repository using the listed companionReexport names, then run lifecycle:compare with that directory.",
        );
    }
    console.log(
        "Human opening/display confirmation is required. Companion asset normalization is not the app's immutable-member preservation proof; no radio qualification is claimed.",
    );
} finally {
    await server.close();
    if (previousReader === undefined) delete globalThis.FileReader;
    else globalThis.FileReader = previousReader;
}
