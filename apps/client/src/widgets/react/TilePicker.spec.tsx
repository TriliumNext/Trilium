import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import TilePicker from "./TilePicker";

describe("TilePicker", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    const VALUES = [ "a", "b", "c", "d", "e" ];
    const tiles = VALUES.map((value) => ({ value, label: value.toUpperCase(), preview: <i className={`preview-${value}`} /> }));

    function renderPicker(value: string | undefined, onChange = vi.fn()) {
        act(() => render(<TilePicker label="Letters" tiles={tiles} value={value} columns={3} onChange={onChange} />, host));
        return [ ...host.querySelectorAll<HTMLElement>("[role='option']") ];
    }

    function press(key: string) {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        document.activeElement?.dispatchEvent(event);
        return event;
    }

    it("shows each tile with its preview and label, the current one selected and the way in", () => {
        const options = renderPicker("b");
        expect(host.querySelector("[role='listbox']")?.getAttribute("aria-label")).toBe("Letters");
        expect(options.map((option) => option.textContent)).toEqual([ "A", "B", "C", "D", "E" ]);
        expect(options.map((option) => option.querySelector(`.preview-${option.textContent?.toLowerCase()}`) !== null))
            .toEqual([ true, true, true, true, true ]);
        expect(options.filter((option) => option.getAttribute("aria-selected") === "true")).toEqual([ options[1] ]);
        expect(options.filter((option) => option.tabIndex === 0)).toEqual([ options[1] ]);

        // Without a current value, the keys enter at the first tile.
        const unset = renderPicker(undefined);
        expect(unset.filter((option) => option.tabIndex === 0)).toEqual([ unset[0] ]);
    });

    it("moves through the rows and columns with the arrows without picking, and picks on Enter or a click", () => {
        const onChange = vi.fn();
        const options = renderPicker("a", onChange);
        options[0].focus();

        press("ArrowRight");
        expect(document.activeElement).toBe(options[1]);
        press("ArrowDown");
        expect(document.activeElement).toBe(options[4]);
        press("ArrowUp");
        expect(document.activeElement).toBe(options[1]);
        press("End");
        expect(document.activeElement).toBe(options[4]);
        press("Home");
        expect(document.activeElement).toBe(options[0]);
        expect(onChange).not.toHaveBeenCalled();

        // Down from a column the last row does not reach lands on the last tile.
        options[2].focus();
        press("ArrowDown");
        expect(document.activeElement).toBe(options[4]);

        expect(press("Enter").defaultPrevented).toBe(true);
        expect(onChange).toHaveBeenLastCalledWith("e");
        options[2].click();
        expect(onChange).toHaveBeenLastCalledWith("c");
    });

    it("follows the reading direction, and leaves the keys it has no use for", () => {
        const options = renderPicker("a");
        window.glob.isRtl = true;
        try {
            options[0].focus();
            press("ArrowLeft");
            expect(document.activeElement).toBe(options[1]);
            press("ArrowRight");
            expect(document.activeElement).toBe(options[0]);
        } finally {
            window.glob.isRtl = false;
        }
        press("ArrowRight");
        press("ArrowLeft");
        expect(document.activeElement).toBe(options[0]);
        expect(press("x").defaultPrevented).toBe(false);

        options[4].focus();
        expect(press("ArrowDown").defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(options[4]);
    });

    it("leaves Up to a menu on the first row and Down on the last, and keeps them elsewhere", () => {
        const options = renderPicker("a");
        expect(options.map((option) => option.dataset.menuKeys)).toEqual([
            "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"
        ]);

        // A key the grid leaves to the menu is not taken.
        options[0].focus();
        expect(press("ArrowUp").defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(options[0]);
    });
});
