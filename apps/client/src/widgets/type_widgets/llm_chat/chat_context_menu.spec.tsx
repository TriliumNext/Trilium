import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type NoteContext from "../../../components/note_context";
import contextMenu, { type MenuCommandItem } from "../../../menus/context_menu";
import dialog from "../../../services/dialog";
import toast from "../../../services/toast";
import { useChatContextMenu } from "./chat_context_menu";
import { copyMessageToClipboard } from "./chat_copy";
import { saveMessageAsInboxNote, saveMessageToSubNote } from "./chat_save";
import type { StoredMessage } from "./llm_chat_types";
import type { UseLlmChatReturn } from "./useLlmChat";

vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key,
    translationsInitializedPromise: Promise.resolve()
}));
vi.mock("./chat_copy", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./chat_copy")>()), copyMessageToClipboard: vi.fn()
}));
vi.mock("./chat_save", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./chat_save")>()),
    saveMessageAsInboxNote: vi.fn(),
    saveMessageToSubNote: vi.fn()
}));

describe("useChatContextMenu", () => {
    const MESSAGES = [
        { id: "m1", role: "user", content: "Question" },
        { id: "m2", role: "assistant", content: "**Answer**" }
    ] as StoredMessage[];
    const setMessages = vi.fn();
    const appendToInput = vi.fn();
    const regenerateLastReply = vi.fn();
    const contextMenuItems = vi.fn(() => [ { title: "injected" } ]);
    let container: HTMLElement;
    let show: MockInstance<typeof contextMenu.show>;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        contextMenuItems.mockReturnValue([ { title: "injected" } ]);
        show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        document.getSelection()?.removeAllRanges();
        act(() => render(null, container));
        container.remove();
    });

    interface Setup {
        isStreaming?: boolean;
        readOnly?: boolean;
        notePath?: string;
        messages?: StoredMessage[];
    }

    function mount({
        isStreaming = false, readOnly = false, notePath, messages = MESSAGES
    }: Setup = {}) {
        const scrollContainerRef: { current: HTMLDivElement | null } = { current: null };
        const chat = {
            scrollContainerRef, messages, isStreaming, setMessages, appendToInput, regenerateLastReply
        } as unknown as UseLlmChatReturn;
        const noteContext = notePath ? { notePath } as NoteContext : undefined;

        function Probe() {
            useChatContextMenu({ chat, noteContext, contextMenuItems, readOnly });
            return (
                <div ref={scrollContainerRef}>
                    {messages.map(({ id }) => (
                        <div key={id} data-message-id={id}>
                            <div className="llm-chat-message-content">{`Text of ${id}`}</div>
                        </div>
                    ))}
                    <div className="error">No id</div>
                </div>
            );
        }
        act(() => render(<Probe />, container));
    }

    function element(selector: string) {
        const found = container.querySelector(selector);
        if (!found) throw new Error(`no element ${selector}`);
        return found;
    }

    const content = (messageId: string) => element(`[data-message-id="${messageId}"] .llm-chat-message-content`);

    /** Right-clicks an element and returns the titles of the menu, or `null` when the native one stays. */
    function rightClick(target: Element) {
        show.mockClear();
        const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        target.dispatchEvent(e);
        expect(e.defaultPrevented).toBe(show.mock.calls.length === 1);
        return show.mock.lastCall ? shownItems().map((item) => item.title) : null;
    }

    const shownItems = () => (show.mock.lastCall?.[0].items ?? []) as MenuCommandItem<unknown>[];

    function press(title: string) {
        const pressed = shownItems().find((item) => item.title === title);
        if (!pressed) throw new Error(`no menu item ${title}`);
        pressed.handler?.(pressed, {} as never);
    }

    function select(from: Element, to = from) {
        const range = document.createRange();
        range.setStart(from.firstChild ?? from, 0);
        range.setEnd(to.firstChild ?? to, 4);
        const selection = document.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    }

    it("acts on the whole message when nothing is selected", async () => {
        mount({ notePath: "root/chat" });
        expect(rightClick(content("m1"))).toEqual([
            "injected", "llm_chat.copy_message", "llm_chat.save_to_subnote", "llm_chat.delete_message"
        ]);
        expect(rightClick(content("m2"))).toEqual([
            "injected", "llm_chat.copy_message", "llm_chat.save_to_subnote", "llm_chat.regenerate",
            "llm_chat.delete_message"
        ]);

        press("llm_chat.copy_message");
        expect(copyMessageToClipboard).toHaveBeenCalledExactlyOnceWith("**Answer**");
        press("llm_chat.save_to_subnote");
        expect(saveMessageToSubNote).toHaveBeenCalledExactlyOnceWith("root/chat", "**Answer**");
        press("llm_chat.regenerate");
        expect(regenerateLastReply).toHaveBeenCalledOnce();

        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        press("llm_chat.delete_message");
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
        await Promise.resolve();
        expect(setMessages).not.toHaveBeenCalled();
        confirm.mockResolvedValue(true);
        press("llm_chat.delete_message");
        await vi.waitFor(() =>
            expect(setMessages).toHaveBeenCalledExactlyOnceWith([ MESSAGES[0] ]));
    });

    it("saves to the inbox from the sidebar chat, which has no note", () => {
        mount();
        expect(rightClick(content("m1"))).toEqual([
            "injected", "llm_chat.copy_message", "llm_chat.save_as_note", "llm_chat.delete_message"
        ]);
        press("llm_chat.save_as_note");
        expect(saveMessageAsInboxNote).toHaveBeenCalledExactlyOnceWith("Question");
    });

    it("copies and quotes a selection inside the message", () => {
        mount({ notePath: "root/chat" });
        select(content("m2"));
        expect(rightClick(content("m2"))).toEqual([ "llm_chat.copy", "injected", "llm_chat.quote_selection" ]);
        expect(contextMenuItems).toHaveBeenLastCalledWith(expect.objectContaining({
            messageId: "m2", root: content("m2"), selectionRange: expect.any(Range), streaming: false
        }));

        press("llm_chat.quote_selection");
        expect(appendToInput).toHaveBeenCalledOnce();
        expect(appendToInput.mock.lastCall?.[0]).toContain("Text");
        expect(appendToInput.mock.lastCall?.[0]).toContain("m2");

        const execCommand = vi.fn(() => true);
        const showMessage = vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        const showError = vi.spyOn(toast, "showError").mockReturnValue(undefined);
        const original = document.execCommand;
        document.execCommand = execCommand;
        try {
            press("llm_chat.copy");
            expect(execCommand).toHaveBeenCalledExactlyOnceWith("copy");
            expect(showMessage).toHaveBeenCalledExactlyOnceWith("clipboard.copy_success");
            execCommand.mockReturnValue(false);
            press("llm_chat.copy");
            expect(showError).toHaveBeenCalledExactlyOnceWith("clipboard.copy_failed");
        } finally {
            document.execCommand = original;
        }
    });

    it("ignores a selection that reaches outside the message", () => {
        mount();
        select(content("m1"), content("m2"));
        expect(rightClick(content("m1"))).toContain("llm_chat.copy_message");
        expect(contextMenuItems).toHaveBeenLastCalledWith(expect.objectContaining({ selectionRange: null }));
    });

    it("offers nothing that changes the chat while a reply streams or when it is read-only", () => {
        mount({ isStreaming: true, notePath: "root/chat" });
        expect(rightClick(content("m2"))).toEqual(
            [ "injected", "llm_chat.copy_message", "llm_chat.save_to_subnote" ]);
        expect(contextMenuItems).toHaveBeenLastCalledWith(expect.objectContaining({ streaming: true }));
        select(content("m2"));
        expect(rightClick(content("m2"))).toEqual([ "llm_chat.copy", "injected" ]);

        act(() => render(null, container));
        contextMenuItems.mockClear();
        mount({ readOnly: true, notePath: "root/chat" });
        document.getSelection()?.removeAllRanges();
        expect(rightClick(content("m2"))).toEqual([ "llm_chat.copy_message", "llm_chat.save_to_subnote" ]);
        select(content("m2"));
        expect(rightClick(content("m2"))).toEqual([ "llm_chat.copy" ]);
        expect(contextMenuItems).not.toHaveBeenCalled();
    });

    it("leaves the native menu on a message there is nothing to do with", () => {
        const image = { type: "image", attachmentId: "a1", mime: "image/png", title: "", url: "i" };
        const messages = [ { id: "m1", role: "user", content: [ image ] } ] as StoredMessage[];
        contextMenuItems.mockReturnValue([]);
        mount({ messages, isStreaming: true });
        expect(rightClick(content("m1"))).toBeNull();

        act(() => render(null, container));
        mount({ messages });
        expect(rightClick(content("m1"))).toEqual([ "llm_chat.delete_message" ]);
    });

    it("leaves the native menu outside the messages and once unmounted", () => {
        mount();
        expect(rightClick(element(".error"))).toBeNull();

        const target = content("m1");
        const scroller = target.closest("[data-message-id]")?.parentElement;
        act(() => render(null, container));
        if (!scroller) throw new Error("expected the scroll container");
        container.appendChild(scroller);
        scroller.replaceChildren(target);
        expect(rightClick(target)).toBeNull();
    });
});
