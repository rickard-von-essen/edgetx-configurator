import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import NativeReferenceSelect from "../../src/components/NativeReferenceSelect.vue";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";

enableAutoUnmount(afterEach);
const base = { id: "native-test", label: "Native reference", profileId: POCKET_2_12_4.id };
describe("typed native reference picker", () => {
    it("rejects a forged virtual-input source choice in Inputs context even though generic grammar accepts it", async () => {
        const wrapper = mount(NativeReferenceSelect, {
            props: { ...base, kind: "source", modelValue: "Ail", usage: "input-source" },
        });
        expect(wrapper.find('option[value="I0"]').exists()).toBe(false);
        const option = document.createElement("option");
        option.value = "I0";
        wrapper.get("select").element.append(option);
        await wrapper.get("select").setValue("I0");
        expect(wrapper.emitted("update:modelValue")).toBeUndefined();
        expect(wrapper.get('[role="alert"]').text()).toContain("declared available");
        expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe("Ail");
    });
    it("emits exact source tokens with explicit native index/inversion labels", async () => {
        const wrapper = mount(NativeReferenceSelect, { props: { ...base, kind: "source", modelValue: "I0" } });
        expect(wrapper.get("select").attributes("aria-describedby")).toBe("native-test-description");
        await wrapper.get("select").setValue("!gv(8)");
        expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual(["!gv(8)"]);
        await wrapper.setProps({ modelValue: "!gv(8)" });
        expect(wrapper.get("#native-test-description").text()).toContain("NOT GV 9");
        expect(wrapper.text()).toContain("physical/control and model-slot availability are unverified");
    });
    it("keeps legacy switch spelling and emits no command for the same raw selection", async () => {
        const wrapper = mount(NativeReferenceSelect, { props: { ...base, kind: "switch", modelValue: "\\!SB0" } });
        expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe("\\!SB0");
        await wrapper.get("select").setValue("\\!SB0");
        expect(wrapper.emitted("update:modelValue")).toBeUndefined();
        await wrapper.get("select").setValue("!SC1");
        expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual(["!SC1"]);
    });
    it("retains unknown raw text as unavailable and rejects forged choices without a NONE fallback", async () => {
        const raw = "<script>future</script>";
        const wrapper = mount(NativeReferenceSelect, { props: { ...base, kind: "source", modelValue: raw } });
        expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe(raw);
        expect(wrapper.find("script").exists()).toBe(false);
        expect(wrapper.text()).toContain("Unavailable raw token");
        const option = document.createElement("option");
        option.value = "I32";
        wrapper.get("select").element.append(option);
        await wrapper.get("select").setValue("I32");
        expect(wrapper.get('[role="alert"]').text()).toContain("declared available");
        expect(wrapper.emitted("update:modelValue")).toBeUndefined();
        expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe(raw);
        await wrapper.get("select").setValue("ch(31)");
        expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual(["ch(31)"]);
    });
    it.each([{ disabled: true }, { readOnly: true }, { profileId: "" }])(
        "guards disabled/read-only/unqualified selectors even if DOM attributes are removed: %j",
        async (props) => {
            const wrapper = mount(NativeReferenceSelect, {
                props: { ...base, kind: "switch", modelValue: "SB0", ...props },
            });
            const select = wrapper.get("select");
            expect(select.attributes("disabled")).toBeDefined();
            select.element.removeAttribute("disabled");
            const option = document.createElement("option");
            option.value = "L64";
            select.element.append(option);
            await select.setValue("L64");
            expect(wrapper.get('[role="alert"]').text()).toContain("read-only, busy or has no qualified");
            expect(wrapper.emitted("update:modelValue")).toBeUndefined();
            expect(wrapper.get<HTMLSelectElement>("select").element.value).toBe("SB0");
        },
    );
});
