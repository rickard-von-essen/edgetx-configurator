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
const output = resolve(root, "test-results/c02-input-channels");
const names = ["native", "companion"].flatMap((origin) =>
    ["baseline", "duplicate", "moved", "restored"].map((kind) => `${origin}-channels-${kind}`),
);
const files = names.flatMap((name) => [`${name}.yml`, `${name}.etx`]).concat("expected.json");
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function changed(candidate: Buffer, path: (string | number)[], value: string | undefined) {
    const document = parseDocument(candidate.toString(), { schema: "failsafe", version: "1.2", stringKeys: true });
    if (value === undefined) document.deleteIn(path);
    else document.setIn(path, value);
    return Buffer.from(document.toString());
}
function run(...args: string[]) {
    const result = spawnSync(process.execPath, ["scripts/model-input-channel-verification.mjs", ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
    });
    if (result.error) throw result.error;
    return { status: result.status, text: result.stdout + result.stderr };
}
let directory: string;
let privateExports: string;
let candidates: Buffer[];
beforeAll(async () => {
    directory = await realpath(await mkdtemp(resolve(tmpdir(), "edgetx-channel-comparison-")));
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

describe("bounded eight-case Inputs channel comparison CLI", () => {
    it("builds strict expectations independently of generated files and leaves both sides unchanged", async () => {
        const before = await Promise.all(files.map((file) => readFile(resolve(output, file))));
        try {
            await writeFile(resolve(output, "expected.json"), '{"cases":[],"notAnAuthority":true}\n');
            await writeFile(resolve(output, `${names[0]}.yml`), "not an expectation\n");
            await writeFile(resolve(privateExports, "unrelated.yml"), "not an export\n");
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/Inputs channel data comparison passed:/g)).toHaveLength(8);
            expect(result.text.match(/\(strict\)/g)).toHaveLength(8);
            expect(result.text).toContain("Companion origin is UNVERIFIED");
            expect(result.text).toContain(
                "Only separately reviewed source-bound captured-line/channel plans have offline/RAM collection ownership",
            );
            expect(result.text).toContain("broader edits and source/radio writes remain blocked");
            expect(await readFile(resolve(output, "expected.json"), "utf8")).toContain("notAnAuthority");
            expect(await readFile(resolve(output, `${names[0]}.yml`), "utf8")).toBe("not an expectation\n");
            for (const [index, name] of names.entries())
                expect(hash(await readFile(resolve(privateExports, `${name}-companion-export.yml`)))).toBe(
                    hash(candidates[index]!),
                );
        } finally {
            await writeFile(resolve(output, "expected.json"), before[16]!);
            await writeFile(resolve(output, `${names[0]}.yml`), before[0]!);
        }
        expect(await Promise.all(files.map(async (file) => hash(await readFile(resolve(output, file)))))).toEqual(
            before.map(hash),
        );
    });

    it("accepts only the complete pinned corresponding Companion forms for the four native cases", async () => {
        const paths = names.slice(0, 4).map((name) => resolve(privateExports, `${name}-companion-export.yml`));
        try {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index + 4]!);
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/pocket-2.12.4-input-channels-paired-corpus-v1/g)).toHaveLength(4);
            expect(result.text.match(/\(strict\)/g)).toHaveLength(4);
            for (const [index, path] of paths.entries())
                expect(hash(await readFile(path))).toBe(hash(candidates[index + 4]!));
        } finally {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index]!);
        }
        const companionPath = resolve(privateExports, `${names[6]}-companion-export.yml`);
        try {
            await writeFile(companionPath, candidates[2]!);
            expect(run("--compare", privateExports).status).not.toBe(0);
        } finally {
            await writeFile(companionPath, candidates[6]!);
        }
    }, 30_000);

    it("rejects channel changes, target-group reordering, dropped lines, conditions and partial metadata", async () => {
        const path = resolve(privateExports, "native-channels-moved-companion-export.yml");
        const index = names.indexOf("native-channels-moved");
        try {
            const reordered = parseDocument(candidates[index]!.toString(), { schema: "failsafe", stringKeys: true });
            const first = reordered.getIn(["expoData", 1], true);
            const second = reordered.getIn(["expoData", 2], true);
            reordered.setIn(["expoData", 1], second);
            reordered.setIn(["expoData", 2], first);
            for (const candidate of [
                changed(candidates[index]!, ["expoData", 2, "chn"], "2"),
                Buffer.from(reordered.toString()),
                changed(candidates[index]!, ["expoData", 2], undefined),
                changed(candidates[index]!, ["expoData", 2, "srcRaw"], "Ele"),
                changed(candidates[index]!, ["expoData", 2, "weight"], "75"),
                changed(candidates[index]!, ["expoData", 2, "swtch"], "SB0"),
                changed(candidates[index]!, ["expoData", 2, "flightModes"], "001000000"),
                changed(candidates[index]!, ["expoData", 2, "trimSource"], undefined),
                changed(candidates[index]!, ["header", "bitmap"], ""),
                changed(candidates[index + 4]!, ["varioData", "centerMax"], "1"),
                changed(candidates[index + 4]!, ["unreviewed"], "0"),
            ]) {
                await writeFile(path, candidate);
                const result = run("--compare", privateExports);
                expect(result.status).not.toBe(0);
                expect(result.text).toContain("native-channels-moved-companion-export.yml");
                expect(result.text).not.toContain("DATA COMPARISON ONLY.");
            }
        } finally {
            await writeFile(path, candidates[index]!);
        }
    }, 30_000);

    it("requires an absolute outside-repository directory and rejects escaping aliases", async () => {
        const alias = resolve(directory, "repository-alias");
        await symlink(output, alias, "dir");
        const file = resolve(directory, "not-a-directory.yml");
        await writeFile(file, "not a directory");
        for (const args of [
            ["--compare"],
            ["--compare", "../private-exports"],
            ["--compare", privateExports, "extra"],
            ["--compare", root],
            ["--compare", output],
            ["--compare", alias],
            ["--compare", file],
        ])
            expect(run(...args).status, args.join(" ")).not.toBe(0);
        const path = resolve(privateExports, `${names[0]}-companion-export.yml`);
        try {
            await rm(path);
            await symlink(resolve(output, `${names[0]}.yml`), path);
            expect(run("--compare", privateExports).text).toContain(
                "symlink targets must stay inside the private directory",
            );
        } finally {
            await rm(path, { force: true });
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);

    it("requires all eight regular bounded exports without disclosing malformed or private values", async () => {
        const last = resolve(privateExports, `${names[7]}-companion-export.yml`);
        await rm(last);
        try {
            const result = run("--compare", privateExports);
            expect(result.status).not.toBe(0);
            expect(result.text).toContain(`${names[7]}-companion-export.yml`);
            expect(result.text).toContain("ENOENT");
            expect(result.text).not.toContain("DATA COMPARISON ONLY.");
        } finally {
            await writeFile(last, candidates[7]!);
        }
        const path = resolve(privateExports, `${names[0]}-companion-export.yml`);
        try {
            for (const bytes of [
                Buffer.alloc(1024 * 1024 + 1),
                Buffer.from([0xff]),
                Buffer.from("header: [invalid\n"),
                Buffer.from(candidates[0]!.toString().replace("Trainer", "Private")),
            ]) {
                await writeFile(path, bytes);
                const result = run("--compare", privateExports);
                expect(result.status).not.toBe(0);
                expect(result.text).toContain(`${names[0]}-companion-export.yml`);
                expect(result.text).not.toContain("Private");
            }
            await rm(path);
            await mkdir(path);
            expect(run("--compare", privateExports).text).toContain("regular native model");
        } finally {
            await rm(path, { recursive: true, force: true });
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);
});
