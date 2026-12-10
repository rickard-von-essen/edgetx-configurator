import { createHash } from "node:crypto";
import { mkdir, open, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { unzipSync, zipSync } from "fflate";

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const arguments_ = process.argv.slice(2);
const timersNotes = arguments_[0] === "--timers-notes";
const args = timersNotes ? arguments_.slice(1) : arguments_;
const outputDirectory = resolve(root, timersNotes ? "test-results/e04-timers-notes" : "test-results/e03-model-name");
const compare = args[0] === "--compare" ? args[1] : undefined;
if ((args.length && !compare) || (compare && args.length !== 2)) {
    throw new Error(
        "Use model:export:fixtures / model:export:compare, or timers:notes:fixtures / timers:notes:compare -- /path/to/private-exports.",
    );
}
let compareDirectory;
if (compare) {
    compareDirectory = await realpath(resolve(compare));
    const location = relative(root, compareDirectory);
    if (!location || (!isAbsolute(location) && location !== ".." && !location.startsWith(`..${sep}`))) {
        throw new Error("Matching-Companion reexports must be retained outside the repository.");
    }
}
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    const record = manifest.files.find((entry) => entry.path === path);
    if (!record || sha256(bytes) !== record.sha256) throw new Error(`Reviewed fixture fingerprint mismatch: ${path}`);
    return bytes;
}
async function readReexport(path, maximum) {
    const handle = await open(path, "r");
    try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > maximum) {
            throw new Error("Companion reexport must be a regular native model file of at most 1 MiB.");
        }
        const bytes = Buffer.alloc(maximum + 1);
        let length = 0;
        while (length < bytes.length) {
            const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
            if (!bytesRead) break;
            length += bytesRead;
        }
        if (length > maximum || length !== info.size) {
            throw new Error("Companion reexport size changed while reading; keep the file unchanged and retry.");
        }
        return bytes.subarray(0, length);
    } finally {
        await handle.close();
    }
}

async function verifyTimersNotes(server) {
    const { prepareModelBundle } = await server.ssrLoadModule("/src/features/models/modelBundle.ts");
    const { captureWorkspace } = await server.ssrLoadModule("/src/features/workspaces/workspace.ts");
    const { inspectNativeYaml, NATIVE_YAML_LIMITS } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
    const { fieldRule } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    // Test-only adapter for Node-owned Blobs; production/browser FileReader is unchanged.
    const previousReader = globalThis.FileReader;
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
    const before = [
        {
            name: "T01",
            mode: "OFF",
            swtch: "NONE",
            start: 0,
            persistent: 0,
            countdownBeep: 0,
            extraHaptic: 0,
            countdownStart: 0,
            minuteBeep: 0,
            showElapsed: 0,
            value: 0,
        },
        {
            name: "T02",
            mode: "ON",
            swtch: "SA0",
            start: 120,
            persistent: 1,
            countdownBeep: 1,
            extraHaptic: 0,
            countdownStart: -1,
            minuteBeep: 1,
            showElapsed: 0,
            value: -7,
        },
        {
            name: "T03",
            mode: "THR",
            swtch: "!SB2",
            start: 240,
            persistent: 2,
            countdownBeep: 2,
            extraHaptic: 0,
            countdownStart: 1,
            minuteBeep: 0,
            showElapsed: 1,
            value: 35,
        },
    ];
    const after = [
        {
            name: "A01",
            mode: "START",
            swtch: "SA2",
            start: 32399,
            persistent: 2,
            countdownBeep: 3,
            extraHaptic: 0,
            countdownStart: -2,
            minuteBeep: 1,
            showElapsed: 1,
            value: 0,
        },
        {
            name: "B02",
            mode: "THR_REL",
            swtch: "!SB0",
            start: 360,
            persistent: 0,
            countdownBeep: 1,
            extraHaptic: 1,
            countdownStart: 1,
            minuteBeep: 0,
            showElapsed: 1,
            value: -7,
        },
        {
            name: "C03",
            mode: "THR_START",
            swtch: "L1",
            start: 0,
            persistent: 1,
            countdownBeep: 2,
            extraHaptic: 1,
            countdownStart: -1,
            minuteBeep: 1,
            showElapsed: 0,
            value: 35,
        },
    ];
    const originalNotes = "Before flight\r\nCheck controls\r\n";
    const editedNotes = "After flight\nCheck controls\n";
    const block = (rows, eol) =>
        [
            "timers:",
            ...rows.flatMap((row, slot) => [
                `  ${slot}:`,
                ...Object.entries(row).map(([key, value]) => `    ${key}: ${JSON.stringify(value)}`),
            ]),
            "",
        ].join(eol);
    const records = [];
    try {
        for (const origin of ["native", "companion"]) {
            const original = await fixture(`${origin}/MODELS/model07.yml`);
            const text = new TextDecoder().decode(original);
            const eol = text.includes("\r\n") ? "\r\n" : "\n";
            const prefix = text + (text.endsWith("\n") ? "" : eol);
            const seeded = new TextEncoder().encode(prefix + block(before, eol));
            const noteBlob = new Blob([originalNotes], { type: "text/plain" });
            const modelBlob = new Blob([seeded], { type: "application/yaml" });
            const workspace = await captureWorkspace({
                kind: "files",
                name: "TEST ONLY - synthetic timers",
                files: [
                    {
                        name: "model07.yml",
                        size: seeded.length,
                        type: modelBlob.type,
                        async getBlob() {
                            return modelBlob;
                        },
                    },
                    {
                        name: "Trainer.txt",
                        size: noteBlob.size,
                        type: noteBlob.type,
                        async getBlob() {
                            return noteBlob;
                        },
                    },
                ],
            });
            const file = workspace.entries[0];
            const noteSource = workspace.entries[1];
            if (file?.kind !== "file" || noteSource?.kind !== "file") throw new Error("Missing qualification capture.");
            for (const variant of ["baseline", "edited"]) {
                const rows = variant === "edited" ? after : before;
                const name = variant === "edited" ? "TimerNotes" : "Trainer";
                const notesText = variant === "edited" ? editedNotes : originalNotes.replaceAll("\r\n", "\n");
                const edits =
                    variant === "edited"
                        ? rows.flatMap((row, slot) =>
                              Object.entries(row)
                                  .filter(([key, value]) => key !== "value" && before[slot][key] !== value)
                                  .map(([key, value]) => ({ path: ["timers", slot, key], value })),
                          )
                        : [];
                const bundle = await prepareModelBundle(workspace, file, {
                    profileId: profile.id,
                    name,
                    edits,
                    notes: { sourceId: noteSource.id, text: notesText },
                });
                const zipBytes = new Uint8Array(await bundle.blob.arrayBuffer());
                const members = unzipSync(zipBytes);
                const model = new Uint8Array(await bundle.model.blob.arrayBuffer());
                const notes = members[bundle.notesPath];
                if (
                    Object.keys(members).length !== 2 ||
                    !members["MODELS/model07.yml"] ||
                    !notes ||
                    sha256(members["MODELS/model07.yml"]) !== sha256(model) ||
                    new TextDecoder().decode(notes) !== notesText.replaceAll("\n", "\r\n") ||
                    sha256(notes) !== bundle.notesSha256 ||
                    sha256(zipBytes) !== bundle.sha256
                )
                    throw new Error("The actual bundle failed its exact-member/bytes/digest qualification.");
                const expectedText =
                    (variant === "edited"
                        ? prefix.replace(/(^[ \t]+name: )(?:"Trainer"|Trainer)(\r?)$/m, '$1"TimerNotes"$2')
                        : prefix) + block(rows, eol);
                if (new TextDecoder().decode(model) !== expectedText) {
                    throw new Error(`Name/timer-only byte preservation failed: ${origin}/${variant}`);
                }
                const document = inspectNativeYaml(model, { profileId: profile.id });
                if (document.mode !== "verification-only") throw new Error("Unqualified timer export.");
                const scalars = document.readOnlyScalars(1000);
                if (scalars.length === 1000) throw new Error("Qualification field inventory was truncated.");
                const expected = scalars
                    .filter(({ path }) => fieldRule("model", path))
                    .map(({ path }) => ({ path, value: document.field(path).value }));
                const reexport = `e04-${origin}-${variant}-companion-export.yml`;
                if (compareDirectory) {
                    const returned = inspectNativeYaml(
                        await readReexport(resolve(compareDirectory, reexport), NATIVE_YAML_LIMITS.bytes),
                        { profileId: profile.id },
                    );
                    if (returned.kind !== "model" || returned.mode !== "verification-only")
                        throw new Error(`Unqualified reexport: ${reexport}`);
                    for (const field of expected) {
                        if (JSON.stringify(returned.field(field.path).value) !== JSON.stringify(field.value)) {
                            throw new Error(`Companion changed ${reexport}: ${field.path.join(".")}`);
                        }
                    }
                    for (let slot = 0; slot < 3; slot++) {
                        if (Number(returned.scalarText(["timers", slot, "value"])) !== rows[slot].value) {
                            throw new Error(`Companion changed saved timer runtime: ${reexport}/${slot}`);
                        }
                    }
                    console.log(`Matching-Companion timer/name/runtime comparison passed: ${reexport}`);
                } else {
                    const radio = await fixture(`${origin}/RADIO/radio.yml`);
                    if (inspectNativeYaml(radio, { profileId: profile.id }).mode !== "verification-only")
                        throw new Error("Unqualified test radio context.");
                    const directory = resolve(outputDirectory, origin, variant, "MODELS");
                    await mkdir(directory, { recursive: true });
                    await writeFile(resolve(directory, bundle.model.filename), model);
                    await writeFile(resolve(outputDirectory, origin, variant, bundle.notesPath), notes);
                    await writeFile(resolve(outputDirectory, `${origin}-${variant}.model-notes.zip`), zipBytes);
                    const mtime = new Date(1980, 0, 1, 0, 0, 0);
                    const wrapper = zipSync(
                        {
                            "RADIO/radio.yml": [radio, { level: 0, mtime }],
                            "MODELS/model07.yml": [model, { level: 0, mtime }],
                            // Companion .etx uses lowercase checklist names; the native bundle retains its reviewed path.
                            [`MODELS/${name.toLowerCase()}.txt`]: [notes, { level: 0, mtime }],
                        },
                        { level: 0, mtime },
                    );
                    await writeFile(resolve(outputDirectory, `${origin}-${variant}.TEST-ONLY.etx`), wrapper);
                    records.push({
                        origin,
                        variant,
                        name,
                        timers: rows,
                        notes: notesText,
                        notesPath: bundle.notesPath,
                        modelSha256: sha256(model),
                        notesSha256: sha256(notes),
                        bundleSha256: bundle.sha256,
                        expectedTypedFields: expected,
                        companionReexport: reexport,
                    });
                }
            }
        }
        if (!compareDirectory) {
            await writeFile(
                resolve(outputDirectory, "expected.json"),
                JSON.stringify(
                    {
                        profileId: profile.id,
                        warning:
                            "TEST ONLY. Synthetic calibration/timers. Never deploy to a radio. Native ZIPs are not Companion documents.",
                        records,
                    },
                    null,
                    2,
                ) + "\n",
            );
            console.log(`Created four timer/notes qualification cases in ${outputDirectory}`);
            console.log(
                "Open all four *.TEST-ONLY.etx files in Companion 2.12.4 without warnings; check timers and notes against expected.json.",
            );
            console.log(
                "Reexport each native model outside the repository using the four companionReexport filenames in expected.json.",
            );
        }
        console.log("Human Companion opening/display/notes checks remain required; this is not radio qualification.");
    } finally {
        if (previousReader === undefined) delete globalThis.FileReader;
        else globalThis.FileReader = previousReader;
    }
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
    if (timersNotes) {
        await verifyTimersNotes(server);
    } else {
        const { createModelNameExportBytes } = await server.ssrLoadModule("/src/features/models/modelNameExport.ts");
        const { inspectNativeYaml, NATIVE_YAML_LIMITS } = await server.ssrLoadModule(
            "/src/domain/edgetx/nativeYaml.ts",
        );
        const { fieldRule } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
        const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
        const name = "TenChars10";
        const records = [];
        for (const origin of ["native", "companion"]) {
            const original = await fixture(`${origin}/MODELS/model07.yml`);
            const candidate = createModelNameExportBytes(original, {
                filename: "model07.yml",
                profileId: profile.id,
                name,
            });
            const baseline = inspectNativeYaml(original, { profileId: profile.id });
            const scalars = baseline.readOnlyScalars(1000);
            if (scalars.length === 1000) throw new Error("Verification fixture scalar inventory was truncated.");
            const expected = scalars
                .filter((scalar) => fieldRule("model", scalar.path))
                .map(({ path }) => ({
                    path,
                    value: JSON.stringify(path) === '["header","name"]' ? name : baseline.field(path).value,
                }));
            const reexport = `e03-${origin}-companion-export.yml`;
            if (compareDirectory) {
                const returned = inspectNativeYaml(
                    await readReexport(resolve(compareDirectory, reexport), NATIVE_YAML_LIMITS.bytes),
                    { profileId: profile.id },
                );
                if (returned.kind !== "model" || returned.mode !== "verification-only") {
                    throw new Error(`The matching-Companion reexport is not qualified: ${reexport}`);
                }
                for (const field of expected) {
                    if (JSON.stringify(returned.field(field.path).value) !== JSON.stringify(field.value)) {
                        throw new Error(
                            `Companion reexport ${reexport} did not retain typed field ${field.path.join(".")}.`,
                        );
                    }
                }
                console.log(`Matching-Companion name/typed-field comparison passed: ${reexport}`);
            } else {
                const radio = await fixture(`${origin}/RADIO/radio.yml`);
                const checkedRadio = inspectNativeYaml(radio, { profileId: profile.id });
                if (checkedRadio.kind !== "radio" || checkedRadio.mode !== "verification-only") {
                    throw new Error(`The test-only radio context is not qualified: ${origin}`);
                }
                const directory = resolve(outputDirectory, origin, "MODELS");
                await mkdir(directory, { recursive: true });
                await writeFile(resolve(directory, candidate.filename), candidate.bytes);
                const mtime = new Date(1980, 0, 1, 0, 0, 0);
                const archive = zipSync(
                    {
                        "RADIO/radio.yml": [radio, { level: 0, mtime }],
                        "MODELS/model07.yml": [candidate.bytes, { level: 0, mtime }],
                    },
                    { level: 0, mtime },
                );
                await writeFile(resolve(outputDirectory, `${origin}-name-only.TEST-ONLY.etx`), archive);
                records.push({
                    origin,
                    filename: candidate.filename,
                    expectedName: name,
                    originalSha256: sha256(original),
                    exportedSha256: sha256(candidate.bytes),
                    expectedTypedFields: expected,
                    companionReexport: reexport,
                });
            }
        }
        if (compareDirectory) {
            console.log(
                "This checks the qualified scalar subset only. Companion must also open both test archives without warnings.",
            );
        } else {
            await writeFile(
                resolve(outputDirectory, "expected.json"),
                JSON.stringify(
                    {
                        profileId: profile.id,
                        warning: "TEST ONLY. Synthetic calibration. Never copy these files or archives onto a radio.",
                        rawModelFiles: ["native/MODELS/model07.yml", "companion/MODELS/model07.yml"],
                        records,
                    },
                    null,
                    2,
                ) + "\n",
            );
            console.log(`Created name-only export verification artifacts in ${outputDirectory}`);
            console.log("Open both *.TEST-ONLY.etx files in Companion 2.12.4; check the name is exactly TenChars10.");
            console.log(
                "Reexport each model outside this repository as e03-native-companion-export.yml / e03-companion-companion-export.yml.",
            );
            console.log("Never write these synthetic test artifacts to a radio.");
        }
    }
} finally {
    await server.close();
}
