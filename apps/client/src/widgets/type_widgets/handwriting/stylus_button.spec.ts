import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStylusButtonEraser } from "./stylus_button";

describe("useStylusButtonEraser", () => {
    let frames: FrameRequestCallback[];

    beforeEach(() => {
        frames = [];
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    function runFrames() {
        for (const frame of frames.splice(0)) frame(0);
    }

    it("sends the shown paper until something covers it or the note cannot be erased on", () => {
        const setPapers = vi.fn(() => Promise.resolve());
        const plugin = { setPapers };
        const container = document.createElement("div");
        const paper = document.createElement("div");
        const dialog = document.createElement("div");
        const root = document.createElement("div");
        container.append(paper);
        document.body.append(container, dialog, root);
        paper.getBoundingClientRect = () => new DOMRect(10, 20, 500, 700);
        let topmost: Element = paper;
        const elementFromPoint = vi.fn(() => topmost);
        document.elementFromPoint = elementFromPoint;

        const paperRef = { current: paper };
        function Host({ active }: { active: boolean }) {
            useStylusButtonEraser(plugin, paperRef, active);
            return null;
        }
        const show = (active: boolean) => act(() => render(createElement(Host, { active }), root));
        const shown = { papers: [ { x: 10, y: 20, width: 500, height: 700 } ], dpr: window.devicePixelRatio };
        const none = { papers: [], dpr: window.devicePixelRatio };

        show(true);
        runFrames();
        expect(elementFromPoint).toHaveBeenLastCalledWith(260, 370);
        expect(setPapers.mock.calls).toEqual([ [ shown ] ]);

        // Unchanged, so not sent again.
        document.dispatchEvent(new Event("transitionend"));
        runFrames();
        expect(setPapers).toHaveBeenCalledTimes(1);

        topmost = dialog;
        document.dispatchEvent(new Event("transitionend"));
        runFrames();
        expect(setPapers).toHaveBeenLastCalledWith(none);

        topmost = paper;
        document.dispatchEvent(new Event("transitionend"));
        runFrames();
        expect(setPapers).toHaveBeenLastCalledWith(shown);

        show(false);
        runFrames();
        expect(setPapers).toHaveBeenLastCalledWith(none);
        act(() => render(null, root));
    });
});
