import type { TextStatistics } from "@triliumnext/commons/src/lib/text_statistics";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import type NoteContext from "../../../components/note_context";
import type { GetLinkText } from "../../../services/link_texts";
import { TextCounter, type TextCounters } from "../../../services/text_counter";
import { CODE_SELECTION_EVENT } from "../../type_widgets/text/code_block_points";
import { useTriliumEvents } from "./events";
import { type ShownWidget, useGetContextDataFrom, usePublishedContextData } from "./note_context";

/** How a type widget counts its text. Both return `null` until it has the text of its note. */
export interface TextReaders {
    /** Counts the whole text. */
    countText(getLinkText: GetLinkText): TextStatistics | null;
    /** Counts the text that is selected in it, which is empty without a selection. */
    countSelection(getLinkText: GetLinkText): TextStatistics | null;
}

/**
 * Publishes the counters of the text that the type widget shows, for `useTextStatistics()`.
 * `hostNoteId` is that of {@link TextCounter}. The widget calls `refreshCounts()` after each change
 * of the text, which costs nothing while nobody watches, and `refreshSelection()` after a change of
 * the selection that the page does not report.
 */
export function usePublishedTextCounters(
    widget: ShownWidget, readers: TextReaders, hostNoteId?: string
) {
    const readersRef = useRef(readers);
    readersRef.current = readers;
    // Each note has counters of its own, so that the counts of one never show for the next.
    const counters = useMemo<TextCounters>(() => ({
        text: new TextCounter(
            (getLinkText) => readersRef.current.countText(getLinkText), hostNoteId),
        selection: new TextCounter(
            (getLinkText) => readersRef.current.countSelection(getLinkText), hostNoteId)
    }), [ widget.note.noteId ]);
    const countersRef = useRef(counters);
    countersRef.current = counters;
    usePublishedContextData(widget, "textCounters", counters);

    // After these events, a link can show another title, or a title that was not loaded before.
    useTriliumEvents([ "entitiesReloaded", "frocaReloaded", "notesReloaded" ], () => {
        counters.text.refreshLinks();
        counters.selection.refreshLinks();
    });

    const refreshSelection = useCallback(() => countersRef.current.selection.refresh(), []);
    const refreshCounts = useCallback(() => {
        countersRef.current.text.refresh();
        countersRef.current.selection.refresh();
    }, []);
    return { refreshCounts, refreshSelection };
}

/** The counts of a note. */
export interface NoteStatistics {
    text: TextStatistics;
    /** The counts of the selected text, which are zero without a selection. */
    selection: TextStatistics | null;
}

/**
 * The word and character counts of the note that `noteContext` shows, and of the text selected in
 * it, kept up to date while the note is edited. `null` until the first count, and for a note without
 * text to count.
 */
export function useTextStatistics(
    noteContext: NoteContext | null | undefined
): NoteStatistics | null {
    const counters = useGetContextDataFrom(noteContext, "textCounters");
    const text = useCounts(counters?.text);
    const selection = useCounts(counters?.selection);

    useEffect(() => {
        if (!counters) return;
        const refresh = () => counters.selection.refresh();
        document.addEventListener("selectionchange", refresh);
        document.addEventListener(CODE_SELECTION_EVENT, refresh);
        return () => {
            document.removeEventListener("selectionchange", refresh);
            document.removeEventListener(CODE_SELECTION_EVENT, refresh);
        };
    }, [ counters ]);

    return text && { text, selection };
}

/** What `counter` counted last, or `null` before its first count. */
function useCounts(counter: TextCounter | undefined): TextStatistics | null {
    const [ counted, setCounted ] = useState<{
        counter: TextCounter;
        statistics: TextStatistics;
    }>();

    useEffect(() => counter?.watch((statistics) => setCounted({ counter, statistics })),
        [ counter ]);

    return counted && counted.counter === counter ? counted.statistics : null;
}
