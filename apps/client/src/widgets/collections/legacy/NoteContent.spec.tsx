import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type FNote from "../../../entities/fnote";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";

const { renderer, observer } = vi.hoisted(() => {
    const observer = {
        resized: (_entries: { target: object }[]) => {},
        observed: new Set<Element>()
    };
    // The component makes its one observer as its module loads.
    vi.stubGlobal("ResizeObserver", class {
        constructor(callback: (entries: { target: object }[]) => void) {
            observer.resized = callback;
        }
        observe(element: Element) { observer.observed.add(element); }
        unobserve(element: Element) { observer.observed.delete(element); }
        disconnect() {}
    });
    return {
        observer,
        renderer: { getRenderedContent: vi.fn(), disposeInteractiveContent: vi.fn() }
    };
});
vi.mock("../../../services/content_renderer", () => ({ default: renderer }));
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

import { NoteContent } from "./NoteContent";

beforeEach(() => { renderer.getRenderedContent.mockReset(); });

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const contentOf = (container: HTMLElement) => {
    const element = container.querySelector<HTMLElement>(".note-book-content");
    if (!element) throw new Error("expected the content");
    return element;
};

/** Answers the next render once the test calls what this returns. */
function holdRender() {
    let finish: (value: unknown) => void = () => {};
    renderer.getRenderedContent
        .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    return async (html: string) => {
        const element = document.createElement("div");
        element.innerHTML = html;
        const $renderedContent = [ element ];
        await act(async () => finish({ $renderedContent, type: "text" }));
        return $renderedContent;
    };
}

const vnode = (note: FNote, onReady = vi.fn()) => (
    <NoteContent
        note={note} highlightedTokens={null} includeArchivedNotes={false} onReady={onReady} />
);

async function mount(element: VNode) {
    let container = document.body;
    await act(async () => { container = renderInto(element); });
    return container;
}

describe("NoteContent", () => {
    it("shows only the note it stands for by then, and gives up what it no longer shows",
        async () => {
            const finishFirst = holdRender();
            const finishSecond = holdRender();
            const container = await mount(vnode(buildNote({ title: "First" })));
            await act(async () => render(vnode(buildNote({ title: "Second" })), container));

            const second = await finishSecond("<p>second</p>");
            const first = await finishFirst("<p>first</p>");
            const content = contentOf(container);
            expect(content.textContent).toBe("second");
            expect(content.className)
                .toBe("note-book-content type-text note-book-content-ready");
            expect(renderer.disposeInteractiveContent).toHaveBeenCalledExactlyOnceWith(first);

            act(() => render(null, container));
            expect(renderer.disposeInteractiveContent).toHaveBeenLastCalledWith(second);
        });

    it("draws nothing for an empty note", async () => {
        const finish = holdRender();
        const onReady = vi.fn();
        const container = await mount(vnode(buildNote({ title: "Empty" }), onReady));
        expect(onReady).not.toHaveBeenCalled();

        await finish("");
        expect(contentOf(container).childNodes).toHaveLength(0);
        expect(onReady).toHaveBeenCalledTimes(1);
    });

    it("says so when the note cannot be rendered, unless it is gone by then", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        renderer.getRenderedContent.mockRejectedValueOnce(new Error("broken"));
        const onReady = vi.fn();
        const container = await mount(vnode(buildNote({ title: "Broken" }), onReady));
        expect(contentOf(container).textContent).toBe("collections.rendering_error");
        expect(onReady).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledTimes(1);

        let fail: (reason: Error) => void = () => {};
        renderer.getRenderedContent
            .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
        const closed = await mount(vnode(buildNote({ title: "Closed" }), onReady));
        act(() => render(null, closed));
        await act(async () => fail(new Error("late")));
        expect(onReady).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledTimes(1);
    });

    it("is marked while the content is taller than its box", async () => {
        const finish = holdRender();
        const container = await mount(vnode(buildNote({ title: "Tall" })));
        await finish("<p>tall</p>");
        const content = contentOf(container);
        expect(observer.observed).toContain(content);

        const isMarkedAt = (scrollHeight: number) => {
            Object.defineProperties(content, {
                scrollHeight: { value: scrollHeight, configurable: true },
                clientHeight: { value: 100, configurable: true }
            });
            observer.resized([ { target: content } ]);
            return content.classList.contains("note-book-content-overflowing");
        };
        expect(isMarkedAt(101)).toBe(true);
        expect(isMarkedAt(100)).toBe(false);

        act(() => render(null, container));
        expect(observer.observed).not.toContain(content);
    });
});
