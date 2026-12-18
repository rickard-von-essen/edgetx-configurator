// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { unzipSync } from "fflate";
import { parseDocument } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
it("generates eight test-only exact curve pairs with unchanged other model data and radio ZIP members", async () => {
    const result = spawnSync(process.execPath, ["scripts/model-input-curve-verification.mjs"], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
    });
    if (result.error) throw result.error;
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const output = resolve(root, "test-results/c02-input-curves");
    const metadata = JSON.parse(await readFile(resolve(output, "expected.json"), "utf8"));
    expect(metadata.cases).toHaveLength(8);
    expect(metadata.warning).toContain("Never deploy");
    expect(metadata.gate).toContain("collection commits");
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
        const before = parseDocument(original.toString(), { schema: "failsafe", stringKeys: true });
        const after = parseDocument(bytes.toString(), { schema: "failsafe", stringKeys: true });
        expect(after.getIn(["expoData", 0, "curve", "type"])).toBe(String(item.pair.type));
        expect(after.getIn(["expoData", 0, "curve", "value"])).toBe(String(item.pair.value));
        for (const field of ["type", "value"])
            after.setIn(["expoData", 0, "curve", field], before.getIn(["expoData", 0, "curve", field]));
        expect(after.toJS()).toEqual(before.toJS());
        expect(item.actualCompanionReexportRequired).toBe(`${item.name}-companion-export.yml`);
        if (item.kind === "baseline") expect(bytes).toEqual(original);
    }
}, 30_000);
