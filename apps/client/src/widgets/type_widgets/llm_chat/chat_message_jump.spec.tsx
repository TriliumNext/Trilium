import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import { useChatMessageJumps } from "./chat_message_jump";
import { MESSAGE_JUMP_CLASS } from "./chat_quote";

const FLASH = "llm-chat-message-jump-target";

describe("useChatMessageJumps", () => {
    const scrollIntoView = vi.fn();

    beforeEach(() => {
        vi.useFakeTimers();
        vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(scrollIntoView);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        scrollIntoView.mockReset();
    });

    /** A timeline of two messages, one with an id no attribute selector could hold as it is. */
    function Timeline() {
        const ref = useRef<HTMLDivElement>(null);
        useChatMessageJumps(ref);
        return (
            <div ref={ref}>
                <div data-message-id="m1" />
                <div data-message-id={"odd\"]id"} />
                <a className={MESSAGE_JUMP_CLASS} data-message-id="m1"><b className="to-m1" /></a>
                <a className={`${MESSAGE_JUMP_CLASS} to-odd`} data-message-id={"odd\"]id"} />
                <a className="ordinary" data-message-id="m1" />
            </div>
        );
    }

    function setup() {
        let container = document.createElement("div");
        act(() => {
            container = renderInto(<Timeline />);
        });
        const [ first, odd ] = container.querySelectorAll<HTMLElement>("div[data-message-id]");
        const click = (selector: string) => {
            const link = container.querySelector(selector);
            expect(link).not.toBeNull();
            const event = new MouseEvent("click", { bubbles: true, cancelable: true });
            link?.dispatchEvent(event);
            return event.defaultPrevented;
        };
        return { container, first, odd, click };
    }

    it("scrolls to the quoted message and flashes it for the length of its animation", () => {
        const { first, odd, click } = setup();
        expect(click(".to-m1")).toBe(true);
        expect(scrollIntoView)
            .toHaveBeenCalledExactlyOnceWith({ block: "center", behavior: "smooth" });
        expect(scrollIntoView.mock.contexts[0]).toBe(first);
        expect(first.classList.contains(FLASH)).toBe(true);

        // A second jump takes the flash over, and the first one's timer does not cut it short.
        vi.advanceTimersByTime(1000);
        click(".to-odd");
        expect(scrollIntoView.mock.contexts[1]).toBe(odd);
        expect(first.classList.contains(FLASH)).toBe(false);
        vi.advanceTimersByTime(1000);
        expect(odd.classList.contains(FLASH)).toBe(true);
        vi.advanceTimersByTime(200);
        expect(odd.classList.contains(FLASH)).toBe(false);

        // The same message flashes for the whole length again.
        click(".to-odd");
        vi.advanceTimersByTime(1000);
        click(".to-odd");
        vi.advanceTimersByTime(1100);
        expect(odd.classList.contains(FLASH)).toBe(true);
        vi.advanceTimersByTime(100);
        expect(odd.classList.contains(FLASH)).toBe(false);
    });

    it("leaves other links to the browser", () => {
        const { container, click } = setup();
        expect(click(".ordinary")).toBe(false);
        expect(scrollIntoView).not.toHaveBeenCalled();
        expect(container.querySelector(`.${FLASH}`)).toBeNull();
    });

    it("lets go of the timeline and its timer when the chat unmounts", () => {
        const { container, click } = setup();
        const timeline = container.firstElementChild;
        const link = container.querySelector(".to-m1");
        click(".to-m1");
        expect(vi.getTimerCount()).toBe(1);
        act(() => render(null, container));
        expect(vi.getTimerCount()).toBe(0);
        expect(timeline?.contains(link)).toBe(true);
        link?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        expect(scrollIntoView).toHaveBeenCalledOnce();
    });
});
