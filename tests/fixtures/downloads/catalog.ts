import { createHash } from "node:crypto";

export const artifactText = "Synthetic opaque artifact; not radio firmware.\n";
export const artifactHash = createHash("sha256").update(artifactText).digest("hex");
export function releaseRow(kind: "firmware" | "sdcard" = "firmware") {
    const repository = kind === "firmware" ? "EdgeTX/edgetx" : "EdgeTX/edgetx-sdcard";
    const tag = kind === "firmware" ? "v2.12.4" : "v2.12.3";
    const name = kind === "firmware" ? `edgetx-firmware-${tag}.zip` : "bw128x64.zip";
    return {
        id: 100,
        tag_name: tag,
        draft: false,
        prerelease: false,
        html_url: `https://github.com/${repository}/releases/tag/${tag}`,
        body: "<script>throw new Error('Unrendered untrusted release HTML')</script>",
        assets: [
            {
                id: 200,
                name,
                size: Buffer.byteLength(artifactText),
                digest: `sha256:${artifactHash}` as string | null,
                browser_download_url: `https://github.com/${repository}/releases/download/${tag}/${name}`,
            },
        ],
    };
}
export const sdManifest = {
    targets: [
        ["RadioMaster Pocket", "pocket-", "bw128x64"],
        ["Unsupported radio", "other-", "bw128x64"],
    ],
};
