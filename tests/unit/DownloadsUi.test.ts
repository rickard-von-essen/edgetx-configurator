import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import DownloadsPanel from "../../src/features/downloads/DownloadsPanel.vue";
import * as catalog from "../../src/features/downloads/catalog";
import * as artifacts from "../../src/features/downloads/artifact";
import * as browser from "../../src/services/storage/browser";
import { artifactText, releaseRow, sdManifest } from "../fixtures/downloads/catalog";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const found = wrapper.findAll("button").find((item) => item.text() === name);
    if (!found) throw new Error(`Missing ${name}`);
    return found;
}
function panel() {
    return mount(DownloadsPanel, { global });
}
async function local(wrapper: VueWrapper, text = artifactText) {
    const input = wrapper.get<HTMLInputElement>("#download-local-artifact");
    Object.defineProperty(input.element, "files", { configurable: true, value: [new File([text], "local.zip")] });
    await input.trigger("change");
    await vi.waitFor(() =>
        expect(button(wrapper, "Load first stable release page").attributes("disabled")).toBeUndefined(),
    );
}
async function chooseCatalog(wrapper: VueWrapper, kind: catalog.CatalogKind = "firmware") {
    const releases = catalog.parseCatalog(JSON.stringify([releaseRow(kind)]), kind);
    const load = vi.spyOn(catalog, "loadCatalog").mockResolvedValue(releases);
    if (kind === "sdcard") await wrapper.get("#download-catalog-kind").setValue(kind);
    await button(wrapper, "Load first stable release page").trigger("click");
    await vi.waitFor(() => expect(wrapper.findAll("#download-release option")).toHaveLength(2));
    expect(wrapper.get<HTMLSelectElement>("#download-release").element.value).toBe("");
    await wrapper.get("#download-release").setValue("100");
    return { releases, load };
}
async function acknowledge(wrapper: VueWrapper) {
    await wrapper.get("#download-reviewed").setValue(true);
    await wrapper.get("#download-outside-source").setValue(true);
    await button(wrapper, "Prepare unchanged artifact").trigger("click");
}
describe("independent explicit download review", () => {
    it("does no mount-time request or persistence, selects nothing, and loads each release page explicitly", async () => {
        const fetcher = vi.fn();
        const storage = vi.spyOn(Storage.prototype, "getItem");
        vi.stubGlobal("fetch", fetcher);
        const wrapper = panel();
        expect(fetcher).not.toHaveBeenCalled();
        expect(storage).not.toHaveBeenCalled();
        const { load } = await chooseCatalog(wrapper);
        expect(load).toHaveBeenCalledWith("firmware", 1, expect.any(AbortSignal));
        expect(wrapper.get<HTMLSelectElement>("#download-asset").element.value).toBe("");
        expect(wrapper.find("script").exists()).toBe(false);
        expect(wrapper.find('input[type="file"]').exists()).toBe(true);
        await button(wrapper, "Next release page").trigger("click");
        await vi.waitFor(() => expect(load).toHaveBeenCalledWith("firmware", 2, expect.any(AbortSignal)));
        expect(wrapper.get<HTMLSelectElement>("#download-release").element.value).toBe("");
        await wrapper.get("#download-catalog-kind").setValue("sdcard");
        expect(wrapper.findAll("#download-release option")).toHaveLength(1);
        expect(load).toHaveBeenCalledTimes(2);
        expect(fetcher).not.toHaveBeenCalled();
        expect(storage).not.toHaveBeenCalled();
    });
    it("reports blocked direct fetch, retains the safe official link and requires a separate local readback", async () => {
        const wrapper = panel();
        const { releases } = await chooseCatalog(wrapper);
        await wrapper.get("#download-asset").setValue("200");
        const fetch = vi
            .spyOn(artifacts, "fetchArtifact")
            .mockRejectedValue(new Error("Direct browser request failed (network or CORS). No proxy or bypass."));
        const inspect = vi.spyOn(artifacts, "inspectLocalArtifact");
        await button(wrapper, "Fetch selected whole archive for review").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("CORS"));
        expect(fetch).toHaveBeenCalledOnce();
        expect(inspect).not.toHaveBeenCalled();
        const link = wrapper.findAll("a").find((item) => item.text().includes("Official asset link"))!;
        expect(link.attributes("href")).toBe(releases[0]?.assets[0]?.url);
        expect(link.attributes("rel")).toBe("noopener noreferrer");
        expect(link.attributes("referrerpolicy")).toBe("no-referrer");
        await local(wrapper);
        expect(inspect).toHaveBeenCalledOnce();
        expect(wrapper.get('[aria-label="Artifact integrity review"]').text()).toContain(
            "published GitHub SHA-256 match",
        );
        expect(wrapper.get('[aria-label="Artifact integrity review"]').text()).toContain("not a vendor signature");
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    });
    it("prepares/downloads only after acknowledgement, invalidates output on choices and keeps cancelled file selection", async () => {
        const download = vi.spyOn(browser, "downloadOriginal").mockResolvedValue();
        const wrapper = panel();
        await local(wrapper);
        expect(wrapper.get('[aria-label="Artifact integrity review"]').text()).toContain("unknown provenance");
        expect(button(wrapper, "Prepare unchanged artifact").attributes("disabled")).toBeDefined();
        expect(button(wrapper, "Download reviewed artifact").attributes("disabled")).toBeDefined();
        await acknowledge(wrapper);
        expect(download).not.toHaveBeenCalled();
        await wrapper.get("#download-local-artifact").trigger("cancel");
        expect(button(wrapper, "Download reviewed artifact").attributes("disabled")).toBeUndefined();
        await button(wrapper, "Download reviewed artifact").trigger("click");
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
        expect(wrapper.get('[aria-label="Official download status"]').text()).toContain("not confirmed saved");
        await wrapper.get("#download-reviewed").setValue(false);
        expect(button(wrapper, "Download reviewed artifact").attributes("disabled")).toBeDefined();
        await wrapper.get("#download-reviewed").setValue(true);
        expect(button(wrapper, "Download reviewed artifact").attributes("disabled")).toBeDefined();
        await button(wrapper, "Prepare unchanged artifact").trigger("click");
        await wrapper.get("#download-catalog-kind").setValue("sdcard");
        expect(wrapper.find('[aria-label="Artifact integrity review"]').exists()).toBe(false);
        expect(download).toHaveBeenCalledOnce();
    });
    it("releases a previously reviewed artifact on an accepted failed replacement, not on empty/cancel selection", async () => {
        const wrapper = panel();
        await chooseCatalog(wrapper);
        await wrapper.get("#download-asset").setValue("200");
        await local(wrapper);
        await acknowledge(wrapper);
        const input = wrapper.get<HTMLInputElement>("#download-local-artifact");
        Object.defineProperty(input.element, "files", { configurable: true, value: [] });
        await input.trigger("change");
        expect(wrapper.find('[aria-label="Artifact integrity review"]').exists()).toBe(true);
        await local(wrapper, "wrong size");
        expect(wrapper.find('[aria-label="Artifact integrity review"]').exists()).toBe(false);
        expect(wrapper.get('[role="alert"]').text()).toContain("size does not match");
    });
    it("leaves SD target/archive unselected, refuses unknown mappings and clears reviews when selection changes", async () => {
        const wrapper = panel();
        const { releases } = await chooseCatalog(wrapper, "sdcard");
        const mapped = catalog.parseSdTargets(JSON.stringify(sdManifest), releases[0]!);
        const load = vi.spyOn(catalog, "loadSdTargets").mockResolvedValue(mapped);
        expect(load).not.toHaveBeenCalled();
        await button(wrapper, "Load selected release SD targets").trigger("click");
        await vi.waitFor(() => expect(wrapper.findAll("#download-target option")).toHaveLength(2));
        expect(wrapper.get<HTMLSelectElement>("#download-target").element.value).toBe("");
        expect(wrapper.findAll("#download-asset option")).toHaveLength(1);
        await wrapper.get("#download-target").setValue("pocket-");
        expect(wrapper.get<HTMLSelectElement>("#download-asset").element.value).toBe("");
        await wrapper.get("#download-asset").setValue("200");
        await local(wrapper);
        await wrapper.get("#download-target").setValue("");
        expect(wrapper.find('[aria-label="Artifact integrity review"]').exists()).toBe(false);
        load.mockRejectedValueOnce(new Error("Official resource unavailable (HTTP 404). No fallback."));
        await button(wrapper, "Load selected release SD targets").trigger("click");
        await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain("404"));
        expect(wrapper.findAll("#download-target option")).toHaveLength(1);
        expect(wrapper.findAll("#download-asset option")).toHaveLength(1);
    });
    it("holds busy/cancellation until work settles and cannot publish stale results on choice change/unmount", async () => {
        let settle: ((value: readonly catalog.CatalogRelease[]) => void) | undefined;
        const pending = new Promise<readonly catalog.CatalogRelease[]>((resolve) => {
            settle = resolve;
        });
        const load = vi.spyOn(catalog, "loadCatalog").mockReturnValue(pending);
        const wrapper = panel();
        await button(wrapper, "Load first stable release page").trigger("click");
        const signal = load.mock.calls[0]![2]!;
        await button(wrapper, "Cancel download operation").trigger("click");
        expect(signal.aborted).toBe(true);
        expect(button(wrapper, "Load first stable release page").attributes("disabled")).toBeDefined();
        settle!(catalog.parseCatalog(JSON.stringify([releaseRow()]), "firmware"));
        await vi.waitFor(() =>
            expect(button(wrapper, "Load first stable release page").attributes("disabled")).toBeUndefined(),
        );
        expect(wrapper.findAll("#download-release option")).toHaveLength(1);
        expect(wrapper.get('[aria-label="Official download status"]').text()).toContain("cancelled");
        let resolveStale: typeof settle;
        load.mockReturnValueOnce(
            new Promise((resolve) => {
                resolveStale = resolve;
            }),
        );
        await button(wrapper, "Load first stable release page").trigger("click");
        wrapper.get<HTMLSelectElement>("#download-catalog-kind").element.disabled = false;
        await wrapper.get("#download-catalog-kind").setValue("sdcard");
        expect(load.mock.calls[1]![2]?.aborted).toBe(true);
        resolveStale!(catalog.parseCatalog(JSON.stringify([releaseRow()]), "firmware"));
        await vi.waitFor(() =>
            expect(button(wrapper, "Load first stable release page").attributes("disabled")).toBeUndefined(),
        );
        expect(wrapper.findAll("#download-release option")).toHaveLength(1);
        load.mockReturnValueOnce(
            new Promise((resolve) => {
                resolveStale = resolve;
            }),
        );
        await button(wrapper, "Load first stable release page").trigger("click");
        wrapper.unmount();
        expect(load.mock.calls[2]![2]?.aborted).toBe(true);
        resolveStale!([]);
    });
    it("shows empty stable pages and oversized catalog assets without fetching or reading them", async () => {
        const load = vi.spyOn(catalog, "loadCatalog").mockResolvedValue([]);
        const fetch = vi.spyOn(artifacts, "fetchArtifact");
        const inspect = vi.spyOn(artifacts, "inspectLocalArtifact");
        const wrapper = panel();
        await button(wrapper, "Load first stable release page").trigger("click");
        await vi.waitFor(() =>
            expect(wrapper.get('[aria-label="Official download status"]').text()).toContain("No stable"),
        );
        const row = releaseRow();
        row.assets[0]!.size = 64 * 1024 * 1024 + 1;
        load.mockResolvedValue(catalog.parseCatalog(JSON.stringify([row]), "firmware"));
        await button(wrapper, "Load first stable release page").trigger("click");
        await vi.waitFor(() => expect(wrapper.findAll("#download-release option")).toHaveLength(2));
        await wrapper.get("#download-release").setValue("100");
        await wrapper.get("#download-asset").setValue("200");
        expect(wrapper.get('[role="alert"]').text()).toContain("exceeds 64 MiB");
        expect(button(wrapper, "Fetch selected whole archive for review").attributes("disabled")).toBeDefined();
        expect(wrapper.get("#download-local-artifact").attributes("disabled")).toBeDefined();
        expect(fetch).not.toHaveBeenCalled();
        expect(inspect).not.toHaveBeenCalled();
        expect(wrapper.findAll("a").some((link) => link.text().includes("Official asset link"))).toBe(true);
    });
});
