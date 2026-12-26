import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";

import math from "../../../services/math";
import { renderInto } from "../../../test/render";
import { useContainedLinkNavigation, useMathRendering } from "./content";

describe("useMathRendering", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("renders each equation without its delimiters, past one that fails", async () => {
        const failure = new Error("bad equation");
        const renderMath = vi.spyOn(math, "render").mockImplementation((equation) => {
            if (equation === "broken") throw failure;
        });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        function Host() {
            const ref = useRef<HTMLDivElement>(null);
            useMathRendering(ref, []);
            return (
                <div ref={ref}>
                    <span className="math-tex"><i className="katex">done</i></span>
                    <span className="math-tex">broken</span>
                    <span className="math-tex">{"\\(x^2\\)"}</span>
                    <span className="math-tex">{" \\[y\\] "}</span>
                </div>
            );
        }
        let host = document.body;
        act(() => { host = renderInto(<Host />); });

        await vi.waitFor(() => expect(renderMath).toHaveBeenCalledTimes(3));
        const elements = [ ...host.querySelectorAll(".math-tex") ];
        expect(renderMath.mock.calls).toEqual([
            [ "broken", elements[1], { displayMode: false, throwOnError: false } ],
            [ "x^2", elements[2], { displayMode: false, throwOnError: false } ],
            [ "y", elements[3], { displayMode: true, throwOnError: false } ]
        ]);
        expect(warn).toHaveBeenCalledWith(expect.any(String), failure);
    });
});

describe("useContainedLinkNavigation", () => {
    const onNavigate = vi.fn();

    function Host() {
        const ref = useRef<HTMLDivElement>(null);
        useContainedLinkNavigation(ref, onNavigate);
        return (
            <div ref={ref}>
                <a id="note" href="#root/abcd?viewMode=source"><b>Note</b></a>
                <a id="data" data-href="#root/defg">Reference</a>
                <a id="blank" href="#root/abcd" target="_blank">New tab</a>
                <a id="own" href="#root/abcd" data-no-contained-navigation>Own</a>
                <a id="editable" href="#root/abcd">In a text being edited</a>
                <a id="anchor" href="#section">Anchor</a>
                <a id="bare">No target</a>
                <p id="text">Text</p>
            </div>
        );
    }

    it("follows the note links itself and leaves every other click to the page", () => {
        let host = document.body;
        act(() => { host = renderInto(<Host />); });
        const onPage = vi.fn((e: Event) => e.preventDefault());
        // happy-dom does not tell which elements can be edited.
        const editable = host.querySelector("#editable");
        if (editable) Object.defineProperty(editable, "isContentEditable", { value: true });
        host.addEventListener("click", onPage);
        host.addEventListener("dblclick", onPage);
        /** Whether the click stays in the container, rather than reaching the page. */
        const isContained = (selector: string, init: MouseEventInit = {}, type = "click") => {
            onPage.mockClear();
            const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
            host.querySelector(selector)?.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
            return onPage.mock.calls.length === 0;
        };

        expect(isContained("#note b")).toBe(true);
        expect(isContained("#data")).toBe(true);
        expect(onNavigate.mock.calls.map(([ path, scope ]) => [ path, scope?.viewMode ]))
            .toEqual([ [ "root/abcd", "source" ], [ "root/defg", "default" ] ]);

        // The first click of a double-click has navigated already.
        onNavigate.mockClear();
        expect(isContained("#note", {}, "dblclick")).toBe(true);
        for (const selector of [
            "#blank", "#own", "#editable", "#anchor", "#bare", "#text"
        ]) {
            expect(isContained(selector), selector).toBe(false);
        }
        expect(isContained("#note", { ctrlKey: true })).toBe(false);
        expect(isContained("#note", { button: 1 })).toBe(false);
        expect(onNavigate).not.toHaveBeenCalled();
    });
});
