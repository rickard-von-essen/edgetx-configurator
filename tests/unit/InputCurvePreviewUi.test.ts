import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import InputCurvePreview from "../../src/features/models/InputCurvePreview.vue";

enableAutoUnmount(afterEach);
describe("read-only applied curve preview", () => {
    it("labels the limited integer math scope and updates exact anchor values without editing controls", async () => {
        const wrapper = mount(InputCurvePreview, { props: { pair: { type: 1, value: 25 } } });
        expect(wrapper.get('[aria-label="Applied Inputs curve graph"]').attributes("role")).toBe("img");
        expect(wrapper.text()).toContain("not firmware simulation");
        expect(wrapper.text()).toContain("no pending values");
        expect(wrapper.text()).toContain("67 samples");
        expect(wrapper.get('[aria-label="Curve-only native samples"]').text()).toContain("416 / 40.625%");
        expect(wrapper.findAll("button, input, select")).toHaveLength(0);
        await wrapper.setProps({ pair: { type: 0, value: -30 } });
        expect(wrapper.get('[aria-label="Applied curve preview pair"]').text()).toContain("Diff; value -30");
        expect(wrapper.get('[aria-label="Curve-only native samples"]').text()).toContain("358 / 34.961%");
        expect(wrapper.emitted()).toEqual({});
    });
    it("splits native step jumps and shows the zero value, rejecting unsupported curves without a graph fallback", async () => {
        const wrapper = mount(InputCurvePreview, { props: { pair: { type: 2, value: 6 } } });
        expect(wrapper.get("svg path").attributes("d")?.match(/M/g)).toHaveLength(2);
        const zero = wrapper.get('[aria-label="Curve-only native samples"]').findAll("tbody tr")[2]!;
        expect(zero.text()).toContain("-1024 / -100%");
        expect(wrapper.text()).toContain("|f| returns -1024 at zero");
        await wrapper.setProps({ pair: { type: 3, value: 1 } });
        expect(wrapper.find("svg").exists()).toBe(false);
        expect(wrapper.get('[role="alert"]').text()).toContain("no references or custom fallback");
        expect(wrapper.find('[aria-label="Curve-only native samples"]').exists()).toBe(false);
    });
});
