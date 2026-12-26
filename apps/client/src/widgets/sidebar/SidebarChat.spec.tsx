import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";

/** The chat notes on the server, most recently modified first. */
let serverChats: string[] = [];
let createdCount = 0;
/** The title of the open chat note. */
let chatTitle: string | undefined;
let isReadOnly = false;
/** The note open beside the sidebar. */
let activeNoteId: string | null = null;
const hideDropdown = vi.hoisted(() => vi.fn());
const tabManager = vi.hoisted(() => ({
    openInNewTab: vi.fn(),
    openTabWithNoteWithHoisting: vi.fn(async () => undefined)
}));
const waitForMaxKnownEntityChangeId = vi.hoisted(() => vi.fn(async () => undefined));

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
vi.mock("../../services/ws.js", () => ({ default: { waitForMaxKnownEntityChangeId } }));
vi.mock("../../components/app_context.js", () => ({ default: { tabManager } }));

const fakeChat = {
    messages: [] as object[],
    hasInputText: true,
    pendingAttachments: [] as object[],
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
vi.mock("../type_widgets/llm_chat/ChatReadOnlyNotice.js", () => ({
    default: () => <p className="read-only-notice" />
}));
vi.mock("../type_widgets/llm_chat/ChatInputBar.js", () => ({
    default: ({ onSubmit, onPermissionsChange }: {
        onSubmit: (e: Event) => void; onPermissionsChange: () => void;
    }) => (
        <form className="chat-input" onSubmit={onSubmit}>
            <button type="button" className="change-permissions" onClick={onPermissionsChange} />
        </form>
    )
}));
vi.mock("../react/hooks/note.js", () => ({
    useNote: (noteId: string | null) => (noteId ? { noteId, title: chatTitle } : null),
    useNoteProperty: () => chatTitle,
    useNoteLabelBoolean: () => [ isReadOnly ]
}));
vi.mock("../react/hooks/tree.js", () => ({
    useActiveNoteContext: () => ({ noteId: activeNoteId, note: null })
}));
vi.mock("../react/ActionButton.js", () => ({
    default: ({ icon, onClick }: { icon: string; onClick: (e: MouseEvent) => void }) => <button data-icon={icon} onClick={onClick} />
}));
vi.mock("../react/Dropdown.js", () => ({
    default: ({ text, children, onShown, dropdownRef }: {
        text?: ComponentChildren; children: ComponentChildren; onShown?: () => void;
        dropdownRef?: { current: unknown };
    }) => {
        if (dropdownRef) dropdownRef.current = { hide: hideDropdown };
        return (
            <div>
                {onShown && <button className="open-history" onClick={onShown} />}
                {text}{children}
            </div>
        );
    }
}));
vi.mock("../react/FormList.js", () => ({
    FormListItem: ({ icon, className, onClick, disabled, children }: {
        icon?: string; className?: string; onClick?: () => void; disabled?: boolean;
        children: ComponentChildren;
    }) => (
        <li data-icon={icon} data-disabled={!!disabled} className={className} onClick={onClick}>
            {children}
        </li>
    ),
    FormDropdownDivider: () => null
}));
vi.mock("./RightPanelWidget.js", async () => {
    const { createContext } = await import("preact");
    return {
        default: ({ buttons, children }: { buttons: ComponentChildren; children: ComponentChildren }) => <div>{buttons}{children}</div>,
        TabHeaderSlot: createContext<HTMLElement | null>(null)
    };
});

import dateNoteService from "../../services/date_notes.js";
import dialog from "../../services/dialog.js";
import server from "../../services/server.js";
import { TabHeaderSlot } from "./RightPanelWidget.js";
import SidebarChat from "./SidebarChat";

describe("SidebarChat", () => {
    beforeEach(() => {
        serverChats = [ "chatOpen", "chatOlder" ];
        createdCount = 0;
        chatTitle = undefined;
        isReadOnly = false;
        fakeChat.chatNoteId = undefined;
        fakeChat.submittedTo = undefined;
        fakeChat.hasInputText = true;
        fakeChat.isStreaming = false;
        fakeChat.messages = [];
        fakeChat.pendingAttachments = [];
        activeNoteId = null;
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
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

    /** Opens the sidebar on the most recent chat, whose saved content the server answers with. */
    async function open() {
        let container = document.createElement("div");
        await settled(() => { container = renderInto(<SidebarChat />); });
        expect(fakeChat.chatNoteId).toBe(serverChats[0]);
        const press = async (selector: string) => {
            const target = container.querySelector<HTMLElement>(selector);
            expect(target, selector).not.toBeNull();
            await settled(() => target?.click());
        };
        return { container, press };
    }

    /** The content each save wrote, by the URL it went to. */
    function saves() {
        return vi.mocked(server.put).mock.calls;
    }

    it("restores the most recent chat, and starts empty without one", async () => {
        const saved = { version: 1, messages: [ { id: "m1" } ] };
        vi.mocked(server.get).mockResolvedValueOnce({ content: JSON.stringify(saved) });
        await open();
        expect(server.get).toHaveBeenCalledExactlyOnceWith("notes/chatOpen/blob");
        expect(fakeChat.loadFromContent).toHaveBeenCalledExactlyOnceWith(saved);
        expect(fakeChat.clearMessages).not.toHaveBeenCalled();

        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(server.get).mockResolvedValueOnce({ content: "{broken" });
        await open();
        expect(logError).toHaveBeenCalledOnce();
        expect(fakeChat.loadFromContent).toHaveBeenCalledOnce();

        serverChats = [];
        fakeChat.chatNoteId = "stale";
        await settled(() => void renderInto(<SidebarChat />));
        expect(fakeChat.clearMessages).toHaveBeenCalledOnce();
        expect(fakeChat.chatNoteId).toBeUndefined();
    });

    it("opens no chat whose answer comes after the sidebar closed", async () => {
        const saved = { content: JSON.stringify({ version: 1, messages: [ { id: "m1" } ] }) };
        // Closed while the server looks for the chat, then while it reads the chat.
        let answer: (chat: { noteId: string }) => void = () => {};
        vi.mocked(dateNoteService.getMostRecentLlmChat).mockImplementationOnce(
            () => new Promise((resolve) => { answer = resolve as typeof answer; }));
        let container = document.createElement("div");
        await settled(() => { container = renderInto(<SidebarChat />); });
        act(() => render(null, container));
        await settled(() => answer({ noteId: "chatOpen" }));
        expect(server.get).not.toHaveBeenCalled();

        let answerContent: (blob: typeof saved) => void = () => {};
        vi.mocked(server.get).mockImplementationOnce(
            () => new Promise((resolve) => { answerContent = resolve as typeof answerContent; }));
        await settled(() => { container = renderInto(<SidebarChat />); });
        expect(server.get).toHaveBeenCalledOnce();
        act(() => render(null, container));
        await settled(() => answerContent(saved));
        expect(fakeChat.loadFromContent).not.toHaveBeenCalled();
    });

    it("saves the open chat's changes to its own note before starting a new one", async () => {
        const { press } = await open();
        await press(".change-permissions");
        expect(saves()).toEqual([]);

        fakeChat.getContent.mockReturnValueOnce({ version: 1, messages: [], open: true } as never);
        vi.mocked(dateNoteService.createLlmChat).mockImplementationOnce(async () => {
            expect(saves()).toHaveLength(1);
            return createChat() as never;
        });
        await press("[data-icon='bx bx-plus']");
        expect(saves()).toEqual([ [ "notes/chatOpen/data", {
            content: JSON.stringify({ version: 1, messages: [], open: true })
        } ] ]);
        expect(fakeChat.chatNoteId).toBe("chatNew1");
        expect(fakeChat.clearMessages).toHaveBeenCalledOnce();

        // A failure keeps the open chat as it is.
        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(dateNoteService.createLlmChat).mockRejectedValueOnce(new Error("offline"));
        await press("[data-icon='bx bx-plus']");
        expect(logError).toHaveBeenCalledOnce();
        expect(fakeChat.chatNoteId).toBe("chatNew1");
        expect(fakeChat.clearMessages).toHaveBeenCalledOnce();
    });

    it("moves the chat to its permanent place, opens it there and starts over", async () => {
        const { press } = await open();
        await press(".change-permissions");
        vi.mocked(server.post).mockImplementationOnce(async () => {
            // The move takes the chat along with its latest changes.
            expect(saves().map(([ url ]) => url)).toEqual([ "notes/chatOpen/data" ]);
            return { notePath: "root/chats/chatOpen" };
        });
        await press("li[data-icon='bx bx-save']");
        expect(server.post).toHaveBeenCalledExactlyOnceWith(
            "special-notes/save-llm-chat", { llmChatNoteId: "chatOpen" });
        expect(fakeChat.chatNoteId).toBe("chatNew1");
        expect(fakeChat.clearMessages).toHaveBeenCalledOnce();
        expect(tabManager.openTabWithNoteWithHoisting)
            .toHaveBeenCalledExactlyOnceWith("root/chats/chatOpen", { activate: true });
        expect(waitForMaxKnownEntityChangeId.mock.invocationCallOrder[0])
            .toBeLessThan(tabManager.openTabWithNoteWithHoisting.mock.invocationCallOrder[0]);

        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(server.post).mockRejectedValueOnce(new Error("offline"));
        await press("li[data-icon='bx bx-save']");
        expect(logError).toHaveBeenCalledOnce();
        expect(fakeChat.chatNoteId).toBe("chatNew1");
        expect(tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
    });

    it("switches to a chat of the history, and deletes one only once confirmed", async () => {
        const { container, press } = await open();
        const rows = () =>
            [ ...container.querySelectorAll<HTMLElement>(".sidebar-chat-history-item") ];
        const titles = () => rows().map((row) => row.querySelector("strong, span")?.textContent);
        const pressIn = async (row: HTMLElement, selector?: string) => {
            const target = selector ? row.querySelector<HTMLElement>(selector) : row;
            expect(target).not.toBeNull();
            await settled(() => target?.click());
        };
        expect(rows()).toEqual([]);
        const recent = serverChats.map((noteId) => ({
            noteId, title: `Title of ${noteId}`, dateModified: "2026-01-01 10:00:00.000+0000"
        }));
        vi.mocked(dateNoteService.getRecentLlmChats).mockResolvedValueOnce(recent as never);
        await press(".open-history");
        expect(dateNoteService.getRecentLlmChats).toHaveBeenLastCalledWith(10);
        expect(titles()).toEqual([ "Title of chatOpen", "Title of chatOlder" ]);
        expect(rows().map((row) => row.classList.contains("active"))).toEqual([ true, false ]);

        // The open chat has nothing to load again.
        vi.mocked(server.get).mockClear();
        await pressIn(rows()[0]);
        expect(server.get).not.toHaveBeenCalled();

        await press(".change-permissions");
        const older = { version: 1, messages: [ { id: "old" } ] };
        vi.mocked(server.get).mockImplementationOnce(async () => {
            expect(saves().map(([ url ]) => url)).toEqual([ "notes/chatOpen/data" ]);
            return { content: JSON.stringify(older) };
        });
        hideDropdown.mockClear();
        await pressIn(rows()[1]);
        expect(hideDropdown).toHaveBeenCalledOnce();
        expect(server.get).toHaveBeenCalledExactlyOnceWith("notes/chatOlder/blob");
        expect(fakeChat.loadFromContent).toHaveBeenLastCalledWith(older);
        expect(fakeChat.chatNoteId).toBe("chatOlder");
        expect(rows().map((row) => row.classList.contains("active"))).toEqual([ false, true ]);

        // Deleting a chat besides the open one leaves the open one alone, and opens neither.
        vi.mocked(dialog.confirm).mockResolvedValueOnce(false);
        await pressIn(rows()[0], "button");
        expect(server.remove).not.toHaveBeenCalled();
        await pressIn(rows()[0], "button");
        expect(vi.mocked(server.remove).mock.calls[0][0])
            .toMatch(/^notes\/chatOpen\?.*eraseNotes=false/);
        expect(titles()).toEqual([ "Title of chatOlder" ]);
        expect(fakeChat.chatNoteId).toBe("chatOlder");
        expect(fakeChat.clearMessages).not.toHaveBeenCalled();
        expect(server.get).toHaveBeenCalledOnce();
    });

    it("keeps the open chat when another cannot be loaded, and opens the list of all", async () => {
        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        const { container, press } = await open();
        vi.mocked(dateNoteService.getRecentLlmChats).mockResolvedValueOnce(
            [ { noteId: "chatOlder", title: "Older", dateModified: "2026-01-01" } ] as never);
        await press(".open-history");
        // A failed refresh leaves the list as it was.
        vi.mocked(dateNoteService.getRecentLlmChats).mockRejectedValueOnce(new Error("offline"));
        await press(".open-history");
        expect(container.querySelectorAll(".sidebar-chat-history-item")).toHaveLength(1);

        vi.mocked(server.get).mockRejectedValueOnce(new Error("offline"));
        await press(".sidebar-chat-history-item");
        expect(fakeChat.chatNoteId).toBe("chatOpen");
        vi.mocked(server.remove).mockRejectedValueOnce(new Error("offline"));
        await press(".sidebar-chat-history-item button");
        expect(container.querySelectorAll(".sidebar-chat-history-item")).toHaveLength(1);
        expect(logError).toHaveBeenCalledTimes(3);

        await press("li[data-icon='bx bx-folder-open']");
        expect(tabManager.openInNewTab)
            .toHaveBeenCalledExactlyOnceWith("_llmChat", "_llmChat", true);
    });

    it("renames the chat to a name that is new and not blank", async () => {
        chatTitle = "Trip";
        const { press } = await open();
        for (const answer of [ null, "   ", " Trip " ]) {
            vi.mocked(dialog.prompt).mockResolvedValueOnce(answer);
            await press("li[data-icon='bx bx-edit-alt']");
        }
        expect(vi.mocked(dialog.prompt).mock.calls[0][0]).toMatchObject({ defaultValue: "Trip" });
        expect(saves()).toEqual([]);

        vi.mocked(dialog.prompt).mockResolvedValueOnce(" Holiday ");
        await press("li[data-icon='bx bx-edit-alt']");
        expect(saves()).toEqual([ [ "notes/chatOpen/title", { title: "Holiday" } ] ]);
    });

    it("sends the draft from before the wait for a new chat, or nothing", async () => {
        fakeChat.isStreaming = true;
        const { container } = await open();
        const submit = () => settled(() => {
            container.querySelector("form.chat-input")
                ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        await submit();
        fakeChat.isStreaming = false;
        fakeChat.hasInputText = false;
        await submit();
        expect(fakeChat.handleSubmit).not.toHaveBeenCalled();
        fakeChat.pendingAttachments = [ { attachmentId: "a1" } ];
        await submit();
        expect(fakeChat.handleSubmit).toHaveBeenCalledOnce();
        vi.mocked(fakeChat.handleSubmit).mockClear();
        fakeChat.hasInputText = true;
        fakeChat.pendingAttachments = [];

        await submit();
        expect(dateNoteService.createLlmChat).not.toHaveBeenCalled();
        expect(fakeChat.setInput).toHaveBeenLastCalledWith("Hello");
        expect(fakeChat.submittedTo).toBe("chatOpen");

        // With its note gone, the chat has to get another one first.
        const deleteItem = container.querySelector<HTMLElement>("li[data-icon='bx bx-trash']");
        await settled(() => deleteItem?.click());
        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(dateNoteService.createLlmChat).mockRejectedValueOnce(new Error("offline"));
        await submit();
        vi.mocked(dateNoteService.createLlmChat).mockResolvedValueOnce(null as never);
        await submit();
        expect(logError).toHaveBeenCalledTimes(2);
        expect(fakeChat.handleSubmit).toHaveBeenCalledOnce();
    });

    it("offers only what the open chat allows, and shares the note beside it", async () => {
        const icons = [ "bx-save", "bx-edit-alt", "bx-trash" ];
        const disabled = (container: HTMLElement) => icons.map((icon) =>
            container.querySelector<HTMLElement>(`li[data-icon='bx ${icon}']`)?.dataset.disabled);
        activeNoteId = "beside";
        fakeChat.messages = [ { id: "m1" } ];
        expect(disabled((await open()).container)).toEqual([ "false", "false", "false" ]);
        expect(fakeChat.setContextNoteId).toHaveBeenLastCalledWith("beside");

        // A chat without messages has nothing worth a permanent place.
        fakeChat.messages = [];
        expect(disabled((await open()).container)).toEqual([ "true", "false", "false" ]);

        activeNoteId = null;
        serverChats = [];
        let container = document.createElement("div");
        await settled(() => { container = renderInto(<SidebarChat />); });
        expect(disabled(container)).toEqual([ "true", "true", "true" ]);
        expect(fakeChat.setContextNoteId).toHaveBeenLastCalledWith(undefined);
    });

    it("replaces the input of a read-only chat with a notice", async () => {
        const editable = await open();
        expect(editable.container.querySelector(".chat-input")).not.toBeNull();
        expect(editable.container.querySelector(".read-only-notice")).toBeNull();
        isReadOnly = true;
        const { container } = await open();
        expect(container.querySelector(".chat-input")).toBeNull();
        expect(container.querySelector(".read-only-notice")).not.toBeNull();
    });
});

function createChat() {
    const noteId = `chatNew${++createdCount}`;
    serverChats.unshift(noteId);
    return { noteId };
}

/** Runs `action`, then the requests it makes and the effects that follow them. */
async function settled(action: () => void) {
    await act(async () => action());
    for (let i = 0; i < 4; i++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }
}
