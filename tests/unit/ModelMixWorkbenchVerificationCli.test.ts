// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { parseDocument } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "test-results/c03-mixes-workbench");
const kinds = [
    "baseline",
    "trim-no",
    "timing-coarse",
    "timing-fine",
    "duplicate",
    "order-add-mul-repl",
    "order-add-repl-mul",
    "boundary-up",
    "boundary-down",
    "copy-last",
    "move-last",
    "delete-line",
    "delete-all",
];
const names = ["native", "companion"].flatMap((origin) => kinds.map((kind) => `${origin}-mix-workbench-${kind}`));
const parse = (bytes: Buffer) =>
    parseDocument(bytes.toString("utf8"), { schema: "failsafe", version: "1.2", stringKeys: true });
function run(...args: string[]) {
    const result = spawnSync(process.execPath, ["scripts/model-mix-workbench-verification.mjs", ...args], {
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
    directory = await realpath(await mkdtemp(resolve(tmpdir(), "edgetx-mix-workbench-")));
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
describe("remaining Mixes test-only qualification tooling", () => {
    it("generates full independent oracles for timing, trim, ordered multiplex, copying, movement and empty deletion", async () => {
        const metadata = JSON.parse(await readFile(resolve(output, "expected.json"), "utf8"));
        expect(metadata.cases).toHaveLength(26);
        expect(metadata.warning).toContain("Never deploy");
        expect(metadata.gate).toContain("No source/radio writes");
        for (const [index, name] of names.entries()) {
            const item = metadata.cases[index];
            expect(parse(candidates[index]!).toJSON().mixData).toEqual(item.expectedMixes);
            expect(item.sourceBoundLines).toHaveLength(item.expectedMixes.length);
            const members = unzipSync(await readFile(resolve(output, `${name}.etx`)));
            expect(Object.keys(members)).toEqual(["RADIO/radio.yml", "MODELS/model07.yml"]);
            expect(Buffer.from(members["MODELS/model07.yml"]!)).toEqual(candidates[index]);
            expect(Buffer.from(members["RADIO/radio.yml"]!)).toEqual(
                await readFile(resolve(root, `tests/fixtures/pocket-2.12.4/${item.origin}/RADIO/radio.yml`)),
            );
        }
        const mixes = (kind: string) => parse(candidates[kinds.indexOf(kind)]!).toJSON().mixData;
        expect(
            mixes("order-add-mul-repl")
                .slice(0, 3)
                .map((line: { mltpx: string }) => line.mltpx),
        ).toEqual(["ADD", "MUL", "REPL"]);
        expect(
            mixes("order-add-repl-mul")
                .slice(0, 3)
                .map((line: { mltpx: string }) => line.mltpx),
        ).toEqual(["ADD", "REPL", "MUL"]);
        expect(mixes("timing-fine")[0]).toMatchObject({
            delayPrec: "1",
            delayUp: "250",
            delayDown: "1",
            speedPrec: "1",
        });
        expect(mixes("delete-all")).toEqual([]);
    });
    it("reconstructs expectations without trusting generated output and admits only exact complete pinned counterparts", async () => {
        const path = resolve(output, "expected.json");
        const before = await readFile(path);
        try {
            await writeFile(path, '{"notAnAuthority":true}\n');
            let result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/Mixes workbench data comparison passed:/g)).toHaveLength(26);
            expect(result.text).toContain("Companion origin is UNVERIFIED");
            for (let index = 0; index < kinds.length; index++)
                await writeFile(
                    resolve(privateExports, `${names[index]}-companion-export.yml`),
                    candidates[index + kinds.length]!,
                );
            result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/pinned-fixture-counterparts-v1/g)).toHaveLength(13);
            expect(await readFile(path, "utf8")).toContain("notAnAuthority");
        } finally {
            await writeFile(path, before);
            for (let index = 0; index < kinds.length; index++)
                await writeFile(resolve(privateExports, `${names[index]}-companion-export.yml`), candidates[index]!);
        }
    }, 30_000);
    it("rejects changed timing, trim, order, count, channels and unrelated data rather than ignoring differences", async () => {
        const index = kinds.indexOf("order-add-mul-repl");
        const path = resolve(privateExports, `${names[index]}-companion-export.yml`);
        try {
            for (const [fieldPath, value] of [
                [["mixData", 0, "carryTrim"], "1"],
                [["mixData", 0, "delayPrec"], "1"],
                [["mixData", 0, "delayUp"], "1"],
                [["mixData", 0, "speedDown"], "1"],
                [["mixData", 1, "destCh"], "1"],
                [["mixData", 1, "mltpx"], "REPL"],
                [["mixData", 2], undefined],
                [["header", "name"], "Changed"],
                [["header", "bitmap"], ""],
                [["expoData", 0, "weight"], "75"],
            ] as const) {
                const document = parse(candidates[index]!);
                if (value === undefined) document.deleteIn(fieldPath);
                else document.setIn(fieldPath, value);
                await writeFile(path, document.toString());
                const result = run("--compare", privateExports);
                expect(result.status, result.text).not.toBe(0);
                expect(result.text).toContain(`${names[index]}-companion-export.yml`);
            }
        } finally {
            await writeFile(path, candidates[index]!);
        }
    }, 30_000);
    it("admits only delete-all empty collection omission and rejects unrelated changes or missing nonempty collections", async () => {
        const indexes = [kinds.indexOf("delete-all"), kinds.length + kinds.indexOf("delete-all")];
        const paths = indexes.map((index) => resolve(privateExports, `${names[index]}-companion-export.yml`));
        try {
            for (const [position, index] of indexes.entries()) {
                const document = parse(candidates[index]!);
                document.delete("mixData");
                await writeFile(paths[position]!, document.toString());
            }
            let result = run("--compare", privateExports);
            expect(result.status, result.text).toBe(0);
            expect(result.text.match(/empty-mixData-omission-v1/g)).toHaveLength(2);
            const modified = parse(candidates[indexes[1]!]!);
            modified.delete("mixData");
            modified.setIn(["header", "name"], "Changed");
            await writeFile(paths[1]!, modified.toString());
            result = run("--compare", privateExports);
            expect(result.status, result.text).not.toBe(0);
        } finally {
            for (const [position, index] of indexes.entries()) await writeFile(paths[position]!, candidates[index]!);
        }
        const path = resolve(privateExports, `${names[0]}-companion-export.yml`);
        try {
            const document = parse(candidates[0]!);
            document.delete("mixData");
            await writeFile(path, document.toString());
            expect(run("--compare", privateExports).status).not.toBe(0);
        } finally {
            await writeFile(path, candidates[0]!);
        }
    }, 30_000);
    it("requires explicit private directory input and every bounded named model file", async () => {
        expect(run("--compare", "relative").status).not.toBe(0);
        expect(run("--compare", privateExports, "extra").status).not.toBe(0);
        expect(run("--compare", root).text).toContain("outside the repository");
        const path = resolve(privateExports, `${names[0]}-companion-export.yml`);
        try {
            await rm(path);
            expect(run("--compare", privateExports).text).toContain("File read failed");
            await writeFile(path, Buffer.alloc(1024 * 1024 + 1));
            expect(run("--compare", privateExports).text).toContain("at most 1 MiB");
        } finally {
            await writeFile(path, candidates[0]!);
        }
    });
});
