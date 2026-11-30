import type ForceGraph from "force-graph";

import type FNote from "../../entities/fnote";
import { NoteMapLinkObject, NoteMapNodeObject, NotesAndRelationsData } from "./data";
import { getFitPadding, isRootedAtCurrentNote, NoteMapWidgetMode } from "./utils";

/** Roughly a second of simulation at 60 fps — see {@link setupFraming}. */
const TICKS_UNTIL_DAMPED = 60;

/** What a map of a single note is shown at, there being no extent to fit — see {@link setupFraming}. */
const LONE_NOTE_ZOOM = 4;

/** Above how many framed notes a map is left to settle at its own pace — see {@link setupFraming}. */
const DAMPING_MAX_NOTES = 30;

/**
 * Keeps the view framed on the interesting part of the graph — the notes reachable from the current
 * note in the maps rooted at it, the linked notes elsewhere — while the layout settles.
 *
 * The fit runs on every tick of the simulation rather than once after a fixed delay: the layout
 * keeps expanding for seconds after the data lands, so a single delayed fit leaves the map at
 * force-graph's default zoom meanwhile (a few nodes around the origin, the rest already spread out
 * of sight) and then jumps to the real framing when it finally fires.
 *
 * @returns `fit()`, which frames the view as the map does while it settles, `release()`, which stops
 * the framing, and `stop()`, to call when the graph is discarded.
 */
export function setupFraming(graph: ForceGraph<NoteMapNodeObject, NoteMapLinkObject>, container: HTMLElement, { note, widgetMode, notesAndRelations, hopDistances }: {
    note: FNote;
    widgetMode: NoteMapWidgetMode;
    notesAndRelations: NotesAndRelationsData;
    hopDistances: Map<string, number>;
}) {
    const { framedNoteIds, framesSubset, padding, fittedNoteCount } = planFraming({ widgetMode, noteType: note?.type, notesAndRelations, hopDistances });
    const nodeFilter = framesSubset
        ? (node: NoteMapNodeObject) => framedNoteIds.has(node.id)
        : undefined;

    // Panning or zooming hands the view over to the user for good — re-fitting under their fingers
    // would make the map impossible to explore while it is still settling.
    //
    // Listened for while the event is still on its way down: d3-zoom, which force-graph binds to the
    // canvas within this element, calls stopImmediatePropagation() on the wheel events it acts on, so
    // a listener waiting for them to come back up is never told about a zoom at all. It would then
    // re-fit over every notch of the wheel until the simulation came to rest — the map answering the
    // wheel by snapping back for as long as a quarter of a minute.
    const listenerOptions = { capture: true, passive: true };
    let framing = true;
    const releaseFraming = () => framing = false;
    container.addEventListener("wheel", releaseFraming, listenerOptions);
    container.addEventListener("pointerdown", releaseFraming, listenerOptions);

    // Fitting is what centres the view on the note, whether or not its zoom is kept.
    const fit = (duration: number) => {
        graph.zoomToFit(duration, padding, nodeFilter);

        if (fittedNoteCount <= 1) {
            graph.zoom(LONE_NOTE_ZOOM, duration);
        }
    };

    let ticks = 0;
    graph.onEngineTick(() => {
        if (framing) {
            fit(0);
        }

        // Damping, once the graph has had the room to spread out, so that a small map comes to rest
        // instead of drifting for the whole cooldown.
        if (++ticks === TICKS_UNTIL_DAMPED && framedNoteIds.size < DAMPING_MAX_NOTES) {
            graph.d3VelocityDecay(0.4);
        }
    });

    return {
        fit,
        release: releaseFraming,
        stop() {
            container.removeEventListener("wheel", releaseFraming, listenerOptions);
            container.removeEventListener("pointerdown", releaseFraming, listenerOptions);
        }
    };
}

/**
 * What the view is to be framed on, worked out once from the map's data — see {@link setupFraming} for
 * what is done with it.
 */
export function planFraming({ widgetMode, noteType, notesAndRelations, hopDistances }: {
    widgetMode: NoteMapWidgetMode;
    /** Of the note the map is drawn for, a search note being no part of its own results. */
    noteType: string | undefined;
    notesAndRelations: NotesAndRelationsData;
    hopDistances: Map<string, number>;
}) {
    // The notes that can be reached from the one the map is rooted at, which is what the distances
    // drawn on are a walk of already.
    const framedNoteIds: Set<string | number> = (isRootedAtCurrentNote(widgetMode) && noteType !== "search")
        ? new Set(hopDistances.keys())
        : getNoteIdsWithLinks(notesAndRelations);

    // A lone note has no extent to fit and would just be blown up to the maximum zoom, hiding the
    // rest of the map; the whole graph is the more useful thing to look at then.
    const framesSubset = framedNoteIds.size > 1;

    return {
        framedNoteIds,
        framesSubset,
        padding: getFitPadding(widgetMode, framedNoteIds.size),
        /**
         * What the fit is measured on: the framed notes, or the whole graph where those are no more
         * than the one note. A note whose map is only itself has no extent to fit at all — the fit
         * then asks for a zoom of hundreds and gets the highest allowed, which fills the card with a
         * single circle and the beginning of a title. It is shown at a size it can be read at instead.
         */
        fittedNoteCount: framesSubset ? framedNoteIds.size : notesAndRelations.nodes.length
    };
}

function getNoteIdsWithLinks(data: NotesAndRelationsData) {
    const noteIds = new Set<string | number>();

    for (const link of data.links) {
        if (typeof link.source === "object" && link.source.id) {
            noteIds.add(link.source.id);
        }
        if (typeof link.target === "object" && link.target.id) {
            noteIds.add(link.target.id);
        }
    }

    return noteIds;
}
