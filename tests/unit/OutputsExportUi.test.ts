import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import OutputsExportPanel from "../../src/features/models/OutputsExportPanel.vue";
import { createModelOutputsDraft } from "../../src/features/models/modelOutputs";
import type { ModelOutputsEditorSnapshot } from "../../src/features/models/modelOutputs";
import * as exporting from "../../src/features/models/modelOutputsExport";
import * as companion from "../../src/features/companion/document";
import * as browser from "../../src/services/storage/browser";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import type { RawWorkspace, WorkspaceFile } from "../../src/features/workspaces/workspace";
import { readBlobBytes } from "../../src/services/storage/snapshot";
import { modelApplyFixtureBytes } from "./helpers/modelApplyFixtures";
import { memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const profileId = "pocket-elrs-2.12.4";
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const bytes = async (blob: Blob) => new Uint8Array(await readBlobBytes(blob));
const equal = (actual: Uint8Array, expected: Uint8Array) => expect([...actual]).toEqual([...expected]);
async function source(kind: "native" | "companion" = "native", edited = true) {
    let workspace: RawWorkspace;
    let archive: Uint8Array | undefined;
    if (kind === "companion") {
        archive = new Uint8Array(
            readFileSync(
                resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pocket-2.12.4/companion/pocket.etx"),
            ),
        );
        workspace = await companion.openEtxDocument(new Blob([new Uint8Array(archive)]), "pocket.etx");
    } else {
        workspace = await captureWorkspace({
            kind: "files",
            name: "Outputs",
            files: [memoryFile("model07.yml", [modelApplyFixtureBytes("MODELS/model07.yml")])],
        });
    }
    const file = workspace.entries.find((entry) => entry.kind === "file" && entry.name === "model07.yml") as
        WorkspaceFile | undefined;
    if (!file?.data) throw new Error("Missing captured Outputs model");
    const original = await bytes(file.data);
    const draft = createModelOutputsDraft(original, { profileId });
    if (edited) {
        draft.apply({
            rows: [
                { kind: "materialize", channel: 0 },
                { kind: "materialize", channel: 31 },
            ],
        });
        draft.apply({
            rows: [
                { kind: "update", channel: 0, values: { name: "Ail", min: -500, offset: 1, ppmCenter: 1, revert: 1 } },
                { kind: "update", channel: 31, values: { name: "Tail", max: 500, symetrical: 1 } },
            ],
            extendedLimits: 1,
        });
    }
    const snapshot = (): ModelOutputsEditorSnapshot => ({ state: draft.state(), plan: draft.plan(), pending: false });
    return {
        props: { workspace, file, profileId, snapshot: snapshot(), disabled: false },
        draft,
        snapshot,
        original,
        archive,
    };
}
function item(wrapper: VueWrapper, id: string) {
    return wrapper.get(`[data-testid="outputs-export-${id}"]`);
}
async function force(wrapper: VueWrapper, id: string) {
    const button = item(wrapper, id);
    button.element.removeAttribute("disabled");
    await button.trigger("click");
}
async function review(wrapper: VueWrapper) {
    await item(wrapper, "reviewed").setValue(true);
    await item(wrapper, "offline").setValue(true);
}
async function prepare(wrapper: VueWrapper) {
    await review(wrapper);
    await item(wrapper, "prepare").trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="outputs-export-prepared"]').exists()).toBe(true));
}
const preparedExists = (wrapper: VueWrapper) => wrapper.find('[data-testid="outputs-export-prepared"]').exists();

describe("independent qualified complete Outputs offline export", () => {
    it.each(["native", "companion"] as const)(
        "prepares and downloads actual %s no-op and complete materialized/edited plans without changing source or dirty state",
        async (kind) => {
            const context = await source(kind, false);
            let downloaded: Uint8Array | undefined;
            let filename: string | undefined;
            vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
                downloaded = await bytes(await request.getBlob());
                filename = request.name;
            });
            const wrapper = mount(OutputsExportPanel, { props: context.props, global });
            expect(item(wrapper, "plan").text()).toContain("No final row differences");
            expect(item(wrapper, "panel").text()).toContain(context.props.file.name);
            await prepare(wrapper);
            expect(downloaded).toBeUndefined();
            expect(item(wrapper, "prepared").text()).toContain("Model no-op: exact captured bytes retained.");
            await item(wrapper, "download").trigger("click");
            await vi.waitFor(() => expect(downloaded).toBeDefined());
            equal(downloaded!, context.archive ?? context.original);
            expect(filename).toBe(kind === "companion" ? "pocket.etx" : "model07.yml");
            context.draft.apply({
                rows: [
                    { kind: "materialize", channel: 0 },
                    { kind: "materialize", channel: 31 },
                ],
            });
            context.draft.apply({
                rows: [
                    {
                        kind: "update",
                        channel: 0,
                        values: { name: "Ail", min: -500, offset: 1, ppmCenter: 1, revert: 1 },
                    },
                    { kind: "update", channel: 31, values: { name: "Tail", max: 500, symetrical: 1 } },
                ],
                extendedLimits: 1,
            });
            await wrapper.setProps({ snapshot: context.snapshot() });
            expect(preparedExists(wrapper)).toBe(false);
            expect(item(wrapper, "state").text()).toContain("final global flag command 1");
            const row = item(wrapper, "row-0").text();
            for (const label of [
                "Minimum:",
                "Maximum:",
                "Subtrim:",
                "Center:",
                "Name:",
                "Direction:",
                "Linear subtrim:",
                "Curve:",
            ])
                expect(row).toContain(label);
            expect(row).toContain("Minimum: -500 native; -150.0%");
            expect(row).toContain("Subtrim: 1 native; 0.1%");
            expect(row).toContain("Center: 1 native; 1501 µs");
            expect(item(wrapper, "row-31").text()).toContain("Maximum: 500 native; 150.0%");
            expect(item(wrapper, "row-31").text()).toContain("default-row materialization");
            downloaded = undefined;
            await prepare(wrapper);
            expect(item(wrapper, "prepared").text()).toMatch(/Original model SHA-256: [a-f0-9]{64}/u);
            await item(wrapper, "download").trigger("click");
            await vi.waitFor(() => expect(downloaded).toBeDefined());
            if (kind === "companion") {
                const originalMembers = unzipSync(context.archive!);
                const outputMembers = unzipSync(downloaded!);
                equal(outputMembers[context.props.file.path]!, context.draft.draftBytes());
                for (const [path, member] of Object.entries(originalMembers))
                    if (path !== context.props.file.path) equal(outputMembers[path]!, member);
            } else equal(downloaded!, context.draft.draftBytes());
            equal(await bytes(context.props.file.data!), context.original);
            expect(context.draft.state().dirty).toBe(true);
            expect(wrapper.emitted("dirty")).toBeUndefined();
            expect(wrapper.emitted("commit")).toBeUndefined();
            expect(item(wrapper, "status").text()).toContain("unconfirmed");
            expect(wrapper.findAll("button").some((button) => /source|radio|collection/i.test(button.text()))).toBe(
                false,
            );
        },
    );

    it("requires independent full-plan and offline-destination acknowledgements, then invalidates prepared bytes when either review changes", async () => {
        const { props, draft } = await source();
        const wrapper = mount(OutputsExportPanel, { props, global });
        await force(wrapper, "prepare");
        expect(item(wrapper, "error").text()).toContain("independently acknowledge");
        await item(wrapper, "reviewed").setValue(true);
        await force(wrapper, "prepare");
        expect(preparedExists(wrapper)).toBe(false);
        expect(draft.state().dirty).toBe(true);
        await item(wrapper, "offline").setValue(true);
        await item(wrapper, "prepare").trigger("click");
        await vi.waitFor(() => expect(preparedExists(wrapper)).toBe(true));
        await item(wrapper, "reviewed").setValue(false);
        expect(preparedExists(wrapper)).toBe(false);
        expect(draft.state().dirty).toBe(true);
        await prepare(wrapper);
        await item(wrapper, "offline").setValue(false);
        expect(preparedExists(wrapper)).toBe(false);
        expect(item(wrapper, "status").text()).toContain("no saved output is confirmed");
    });

    it("invalidates snapshot/revision/pending/profile/file/workspace changes and guards forced pending or unsupported actions", async () => {
        const context = await source();
        const wrapper = mount(OutputsExportPanel, { props: context.props, global });
        for (const change of [
            { snapshot: { ...context.snapshot(), pending: true } },
            { snapshot: { ...context.snapshot(), state: { ...context.draft.state(), revision: 99 } } },
            { snapshot: context.snapshot() },
            { profileId: "" },
            { file: { ...context.props.file } },
            { workspace: { ...context.props.workspace } },
        ]) {
            await wrapper.setProps(context.props);
            await prepare(wrapper);
            await wrapper.setProps(change);
            expect(preparedExists(wrapper)).toBe(false);
            expect(item(wrapper, "reviewed").element).toHaveProperty("checked", false);
            expect(item(wrapper, "offline").element).toHaveProperty("checked", false);
        }
        await wrapper.setProps({ ...context.props, snapshot: { ...context.snapshot(), pending: true } });
        for (const id of ["reviewed", "offline"]) {
            const checkbox = item(wrapper, id);
            checkbox.element.removeAttribute("disabled");
            await checkbox.setValue(true);
            expect(checkbox.element).toHaveProperty("checked", false);
        }
        await force(wrapper, "prepare");
        expect(preparedExists(wrapper)).toBe(false);
        expect(item(wrapper, "pending").text()).toContain("Pending or staged");
        await wrapper.setProps({ ...context.props, snapshot: undefined });
        await force(wrapper, "prepare");
        expect(preparedExists(wrapper)).toBe(false);
        expect(wrapper.text()).toContain("snapshot and source-bound plan");
    });

    it("guards forced disabled/profile/membership/filename handlers without clearing prepared bytes or the applied draft", async () => {
        const context = await source();
        const wrapper = mount(OutputsExportPanel, { props: context.props, global });
        const download = vi.spyOn(browser, "downloadOriginal").mockResolvedValue(undefined);
        await prepare(wrapper);
        await wrapper.setProps({ disabled: true });
        for (const id of ["prepare", "download", "discard"]) await force(wrapper, id);
        expect(download).not.toHaveBeenCalled();
        expect(preparedExists(wrapper)).toBe(true);
        const ack = item(wrapper, "reviewed");
        ack.element.removeAttribute("disabled");
        await ack.setValue(false);
        expect(ack.element).toHaveProperty("checked", true);
        for (const change of [
            { disabled: false, profileId: "foreign" },
            { profileId, workspace: { ...context.props.workspace, entries: [] } },
            { workspace: context.props.workspace, file: { ...context.props.file, name: "model7.yml" } },
        ]) {
            await wrapper.setProps(change);
            await force(wrapper, "prepare");
            expect(preparedExists(wrapper)).toBe(false);
        }
        expect(context.draft.state().dirty).toBe(true);
    });

    it("does not abort or self-invalidate when its busy event feeds back as disabled, and retains busy until preparation settles", async () => {
        const context = await source();
        const result = await exporting.prepareOutputsExport(context.props.file, {
            profileId,
            plan: context.draft.plan(),
        });
        let release!: (value: typeof result) => void;
        let signal: AbortSignal | undefined;
        vi.spyOn(exporting, "prepareOutputsExport").mockImplementation((_file, options) => {
            signal = options.signal;
            return new Promise((resolve) => {
                release = resolve;
            });
        });
        const wrapper = mount(OutputsExportPanel, { props: context.props, global });
        await review(wrapper);
        await item(wrapper, "prepare").trigger("click");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        await wrapper.setProps({ disabled: true });
        expect(signal?.aborted).toBe(false);
        expect(item(wrapper, "reviewed").element).toHaveProperty("checked", true);
        await force(wrapper, "prepare");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        release(result);
        await vi.waitFor(() => expect(preparedExists(wrapper)).toBe(true));
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]);
        expect(item(wrapper, "prepared").text()).toContain("SHA-256");
        expect(context.draft.state().dirty).toBe(true);
    });

    it.each(["snapshot", "cancel", "unmount"] as const)(
        "rejects late %s preparation results and releases owned busy only at settle/unmount",
        async (change) => {
            const context = await source();
            const result = await exporting.prepareOutputsExport(context.props.file, {
                profileId,
                plan: context.draft.plan(),
            });
            let release!: (value: typeof result) => void;
            let signal: AbortSignal | undefined;
            vi.spyOn(exporting, "prepareOutputsExport").mockImplementation((_file, options) => {
                signal = options.signal;
                return new Promise((resolve) => {
                    release = resolve;
                });
            });
            const wrapper = mount(OutputsExportPanel, { props: context.props, global });
            await review(wrapper);
            await item(wrapper, "prepare").trigger("click");
            if (change === "snapshot") await wrapper.setProps({ snapshot: { ...context.snapshot(), pending: true } });
            else if (change === "cancel") {
                await wrapper.setProps({ disabled: true });
                await item(wrapper, "cancel").trigger("click");
                expect(item(wrapper, "status").text()).toContain("operation cancelled");
            } else wrapper.unmount();
            expect(signal?.aborted).toBe(true);
            expect(wrapper.emitted("busy")?.at(-1)).toEqual([change !== "unmount"]);
            release(result);
            await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
            if (change !== "unmount") expect(preparedExists(wrapper)).toBe(false);
            expect(context.draft.state().dirty).toBe(true);
        },
    );

    it("reports real hashing, capture and stale-plan failures without publishing output or hiding the error", async () => {
        const context = await source();
        const wrapper = mount(OutputsExportPanel, { props: context.props, global });
        vi.stubGlobal("crypto", undefined);
        await review(wrapper);
        await item(wrapper, "prepare").trigger("click");
        await vi.waitFor(() => expect(item(wrapper, "error").text()).toContain("SHA-256"));
        expect(preparedExists(wrapper)).toBe(false);
        vi.stubGlobal("crypto", webcrypto);
        const file = { ...context.props.file, size: context.props.file.data!.size + 1 };
        await wrapper.setProps({ file, workspace: { ...context.props.workspace, entries: [file] } });
        await review(wrapper);
        await item(wrapper, "prepare").trigger("click");
        await vi.waitFor(() => expect(item(wrapper, "error").text()).toContain("Complete, unambiguous"));
        const badPlan = { ...context.draft.plan(), originalBytes: new Uint8Array(context.draft.plan().originalBytes) };
        badPlan.originalBytes[0] = 0;
        await wrapper.setProps({ ...context.props, snapshot: { ...context.snapshot(), plan: badPlan } });
        await review(wrapper);
        await item(wrapper, "prepare").trigger("click");
        await vi.waitFor(() => expect(item(wrapper, "error").text()).toMatch(/source|original|bound|profile/i));
        expect(preparedExists(wrapper)).toBe(false);
        expect(context.draft.state().dirty).toBe(true);
    });

    it("fails genuine ETX provenance checks without native YAML fallback", async () => {
        const context = await source("companion");
        const native = vi.spyOn(exporting, "prepareOutputsExport");
        const wrapper = mount(OutputsExportPanel, {
            props: { ...context.props, workspace: { ...context.props.workspace } },
            global,
        });
        await review(wrapper);
        await item(wrapper, "prepare").trigger("click");
        await vi.waitFor(() => expect(item(wrapper, "error").text()).toContain("flags"));
        expect(native).not.toHaveBeenCalled();
        expect(preparedExists(wrapper)).toBe(false);
        expect(context.draft.state().dirty).toBe(true);
    });

    it("retains prepared bytes and dirty state after download failure, allows retry, and explicitly discards only the output", async () => {
        const context = await source();
        const download = vi
            .spyOn(browser, "downloadOriginal")
            .mockRejectedValueOnce(new Error("Download unavailable"))
            .mockResolvedValue(undefined);
        const wrapper = mount(OutputsExportPanel, { props: context.props, global });
        await prepare(wrapper);
        await item(wrapper, "download").trigger("click");
        await vi.waitFor(() => expect(item(wrapper, "error").text()).toContain("Download unavailable"));
        expect(preparedExists(wrapper)).toBe(true);
        expect(context.draft.state().dirty).toBe(true);
        await item(wrapper, "download").trigger("click");
        await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(2));
        expect(item(wrapper, "status").text()).toContain("unconfirmed");
        await item(wrapper, "discard").trigger("click");
        expect(preparedExists(wrapper)).toBe(false);
        expect(item(wrapper, "reviewed").element).toHaveProperty("checked", false);
        expect(context.draft.state().dirty).toBe(true);
    });

    it("rejects a late download getBlob after source change and retains busy through the download's own settle", async () => {
        const context = await source();
        let finish!: () => void;
        let getBlob!: () => Promise<Blob>;
        vi.spyOn(browser, "downloadOriginal").mockImplementation(async (request) => {
            getBlob = request.getBlob;
            await new Promise<void>((resolve) => {
                finish = resolve;
            });
            await request.getBlob();
        });
        const wrapper = mount(OutputsExportPanel, { props: context.props, global });
        await prepare(wrapper);
        await item(wrapper, "download").trigger("click");
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        await wrapper.setProps({ profileId: "" });
        expect(preparedExists(wrapper)).toBe(false);
        expect(wrapper.emitted("busy")?.at(-1)).toEqual([true]);
        await expect(getBlob()).rejects.toThrow("review changed");
        finish();
        await vi.waitFor(() => expect(wrapper.emitted("busy")?.at(-1)).toEqual([false]));
        expect(item(wrapper, "status").text()).not.toContain("Browser download requested");
        expect(context.draft.state().dirty).toBe(true);
    });
});
