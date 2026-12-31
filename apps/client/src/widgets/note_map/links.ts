import { NoteMapLinkObject, NoteMapNodeObject } from "./data";
import { isInView, ViewBounds } from "./utils";

/** What a relation is drawn with, and what one of the hovered note's own grows to. */
export const LINK_WIDTH = 0.4;

export const HIGHLIGHT_LINK_WIDTH = 3;

/** The zoom from which the name of a relation is written along it. */
export const LINK_NAMES_MIN_ZOOM = 5;

/** How large the name of a relation is drawn on screen where the map is neither zoomed in nor out. */
export const LINK_LABEL_FONT_PX = 8;

/** How long a relation's arrowhead is drawn on screen — see {@link paintArrow} for the shape of it. */
export const ARROW_LENGTH_PX = 10;

/** How wide it is across the tail, as a part of that length. */
const ARROW_WIDTH_RATIO = 0.72;

/** How far the middle of its tail is swept back in, as a part of that length. */
const ARROW_SWEEP = 0.28;

/**
 * How much of that length each of its corners is rounded off by. Kept well under a quarter: a corner
 * as sharp as the tip reaches back along both its edges by several times this, and rounding one by
 * more than the edges leading to it can give takes the shape apart.
 */
export const ARROW_ROUNDING = 0.12;

/**
 * The zoom from which an arrowhead is a filled shape with rounded corners. Below it, an arrowhead
 * is a stroked chevron: all those in view are stroked as one path, which takes a fraction of the
 * time of filling each.
 */
const FILLED_ARROWHEADS_MIN_ZOOM = 4;

/**
 * The zoom below which no arrowhead is drawn. An arrowhead keeps most of its size on screen as the
 * map is zoomed out while the relations shrink under it, so below this the arrowheads cover the
 * relations they belong to. A map of thousands of notes fitted to the view is drawn below it.
 */
const ARROWHEADS_MIN_ZOOM = 0.6;

/** How wide the stroke of a chevron is, as a share of the arrowhead's length. */
const CHEVRON_STROKE_RATIO = 0.26;

/**
 * Strokes the lines of `links`, all those of a color and a width as one path. A relation whose ends
 * are not placed yet, or which lies wholly to one side of `view`, gets none.
 */
export function strokeLinks(ctx: CanvasRenderingContext2D, links: NoteMapLinkObject[], { view, getColor, getWidth }: {
    view?: ViewBounds;
    getColor: (link: NoteMapLinkObject) => string;
    getWidth: (link: NoteMapLinkObject) => number;
}) {
    /** The coordinates of the lines of each color and width, four numbers for each. */
    const linesByStyle = new Map<string, { color: string; width: number; coordinates: number[] }>();

    for (const link of links) {
        const { source, target } = link;
        if (typeof source !== "object" || typeof target !== "object"
            || source.x === undefined || source.y === undefined || target.x === undefined || target.y === undefined) {
            continue;
        }

        if (view && (Math.max(source.x, target.x) < view.minX || Math.min(source.x, target.x) > view.maxX
            || Math.max(source.y, target.y) < view.minY || Math.min(source.y, target.y) > view.maxY)) {
            continue;
        }

        const color = getColor(link);
        const width = getWidth(link);
        const key = `${color}|${width}`;
        let lines = linesByStyle.get(key);
        if (!lines) {
            lines = { color, width, coordinates: [] };
            linesByStyle.set(key, lines);
        }
        lines.coordinates.push(source.x, source.y, target.x, target.y);
    }

    ctx.save();
    for (const { color, width, coordinates } of linesByStyle.values()) {
        ctx.beginPath();
        for (let i = 0; i < coordinates.length; i += 4) {
            ctx.moveTo(coordinates[i], coordinates[i + 1]);
            ctx.lineTo(coordinates[i + 2], coordinates[i + 3]);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    }
    ctx.restore();
}

/** How an arrowhead is drawn at `zoomLevel`: as a filled shape, as a stroked chevron or not at all. */
export function getArrowheadStyle(zoomLevel: number) {
    if (zoomLevel >= FILLED_ARROWHEADS_MIN_ZOOM) {
        return "filled";
    }
    return zoomLevel >= ARROWHEADS_MIN_ZOOM ? "chevron" : "none";
}

/**
 * Strokes the arrowheads of `links` as chevrons, all those of a color as one path. It leaves out
 * the same arrowheads as {@link paintArrowheads}.
 */
export function strokeArrowheads(ctx: CanvasRenderingContext2D, links: NoteMapLinkObject[], { view, getColor, getTargetRadius, length }: {
    view?: ViewBounds;
    getColor: (link: NoteMapLinkObject) => string;
    getTargetRadius: (target: NoteMapNodeObject) => number;
    length: number;
}) {
    const lineWidth = length * CHEVRON_STROKE_RATIO;
    /** The coordinates of the chevrons of each color, six numbers for each. */
    const chevronsByColor = new Map<string, number[]>();

    for (const link of links) {
        const { source, target } = link;
        if (typeof source !== "object" || typeof target !== "object"
            || source.x === undefined || source.y === undefined || target.x === undefined || target.y === undefined) {
            continue;
        }

        const targetRadius = getTargetRadius(target);
        if (view && !isInView(target.x, target.y, view, targetRadius + length)) {
            continue;
        }

        const chevron = getArrowChevron(
            { x: source.x, y: source.y }, { x: target.x, y: target.y }, targetRadius, length, lineWidth
        );
        if (!chevron) {
            continue;
        }

        const color = getColor(link);
        let coordinates = chevronsByColor.get(color);
        if (!coordinates) {
            coordinates = [];
            chevronsByColor.set(color, coordinates);
        }
        coordinates.push(chevron[0][0], chevron[0][1], chevron[1][0], chevron[1][1], chevron[2][0], chevron[2][1]);
    }

    ctx.save();
    ctx.lineWidth = lineWidth;
    for (const [ color, coordinates ] of chevronsByColor) {
        ctx.beginPath();
        for (let i = 0; i < coordinates.length; i += 6) {
            ctx.moveTo(coordinates[i], coordinates[i + 1]);
            ctx.lineTo(coordinates[i + 2], coordinates[i + 3]);
            ctx.lineTo(coordinates[i + 4], coordinates[i + 5]);
        }
        ctx.strokeStyle = color;
        ctx.stroke();
    }
    ctx.restore();
}

/**
 * Paints the arrowheads of `links`, each filled as a path of its own. A relation whose ends are not
 * placed yet, or are too close together to hold an arrowhead, gets none.
 *
 * The canvas state is saved once for all of them rather than once per arrowhead. They are not
 * gathered into one path: Chromium fills a path of thousands of small shapes far more slowly than
 * the shapes one at a time.
 *
 * The corners are rounded into each outline rather than stroked round afterwards: a stroke over a
 * fill is drawn twice where the two meet, which shows as a darker rim on a faded arrowhead.
 */
export function paintArrowheads(ctx: CanvasRenderingContext2D, links: NoteMapLinkObject[], { view, getColor, getTargetRadius, length, rounding }: {
    /** Where given, the arrowheads whose tip is outside it are left out. */
    view?: ViewBounds;
    getColor: (link: NoteMapLinkObject) => string;
    /** The radius of the dot an arrowhead stops at, as the map draws it. */
    getTargetRadius: (target: NoteMapNodeObject) => number;
    length: number;
    /** How much of each corner to round off. */
    rounding: number;
}) {
    ctx.save();

    for (const link of links) {
        const { source, target } = link;
        if (typeof source !== "object" || typeof target !== "object"
            || source.x === undefined || source.y === undefined || target.x === undefined || target.y === undefined) {
            continue;
        }

        const targetRadius = getTargetRadius(target);
        if (view && !isInView(target.x, target.y, view, targetRadius + length)) {
            continue;
        }

        const outline = getArrowOutline(
            { x: source.x, y: source.y }, { x: target.x, y: target.y }, targetRadius, length
        );
        if (!outline) {
            continue;
        }

        ctx.beginPath();
        traceRoundedPath(ctx, outline, rounding);
        ctx.fillStyle = getColor(link);
        ctx.fill();
    }

    ctx.restore();
}

/**
 * The corners of the arrowhead that says which way a relation runs — a swept chevron, drawn where the
 * line meets the note it points at, rather than the hard little wedge the graph draws of its own
 * accord. Rounded off by whoever traces it (see {@link traceRoundedPath}).
 *
 * Nothing at all where the two notes are so close together that there is nowhere to put it that is not
 * inside one of them, where it would be drawn pointing back the way it came.
 *
 * @param targetRadius the dot the arrowhead stops at, as the map actually draws it: the graph sizes
 *                     every note the same for this, which buries the arrowhead inside the larger ones.
 * @param length how long the arrowhead is, in the graph's units.
 */
export function getArrowOutline(source: { x: number, y: number }, target: { x: number, y: number }, targetRadius: number, length: number) {
    const lineLength = Math.hypot(target.x - source.x, target.y - source.y);

    if (lineLength < targetRadius + length) {
        return null;
    }

    const alongX = (target.x - source.x) / lineLength;
    const alongY = (target.y - source.y) / lineLength;
    const tipX = target.x - alongX * targetRadius;
    const tipY = target.y - alongY * targetRadius;
    const baseX = tipX - alongX * length;
    const baseY = tipY - alongY * length;
    const halfWidth = length * ARROW_WIDTH_RATIO / 2;
    // The notch the tail is swept back to, which is what keeps it an arrowhead rather than a triangle
    // sitting on the line.
    const notchX = baseX + alongX * length * ARROW_SWEEP;
    const notchY = baseY + alongY * length * ARROW_SWEEP;

    return [
        [ tipX, tipY ],
        [ baseX - alongY * halfWidth, baseY + alongX * halfWidth ],
        [ notchX, notchY ],
        [ baseX + alongY * halfWidth, baseY - alongX * halfWidth ]
    ] satisfies [ number, number ][];
}

/**
 * The points of an arrowhead drawn as a chevron with a stroke of `lineWidth`: a wing, the tip and
 * the other wing of {@link getArrowOutline}. The tip is held back by what the miter of the stroke
 * adds in front of it, so that the chevron ends where the outline does.
 */
export function getArrowChevron(source: { x: number, y: number }, target: { x: number, y: number }, targetRadius: number, length: number, lineWidth: number) {
    const outline = getArrowOutline(source, target, targetRadius, length);
    if (!outline) {
        return null;
    }

    const [ tip, left, , right ] = outline;
    const lineLength = Math.hypot(target.x - source.x, target.y - source.y);
    const miter = lineWidth / 2 / Math.sin(Math.atan(ARROW_WIDTH_RATIO / 2));

    return [
        left,
        [ tip[0] - (target.x - source.x) / lineLength * miter, tip[1] - (target.y - source.y) / lineLength * miter ],
        right
    ] satisfies [ number, number ][];
}

/**
 * Adds a shape whose every corner is rounded off to the current path, ready to be filled.
 *
 * Each corner is drawn as an arc between the middles of the two edges that meet at it, which is what
 * lets one call round all of them however sharp each turns out to be — the tip of an arrowhead being
 * a good deal sharper than its tail.
 *
 * @param radius how much of each corner to round off, in the units the points are given in.
 */
export function traceRoundedPath(ctx: CanvasRenderingContext2D, points: [ number, number ][], radius: number) {
    const middleOf = (from: [ number, number ], to: [ number, number ]) => [ (from[0] + to[0]) / 2, (from[1] + to[1]) / 2 ] as const;
    const [ startX, startY ] = middleOf(points[points.length - 1], points[0]);

    ctx.moveTo(startX, startY);

    for (let i = 0; i < points.length; i++) {
        const corner = points[i];
        const [ towardsX, towardsY ] = middleOf(corner, points[(i + 1) % points.length]);
        ctx.arcTo(corner[0], corner[1], towardsX, towardsY, radius);
    }

    ctx.closePath();
}
