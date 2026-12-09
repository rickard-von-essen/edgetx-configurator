import { createHash } from "node:crypto";
import { mkdir, open, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { zipSync } from "fflate";

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const outputDirectory = resolve(root, "test-results/e03-model-name");
const args = process.argv.slice(2);
const compare = args[0] === "--compare" ? args[1] : undefined;
if ((args.length && !compare) || (compare && args.length !== 2)) {
    throw new Error("Usage: npm run model:export:fixtures OR npm run model:export:compare -- /path/to/private-exports");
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

const server = await createServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [], entries: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
});
try {
    const { createModelNameExportBytes } = await server.ssrLoadModule("/src/features/models/modelNameExport.ts");
    const { inspectNativeYaml, NATIVE_YAML_LIMITS } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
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
} finally {
    await server.close();
}
