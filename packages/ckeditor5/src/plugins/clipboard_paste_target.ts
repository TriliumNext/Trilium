import { Clipboard, ModelLiveRange, Plugin, plainTextToHtml, ViewDataTransfer } from "ckeditor5";
import type { ModelRange } from "ckeditor5";

/**
 * Adds `pasteContent()` and `capturePasteTarget()` to the editor, which paste clipboard content
 * read outside a native paste event, such as from `navigator.clipboard.read()` or Electron's
 * main process, through the editor's clipboard pipeline. Part of `CORE_PLUGINS`, so every editor
 * has them, including the attribute editor and the text boxes of a handwriting note.
 */
export default class ClipboardPasteTarget extends Plugin {

    static get requires() {
        return [ Clipboard ] as const;
    }

    static get pluginName() {
        return "ClipboardPasteTarget" as const;
    }

    init() {
        this.editor.pasteContent = (html, text) => this.pasteContent(html, text);
        this.editor.capturePasteTarget = () => this.capturePasteTarget();
    }

    /**
     * Runs `html` (or `text` when `html` is empty) through the clipboard paste pipeline, as a
     * paste at the current selection. Pasting a table into a multi-cell table selection merges
     * it the way a native paste does. Both flavors also go on the event's `dataTransfer`, where
     * listeners such as `CodeBlockEditing` read them.
     */
    pasteContent(html: string, text: string) {
        const content = html || (text ? plainTextToHtml(text) : "");
        if (!content) {
            return;
        }

        const dataTransfer = new DataTransfer();
        if (html) {
            dataTransfer.setData("text/html", html);
        }
        if (text) {
            dataTransfer.setData("text/plain", text);
        }

        const view = this.editor.editing.view;
        view.focus();
        view.document.fire("clipboardInput", {
            dataTransfer: new ViewDataTransfer(dataTransfer),
            content,
            method: "paste",
            targetRanges: null
        });
    }

    /**
     * Pins the current selection as live ranges, for a paste whose content arrives asynchronously,
     * e.g. from `navigator.clipboard.read()`. `paste()` moves the selection back onto the pinned
     * ranges first, so a selection changed while the content was read does not move the paste.
     * Ranges whose content was removed in the meantime are dropped. With none left, for example
     * after `setData()` loaded another note into the editor, the paste is discarded.
     */
    capturePasteTarget(): PasteTarget {
        const editor = this.editor;
        const ranges = [ ...editor.model.document.selection.getRanges() ]
            .map((range) => ModelLiveRange.fromRange(range));
        const release = () => {
            for (const range of ranges) {
                range.detach();
            }
        };
        const restore = () => {
            const targets = editor.state === "destroyed" ? [] : this.getRemainingRanges(ranges);
            release();
            if (targets.length) {
                this.restoreSelection(targets);
            }
            return targets.length > 0;
        };

        return {
            paste: (html, text) => {
                if (restore()) {
                    this.pasteContent(html, text);
                }
            },
            restore,
            release
        };
    }

    /** The pinned ranges whose content is still in the document. */
    private getRemainingRanges(ranges: ModelLiveRange[]): ModelRange[] {
        const graveyard = this.editor.model.document.graveyard;
        return ranges
            .filter((range) => range.root !== graveyard)
            .map((range) => range.toRange());
    }

    private restoreSelection(targets: ModelRange[]) {
        const model = this.editor.model;
        const current = [ ...model.document.selection.getRanges() ];
        const isUnchanged = targets.length === current.length
            && targets.every((range, index) => range.isEqual(current[index]));
        if (!isUnchanged) {
            model.change((writer) => writer.setSelection(targets));
        }
    }
}

/** A selection pinned by `capturePasteTarget()` for a paste whose content arrives later. */
export interface PasteTarget {
    /**
     * Pastes at the pinned selection, then releases it. Does nothing when the pinned content is
     * gone.
     */
    paste(html: string, text: string): void;
    /**
     * Moves the selection back onto the pinned ranges and releases them. Returns `false` when the
     * pinned content is gone.
     */
    restore(): boolean;
    /** Detaches the pinned ranges without pasting. Safe to call more than once. */
    release(): void;
}
