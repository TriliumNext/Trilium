import type { ComponentChildren } from "preact";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";

/** The chat notes on the server, most recently modified first. */
let serverChats: string[] = [];
let createdCount = 0;
/** The title of the open chat note. */
let chatTitle: string | undefined;

vi.mock("../../services/date_notes.js", () => ({
    default: {
        getMostRecentLlmChat: vi.fn(async () => serverChats.length ? { noteId: serverChats[0] } : null),
        createLlmChat: vi.fn(async () => createChat()),
        getRecentLlmChats: vi.fn(async () => [])
    }
}));
vi.mock("../../services/server.js", () => ({
    default: {
        get: vi.fn(async () => ({ content: JSON.stringify({ version: 1, messages: [] }) })),
        put: vi.fn(async () => undefined),
        post: vi.fn(async () => ({})),
        remove: vi.fn(async (url: string) => {
            serverChats = serverChats.filter(noteId => !url.startsWith(`notes/${noteId}?`));
        })
    }
}));
vi.mock("../../services/dialog.js", () => ({ default: { confirm: vi.fn(async () => true), prompt: vi.fn() } }));
vi.mock("../../services/ws.js", () => ({ default: {} }));
const openInNewTab = vi.hoisted(() => vi.fn());
vi.mock("../../components/app_context.js", () => ({ default: { tabManager: { openInNewTab } } }));

const fakeChat = {
    messages: [],
    hasInputText: true,
    pendingAttachments: [],
    isStreaming: false,
    getInput: vi.fn(() => "Hello"),
    setInput: vi.fn(),
    getContent: vi.fn(() => ({ version: 1, messages: [] })),
    loadFromContent: vi.fn(),
    clearMessages: vi.fn(),
    setContextNoteId: vi.fn(),
    setChatNoteId: vi.fn((noteId: string | undefined) => { fakeChat.chatNoteId = noteId; }),
    chatNoteId: undefined as string | undefined,
    /** The chat note the message was sent to. */
    submittedTo: undefined as string | undefined,
    handleSubmit: vi.fn(async () => { fakeChat.submittedTo = fakeChat.chatNoteId; })
};

vi.mock("../type_widgets/llm_chat/useLlmChat.js", () => ({ useLlmChat: () => fakeChat }));
vi.mock("../type_widgets/llm_chat/chat_context_menu.js", () => ({ useChatContextMenu: vi.fn() }));
vi.mock("../type_widgets/llm_chat/chat_highlights.js", () => ({ useChatHighlights: () => ({ highlightMenuItems: [] }) }));
vi.mock("../type_widgets/llm_chat/ChatMessageList.js", () => ({ default: () => null }));
vi.mock("../type_widgets/llm_chat/ChatReadOnlyNotice.js", () => ({ default: () => null }));
vi.mock("../type_widgets/llm_chat/ChatInputBar.js", () => ({
    default: ({ onSubmit }: { onSubmit: (e: Event) => void }) => <form className="chat-input" onSubmit={onSubmit} />
}));
vi.mock("../react/hooks/note.js", () => ({
    useNote: () => null,
    useNoteProperty: () => chatTitle,
    useNoteLabelBoolean: () => [ false ]
}));
vi.mock("../react/hooks/tree.js", () => ({
    useActiveNoteContext: () => ({ noteId: null, note: null })
}));
vi.mock("../react/hooks/editor.js", () => ({
    useSpacedUpdate: () => ({ scheduleUpdate: vi.fn(), updateNowIfNecessary: async () => undefined })
}));
vi.mock("../react/ActionButton.js", () => ({
    default: ({ icon, onClick }: { icon: string; onClick: (e: MouseEvent) => void }) => <button data-icon={icon} onClick={onClick} />
}));
vi.mock("../react/Dropdown.js", () => ({
    default: ({ text, children }: { text?: ComponentChildren; children: ComponentChildren }) => <div>{text}{children}</div>
}));
vi.mock("../react/FormList.js", () => ({
    FormListItem: ({ icon, onClick, children }: { icon?: string; onClick?: () => void; children: ComponentChildren }) =>
        <li data-icon={icon} onClick={onClick}>{children}</li>,
    FormDropdownDivider: () => null
}));
vi.mock("./RightPanelWidget.js", async () => {
    const { createContext } = await import("preact");
    return {
        default: ({ buttons, children }: { buttons: ComponentChildren; children: ComponentChildren }) => <div>{buttons}{children}</div>,
        TabHeaderSlot: createContext<HTMLElement | null>(null)
    };
});

import { TabHeaderSlot } from "./RightPanelWidget.js";
import SidebarChat from "./SidebarChat";

describe("SidebarChat", () => {
    beforeEach(() => {
        serverChats = [ "chatOpen", "chatOlder" ];
        createdCount = 0;
        chatTitle = undefined;
        fakeChat.chatNoteId = undefined;
        fakeChat.submittedTo = undefined;
    });

    it("sends the first message after deleting the open chat to a new chat, not to an older one", async () => {
        const container = renderInto(<SidebarChat />);
        await vi.waitFor(() => expect(fakeChat.chatNoteId).toBe("chatOpen"));

        const deleteItem = container.querySelector<HTMLLIElement>("li[data-icon='bx bx-trash']");
        expect(deleteItem).not.toBeNull();
        deleteItem?.click();
        await vi.waitFor(() => expect(fakeChat.chatNoteId).toBeUndefined());
        expect(serverChats).toEqual([ "chatOlder" ]);

        const form = container.querySelector("form.chat-input");
        expect(form).not.toBeNull();
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(fakeChat.handleSubmit).toHaveBeenCalled());

        expect(fakeChat.submittedTo).toBe("chatNew1");
        expect(serverChats).toEqual([ "chatNew1", "chatOlder" ]);
    });

    it("opens the user's own chat history, or `_llmChat` where the server names none", async () => {
        const container = renderInto(<SidebarChat />);
        await vi.waitFor(() => expect(fakeChat.chatNoteId).toBe("chatOpen"));
        const viewAll = container.querySelector<HTMLLIElement>("li[data-icon='bx bx-folder-open']");
        expect(viewAll).not.toBeNull();

        viewAll?.click();
        expect(openInNewTab).toHaveBeenLastCalledWith("_llmChat", "_llmChat", true);

        window.glob.personalNoteIds = {
            llmChat: "llmChat_alice", search: "search_alice", linkSearch: "linkSearch_alice", bulkAction: "bulkAction_alice",
            userHidden: "userHidden_alice", customDictionary: "customDictionary_alice"
        };
        try {
            viewAll?.click();
            expect(openInNewTab).toHaveBeenLastCalledWith("llmChat_alice", "llmChat_alice", true);
        } finally {
            delete window.glob.personalNoteIds;
        }
    });

    it("puts its controls in the host's header slot when there is one, titled by the conversation", async () => {
        chatTitle = "Trip planning";
        const slot = document.createElement("div");
        document.body.appendChild(slot);
        const container = renderInto(
            <TabHeaderSlot.Provider value={slot}>
                <SidebarChat />
            </TabHeaderSlot.Provider>
        );
        await vi.waitFor(() => expect(fakeChat.chatNoteId).toBe("chatOpen"));

        expect(slot.querySelector("[data-icon='bx bx-plus']")).not.toBeNull();
        expect(slot.querySelector("li[data-icon='bx bx-trash']")).not.toBeNull();
        expect(container.querySelector("[data-icon='bx bx-plus']")).toBeNull();
        expect(slot.querySelector(".sidebar-chat-title")?.textContent).toBe("Trip planning");
        slot.remove();
    });
});

function createChat() {
    const noteId = `chatNew${++createdCount}`;
    serverChats.unshift(noteId);
    return { noteId };
}
