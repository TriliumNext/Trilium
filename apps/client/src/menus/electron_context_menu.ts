import type { CKTextEditor } from "@triliumnext/ckeditor5";
import type { ElectronApi, ElectronContextMenuParams } from "@triliumnext/commons";

import zoomService from "../components/zoom.js";
import utils from "../services/utils.js";
import contextMenu from "./context_menu.js";
import type { ContextMenuHost } from "./note_context_menu.js";

/**
 * Replaces the browser's menu with Trilium's throughout the Electron window.
 *
 * Unlike the browser build, this claims every right-click: Chromium hands the embedding
 * application its spell-check state and its clipboard, so nothing is lost by taking the menu over.
 */
function setupContextMenu() {
    const eApi = window.electronApi;
    if (!eApi) return;
    const api = eApi.contextMenu;

    api.onContextMenu(async (params) => {
        // The IPC params contain only window coordinates, so `document.elementFromPoint()` finds
        // the element under the pointer. Dividing by the zoom factor converts them to CSS pixels.
        const zoomLevel = zoomService.getCurrentZoom();
        const element = document.elementFromPoint(params.x / zoomLevel, params.y / zoomLevel);

        const [ { buildNoteContextMenuItems }, { getTextEditorAtSelection } ] = await Promise.all([
            import("./note_context_menu.js"),
            import("./text_editor_context_menu.js")
        ]);
        const editor = await getTextEditorAtSelection();
        const items = await buildNoteContextMenuItems({
            linkURL: params.linkURL,
            linkText: params.linkText,
            isMedia: params.mediaType !== "none",
            isEditable: params.isEditable,
            selectionText: params.selectionText,
            element
        }, electronHost(eApi, params, editor, element));

        if (items.length === 0) {
            return;
        }

        contextMenu.show({
            x: params.x / zoomLevel,
            y: params.y / zoomLevel,
            items,
            selectMenuItemHandler: ({ command, spellingSuggestion }) => {
                if (command === "replaceMisspelling" && spellingSuggestion) {
                    api.webContentsAction("insertText", spellingSuggestion);
                }
            }
        });
    });
}

/**
 * Pastes as plain text on Ctrl+Shift+V (⇧⌘V or ⌥⇧⌘V on macOS) in a note's editable, instead of
 * Chromium's `pasteAndMatchStyle`. When the clipboard holds files, Chromium fires that paste with
 * an empty `DataTransfer`, so the text editor and CodeMirror receive no text. Returns a function
 * that removes the listener.
 */
function setupPlainTextPaste(): () => void {
    const eApi = window.electronApi;
    if (!eApi) return () => {};

    const onKeyDown = (event: KeyboardEvent) => {
        if (!isPasteAsPlainTextKey(event)) return;
        const editable = getPlainTextPasteTarget(document.activeElement);
        if (!editable) return;

        event.preventDefault();
        void (async () => {
            const { getTextEditorAtSelection } = await import("./text_editor_context_menu.js");
            await pastePlainText(eApi, await getTextEditorAtSelection(), editable);
        })();
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
}

/** The host for Electron, where Chromium answers for the clipboard and the spell checker. */
function electronHost(
    eApi: ElectronApi,
    params: ElectronContextMenuParams,
    editor: CKTextEditor | null,
    element: Element | null
): ContextMenuHost {
    const api = eApi.contextMenu;
    const { editFlags } = params;

    return {
        spelling: {
            misspelledWord: params.misspelledWord,
            suggestions: params.dictionarySuggestions,
            addToDictionary: (word) => eApi.spellcheck.addWordToDictionary(word)
        },
        paste: {
            enabled: editFlags.canPaste,
            run: () => api.webContentsAction("paste"),
            runAsPlainText: () => {
                // A plain field takes Chromium's paste, which inserts the text flavor itself.
                if (!editor && !getPlainTextPasteTarget(element)) {
                    api.webContentsAction("pasteAndMatchStyle");
                    return;
                }
                void pastePlainText(eApi, editor, element);
            },
            read: () => readClipboard(eApi)
        },
        canCut: editFlags.canCut,
        cut: () => api.webContentsAction("cut"),
        canCopy: editFlags.canCopy,
        copy: () => api.webContentsAction("copy"),
        openExternal: (url) => eApi.shell.openExternal(url)
    };
}

async function pastePlainText(
    eApi: ElectronApi,
    editor: CKTextEditor | null,
    element: Element | null
) {
    const { pasteFromClipboard } = await import("./note_context_menu.js");
    await pasteFromClipboard(editor, element, true, async () => ({
        html: "",
        text: await eApi.clipboard.readText()
    }));
}

async function readClipboard(eApi: ElectronApi) {
    const [ html, text ] = await Promise.all([
        eApi.clipboard.readHTML(),
        eApi.clipboard.readText()
    ]);
    return { html, text };
}

/** The writable `contenteditable` around `element`, or `null` in a plain field or read-only. */
function getPlainTextPasteTarget(element: Element | null) {
    const editable = element?.closest<HTMLElement>("[contenteditable]");
    if (!editable
        || editable.getAttribute("contenteditable") === "false"
        || editable.getAttribute("aria-readonly") === "true") {
        return null;
    }
    return editable;
}

function isPasteAsPlainTextKey(event: KeyboardEvent) {
    if (!event.shiftKey) return false;
    if (utils.isMac()) {
        // Option turns the key into another character, so ⌥⇧⌘V is matched by its physical key.
        return event.metaKey && !event.ctrlKey
            && (event.altKey ? event.code === "KeyV" : event.key.toLowerCase() === "v");
    }
    return event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === "v";
}

export default {
    setupContextMenu,
    setupPlainTextPaste
};
