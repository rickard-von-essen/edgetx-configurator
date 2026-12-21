import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import ModelInputReferencesPanel from "../../src/features/models/ModelInputReferencesPanel.vue";
import ModelBrowser from "../../src/features/models/ModelBrowser.vue";
import { inspectModelInputReferences } from "../../src/features/models/modelInputReferences";
import { inspectNativeYaml } from "../../src/domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../src/domain/edgetx/profile";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { memoryFile } from "./helpers/memoryStorage";

enableAutoUnmount(afterEach);
const original =
    'semver: 2.12.4\nheader:\n  name: Trainer\nexpoData:\n  - chn: 0\n    mode: 3\n    srcRaw: Ail\n    weight: I0\nmixData:\n  - srcRaw: "!I0"\n  - srcRaw: I31\n';
function inventory(text = original, profileId: string = profile.id) {
    return inspectModelInputReferences(inspectNativeYaml(new TextEncoder().encode(text), { profileId }), profileId);
}

describe("read-only Inputs reference inventory UI", () => {
    it("requires explicit native selection and distinguishes definitions, references, inversion and partial coverage", async () => {
        const wrapper = mount(ModelInputReferencesPanel, {
            props: { inventory: inventory(), prefix: "test", busy: false },
        });
        expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe("");
        expect(wrapper.find('[aria-label="Selected Input recognized impact"]').exists()).toBe(false);
        expect(wrapper.text()).toContain("Coverage is partial");
        expect(wrapper.get('[aria-label="Recognized Inputs location counts"]').text()).toContain(
            "3 recognized Input references",
        );
        await wrapper.get("select").setValue("0");
        expect(wrapper.get('[aria-label="Selected Input recognized impact"]').text()).toContain(
            "2 recognized affected reference locations",
        );
        const table = wrapper.get('[aria-label="Recognized Inputs definitions and references"]');
        expect(table.text()).toContain('["expoData",0,"chn"]');
        expect(table.text()).toContain("!I0 / I0 (inverted)");
        expect(table.findAll("td").filter((cell) => cell.text() === "Recognized affected location")).toHaveLength(2);
        await wrapper.get("select").setValue("31");
        expect(wrapper.get('[aria-label="Selected Input recognized impact"]').text()).toContain(
            "1 recognized affected reference locations",
        );
        expect(wrapper.text()).toContain("absence is not proved");
        expect(wrapper.findAll("button,input,textarea")).toHaveLength(0);
        expect(wrapper.emitted("draftGuard")).toBeUndefined();
        expect(wrapper.emitted("requestDiscard")).toBeUndefined();
        await wrapper.get("select").setValue("");
        expect(wrapper.find('[aria-label="Selected Input recognized impact"]').exists()).toBe(false);
    });
    it("guards busy, unavailable and forged choices and clears selection for replacement context", async () => {
        const wrapper = mount(ModelInputReferencesPanel, {
            props: { inventory: inventory(), prefix: "test", busy: false },
        });
        await wrapper.get("select").setValue("0");
        await wrapper.setProps({ busy: true });
        const select = wrapper.get<HTMLSelectElement>("select");
        select.element.disabled = false;
        await select.setValue("31");
        expect(select.element.value).toBe("0");
        expect(wrapper.get('[aria-label="Selected Input recognized impact"]').text()).toContain("Native I0");
        await wrapper.setProps({ busy: false });
        const forged = document.createElement("option");
        forged.value = "32";
        select.element.append(forged);
        await select.setValue("32");
        expect(wrapper.get('[role="alert"]').text()).toContain("declared native Input");
        expect(select.element.value).toBe("0");
        await wrapper.setProps({ inventory: inventory(original, "") });
        expect(select.element.value).toBe("");
        expect(select.attributes("disabled")).toBeDefined();
        select.element.disabled = false;
        await select.setValue("0");
        expect(wrapper.find('[aria-label="Selected Input recognized impact"]').exists()).toBe(false);
        expect(wrapper.text()).toContain("Unqualified context");
    });
    it("keeps unresolved raw text escaped and visibly truncated without changing the inventory", () => {
        const raw = "<b>" + "z".repeat(300);
        const unknown = inventory(original.replace('srcRaw: "!I0"', `srcRaw: ${JSON.stringify(raw)}`));
        const wrapper = mount(ModelInputReferencesPanel, {
            props: { inventory: unknown, prefix: "test", busy: false },
        });
        expect(wrapper.get('[aria-label="Unresolved Inputs reference locations"]').text()).toContain("<b>");
        expect(wrapper.text()).toContain("[display truncated; original retained]");
        expect(wrapper.find("b").exists()).toBe(false);
        expect(unknown.unresolved[0]!.raw).toBe(raw);
    });
    it("shows repeated source operands at their real def path with raw function/operand identity", async () => {
        const raw = "I0,!I0";
        const data = inventory(
            `semver: 2.12.4\nheader:\n  name: Trainer\nlogicalSw:\n  0:\n    func: FUNC_EQUAL\n    def: ${JSON.stringify(raw)}\n  1:\n    func: FUNC_FUTURE\n    def: I0,I31\n`,
        );
        const wrapper = mount(ModelInputReferencesPanel, {
            props: { inventory: data, prefix: "logical", busy: false },
        });
        await wrapper.get("select").setValue("0");
        expect(wrapper.get('[aria-label="Selected Input recognized impact"]').text()).toContain(
            "2 recognized affected reference locations",
        );
        const rows = wrapper.get('[aria-label="Recognized Inputs definitions and references"]').findAll("tbody tr");
        expect(rows).toHaveLength(2);
        expect(rows[0]!.text()).toContain('["logicalSw","0","def"]');
        expect(rows[0]!.text()).toContain("Source operand 1 / FUNC_EQUAL");
        expect(rows[1]!.text()).toContain("Source operand 2 / FUNC_EQUAL");
        expect(rows[1]!.text()).toContain("I0,!I0 / I0 (inverted)");
        expect(rows[1]!.text()).toContain("Operand raw value: !I0");
        expect(wrapper.get('[aria-label="Unresolved Inputs reference locations"]').text()).toContain("FUNC_FUTURE");
        expect(wrapper.text()).toContain("Switch/threshold/timer operands");
    });
    it("labels Diff/Expo parameter references at their real native value paths without adding a graph or edit controls", async () => {
        const data = inventory(
            'semver: 2.12.4\nheader:\n  name: Trainer\nexpoData:\n  - curve: {type: 0, value: I0}\nmixData:\n  - curve: {type: 1, value: "!I31"}\n  - curve: {type: 3, value: I0}\n',
        );
        const wrapper = mount(ModelInputReferencesPanel, {
            props: { inventory: data, prefix: "curve", busy: false },
        });
        expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe("");
        await wrapper.get("select").setValue("0");
        const table = wrapper.get('[aria-label="Recognized Inputs definitions and references"]');
        expect(table.text()).toContain('["expoData",0,"curve","value"]');
        expect(table.text()).toContain("Curve parameter source / Diff (native type 0)");
        expect(table.text()).toContain("Curve parameter source / Expo (native type 1)");
        expect(table.text()).toContain("!I31 / I31 (inverted)");
        expect(wrapper.get('[aria-label="Selected Input recognized impact"]').text()).toContain(
            "1 recognized affected reference locations",
        );
        expect(wrapper.get('[aria-label="Unresolved Inputs reference locations"]').text()).toContain(
            "Function/custom/missing/unknown curve context",
        );
        expect(wrapper.findAll("button,input,textarea,svg,img")).toHaveLength(0);
        expect(wrapper.emitted("draftGuard")).toBeUndefined();
    });
    it("shows special-function source positions and modes without treating other action operands as Inputs", async () => {
        const raw = "8,SrcRaw,I0,1";
        const data = inventory(
            `semver: 2.12.4\nheader:\n  name: Trainer\ncustomFn:\n  0:\n    func: VOLUME\n    def: "I0,1"\n  1:\n    func: ADJUST_GVAR\n    def: ${JSON.stringify(raw)}\n  2:\n    func: PLAY_SCRIPT\n    def: "I0,1,On"\n`,
        );
        const wrapper = mount(ModelInputReferencesPanel, {
            props: { inventory: data, prefix: "special", busy: false },
        });
        expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe("");
        await wrapper.get("select").setValue("0");
        const table = wrapper.get('[aria-label="Recognized Inputs definitions and references"]');
        expect(table.text()).toContain('["customFn","1","def"]');
        expect(table.text()).toContain("Special-function source / VOLUME");
        expect(table.text()).toContain("Special-function source / ADJUST_GVAR");
        expect(table.text()).toContain("SrcRaw");
        expect(table.text()).toContain("source operand 3");
        expect(table.text()).toContain(raw);
        expect(table.text()).not.toContain("undefined");
        expect(wrapper.get('[aria-label="Selected Input recognized impact"]').text()).toContain(
            "2 recognized affected reference locations",
        );
        expect(wrapper.get('[aria-label="Unresolved Inputs reference locations"]').text()).toContain("PLAY_SCRIPT");
        expect(wrapper.findAll("button,input,textarea,svg,img")).toHaveLength(0);
        expect(wrapper.emitted("draftGuard")).toBeUndefined();
    });
    it("resets browser impact on model/profile/source changes without acquiring a draft or altering captured bytes", async () => {
        const workspace = await captureWorkspace({
            kind: "files",
            name: "References",
            files: [memoryFile("model07.yml", [original]), memoryFile("model08.yml", [original])],
        });
        const wrapper = mount(ModelBrowser, {
            props: { workspace, busy: false },
            global: { stubs: { UButton: { template: "<button><slot /></button>" } } },
        });
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get("#model-profile").setValue(profile.id);
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model07.yml"]').exists()).toBe(true),
        );
        await wrapper.get('[aria-label="Inspect model file model07.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#model-0-input-impact").exists()).toBe(true));
        expect(wrapper.findComponent(ModelInputReferencesPanel).props("inventory").contextQualified).toBe(true);
        await wrapper.get("#model-0-input-impact").setValue("0");
        expect(wrapper.find('[aria-label="Selected Input recognized impact"]').exists()).toBe(true);
        expect(wrapper.emitted("requestDiscard")).toBeUndefined();
        expect(wrapper.emitted("draftGuard")?.every(([guard]) => guard === undefined)).toBe(true);
        await wrapper.get('[aria-label="Inspect model file model08.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#model-1-input-impact").exists()).toBe(true));
        expect(wrapper.get<HTMLSelectElement>("#model-1-input-impact").element.value).toBe("");
        await wrapper.get("#model-1-input-impact").setValue("31");
        await wrapper.get("#model-profile").setValue("");
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Read-only Inputs reference inventory"]').exists()).toBe(false),
        );
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Inspect model file model08.yml"]').exists()).toBe(true),
        );
        await wrapper.get('[aria-label="Inspect model file model08.yml"]').trigger("click");
        await vi.waitFor(() => expect(wrapper.find("#model-1-input-impact").exists()).toBe(true));
        expect(wrapper.get("#model-1-input-impact").attributes("disabled")).toBeDefined();
        await wrapper.setProps({ workspace: await captureWorkspace({ kind: "files", name: "Empty", files: [] }) });
        await vi.waitFor(() =>
            expect(wrapper.find('[aria-label="Read-only Inputs reference inventory"]').exists()).toBe(false),
        );
        const file = workspace.entries[0];
        if (file?.kind !== "file" || !file.data) throw new Error("Missing captured model");
        expect(await file.data.text()).toBe(original);
    });
});
