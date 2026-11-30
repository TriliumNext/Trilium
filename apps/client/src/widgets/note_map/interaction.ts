import { NoteMapLinkObject, NoteMapNodeObject } from "./data";

/** How much is left of what the pointer is not resting on, while it rests on a note of the map. */
const DIMMED_ALPHA = 0.15;

/** How long the map takes to answer the pointer coming to rest on a note, or leaving one. */
export const HOVER_FADE_MS = 160;

/** How long after a pan or a zoom has ended the note under the pointer is looked for again. */
const POINTER_RESUME_MS = 150;

/**
 * What the map is to show of the note under the pointer: the notes a relation runs between it and,
 * and the relations themselves. Which way round a relation runs is not what this asks — a note is as
 * much a neighbour for being pointed at as for pointing.
 *
 * Worked out once when the hover changes rather than while painting, so that every note of a frame is
 * painted knowing the same thing.
 */
export function getHoveredNeighbourhood(hoverNode: NoteMapNodeObject, links: NoteMapLinkObject[]) {
    const neighbours = new Set<NoteMapNodeObject>();
    const highlightLinks = new Set<NoteMapLinkObject>();

    for (const link of links) {
        const { source, target } = link;
        // Both ends are notes of the map by the time it is drawn, the graph having looked up what the
        // data carries as ids.
        if (typeof source !== "object" || typeof target !== "object") {
            continue;
        }

        if (source.id === hoverNode.id) {
            neighbours.add(target);
            highlightLinks.add(link);
        } else if (target.id === hoverNode.id) {
            neighbours.add(source);
            highlightLinks.add(link);
        }
    }

    return { neighbours, highlightLinks };
}

/** How much of a note or a relation is drawn, from all of it to {@link DIMMED_ALPHA} faded back. */
export function getFadedAlpha(focus: number) {
    return DIMMED_ALPHA + (1 - DIMMED_ALPHA) * Math.min(1, 1 + focus);
}

/**
 * Values that make their way to where a change puts them over {@link HOVER_FADE_MS}, rather than
 * being there the moment it is made.
 *
 * Each is read from where it stood when the change was made and where it is to end up, so a pointer
 * carried straight from one note to another takes each of them from wherever the last change had left
 * it — rather than from where a fade of the whole map would have them all start together.
 *
 * @param getTarget where the value should end up, as things stand now.
 */
export function createFade<T>(elements: T[], getTarget: (element: T) => number) {
    const startingPoints = new Map<T, number>();
    let startedAt = 0;
    /** Whether the last fade has ended, after which every value is its target. */
    let settled = true;

    function get(element: T) {
        const target = getTarget(element);
        if (settled) {
            return target;
        }

        const progress = (performance.now() - startedAt) / HOVER_FADE_MS;
        if (progress >= 1) {
            settled = true;
            startingPoints.clear();
            return target;
        }

        const from = startingPoints.get(element) ?? target;
        return from + (target - from) * progress;
    }

    return {
        get,
        /** Takes down where every value stands, for the fade the caller is about to bring about to start from. */
        restart() {
            for (const element of elements) {
                startingPoints.set(element, get(element));
            }

            startedAt = performance.now();
            settled = false;
        }
    };
}

/**
 * Calls `pause` when a gesture first moves the view and `resume` once no gesture has moved it for
 * `POINTER_RESUME_MS` after one ended. An animated zoom ends and starts on every frame, and the
 * delay keeps it one pause.
 */
export function createGesturePause({ pause, resume }: { pause: () => void; resume: () => void }) {
    let paused = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    return {
        /** To call whenever the view is moved. */
        moved() {
            clearTimeout(timer);
            if (!paused) {
                paused = true;
                pause();
            }
        },
        /** To call when a gesture ends, whether or not it moved the view. */
        ended() {
            if (!paused) {
                return;
            }

            clearTimeout(timer);
            timer = setTimeout(() => {
                paused = false;
                resume();
            }, POINTER_RESUME_MS);
        },
        stop() {
            clearTimeout(timer);
        }
    };
}
