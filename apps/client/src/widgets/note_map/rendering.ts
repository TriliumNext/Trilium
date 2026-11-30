import type ForceGraph from "force-graph";

import type FNote from "../../entities/fnote";
import type { IconGlyph } from "../../services/icon_glyphs";
import { escapeHtml } from "../../services/utils";
import { NoteMapLinkObject, NoteMapNodeObject, NotesAndRelationsData } from "./data";
import { setupFraming } from "./framing";
import { createFade, createGesturePause, getFadedAlpha, getHoveredNeighbourhood, HOVER_FADE_MS } from "./interaction";
import { getForceSettings, isLaidOutBeforeShown } from "./layout";
import {
    ARROW_LENGTH_PX, ARROW_ROUNDING, getArrowheadStyle, HIGHLIGHT_LINK_WIDTH, LINK_LABEL_FONT_PX, LINK_NAMES_MIN_ZOOM,
    LINK_WIDTH, paintArrowheads, strokeArrowheads, strokeLinks
} from "./links";
import {
    ANCHOR_RING_PX, getLabelFontSize, getNodeColors, isIconDrawn, isLabelDrawn, isNoteSquare, LABEL_FONT_PX, LABEL_SHADOW,
    MAX_LABEL_WIDTH_EMS, NODE_RADIUS_RATIO, SQUARE_HALF_SIDE_RATIO, truncateLabel
} from "./nodes";
import { getHopDistances, isInView, mixColors, NoteMapWidgetMode, ViewBounds, withAlpha } from "./utils";

/** How long a zoom step or a fit to the view takes to play out. */
const ZOOM_ANIMATION_MS = 250;

export interface CssData {
    fontFamily: string;
    textColor: string;
    mutedTextColor: string;
    /**
     * What the map is drawn on: the notes are faded towards it the further they are from the one the
     * map is rooted at, and their icons are cut out of them in it.
     */
    backgroundColor: string;
    /**
     * What a note's icon is drawn on and in beside the title of the note being read, which the map
     * draws the very same note in — so that the middle of the map and the note it is about are
     * plainly one thing. The second doubles as the ring that picks it out: on a dark theme the badge
     * is a dark circle, which a map of light notes would otherwise swallow.
     */
    anchorColor: string;
    anchorIconColor: string;
}

interface RenderData {
    note: FNote;
    noteIdToSizeMap: Record<string, number>;
    cssData: CssData;
    /**
     * The note the map is drawn around — the one being read, where the map follows it, and otherwise
     * the one it has been pointed at. Everything else is coloured by how far it is from this one.
     */
    mapRootId: string;
    themeStyle: "light" | "dark";
    widgetMode: NoteMapWidgetMode;
    notesAndRelations: NotesAndRelationsData;
    /** The element the graph's canvas lives in, watched for the user taking the view over. */
    container: HTMLElement;
    /** What each note's icon class resolves to, as the icon pack draws it — see icon_glyphs.ts. */
    iconGlyphs: Map<string, IconGlyph>;
    /** Called with the scale of the view after every zoom, for controls that depend on it. */
    onZoom?: (scale: number) => void;
}

/** What the map's controls drive the drawn graph through. */
export interface MapStats {
    notes: number;
    relations: number;
    zoom: number;
    /** The mean time the script took to draw a frame of the map, in ms, if one was drawn. */
    drawTime: number | undefined;
    /** The size of the canvas, in device pixels. */
    width: number;
    height: number;
    dpr: number;
}

export interface MapRendering {
    /** Fits the view to the notes the map is framed on as it loads, and stops following the layout. */
    fitToView(): void;
    /** Frames the view at once, as it is framed while a map settles. */
    frame(): void;
    /** What `TechnicalInfo` shows of the map. Each call starts the mean of `drawTime` again. */
    getStats(): MapStats;
    /** Zooms the view by `factor` around its middle, and stops following the layout. */
    zoomBy(factor: number): void;
    /** Undoes the setup, to call when the graph is discarded. */
    teardown(): void;
}

export function setupRendering(graph: ForceGraph<NoteMapNodeObject, NoteMapLinkObject>, { note, mapRootId, themeStyle, widgetMode, noteIdToSizeMap, notesAndRelations, cssData, container, iconGlyphs, onZoom }: RenderData): MapRendering {
    // What the map is showing of the note under the pointer: the note itself, the notes a relation
    // runs between it and, and those relations. Worked out once when the hover changes rather than
    // while painting, so that every note of a frame is painted knowing the same thing.
    let hoverNode: NoteMapNodeObject | null = null;
    /** The part of the graph on screen in the frame being drawn, outside which nothing is painted. */
    let view: ViewBounds | undefined;
    /** The size and the font of the labels of the notes in the frame being drawn, the same for every note. */
    let labelFontSize = 0;
    let labelFont = "";
    /** Whether the notes of the frame being drawn are squares — see {@link isNoteSquare}. */
    let notesAreSquare = false;
    /** What {@link MapStats.drawTime} is the mean of. */
    let frameStartedAt = 0;
    let drawTimeTotal = 0;
    let framesDrawn = 0;
    let neighbours = new Set<NoteMapNodeObject>();
    let highlightLinks = new Set<NoteMapLinkObject>();
    let zoomLevel: number;
    /** Titles as they are drawn, cut to the width a label is allowed — see {@link getLabel}. */
    const labelsByNoteId = new Map<string, string>();
    /** How many relations lie between each note and the one the map is rooted at — see {@link setupFraming}. */
    const hopDistances = getHopDistances(mapRootId, notesAndRelations.links);
    /**
     * What the hovered note's own relations are drawn in. Remembered rather than asked of the hovered
     * note as it is drawn, so that they have a colour to fade back from once the pointer has left.
     */
    let highlightColor = cssData.textColor;
    /** What {@link getLinkColor} answers outside a fade, built once rather than for every relation in every frame. */
    const restingLinkColor = withAlpha(cssData.mutedTextColor, getFadedAlpha(0));
    const dimmedLinkColor = withAlpha(cssData.mutedTextColor, getFadedAlpha(-1));
    let litLinkColor = withAlpha(highlightColor, getFadedAlpha(1));
    /**
     * Where each note and each relation stands between the two things a hover asks of it: -1 faded
     * back behind what is hovered, 0 as the map stands with nothing hovered, 1 lit as one of its own.
     */
    const nodeFocus = createFade(notesAndRelations.nodes, (node) => (hoverNode && !isInHoveredNeighbourhood(node) ? -1 : 0));
    const linkFocus = createFade<NoteMapLinkObject>(notesAndRelations.links, (link) => {
        if (!hoverNode) {
            return 0;
        }
        return highlightLinks.has(link) ? 1 : -1;
    });
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    /** A canvas of no consequence, kept for what it makes of a colour — see {@link normalizeColor}. */
    const colorResolver = document.createElement("canvas").getContext("2d");

    /**
     * Takes note of what is hovered and of what the map is to show of it: the notes a relation runs
     * between it and, and the relations themselves.
     */
    function setHoveredNode(node: NoteMapNodeObject | null) {
        // Where everything stands is taken down before any of it changes, that being what the fade
        // about to start reads from.
        nodeFocus.restart();
        linkFocus.restart();
        keepPaintingThroughFade();

        hoverNode = node;

        if (!hoverNode) {
            neighbours = new Set();
            highlightLinks = new Set();
            return;
        }

        highlightColor = normalizeColor(getNodeColors(hoverNode, cssData).fill);
        litLinkColor = withAlpha(highlightColor, getFadedAlpha(1));
        ({ neighbours, highlightLinks } = getHoveredNeighbourhood(hoverNode, notesAndRelations.links));
    }

    /** Whether the note is the hovered one or one a relation runs between it and — all of them, while nothing is hovered. */
    function isInHoveredNeighbourhood(node: NoteMapNodeObject) {
        return !hoverNode || node === hoverNode || neighbours.has(node);
    }

    /**
     * What a relation is drawn in, where it stands between the map's own muted colour and the colour
     * of the note being hovered — so that what leads to and from that note is read as belonging to it,
     * arrowheads included, which take the colour of the line they end. The rest of the map's relations
     * fade back with the notes they run between.
     *
     * A relation cannot be faded the way a note is, the graph being handed its colour rather than
     * drawing it, so what it is faded by is asked for as part of the colour.
     */
    function getLinkColor(link: NoteMapLinkObject) {
        const focus = linkFocus.get(link);
        if (focus === 0) {
            return restingLinkColor;
        } else if (focus === -1) {
            return dimmedLinkColor;
        } else if (focus === 1) {
            return litLinkColor;
        }

        const lit = Math.max(0, focus);
        const color = lit <= 0 ? cssData.mutedTextColor
            : lit >= 1 ? highlightColor
                : mixColors(cssData.mutedTextColor, highlightColor, lit);

        return withAlpha(color, getFadedAlpha(focus));
    }

    /**
     * The colour as a canvas keeps it — `#rrggbb` — whatever it was written as, a note being free to
     * ask for any colour CSS knows by name. Only that form can be faded or mixed with another.
     */
    function normalizeColor(color: string) {
        if (!colorResolver) {
            return color;
        }

        colorResolver.fillStyle = "#000000";
        colorResolver.fillStyle = color;
        return typeof colorResolver.fillStyle === "string" ? colorResolver.fillStyle : color;
    }

    /**
     * Keeps the canvas painting for as long as a fade runs. It is otherwise only repainted once
     * something has changed — and a fade is not a change, it is what follows one.
     */
    function keepPaintingThroughFade() {
        graph.autoPauseRedraw(false);
        clearTimeout(fadeTimer);
        fadeTimer = setTimeout(() => graph.autoPauseRedraw(true), HOVER_FADE_MS + 100);
    }

    /**
     * The note's title, for the tooltip that stands over it while it is hovered — or nothing at all
     * where the map is already showing the title in full under the note, the tooltip then being a
     * second copy of what the pointer is resting on.
     *
     * A title cut down to the width a label is allowed still earns one, since the rest of it is what
     * the reader is missing. So does one whose label the map is not drawing at all — a note with no
     * entry in the map has never had its label drawn, and cannot have it in full.
     */
    function getTooltip(node: NoteMapNodeObject) {
        const shownInFull = isLabelDrawn(noteIdToSizeMap[node.id], zoomLevel) && labelsByNoteId.get(node.id) === node.name;

        return shownInFull ? "" : escapeHtml(node.name);
    }

    function paintNode(node: NoteMapNodeObject, color: string, ctx: CanvasRenderingContext2D) {
        const { x, y } = node;
        // A coordinate of exactly 0 is a position like any other, and a common one: d3 lays the
        // first node out at an angle of 0, so its y is 0 — and in a one-node map nothing ever moves
        // it off that axis, which used to leave the map permanently blank.
        if (x === undefined || y === undefined) {
            return;
        }
        const size = noteIdToSizeMap[node.id];

        const radius = size * NODE_RADIUS_RATIO;

        ctx.fillStyle = color;
        if (notesAreSquare) {
            // A square of the area of the dot, so that a note weighs the same on the map either way.
            const half = radius * SQUARE_HALF_SIDE_RATIO;
            ctx.fillRect(x - half, y - half, 2 * half, 2 * half);
        } else {
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, 2 * Math.PI, false);
            ctx.fill();
        }

        // The note the map is drawn around wears a ring, which is what picks it out of the notes
        // around it: it is drawn as its icon is drawn beside its title, and on a dark theme that is a
        // dark circle — the quietest thing on a map whose notes are the light ones. The ring is in
        // the colour of the icon within it, so it is of the badge rather than something laid over it.
        if (node.id === mapRootId) {
            const width = ANCHOR_RING_PX / zoomLevel;

            ctx.strokeStyle = cssData.anchorIconColor;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.arc(x, y, radius + width / 2, 0, 2 * Math.PI, false);
            ctx.stroke();
        }

        paintNodeIcon(node, size, x, y, ctx);

        if (!isLabelDrawn(size, zoomLevel)) {
            return;
        }

        ctx.save();
        castLabelShadow(ctx);
        ctx.fillStyle = cssData.textColor;
        ctx.font = labelFont;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(getLabel(node, ctx, labelFontSize), x, y + radius + labelFontSize);
        ctx.restore();
    }

    /**
     * Lays a shadow of the map's own background under the text drawn next, so that it is read off
     * whatever it crosses rather than out of it — a note's title has the whole map to cross.
     *
     * The background is taken from the theme rather than read off the map: the map's own element is
     * see-through, so what is behind a label is whatever is behind the map.
     */
    function castLabelShadow(ctx: CanvasRenderingContext2D) {
        ctx.shadowColor = themeStyle === "dark" ? "rgba(0, 0, 0, 0.85)" : "rgba(255, 255, 255, 0.9)";
        ctx.shadowBlur = LABEL_SHADOW.blur;
        ctx.shadowOffsetY = LABEL_SHADOW.drop;
    }

    /**
     * The note's title, cut down to what a label is allowed to be wide.
     *
     * Measured rather than counted: a count of characters cuts a title of wide ones halfway across the
     * map and one of narrow ones long before it had to. The width allowed is in multiples of the font
     * size and the measuring is in the graph's units, so the zoom is on both sides of the comparison
     * and cancels out — what fits at one zoom fits at every other, and is worked out once per note.
     */
    function getLabel(node: NoteMapNodeObject, ctx: CanvasRenderingContext2D, fontSize: number) {
        const cached = labelsByNoteId.get(node.id);
        if (cached !== undefined) {
            return cached;
        }

        const label = truncateLabel(node.name, fontSize, (text) => ctx.measureText(text).width);

        labelsByNoteId.set(node.id, label);
        return label;
    }

    /**
     * The note's own icon, cut out of the dot standing for it — the same one the tree and the tabs
     * draw it with, so a note is recognised in the map by what it is recognised by everywhere else.
     *
     * Drawn as it is drawn beside a title, in the colour that goes with the badge under it.
     *
     * A note that asks for a colour of its own has no such pairing to draw on, so its icon is cut out
     * of it in the colour of what the map is laid on: whatever the note asks to be drawn in, the page
     * behind it is something else.
     *
     * Only where the dot is drawn large enough on screen to hold it: below that the glyph is a smudge
     * over the colour, and the colour alone says more.
     */
    function paintNodeIcon(node: NoteMapNodeObject, size: number, x: number, y: number, ctx: CanvasRenderingContext2D) {
        const glyph = iconGlyphs.get(node.icon);

        if (!glyph || !isIconDrawn(size, zoomLevel)) {
            return;
        }

        ctx.fillStyle = getNodeColors(node, cssData).icon;
        // The pack's own font rather than one font for the map: a note may wear an icon from a pack
        // the user brought along, whose characters are numbered as the built-in one's are.
        ctx.font = `${size}px ${glyph.fontFamily}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(glyph.content, x, y);
    }

    /**
     * Called before the graph draws a frame. It paints the relations, which the graph is told not
     * to draw (see `linkVisibility` below), so they lie under the notes the graph paints next.
     */
    function beginFrame(ctx: CanvasRenderingContext2D) {
        frameStartedAt = performance.now();
        ctx.globalAlpha = 1;
        // `zoomLevel` is unset until the first zoom, and every margin below is measured from it.
        view = zoomLevel ? getView() : undefined;
        if (zoomLevel) {
            labelFontSize = getLabelFontSize(LABEL_FONT_PX, zoomLevel);
            notesAreSquare = isNoteSquare(zoomLevel);
            labelFont = `${labelFontSize}px ${cssData.fontFamily}`;
            paintLinks(ctx);
        }
    }

    /** Paints the lines of the relations, then their arrowheads and, on a map zoomed far in, their names. */
    function paintLinks(ctx: CanvasRenderingContext2D) {
        strokeLinks(ctx, notesAndRelations.links, {
            view,
            getColor: getLinkColor,
            // Divided by the zoom, so that a line is as wide on screen at every zoom.
            getWidth: (link) => (LINK_WIDTH + (HIGHLIGHT_LINK_WIDTH - LINK_WIDTH) * Math.max(0, linkFocus.get(link))) / zoomLevel
        });
        paintAllArrowheads(ctx);

        if (zoomLevel >= LINK_NAMES_MIN_ZOOM) {
            for (const link of notesAndRelations.links) {
                paintLinkName(link, ctx);
            }
        }
    }

    function getView(): ViewBounds {
        const topLeft = graph.screen2GraphCoords(0, 0);
        const bottomRight = graph.screen2GraphCoords(graph.width(), graph.height());
        return {
            minX: Math.min(topLeft.x, bottomRight.x),
            minY: Math.min(topLeft.y, bottomRight.y),
            maxX: Math.max(topLeft.x, bottomRight.x),
            maxY: Math.max(topLeft.y, bottomRight.y)
        };
    }

    /** How far outside the view a note can stand and still reach into it, its label included. */
    function getNodeMargin(node: NoteMapNodeObject) {
        const radius = noteIdToSizeMap[node.id] * NODE_RADIUS_RATIO;
        return Math.max(MAX_LABEL_WIDTH_EMS * labelFontSize / 2, radius + 2 * labelFontSize);
    }

    function paintAllArrowheads(ctx: CanvasRenderingContext2D) {
        const length = getLabelFontSize(ARROW_LENGTH_PX, zoomLevel);
        const options = {
            view,
            getColor: getLinkColor,
            getTargetRadius: (target: NoteMapNodeObject) => noteIdToSizeMap[target.id] * NODE_RADIUS_RATIO,
            length
        };
        const style = getArrowheadStyle(zoomLevel);
        if (style === "filled") {
            paintArrowheads(ctx, notesAndRelations.links, { ...options, rounding: length * ARROW_ROUNDING });
        } else if (style === "chevron") {
            strokeArrowheads(ctx, notesAndRelations.links, options);
        }
    }

    function paintLinkName(link: NoteMapLinkObject, ctx: CanvasRenderingContext2D) {
        const { source, target } = link;
        if (typeof source !== "object" || typeof target !== "object") {
            return;
        }

        // Held to a size the same way a note's label is, from a smaller one: the name of a relation
        // is there to be read of a map already zoomed into, not to stand alongside the names of the
        // notes it runs between.
        const fontSize = getLabelFontSize(LINK_LABEL_FONT_PX, zoomLevel);

        ctx.font = `${fontSize}px ${cssData.fontFamily}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = cssData.mutedTextColor;

        if (source.x !== undefined && source.y !== undefined && target.x !== undefined && target.y !== undefined) {
            const x = (source.x + target.x) / 2;
            const y = (source.y + target.y) / 2;
            // A name is not cut short, so it can reach as far as its whole length either way.
            if (view && !isInView(x, y, view, link.name.length * fontSize)) {
                return;
            }
            ctx.save();
            ctx.translate(x, y);

            const deltaY = source.y - target.y;
            const deltaX = source.x - target.x;

            let angle = Math.atan2(deltaY, deltaX);
            // Riding just off the line rather than sitting across it, by a distance of its own text's
            // making — a fixed one would ride further off it the smaller the text is drawn.
            let moveY = fontSize * 0.7;

            if (angle < -Math.PI / 2 || angle > Math.PI / 2) {
                angle += Math.PI;
                moveY = -moveY;
            }

            castLabelShadow(ctx);
            ctx.rotate(angle);
            ctx.fillText(link.name, 0, moveY);
            // Restored within the turn that saved it: the canvas is left as it was found either way,
            // rather than being handed back a state that was never put on for a relation drawn with
            // an end still to be placed.
            ctx.restore();
        }
    }

    // The graph finds the note under the pointer on a second, hidden canvas, which it repaints
    // with every note and relation while the view moves. That stalls a pan or a zoom of a large map
    // several times a second, so it is switched off for the length of the gesture.
    const gesture = createGesturePause({
        pause: () => graph.enablePointerInteraction(false),
        resume: () => {
            // The graph forgot what was hovered without saying so, and says so again on the next
            // frame if the pointer is still on it. That frame also repaints the hidden canvas.
            if (hoverNode) {
                setHoveredNode(null);
            }
            graph.enablePointerInteraction(true);
            keepPaintingThroughFade();
        }
    });
    graph.onZoomEnd(() => gesture.ended());

    graph
        .d3AlphaDecay(0.01)
        .d3VelocityDecay(0.08)
        .maxZoom(7)
        .warmupTicks(30)
        .nodeCanvasObject((node, ctx) => {
            if (view && node.x !== undefined && node.y !== undefined && !isInView(node.x, node.y, view, getNodeMargin(node))) {
                return;
            }
            // A note keeps its color while another one is hovered and is faded back instead. The
            // alpha is set for every note and not saved and restored around each, which took more
            // time than painting the note; `beginFrame()` sets it back for the rest of the frame.
            ctx.globalAlpha = getFadedAlpha(nodeFocus.get(node));
            paintNode(node, getNodeColors(node, cssData).fill, ctx);
        })
        .onNodeHover((node) => setHoveredNode(node ?? null))
        .nodePointerAreaPaint((node, color, ctx) => {
            if (!node.id) {
                return;
            }

            ctx.fillStyle = color;
            ctx.beginPath();
            if (node.x !== undefined && node.y !== undefined) {
                ctx.arc(node.x, node.y, noteIdToSizeMap[node.id], 0, 2 * Math.PI, false);
            }
            ctx.fill();
        })
        .nodeLabel((node) => getTooltip(node))
        .onZoom((zoom) => {
            zoomLevel = zoom.k;
            gesture.moved();
            onZoom?.(zoom.k);
        });

    graph
        // The graph draws no relation: `paintLinks()` strokes them all as one path for each color,
        // where the graph sorts them by color and width in every frame and then walks them twice
        // more for arrowheads and particles of its own that this map does not use. The setting also
        // keeps the relations off the canvas the graph finds the hovered note on, so a relation
        // has no tooltip.
        .linkVisibility(false)
        .onRenderFramePre((ctx) => beginFrame(ctx))
        .onRenderFramePost(() => {
            drawTimeTotal += performance.now() - frameStartedAt;
            framesDrawn++;
        });

    // Forces
    const forces = getForceSettings(notesAndRelations.nodes.length, notesAndRelations.links.length);
    graph.d3Force("center")?.strength(forces.centerStrength);
    graph.d3Force("charge")?.strength(forces.chargeStrength);
    graph.d3Force("charge")?.distanceMax(forces.chargeDistanceMax);
    // Such a map comes with its notes placed by computeLayout(), so the graph's simulation never
    // runs for it: a dragged note moves alone.
    if (isLaidOutBeforeShown(notesAndRelations.nodes.length)) {
        graph.warmupTicks(0).cooldownTicks(0);
    }

    const framing = setupFraming(graph, container, { note, widgetMode, notesAndRelations, hopDistances });


    return {
        fitToView() {
            framing.release();
            framing.fit(ZOOM_ANIMATION_MS);
        },
        frame() {
            framing.fit(0);
        },
        getStats() {
            const canvas = container.querySelector("canvas");
            const drawTime = framesDrawn ? drawTimeTotal / framesDrawn : undefined;
            drawTimeTotal = 0;
            framesDrawn = 0;
            return {
                notes: notesAndRelations.nodes.length,
                relations: notesAndRelations.links.length,
                zoom: graph.zoom(),
                drawTime,
                width: canvas?.width ?? 0,
                height: canvas?.height ?? 0,
                dpr: window.devicePixelRatio
            };
        },
        zoomBy(factor) {
            framing.release();
            graph.zoom(graph.zoom() * factor, ZOOM_ANIMATION_MS);
        },
        teardown() {
            clearTimeout(fadeTimer);
            framing.stop();
            gesture.stop();
        }
    };
}
