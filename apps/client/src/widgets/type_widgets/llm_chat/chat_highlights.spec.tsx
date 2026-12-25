import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type NoteContext from "../../../components/note_context";
import type { MenuCommandItem } from "../../../menus/context_menu";
import { type ChatHighlights, type ChatHighlightsContext, useChatHighlights } from "./chat_highlights";
import type { HighlightAnchor, StoredMessage } from "./llm_chat_types";
import type { UseLlmChatReturn } from "./useLlmChat";

const TEXT = "alpha beta gamma";

describe("useChatHighlights", () => {
    let unmounts: (() => void)[];

    beforeEach(() => {
        vi.restoreAllMocks();
        unmounts = [];
    });

    afterEach(() => {
        for (const unmount of unmounts) unmount();
        Object.assign(document, { caretPositionFromPoint: undefined, caretRangeFromPoint: undefined });
        vi.unstubAllGlobals();
    });

    function anchor(id: string, quotedText: string): HighlightAnchor {
        const start = TEXT.indexOf(quotedText);
        return { id, start, end: start + quotedText.length, quotedText };
    }

    /** Shows a chat with the given highlights by message, whose changes are rendered as in the app. */
    function mount(highlights: Record<string, HighlightAnchor[] | undefined>) {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const scrollContainerRef: { current: HTMLDivElement | null } = { current: null };
        const setContextData = vi.fn();
        const clearContextData = vi.fn();
        const noteContext = { setContextData, clearContextData } as unknown as NoteContext;
        const chat = {
            messages: Object.entries(highlights).map(([ id, anchors ]) =>
                ({ id, role: "assistant", content: TEXT, highlights: anchors }) as StoredMessage),
            result: undefined as ChatHighlights | undefined
        };

        function Probe({ messages }: { messages: StoredMessage[] }) {
            chat.result = useChatHighlights(
                { messages, scrollContainerRef, setMessages } as unknown as UseLlmChatReturn, noteContext);
            return (
                <div ref={scrollContainerRef}>
                    {messages.map(({ id }) => (
                        <div key={id} data-message-id={id}>
                            <div className="llm-chat-message-content">
                                <div className="llm-chat-markdown"><p>{TEXT}</p><pre>code</pre></div>
                            </div>
                        </div>
                    ))}
                </div>
            );
        }

        function setMessages(messages: StoredMessage[]) {
            chat.messages = messages;
            act(() => render(<Probe messages={messages} />, container));
        }

        const unmount = () => {
            act(() => render(null, container));
            container.remove();
        };
        unmounts.push(unmount);
        setMessages(chat.messages);

        const find = (messageId: string, selector: string) => {
            const element = container.querySelector<HTMLElement>(`[data-message-id="${messageId}"] ${selector}`);
            if (!element) throw new Error(`no ${selector} in ${messageId}`);
            return element;
        };
        const textNode = (messageId: string, selector = "p") => find(messageId, selector).firstChild ?? container;

        return {
            find,
            textNode,
            unmount,
            clearContextData,
            published: () => setContextData.mock.lastCall?.[1] as ChatHighlightsContext,
            highlightsOf: (id: string) => chat.messages.find((message) => message.id === id)?.highlights,
            /** The commands for a right-click on the message, with the selection given by its offsets. */
            menu(messageId: string, { selection, selector, streaming = false }: {
                selection?: [ number, number ]; selector?: string; streaming?: boolean;
            } = {}) {
                let selectionRange: Range | null = null;
                if (selection) {
                    selectionRange = document.createRange();
                    selectionRange.setStart(textNode(messageId, selector), selection[0]);
                    selectionRange.setEnd(textNode(messageId, selector), selection[1]);
                }
                return (chat.result?.highlightMenuItems({
                    messageId, root: find(messageId, ".llm-chat-message-content"), selectionRange, streaming,
                    clientX: 0, clientY: 0
                }) ?? []) as MenuCommandItem<unknown>[];
            }
        };
    }

    const press = (item: MenuCommandItem<unknown>) => item.handler?.(item, {} as never);
    const painted = () => [ ...CSS.highlights.get("chat-highlight") ?? [] ].map((range) => range.toString());

    /** Puts the caret of the next right-click at an offset of a node. */
    function pointAt(offsetNode: Node, offset: number) {
        Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode, offset }) });
    }

    it("paints the stored highlights in document order, without those whose text is gone", () => {
        const chat = mount({ m1: [ anchor("late", "gamma"), anchor("gone", "delta"), anchor("early", "alpha") ], m2: [ anchor("other", "beta") ] });
        expect(painted()).toEqual([ "alpha", "gamma", "beta" ]);
        expect(chat.published().highlights).toEqual([
            { id: "early", messageId: "m1", text: "alpha" },
            { id: "late", messageId: "m1", text: "gamma" },
            { id: "other", messageId: "m2", text: "beta" }
        ]);
    });

    it("adds a highlight for a selection of prose, but not while a reply streams", () => {
        const chat = mount({ m1: undefined, m2: [] });
        expect(chat.menu("m1")).toEqual([]);
        expect(chat.menu("m1", { selection: [ 0, 4 ], selector: "pre" })).toEqual([]);
        expect(chat.menu("m1", { selection: [ 6, 10 ], streaming: true })).toEqual([]);

        const [ add, ...others ] = chat.menu("m1", { selection: [ 6, 10 ] });
        expect(others).toEqual([]);
        expect(add.uiIcon).toBe("bx bx-highlight");
        press(add);
        expect(chat.highlightsOf("m1")).toEqual([ {
            id: expect.any(String), start: 6, end: 10, quotedText: "beta", prefix: "alpha ", suffix: " gamma"
        } ]);
        expect(chat.highlightsOf("m2")).toEqual([]);
        expect(painted()).toEqual([ "beta" ]);
    });

    it("removes the smallest highlight under the pointer, in the clicked message only", () => {
        const chat = mount({ m1: [ anchor("wide", "alpha beta"), anchor("narrow", "beta") ], m2: [ anchor("other", "alpha") ] });
        pointAt(chat.textNode("m1"), 8);
        expect(chat.menu("m2")).toEqual([]);
        const [ remove ] = chat.menu("m1", { selection: [ 6, 10 ] });
        expect(remove.uiIcon).toBe("bx bx-eraser");
        press(remove);
        expect(chat.highlightsOf("m1")?.map(({ id }) => id)).toEqual([ "wide" ]);

        press(chat.menu("m1")[0]);
        expect(chat.highlightsOf("m1")).toBeUndefined();
        expect(chat.highlightsOf("m2")).toHaveLength(1);
        expect(painted()).toEqual([ "alpha" ]);
    });

    it("prefers the shorter highlight wherever it is stored, and finds none beside the text",
        () => {
        const chat = mount({ m1: [ anchor("narrow", "alpha"), anchor("wide", "alpha beta") ] });
        pointAt(chat.textNode("m1"), 2);
        press(chat.menu("m1")[0]);
        expect(chat.highlightsOf("m1")?.map(({ id }) => id)).toEqual([ "wide" ]);
        Object.assign(document, { caretPositionFromPoint: () => null });
        expect(chat.menu("m1")).toEqual([]);
    });

    it("still lists the highlights where the browser cannot paint them", () => {
        vi.stubGlobal("Highlight", undefined);
        vi.stubGlobal("CSS", {});
        const chat = mount({ m1: [ anchor("h1", "beta") ] });
        expect(chat.published().highlights)
            .toEqual([ { id: "h1", messageId: "m1", text: "beta" } ]);
        chat.unmount();
        expect(chat.clearContextData).toHaveBeenCalledExactlyOnceWith("chatHighlights");
    });

    it("finds the highlight under the pointer in browsers with only `caretRangeFromPoint()`", () => {
        const chat = mount({ m1: [ anchor("h1", "beta") ] });
        const caret = document.createRange();
        caret.setStart(chat.textNode("m1"), 7);
        Object.assign(document, { caretRangeFromPoint: () => caret });
        expect(chat.menu("m1").map((item) => item.uiIcon)).toEqual([ "bx bx-eraser" ]);
        Object.assign(document, { caretRangeFromPoint: () => null });
        expect(chat.menu("m1")).toEqual([]);
    });

    it("scrolls to a highlight and removes it from the sidebar", () => {
        const chat = mount({ m1: [ anchor("h1", "beta") ] });
        const scrollIntoView = vi.fn();
        chat.find("m1", "p").scrollIntoView = scrollIntoView;
        chat.published().scrollToHighlight("missing");
        expect(scrollIntoView).not.toHaveBeenCalled();
        chat.published().scrollToHighlight("h1");
        expect(scrollIntoView).toHaveBeenCalledOnce();

        chat.published().removeHighlight("h1");
        expect(chat.published().highlights).toEqual([]);
        expect(painted()).toEqual([]);
    });

    it("paints the highlights of every open chat until each closes", () => {
        const first = mount({ m1: [ anchor("h1", "alpha") ] });
        const second = mount({ m1: [ anchor("h2", "gamma") ] });
        expect(painted()).toEqual([ "alpha", "gamma" ]);

        first.unmount();
        expect(painted()).toEqual([ "gamma" ]);
        expect(first.clearContextData).toHaveBeenCalledExactlyOnceWith("chatHighlights");
        expect(second.clearContextData).not.toHaveBeenCalled();
        second.unmount();
        expect(CSS.highlights.has("chat-highlight")).toBe(false);
    });
});
