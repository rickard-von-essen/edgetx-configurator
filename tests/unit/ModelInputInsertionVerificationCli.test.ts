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
it("generates eight RAM-only default insertion cases retaining other model data and radio ZIP bytes", async () => {
    const result = spawnSync(process.execPath, ["scripts/model-input-insertion-verification.mjs"], {
        cwd: root,
        encoding: "utf8",
        timeout: 20_000,
    });
    if (result.error) throw result.error;
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const output = resolve(root, "test-results/c02-input-insertions");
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
