import type { AppLinkTarget, AppLinkViewScope } from "@triliumnext/commons";

import appContext from "../components/app_context.js";
import dateNoteService from "./date_notes.js";
import froca from "./froca.js";
import { t } from "./i18n.js";
import searchService from "./search.js";
import toast, { showError } from "./toast.js";

/**
 * Opens what an app link (`trilium://…`) asks for, which the main process of the desktop app has
 * read and checked: a note, a search in a new tab, or a day note of the journal.
 */
export async function openAppLink(target: AppLinkTarget) {
    if (target.kind === "search") {
        await appContext.triggerCommand("openLinkSearch", { searchString: target.query });
        return;
    }
    if (target.kind === "day") {
        await openDayNote(target.date);
        return;
    }

    await openNotePath(target.notePath, target.viewScope);
}

/**
 * Opens the note of an app link (`trilium://notes/…`): activates the tab that shows it, or opens
 * it in a new tab, then shows the place the link points to (blocks, a heading). The link comes
 * from outside the app, so the note might not exist.
 */
async function openNotePath(notePath: string, viewScope: AppLinkViewScope) {
    const noteId = notePath.split("/").at(-1);
    if (!noteId || !(await froca.getNote(noteId, true))) {
        showError(t("app_links.note_not_found"));
        return;
    }

    const hasPlace = Object.keys(viewScope).length > 0;
    await appContext.tabManager.activateOrOpenNote(notePath, hasPlace ? { ...viewScope } : undefined);
}

/**
 * Opens the day note of an app link (`trilium://calendar/days/…`). Today's note is created when
 * missing, as the _Today_ launcher does. The note of another date is opened only if it exists: a
 * link, which any page can fire, must not create notes, so a missing one is offered with a button.
 */
async function openDayNote(date: string) {
    if (date === "today") {
        const todayNote = await dateNoteService.getTodayNote();
        if (todayNote) {
            await appContext.tabManager.activateOrOpenNote(todayNote.noteId);
        }
        return;
    }

    // Not `getDayNote()`, which creates the note when there is none.
    const [ existingNote ] = await searchService.searchForNotes(`#dateNote="${date}"`);
    if (existingNote) {
        await appContext.tabManager.activateOrOpenNote(existingNote.noteId);
        return;
    }

    toast.showPersistent({
        id: "app-link-day-note",
        icon: "bx bx-calendar",
        message: t("app_links.day_note_missing", { date }),
        timeout: 10000,
        buttons: [ {
            text: t("app_links.create_day_note"),
            onClick: async ({ dismissToast }) => {
                dismissToast();
                const dayNote = await dateNoteService.getDayNote(date);
                if (dayNote) {
                    await appContext.tabManager.activateOrOpenNote(dayNote.noteId);
                }
            }
        } ]
    });
}
