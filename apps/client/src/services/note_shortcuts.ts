import { NEUTRAL_ICON_COLOR } from "@triliumnext/commons/src/lib/notes.js";

import type FNote from "../entities/fnote.js";
import { parseColor } from "./css_class_manager.js";
import dialog from "./dialog.js";
import { t } from "./i18n.js";
import { drawIconPicture } from "./note_icon_picture.js";
import toast from "./toast.js";

/** Creates a shortcut to a note on the desktop of the system, and shows the outcome in a toast. */
export async function createShortcutOnDesktop(note: FNote, notePath: string) {
    const api = window.electronApi?.noteShortcuts;
    if (!api) {
        return;
    }

    // Read before the prompt, as the protected session can end while the prompt is open.
    const isTitleKnown = note.isContentAvailable();
    const name = await askForName(note, isTitleKnown);
    if (name === null) {
        return;
    }

    const pictures = await drawPictures(note, api.getIconSizes());
    const result = await api.createOnDesktop({ notePath, name, isTitleKnown, pictures });
    // A toast writes its text to the console, so the text must not contain the name.
    if (result === "created") {
        toast.showMessage(t("note_shortcuts.created"));
    } else if (result === "failed") {
        toast.showError(t("note_shortcuts.failed"));
    }
}

/** Asks for the name, and suggests the title of the note if the title is known. */
function askForName(note: FNote, isTitleKnown: boolean) {
    return dialog.prompt({
        title: t("note_shortcuts.title"),
        message: note.isProtected
            ? t("note_shortcuts.name_protected") : t("note_shortcuts.name"),
        defaultValue: isTitleKnown ? note.title : "",
        okLabel: t("note_shortcuts.create")
    });
}

/** Draws the icon of the note in every size, or returns `null` when no icon pack draws it. */
async function drawPictures(note: FNote, sizes: number[]) {
    const color = note.getLabelValue("color");
    const isNoteColor = !!color && !!parseColor(color);
    const pictures = await Promise.all(sizes.map((size) => drawIconPicture({
        iconClass: note.getIcon(),
        color: isNoteColor ? color : NEUTRAL_ICON_COLOR,
        isNoteColor,
        size
    })));
    return pictures.every((picture) => picture !== null) ? pictures : null;
}
