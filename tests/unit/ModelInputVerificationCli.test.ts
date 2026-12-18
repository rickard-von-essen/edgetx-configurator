// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseDocument } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "test-results/c02-inputs");
const names = [
    "native-inputs-baseline",
    "native-inputs-edited",
    "companion-inputs-baseline",
    "companion-inputs-edited",
];
const files = names.flatMap((name) => [`${name}.yml`, `${name}.etx`]).concat("expected.json");
const fingerprint = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function changed(candidate: Buffer, path: (string | number)[], value: string | undefined) {
    const document = parseDocument(candidate.toString(), { schema: "failsafe", version: "1.2", stringKeys: true });
    if (value === undefined) document.deleteIn(path);
    else document.setIn(path, value);
    return Buffer.from(document.toString());
}
const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, ["scripts/model-input-verification.mjs", ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
    });
    if (result.error) throw result.error;
    return { status: result.status, text: result.stdout + result.stderr };
};
let directory: string;
let privateExports: string;
let candidates: Buffer[];

beforeAll(async () => {
    directory = await realpath(await mkdtemp(resolve(tmpdir(), "edgetx-inputs-comparison-")));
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

describe("bounded explicit Inputs comparison CLI", () => {
    it("accepts only the complete reviewed native normalization as an explicit alternative to strict data", async () => {
        const paths = names.slice(0, 2).map((name) => resolve(privateExports, `${name}-companion-export.yml`));
        try {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index + 2]!);
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/pocket-2.12.4-inputs-paired-corpus-v1/g)).toHaveLength(2);
            expect(result.text.match(/\(strict\)/g)).toHaveLength(2);
            for (const [index, path] of paths.entries())
                expect(fingerprint(await readFile(path))).toBe(fingerprint(candidates[index + 2]!));
        } finally {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index]!);
        }
        const strict = run("--compare", privateExports);
        expect(strict.status, strict.text).toBe(0);
        expect(strict.text.match(/\(strict\)/g)).toHaveLength(4);
    }, 30_000);

    it("rejects partial normalization, changed metadata and changed or omitted Inputs in the paired form", async () => {
        const path = resolve(privateExports, "native-inputs-baseline-companion-export.yml");
        try {
            for (const returned of [
                changed(candidates[0]!, ["header", "bitmap"], ""),
                changed(candidates[2]!, ["header", "bitmap"], "Changed"),
                changed(candidates[2]!, ["mixData", 0, "curve", "value"], "1"),
                changed(candidates[2]!, ["varioData", "centerMax"], "1"),
                changed(candidates[2]!, ["view"], "0"),
                changed(candidates[2]!, ["expoData", 0, "weight"], "74"),
                changed(candidates[2]!, ["expoData", 0, "trimSource"], undefined),
                changed(candidates[2]!, ["unreviewed"], "0"),
            ]) {
                await writeFile(path, returned);
                const result = run("--compare", privateExports);
                expect(result.status).not.toBe(0);
                expect(result.text).toContain("native-inputs-baseline-companion-export.yml");
                expect(result.text).not.toContain("Inputs data comparison passed:");
            }
        } finally {
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);

    it("compares synthetic data without trusting expected.json or rewriting either side", async () => {
        const before = await Promise.all(files.map((file) => readFile(resolve(output, file))));
        try {
            await writeFile(resolve(output, "expected.json"), '{"cases":[],"notAnAuthority":true}\n');
            await writeFile(resolve(privateExports, "unrelated.yml"), "not a named export\n");
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/Inputs data comparison passed:/g)).toHaveLength(4);
            expect(result.text).toContain("Companion origin is UNVERIFIED");
            expect(result.text).toContain("Only supported existing Inputs scalars have offline export ownership");
            expect(result.text).toContain("radio writes and broader ordered-line/curve operations remain blocked");
            expect(await readFile(resolve(output, "expected.json"), "utf8")).toContain("notAnAuthority");
            for (const [index, name] of names.entries())
                expect(fingerprint(await readFile(resolve(privateExports, `${name}-companion-export.yml`)))).toBe(
                    fingerprint(candidates[index]!),
                );
        } finally {
            await writeFile(resolve(output, "expected.json"), before[8]!);
        }
        expect(
            await Promise.all(files.map(async (file) => fingerprint(await readFile(resolve(output, file))))),
        ).toEqual(before.map(fingerprint));
    });

    it("requires an absolute outside-repository directory and rejects symlink aliases", async () => {
        const alias = resolve(directory, "repository-alias");
        await symlink(output, alias, "dir");
        const notDirectory = resolve(directory, "file.yml");
        await writeFile(notDirectory, "not a directory");
        for (const args of [
            ["--compare"],
            ["--compare", "../private-exports"],
            ["--compare", privateExports, "extra"],
            ["--compare", root],
            ["--compare", output],
            ["--compare", alias],
            ["--compare", notDirectory],
        ])
            expect(run(...args).status, args.join(" ")).not.toBe(0);
    }, 30_000);

    it("reports the exact missing case and rejects malformed or mismatched private data without dumping it", async () => {
        const missing = resolve(directory, "missing");
        await mkdir(missing);
        const result = run("--compare", missing);
        expect(result.status).not.toBe(0);
        expect(result.text).toContain("native-inputs-baseline-companion-export.yml");
        expect(result.text).toContain("ENOENT");
        const path = resolve(privateExports, "native-inputs-baseline-companion-export.yml");
        try {
            for (const returned of [
                Buffer.from([0xff]),
                Buffer.from("header: [invalid\n"),
                Buffer.from(candidates[0]!.toString().replace("Trainer", "Private")),
            ]) {
                await writeFile(path, returned);
                const failed = run("--compare", privateExports);
                expect(failed.status).not.toBe(0);
                expect(failed.text).toContain("native-inputs-baseline-companion-export.yml");
                expect(failed.text).not.toContain("Private");
            }
        } finally {
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);

    it("bounds actual reads to 1 MiB and refuses directories and escaping file symlinks", async () => {
        const path = resolve(privateExports, "native-inputs-baseline-companion-export.yml");
        try {
            await writeFile(path, Buffer.alloc(1024 * 1024 + 1, 0x20));
            expect(run("--compare", privateExports).text).toContain("at most 1 MiB");
            await rm(path);
            await mkdir(path);
            expect(run("--compare", privateExports).text).toContain("regular native model");
            await rm(path, { recursive: true });
            for (const target of [
                resolve(output, "native-inputs-baseline.yml"),
                resolve(directory, "outside-private-directory.yml"),
            ]) {
                if (!target.startsWith(output)) await writeFile(target, candidates[0]!);
                await symlink(target, path);
                const failed = run("--compare", privateExports);
                expect(failed.status).not.toBe(0);
                expect(failed.text).toContain("symlink targets must stay inside the private directory");
                await rm(path);
            }
        } finally {
            await rm(path, { recursive: true, force: true });
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);
});
