import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    readOnly: false,
    chat: {
        scrollContainerRef: { current: null as HTMLElement | null },
        setChatNoteId: vi.fn(),
        focusInput: vi.fn(),
        getContent: vi.fn(),
        loadFromContent: vi.fn(),
        clearMessages: vi.fn()
    },
    useLlmChat: vi.fn(),
    useEditorSpacedUpdate: vi.fn(),
    scheduleUpdate: vi.fn(),
    useChatContextMenu: vi.fn(),
    inputProps: vi.fn()
}));

vi.mock("./useLlmChat.js", () => ({ useLlmChat: mocks.useLlmChat }));
vi.mock("../../react/hooks/editor.js", () => ({
    useEditorSpacedUpdate: mocks.useEditorSpacedUpdate
}));
vi.mock("../../react/hooks/note.js", () => ({ useNoteLabelBoolean: () => [ mocks.readOnly ] }));
vi.mock("./chat_context_menu.js", () => ({ useChatContextMenu: mocks.useChatContextMenu }));
vi.mock("./chat_highlights.js", () => ({ useChatHighlights: () => ({ highlightMenuItems: [] }) }));
vi.mock("./chat_toc.js", () => ({ useChatToc: () => {} }));
vi.mock("./ChatMessageList.js", () => ({ default: () => null }));
vi.mock("./ChatInputBar.js", () => ({
    default: (props: object) => {
        mocks.inputProps(props);
        return <div className="input-bar" />;
    }
}));

import type FNote from "../../../entities/fnote";
import { renderInto } from "../../../test/render";
import type { TypeWidgetProps } from "../type_widget";
import { MESSAGE_JUMP_CLASS } from "./chat_quote";
import LlmChat from "./LlmChat";

describe("LlmChat", () => {
    beforeEach(() => {
        mocks.readOnly = false;
        mocks.useLlmChat.mockReturnValue(mocks.chat);
        mocks.useEditorSpacedUpdate.mockReturnValue({ scheduleUpdate: mocks.scheduleUpdate });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    async function show() {
        const props = { note: { noteId: "chat1" } as FNote, isVisible: true };
        let container = document.createElement("div");
        await act(async () => {
            container = renderInto(<LlmChat {...props as TypeWidgetProps} />);
        });
        return container;
    }

    function editorOptions() {
        return mocks.useEditorSpacedUpdate.mock.lastCall?.[0];
    }

    it("saves the chat to its note whenever its messages or settings change", async () => {
        await show();
        expect(mocks.chat.setChatNoteId).toHaveBeenCalledExactlyOnceWith("chat1");

        const content = { version: 1, messages: [ { id: "m1" } ] };
        mocks.chat.getContent.mockReturnValue(content);
        expect(editorOptions()).toMatchObject({ noteType: "llmChat", note: { noteId: "chat1" } });
        expect(JSON.parse(editorOptions().getData().content)).toEqual(content);

        const [ onMessagesChange ] = mocks.useLlmChat.mock.lastCall ?? [];
        const props = mocks.inputProps.mock.lastCall?.[0];
        const changes = [
            onMessagesChange, props.onWebSearchChange, props.onNoteToolsChange,
            props.onExtendedThinkingChange, props.onPermissionsChange, props.onModelChange
        ];
        for (const [ index, change ] of changes.entries()) {
            change();
            expect(mocks.scheduleUpdate).toHaveBeenCalledTimes(index + 1);
        }
    });

    it("loads the note's chat, and starts over for one that is empty or unreadable", async () => {
        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        await show();
        const { onContentChange } = editorOptions();

        onContentChange("{\"version\":1,\"messages\":[]}");
        expect(mocks.chat.loadFromContent)
            .toHaveBeenCalledExactlyOnceWith({ version: 1, messages: [] });
        expect(mocks.chat.clearMessages).not.toHaveBeenCalled();

        onContentChange("");
        expect(mocks.chat.clearMessages).toHaveBeenCalledTimes(1);
        expect(logError).not.toHaveBeenCalled();
        onContentChange("{broken");
        expect(mocks.chat.clearMessages).toHaveBeenCalledTimes(2);
        expect(logError).toHaveBeenCalledOnce();
        expect(mocks.chat.loadFromContent).toHaveBeenCalledOnce();
    });

    it("makes the quote links of the timeline jump to their message", async () => {
        const timeline = document.createElement("div");
        const quoted = document.createElement("div");
        quoted.dataset.messageId = "m1";
        const link = document.createElement("a");
        link.className = MESSAGE_JUMP_CLASS;
        link.dataset.messageId = "m1";
        timeline.append(quoted, link);
        const scrollIntoView = vi.spyOn(quoted, "scrollIntoView").mockImplementation(() => {});
        mocks.chat.scrollContainerRef.current = timeline;
        await show();
        mocks.chat.scrollContainerRef.current = null;
        link.click();
        expect(scrollIntoView).toHaveBeenCalledOnce();
    });

    it("replaces the input of a read-only chat with a notice", async () => {
        let container = await show();
        expect(container.querySelector(".input-bar")).not.toBeNull();
        expect(container.querySelector(".llm-chat-read-only-notice")).toBeNull();
        expect(mocks.useChatContextMenu.mock.lastCall?.[0].readOnly).toBe(false);

        mocks.readOnly = true;
        container = await show();
        expect(container.querySelector(".input-bar")).toBeNull();
        expect(container.querySelector(".llm-chat-read-only-notice")).not.toBeNull();
        expect(mocks.useChatContextMenu.mock.lastCall?.[0].readOnly).toBe(true);
    });
});
