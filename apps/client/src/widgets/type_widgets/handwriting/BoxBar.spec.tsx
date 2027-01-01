import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import BoxBar from "./BoxBar";

describe("BoxBar", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("runs the action that a pointer presses and lifts on, and no other", () => {
        const run = vi.fn();
        const onSurface = vi.fn();
        host.addEventListener("pointerdown", onSurface);
        act(() => render(<BoxBar actions={[ "bx-trash", "bx-crop" ].map((icon) =>
            ({ icon, title: icon, run: () => run(icon) }))} />, host));
        const [ trash, crop ] = host.querySelectorAll("button");
        const send = (target: Element, type: string, pointerId = 1) => target.dispatchEvent(
            new PointerEvent(type, { pointerId, bubbles: true }));

        send(crop, "pointerdown");
        expect(run).not.toHaveBeenCalled();
        send(crop, "pointerup", 2);
        expect(run).not.toHaveBeenCalled();
        send(crop, "pointerup");
        // The browser's `click` after the press does not run it again.
        crop.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        expect(run.mock.calls).toEqual([ [ "bx-crop" ] ]);

        send(trash, "pointerdown");
        send(crop, "pointerup");
        send(trash, "pointerdown");
        send(trash, "pointercancel");
        send(trash, "pointerup");
        expect(run).toHaveBeenCalledOnce();
        expect(onSurface).not.toHaveBeenCalled();

        // From the keyboard, only a `click` comes.
        trash.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
        expect(run).toHaveBeenLastCalledWith("bx-trash");
        // A press on the grip goes on to the surface, which moves the selection.
        const grip = host.querySelector(".handwriting-box-grip");
        if (!grip) throw new Error("expected the grip");
        send(grip, "pointerdown");
        expect(onSurface).toHaveBeenCalledOnce();
        host.removeEventListener("pointerdown", onSurface);
    });
});
