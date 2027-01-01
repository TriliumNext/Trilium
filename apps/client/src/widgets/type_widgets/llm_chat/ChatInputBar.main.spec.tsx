import type { ComponentChildren, RefObject } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CKEditorApi } from "../../react/CKEditor";

/** The props the bar hands the stand-ins of its heavier children, as of the latest render. */
const mocks = vi.hoisted(() => ({
    editorProps: undefined as undefined | {
        apiRef: RefObject<CKEditorApi | undefined>;
        onChange(html: string): void;
        onInitialized(editor: unknown): void;
    },
    toolsProps: undefined as undefined | Record<string, (...args: unknown[]) => void>,
    effortProps: undefined as undefined | { onChange(effort: string): void },
    modalProps: undefined as undefined | {
        show: boolean;
        existingProvider?: { id: string };
        initialStep?: string;
        onHidden(): void;
        onSave(provider: object): Promise<void>;
    },
    insertNewBlock: vi.fn(),
    isSelectionInCodeBlock: vi.fn(() => false),
    outdentListItemAtStart: vi.fn(() => false)
}));

vi.mock("../../../services/i18n.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/i18n.js")>()),
    t: (key: string) => key
}));
vi.mock("@triliumnext/ckeditor5", () => ({ AttributeEditor: class {}, CHAT_INPUT_PLUGINS: [] }));
vi.mock("../../react/CKEditor.js", () => ({
    default: (props: NonNullable<typeof mocks.editorProps>) => {
        mocks.editorProps = props;
        return <div className="editor-stub" />;
    }
}));
vi.mock("./chat_input_editing.js", () => ({
    insertNewBlock: mocks.insertNewBlock,
    isSelectionInCodeBlock: mocks.isSelectionInCodeBlock,
    outdentListItemAtStart: mocks.outdentListItemAtStart
}));
vi.mock("./ChatToolsDropdown.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./ChatToolsDropdown.js")>()),
    default: (props: NonNullable<typeof mocks.toolsProps>) => {
        mocks.toolsProps = props;
        return null;
    }
}));
vi.mock("./ReasoningEffortDropdown.js", () => ({
    default: (props: NonNullable<typeof mocks.effortProps>) => {
        mocks.effortProps = props;
        return <div className="effort-stub" />;
    }
}));
vi.mock("../options/llm/AddProviderModal.js", () => ({
    default: (props: NonNullable<typeof mocks.modalProps>) => {
        mocks.modalProps = props;
        return null;
    }
}));
vi.mock("../../react/Dropdown.js", () => ({
    default: ({ text, children, disabled }: {
        text: ComponentChildren; children: ComponentChildren; disabled?: boolean;
    }) => (
        <div className="dropdown-stub" data-disabled={disabled}>
            <div className="toggle">{text}</div>
            {children}
        </div>
    )
}));

import options from "../../../services/options";
import server from "../../../services/server";
import { renderInto } from "../../../test/render";
import ChatInputBar from "./ChatInputBar";
import type { UseLlmChatReturn } from "./useLlmChat";

const PDF = {
    type: "file" as const, attachmentId: "pdf", mime: "application/pdf", title: "r.pdf", url: "p"
};
const OPUS = { id: "opus", name: "Claude Opus", provider: "anthropic", providerId: "a_1" };
const LOCAL = {
    id: "llama", name: "Llama", provider: "ollama", providerId: "o_1", attachmentKinds: [],
    costDescription: "free", reasoningEfforts: [ "low", "high" ]
};
const PROVIDERS = [
    { id: "a_1", name: "Anthropic", provider: "anthropic" },
    { id: "o_1", name: "Ollama", provider: "ollama" }
];
/** The state of a chat that uses `LOCAL`. */
const USING_LOCAL = {
    selectedModel: "llama", selectedProvider: "ollama", selectedProviderId: "o_1"
};

type BarProps = Omit<Parameters<typeof ChatInputBar>[0], "chat">;

describe("ChatInputBar", () => {
    beforeEach(() => {
        options.load({
            llmProviders: JSON.stringify(PROVIDERS), llmWebSearchProvider: "", locale: "en"
        } as Parameters<typeof options.load>[0]);
        mocks.editorProps = undefined;
        mocks.modalProps = undefined;
        mocks.effortProps = undefined;
    });

    afterEach(() => {
        vi.restoreAllMocks();
        mocks.insertNewBlock.mockReset();
        mocks.isSelectionInCodeBlock.mockReset().mockReturnValue(false);
        mocks.outdentListItemAtStart.mockReset().mockReturnValue(false);
    });

    function fakeChat(state: object = {}) {
        return {
            availableModels: [ OPUS, LOCAL ],
            modelGroups: [
                { id: "a_1", name: "Anthropic", models: [ OPUS ] },
                { id: "o_1", name: "Ollama", models: [ LOCAL ] },
                { id: "x_1", name: "Unconfigured", models: [] }
            ],
            selectedModel: OPUS.id, selectedProvider: OPUS.provider,
            selectedProviderId: OPUS.providerId,
            hasProvider: true, isCheckingProvider: false, isStreaming: false, hasInputText: true,
            pendingAttachments: [], allowedTools: [], permissionMode: "ask_before_changes",
            enableWebSearch: true, enableNoteTools: false, enableExtendedThinking: false,
            lastPromptTokens: 0, lastCompletionTokens: 0, draftTokens: 0, chatNoteId: "chat1",
            contextNoteId: undefined,
            handleSubmit: vi.fn(), stopStreaming: vi.fn(), setInput: vi.fn(),
            refreshModels: vi.fn(),
            registerInputEditor: vi.fn(), setSelectedModel: vi.fn(), setContextNoteId: vi.fn(),
            setEnableNoteTools: vi.fn(), setEnableWebSearch: vi.fn(),
            setEnableExtendedThinking: vi.fn(),
            setReasoningEffort: vi.fn(), setPermissionMode: vi.fn(), revokeAllowedTool: vi.fn(),
            addPendingAttachment: vi.fn(), removePendingAttachment: vi.fn(),
            ...state
        };
    }

    /** Renders the bar and starts its editor. `rerender()` passes a chat of another state. */
    async function show(chat: ReturnType<typeof fakeChat>, props: BarProps = {}) {
        let setChat: (chat: ReturnType<typeof fakeChat>) => void = () => {};
        function Host() {
            const [ shown, setShown ] = useState(chat);
            setChat = setShown;
            return <ChatInputBar chat={shown as unknown as UseLlmChatReturn} {...props} />;
        }
        let container = document.createElement("div");
        await act(async () => {
            container = renderInto(<Host />);
        });
        const editor = fakeEditor();
        const api = { setText: vi.fn(), focus: vi.fn(), appendBlockQuote: vi.fn() };
        if (chat.hasProvider) {
            await vi.waitFor(() => expect(container.querySelector(".editor-stub")).not.toBeNull());
            await act(async () => {
                const { apiRef, onInitialized } = editorProps();
                apiRef.current = api as unknown as CKEditorApi;
                onInitialized(editor.editor);
            });
        }
        const button = (className: string) => {
            const el = container.querySelector<HTMLButtonElement>(`button.${className}`);
            if (!el) throw new Error(`No button ${className}`);
            return el;
        };
        return {
            container, editor, api, button,
            rerender: (next: ReturnType<typeof fakeChat>) => act(async () => setChat(next))
        };
    }

    function editorProps() {
        if (!mocks.editorProps) throw new Error("The editor has not rendered");
        return mocks.editorProps;
    }

    it("sends on the button and on Enter, clearing the editor for the next message", async () => {
        const chat = fakeChat();
        const { api, button, editor } = await show(chat);
        act(() => editorProps().onChange("<blockquote><p>cats</p></blockquote>"));
        expect(chat.setInput).toHaveBeenCalledExactlyOnceWith("> cats");

        // The message is read from the state the editor's text feeds, so clearing comes after.
        chat.handleSubmit.mockImplementationOnce(
            () => expect(api.setText).not.toHaveBeenCalled());
        act(() => button("composer-submit").click());
        expect(chat.handleSubmit).toHaveBeenCalledOnce();
        expect(api.setText).toHaveBeenCalledExactlyOnceWith("");
        expect(api.focus).toHaveBeenCalledOnce();

        expect(editor.enter()).toBe(true);
        expect(chat.handleSubmit).toHaveBeenCalledTimes(2);
        expect(mocks.insertNewBlock).not.toHaveBeenCalled();
    });

    it("takes the focus off the editor after sending on mobile, to close the keyboard", async () => {
        const { api, editor } = await show(fakeChat());
        editor.root.tabIndex = 0;
        document.body.append(editor.root);
        editor.root.focus();
        expect(document.activeElement).toBe(editor.root);

        const { device } = window.glob;
        window.glob.device = "mobile";
        try {
            editor.enter();
            expect(api.setText).toHaveBeenCalledExactlyOnceWith("");
            expect(api.focus).not.toHaveBeenCalled();
            expect(document.activeElement).not.toBe(editor.root);
        } finally {
            window.glob.device = device;
            editor.root.remove();
        }
    });

    it("keeps the editor's text while the message cannot be sent", async () => {
        const unsent = [
            { isStreaming: true },
            { selectedModel: "removed" },
            { hasInputText: false },
            { ...USING_LOCAL, pendingAttachments: [ PDF ] }
        ];
        for (const state of unsent) {
            const { api, editor, button } = await show(fakeChat(state));
            editor.enter();
            expect(api.setText, JSON.stringify(state)).not.toHaveBeenCalled();
            // While streaming the button stops the reply instead.
            expect(button("composer-submit").disabled).toBe(!("isStreaming" in state));
        }

        // An attachment alone is enough to send where the model reads it.
        const onSubmit = vi.fn();
        const chat = fakeChat({ hasInputText: false, pendingAttachments: [ PDF ] });
        const { api, button } = await show(chat, { onSubmit });
        act(() => button("composer-submit").click());
        expect(onSubmit).toHaveBeenCalledOnce();
        expect(chat.handleSubmit).not.toHaveBeenCalled();
        expect(api.setText).toHaveBeenCalledExactlyOnceWith("");
    });

    it("builds blocks with modified Enter keys, except in a code block", async () => {
        const chat = fakeChat();
        const { editor } = await show(chat);
        expect(editor.enter({ isSoft: true })).toBe(true);
        expect(mocks.insertNewBlock).toHaveBeenCalledTimes(1);
        for (const keystroke of [ "Shift+Enter", "Ctrl+Enter", "Alt+Enter" ]) {
            expect(editor.press(keystroke)).toBe(true);
        }
        expect(mocks.insertNewBlock).toHaveBeenCalledTimes(4);
        expect(mocks.insertNewBlock).toHaveBeenLastCalledWith(editor.editor);
        expect(editor.scrollToTheSelection).toHaveBeenCalledTimes(4);

        mocks.isSelectionInCodeBlock.mockReturnValue(true);
        expect(editor.enter()).toBe(false);
        expect(chat.handleSubmit).not.toHaveBeenCalled();

        // Backspace is the editor's own unless it takes an item out of its list.
        expect(editor.press("Backspace")).toBe(false);
        mocks.outdentListItemAtStart.mockReturnValue(true);
        expect(editor.press("Backspace")).toBe(true);
    });

    it("locks the editor while a reply streams, whose button then stops it", async () => {
        const chat = fakeChat();
        const { editor, button, rerender, container } = await show(chat);
        const lock = editor.editor.enableReadOnlyMode;
        const unlock = editor.editor.disableReadOnlyMode;
        expect(lock).not.toHaveBeenCalled();

        await rerender({ ...chat, isStreaming: true });
        expect(lock).toHaveBeenCalledOnce();
        expect(button("composer-submit").classList.contains("composer-stop")).toBe(true);
        expect(container.querySelector("[data-disabled=true]")).not.toBeNull();
        act(() => button("composer-submit").click());
        expect(chat.stopStreaming).toHaveBeenCalledOnce();
        expect(chat.handleSubmit).not.toHaveBeenCalled();

        unlock.mockClear();
        await rerender({ ...chat, isStreaming: false });
        expect(unlock).toHaveBeenCalledExactlyOnceWith(lock.mock.calls[0][0]);
    });

    it("hands its editor to the chat for as long as it is shown", async () => {
        const chat = fakeChat();
        const { api, rerender } = await show(chat);
        const [ input ] = chat.registerInputEditor.mock.calls[0];
        input.appendBlockQuote("> cats");
        expect(api.appendBlockQuote).toHaveBeenCalledExactlyOnceWith("> cats");
        input.focus();
        expect(api.focus).toHaveBeenCalledOnce();

        const other = vi.fn();
        await rerender({ ...chat, registerInputEditor: other });
        expect(chat.registerInputEditor).toHaveBeenLastCalledWith(undefined);
        expect(other).toHaveBeenCalledOnce();
    });

    it("attaches a file pasted into the editor to the current chat note", async () => {
        const upload = vi.fn(async () => ({
            uploaded: true, url: "api/attachments/new/image/cat.png"
        }));
        const originalUpload = server.upload;
        server.upload = upload;
        try {
            // The chat gets its note only after the editor has registered its listener.
            const chat = fakeChat({ chatNoteId: undefined });
            const { editor, rerender } = await show(chat);
            await rerender({ ...chat, chatNoteId: "late-note" });
            const file = new File([ "x" ], "cat.png", { type: "image/png" });
            const paste = new Event("paste", { bubbles: true, cancelable: true });
            const items = [ { kind: "file", getAsFile: () => file } ];
            Object.assign(paste, { clipboardData: { items } });
            editor.root.dispatchEvent(paste);
            await vi.waitFor(() => expect(chat.addPendingAttachment).toHaveBeenCalledOnce());
            expect(paste.defaultPrevented).toBe(true);
            expect(upload).toHaveBeenCalledExactlyOnceWith(
                "notes/late-note/attachments/upload", file, undefined, "POST");
        } finally {
            server.upload = originalUpload;
        }
    });

    it("picks a model, marking the one in use and naming why a group has none", async () => {
        const chat = fakeChat();
        const onModelChange = vi.fn();
        const { container } = await show(chat, { onModelChange });
        expect(container.querySelector(".toggle")?.textContent).toBe("Opus");
        const items = [ ...container.querySelectorAll<HTMLElement>(".dropdown-item") ];
        const isChecked = (item: HTMLElement) => !!item.querySelector(".bx-check");
        expect(items.map((item) => [ item.textContent?.trim(), isChecked(item) ])).toEqual([
            [ "Opus", true ], [ "Llama (free)", false ], [ "llm_chat.no_models_selected", false ]
        ]);
        expect(items[2].classList.contains("disabled")).toBe(true);

        act(() => items[1].click());
        expect(chat.setSelectedModel).toHaveBeenCalledExactlyOnceWith("llama", "ollama", "o_1");
        expect(onModelChange).toHaveBeenCalledExactlyOnceWith("llama");

        const none = await show(fakeChat({ selectedModel: "removed" }));
        expect(none.container.querySelector(".toggle .llm-chat-model-placeholder")?.textContent)
            .toBe("llm_chat.no_model_selected");
    });

    it("puts the cost of a model on a line of its own on a phone", async () => {
        const inline = await show(fakeChat());
        expect(inline.container.querySelector(".dropdown-item small")?.textContent)
            .toBe("(free)");
        expect(inline.container.querySelector(".dropdown-item .description")).toBeNull();

        vi.resetModules();
        vi.doMock("../../../services/utils.js", async (importOriginal) => ({
            ...(await importOriginal<typeof import("../../../services/utils.js")>()),
            isMobile: () => true
        }));
        try {
            const { default: MobileInputBar } = await import("./ChatInputBar");
            let container = document.createElement("div");
            await act(async () => {
                container = renderInto(
                    <MobileInputBar chat={fakeChat() as unknown as UseLlmChatReturn} />);
            });
            const description = container.querySelector(".dropdown-item .description");
            expect(description?.textContent).toBe("free");
            expect(container.textContent).not.toContain("(free)");
        } finally {
            vi.doUnmock("../../../services/utils.js");
            vi.resetModules();
        }
    });

    it("edits a provider's models in the dialog, and saves the provider in its place", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const chat = fakeChat();
        const { container } = await show(chat);
        const edits = container.querySelectorAll<HTMLElement>(".tn-menu-header-actions button");
        expect(mocks.modalProps?.show).toBe(false);

        // A group whose provider is gone from the settings opens nothing.
        act(() => edits[2].click());
        expect(mocks.modalProps?.show).toBe(false);
        act(() => edits[1].click());
        expect(mocks.modalProps)
            .toMatchObject({ show: true, existingProvider: PROVIDERS[1], initialStep: "models" });

        const edited = { ...PROVIDERS[1], name: "Renamed" };
        await act(async () => mocks.modalProps?.onSave(edited));
        expect(save).toHaveBeenCalledExactlyOnceWith(
            "llmProviders", JSON.stringify([ PROVIDERS[0], edited ]));
        expect(chat.refreshModels).toHaveBeenCalledOnce();
        act(() => mocks.modalProps?.onHidden());
        expect(mocks.modalProps?.show).toBe(false);
    });

    it("asks for a provider while there is none, and adds the one set up", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const checking = await show(fakeChat({ isCheckingProvider: true }));
        expect(checking.container.querySelector(".llm-chat-no-provider")).toBeNull();

        const chat = fakeChat({ hasProvider: false });
        const { container } = await show(chat);
        expect(container.querySelector("form")).toBeNull();
        act(() => container.querySelector<HTMLElement>(".llm-chat-no-provider button")?.click());
        expect(mocks.modalProps?.show).toBe(true);
        expect(mocks.modalProps?.existingProvider).toBeUndefined();

        const added = { id: "new", name: "OpenAI", provider: "openai" };
        await act(async () => mocks.modalProps?.onSave(added));
        expect(save).toHaveBeenCalledExactlyOnceWith(
            "llmProviders", JSON.stringify([ ...PROVIDERS, added ]));
        expect(chat.refreshModels).toHaveBeenCalledOnce();
        act(() => mocks.modalProps?.onHidden());
        expect(mocks.modalProps?.show).toBe(false);
    });

    it("shares the note being read, or stops sharing it", async () => {
        const note = { activeNoteId: "n1", activeNoteTitle: "Trip" };
        const off = fakeChat();
        let bar = await show(off, note);
        expect(bar.button("llm-chat-note-context").classList.contains("active")).toBe(false);
        act(() => bar.button("llm-chat-note-context").click());
        expect(off.setContextNoteId).toHaveBeenCalledExactlyOnceWith("n1");

        const on = fakeChat({ contextNoteId: "n1" });
        bar = await show(on, note);
        expect(bar.button("llm-chat-note-context").classList.contains("active")).toBe(true);
        act(() => bar.button("llm-chat-note-context").click());
        expect(on.setContextNoteId).toHaveBeenCalledExactlyOnceWith(undefined);

        bar = await show(fakeChat());
        expect(bar.container.querySelector(".llm-chat-note-context")).toBeNull();
    });

    it("changes the chat's settings, telling the host which kind changed", async () => {
        const chat = fakeChat();
        const host = {
            onNoteToolsChange: vi.fn(), onPermissionsChange: vi.fn(),
            onExtendedThinkingChange: vi.fn(), onWebSearchChange: vi.fn()
        };
        const { button, rerender, container } = await show(chat, host);
        act(() => mocks.toolsProps?.onNoteToolsChange(true));
        expect(chat.setEnableNoteTools).toHaveBeenCalledExactlyOnceWith(true);
        expect(host.onNoteToolsChange).toHaveBeenCalledOnce();

        act(() => mocks.toolsProps?.onPermissionModeChange("dont_ask"));
        expect(chat.setPermissionMode).toHaveBeenCalledExactlyOnceWith("dont_ask");
        act(() => mocks.toolsProps?.onRevokeAllowedTool("get_note"));
        expect(chat.revokeAllowedTool).toHaveBeenCalledExactlyOnceWith("get_note");
        expect(host.onPermissionsChange).toHaveBeenCalledTimes(2);

        act(() => mocks.toolsProps?.onWebSearchChoose("disabled"));
        expect(chat.setEnableWebSearch).toHaveBeenCalledExactlyOnceWith(false);
        expect(host.onWebSearchChange).toHaveBeenCalledOnce();

        expect(container.querySelector(".effort-stub")).toBeNull();
        act(() => button("llm-chat-capability").click());
        expect(chat.setEnableExtendedThinking).toHaveBeenCalledExactlyOnceWith(true);
        expect(host.onExtendedThinkingChange).toHaveBeenCalledTimes(1);

        // A model with levels of reasoning offers them instead of the switch.
        await rerender({ ...chat, ...USING_LOCAL });
        expect(container.querySelector(".llm-chat-capability")).toBeNull();
        act(() => mocks.effortProps?.onChange("high"));
        expect(chat.setReasoningEffort).toHaveBeenCalledExactlyOnceWith("high");
        expect(host.onExtendedThinkingChange).toHaveBeenCalledTimes(2);
    });

    it("removes a pending attachment, marking the ones the model cannot read", async () => {
        const chat = fakeChat({ pendingAttachments: [ PDF ] });
        const { container, button, rerender } = await show(chat);
        expect(container.querySelector(".llm-chat-attachment-chip-unreadable")).toBeNull();
        act(() => button("llm-chat-attachment-remove").click());
        expect(chat.removePendingAttachment).toHaveBeenCalledExactlyOnceWith("pdf");

        await rerender({ ...chat, ...USING_LOCAL });
        expect(container.querySelector(".llm-chat-attachment-chip-unreadable")).not.toBeNull();
    });

    it("shows how full the context is once it matters, and warns when nearly full", async () => {
        const model = { ...OPUS, contextWindow: 1000 };
        const chat = fakeChat({
            availableModels: [ model ], lastPromptTokens: 300, lastCompletionTokens: 100
        });
        const { container, rerender } = await show(chat);
        const fill = () => container.querySelector<HTMLElement>(".llm-chat-context-bar-fill");
        const bar = () => container.querySelector("[role=progressbar]");
        expect(bar()).toBeNull();

        await rerender({ ...chat, draftTokens: 150 });
        expect(bar()?.getAttribute("aria-valuenow")).toBe("55");
        expect(fill()?.style.width).toBe("55%");
        expect(container.querySelector(".llm-chat-context-alert")).toBeNull();

        await rerender({ ...chat, lastPromptTokens: 850 });
        expect(bar()?.getAttribute("aria-valuenow")).toBe("95");
        expect(container.querySelector(".llm-chat-context-bar-critical")).not.toBeNull();
        expect(container.querySelector(".llm-chat-context-alert")).not.toBeNull();
    });
});

/** Records the keys the bar binds; `enter()` and `press()` tell whether it took the key. */
function fakeEditor() {
    const root = document.createElement("div");
    const scrollToTheSelection = vi.fn();
    const keystrokes = new Map<string, (data: object, cancel: () => void) => void>();
    let onEnter: ((event: object, data: object) => void) | undefined;
    const editor = {
        enableReadOnlyMode: vi.fn(),
        disableReadOnlyMode: vi.fn(),
        keystrokes: {
            set: (keystroke: string, callback: (data: object, cancel: () => void) => void) => {
                keystrokes.set(keystroke, callback);
            }
        },
        editing: {
            view: {
                scrollToTheSelection,
                getDomRoot: () => root,
                document: {
                    on: (name: string, callback: typeof onEnter) => {
                        if (name === "enter") onEnter = callback;
                    }
                }
            }
        }
    };
    return {
        editor, root, scrollToTheSelection,
        enter({ isSoft = false } = {}) {
            const stop = vi.fn();
            const preventDefault = vi.fn();
            act(() => onEnter?.({ stop }, { isSoft, preventDefault }));
            expect(stop.mock.calls.length).toBe(preventDefault.mock.calls.length);
            return stop.mock.calls.length > 0;
        },
        press(keystroke: string) {
            const cancel = vi.fn();
            keystrokes.get(keystroke)?.({}, cancel);
            return cancel.mock.calls.length > 0;
        }
    };
}
