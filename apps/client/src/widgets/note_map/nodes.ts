import { NoteMapNodeObject } from "./data";
import type { CssData } from "./rendering";

/** How large a note's dot has to come out on screen, in pixels, before its icon is drawn inside it. */
const MIN_ICON_RADIUS = 7;

/**
 * How wide a note's dot is drawn, as a part of the size the graph holds it at. The graph measures the
 * room a note takes up by that size, and the dot is drawn a little inside it so that the notes of a
 * crowded map are not laid edge to edge.
 */
export const NODE_RADIUS_RATIO = 0.8;

/** How thick the ring around the note the map is drawn around is on screen. */
export const ANCHOR_RING_PX = 2;

/** The zoom from which a note is a dot. Below it, a note is a square — see {@link isNoteSquare}. */
const ROUND_NOTES_MIN_ZOOM = 0.8;

/** Half the side of the square of the area of a circle, as a share of the radius of the circle. */
export const SQUARE_HALF_SIDE_RATIO = Math.sqrt(Math.PI) / 2;

/** How large a note's label is drawn on screen where the map is neither zoomed in nor out. */
export const LABEL_FONT_PX = 11;

/**
 * How much of the zoom a label takes on. None of it holds every label to the same size on screen; all
 * of it is the graph's own units, where a title grows without bound as the map is zoomed into. A
 * quarter of it carries a label from 11px to about 18px across the whole range of zooms the map
 * allows, so that zooming in brings the titles closer without letting them take the map over.
 */
const LABEL_ZOOM_SHARE = 0.25;

/** How wide a label may be, in multiples of its own font size, before what is left of the title is cut. */
export const MAX_LABEL_WIDTH_EMS = 12;

/**
 * What is laid under a label so that it is read off whatever it crosses — a relation, another note,
 * another label — rather than out of it, the way a subtitle is read off the picture behind it.
 *
 * Neither the spread nor the drop is in the graph's units: a canvas draws a shadow the same whatever
 * it has been scaled to, so these hold as the map is zoomed rather than growing with it.
 */
export const LABEL_SHADOW = { blur: 4, drop: 1 };

/**
 * What a note is drawn in, and what its icon is cut out of it in.
 *
 * The badge its icon is shown in beside a title, wherever a note is shown at a size. Every note of the
 * map wears it, whole — which of them the map is drawn around is said by the ring, and what kind of
 * note each is by the icon within it.
 *
 * A note that asks for a colour of its own is given it: that is the reader's own doing, and it says
 * something no map should talk over. It has no badge pairing to draw its icon in, though, so the icon
 * is cut out of it in the colour of what the map is laid on — whatever the note asks to be drawn in,
 * the page behind it is something else.
 */
export function getNodeColors(node: Pick<NoteMapNodeObject, "color">, cssData: CssData) {
    return {
        fill: node.color || cssData.anchorColor,
        icon: node.color ? cssData.backgroundColor : cssData.anchorIconColor
    };
}

/**
 * Whether a note is drawn as a square at `zoomLevel`, rather than as a dot: a rectangle takes a
 * fraction of the time of a circle to fill, and a large map zoomed out fills thousands of them.
 */
export function isNoteSquare(zoomLevel: number) {
    return zoomLevel < ROUND_NOTES_MIN_ZOOM;
}

/**
 * Whether a note of the given size has its label drawn under it as the map stands: the smaller the
 * note, the further in the map has to be zoomed before its name is worth the clutter.
 */
export function isLabelDrawn(size: number, zoomLevel: number) {
    return zoomLevel > 2 || (zoomLevel > 1 && size > 6) || (zoomLevel > 0.3 && size > 10);
}

/**
 * Whether the note's dot comes out large enough on screen to hold its icon. Below that the glyph is a
 * smudge over the colour, and the colour alone says more.
 */
export function isIconDrawn(size: number, zoomLevel: number) {
    return size * NODE_RADIUS_RATIO * zoomLevel >= MIN_ICON_RADIUS;
}

/**
 * The size to draw text at in the graph's own units, for a size on screen.
 *
 * The canvas is scaled by the zoom, so text measured in the graph's units is drawn as large as the map
 * is zoomed in — which is how a title once came to stand taller than the note it belonged to. Dividing
 * the size on screen back out by the zoom holds it to a size of its own, and the share of the zoom it
 * is given back (see {@link LABEL_ZOOM_SHARE}) is what still lets it grow.
 */
export function getLabelFontSize(screenPx: number, zoomLevel: number) {
    return screenPx * zoomLevel ** LABEL_ZOOM_SHARE / zoomLevel;
}

/**
 * The title cut down to what a label is allowed to be wide, with an ellipsis for what is left off.
 *
 * Measured rather than counted: a count of characters cuts a title of wide ones halfway across the map
 * and one of narrow ones long before it had to. The width allowed is in multiples of the font size and
 * the measuring is in the graph's units, so the zoom is on both sides of the comparison and cancels
 * out — what fits at one zoom fits at every other.
 *
 * @param measureWidth how wide the text comes out, as the canvas it is to be drawn on measures it.
 */
export function truncateLabel(title: string, fontSize: number, measureWidth: (text: string) => number) {
    const maxWidth = MAX_LABEL_WIDTH_EMS * fontSize;

    if (measureWidth(title) <= maxWidth) {
        return title;
    }

    let label = title;
    // The ellipsis is part of what has to fit, so it is measured along with what is left of the title.
    while (label.length > 1 && measureWidth(`${label}…`) > maxWidth) {
        label = label.slice(0, -1);
    }

    return `${label}…`;
}
