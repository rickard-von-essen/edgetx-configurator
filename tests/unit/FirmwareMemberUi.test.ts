import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import FirmwareMemberPanel from "../../src/features/downloads/FirmwareMemberPanel.vue";
import DownloadsPanel from "../../src/features/downloads/DownloadsPanel.vue";
import { parseCatalog } from "../../src/features/downloads/catalog";
import * as catalog from "../../src/features/downloads/catalog";
import { inspectLocalArtifact } from "../../src/features/downloads/artifact";
import * as firmware from "../../src/features/downloads/firmware";
import * as digest from "../../src/services/storage/digest";
import * as browser from "../../src/services/storage/browser";
import { syntheticFirmware } from "../fixtures/downloads/firmware";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
function button(wrapper: VueWrapper, name: string) {
    const result = wrapper.findAll("button").find((item) => item.text() === name);
    if (!result) throw new Error(`Missing ${name}`);
    return result;
}
async function source() {
    const fixture = syntheticFirmware();
    const actualDigest = digest.sha256Blob;
    vi.spyOn(digest, "sha256Blob").mockImplementation(async (blob, signal) => {
        const actual = await actualDigest(blob, signal);
        return fixture.oracle[actual] ?? actual;
    });
    const releases = parseCatalog(JSON.stringify([fixture.row]), "firmware");
    const file = new File([new Uint8Array(fixture.bytes)], "local.zip");
    const artifact = await inspectLocalArtifact(file, { release: releases[0]!, asset: releases[0]!.assets[0]! });
    return { fixture, releases, artifact, file };
}
it("requires explicit inspection, target selection, extraction, acknowledgements and separate unchanged binary download", async () => {
    const { artifact } = await source();
    const inspect = vi.spyOn(firmware, "inspectFirmwareBundle");
    const extract = vi.spyOn(firmware, "extractPocketFirmware");
    const download = vi.spyOn(browser, "downloadOriginal").mockResolvedValue();
    const wrapper = mount(FirmwareMemberPanel, { props: { artifact, busy: false }, global });
    expect(inspect).not.toHaveBeenCalled();
    await button(wrapper, "Inspect pinned firmware bundle manifest").trigger("click");
    await vi.waitFor(() => expect(wrapper.find("#firmware-member-target").exists()).toBe(true));
    expect(wrapper.get<HTMLSelectElement>("#firmware-member-target").element.value).toBe("");
    expect(extract).not.toHaveBeenCalled();
    expect(button(wrapper, "Extract selected Pocket member for review").attributes("disabled")).toBeDefined();
    await wrapper.get("#firmware-member-target").setValue("pocket-");
    expect(extract).not.toHaveBeenCalled();
    await button(wrapper, "Extract selected Pocket member for review").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Pinned firmware binary review"]').exists()).toBe(true));
    expect(wrapper.get('[aria-label="Pinned firmware binary review"]').text()).toContain("not a vendor signature");
    expect(button(wrapper, "Download reviewed Pocket binary").attributes("disabled")).toBeDefined();
    await wrapper.get("#firmware-member-reviewed").setValue(true);
    await wrapper.get("#firmware-member-outside").setValue(true);
    await button(wrapper, "Prepare pinned firmware binary").trigger("click");
    expect(download).not.toHaveBeenCalled();
    await button(wrapper, "Download reviewed Pocket binary").trigger("click");
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
    expect(download.mock.calls[0]?.[0]).toMatchObject({ name: "pocket-def35ad.bin", size: 519580 });
    expect(wrapper.get('[aria-label="Firmware member status"]').text()).toContain("not confirmed saved");
    await wrapper.get("#firmware-member-reviewed").setValue(false);
    await wrapper.get("#firmware-member-reviewed").setValue(true);
    expect(button(wrapper, "Download reviewed Pocket binary").attributes("disabled")).toBeDefined();
    await wrapper.get("#firmware-member-target").setValue("");
    expect(wrapper.find('[aria-label="Pinned firmware binary review"]').exists()).toBe(false);
    expect(extract).toHaveBeenCalledOnce();
});
it("holds busy until cancellation/stale work settles and never publishes an old artifact's inspection", async () => {
    const { artifact } = await source();
    const inspected = await firmware.inspectFirmwareBundle(artifact);
    let finish: ((value: firmware.FirmwareInspection) => void) | undefined;
    const inspect = vi.spyOn(firmware, "inspectFirmwareBundle").mockImplementation(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    );
    const wrapper = mount(FirmwareMemberPanel, { props: { artifact, busy: false }, global });
    await button(wrapper, "Inspect pinned firmware bundle manifest").trigger("click");
    const signal = inspect.mock.calls[0]![1]!;
    await button(wrapper, "Cancel firmware member operation").trigger("click");
    expect(signal.aborted).toBe(true);
    expect(wrapper.emitted("busy")).toEqual([[true]]);
    finish!(inspected);
    await vi.waitFor(() => expect(wrapper.emitted("busy")).toEqual([[true], [false]]));
    expect(wrapper.find("#firmware-member-target").exists()).toBe(false);
    await button(wrapper, "Inspect pinned firmware bundle manifest").trigger("click");
    await wrapper.setProps({ artifact: undefined });
    expect(inspect.mock.calls[1]![1]?.aborted).toBe(true);
    finish!(inspected);
    await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
    expect(wrapper.find("#firmware-member-target").exists()).toBe(false);
    await wrapper.setProps({ artifact });
    await button(wrapper, "Inspect pinned firmware bundle manifest").trigger("click");
    wrapper.unmount();
    expect(inspect.mock.calls[2]![1]?.aborted).toBe(true);
    finish!(inspected);
});
it("shares child busy admission with parent catalog/file/opaque controls and leaves unknown files opaque", async () => {
    const { artifact, file, releases } = await source();
    const inspected = await firmware.inspectFirmwareBundle(artifact);
    vi.spyOn(catalog, "loadCatalog").mockResolvedValue(releases);
    let finish: ((value: firmware.FirmwareInspection) => void) | undefined;
    const inspect = vi.spyOn(firmware, "inspectFirmwareBundle").mockImplementation(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    );
    const wrapper = mount(DownloadsPanel, { global });
    await button(wrapper, "Load first stable release page").trigger("click");
    await vi.waitFor(() => expect(wrapper.findAll("#download-release option")).toHaveLength(2));
    await wrapper.get("#download-release").setValue("100");
    await wrapper.get("#download-asset").setValue("200");
    const input = wrapper.get<HTMLInputElement>("#download-local-artifact");
    Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
    await input.trigger("change");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Artifact integrity review"]').exists()).toBe(true));
    await button(wrapper, "Inspect pinned firmware bundle manifest").trigger("click");
    expect(wrapper.get("#download-release").attributes("disabled")).toBeDefined();
    expect(wrapper.get("#download-local-artifact").attributes("disabled")).toBeDefined();
    await button(wrapper, "Cancel firmware member operation").trigger("click");
    expect(wrapper.get("#download-release").attributes("disabled")).toBeDefined();
    finish!(inspected);
    await vi.waitFor(() => expect(wrapper.get("#download-release").attributes("disabled")).toBeUndefined());
    expect(inspect).toHaveBeenCalledOnce();
    await wrapper.get("#download-asset").setValue("");
    Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
    await input.trigger("change");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Artifact integrity review"]').exists()).toBe(true));
    expect(wrapper.text()).toContain("Other artifacts remain opaque");
    expect(wrapper.findAll("button").some((item) => item.text() === "Inspect pinned firmware bundle manifest")).toBe(
        false,
    );
    expect(inspect).toHaveBeenCalledOnce();
});
