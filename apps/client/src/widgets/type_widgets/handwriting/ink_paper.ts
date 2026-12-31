import { type Bounds, type InkLayout, type PageLayout, type PaperStyle, type Sheet, type SheetSize } from "./ink_document";

/** What the paper is drawn from: the note's paper and layout, the view and the theme's colors. */
export interface PaperScene {
    paper: PaperStyle;
    layout: InkLayout;
    /** The sheets of a note laid out in pages. */
    pages: PageLayout;
    pageCount: number;
    /** The device position of the world origin. */
    tx: number;
    ty: number;
    /** Device pixels per world unit. */
    scale: number;
    dpr: number;
    textColor: string;
    backgroundColor: string;
    /** The theme's `--note-list-view-content-background` around the pages, if it has one. */
    deskColor: string | undefined;
    /** The theme's `--handwriting-page-edge-color`, which draws the edges of the pages opaque. */
    edgeColor: string | undefined;
    /** The theme's `--handwriting-paper-color`, which draws the paper's lines and dots opaque. */
    paperColor?: string;
}

/**
 * The spacing of every paper, in world units, which are pixels at 96 DPI: the rules, the lines of
 * the grid and the dots lie 32 apart, 24 pt as Xournal++ rules its paper and as RNote spaces all
 * of its patterns, so that the dots mark where the lines of the grid cross.
 */
const PAPER_STEP = 32;
/** The ruled paper as Xournal++ draws it: below a header of 80 pt and above a footer of 60 pt. */
const RULED_HEADER = 80 * 96 / 72;
const RULED_FOOTER = 60 * 96 / 72;
/**
 * Every paper in a pale blue, as RNote draws its patterns in one color: `#cce6ff` over white, which
 * tints a dark background blue.
 */
const PAPER_COLOR = "rgb(0, 130, 255)";
/** The opacity of the paper's lines over the background. */
const PAPER_LINE_ALPHA = 0.2;
/**
 * The isometric papers are made of equilateral triangles with vertical sides of `PAPER_STEP`, as
 * in Xournal++ and RNote. Columns of corners lie `ISOMETRIC_COLUMN` sides apart.
 */
const ISOMETRIC_COLUMN = Math.sqrt(3) / 2;
const ISOMETRIC_SLOPE = 1 / Math.sqrt(3);
/** How close to the edge of a page a line of the grid or a dot can be, in world units. */
const PAPER_EDGE_CLEARANCE = 0.5;
/**
 * The dots: 2 world units across, which keeps them between 1.5 and 4 pixels of the screen, and
 * stronger than the lines to show about as much.
 */
const DOT_DIAMETER = 2;
const DOT_MIN_DIAMETER = 1.5;
const DOT_MAX_DIAMETER = 4;
const DOT_ALPHA = 0.3;
/**
 * The most dots `createPaperLines()` draws, about 32000 units square. A canvas stretched past
 * it by a far stroke would take gigabytes of path data, and its dots would print as specks.
 */
const MAX_PAPER_DOTS = 1_000_000;
/**
 * The spacing on screen, in CSS pixels, below which the lines or the dots of the paper start to
 * fade as the view zooms out, and at which they are gone.
 */
const FADE_FULL_SPACING = 12;
const FADE_GONE_SPACING = 4;
/**
 * The opacity of the text color over the background around the pages, in a theme without a
 * `--note-list-view-content-background`, and along their edges.
 */
export const DESK_ALPHA = 0.06;
const PAGE_EDGE_ALPHA = 0.18;

/**
 * Fills a rectangle of `ctx`, in device pixels, with the background and the paper: on pages, the
 * sheets on a tinted desk, with the paper's lines inside them.
 */
export function drawPaper(
    ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, scene: PaperScene
) {
    const { scale, tx, ty } = scene;
    ctx.fillStyle = scene.backgroundColor;
    ctx.fillRect(x, y, width, height);
    if (scene.layout === "infinite") {
        ctx.save();
        drawPattern(ctx, x, y, width, height, tx, ty, undefined, scene);
        ctx.restore();
        return;
    }

    ctx.fillStyle = scene.deskColor ?? scene.textColor;
    ctx.globalAlpha = scene.deskColor ? 1 : DESK_ALPHA;
    ctx.fillRect(x, y, width, height);
    ctx.globalAlpha = 1;

    const edge = Math.max(1, Math.round(scene.dpr));
    for (let page = scene.pages.indexAt((y - ty) / scale); page < scene.pageCount; page++) {
        const sheet = scene.pages.getSheet(page);
        const left = Math.round(tx + sheet.x * scale);
        const right = Math.round(tx + (sheet.x + sheet.width) * scale);
        const top = Math.round(ty + sheet.y * scale);
        const bottom = Math.round(ty + (sheet.y + sheet.height) * scale);
        if (top - edge >= y + height) break;
        if (bottom + edge <= y || right + edge <= x || left - edge >= x + width) continue;

        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.clip();
        ctx.fillStyle = scene.edgeColor ?? scene.textColor;
        ctx.globalAlpha = scene.edgeColor ? 1 : PAGE_EDGE_ALPHA;
        ctx.fillRect(left - edge, top - edge, right - left + 2 * edge, bottom - top + 2 * edge);
        ctx.globalAlpha = 1;
        ctx.fillStyle = scene.backgroundColor;
        ctx.fillRect(left, top, right - left, bottom - top);

        const clipLeft = Math.max(x, left);
        const clipTop = Math.max(y, top);
        const clipRight = Math.min(x + width, right);
        const clipBottom = Math.min(y + height, bottom);
        if (clipRight > clipLeft && clipBottom > clipTop) {
            ctx.beginPath();
            ctx.rect(clipLeft, clipTop, clipRight - clipLeft, clipBottom - clipTop);
            ctx.clip();
            drawPattern(ctx, clipLeft, clipTop, clipRight - clipLeft, clipBottom - clipTop, left, top, sheet, scene);
        }
        ctx.restore();
    }
}

/**
 * Draws the paper's lines over a rectangle of `ctx`, in device pixels, from the device position
 * of the world point they start at. Each line is placed from the view's transform and rounded to
 * a whole device pixel on its own, so the lines stay sharp and in line with the strokes at any
 * zoom. On a `page`, a sheet of that size, the lines start from its top left corner and stay off
 * its edges, and the rules leave a header and a footer.
 */
function drawPattern(
    ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number,
    originX: number, originY: number, page: SheetSize | undefined, scene: PaperScene
) {
    if (scene.paper === "blank") return;
    const { scale } = scene;
    const paperColor = scene.paperColor ?? PAPER_COLOR;
    const lineAlpha = scene.paperColor ? 1 : PAPER_LINE_ALPHA;
    const dotAlpha = scene.paperColor ? 1 : DOT_ALPHA;
    const thickness = Math.max(1, Math.round(scene.dpr));
    // The device positions of the lines at world `start + k * step` in `from`..`from + length`,
    // and between world `min` and `max`.
    const lines = (
        origin: number, from: number, length: number, start: number, step: number, min: number, max: number
    ) => {
        const positions: number[] = [];
        const first = Math.max(
            Math.ceil(((from - thickness - origin) / scale - start) / step),
            Math.ceil((min - start) / step)
        );
        for (let k = first; start + k * step <= max; k++) {
            const position = origin + (start + k * step) * scale;
            if (position >= from + length) break;
            positions.push(Math.round(position));
        }
        return positions;
    };
    const gridLines = (
        origin: number, from: number, length: number, pageLength: number, step: number, start = 0
    ) => page
        ? lines(
            origin, from, length, start, step,
            PAPER_EDGE_CLEARANCE, pageLength - PAPER_EDGE_CLEARANCE
        )
        : lines(origin, from, length, start, step, -Infinity, Infinity);

    // How strongly a pattern whose lines or dots lie `step` world units apart shows at this zoom.
    const fade = (step: number) => {
        const spacing = step * scale / scene.dpr;
        return Math.min(1, Math.max(0, (spacing - FADE_GONE_SPACING) / (FADE_FULL_SPACING - FADE_GONE_SPACING)));
    };
    // The dots centered on the points at world `startX + i * stepX`, `startY + j * stepY`, gathered
    // from a radius beyond the rectangle so that a dot cut by its edge is drawn in part.
    const dotRadius = Math.min(DOT_MAX_DIAMETER * scene.dpr, Math.max(DOT_MIN_DIAMETER * scene.dpr, DOT_DIAMETER * scale)) / 2;
    const addDots = (stepX: number, stepY: number, startX = 0, startY = 0) => {
        const rows = gridLines(originY, y - dotRadius, height + 2 * dotRadius, page?.height ?? 0, stepY, startY);
        for (const px of gridLines(originX, x - dotRadius, width + 2 * dotRadius, page?.width ?? 0, stepX, startX)) {
            for (const py of rows) {
                ctx.moveTo(px + dotRadius, py);
                ctx.arc(px, py, dotRadius, 0, 2 * Math.PI);
            }
        }
    };

    if (scene.paper === "ruled") {
        ctx.fillStyle = paperColor;
        ctx.globalAlpha = lineAlpha * fade(PAPER_STEP);
        if (!ctx.globalAlpha) return;
        const rules = page
            ? lines(originY, y, height, RULED_HEADER, PAPER_STEP, RULED_HEADER, page.height - RULED_FOOTER)
            : lines(originY, y, height, 0, PAPER_STEP, -Infinity, Infinity);
        for (const py of rules) {
            ctx.fillRect(x, py, width, thickness);
        }
    } else if (scene.paper === "grid") {
        ctx.fillStyle = paperColor;
        ctx.globalAlpha = lineAlpha * fade(PAPER_STEP);
        if (!ctx.globalAlpha) return;
        for (const py of gridLines(originY, y, height, page?.height ?? 0, PAPER_STEP)) {
            ctx.fillRect(x, py, width, thickness);
        }
        for (const px of gridLines(originX, x, width, page?.width ?? 0, PAPER_STEP)) {
            ctx.fillRect(px, y, thickness, height);
        }
    } else if (scene.paper === "isometric_grid") {
        const column = PAPER_STEP * ISOMETRIC_COLUMN;
        ctx.fillStyle = paperColor;
        ctx.globalAlpha = lineAlpha * fade(column);
        if (!ctx.globalAlpha) return;
        for (const px of gridLines(originX, x, width, page?.width ?? 0, column)) {
            ctx.fillRect(px, y, thickness, height);
        }
        drawIsometricDiagonals(ctx, x, y, width, height, originX, originY, scale, thickness, paperColor);
    } else {
        ctx.fillStyle = paperColor;
        ctx.globalAlpha = dotAlpha * fade(PAPER_STEP);
        if (!ctx.globalAlpha) return;
        ctx.beginPath();
        if (scene.paper === "isometric_dots") {
            // Every other column starts half a side lower.
            const column = PAPER_STEP * ISOMETRIC_COLUMN;
            addDots(2 * column, PAPER_STEP);
            addDots(2 * column, PAPER_STEP, column, PAPER_STEP / 2);
        } else {
            addDots(PAPER_STEP, PAPER_STEP);
        }
        ctx.fill();
    }
}

/**
 * Strokes the lines of the isometric grid that run at 30° each way, in one path, over a rectangle
 * of `ctx` in device pixels. Each line crosses the vertical through the world point at `originX`,
 * `originY` at a multiple of `PAPER_STEP`, so it meets the vertical lines at the triangles' corners.
 */
function drawIsometricDiagonals(
    ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number,
    originX: number, originY: number, scale: number, thickness: number, color: string
) {
    const pad = thickness / scale;
    const left = (x - originX) / scale - pad;
    const right = (x + width - originX) / scale + pad;
    const top = (y - originY) / scale - pad;
    const bottom = (y + height - originY) / scale + pad;
    // Centers the lines on the device pixels that the vertical lines fill.
    const toDevice = (origin: number, world: number) => origin + world * scale + thickness / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    for (const slope of [ ISOMETRIC_SLOPE, -ISOMETRIC_SLOPE ]) {
        // The lines `y = c + slope * x` that cross the rectangle.
        const first = Math.ceil((top - Math.max(slope * left, slope * right)) / PAPER_STEP);
        const last = Math.floor((bottom - Math.min(slope * left, slope * right)) / PAPER_STEP);
        for (let k = first; k <= last; k++) {
            const c = k * PAPER_STEP;
            ctx.moveTo(toDevice(originX, left), toDevice(originY, c + slope * left));
            ctx.lineTo(toDevice(originX, right), toDevice(originY, c + slope * right));
        }
    }
    ctx.stroke();
    ctx.restore();
}

/**
 * Returns the paper over `area` as SVG lines and dots in world units, or `undefined` for blank
 * paper. They are sized as the surface draws them at 100%, so the paper scales with the ink and
 * keeps its place under it. On a `sheet` of a note laid out in pages, the lines and dots start
 * from its top left corner and stay off its edges, and the rules leave its header and footer, as
 * `drawPaper()` draws a page. Each line and dot is a path of its own rather than a tile of a
 * pattern, which a PDF would hold as a picture blurred at any zoom. An area that would take more
 * than `MAX_PAPER_DOTS` dots gets no paper.
 */
export function createPaperLines(paper: PaperStyle, area: Bounds, sheet?: Sheet): SVGGElement | undefined {
    if (paper === "blank") return undefined;
    const { minX, minY, maxX, maxY } = area;
    const originX = sheet?.x ?? 0;
    const originY = sheet?.y ?? 0;
    const column = PAPER_STEP * ISOMETRIC_COLUMN;
    // The span of the area along `axis` from the origin, `pad` wider, and off the edges of a sheet.
    const span = (axis: "x" | "y", pad = 0): [ number, number ] => {
        const [ origin, low, high, side ] = axis === "x"
            ? [ originX, minX, maxX, sheet?.width ]
            : [ originY, minY, maxY, sheet?.height ];
        const from = low - pad - origin;
        const to = high + pad - origin;
        if (side === undefined) return [ from, to ];
        return [ Math.max(from, PAPER_EDGE_CLEARANCE), Math.min(to, side - PAPER_EDGE_CLEARANCE) ];
    };
    // The world positions along `axis` at `start + k * step` from the origin, within `[ min, max ]`.
    const positions = (axis: "x" | "y", step: number, start = 0, [ min, max ] = span(axis)) => {
        const origin = axis === "x" ? originX : originY;
        const found: number[] = [];
        for (let k = Math.ceil((min - start) / step); start + k * step <= max; k++) found.push(origin + start + k * step);
        return found;
    };
    const d: string[] = [];

    if (paper === "ruled") {
        const [ min, max ] = span("y");
        const rows = sheet
            ? positions("y", PAPER_STEP, RULED_HEADER, [ Math.max(min, RULED_HEADER), Math.min(max, sheet.height - RULED_FOOTER) ])
            : positions("y", PAPER_STEP);
        for (const y of rows) d.push(`M${round(minX)} ${round(y)}H${round(maxX)}`);
    }
    if (paper === "grid") {
        for (const y of positions("y", PAPER_STEP)) d.push(`M${round(minX)} ${round(y)}H${round(maxX)}`);
    }
    if (paper === "grid" || paper === "isometric_grid") {
        for (const x of positions("x", paper === "grid" ? PAPER_STEP : column)) {
            d.push(`M${round(x)} ${round(minY)}V${round(maxY)}`);
        }
    }
    if (paper === "isometric_grid") {
        // The lines `y = c + slope * x` from the origin that cross the area, which its edges cut.
        const [ left, right ] = [ minX - originX, maxX - originX ];
        for (const slope of [ ISOMETRIC_SLOPE, -ISOMETRIC_SLOPE ]) {
            const low = minY - originY - Math.max(slope * left, slope * right);
            const high = maxY - originY - Math.min(slope * left, slope * right);
            for (let k = Math.ceil(low / PAPER_STEP); k * PAPER_STEP <= high; k++) {
                const lineY = (x: number) => originY + k * PAPER_STEP + slope * (x - originX);
                d.push(`M${round(minX)} ${round(lineY(minX))}L${round(maxX)} ${round(lineY(maxX))}`);
            }
        }
    }
    const group = createSvgElement("g", { class: "handwriting-paper" });
    if (paper !== "dots" && paper !== "isometric_dots") {
        group.append(createSvgElement("path", {
            d: d.join(""), fill: "none", stroke: PAPER_COLOR, "stroke-width": 1, opacity: PAPER_LINE_ALPHA
        }));
        return group;
    }

    // The dots, each a circle drawn as two arcs, gathered from a radius beyond the area.
    const r = DOT_DIAMETER / 2;
    let dots = 0;
    const addDots = (stepX: number, stepY: number, startX = 0, startY = 0) => {
        const rows = positions("y", stepY, startY, span("y", sheet ? 0 : r));
        const columns = positions("x", stepX, startX, span("x", sheet ? 0 : r));
        dots += rows.length * columns.length;
        if (dots > MAX_PAPER_DOTS) return;
        for (const x of columns) {
            for (const y of rows) d.push(`M${round(x - r)} ${round(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`);
        }
    };
    if (paper === "isometric_dots") {
        // Every other column starts half a step lower.
        addDots(2 * column, PAPER_STEP);
        addDots(2 * column, PAPER_STEP, column, PAPER_STEP / 2);
    } else {
        addDots(PAPER_STEP, PAPER_STEP);
    }
    if (dots > MAX_PAPER_DOTS) return undefined;
    group.append(createSvgElement("path", { d: d.join(""), fill: PAPER_COLOR, opacity: DOT_ALPHA }));
    return group;
}

function round(value: number) {
    return Math.round(value * 100) / 100;
}

/** Returns a new SVG element of `name` with `attributes`. */
export function createSvgElement<K extends keyof SVGElementTagNameMap>(
    name: K, attributes: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [ key, value ] of Object.entries(attributes)) {
        element.setAttribute(key, String(value));
    }
    return element;
}
