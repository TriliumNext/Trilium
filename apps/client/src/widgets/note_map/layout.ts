import { forceCenter, forceLink, forceManyBody, forceSimulation } from "d3-force-3d";

import { NoteMapNodeObject, NotesAndRelationsData } from "./data";

/** The number of notes from which a map is laid out before it is shown, rather than while it is drawn. */
const LAID_OUT_BEFORE_SHOWN_MIN_NOTES = 500;

/** How long {@link computeLayout} works before it lets the page handle input and paint. */
const SLICE_MS = 12;

/** The simulation stops once its alpha, which starts at 1, has decayed below `ALPHA_MIN`. */
const ALPHA_MIN = 0.001;
const ALPHA_DECAY = 0.05;
const VELOCITY_DECAY = 0.4;

/**
 * How coarsely the charge force groups distant notes into one, d3's default being 0.9. A higher
 * value makes each step cheaper, but from 1.5 up, notes line up in arcs and straight edges around
 * the dense middle of a large map, where a crowded cell starts to count as one point.
 */
const CHARGE_THETA = 1.4;

/**
 * Whether a map of `noteCount` notes is laid out by {@link computeLayout} before it is shown. A
 * step of the simulation takes longer than a frame on a large map, so animating it draws the map
 * hundreds of times at a few frames a second.
 */
export function isLaidOutBeforeShown(noteCount: number) {
    return noteCount >= LAID_OUT_BEFORE_SHOWN_MIN_NOTES;
}

/** The strengths of the forces that lay a map out, which `setupRendering()` gives the graph as well. */
export function getForceSettings(noteCount: number, linkCount: number) {
    const magnifiedRatio = Math.pow(noteCount / linkCount, 1.5);

    return {
        chargeStrength: Math.min(-3, -20 / magnifiedRatio),
        chargeDistanceMax: 1000,
        centerStrength: 0.2
    };
}

/**
 * Lays out the notes of `data` with the forces the graph uses, by writing `x` and `y` to each note,
 * and replaces the ends of each relation with the notes themselves, as the graph does. It works in
 * slices of `sliceMs` so that the page stays responsive.
 *
 * @returns `false` if `signal` was aborted before the layout was finished.
 */
export async function computeLayout(data: NotesAndRelationsData, { linkDistance, signal, onProgress, sliceMs = SLICE_MS }: {
    /** The length each relation is pulled towards; d3's own default where omitted. */
    linkDistance?: number;
    signal?: AbortSignal;
    /** Called after each slice with the share of the layout that is done, from 0 to 1. */
    onProgress?: (progress: number) => void;
    sliceMs?: number;
} = {}) {
    const { chargeStrength, chargeDistanceMax, centerStrength } = getForceSettings(data.nodes.length, data.links.length);
    const link = forceLink(data.links).id((node: NoteMapNodeObject) => node.id);
    if (linkDistance !== undefined) {
        link.distance(linkDistance);
    }

    const simulation = forceSimulation(data.nodes)
        .force("link", link)
        .force("charge", forceManyBody().strength(chargeStrength).distanceMax(chargeDistanceMax).theta(CHARGE_THETA))
        .force("center", forceCenter().strength(centerStrength))
        .alphaMin(ALPHA_MIN)
        .alphaDecay(ALPHA_DECAY)
        .velocityDecay(VELOCITY_DECAY)
        .stop();
    const totalTicks = Math.ceil(Math.log(ALPHA_MIN) / Math.log(1 - ALPHA_DECAY));

    for (let ticks = 0; ticks < totalTicks;) {
        const sliceEnd = performance.now() + sliceMs;
        do {
            simulation.tick();
            ticks++;
        } while (ticks < totalTicks && performance.now() < sliceEnd);

        onProgress?.(ticks / totalTicks);
        if (signal?.aborted) {
            return false;
        }
        if (ticks < totalTicks) {
            await nextTask();
        }
    }

    return true;
}

/**
 * Resolves in a new task, before which the browser handles input and paints. A message rather than
 * a timer: a tab in the background runs its timers once a second.
 */
function nextTask() {
    return new Promise<void>((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
            port1.close();
            resolve();
        };
        port2.postMessage(null);
    });
}
