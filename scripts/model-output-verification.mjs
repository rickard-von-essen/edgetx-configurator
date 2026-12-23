import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { unzipSync, zipSync } from "fflate";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { createServer } from "vite";
import { readPrivateModelReexport, resolvePrivateReexportDirectory } from "./model-verification-io.mjs";

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const corpus = resolve(root, "tests/fixtures/pocket-2.12.4");
const output = resolve(root, "test-results/c04-outputs");
const sourceCommit = "def35ad324896b45d6607d4778536b1bc5360d20";
const policy = "pocket-2.12.4-outputs-complete-pinned-counterparts-v1";
const scope =
    "The core engine stages source-bound RAM plans only. Separately qualified complete exact-source plans have offline native, genuine Companion ETX and current-collection owners. No source/radio writes, hardware qualification, calibration, GVar or nonzero/custom curve ownership. Data comparison never authenticates origin or hardware and does not expand ownership.";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const keys = ["min", "max", "revert", "offset", "ppmCenter", "symetrical", "name", "curve"];
const pins = {
    "native/MODELS/model07.yml": [3234, "41bb7010602d9331a15f348ac4cdb2f8ecb449d73777448c154e54ca3f813ae4"],
    "companion/MODELS/model07.yml": [3491, "957707a99c5156ab210cd0ee7ea9fa3b1105301481fef39ee20eb89f74da9899"],
    "native/RADIO/radio.yml": [2725, "87b7193f2520e181244a317187c063f7510f7c53f71470c877adfdeb20691355"],
    "companion/RADIO/radio.yml": [2737, "bbe29306e0ad3bc0e8385de208afe6881ee1a23ccbc3fbeff1b045c27c2c6ec7"],
    "profile.json": [968, "613c21a6f285107a4ad0cddf88e0ec29a245bc65f28cbb99e4c7cfdc1267b80f"],
};
const defaults = { min: 0, max: 0, revert: 0, offset: 0, ppmCenter: 0, symetrical: 0, name: "", curve: 0 };
const first = { min: 99, max: -137, revert: 1, offset: 37, ppmCenter: 17, symetrical: 1, name: "C04", curve: 0 };
const last = { ...defaults, offset: 1, name: "LAST" };
const captured = { 0: first, 31: last };
const outwards = { 0: { ...first, min: -500, max: 500 }, 31: { ...last, min: -250, max: 300 } };
const update = (channel, values) => ({ kind: "update", channel, values });
const matrix = [
    {
        kind: "insert-first",
        rows: undefined,
        commands: [
            { rows: [{ kind: "materialize", channel: 0 }] },
            { rows: [update(0, { name: "FST1", offset: 37 })] },
        ],
    },
    {
        kind: "insert-last",
        rows: undefined,
        commands: [
            { rows: [{ kind: "materialize", channel: 31 }] },
            { rows: [update(31, { name: "LAST", offset: 1 })] },
        ],
    },
    {
        kind: "names-direction-mode",
        rows: captured,
        commands: [
            {
                rows: [
                    update(0, { name: "DIR1", revert: 0, symetrical: 0 }),
                    update(31, { name: "REV.", revert: 1, symetrical: 1 }),
                ],
            },
        ],
    },
    {
        kind: "normal-bounds",
        rows: captured,
        commands: [{ rows: [update(0, { min: 0, max: 0, offset: -1000, ppmCenter: -500 })] }],
    },
    {
        kind: "normal-zero-center-subtrim",
        rows: captured,
        commands: [{ rows: [update(0, { min: 1000, max: -1000, offset: 1000, ppmCenter: 500 })] }],
    },
    {
        kind: "narrow-travel-subtrim",
        rows: captured,
        commands: [{ rows: [update(0, { min: 900, max: -900, offset: 200 })] }],
    },
    {
        kind: "extended-bounds",
        rows: captured,
        commands: [
            { extendedLimits: 1, rows: [update(0, { min: -500, max: 500 }), update(31, { min: -250, max: 300 })] },
        ],
    },
    {
        kind: "disable-extended-corrections",
        rows: outwards,
        extendedLimits: 1,
        commands: [{ extendedLimits: 0, rows: [update(0, { min: 0, max: 0 }), update(31, { min: 0, max: 0 })] }],
    },
];

function parse(bytes) {
    const document = parseDocument(new TextDecoder("utf-8", { fatal: true }).decode(bytes), {
        schema: "failsafe",
        version: "1.2",
        stringKeys: true,
        keepSourceTokens: true,
    });
    if (document.errors.length || document.warnings.length)
        throw new Error("A complete unambiguous native model is required.");
    return document;
}
async function fixture(path) {
    const bytes = await readFile(resolve(corpus, path));
    const pin = pins[path];
    if (!pin || bytes.length !== pin[0] || hash(bytes) !== pin[1])
        throw new Error(`Reviewed public source fingerprint/size mismatch: ${path}`);
    return bytes;
}

// This seed is assembled directly from pinned source scalars, never from draft output or defaults.
function seedBytes(original, rows, extendedLimits = 0) {
    const text = original.toString("utf8");
    const document = parse(original);
    const flag = document.get("extendedLimits", true);
    if (!isScalar(flag) || flag.value !== "0" || !flag.range || document.has("limitData"))
        throw new Error("Expected pinned original extendedLimits 0 and omitted limitData.");
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const changed = text.slice(0, flag.range[0]) + String(extendedLimits) + text.slice(flag.range[1]);
    const fragment =
        rows === undefined
            ? ""
            : `limitData:${newline}` +
              Object.entries(rows)
                  .map(
                      ([channel, values]) =>
                          `  ${channel}:${newline}` +
                          keys
                              .map(
                                  (key) =>
                                      `    ${key}: ${key === "name" ? JSON.stringify(values[key]) : values[key]}${newline}`,
                              )
                              .join(""),
                  )
                  .join("");
    if (!fragment) return Buffer.from(changed);
    const flagKey = document.contents.items.find(
        (pair) => isScalar(pair.key) && pair.key.value === "extendedLimits",
    )?.key;
    if (!isScalar(flagKey) || !flagKey.range) throw new Error("Expected an existing extendedLimits root-key span.");
    const at = text.lastIndexOf("\n", flagKey.range[0] - 1) + 1;
    if (!at || text[at - 1] !== "\n")
        throw new Error("Independent row seed requires an existing root newline boundary.");
    return Buffer.from(changed.slice(0, at) + fragment + changed.slice(at));
}

function integer(value, path) {
    if (typeof value !== "string" || !/^-?\d+$/u.test(value) || !Number.isSafeInteger(Number(value)))
        throw new Error(`Output scalar requires a native literal integer at ${JSON.stringify(path)}.`);
    return Number(value);
}
function checkOutputStructure(document, text) {
    const rootNode = document.contents;
    if (!isMap(rootNode) || rootNode.srcToken?.type !== "block-map")
        throw new Error("Outputs require a block-mapping model.");
    const extended = rootNode.get("extendedLimits", true);
    if (
        !isScalar(extended) ||
        !["0", "1"].includes(extended.value) ||
        !extended.range ||
        ["BLOCK_LITERAL", "BLOCK_FOLDED"].includes(extended.type) ||
        /[\r\n]/u.test(text.slice(extended.range[0], extended.range[1]))
    )
        throw new Error("Outputs require an explicit native extendedLimits 0/1.");
    const rows = rootNode.get("limitData", true);
    if (rows === undefined) return;
    if (!isMap(rows) || !rows.items.length || rows.items.length > 32 || rows.srcToken?.type !== "block-map")
        throw new Error("Outputs require an absent or nonempty sparse block mapping; no empty-sequence exception.");
    let previous = -1;
    for (const pair of rows.items) {
        const channel = isScalar(pair.key) ? pair.key.value : undefined;
        if (
            typeof channel !== "string" ||
            !/^(0|[1-9]\d*)$/u.test(channel) ||
            Number(channel) <= previous ||
            Number(channel) > 31 ||
            !isMap(pair.value) ||
            pair.value.srcToken?.type !== "block-map"
        )
            throw new Error("Outputs require ascending canonical sparse channels 0..31.");
        previous = Number(channel);
        for (const key of keys) {
            const node = pair.value.get(key, true);
            if (
                !isScalar(node) ||
                typeof node.value !== "string" ||
                !node.range ||
                ["BLOCK_LITERAL", "BLOCK_FOLDED"].includes(node.type) ||
                /[\r\n]/u.test(text.slice(node.range[0], node.range[1]))
            )
                throw new Error(`Output ${channel}/${key} requires its complete existing scalar.`);
            if (key === "name") {
                if (
                    !/^[ A-Za-z0-9_.,-]{0,4}$/u.test(node.value) ||
                    (node.type === "PLAIN" && /^null$/iu.test(node.value))
                )
                    throw new Error("Output names require qualified ASCII without truncation.");
            } else {
                const value = integer(node.value, ["limitData", channel, key]);
                const bounds =
                    key === "min"
                        ? [extended.value === "1" ? -500 : 0, 1000]
                        : key === "max"
                          ? [-1000, extended.value === "1" ? 500 : 0]
                          : key === "offset"
                            ? [-1000, 1000]
                            : key === "ppmCenter"
                              ? [-500, 500]
                              : key === "curve"
                                ? [0, 0]
                                : [0, 1];
                if (
                    value < bounds[0] ||
                    value > bounds[1] ||
                    (["revert", "symetrical"].includes(key) && !["0", "1"].includes(node.value))
                )
                    throw new Error(`Unqualified Output ${channel}/${key} literal/range/context.`);
            }
        }
    }
}

export async function outputQualificationTree(server, bytes) {
    const { inspectNativeYaml } = await server.ssrLoadModule("/src/domain/edgetx/nativeYaml.ts");
    const { fieldRule } = await server.ssrLoadModule("/src/domain/edgetx/fields.ts");
    const native = inspectNativeYaml(bytes, { profileId: "pocket-elrs-2.12.4" });
    if (native.kind !== "model" || native.mode !== "verification-only")
        throw new Error(`Output qualification requires a complete pinned model: ${native.diagnostics[0]?.code}.`);
    const document = parse(bytes);
    checkOutputStructure(document, new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    function walk(node, path) {
        if (isMap(node))
            return Object.fromEntries(
                node.items.map((pair) => {
                    if (!isScalar(pair.key) || typeof pair.key.value !== "string")
                        throw new Error("Scalar mapping keys required.");
                    return [pair.key.value, walk(pair.value, [...path, pair.key.value])];
                }),
            );
        if (isSeq(node)) return node.items.map((item, index) => walk(item, [...path, index]));
        if (isScalar(node)) {
            if (
                (path.length === 1 && path[0] === "extendedLimits") ||
                (path.length === 3 && path[0] === "limitData" && keys.includes(path[2]) && path[2] !== "name")
            )
                return integer(node.value, path);
            return fieldRule("model", path) ? native.field(path).value : node.value;
        }
        if (node === null) return null;
        throw new Error(`Unsupported complete-model shape at ${JSON.stringify(path)}.`);
    }
    return walk(document.contents, []);
}

function oracleTree(seedTree, commands) {
    const tree = structuredClone(seedTree);
    for (const command of commands) {
        if (command.extendedLimits !== undefined) tree.extendedLimits = command.extendedLimits;
        for (const row of command.rows) {
            tree.limitData ??= {};
            if (row.kind === "materialize") tree.limitData[row.channel] = { ...defaults };
            else if (row.kind === "update") Object.assign(tree.limitData[row.channel], row.values);
            else throw new Error("The independently reviewed matrix contains an unsupported oracle command.");
        }
    }
    return tree;
}
function expectedPlan(seedTree, expected) {
    const changes = Object.entries(expected.limitData).flatMap(([channel, values]) => {
        const before = seedTree.limitData?.[channel];
        return isDeepStrictEqual(before, values)
            ? []
            : [{ channel: Number(channel), kind: before ? "existing" : "materialized", values }];
    });
    return {
        ...(seedTree.extendedLimits === expected.extendedLimits ? {} : { extendedLimits: expected.extendedLimits }),
        changes,
    };
}

export async function buildOutputCases(server) {
    const { createModelOutputsDraft, inspectModelOutputs, MODEL_OUTPUTS_GATE } = await server.ssrLoadModule(
        "/src/features/models/modelOutputs.ts",
    );
    const { createOutputsExportBytes } = await server.ssrLoadModule("/src/features/models/modelOutputsExport.ts");
    const { POCKET_2_12_4: profile } = await server.ssrLoadModule("/src/domain/edgetx/profile.ts");
    const publicProfile = JSON.parse((await fixture("profile.json")).toString("utf8"));
    if (
        profile.id !== publicProfile.id ||
        profile.sourceCommit !== sourceCommit ||
        publicProfile.sourceCommit !== sourceCommit ||
        profile.outputCount !== 32 ||
        publicProfile.companionVersion !== "2.12.4" ||
        profile.version !== publicProfile.firmwareVersion ||
        profile.board !== publicProfile.firmwareTarget ||
        profile.internalModule !== publicProfile.internalModule
    )
        throw new Error("The runtime profile does not match the exact pinned public Output source profile.");
    const prepared = [];
    for (const origin of ["native", "companion"]) {
        const original = await fixture(`${origin}/MODELS/model07.yml`);
        const radio = await fixture(`${origin}/RADIO/radio.yml`);
        const originalTree = await outputQualificationTree(server, original);
        for (const item of matrix) {
            const seed = seedBytes(original, item.rows, item.extendedLimits);
            const seedTree = await outputQualificationTree(server, seed);
            const { limitData: seedOutputs, extendedLimits: seedFlag, ...preservedSeed } = seedTree;
            const { extendedLimits: originalFlag, ...preservedOriginal } = originalTree;
            if (
                originalFlag !== 0 ||
                seedFlag !== (item.extendedLimits ?? 0) ||
                !isDeepStrictEqual(seedOutputs, item.rows) ||
                !isDeepStrictEqual(preservedSeed, preservedOriginal)
            )
                throw new Error("Independent seed changed an unrelated complete-model value.");
            const expected = oracleTree(seedTree, item.commands);
            const draft = createModelOutputsDraft(seed, { profileId: profile.id });
            for (const command of item.commands) {
                if (!draft.apply(command)) throw new Error(`Expected reviewed Output change: ${origin}/${item.kind}`);
            }
            const bytes = draft.draftBytes();
            const plan = draft.plan();
            const certificate = expectedPlan(seedTree, expected);
            const { originalBytes, profileId, ...finalPlan } = plan;
            if (
                !Buffer.from(originalBytes).equals(seed) ||
                profileId !== profile.id ||
                !isDeepStrictEqual(finalPlan, certificate)
            )
                throw new Error(`Independent complete final-plan/provenance mismatch: ${origin}/${item.kind}`);
            const projector = createModelOutputsDraft(seed, { profileId: profile.id });
            if (
                !Buffer.from(projector.project(plan)).equals(Buffer.from(bytes)) ||
                !Buffer.from(projector.draftBytes()).equals(seed)
            )
                throw new Error(`Fresh pure complete-plan projection mismatch: ${origin}/${item.kind}`);
            if (!isDeepStrictEqual(await outputQualificationTree(server, bytes), expected))
                throw new Error(`Independent typed WHOLE-model oracle mismatch: ${origin}/${item.kind}`);
            const view = inspectModelOutputs(bytes, { profileId: profile.id });
            if (!view.qualified || view.rows.some((row) => row.present && !row.editable))
                throw new Error(`Expected independently eligible complete Output candidate: ${origin}/${item.kind}`);
            const publicModel = createOutputsExportBytes(seed, {
                filename: "model07.yml",
                profileId: profile.id,
                plan,
            });
            if (!Buffer.from(publicModel.bytes).equals(Buffer.from(bytes)))
                throw new Error(`Complete public native Output differs from WHOLE RAM: ${origin}/${item.kind}`);
            const name = `${origin}-outputs-${item.kind}`;
            const mtime = new Date(1980, 0, 1, 0, 0, 0);
            // Test-only container assembly, not an application Output export writer.
            const archive = zipSync(
                {
                    "RADIO/radio.yml": [radio, { level: 0, mtime }],
                    "MODELS/model07.yml": [bytes, { level: 0, mtime }],
                },
                { level: 0, mtime },
            );
            const members = unzipSync(archive);
            if (
                !isDeepStrictEqual(Object.keys(members), ["RADIO/radio.yml", "MODELS/model07.yml"]) ||
                !Buffer.from(members["RADIO/radio.yml"]).equals(radio) ||
                !Buffer.from(members["MODELS/model07.yml"]).equals(Buffer.from(bytes))
            )
                throw new Error("Minimal TEST-ONLY ETX changed its exact radio or model member bytes.");
            prepared.push({
                original,
                bytes,
                archive,
                seed,
                plan,
                publicBytes: publicModel.bytes,
                expected,
                record: {
                    name,
                    origin,
                    kind: item.kind,
                    commands: item.commands,
                    sourceSha256: hash(original),
                    seedSha256: hash(seed),
                    seedOutputs: seedTree.limitData ?? null,
                    sourceExtendedLimits: seedTree.extendedLimits,
                    expectedModel: expected,
                    expectedTypedModelSha256: hash(JSON.stringify(expected)),
                    expectedOutputs: expected.limitData,
                    finalExtendedLimits: expected.extendedLimits,
                    completeFinalPlan: certificate,
                    modelSha256: hash(bytes),
                    publicModelSha256: hash(publicModel.bytes),
                    radioSha256: hash(radio),
                    archiveSha256: hash(archive),
                    actualCompanionReexportRequired: `${name}-companion-export.yml`,
                },
            });
            draft.reset();
            if (!Buffer.from(draft.draftBytes()).equals(seed))
                throw new Error("Output reset changed immutable seed bytes.");
        }
    }
    return { prepared, profile, MODEL_OUTPUTS_GATE };
}

export async function compareOutputCase(server, prepared, item, returned) {
    const tree = await outputQualificationTree(server, returned);
    if (isDeepStrictEqual(tree, item.expected)) return "strict-complete-model";
    if (item.record.origin === "native") {
        const counterpart = prepared.find(
            (entry) => entry.record.origin === "companion" && entry.record.kind === item.record.kind,
        );
        if (counterpart && isDeepStrictEqual(tree, counterpart.expected)) return policy;
    }
    throw new Error(
        "A typed Output or preserved whole-model field/container changed; no ignored fields or hybrid normalization.",
    );
}

async function runVerification(server, directory) {
    const { prepared, profile, MODEL_OUTPUTS_GATE } = await buildOutputCases(server);
    if (directory) {
        for (const item of prepared) {
            const name = item.record.actualCompanionReexportRequired;
            try {
                const returned = await readPrivateModelReexport(directory, root, name, 1024 * 1024);
                const comparison = await compareOutputCase(server, prepared, item, returned);
                console.log(`Outputs data comparison passed: ${name} (${comparison})`);
            } catch (error) {
                throw new Error(`${name}: ${error instanceof Error ? error.message : "Output comparison failed."}`, {
                    cause: error,
                });
            }
        }
        console.log(
            `DATA COMPARISON ONLY. Companion origin is UNVERIFIED by this comparator. Separate Pocket/Companion 2.12.4 opening/display evidence and complete-plan review are distinct requirements. ${scope}`,
        );
        return;
    }
    await mkdir(output, { recursive: true });
    for (const item of prepared) {
        await writeFile(resolve(output, `${item.record.name}.yml`), item.bytes);
        await writeFile(resolve(output, `${item.record.name}.etx`), item.archive);
    }
    await writeFile(
        resolve(output, "expected.json"),
        JSON.stringify(
            {
                profileId: profile.id,
                sourceCommit,
                sourcePins: pins,
                warning: "TEST ONLY. Synthetic Output seeds, calibration and identifiers. Never deploy onto a radio.",
                status: "Generated TEST-ONLY RAM/public-native equality cases, NOT actual Companion reexports or hardware evidence.",
                gate: MODEL_OUTPUTS_GATE,
                scope,
                comparisonPolicy: policy,
                defaultsPolicy:
                    "Independent source-qualified zero initialization; explicit materialization only. Positive final rows have nonzero name/offset, never an all-zero omission exception.",
                seedBoundaryPolicy:
                    "Insertion cases use exact pinned original model bytes. Complete independent row seeds are inserted before the existing extendedLimits root-key newline boundary, changing only explicit Output rows and the reviewed root flag. No original newline or source repair.",
                fieldSemantics: {
                    min: "(native - 1000) / 10 percent",
                    max: "(native + 1000) / 10 percent",
                    offset: "native / 10 percent; independent of endpoints",
                    ppmCenter: "1500 + native microseconds; independent of subtrim",
                    curve: "Only literal 0; signed custom curves and GVars remain unqualified.",
                },
                instructions:
                    "Open all 16 named TEST-ONLY ETX cases offline in Companion 2.12.4. Check CH1/CH32 sparse placement, complete explicit defaults, ASCII names, reversal/subtrim mode, endpoint percentages, subtrim and center, Extended on/off and both atomic disable corrections; check all preserved model data and unchanged radio metadata. Save each exact named model reexport privately outside the repository. Run npm run outputs:compare -- /absolute/path/to/private-exports. It reads only the named bounded files and reconstructs independent expectations, never expected.json. Each fresh case must first reproduce WHOLE RAM through the public native creator using its exact captured seed and complete plan. Native cases may match only their whole corresponding Companion case, not hybrids or ignored defaults. Keep separate Pocket/Companion opening/display confirmation and complete-plan review distinct from data equality. Separately qualified exact-source complete plans have offline/native, genuine ETX and current-collection owners; this tooling never authenticates origin or hardware, expands ownership or authorizes source/radio writes. Never restore these synthetic files onto a radio.",
                cases: prepared.map((item) => item.record),
            },
            null,
            2,
        ) + "\n",
    );
    console.log(`Created 16 TEST-ONLY RAM/public-native equality Output cases in ${output}`);
    console.log(MODEL_OUTPUTS_GATE);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const compare = args[0] === "--compare" && args.length === 2 && isAbsolute(args[1]);
    if (args.length && !compare)
        throw new Error(
            "Usage: npm run outputs:fixtures OR npm run outputs:compare -- /absolute/path/to/private-exports",
        );
    const directory = compare ? await resolvePrivateReexportDirectory(root, args[1]) : undefined;
    const server = await createServer({
        root,
        configFile: false,
        appType: "custom",
        logLevel: "error",
        optimizeDeps: { noDiscovery: true, include: [], entries: [] },
        server: { middlewareMode: true, hmr: false, watch: null },
    });
    try {
        await runVerification(server, directory);
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Output verification failed.");
        process.exitCode = 1;
    } finally {
        await server.close();
    }
}
