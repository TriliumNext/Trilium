import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type NoteContext from "../../../components/note_context";
import { renderInto } from "../../../test/render";
import { type ChatHeading, useChatToc } from "./chat_toc";
import type { StoredMessage } from "./llm_chat_types";
import type { UseLlmChatReturn } from "./useLlmChat";

vi.mock("../../../services/i18n.js", () => ({ t: (key: string) => key }));

interface PublishedToc {
    headings: ChatHeading[];
    scrollToHeading(heading: ChatHeading): void;
    activeHeadingId: string | null;
}

/** The questions of the chat, each drawn 500px below the one before. */
const QUESTIONS = [ "first", "second", "third" ].map((id): StoredMessage => ({
    id, role: "user", content: id, createdAt: "2026-01-01T00:00:00.000Z"
}));

describe("useChatToc", () => {
    const setContextData = vi.fn();
    const clearContextData = vi.fn();
    const noteContext = { setContextData, clearContextData } as unknown as NoteContext;
    let resize: () => void;
    /** The distance between two messages. */
    let spacing: number;

    beforeEach(() => {
        spacing = 500;
        vi.useFakeTimers({ toFake: [ "requestAnimationFrame", "cancelAnimationFrame" ] });
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) { resize = callback; }
            observe() {}
            disconnect() {}
        });
        vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(1000);
        function rectOf(this: Element) {
            const messageId = this.getAttribute("data-message-id");
            const index = QUESTIONS.findIndex(({ id }) => id === messageId);
            // The timeline itself starts 20px down the page.
            if (index < 0) return new DOMRect(0, 20, 100, 1000);
            const scrollTop = this.parentElement?.scrollTop ?? 0;
            return new DOMRect(0, 20 + index * spacing - scrollTop, 100, 50);
        }
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(rectOf);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        setContextData.mockReset();
        clearContextData.mockReset();
    });

    function Timeline({ messages }: { messages: StoredMessage[] }) {
        const scrollContainerRef = useRef<HTMLDivElement>(null);
        useChatToc({ messages, scrollContainerRef } as unknown as UseLlmChatReturn, noteContext);
        return (
            <div className="timeline" ref={scrollContainerRef}>
                {messages.map(({ id }) => <div key={id} data-message-id={id} />)}
            </div>
        );
    }

    function setup() {
        let container = document.createElement("div");
        act(() => {
            container = renderInto(<Timeline messages={QUESTIONS} />);
        });
        const timeline = container.querySelector<HTMLElement>(".timeline");
        if (!timeline) throw new Error("No timeline");
        const scrollTo = vi.spyOn(timeline, "scrollTo").mockImplementation(() => {});
        return {
            container,
            scrollTo,
            scroll(top: number) {
                act(() => {
                    timeline.scrollTop = top;
                    timeline.dispatchEvent(new Event("scroll"));
                    vi.advanceTimersToNextFrame();
                });
            }
        };
    }

    function published(): PublishedToc {
        const [ key, data ] = setContextData.mock.lastCall ?? [];
        expect(key).toBe("toc");
        return data;
    }

    it("publishes the messages, and the one the reader has scrolled to", () => {
        const { container, scroll } = setup();
        expect(published().headings.map(({ id, element }) => [ id, element?.dataset.messageId ]))
            .toEqual([ [ "first", "first" ], [ "second", "second" ], [ "third", "third" ] ]);
        expect(published().activeHeadingId).toBe("first");

        // The line is 300px down the viewport: the second message, at 500px, crosses it at 200px.
        scroll(199);
        expect(published().activeHeadingId).toBe("first");
        scroll(200);
        expect(published().activeHeadingId).toBe("second");

        act(() => render(<Timeline messages={QUESTIONS.slice(0, 1)} />, container));
        expect(published().headings.map(({ id }) => id)).toEqual([ "first" ]);
        expect(published().activeHeadingId).toBe("first");
        expect(clearContextData).not.toHaveBeenCalled();

        const timeline = container.querySelector(".timeline");
        timeline?.dispatchEvent(new Event("scroll"));
        expect(vi.getTimerCount()).toBe(1);
        act(() => render(null, container));
        expect(clearContextData).toHaveBeenCalledExactlyOnceWith("toc");
        timeline?.dispatchEvent(new Event("scroll"));
        expect(vi.getTimerCount()).toBe(0);
    });

    it("measures the messages again once the timeline is resized", () => {
        const { scroll } = setup();
        spacing = 250;
        scroll(0);
        expect(published().activeHeadingId).toBe("first");
        act(() => {
            resize();
            vi.advanceTimersToNextFrame();
        });
        expect(published().activeHeadingId).toBe("second");
    });

    it("scrolls a picked message just past the line that makes it the active one", () => {
        const { container, scroll, scrollTo } = setup();
        scroll(120);
        const [ , second, third ] = published().headings;
        published().scrollToHeading(second);
        expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 204, behavior: "smooth" });
        scroll(204);
        expect(published().activeHeadingId).toBe("second");

        // A message deleted since then has nowhere to scroll to.
        act(() => render(<Timeline messages={QUESTIONS.slice(0, 2)} />, container));
        published().scrollToHeading(third);
        expect(scrollTo).toHaveBeenCalledOnce();
    });
});

describe("truncateForToc without Intl.Segmenter", () => {
    beforeEach(() => vi.resetModules());
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("splits by spaces and code points, whether the segmenter is missing or fails", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        class Broken {
            constructor() { throw new Error("no locale data"); }
        }
        for (const [ Segmenter, warnings ] of [ [ undefined, 0 ], [ Broken, 2 ] ] as const) {
            vi.resetModules();
            vi.stubGlobal("Intl", { Segmenter });
            const { truncateForToc } = await import("./chat_toc");
            expect(truncateForToc("one two three", { maxWords: 2 })).toBe("one two…");
            expect(truncateForToc("one two", { maxWords: 2 })).toBe("one two");
            // Each emoji is a surrogate pair, which the cap keeps whole.
            expect(truncateForToc("😀😀😀😀", { maxChars: 3 })).toBe("😀😀…");
            expect(truncateForToc("one two", { maxWords: 0 })).toBe("…");
            expect(warn).toHaveBeenCalledTimes(warnings);
        }
    });
});
