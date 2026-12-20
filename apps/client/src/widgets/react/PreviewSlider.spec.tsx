import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import PreviewSlider from "./PreviewSlider";

describe("PreviewSlider", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    function renderSlider(value: number, onChange = vi.fn()) {
        act(() => render(
            <PreviewSlider
                label="Amount"
                value={value}
                min={0}
                max={100}
                step={5}
                renderPreview={(shown) => <i className="preview" data-value={shown} />}
                onChange={onChange}
            />,
            host
        ));
        const input = host.querySelector<HTMLInputElement>("input[type='range']");
        if (!input) throw new Error("expected the slider");
        return input;
    }

    const preview = () => host.querySelector<HTMLElement>(".preview")?.dataset.value;
    const readout = () => host.querySelector(".preview-slider-value")?.textContent;

    it("shows the value in the preview and beside the slider, which the menu's keys can enter", () => {
        const input = renderSlider(60);
        expect(input.getAttribute("aria-label")).toBe("Amount");
        expect(input.value).toBe("60");
        expect(input.step).toBe("5");
        expect(input.tabIndex).toBe(0);
        expect(preview()).toBe("60");
        expect(readout()).toBe("60");
    });

    it("follows a drag in the preview, and reports the value only once it is let go", () => {
        const onChange = vi.fn();
        const input = renderSlider(60, onChange);

        input.value = "80";
        act(() => {
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(preview()).toBe("80");
        expect(readout()).toBe("80");
        expect(onChange).not.toHaveBeenCalled();

        act(() => {
            input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(onChange).toHaveBeenCalledExactlyOnceWith(80);

        // A value set from outside replaces the one shown.
        renderSlider(20, onChange);
        expect(preview()).toBe("20");
    });

    it("keeps a click on the slider from reaching a menu, which would close", () => {
        const input = renderSlider(60);
        const onHostClick = vi.fn();
        host.addEventListener("click", onHostClick);
        input.click();
        host.removeEventListener("click", onHostClick);
        expect(onHostClick).not.toHaveBeenCalled();
    });
});
