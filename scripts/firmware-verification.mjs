import { open } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const filename = process.argv[2];
if (process.argv.length !== 3 || !filename || !isAbsolute(filename))
    throw new Error('Usage: npm run firmware:verify -- "/absolute/path/to/edgetx-firmware-v2.12.4.zip"');
const handle = await open(filename, "r");
let bytes;
try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 64 * 1024 * 1024)
        throw new Error("Reference must be a nonempty regular file of at most 64 MiB.");
    const buffer = Buffer.alloc(stat.size + 1);
    let read = 0;
    while (read < buffer.length) {
        const result = await handle.read(buffer, read, buffer.length - read, read);
        if (!result.bytesRead) break;
        read += result.bytesRead;
    }
    if (read !== stat.size) throw new Error("Reference size changed while reading.");
    bytes = buffer.subarray(0, read);
} finally {
    await handle.close();
}
const previousReader = globalThis.FileReader;
// Verification-only adapter for Node-owned Blobs; production uses the browser's FileReader.
globalThis.FileReader = class {
    result = null;
    error = null;
    onload = null;
    onerror = null;
    onabort = null;
    readAsArrayBuffer(blob) {
        blob.arrayBuffer().then(
            (data) => {
                this.result = data;
                this.onload?.();
            },
            (error) => {
                this.error = error;
                this.onerror?.();
            },
        );
    }
    abort() {
        this.onabort?.();
    }
};
const server = await createServer({
    root: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    configFile: false,
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [], entries: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
});
try {
    const { parseCatalog } = await server.ssrLoadModule("/src/features/downloads/catalog.ts");
    const { inspectLocalArtifact } = await server.ssrLoadModule("/src/features/downloads/artifact.ts");
    const {
        inspectFirmwareBundle,
        extractPocketFirmware,
        POCKET_FIRMWARE_REFERENCE: reference,
    } = await server.ssrLoadModule("/src/features/downloads/firmware.ts");
    const name = "edgetx-firmware-v2.12.4.zip";
    const base = "https://github.com/EdgeTX/edgetx/releases";
    const release = parseCatalog(
        JSON.stringify([
            {
                id: 1,
                tag_name: reference.tag,
                draft: false,
                prerelease: false,
                html_url: `${base}/tag/${reference.tag}`,
                assets: [
                    {
                        id: 1,
                        name,
                        size: bytes.length,
                        digest: `sha256:${reference.bundleSha256}`,
                        browser_download_url: `${base}/download/${reference.tag}/${name}`,
                    },
                ],
            },
        ]),
        "firmware",
    )[0];
    if (!release?.assets[0]) throw new Error("Pinned verification catalog record rejected.");
    const artifact = await inspectLocalArtifact(new File([bytes], name), { release, asset: release.assets[0] });
    const inspection = await inspectFirmwareBundle(artifact);
    const member = await extractPocketFirmware(inspection, reference.targetPrefix);
    console.log(
        JSON.stringify(
            {
                status: "Actual pinned reference passed the production local-review/ZIP/manifest/member engine.",
                catalog: "Verification-only fixed pinned record; no live metadata request or signature verification.",
                bundleSha256: artifact.sha256,
                indexedMembers: inspection.indexedMembers,
                targetClaim: inspection.targetName,
                member: member.filename,
                memberBytes: member.blob.size,
                memberSha256: member.sha256,
                sourceCommit: reference.sourceCommit,
                warning:
                    "RAM-only verification; no firmware file written, source/radio mutation, installation, flashing or physical hardware/RF qualification.",
            },
            null,
            2,
        ),
    );
} finally {
    await server.close();
    if (previousReader === undefined) delete globalThis.FileReader;
    else globalThis.FileReader = previousReader;
}
