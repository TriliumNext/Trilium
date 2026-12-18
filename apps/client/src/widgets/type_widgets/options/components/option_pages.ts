import type FNote from "../../../../entities/fnote";

/** Whether the settings page `page` stands under another page rather than in the list of `_options` itself. */
export function isSubPage(page: FNote) {
    return !page.getParentNoteIds().includes("_options");
}

/** The address of the settings page `page`, under the page it belongs to. */
export function getOptionPageHref(page: FNote) {
    const parents = isSubPage(page) ? `_options/${page.getParentNoteIds()[0]}` : "_options";
    return `#root/_hidden/${parents}/${page.noteId}`;
}
