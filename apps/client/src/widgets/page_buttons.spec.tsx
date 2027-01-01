import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => ({ isActive: true }));
vi.mock("./react/hooks/note_context", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./react/hooks/note_context")>()),
    useNoteContext: () => ({ noteContext: { isActive: () => shown.isActive } })
}));

import { resetLayoutRecords, scrollCalls, stubBox } from "../test/layout_stubs";
import { renderInto } from "../test/render";
import PageButtons from "./page_buttons";

const resizeCallbacks = new Set<() => void>();

class FakeResizeObserver {
    constructor(private readonly callback: () => void) {}
    observe() { resizeCallbacks.add(this.callback); }
    unobserve() {}
    disconnect() { resizeCallbacks.delete(this.callback); }
}

describe("PageButtons", () => {
    beforeEach(() => {
        shown.isActive = true;
        resetLayoutRecords();
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        resizeCallbacks.clear();
    });

    it("moves by a page and disables the button at each end", () => {
        const { scroller, buttons } = show(2000);
        expect(buttons().map((b) => b.disabled)).toEqual([ true, false ]);

        act(() => buttons()[1].click());
        expect(scrollCalls.map((c) => c.options)).toEqual([ { top: 875, behavior: "instant" } ]);
        act(() => { scroller.dispatchEvent(new Event("scroll")); });
        expect(buttons().map((b) => b.disabled)).toEqual([ false, false ]);

        scroller.scrollTop = 1000;
        act(() => { scroller.dispatchEvent(new Event("scroll")); });
        expect(buttons().map((b) => b.disabled)).toEqual([ false, true ]);
        act(() => buttons()[0].click());
        expect(scrollCalls.at(-1)?.options.top).toBe(-875);
    });

    it("hides the buttons while the note fits, not counting the room they take", () => {
        expect(show(1000).buttons()).toHaveLength(0);
        expect(show(1100, 120).buttons()).toHaveLength(0);
        expect(show(1200, 120).buttons()).toHaveLength(2);
    });

    it("pages with the page keys, unless something else takes them", () => {
        const { scroller } = show(3000);
        const field = scroller.appendChild(document.createElement("input"));
        const link = scroller.appendChild(document.createElement("a"));
        const outside = document.body.appendChild(document.createElement("div"));

        expect(press(document.body, "PageDown").defaultPrevented).toBe(true);
        press(link, "PageUp");
        expect(scrollCalls.map((c) => c.options.top)).toEqual([ 875, -875 ]);

        press(field, "PageDown");
        press(outside, "PageDown");
        press(document.body, "PageDown", { ctrlKey: true });
        press(document.body, "ArrowDown");
        const modal = document.body.appendChild(document.createElement("div"));
        modal.className = "modal show";
        press(document.body, "PageDown");
        modal.remove();
        shown.isActive = false;
        press(document.body, "PageDown");
        expect(scrollCalls).toHaveLength(2);
        outside.remove();
    });

    it("leaves the page keys to the note without `hasPageKeys`", () => {
        const { buttons } = show(3000, 0, false);
        expect(press(document.body, "PageDown").defaultPrevented).toBe(false);
        expect(scrollCalls).toHaveLength(0);
        expect(buttons()).toHaveLength(2);
    });

    it("shows the buttons once a new message makes the list scroll", async () => {
        const { scroller, buttons } = show(1000);
        expect(buttons()).toHaveLength(0);
        Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1500 });
        await act(async () => {
            scroller.prepend(document.createElement("div"));
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(buttons()).toHaveLength(2);
    });
});

/** Shows the buttons in a scroller 1000px tall, whose host takes `hostHeight`. */
function show(scrollHeight: number, hostHeight = 0, hasPageKeys = true) {
    const container = renderInto(null);
    const scroller = container.appendChild(document.createElement("div"));
    scroller.className = "scrolling-container";
    stubBox(scroller, { clientHeight: 1000, scrollHeight });
    const host = scroller.appendChild(document.createElement("div"));
    host.className = "page-buttons-host";
    Object.defineProperty(host, "offsetHeight", { value: hostHeight });
    act(() => { host.append(renderInto(<PageButtons hasPageKeys={hasPageKeys} />)); });
    // The layout attaches the buttons after their first render, which the observer reports.
    act(() => { for (const callback of [ ...resizeCallbacks ]) callback(); });
    return { scroller, buttons: () => [ ...scroller.querySelectorAll("button") ] };
}

function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => { target.dispatchEvent(event); });
    return event;
}
