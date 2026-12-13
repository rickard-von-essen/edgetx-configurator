import { createHash } from "node:crypto";
import { mkdir, open, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { unzipSync, zipSync } from "fflate";

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const outputDirectory = resolve(root, "test-results/e05-companion-etx");
const args = process.argv.slice(2);
if (args.length && (args[0] !== "--compare" || args.length !== 2))
    throw new Error("Use companion:fixtures or companion:compare -- /absolute/path/to/private-reexports.");
let compareDirectory;
if (args.length) {
    if (!isAbsolute(args[1])) throw new Error("Use an absolute path to the private Companion reexport directory.");
    compareDirectory = await realpath(args[1]);
    const location = relative(root, compareDirectory);
    if (!location || (!isAbsolute(location) && location !== ".." && !location.startsWith(`..${sep}`)))
        throw new Error("Actual matching-Companion reexports must remain outside the repository.");
}
const manifest = JSON.parse(await readFile(resolve(corpus, "manifest.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const original = new Uint8Array(await readFile(resolve(corpus, "companion/pocket.etx")));
const record = manifest.files.find((entry) => entry.path === "companion/pocket.etx");
if (!record || original.length !== record.size || sha256(original) !== record.sha256)
    throw new Error("Reviewed native ETX fixture fingerprint mismatch.");

async function readReexport(filename, maximum) {
    const handle = await open(resolve(compareDirectory, filename), "r");
    try {
        const before = await handle.stat();
        if (!before.isFile() || before.size > maximum)
            throw new Error(`Reexport must be a regular bounded ETX file: ${filename}.`);
        const buffer = Buffer.alloc(before.size + 1);
        let size = 0;
        while (size < buffer.length) {
            const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
            if (!bytesRead) break;
            size += bytesRead;
        }
        const after = await handle.stat();
        if (size !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
            throw new Error(`Reexport changed while reading; keep it unchanged and retry: ${filename}.`);
        return buffer.subarray(0, size);
    } finally {
        await handle.close();
    }
}

const previousReader = globalThis.FileReader;
// Test-only adapter for Node-owned Blobs; the production FileReader path is unchanged.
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
    const { openEtxDocument, prepareEtxExport, qualifyEtx } = await server.ssrLoadModule(
        "/src/features/companion/document.ts",
    );
    const { ETX_LIMITS } = await server.ssrLoadModule("/src/features/companion/zip.ts");
    const { inspectNativeYaml } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
    const { fieldRule } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
    const { inspectNotesText } = await server.ssrLoadModule("/src/features/models/notesDraft.ts");
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const records = [];
    const baseline = unzipSync(original);
    const originalModel = baseline["MODELS/model07.yml"];
    if (!originalModel || Object.keys(baseline).length !== 2 || !baseline["RADIO/radio.yml"])
        throw new Error("Unexpected reviewed native ETX fixture membership.");
    const modelText = new TextDecoder().decode(originalModel);
    const eol = modelText.includes("\r\n") ? "\r\n" : "\n";
    const timerBlock = [
        "timers:",
        "  0:",
        "    name: T01",
        "    mode: OFF",
        "    start: 120",
        "    value: -7",
        "",
    ].join(eol);
    const seededText = modelText + (modelText.endsWith("\n") ? "" : eol) + timerBlock;
    const editedText = seededText
        .replace(/(^[ \t]+name: )(?:"Trainer"|Trainer)(\r?)$/m, '$1"ETX Edit"$2')
        .replace(/(^[ \t]+name: )T01(\r?)$/m, '$1"A01"$2')
        .replace(/(^[ \t]+mode: )OFF(\r?)$/m, '$1"START"$2')
        .replace(/(^[ \t]+start: )120(\r?)$/m, (_match, prefix, ending) => `${prefix}240${ending}`);
    const editedNotes = "After flight\nCheck controls\n";
    const mtime = new Date(1980, 0, 1, 0, 0, 0);
    for (const compression of ["stored", "deflated"]) {
        for (const variant of ["noop", "edited"]) {
            const id = `${compression}-${variant}`;
            const filename = `e05-${id}.TEST-ONLY.etx`;
            const inputMembers =
                variant === "noop"
                    ? baseline
                    : {
                          ...baseline,
                          "MODELS/model07.yml": new TextEncoder().encode(seededText),
                          "MODELS/trainer.txt": new TextEncoder().encode("Before flight\r\nCheck controls\r\n"),
                          "OPAQUE/test.bin": new Uint8Array([0, 255, 128, 1]),
                          "EMPTY/": new Uint8Array(),
                      };
            const level = compression === "stored" ? 0 : 6;
            const input = id === "stored-noop" ? original : zipSync(inputMembers, { level, mtime });
            const workspace = await openEtxDocument(new Blob([input]), filename);
            const file = workspace.entries.find((entry) => entry.path === "MODELS/model07.yml");
            const noteSource = workspace.entries.find((entry) => entry.path === "MODELS/trainer.txt");
            if (file?.kind !== "file") throw new Error("Missing qualification model.");
            const output = await prepareEtxExport(workspace, file, {
                profileId: profile.id,
                name: variant === "edited" ? "ETX Edit" : "Trainer",
                edits:
                    variant === "edited"
                        ? [
                              { path: ["timers", 0, "name"], value: "A01" },
                              { path: ["timers", 0, "mode"], value: "START" },
                              { path: ["timers", 0, "start"], value: 240 },
                          ]
                        : [],
                notes: variant === "edited" ? { sourceId: noteSource.id, text: editedNotes } : undefined,
            });
            const zipBytes = new Uint8Array(await output.blob.arrayBuffer());
            const members = unzipSync(zipBytes);
            const expectedPaths = [
                ...Object.keys(inputMembers),
                ...(variant === "edited" ? ["MODELS/etx_edit.txt"] : []),
            ];
            if (
                JSON.stringify(Object.keys(members)) !== JSON.stringify(expectedPaths) ||
                sha256(zipBytes) !== output.sha256 ||
                sha256(input) !== output.originalSha256
            )
                throw new Error(`Native ETX inventory/digest verification failed: ${id}.`);
            for (const [path, bytes] of Object.entries(inputMembers)) {
                if (variant === "edited" && path === "MODELS/model07.yml") continue;
                if (sha256(members[path]) !== sha256(bytes))
                    throw new Error(`Unedited native ETX member bytes changed: ${id}/${path}.`);
            }
            if (variant === "noop" && (!output.noOp || sha256(zipBytes) !== sha256(input)))
                throw new Error(`Whole-archive no-op preservation failed: ${id}.`);
            if (
                variant === "edited" &&
                (output.noOp ||
                    new TextDecoder().decode(members["MODELS/model07.yml"]) !== editedText ||
                    new TextDecoder().decode(members["MODELS/etx_edit.txt"]) !== editedNotes.replaceAll("\n", "\r\n"))
            )
                throw new Error(`Native ETX model/timer/notes byte verification failed: ${id}.`);
            const document = inspectNativeYaml(members["MODELS/model07.yml"], { profileId: profile.id });
            if (document.mode !== "verification-only") throw new Error(`Unqualified model output: ${id}.`);
            const scalars = document.readOnlyScalars(1000);
            if (scalars.length === 1000) throw new Error("Qualification scalar inventory was truncated.");
            const fields = scalars
                .filter(({ path }) => fieldRule("model", path))
                .map(({ path }) => ({ path, value: document.field(path).value }));
            const reexport = `e05-${id}-companion-export.etx`;
            if (compareDirectory) {
                const returned = await openEtxDocument(
                    new Blob([await readReexport(reexport, ETX_LIMITS.archiveBytes)]),
                    reexport,
                );
                const issues = await qualifyEtx(returned, profile.id);
                if (issues.length)
                    throw new Error(`Unqualified actual Companion reexport ${reexport}: ${issues.join(" ")}`);
                const returnedModel = returned.entries.find((entry) => entry.path === file.path);
                if (returnedModel?.kind !== "file")
                    throw new Error(`Companion changed the model filename/index: ${reexport}.`);
                const checked = inspectNativeYaml(new Uint8Array(await returnedModel.data.arrayBuffer()), {
                    profileId: profile.id,
                });
                for (const field of fields) {
                    if (JSON.stringify(checked.field(field.path).value) !== JSON.stringify(field.value))
                        throw new Error(`Actual Companion reexport changed ${reexport}: ${field.path.join(".")}.`);
                }
                if (variant === "edited") {
                    if (Number(checked.scalarText(["timers", 0, "value"])) !== -7)
                        throw new Error(`Companion changed saved timer runtime: ${reexport}.`);
                    const notes = returned.entries.find((entry) => entry.path === "MODELS/etx_edit.txt");
                    if (
                        notes?.kind !== "file" ||
                        inspectNotesText(new Uint8Array(await notes.data.arrayBuffer())).text !== editedNotes
                    )
                        throw new Error(`Companion changed reviewed notes: ${reexport}.`);
                }
                console.log(`Actual Companion archive/model/timer/notes comparison passed: ${reexport}`);
            } else {
                await mkdir(outputDirectory, { recursive: true });
                await writeFile(resolve(outputDirectory, filename), zipBytes);
                records.push({
                    id,
                    filename,
                    companionReexport: reexport,
                    name: document.scalarText(["header", "name"]),
                    timer: variant === "edited" ? { name: "A01", mode: "START", start: 240, savedRuntime: -7 } : null,
                    notesPath: variant === "edited" ? "MODELS/etx_edit.txt" : null,
                    notesText: variant === "edited" ? editedNotes : null,
                    inputSha256: output.originalSha256,
                    outputSha256: output.sha256,
                    noOp: output.noOp,
                    memberPaths: expectedPaths,
                    expectedTypedFields: fields,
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
                        "TEST ONLY. Synthetic calibration/timers; never deploy to a radio. Deflated and edited inputs are test-only derivatives of the fingerprinted native ETX fixture.",
                    records,
                },
                null,
                2,
            ) + "\n",
        );
        console.log(`Generated four actual E05 export cases in ${outputDirectory}`);
        console.log(
            "In Companion 2.12.4 with Pocket ELRS context, open all four *.TEST-ONLY.etx without warnings and check model names, timer and notes against expected.json.",
        );
        console.log(
            "Save As each full document outside the repository using its companionReexport filename. Then run companion:compare with that directory.",
        );
    }
    console.log(
        "Human opening/display confirmation is still required. Companion's own asset removal/normalization is not the app's unedited-member byte-preservation proof.",
    );
} finally {
    await server.close();
    if (previousReader === undefined) delete globalThis.FileReader;
    else globalThis.FileReader = previousReader;
}
