import $ from "jquery";
import { describe, expect, it } from "vitest";

import { getClosestNtxId, setupHorizontalScrollViaWheel } from "./widget_utils.js";

describe("getClosestNtxId", () => {
    it("takes the nearest split around the element, itself included", () => {
        const outer = document.createElement("div");
        outer.innerHTML = "<div data-ntx-id='inner'><span></span></div><p></p>";
        const [ inner, paragraph ] = [ ...outer.children ] as HTMLElement[];
        expect(getClosestNtxId(inner)).toBe("inner");
        expect(getClosestNtxId(inner.firstElementChild as HTMLElement)).toBe("inner");
        expect(getClosestNtxId(paragraph)).toBeNull();
        outer.dataset.ntxId = "outer";
        expect(getClosestNtxId(paragraph)).toBe("outer");
    });
});

describe("setupHorizontalScrollViaWheel", () => {
    it("scrolls sideways by the turn of the wheel, but leaves it alone while a modifier is down", () => {
        const container = document.createElement("div");
        setupHorizontalScrollViaWheel($(container));

        const plain = turnWheel(container);
        expect(container.scrollLeft).toBe(35);
        expect(plain.defaultPrevented).toBe(true);

        for (const modifier of [ "ctrlKey", "altKey", "shiftKey" ]) {
            const event = turnWheel(container, modifier);
            expect(container.scrollLeft, modifier).toBe(35);
            expect(event.defaultPrevented, modifier).toBe(false);
        }
    });
});

/** Turns the wheel down by 30 and right by 5. happy-dom ignores the modifiers of the init. */
function turnWheel(element: HTMLElement, modifier?: string) {
    const event = new WheelEvent("wheel", { cancelable: true, deltaX: 5, deltaY: 30 });
    if (modifier) {
        Object.defineProperty(event, modifier, { value: true });
    }
    element.dispatchEvent(event);
    return event;
}
