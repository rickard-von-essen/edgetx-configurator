import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { releaseRow } from "./catalog";

export const syntheticReference = Object.freeze({
    bundleSha256: "cea098f12ac2710b3611a5bd9eff2ef73a35396c1aba0b433aff1fa3d339875b",
    manifestSha256: "3b5425842084a0c3b7f476eb9672e0cfa8f86fb6ef35ea6628cd58a7235cef65",
    memberName: "pocket-def35ad.bin",
    memberBytes: 519_580,
    memberSha256: "8e863307a61815588e2c6ffa68d2e0156b5481c9d2e03826afa65f9c47c357a4",
});
const reference = syntheticReference;
export function syntheticFirmware(overrides: Record<string, Uint8Array> = {}) {
    const manifest = new TextEncoder().encode(
        JSON.stringify({
            targets: [
                ["RadioMaster Pocket", "pocket-"],
                ["Unsupported radio", "other-"],
            ],
            changelog: "Synthetic test data, not official firmware.",
        }),
    );
    const binary = new Uint8Array(reference.memberBytes);
    binary.set(new TextEncoder().encode("SYNTHETIC TEST ONLY. NOT FIRMWARE. NEVER DEPLOY."));
    const files = {
        "fw.json": manifest,
        [reference.memberName]: binary,
        "other-abcdef0.bin": new Uint8Array([9, 8, 7]),
        ...overrides,
    };
    const bytes = zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
    const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
    const oracle = {
        [sha(bytes)]: reference.bundleSha256,
        [sha(manifest)]: reference.manifestSha256,
        [sha(binary)]: reference.memberSha256,
    };
    const row = releaseRow();
    row.assets[0]!.size = bytes.length;
    row.assets[0]!.digest = `sha256:${reference.bundleSha256}`;
    return { bytes, manifest, binary, files, oracle, row };
}
