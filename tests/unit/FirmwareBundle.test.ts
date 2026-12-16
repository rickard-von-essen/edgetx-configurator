import { webcrypto } from "node:crypto";
import { zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openZip } from "../../src/features/archives/zip";
import { inspectEtxZip } from "../../src/features/companion/zip";
import { parseCatalog } from "../../src/features/downloads/catalog";
import { inspectLocalArtifact } from "../../src/features/downloads/artifact";
import {
    extractPocketFirmware,
    firmwareBundleIssue,
    inspectFirmwareBundle,
    POCKET_FIRMWARE_REFERENCE as reference,
    preparePocketFirmware,
    validateFirmwareTargets,
} from "../../src/features/downloads/firmware";
import * as digest from "../../src/services/storage/digest";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { syntheticFirmware } from "../fixtures/downloads/firmware";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const blob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]);
const bytes = async (data: Blob) => new Uint8Array(await readBlobBytes(data));
function offsets(data: Uint8Array) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const central = view.getUint32(data.length - 6, true);
    return { view, central, local: view.getUint32(central + 42, true) };
}
function zip(extra: Record<number, Uint8Array> = {}, level: 0 | 6 = 6) {
    return zipSync({ "file.bin": new Uint8Array(100) }, { level, extra });
}
async function reviewed(fixture = syntheticFirmware(), oracle = fixture.oracle) {
    const actualDigest = digest.sha256Blob;
    vi.spyOn(digest, "sha256Blob").mockImplementation(async (data, signal) => {
        const actual = await actualDigest(data, signal);
        return oracle[actual] ?? actual;
    });
    const release = parseCatalog(JSON.stringify([fixture.row]), "firmware")[0]!;
    const artifact = await inspectLocalArtifact(new File([new Uint8Array(fixture.bytes)], "local.zip"), {
        release,
        asset: release.assets[0]!,
    });
    return { artifact, fixture };
}
describe("indexed ZIP policy and selective expansion", () => {
    it("accepts only validated timestamp/Unix extras for the firmware policy and keeps Companion strict", async () => {
        const input = zip({
            0x5455: new Uint8Array([1, 0, 0, 0, 0]),
            0x7875: new Uint8Array([1, 1, 0, 1, 0]),
        });
        const indexed = await openZip(blob(input), { unixExtras: true });
        expect(await bytes(await indexed.read(indexed.members[0]!))).toEqual(new Uint8Array(100));
        await expect(inspectEtxZip(blob(input))).rejects.toThrow("without extra fields");
        const invalidExtras: Record<number, Uint8Array>[] = [
            { 0x1234: new Uint8Array([1]) },
            { 0x5455: new Uint8Array([7, 0, 0, 0, 0]) },
            { 0x5455: new Uint8Array([1, 0]) },
            { 0x7875: new Uint8Array([1, 5, 0, 1, 0]) },
        ];
        for (const extra of invalidExtras)
            await expect(openZip(blob(zip(extra)), { unixExtras: true })).rejects.toThrow(/extra field/);
        const changed = input.slice();
        const { view, local } = offsets(changed);
        const extraOffset = local + 30 + view.getUint16(local + 26, true);
        changed[extraOffset + 5] = 1;
        await expect(openZip(blob(changed), { unixExtras: true })).rejects.toThrow("extra fields disagree");
    });
    it("checks all headers but expands only requested members, binds descriptors and enforces selected limits", async () => {
        const input = zipSync(
            { "selected.bin": new Uint8Array([1, 2, 3]), "other.bin": new Uint8Array([7, 8, 9]) },
            { level: 0 },
        );
        const modified = input.slice();
        const first = offsets(modified);
        const nextCentral = first.central + 46 + first.view.getUint16(first.central + 28, true);
        const nextLocal = first.view.getUint32(nextCentral + 42, true);
        modified[nextLocal + 30 + first.view.getUint16(nextLocal + 26, true)] = 6;
        const indexed = await openZip(blob(modified));
        expect(await bytes(await indexed.read(indexed.members[0]!))).toEqual(new Uint8Array([1, 2, 3]));
        await expect(indexed.read(indexed.members[1]!)).rejects.toThrow("CRC");
        await expect(indexed.read({ ...indexed.members[0]! })).rejects.toThrow("real member");
        await expect(indexed.read(indexed.members[0]!, { maxBytes: 2 })).rejects.toThrow("selected member");
        await expect(openZip(blob(input), { limits: { entries: 1 } })).rejects.toThrow("limit");
        await expect(openZip(blob(input), { limits: { totalBytes: 5 } })).rejects.toThrow("limit");
    });
    it("bounds actual selected DEFLATE expansion, cancellation and unsupported ZIP layouts", async () => {
        const input = zip();
        const { view, central, local } = offsets(input);
        view.setUint32(central + 24, 1, true);
        view.setUint32(local + 22, 1, true);
        const index = await openZip(blob(input));
        await expect(index.read(index.members[0]!)).rejects.toThrow("actual expansion");
        const controller = new AbortController();
        controller.abort();
        await expect(index.read(index.members[0]!, { signal: controller.signal })).rejects.toThrow("cancelled");
        for (const path of ["../bad", "sub/../bad", "C:/bad", "bad\\file"]) {
            await expect(openZip(blob(zipSync({ [path]: new Uint8Array() })))).rejects.toThrow("path");
        }
        await expect(
            openZip(blob(zipSync({ "fw.json": new Uint8Array(), "FW.JSON": new Uint8Array() }))),
        ).rejects.toThrow("collision");
        const encrypted = zip();
        const headers = offsets(encrypted);
        headers.view.setUint16(headers.central + 8, 1, true);
        await expect(openZip(blob(encrypted))).rejects.toThrow("unencrypted");
    });
});
describe("pinned Pocket firmware provenance and member review", () => {
    it("checks synthetic structure with an explicit digest oracle and extracts only the selected unchanged binary", async () => {
        const { artifact, fixture } = await reviewed();
        const inspection = await inspectFirmwareBundle(artifact);
        expect(inspection).toMatchObject({
            targetName: "RadioMaster Pocket",
            targetPrefix: "pocket-",
            memberName: reference.memberName,
            indexedMembers: 3,
        });
        await expect(extractPocketFirmware(inspection, "")).rejects.toThrow("Explicitly select");
        await expect(extractPocketFirmware({ ...inspection }, "pocket-")).rejects.toThrow("genuine");
        const member = await extractPocketFirmware(inspection, "pocket-");
        expect(await bytes(member.blob)).toEqual(fixture.binary);
        expect(member.sha256).toBe(reference.memberSha256);
        expect(() => preparePocketFirmware(member, { reviewed: false, outsideSource: true })).toThrow("Acknowledge");
        expect(preparePocketFirmware(member, { reviewed: true, outsideSource: true })).toBe(member);
        expect(() => preparePocketFirmware({ ...member }, { reviewed: true, outsideSource: true })).toThrow(
            "new firmware member",
        );
    });
    it("keeps unknown/missing-digest/different-release/forged reviews opaque and rejects wrong pinned hashes", async () => {
        const fixture = syntheticFirmware();
        const unknown = await inspectLocalArtifact(new File([new Uint8Array(fixture.bytes)], "unknown.zip"));
        expect(firmwareBundleIssue(unknown)).toContain("catalog-selected");
        await expect(inspectFirmwareBundle(unknown)).rejects.toThrow("catalog-selected");
        const { artifact } = await reviewed(fixture);
        await expect(inspectFirmwareBundle({ ...artifact })).rejects.toThrow("new artifact review");
        expect(firmwareBundleIssue({ ...artifact, integrity: "size-only" })).toContain("digest");
        expect(firmwareBundleIssue({ ...artifact, sha256: "0".repeat(64) })).toContain("digest");
        expect(
            firmwareBundleIssue({
                ...artifact,
                selection: { ...artifact.selection!, release: { ...artifact.selection!.release, tag: "v2.12.6" } },
            }),
        ).toContain("v2.12.4");
    });
    it("rejects malformed, duplicate or absent manifest claims and ambiguous or non-pinned members", async () => {
        for (const value of [
            [],
            {},
            { targets: null },
            { targets: [["Pocket", "pocket-"]] },
            {
                targets: [
                    ["RadioMaster Pocket", "pocket-"],
                    ["RadioMaster Pocket", "pocket-"],
                ],
            },
            { targets: [["RadioMaster Pocket", "../pocket-"]] },
        ])
            expect(() => validateFirmwareTargets(JSON.stringify(value))).toThrow();
        expect(() => validateFirmwareTargets('{"targets":[],"targ\\u0065ts":[]}')).toThrow("duplicate");
        const fixture = syntheticFirmware({ "pocket-other.bin": new Uint8Array(1) });
        const { artifact } = await reviewed(fixture);
        await expect(inspectFirmwareBundle(artifact)).rejects.toThrow("ambiguous");
    });
    it("rejects manifest/binary digest mismatches and cancelled extraction without returning a review", async () => {
        const fixture = syntheticFirmware();
        const oracle = { ...fixture.oracle };
        for (const key of Object.keys(oracle)) if (oracle[key] === reference.memberSha256) delete oracle[key];
        const { artifact } = await reviewed(fixture, oracle);
        const inspection = await inspectFirmwareBundle(artifact);
        await expect(extractPocketFirmware(inspection, "pocket-")).rejects.toThrow("binary SHA-256");
        const controller = new AbortController();
        controller.abort();
        await expect(extractPocketFirmware(inspection, "pocket-", controller.signal)).rejects.toThrow("cancelled");
        vi.spyOn(digest, "sha256Blob").mockResolvedValue("0".repeat(64));
        await expect(inspectFirmwareBundle(artifact)).rejects.toThrow("manifest SHA-256");
    });
});
