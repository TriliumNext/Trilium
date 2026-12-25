import { ButtonView, Plugin } from "ckeditor5";
import copyIcon from "../icons/copy.svg?raw";
import { getReferenceTitleSync } from "./referencelink";

/**
 * Adds a "Copy anchor link" button to the bookmark/anchor widget toolbar.
 * When clicked, copies a reference link href (e.g. `#root/noteId?bookmark=anchorName`)
 * to the clipboard via the host-provided `clipboard.copyReference` callback, which gives the
 * link an address other applications can open and writes it where `navigator.clipboard` is
 * undefined (outside secure contexts).
 */
export default class CopyAnchorLinkButton extends Plugin {

    public init() {
        const editor = this.editor;

        editor.ui.componentFactory.add("copyAnchorLink", (locale) => {
            const button = new ButtonView(locale);
            const t = locale.t;

            button.set({
                label: t("Copy anchor reference link"),
                icon: copyIcon,
                tooltip: true
            });

            this.listenTo(button, "execute", () => {
                const selection = editor.model.document.selection;
                const selectedElement = selection.getSelectedElement();

                if (selectedElement?.name === "bookmark") {
                    const bookmarkId = selectedElement.getAttribute("bookmarkId") as string;
                    const noteId = editor.config.get("getNoteId")?.();

                    if (noteId && bookmarkId) {
                        const href = `#root/${noteId}?bookmark=${encodeURIComponent(bookmarkId)}`;
                        const title = getReferenceTitleSync(editor, href);
                        editor.config.get("clipboard")?.copyReference?.(href, title);
                    }
                }
            });

            return button;
        });
    }

}
