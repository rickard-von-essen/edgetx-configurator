// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { parseDocument } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "test-results/c02-input-insertions");
const names = ["native", "companion"].flatMap((origin) =>
    ["baseline", "first-channel", "last-channel", "restored"].map((kind) => `${origin}-insertions-${kind}`),
);
const files = names.flatMap((name) => [`${name}.yml`, `${name}.etx`]).concat("expected.json");
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function run(...args: string[]) {
    const result = spawnSync(process.execPath, ["scripts/model-input-insertion-verification.mjs", ...args], {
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
    directory = await realpath(await mkdtemp(resolve(tmpdir(), "edgetx-insertion-comparison-")));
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
it("generates eight RAM-only default insertion cases retaining other model data and radio ZIP bytes", async () => {
    const metadata = JSON.parse(await readFile(resolve(output, "expected.json"), "utf8"));
    expect(metadata.cases).toHaveLength(8);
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
        const before = parseDocument(original.toString(), { schema: "failsafe", stringKeys: true }).toJS();
        const after = parseDocument(bytes.toString(), { schema: "failsafe", stringKeys: true }).toJS();
        if (item.kind === "baseline" || item.kind === "restored") {
            expect(bytes).toEqual(original);
        } else {
            const index = item.kind === "first-channel" ? 1 : 4;
            expect(after.expoData).toHaveLength(5);
            const inserted = after.expoData.splice(index, 1)[0];
            expect(inserted).toMatchObject({
                mode: "3",
                chn: item.kind === "first-channel" ? "0" : "3",
                srcRaw: item.kind === "first-channel" ? "Ele" : "Ail",
                weight: "100",
                offset: "0",
                scale: "0",
                swtch: "NONE",
                flightModes: "000000000",
                trimSource: "0",
                curve: { type: "0", value: "0" },
                name: "",
            });
            expect(after).toEqual(before);
        }
        expect(item.actualCompanionReexportRequired).toBe(`${item.name}-companion-export.yml`);
    }
}, 30_000);

describe("preparatory eight-case Inputs insertion comparator", () => {
    it("builds strict expectations independently of generated files and leaves both sides unchanged", async () => {
        const before = await Promise.all(files.map((file) => readFile(resolve(output, file))));
        try {
            await writeFile(resolve(output, "expected.json"), '{"cases":[],"notAnAuthority":true}\n');
            await writeFile(resolve(output, `${names[0]}.yml`), "not an expectation\n");
            await writeFile(resolve(privateExports, "unrelated.yml"), "not an export\n");
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/Inputs insertion data comparison passed:/g)).toHaveLength(8);
            expect(result.text.match(/\(strict\)/g)).toHaveLength(8);
            expect(result.text).toContain("Companion origin is UNVERIFIED");
            expect(result.text).toContain("Insertion output/collection");
            expect(result.text).toContain("source/radio writes remain blocked");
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
    it("accepts only complete pinned corresponding Companion forms for the four native insertion cases", async () => {
        const paths = names.slice(0, 4).map((name) => resolve(privateExports, `${name}-companion-export.yml`));
        try {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index + 4]!);
            const result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/pocket-2.12.4-input-insertions-paired-corpus-v1/g)).toHaveLength(4);
            expect(result.text.match(/\(strict\)/g)).toHaveLength(4);
        } finally {
            for (const [index, path] of paths.entries()) await writeFile(path, candidates[index]!);
        }
        const path = resolve(privateExports, `${names[5]}-companion-export.yml`);
        try {
            await writeFile(path, candidates[1]!);
            expect(run("--compare", privateExports).status).not.toBe(0);
        } finally {
            await writeFile(path, candidates[5]!);
        }
    }, 30_000);
    it("rejects new/retained line changes, missing defaults, sequence order and partial paired metadata", async () => {
        const path = resolve(privateExports, "native-insertions-first-channel-companion-export.yml");
        const index = names.indexOf("native-insertions-first-channel");
        const reordered = parseDocument(candidates[index]!.toString(), { schema: "failsafe", stringKeys: true });
        const first = reordered.getIn(["expoData", 0], true);
        const second = reordered.getIn(["expoData", 1], true);
        reordered.setIn(["expoData", 0], second);
        reordered.setIn(["expoData", 1], first);
        try {
            for (const candidate of [
                changed(candidates[index]!, ["expoData", 1, "mode"], "1"),
                changed(candidates[index]!, ["expoData", 1, "chn"], "1"),
                changed(candidates[index]!, ["expoData", 1, "srcRaw"], "Ail"),
                changed(candidates[index]!, ["expoData", 1, "weight"], "99"),
                changed(candidates[index]!, ["expoData", 1, "offset"], "1"),
                changed(candidates[index]!, ["expoData", 1, "curve", "type"], "1"),
                changed(candidates[index]!, ["expoData", 1, "curve", "value"], "1"),
                changed(candidates[index]!, ["expoData", 1, "trimSource"], "1"),
                changed(candidates[index]!, ["expoData", 1, "name"], undefined),
                changed(candidates[index]!, ["expoData", 1, "flightModes"], "001000000"),
                changed(candidates[index]!, ["expoData", 1], undefined),
                changed(candidates[index]!, ["expoData", 0, "srcRaw"], "Thr"),
                Buffer.from(reordered.toString()),
                changed(candidates[index]!, ["inputNames", "0", "val"], "Changed"),
                changed(candidates[index]!, ["header", "bitmap"], ""),
                changed(candidates[index + 4]!, ["header", "bitmap"], undefined),
                changed(candidates[index + 4]!, ["varioData", "centerMax"], "1"),
                changed(candidates[index + 4]!, ["unreviewed"], "0"),
            ]) {
                await writeFile(path, candidate);
                const result = run("--compare", privateExports);
                expect(result.status).not.toBe(0);
                expect(result.text).toContain("native-insertions-first-channel-companion-export.yml");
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
            expect(run("--compare", privateExports).text).toContain("symlink targets must stay inside");
        } finally {
            await rm(path, { force: true });
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);
    it("requires all eight bounded regular exports without leaking malformed/private values", async () => {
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
                changed(candidates[0]!, ["header", "name"], "Private"),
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
