import type Component from "../components/component.js";
import froca from "./froca.js";
import server from "./server.js";
import toast from "./toast.js";
import { getErrorMessage } from "./utils.js";

async function searchForNoteIds(searchString: string, includeHidden = false) {
    const url = `search?searchString=${encodeURIComponent(searchString)}`;
    return await server.get<string[]>(includeHidden ? `${url}&includeHiddenNotes=true` : url);
}

/** The notes that match. Those in the hidden subtree are found only when `includeHidden` is set. */
async function searchForNotes(searchString: string, includeHidden = false) {
    const noteIds = await searchForNoteIds(searchString, includeHidden);

    return await froca.getNotes(noteIds);
}

/**
 * Runs a search restricted to one subtree and returns the matching note ids together with the
 * tokens to highlight and any parse error, for filtering a collection down to the matches.
 * Archived notes are searched only when `includeArchived` is set.
 */
async function searchInSubtree(
    searchString: string, ancestorNoteId: string, includeArchived: boolean
) {
    return await froca.searchInSubtree(searchString, ancestorNoteId, includeArchived);
}

/**
 * Runs a saved search and triggers `searchRefreshed` so the tab shows its results. Returns the
 * query's error for the caller to show, or `undefined` after showing a failed request as a toast.
 */
async function runSearchNote(component: Component | null | undefined, noteId: string, ntxId: string | null | undefined) {
    let result: { error: string | undefined } | undefined;
    try {
        result = { error: (await froca.loadSearchNote(noteId))?.error ?? undefined };
    } catch (e: unknown) {
        toast.showError(getErrorMessage(e));
    }

    component?.triggerEvent("searchRefreshed", { ntxId });
    return result;
}

export default {
    searchForNoteIds,
    searchForNotes,
    searchInSubtree,
    runSearchNote
};
