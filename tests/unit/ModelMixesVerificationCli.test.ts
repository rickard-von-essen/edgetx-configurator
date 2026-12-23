// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { isScalar, parseDocument } from "yaml";
import { compareModelInputQualification } from "../../src/features/models/modelInputQualification";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "test-results/c03-mixes");
const names = ["native", "companion"].flatMap((origin) =>
    ["baseline", "rates-source", "conditions", "multiply", "replace"].map((kind) => `${origin}-mixes-${kind}`),
);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function run(...args: string[]) {
    const result = spawnSync(process.execPath, ["scripts/model-mix-verification.mjs", ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
    });
    if (result.error) throw result.error;
    return { status: result.status, text: result.stdout + result.stderr };
}
function changed(candidate: Buffer, path: (string | number)[], value: string | undefined) {
    const document = parseDocument(candidate.toString(), { schema: "failsafe", version: "1.2", stringKeys: true });
    if (value === undefined) document.deleteIn(path);
    else document.setIn(path, value);
    return Buffer.from(document.toString());
}
let directory: string;
let privateExports: string;
let candidates: Buffer[];
beforeAll(async () => {
    directory = await realpath(await mkdtemp(resolve(tmpdir(), "edgetx-mix-comparison-")));
    privateExports = resolve(directory, "private-exports");
    await mkdir(privateExports);
    const generated = run();
    expect(generated.status, generated.text).toBe(0);
    candidates = await Promise.all(names.map((name) => readFile(resolve(output, `${name}.yml`))));
    for (const [index, name] of names.entries())
        await writeFile(resolve(privateExports, `${name}-companion-export.yml`), candidates[index]!);
}, 30_000);
afterAll(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
});

describe("ten-case test-only Mixes verification tooling", () => {
    it("generates all six fields and both multiplex variants with exact unowned bytes and unchanged radio/archive members", async () => {
        const metadata = JSON.parse(await readFile(resolve(output, "expected.json"), "utf8"));
        expect(metadata.cases).toHaveLength(10);
        expect(metadata.warning).toContain("Never deploy");
        expect(metadata.gate).toContain("remain disabled");
        for (const item of metadata.cases) {
            const original = await readFile(
                resolve(root, `tests/fixtures/pocket-2.12.4/${item.origin}/MODELS/model07.yml`),
            );
            const radio = await readFile(resolve(root, `tests/fixtures/pocket-2.12.4/${item.origin}/RADIO/radio.yml`));
            const bytes = await readFile(resolve(output, `${item.name}.yml`));
            const archive = await readFile(resolve(output, `${item.name}.etx`));
            expect(hash(original)).toBe(item.sourceSha256);
            expect(hash(bytes)).toBe(item.modelSha256);
            expect(hash(archive)).toBe(item.archiveSha256);
            expect(hash(radio)).toBe(item.radioSha256);
            const members = unzipSync(archive);
            expect(Object.keys(members)).toEqual(["RADIO/radio.yml", "MODELS/model07.yml"]);
            expect(Buffer.from(members["RADIO/radio.yml"]!)).toEqual(radio);
            expect(Buffer.from(members["MODELS/model07.yml"]!)).toEqual(bytes);
            const before = parseDocument(original.toString(), { schema: "failsafe", version: "1.2", stringKeys: true });
            const after = parseDocument(bytes.toString(), { schema: "failsafe", version: "1.2", stringKeys: true });
            const patches = item.edits.map(({ path, value }: { path: (string | number)[]; value: string | number }) => {
                expect(after.getIn(path)).toBe(String(value));
                const a = before.getIn(path, true);
                const b = after.getIn(path, true);
                if (!isScalar(a) || !a.range || !isScalar(b) || !b.range) throw new Error("Missing scalar ranges");
                return { start: b.range[0], end: b.range[1], token: original.toString().slice(a.range[0], a.range[1]) };
            });
            let restored = bytes.toString();
            for (const patch of patches.sort((a: { start: number }, b: { start: number }) => b.start - a.start))
                restored = restored.slice(0, patch.start) + patch.token + restored.slice(patch.end);
            expect(Buffer.from(restored)).toEqual(original);
            if (item.kind === "baseline") expect(bytes).toEqual(original);
        }
    });
    it("compares freshly reconstructed complete models without trusting or changing generated output or private files", async () => {
        const path = resolve(output, `${names[0]}.yml`);
        const metadataPath = resolve(output, "expected.json");
        const beforeMetadata = await readFile(metadataPath);
        try {
            await writeFile(path, "not an expectation\n");
            await writeFile(metadataPath, '{"cases":[],"notAnAuthority":true}\n');
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/Mixes data comparison passed:/g)).toHaveLength(10);
            expect(result.text).toContain("Companion origin is UNVERIFIED");
            expect(result.text).toContain("Only complete fingerprint-pinned");
            expect(await readFile(path, "utf8")).toBe("not an expectation\n");
            expect(await readFile(metadataPath, "utf8")).toContain("notAnAuthority");
            for (const [index, name] of names.entries())
                expect(await readFile(resolve(privateExports, `${name}-companion-export.yml`))).toEqual(
                    candidates[index],
                );
        } finally {
            await writeFile(path, candidates[0]!);
            await writeFile(metadataPath, beforeMetadata);
        }
    });
    it("accepts only the complete pinned corresponding Companion form for each native case", async () => {
        const paths = names.slice(0, 5).map((name) => resolve(privateExports, `${name}-companion-export.yml`));
        try {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index + 5]!);
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/pocket-2.12.4-mixes-paired-corpus-v1/g)).toHaveLength(5);
            expect(result.text.match(/\(strict\)/g)).toHaveLength(5);
        } finally {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index]!);
        }
        const companionPath = resolve(privateExports, `${names[6]}-companion-export.yml`);
        try {
            await writeFile(companionPath, candidates[1]!);
            expect(run("--compare", privateExports).status).not.toBe(0);
        } finally {
            await writeFile(companionPath, candidates[6]!);
        }
    });
    it("rejects changed Mixes fields, channel/order/count, partial paired metadata and wrong counterpart cases", async () => {
        const path = resolve(privateExports, `${names[1]}-companion-export.yml`);
        const candidate = candidates[1]!;
        const reordered = parseDocument(candidate.toString(), { schema: "failsafe", version: "1.2", stringKeys: true });
        const first = reordered.getIn(["mixData", 0], true);
        const second = reordered.getIn(["mixData", 1], true);
        reordered.setIn(["mixData", 0], second);
        reordered.setIn(["mixData", 1], first);
        try {
            for (const bytes of [
                changed(candidate, ["mixData", 0, "srcRaw"], "I1"),
                changed(candidate, ["mixData", 0, "weight"], "76"),
                changed(candidate, ["mixData", 0, "offset"], "-11"),
                changed(candidate, ["mixData", 0, "swtch"], "SB0"),
                changed(candidate, ["mixData", 0, "flightModes"], "100000001"),
                changed(candidate, ["mixData", 0, "mltpx"], "REPL"),
                changed(candidate, ["mixData", 0, "destCh"], "1"),
                changed(candidate, ["mixData", 0, "delayUp"], "1"),
                changed(candidate, ["mixData", 0, "weight"], undefined),
                changed(candidate, ["mixData", 3], undefined),
                changed(candidate, ["header", "name"], "Changed"),
                changed(candidate, ["expoData", 0, "weight"], "75"),
                Buffer.from(reordered.toString()),
                changed(candidate, ["header", "bitmap"], ""),
                changed(candidate, ["swashR", "type"], "TYPE_NONE"),
                changed(candidates[6]!, ["mixData", 0, "weight"], "76"),
                changed(candidates[6]!, ["mixData", 0, "curve", "value"], "1"),
                changed(candidates[6]!, ["varioData", "min"], "1"),
                candidates[7]!,
            ]) {
                expect(() => compareModelInputQualification(candidate, bytes)).toThrow();
                expect(() => compareModelInputQualification(candidates[6]!, bytes)).toThrow();
            }
            await writeFile(path, changed(candidates[6]!, ["mixData", 0, "weight"], "76"));
            const result = run("--compare", privateExports);
            expect(result.status, result.text).not.toBe(0);
            expect(result.text).toContain("native-mixes-rates-source-companion-export.yml");
        } finally {
            await writeFile(path, candidate);
        }
    }, 30_000);
    it("requires explicit outside-repository directories and contained regular bounded named model files", async () => {
        expect(run("--compare", "relative").status).not.toBe(0);
        expect(run("--compare", privateExports, "extra").status).not.toBe(0);
        expect(run("--compare", root).text).toContain("outside the repository");
        const path = resolve(privateExports, `${names[0]}-companion-export.yml`);
        try {
            await rm(path);
            expect(run("--compare", privateExports).text).toContain("File read failed");
            await symlink(resolve(root, "tests/fixtures/pocket-2.12.4/native/MODELS/model07.yml"), path);
            expect(run("--compare", privateExports).text).toContain("symlink targets must stay inside");
            await rm(path);
            await writeFile(path, Buffer.alloc(1024 * 1024 + 1));
            expect(run("--compare", privateExports).text).toContain("at most 1 MiB");
            await rm(path);
            await mkdir(path);
            expect(run("--compare", privateExports).text).toContain("regular native model");
        } finally {
            await rm(path, { recursive: true, force: true });
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);
});
