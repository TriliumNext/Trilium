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
    default: { escapeHtml: (s: string) => s, isMac: vi.fn(() => false) },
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

import utils from "../services/utils.js";
import { setEditorNoteId } from "../widgets/react/NoteStore.js";
import contextMenu, { type MenuCommandItem, type MenuItem } from "./context_menu.js";
import electronContextMenu from "./electron_context_menu.js";
import { buildTableContextMenuSections } from "./table_context_menu.js";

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

    /**
     * An editable root with a text editor on it, holding the selection. Without `noteId`, the
     * editor holds no note, as in a handwriting text box or the attribute editor.
     */
    function textEditor(noteId: string | null = "note1") {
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
        if (noteId) setEditorNoteId(editor, noteId);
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

    /** Right-clicks `element` with Chromium reporting `params`; returns the options shown. */
    async function rightClick(element: Element, params: Partial<ElectronContextMenuParams> = {}) {
        vi.spyOn(document, "elementFromPoint").mockReturnValue(element);
        expect(onContextMenu).toBeDefined();
        await onContextMenu?.({
            x: 0, y: 0, linkURL: "", linkText: "", mediaType: "none", isEditable: true,
            selectionText: "", misspelledWord: "", dictionarySuggestions: [],
            editFlags: { canCut: false, canCopy: false, canPaste: true },
            ...params
        } as unknown as ElectronContextMenuParams);
        return vi.mocked(contextMenu.show).mock.calls.at(-1)?.[0];
    }

    function findRow(items: MenuItem<any>[], title: string) {
        const row = items.find((item) => "title" in item && item.title === title);
        expect(row).toBeDefined();
        return row as MenuCommandItem<any>;
    }

    function pick(row: MenuCommandItem<any>) {
        return row.handler?.(row, {} as never);
    }

    async function plainTextRow(element: Element) {
        const items: MenuItem<any>[] = (await rightClick(element))?.items ?? [];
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

    it("pastes into a text editor that holds no note through its clipboard pipeline", async () => {
        const { root, editor } = textEditor(null);

        expect(pressPasteAsPlainText(root).defaultPrevented).toBe(true);
        await vi.waitFor(() =>
            expect(editor.pasteTarget.paste).toHaveBeenCalledWith("", FILE_PATH));

        editor.pasteTarget.paste.mockClear();
        (await plainTextRow(root))();
        await vi.waitFor(() =>
            expect(editor.pasteTarget.paste).toHaveBeenCalledWith("", FILE_PATH));
        expect(webContentsAction).not.toHaveBeenCalled();
        expect(execCommand).not.toHaveBeenCalled();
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

    it("wires every row to the main process, and commits suggestions through it", async () => {
        const input = document.createElement("input");
        document.body.appendChild(input);
        const eApi = window.electronApi;
        vi.mocked(eApi?.clipboard.readHTML ?? vi.fn()).mockResolvedValue("<b>html</b>");

        const options = await rightClick(input, {
            x: 30, y: 40, misspelledWord: "teh", dictionarySuggestions: [ "the" ],
            selectionText: "hello world",
            editFlags: { canCut: true, canCopy: true, canPaste: true } as never
        });
        expect(options).toMatchObject({ x: 30, y: 40 });
        const items = options?.items ?? [];

        expect(findRow(items, "the")).toMatchObject({
            command: "replaceMisspelling", spellingSuggestion: "the"
        });
        options?.selectMenuItemHandler(
            { command: "replaceMisspelling", spellingSuggestion: "the" } as never, {} as never);
        expect(webContentsAction).toHaveBeenCalledWith("insertText", "the");
        webContentsAction.mockClear();
        options?.selectMenuItemHandler({ command: "replaceMisspelling" } as never, {} as never);
        options?.selectMenuItemHandler(
            { command: "other", spellingSuggestion: "x" } as never, {} as never);
        expect(webContentsAction).not.toHaveBeenCalled();

        pick(findRow(items, "electron_context_menu.add-term-to-dictionary"));
        expect(eApi?.spellcheck.addWordToDictionary).toHaveBeenCalledWith("teh");

        const cut = findRow(items, "electron_context_menu.cut");
        expect(cut.enabled).toBe(true);
        pick(cut);
        pick(findRow(items, "electron_context_menu.copy"));
        pick(findRow(items, "electron_context_menu.paste"));
        expect(webContentsAction.mock.calls).toEqual([ [ "cut" ], [ "copy" ], [ "paste" ] ]);

        pick(findRow(items, "electron_context_menu.search_online"));
        expect(eApi?.shell.openExternal)
            .toHaveBeenCalledWith(expect.stringContaining("hello%20world"));

        const host = vi.mocked(buildTableContextMenuSections).mock.calls.at(-1)?.[1];
        expect(await host?.read?.()).toEqual({ html: "<b>html</b>", text: FILE_PATH });
    });

    it("shows no menu where no row applies", async () => {
        const div = document.createElement("div");
        document.body.appendChild(div);

        expect(await rightClick(div, { isEditable: false })).toBeUndefined();
        expect(contextMenu.show).not.toHaveBeenCalled();
    });

    it("installs nothing outside Electron", () => {
        disposePlainTextPaste();
        onContextMenu = undefined;
        window.electronApi = undefined;

        electronContextMenu.setupContextMenu();
        const dispose = electronContextMenu.setupPlainTextPaste();
        const code = document.createElement("div");
        code.setAttribute("contenteditable", "true");
        code.tabIndex = 0;
        document.body.appendChild(code);

        expect(onContextMenu).toBeUndefined();
        expect(pressPasteAsPlainText(code).defaultPrevented).toBe(false);
        dispose();
    });

    it("matches only the plain-text paste shortcut of the platform", async () => {
        const code = document.createElement("div");
        code.setAttribute("contenteditable", "true");
        code.tabIndex = 0;
        document.body.appendChild(code);
        const press = (init: KeyboardEventInit) => {
            code.focus();
            const event = new KeyboardEvent("keydown",
                { bubbles: true, cancelable: true, ...init });
            code.dispatchEvent(event);
            return event.defaultPrevented;
        };

        expect(press({ key: "v", code: "KeyV", ctrlKey: true })).toBe(false);
        expect(press({ key: "V", code: "KeyV", ctrlKey: true, shiftKey: true, altKey: true }))
            .toBe(false);
        expect(press({ key: "B", code: "KeyB", ctrlKey: true, shiftKey: true })).toBe(false);

        vi.mocked(utils.isMac).mockReturnValue(true);
        try {
            expect(press({ key: "V", code: "KeyV", ctrlKey: true, shiftKey: true })).toBe(false);
            expect(press({ key: "V", code: "KeyV", metaKey: true, ctrlKey: true, shiftKey: true }))
                .toBe(false);
            expect(press({ key: "V", code: "KeyV", metaKey: true, shiftKey: true })).toBe(true);
            expect(press({ key: "◊", code: "KeyV", metaKey: true, altKey: true, shiftKey: true }))
                .toBe(true);
            expect(press({ key: "V", code: "KeyB", metaKey: true, altKey: true, shiftKey: true }))
                .toBe(false);
        } finally {
            vi.mocked(utils.isMac).mockReturnValue(false);
        }
        await vi.waitFor(() => expect(execCommand).toHaveBeenCalledTimes(2));
    });
});
