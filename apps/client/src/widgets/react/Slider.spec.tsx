import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import Slider from "./Slider";

describe("Slider", () => {
    function draw(value: number, min?: number, max?: number) {
        const onChange = vi.fn();
        const limits = { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
        const input = renderInto(<Slider value={value} {...limits} onChange={onChange} />)
            .querySelector("input");
        if (!input) throw new Error("expected the slider's input");
        return { input, onChange, fill: input.style.getPropertyValue("--slider-fill-percent") };
    }

    it("fills the track up to the value, and none of it where the range is empty", () => {
        expect(draw(25).fill).toBe("25%");
        expect(draw(15, 10, 20).fill).toBe("50%");
        expect([ draw(5, 10, 20).fill, draw(30, 10, 20).fill ]).toEqual([ "0%", "100%" ]);
        expect(draw(3, 3, 3).fill).toBe("0%");
    });

    it("reports the value it is moved to as a number", () => {
        const { input, onChange } = draw(25);
        input.value = "40";
        act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
        expect(onChange).toHaveBeenCalledExactlyOnceWith(40);
    });
});
