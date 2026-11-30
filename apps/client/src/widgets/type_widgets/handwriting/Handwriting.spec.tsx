import { describe, expect, it } from "vitest";

import { keepFocusOnSurface } from "./Handwriting";

describe("keepFocusOnSurface", () => {
    it("keeps a click on a control of the note from taking the focus away from the surface", () => {
        const container = document.createElement("div");
        container.innerHTML = `<div class="handwriting-surface"></div>
            <button class="tool"><span class="bx bx-pen"></span></button>
            <div class="handwriting-text-box"><button class="in-box">B</button></div>`;
        container.addEventListener("mousedown", keepFocusOnSurface);
        document.body.append(container);
        const press = (selector: string) => {
            const target = container.querySelector(selector);
            if (!target) throw new Error(`expected ${selector}`);
            const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
            target.dispatchEvent(event);
            return event.defaultPrevented;
        };

        // A tool button, also by its icon, keeps the focus where the space bar pans.
        expect(press(".tool")).toBe(true);
        expect(press(".tool .bx")).toBe(true);
        // The surface and the text boxes take the focus as usual.
        expect(press(".handwriting-surface")).toBe(false);
        expect(press(".in-box")).toBe(false);
        container.remove();
    });
});
