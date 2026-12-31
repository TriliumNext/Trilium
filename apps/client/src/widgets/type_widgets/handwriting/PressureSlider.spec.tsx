import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PressureSlider } from "./PressureSlider";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

describe("PressureSlider", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("draws a sample stroke whose width follows the sensitivity, and saves the value once let go", () => {
        const onChange = vi.fn();
        act(() => render(<PressureSlider value={0} onChange={onChange} />, host));
        const input = host.querySelector<HTMLInputElement>("input[type='range']");
        if (!input) throw new Error("expected the slider");
        expect(input.getAttribute("aria-label")).toBe("handwriting.pressure_sensitivity");
        const sample = () => host.querySelector("svg path")?.getAttribute("d");
        const even = sample();
        expect(even).toBeTruthy();

        input.value = "100";
        act(() => {
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(sample()).toBeTruthy();
        expect(sample()).not.toBe(even);
        expect(onChange).not.toHaveBeenCalled();

        act(() => {
            input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(onChange).toHaveBeenCalledExactlyOnceWith(100);
    });
});
