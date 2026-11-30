import type { ElectronContextMenuParams } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../components/app_context.js", () => ({ default: { triggerCommand: vi.fn() } }));
vi.mock("../components/zoom.js", () => ({ default: { getCurrentZoom: () => 1 } }));
vi.mock("../services/block_reference.js", () => ({
    buildBlockReferenceMenuItems: vi.fn(async () => null)
}));
vi.mock("../services/clipboard_ext.js", () => ({ copyHtml: vi.fn(), copyTextWithToast: vi.fn() }));
vi.mock("../services/i18n.js", () => ({ t: (key: string) => key }));
vi.mock("../services/options.js", () => ({ default: { get: () => "" } }));
vi.mock("../services/server.js", () => ({ default: { post: vi.fn() } }));
vi.mock("../services/utils.js", () => ({
    default: { escapeHtml: (s: string) => s, isMac: () => false },
    reuseAcrossHotReloads: <T>(_hot: unknown, create: () => T) => create()
}));
vi.mock("../services/tree.js", () => ({ default: {}, NOTE_PATH_TITLE_SEPARATOR: " › " }));
vi.mock("../widgets/type_widgets/markdown/block_reference_menu.js", () => ({
    buildMarkdownReferenceMenuItems: vi.fn(async () => null)
}));
vi.mock("./context_menu.js", () => ({ default: { show: vi.fn() } }));
vi.mock("./code_editor_context_menu.js", () => ({
    buildCodeEditorContextMenuItems: vi.fn(async () => null)
}));
vi.mock("./table_context_menu.js", () => ({
    buildTableContextMenuSections: vi.fn(async () => null),
    hasTableCellSelection: vi.fn(async () => false)
}));
vi.mock("./text_editor_context_menu.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./text_editor_context_menu.js")>(),
    buildAiActionsMenuItem: vi.fn(async () => null),
    buildSortSelectionMenuItem: vi.fn(() => null)
}));

import { setEditorNoteId } from "../widgets/react/NoteStore.js";
import contextMenu, { type MenuCommandItem, type MenuItem } from "./context_menu.js";
import electronContextMenu from "./electron_context_menu.js";

/** The path GNOME Files offers as `text/plain` for a copied file, which Chromium withholds. */
const FILE_PATH = "/home/user/NetNumbers.txt";

describe("plain-text paste on Electron", () => {
    let onContextMenu: ((params: ElectronContextMenuParams) => Promise<void>) | undefined;
    let webContentsAction: ReturnType<typeof vi.fn>;
    let readText: ReturnType<typeof vi.fn>;
    let execCommand: ReturnType<typeof vi.fn>;
    let disposePlainTextPaste: () => void;

    beforeEach(() => {
        document.body.innerHTML = "";
        vi.mocked(contextMenu.show).mockClear();
        webContentsAction = vi.fn();
        readText = vi.fn(async () => FILE_PATH);
        execCommand = vi.fn(() => true);
        document.execCommand = execCommand as typeof document.execCommand;
        onContextMenu = undefined;
        window.electronApi = {
            contextMenu: {
                onContextMenu: (callback: typeof onContextMenu) => { onContextMenu = callback; },
                webContentsAction
            },
            clipboard: { readText, readHTML: vi.fn(async () => "") },
            spellcheck: { addWordToDictionary: vi.fn() },
            shell: { openExternal: vi.fn() }
        } as unknown as typeof window.electronApi;
        electronContextMenu.setupContextMenu();
        disposePlainTextPaste = electronContextMenu.setupPlainTextPaste();
    });

    afterEach(() => {
        disposePlainTextPaste();
        vi.restoreAllMocks();
    });

    /** An editable root with a text editor on it, holding the selection. */
    function textEditor() {
        const root = document.createElement("div");
        root.setAttribute("contenteditable", "true");
        root.tabIndex = 0;
        root.classList.add("ck-editor__editable");
        document.body.appendChild(root);
        const pasteTarget = { paste: vi.fn(), release: vi.fn() };
        const editor = {
            pasteTarget,
            capturePasteTarget: vi.fn(() => pasteTarget),
            plugins: { has: () => false },
            isReadOnly: false
        };
        Object.assign(root, { ckeditorInstance: editor });
        setEditorNoteId(editor, "note1");
        vi.spyOn(window, "getSelection").mockReturnValue({
            anchorNode: root,
            rangeCount: 1,
            isCollapsed: true,
            toString: () => ""
        } as unknown as Selection);
        return { root, editor };
    }

    function pressPasteAsPlainText(element: HTMLElement) {
        element.focus();
        const event = new KeyboardEvent("keydown", {
            key: "V", code: "KeyV", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true
        });
        element.dispatchEvent(event);
        return event;
    }

    async function plainTextRow(element: Element) {
        vi.spyOn(document, "elementFromPoint").mockReturnValue(element);
        await onContextMenu?.({
            x: 0, y: 0, linkURL: "", linkText: "", mediaType: "none", isEditable: true,
            selectionText: "", misspelledWord: "", dictionarySuggestions: [],
            editFlags: { canCut: false, canCopy: false, canPaste: true }
        } as unknown as ElectronContextMenuParams);
        const items: MenuItem<any>[] = vi.mocked(contextMenu.show).mock.calls[0][0].items;
        const paste = items.find((item) => "title" in item
            && item.title === "electron_context_menu.paste") as MenuCommandItem<any> | undefined;
        const row = paste?.items?.find((item) => "title" in item
            && item.title === "electron_context_menu.paste-as-plain-text") as MenuCommandItem<any>;
        expect(row).toBeDefined();
        return () => row.handler?.({} as never, {} as never);
    }

    it("pastes the main process's plain text into a text note on Ctrl+Shift+V", async () => {
        const { root, editor } = textEditor();

        const event = pressPasteAsPlainText(root);

        expect(event.defaultPrevented).toBe(true);
        await vi.waitFor(() =>
            expect(editor.pasteTarget.paste).toHaveBeenCalledWith("", FILE_PATH));
        expect(editor.pasteTarget.release).toHaveBeenCalled();
        expect(webContentsAction).not.toHaveBeenCalled();
    });

    it("types the plain text into a code note, and leaves fields to Chromium", async () => {
        const code = document.createElement("div");
        code.setAttribute("contenteditable", "true");
        code.tabIndex = 0;
        document.body.appendChild(code);

        expect(pressPasteAsPlainText(code).defaultPrevented).toBe(true);
        await vi.waitFor(() =>
            expect(execCommand).toHaveBeenCalledWith("insertText", false, FILE_PATH));

        const input = document.createElement("input");
        document.body.appendChild(input);
        const readOnly = document.createElement("div");
        readOnly.setAttribute("contenteditable", "false");
        readOnly.tabIndex = 0;
        document.body.appendChild(readOnly);
        expect(pressPasteAsPlainText(input).defaultPrevented).toBe(false);
        expect(pressPasteAsPlainText(readOnly).defaultPrevented).toBe(false);
        expect(readText).toHaveBeenCalledTimes(1);
    });

    it("pastes from the context menu the same way, or through Chromium in a field", async () => {
        const { root, editor } = textEditor();

        (await plainTextRow(root))();
        await vi.waitFor(() =>
            expect(editor.pasteTarget.paste).toHaveBeenCalledWith("", FILE_PATH));
        expect(webContentsAction).not.toHaveBeenCalled();

        vi.mocked(contextMenu.show).mockClear();
        vi.mocked(window.getSelection).mockReturnValue(null);
        const input = document.createElement("input");
        document.body.appendChild(input);
        (await plainTextRow(input))();
        expect(webContentsAction).toHaveBeenCalledWith("pasteAndMatchStyle");
    });
});
