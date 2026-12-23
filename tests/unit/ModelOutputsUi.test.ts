import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import ModelOutputsPanel from "../../src/features/models/ModelOutputsPanel.vue";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";
import { MODEL_OUTPUT_DEFAULTS } from "../../src/features/models/modelOutputs";
import type { ModelOutputValues, ModelOutputsEditorSnapshot } from "../../src/features/models/modelOutputs";
import * as outputs from "../../src/features/models/modelOutputs";

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());
const profileId = POCKET_2_12_4.id;
const global = { stubs: { UButton: { template: "<button><slot /></button>" } } };
const outputRow = (channel: number, patch: Partial<ModelOutputValues> = {}) =>
    `  ${channel}:\n` +
    Object.entries({ ...MODEL_OUTPUT_DEFAULTS, name: `C${channel}`, ...patch })
        .map(([key, value]) => `    ${key}: ${typeof value === "string" ? JSON.stringify(value) : value}\n`)
        .join("");
const source = (rows = outputRow(0), extended = 0) =>
    `semver: 2.12.4\nheader: {name: Trainer}\nextendedLimits: ${extended} # retained\n` +
    (rows ? `limitData:\n${rows}` : "") +
    "opaque: retained\n";
function document(text: string) {
    return inspectNativeYaml(new TextEncoder().encode(text), { profileId });
}
function panel(text = source(), overrides: { profileId?: string; disabled?: boolean } = {}) {
    const original = document(text);
    const wrapper = mount(ModelOutputsPanel, { props: { document: original, profileId, ...overrides }, global });
    return { wrapper, original, text };
}
function element(wrapper: VueWrapper, id: string) {
    return wrapper.get(`[data-testid="${id}"]`);
}
function draftState(wrapper: VueWrapper) {
    return element(wrapper, "outputs-state").text();
}
async function forceClick(wrapper: VueWrapper, id: string) {
    const button = element(wrapper, id);
    button.element.removeAttribute("disabled");
    await button.trigger("click");
}
async function apply(wrapper: VueWrapper) {
    await element(wrapper, "outputs-reviewed").setValue(true);
    await element(wrapper, "outputs-apply").trigger("click");
}
async function stage(wrapper: VueWrapper, channel: number, field: string, value: string) {
    await element(wrapper, "outputs-channel").setValue(String(channel));
    await element(wrapper, `outputs-${field}`).setValue(value);
    await element(wrapper, "outputs-stage-row").trigger("click");
}
function dirty(wrapper: VueWrapper) {
    return wrapper.emitted("dirty")?.at(-1)?.[0];
}
function editorSnapshot(wrapper: VueWrapper) {
    return wrapper.emitted("change")?.at(-1)?.[0] as ModelOutputsEditorSnapshot | undefined;
}

describe("source-qualified RAM-only Outputs UI", () => {
    it("publishes only complete applied snapshots with pending/staged guards, including history/source/profile/reset transitions, without self-invalidating on disabled feedback", async () => {
        const { wrapper } = panel(source(outputRow(0) + outputRow(31)));
        await flushPromises();
        expect(editorSnapshot(wrapper)).toMatchObject({
            state: { dirty: false, revision: 0 },
            plan: { changes: [] },
            pending: false,
        });
        await element(wrapper, "outputs-channel").setValue("0");
        await element(wrapper, "outputs-offset").setValue("2");
        expect(editorSnapshot(wrapper)).toMatchObject({
            state: { dirty: false },
            plan: { changes: [] },
            pending: true,
        });
        await element(wrapper, "outputs-stage-row").trigger("click");
        expect(editorSnapshot(wrapper)).toMatchObject({ plan: { changes: [] }, pending: true });
        await apply(wrapper);
        expect(editorSnapshot(wrapper)).toMatchObject({
            state: { dirty: true, undoSteps: 1 },
            plan: { changes: [{ channel: 0, values: { offset: 20 } }] },
            pending: false,
        });
        const snapshot = editorSnapshot(wrapper);
        const eventCount = wrapper.emitted("change")?.length;
        await wrapper.setProps({ disabled: true });
        expect(editorSnapshot(wrapper)).toBe(snapshot);
        expect(wrapper.emitted("change")).toHaveLength(eventCount!);
        await wrapper.setProps({ disabled: false });
        await element(wrapper, "outputs-undo").trigger("click");
        expect(editorSnapshot(wrapper)).toMatchObject({
            state: { dirty: false },
            plan: { changes: [] },
            pending: false,
        });
        await element(wrapper, "outputs-redo").trigger("click");
        expect(editorSnapshot(wrapper)?.plan?.changes[0]?.values.offset).toBe(20);
        await element(wrapper, "outputs-extended").setValue("1");
        expect(editorSnapshot(wrapper)?.pending).toBe(true);
        expect(editorSnapshot(wrapper)?.plan?.extendedLimits).toBeUndefined();
        await element(wrapper, "outputs-discard-staged").trigger("click");
        expect(editorSnapshot(wrapper)?.pending).toBe(false);
        await element(wrapper, "outputs-reset").trigger("click");
        expect(editorSnapshot(wrapper)).toMatchObject({
            state: { dirty: false },
            plan: { changes: [] },
            pending: false,
        });
        await wrapper.setProps({ document: document(source(outputRow(31))) });
        expect(editorSnapshot(wrapper)).toMatchObject({
            state: { dirty: false },
            plan: { changes: [] },
            pending: false,
        });
        await wrapper.setProps({ profileId: undefined });
        expect(editorSnapshot(wrapper)).toEqual({ state: undefined, plan: undefined, pending: false });
        wrapper.unmount();
        expect(editorSnapshot(wrapper)).toEqual({ state: undefined, plan: undefined, pending: false });
    });

    it("surfaces unexpected plan projection failures and does not publish an earlier or fallback plan", async () => {
        const draft = outputs.createModelOutputsDraft(new TextEncoder().encode(source()), { profileId });
        vi.spyOn(outputs, "createModelOutputsDraft").mockReturnValue({
            ...draft,
            plan() {
                throw new Error("Unexpected source-bound projection failure");
            },
        });
        const { wrapper } = panel();
        await flushPromises();
        expect(element(wrapper, "outputs-error").text()).toContain("Unexpected source-bound projection failure");
        expect(editorSnapshot(wrapper)).toMatchObject({ state: { qualified: true }, plan: undefined, pending: false });
        expect(dirty(wrapper)).toBe(false);
    });

    it("reports a review failure after an accepted atomic apply without claiming RAM/history were unchanged", async () => {
        const draft = outputs.createModelOutputsDraft(new TextEncoder().encode(source()), { profileId });
        let reads = 0;
        vi.spyOn(outputs, "createModelOutputsDraft").mockReturnValue({
            ...draft,
            plan() {
                if (reads++) throw new Error("Complete projection unavailable after apply");
                return draft.plan();
            },
        });
        const { wrapper } = panel();
        await stage(wrapper, 0, "offset", "2");
        await apply(wrapper);
        expect(element(wrapper, "outputs-error").text()).toContain("Complete projection unavailable after apply");
        expect(element(wrapper, "outputs-status").text()).toContain("RAM batch accepted");
        expect(editorSnapshot(wrapper)).toMatchObject({
            state: { dirty: true, undoSteps: 1 },
            plan: undefined,
            pending: true,
        });
        expect(dirty(wrapper)).toBe(true);
    });

    it("explicitly materializes one omitted complete default row, then edits and reviews all eight final fields without a writer", async () => {
        const { wrapper, original, text } = panel(source(""));
        expect(element(wrapper, "outputs-channel").element).toHaveProperty("value", "");
        expect(wrapper.get("#outputs-channel").findAll("option")).toHaveLength(33);
        expect(dirty(wrapper)).toBe(false);
        await element(wrapper, "outputs-channel").setValue("31");
        expect(dirty(wrapper)).toBe(false);
        expect(draftState(wrapper)).toContain("undo 0");
        expect(wrapper.find("#outputs-offset").exists()).toBe(false);
        await element(wrapper, "outputs-materialize").trigger("click");
        expect(dirty(wrapper)).toBe(true);
        expect(draftState(wrapper)).toContain("undo 0");
        const proposed = element(wrapper, "outputs-staged-31").text();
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
            expect(proposed).toContain(label);
        expect(proposed).toContain("1500 µs");
        expect(proposed).toContain("materialize source-proven defaults");
        expect(wrapper.find("#outputs-offset").exists()).toBe(false);
        await forceClick(wrapper, "outputs-apply");
        expect(draftState(wrapper)).toContain("undo 0");
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 1");
        expect(element(wrapper, "outputs-applied-31").text()).toContain("materialized");
        expect(element(wrapper, "outputs-offset").element).toHaveProperty("value", "0.0");
        await element(wrapper, "outputs-offset").setValue("12.3");
        await element(wrapper, "outputs-center").setValue("1501");
        await element(wrapper, "outputs-name").setValue("Tail");
        await element(wrapper, "outputs-direction").setValue("1");
        await element(wrapper, "outputs-linear-subtrim").setValue("1");
        await element(wrapper, "outputs-stage-row").trigger("click");
        expect(element(wrapper, "outputs-staged-31").text()).toContain("Subtrim: 123 native; 12.3%");
        expect(element(wrapper, "outputs-staged-31").text()).toContain("Center: 1 native; 1501 µs");
        expect(element(wrapper, "outputs-applied-31").text()).toContain('Name: ""');
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 2");
        expect(element(wrapper, "outputs-applied-31").text()).toContain('Name: "Tail"');
        expect(element(wrapper, "outputs-applied-31").text()).toContain("Direction: 1 native; Reversed");
        expect(element(wrapper, "outputs-applied-31").text()).toContain("Linear subtrim: 1 native flag");
        expect(
            wrapper.findAll("button").some((button) => /export|download|write|collection|prepare/i.test(button.text())),
        ).toBe(false);
        expect(wrapper.emitted("commit")).toBeUndefined();
        expect(new TextDecoder().decode(original.originalBytes())).toBe(text);
        expect(element(wrapper, "outputs-gate").text()).toContain("Companion");
    });

    it("queues distant CH1 and CH32 corrections with Extended disable into one reviewed atomic batch, never flag-only/clamping", async () => {
        const { wrapper } = panel(source(outputRow(0, { min: -500 }) + outputRow(31, { max: 500 }), 1));
        await element(wrapper, "outputs-extended").setValue("0");
        await apply(wrapper);
        expect(element(wrapper, "outputs-error").text()).toMatch(/limit|endpoint|range|minimum/i);
        expect(draftState(wrapper)).toContain("undo 0");
        expect(element(wrapper, "outputs-applied-plan").text()).toContain("Current Extended limits: 1");
        expect(element(wrapper, "outputs-extended").element).toHaveProperty("value", "0");
        await stage(wrapper, 0, "min", "-100");
        expect(draftState(wrapper)).toContain("undo 0");
        await stage(wrapper, 31, "max", "100");
        expect(element(wrapper, "outputs-batch-review").text()).toContain("proposed final Extended limits: 0");
        expect(wrapper.get('[aria-label="Complete staged output values"]').findAll("tbody tr")).toHaveLength(2);
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 1");
        expect(element(wrapper, "outputs-applied-plan").text()).toContain("Current Extended limits: 0");
        expect(element(wrapper, "outputs-applied-0").text()).toContain("Minimum: 0 native; -100.0%");
        expect(element(wrapper, "outputs-applied-31").text()).toContain("Maximum: 0 native; 100.0%");
        await element(wrapper, "outputs-undo").trigger("click");
        expect(element(wrapper, "outputs-applied-plan").text()).toContain("Current Extended limits: 1");
        expect(wrapper.find('[data-testid="outputs-applied-0"]').exists()).toBe(false);
        expect(dirty(wrapper)).toBe(false);
        await element(wrapper, "outputs-redo").trigger("click");
        expect(draftState(wrapper)).toContain("undo 1");
        expect(element(wrapper, "outputs-applied-plan").text()).toContain("Current Extended limits: 0");
    });

    it("validates staging against the candidate Extended flag without silently changing or rounding endpoints", async () => {
        const { wrapper } = panel();
        await element(wrapper, "outputs-extended").setValue("1");
        await stage(wrapper, 0, "min", "-150.0");
        expect(element(wrapper, "outputs-staged-0").text()).toContain("Minimum: -500 native; -150.0%");
        expect(draftState(wrapper)).toContain("undo 0");
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 1");
        expect(element(wrapper, "outputs-applied-0").text()).toContain("Minimum: -500 native; -150.0%");
        expect(element(wrapper, "outputs-applied-plan").text()).toContain("Current Extended limits: 1");
    });

    it("retains finer-than-0.1%, noninteger center and invalid name text, blocking forced selection/history/review/apply until explicit discard", async () => {
        const { wrapper } = panel(source(outputRow(0) + outputRow(31)));
        await stage(wrapper, 0, "offset", "1");
        await apply(wrapper);
        await element(wrapper, "outputs-undo").trigger("click");
        expect(draftState(wrapper)).toContain("redo 1");
        for (const [field, value] of [
            ["offset", "0.01"],
            ["center", "1500.5"],
            ["name", "é"],
            ["name", "ABCDE"],
        ]) {
            await element(wrapper, `outputs-${field}`).setValue(value);
            await element(wrapper, "outputs-stage-row").trigger("click");
            expect(wrapper.find('[data-testid="outputs-error"]').exists()).toBe(true);
            expect(element(wrapper, `outputs-${field}`).element).toHaveProperty("value", value);
            expect(draftState(wrapper)).toContain("redo 1");
            const channel = element(wrapper, "outputs-channel");
            channel.element.removeAttribute("disabled");
            await channel.setValue("31");
            expect(channel.element).toHaveProperty("value", "0");
            for (const id of ["outputs-redo", "outputs-undo", "outputs-reset", "outputs-apply"])
                await forceClick(wrapper, id);
            const ack = element(wrapper, "outputs-reviewed");
            ack.element.removeAttribute("disabled");
            await ack.setValue(true);
            expect(ack.element).toHaveProperty("checked", false);
            expect(draftState(wrapper)).toContain("redo 1");
            expect(dirty(wrapper)).toBe(true);
            await element(wrapper, "outputs-discard-pending").trigger("click");
            expect(element(wrapper, `outputs-${field}`).element).not.toHaveProperty("value", value);
            expect(dirty(wrapper)).toBe(false);
        }
        await element(wrapper, "outputs-redo").trigger("click");
        expect(element(wrapper, "outputs-applied-0").text()).toContain("Subtrim: 10 native; 1.0%");
    });

    it("invalidates acknowledgement on row replacement, channel selection, flag changes and pending text; stages without implicit commits", async () => {
        const { wrapper } = panel(source(outputRow(0) + outputRow(31)));
        await stage(wrapper, 0, "offset", "2");
        await element(wrapper, "outputs-reviewed").setValue(true);
        await element(wrapper, "outputs-offset").setValue("3");
        expect(element(wrapper, "outputs-reviewed").element).toHaveProperty("checked", false);
        await forceClick(wrapper, "outputs-apply");
        expect(draftState(wrapper)).toContain("undo 0");
        expect(element(wrapper, "outputs-stage-row").text()).toContain("Replace selected staged");
        await element(wrapper, "outputs-stage-row").trigger("click");
        expect(wrapper.get('[aria-label="Complete staged output values"]').findAll("tbody tr")).toHaveLength(1);
        expect(element(wrapper, "outputs-staged-0").text()).toContain("Subtrim: 30 native; 3.0%");
        await element(wrapper, "outputs-reviewed").setValue(true);
        await element(wrapper, "outputs-channel").setValue("31");
        expect(element(wrapper, "outputs-reviewed").element).toHaveProperty("checked", false);
        expect(wrapper.find('[data-testid="outputs-staged-0"]').exists()).toBe(true);
        await element(wrapper, "outputs-reviewed").setValue(true);
        await element(wrapper, "outputs-extended").setValue("1");
        expect(element(wrapper, "outputs-reviewed").element).toHaveProperty("checked", false);
        await forceClick(wrapper, "outputs-apply");
        expect(draftState(wrapper)).toContain("undo 0");
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 1");
    });

    it("enforces disabled/profile/membership guards in forced handlers, preserving applied, pending and staged state", async () => {
        const { wrapper } = panel(source(outputRow(0) + outputRow(31)));
        await stage(wrapper, 0, "offset", "2");
        await element(wrapper, "outputs-reviewed").setValue(true);
        await wrapper.setProps({ disabled: true });
        expect(element(wrapper, "outputs-reviewed").element).toHaveProperty("checked", false);
        for (const id of [
            "outputs-apply",
            "outputs-stage-row",
            "outputs-discard-staged",
            "outputs-discard-pending",
            "outputs-reset",
            "outputs-undo",
            "outputs-redo",
        ])
            await forceClick(wrapper, id);
        const input = element(wrapper, "outputs-offset");
        input.element.removeAttribute("disabled");
        await input.setValue("99");
        expect(input.element).toHaveProperty("value", "2.0");
        const flag = element(wrapper, "outputs-extended");
        flag.element.removeAttribute("disabled");
        await flag.setValue("1");
        expect(flag.element).toHaveProperty("value", "");
        const channel = element(wrapper, "outputs-channel");
        channel.element.removeAttribute("disabled");
        await channel.setValue("31");
        expect(channel.element).toHaveProperty("value", "0");
        expect(draftState(wrapper)).toContain("undo 0");
        expect(draftState(wrapper)).toContain("1 staged rows");
        await wrapper.setProps({ disabled: false });
        const select = wrapper.get<HTMLSelectElement>("#outputs-channel").element;
        select.add(new Option("Forged channel", "32"));
        await element(wrapper, "outputs-channel").setValue("32");
        expect(select.value).toBe("0");
        expect(element(wrapper, "outputs-error").text()).toContain("foreign channel");
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 1");
        await element(wrapper, "outputs-offset").setValue("5");
        await wrapper.setProps({ disabled: true });
        await forceClick(wrapper, "outputs-discard-pending");
        expect(element(wrapper, "outputs-offset").element).toHaveProperty("value", "5");
        await wrapper.setProps({ profileId: "foreign" });
        expect(wrapper.find("#outputs-channel").exists()).toBe(false);
        expect(element(wrapper, "outputs-error").text()).toContain("source-qualified Pocket");
        expect(dirty(wrapper)).toBe(false);
        const foreign = panel(source(), { profileId: "" }).wrapper;
        expect(foreign.find("#outputs-channel").exists()).toBe(false);
        expect(dirty(foreign)).toBe(false);
    });

    it("invalidates source/profile local text, staged commands and reviews and emits accurate dirty state including unmount", async () => {
        const { wrapper } = panel();
        await stage(wrapper, 0, "offset", "2");
        await element(wrapper, "outputs-reviewed").setValue(true);
        await wrapper.setProps({ document: document(source(outputRow(31))) });
        expect(dirty(wrapper)).toBe(false);
        expect(draftState(wrapper)).toContain("0 staged rows");
        expect(element(wrapper, "outputs-channel").element).toHaveProperty("value", "");
        expect(element(wrapper, "outputs-reviewed").element).toHaveProperty("checked", false);
        await stage(wrapper, 31, "offset", "4");
        await apply(wrapper);
        await element(wrapper, "outputs-name").setValue("Wait");
        await wrapper.setProps({ profileId: undefined });
        expect(dirty(wrapper)).toBe(false);
        expect(wrapper.find("#outputs-channel").exists()).toBe(false);
        await wrapper.setProps({ profileId });
        expect(draftState(wrapper)).toContain("undo 0");
        expect(dirty(wrapper)).toBe(false);
        await element(wrapper, "outputs-channel").setValue("31");
        expect(element(wrapper, "outputs-name").element).toHaveProperty("value", "C31");
        await element(wrapper, "outputs-offset").setValue("1");
        expect(dirty(wrapper)).toBe(true);
        wrapper.unmount();
        expect(dirty(wrapper)).toBe(false);
    });

    it("explicitly discards pending/staged work without losing earlier applied RAM/history, then guards undo/redo/reset", async () => {
        const { wrapper } = panel();
        await stage(wrapper, 0, "offset", "2");
        await apply(wrapper);
        await element(wrapper, "outputs-name").setValue("New");
        await element(wrapper, "outputs-stage-row").trigger("click");
        await element(wrapper, "outputs-center").setValue("1500.01");
        for (const id of ["outputs-undo", "outputs-redo", "outputs-reset", "outputs-discard-staged"])
            await forceClick(wrapper, id);
        expect(draftState(wrapper)).toContain("undo 1");
        expect(draftState(wrapper)).toContain("1 staged rows");
        await element(wrapper, "outputs-discard-pending").trigger("click");
        expect(element(wrapper, "outputs-name").element).toHaveProperty("value", "New");
        await forceClick(wrapper, "outputs-reset");
        expect(draftState(wrapper)).toContain("undo 1");
        await element(wrapper, "outputs-discard-staged").trigger("click");
        expect(draftState(wrapper)).toContain("undo 1");
        expect(dirty(wrapper)).toBe(true);
        expect(element(wrapper, "outputs-name").element).toHaveProperty("value", "C0");
        expect(element(wrapper, "outputs-applied-0").text()).toContain("Subtrim: 20 native; 2.0%");
        await element(wrapper, "outputs-undo").trigger("click");
        expect(dirty(wrapper)).toBe(false);
        expect(draftState(wrapper)).toContain("redo 1");
        await element(wrapper, "outputs-redo").trigger("click");
        expect(dirty(wrapper)).toBe(true);
        await element(wrapper, "outputs-reset").trigger("click");
        expect(dirty(wrapper)).toBe(false);
        expect(draftState(wrapper)).toContain("undo 0, redo 0");
        expect(element(wrapper, "outputs-channel").element).toHaveProperty("value", "");
    });

    it("keeps GV/non-ASCII/curve/incomplete contexts opaque/read-only and rejects materialization of an existing row", async () => {
        const rows =
            outputRow(0).replace("min: 0", "min: GV1") +
            outputRow(1, { name: "café" }) +
            outputRow(2, { curve: -2 }) +
            outputRow(3).replace("    max: 0\n", "") +
            outputRow(4, { symetrical: 1 }).replace("symetrical: 1", "symetrical: 2") +
            outputRow(31);
        const { wrapper, original, text } = panel(source(rows));
        for (const channel of [0, 1, 2, 3, 4]) {
            await element(wrapper, "outputs-channel").setValue(String(channel));
            expect(element(wrapper, "outputs-selected-state").text()).toContain("opaque/read-only");
            expect(wrapper.find("#outputs-offset").exists()).toBe(false);
            expect(wrapper.find("#outputs-materialize").exists()).toBe(false);
        }
        expect(element(wrapper, "outputs-inventory-0").text()).toContain("GV1");
        expect(element(wrapper, "outputs-inventory-1").text()).toContain("café");
        expect(element(wrapper, "outputs-inventory-2").text()).toContain("Curve: -2");
        expect(wrapper.text()).not.toContain("symetrical");
        const flag = element(wrapper, "outputs-extended");
        flag.element.removeAttribute("disabled");
        await flag.setValue("0");
        expect(flag.element).toHaveProperty("value", "");
        expect(dirty(wrapper)).toBe(false);
        await stage(wrapper, 31, "offset", "1");
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 1");
        expect(element(wrapper, "outputs-inventory-0").text()).toContain("GV1");
        expect(new TextDecoder().decode(original.originalBytes())).toBe(text);
        expect(
            wrapper.findAll("button").some((button) => /export|download|write|collection/i.test(button.text())),
        ).toBe(false);
    });

    it("accepts zero/equal endpoints and independent subtrim without inventing an offset-within-travel condition", async () => {
        const { wrapper } = panel();
        await element(wrapper, "outputs-channel").setValue("0");
        await element(wrapper, "outputs-min").setValue("0");
        await element(wrapper, "outputs-max").setValue("0");
        await element(wrapper, "outputs-offset").setValue("100");
        await element(wrapper, "outputs-stage-row").trigger("click");
        await apply(wrapper);
        expect(draftState(wrapper)).toContain("undo 1");
        expect(element(wrapper, "outputs-applied-0").text()).toContain("Minimum: 1000 native; 0.0%");
        expect(element(wrapper, "outputs-applied-0").text()).toContain("Maximum: -1000 native; 0.0%");
        expect(element(wrapper, "outputs-applied-0").text()).toContain("Subtrim: 1000 native; 100.0%");
    });
});
