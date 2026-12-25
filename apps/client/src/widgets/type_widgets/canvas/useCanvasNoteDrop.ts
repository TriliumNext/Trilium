import { viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { RefObject, TargetedDragEvent } from "preact";
import { useCallback, useRef } from "preact/hooks";

import { addNoteElements, createNoteElements, getMaxImageSize } from "./note_elements";

/**
 * Lets the user drag notes from the note tree onto the canvas, where `createNoteElements()` shows
 * each one centered on the drop point: an image note as an image linking to it, any other note in
 * an embeddable (rendered by {@link NoteEmbeddable}). The note tree puts `[{ noteId, ... }]` JSON
 * into the drag's `text/plain` payload; we read it and translate the drop point into scene
 * coordinates.
 *
 * The handlers run in the capture phase. During `dragover` the browser only exposes the available
 * data *types*, not the data, so we can't yet tell a note drag from any other `text/plain` drag — we
 * accept (and stop propagation for) every `text/plain` drag to claim the drop. On `drop` the actual
 * payload is readable: a recognized note payload is handled here and kept from Excalidraw, while any
 * other `text/plain` drop falls through to Excalidraw's own handling.
 */
export default function useCanvasNoteDrop(
    apiRef: RefObject<ExcalidrawImperativeAPI | null>, isReadOnly: boolean, noteId?: string
) {
    // A canvas note loads the next note into the same Excalidraw editor, so the drop checks that
    // the drawing still shows the note it was dropped on once the notes load.
    const noteIdRef = useRef(noteId);
    noteIdRef.current = noteId;

    const onDragOverCapture = useCallback((e: TargetedDragEvent<HTMLElement>) => {
        if (isReadOnly || !e.dataTransfer?.types.includes("text/plain")) {
            return;
        }
        // Signal that we accept the drop so the browser fires a `drop` event here.
        e.preventDefault();
        e.stopPropagation();
    }, [isReadOnly]);

    const onDropCapture = useCallback((e: TargetedDragEvent<HTMLElement>) => {
        const api = apiRef.current;
        if (isReadOnly || !api) {
            return;
        }

        const noteIds = parseDroppedNoteIds(e.dataTransfer?.getData("text/plain"));
        if (!noteIds.length) {
            return;
        }

        e.preventDefault();
        e.stopPropagation();

        const { x, y } = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, api.getAppState());
        // A drop is a user action and must be its own undo step; `addNoteElements()` makes it one,
        // or it would only be captured as part of the next action (#7148).
        const drawingNoteId = noteIdRef.current;
        void createNoteElements(noteIds, x, y, getMaxImageSize(api)).then((added) => {
            if (apiRef.current === api && noteIdRef.current === drawingNoteId) {
                addNoteElements(api, added);
            }
        });
    }, [apiRef, isReadOnly]);

    return { onDragOverCapture, onDropCapture };
}

/** Extracts note IDs from the note tree's drag payload, returning `[]` for anything unrecognized. */
function parseDroppedNoteIds(payload: string | undefined): string[] {
    if (!payload) {
        return [];
    }

    try {
        const parsed = JSON.parse(payload);
        if (!Array.isArray(parsed)) {
            return [];
        }
        return parsed
            .map((entry) => (entry && typeof entry.noteId === "string" ? entry.noteId : null))
            .filter((noteId): noteId is string => noteId !== null);
    } catch {
        return [];
    }
}
