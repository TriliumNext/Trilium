import { MAX_STROKE_SIZE } from "@triliumnext/commons/src/lib/handwriting.js";

import { t } from "../../../services/i18n";
import {
    type Bounds, boundsIntersect, createImage, createStroke, getPiecePoints, type InkImage, type Stroke
} from "./ink_document";
import { getContext } from "./ink_live_stroke";

/** A stroke or an image, the objects that the select tool picks. */
export type SelectableObject = Stroke | InkImage;

/** The corner of the selection that a resize drags. */
export type SelectionHandle = "nw" | "ne" | "sw" | "se";
const HANDLES: SelectionHandle[] = [ "nw", "ne", "sw", "se" ];

/** The share of a stroke's length, or an image's area, that a lasso encloses to select it. */
export const LASSO_COVERAGE = 0.8;
/** How many points across and down `isImageInLasso()` tests on an image. */
const IMAGE_SAMPLES = 5;
/** The longer side of the smallest selection a resize leaves, in world units. */
export const MIN_SELECTION_SIZE = 24;
/** How far the pointer moves, in CSS pixels, before the lasso takes another point. */
const LASSO_STEP = 3;
/**
 * The most device pixels the picture of a selection being dragged holds, and its longest side.
 * A larger selection is drawn at a lower resolution, which Safari's canvas limits require.
 */
const MAX_DRAG_PIXELS = 8_000_000;
const MAX_DRAG_SIDE = 8192;

/** The bar over the box of the selection, which `TextBoxLayer` gives a text box too. */
const BAR_CLASS = "handwriting-box-bar";

/** A closed path drawn around objects, as flat `x, y` pairs in world units. */
export interface Lasso {
    points: number[];
    bounds: Bounds;
}

/**
 * How a drag changes the selection: each point moves to
 * `origin + (point - origin) * scale + (dx, dy)`, and the width of the ink scales with it.
 */
export interface SelectionTransform {
    originX: number;
    originY: number;
    scale: number;
    dx: number;
    dy: number;
}

export interface SelectionLayerHost {
    /** The zoom, and the position of the world origin in the container, in CSS pixels. */
    getView(): { zoom: number, x: number, y: number };
    /** The device pixels per CSS pixel. */
    getDpr(): number;
    redrawBounds(bounds: Bounds): void;
    /** Draws `strokes` and `images` on `ctx`, which is set to draw in world units. */
    paint(ctx: CanvasRenderingContext2D, strokes: Stroke[], images: InkImage[]): void;
    onSelectionChange(): void;
    /** Called when the buttons of the bar ask for the selection to be duplicated or deleted. */
    onDuplicate(): void;
    onDelete(): void;
}

interface Drag {
    /** The corner that resizes the selection, or `undefined` for a move. */
    handle: SelectionHandle | undefined;
    /** Where the drag began, in world units. */
    startX: number;
    startY: number;
    /** The bounds of the selection when the drag began. */
    bounds: Bounds;
    transform: SelectionTransform | undefined;
    /** The picture of the selection that the drag moves, made once the selection first moves. */
    canvas: HTMLCanvasElement | undefined;
}

/**
 * The strokes and the images that the select tool picked, shown as a box with a bar above it and a
 * handle at each corner, and the lasso that picks them. A drag inside the box or of the bar moves
 * the selection, a drag of a handle resizes it, keeping its proportions, and the buttons of the bar
 * duplicate and delete it.
 *
 * While a drag moves the selection, the tiles leave it out and a picture of it follows the
 * pointer. `endDrag()` returns the transform, which the surface applies to the objects.
 */
export default class SelectionLayer {

    readonly strokes = new Set<Stroke>();
    readonly images = new Set<InkImage>();
    private bounds: Bounds | undefined;
    private box: HTMLElement;
    private lassoElement: SVGSVGElement;
    private lassoPath: SVGPathElement;
    private lassoPoints: number[] | undefined;
    private drag: Drag | undefined;
    /** Where the pointer of the drag is, in world units, until the next frame applies it. */
    private pendingPoint: { x: number, y: number } | undefined;
    private dragFrame: number | undefined;

    constructor(private container: HTMLElement, private host: SelectionLayerHost) {
        this.box = document.createElement("div");
        this.box.className = "handwriting-selection-box";
        this.box.hidden = true;
        this.box.append(this.createBar());
        for (const handle of HANDLES) {
            const element = document.createElement("div");
            element.className = "handwriting-selection-handle";
            element.dataset.handle = handle;
            this.box.append(element);
        }

        this.lassoElement = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        this.lassoElement.classList.add("handwriting-lasso");
        this.lassoElement.setAttribute("hidden", "");
        this.lassoPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        this.lassoElement.append(this.lassoPath);
        container.append(this.lassoElement, this.box);
    }

    destroy() {
        this.clearDragFrame();
        this.drag?.canvas?.remove();
        this.box.remove();
        this.lassoElement.remove();
    }

    get isEmpty() {
        return !this.strokes.size && !this.images.size;
    }

    /** Whether a drag is moving or resizing the selection. */
    get isDragging() {
        return !!this.drag;
    }

    /** Whether the tiles leave `object` out, as a drag shows it on a picture of its own. */
    hides(object: SelectableObject) {
        return !!this.drag?.canvas && this.has(object);
    }

    has(object: SelectableObject) {
        return isImage(object) ? this.images.has(object) : this.strokes.has(object);
    }

    /** Selects `objects`, and only them. */
    set(objects: Iterable<SelectableObject>) {
        this.strokes.clear();
        this.images.clear();
        this.add(objects);
    }

    add(objects: Iterable<SelectableObject>) {
        for (const object of objects) {
            if (isImage(object)) this.images.add(object);
            else this.strokes.add(object);
        }
        this.changed();
    }

    remove(object: SelectableObject) {
        if (isImage(object)) this.images.delete(object);
        else this.strokes.delete(object);
        this.changed();
    }

    clear() {
        if (this.isEmpty) return;
        this.cancelDrag();
        this.set([]);
    }

    /** The selected strokes and images, each in drawing order. */
    getObjects() {
        const byOrder = (a: SelectableObject, b: SelectableObject) => a.order - b.order;
        return {
            strokes: [ ...this.strokes ].sort(byOrder),
            images: [ ...this.images ].sort(byOrder)
        };
    }

    //#region Lasso

    beginLasso(x: number, y: number) {
        this.lassoPoints = [ x, y ];
        this.lassoElement.removeAttribute("hidden");
        this.drawLasso();
    }

    extendLasso(x: number, y: number) {
        const points = this.lassoPoints;
        if (!points) return;
        const step = LASSO_STEP / this.host.getView().zoom;
        if (Math.hypot(x - points[points.length - 2], y - points[points.length - 1]) < step) return;
        points.push(x, y);
        this.drawLasso();
    }

    /** Hides the lasso and returns it, or `undefined` for one too small to enclose anything. */
    endLasso(): Lasso | undefined {
        const points = this.lassoPoints;
        this.cancelLasso();
        if (!points || points.length < 6) return undefined;
        const lasso = createLasso(points);
        const { minX, minY, maxX, maxY } = lasso.bounds;
        const step = LASSO_STEP / this.host.getView().zoom;
        return maxX - minX < step && maxY - minY < step ? undefined : lasso;
    }

    cancelLasso() {
        this.lassoPoints = undefined;
        this.lassoElement.setAttribute("hidden", "");
        this.lassoPath.removeAttribute("d");
    }

    private drawLasso() {
        const points = this.lassoPoints;
        if (!points) return;
        const { zoom, x, y } = this.host.getView();
        const parts: string[] = [];
        for (let i = 0; i + 1 < points.length; i += 2) {
            const pointX = round(points[i] * zoom + x);
            const pointY = round(points[i + 1] * zoom + y);
            parts.push(`${i ? "L" : "M"}${pointX} ${pointY}`);
        }
        this.lassoPath.setAttribute("d", `${parts.join("")}Z`);
    }

    //#endregion

    //#region Drag

    /**
     * Starts a drag for the pointer of `e` at `x, y` in world units: a resize on a handle, and a
     * move on the bar or inside the box, or anywhere with `force`. Returns `false`, starting
     * nothing, for a pointer elsewhere or an empty selection.
     */
    beginDrag(e: PointerEvent, x: number, y: number, force = false) {
        const { bounds } = this;
        if (!bounds) return false;
        const target = e.target instanceof HTMLElement && this.box.contains(e.target)
            ? e.target
            : undefined;
        const handle = HANDLES.find((name) => name === target?.dataset.handle);
        const isOnBar = !!target?.closest(`.${BAR_CLASS}`);
        const isInside = x >= bounds.minX && x <= bounds.maxX
            && y >= bounds.minY && y <= bounds.maxY;
        if (!force && !handle && !isOnBar && !isInside) return false;
        this.drag = {
            handle, startX: x, startY: y, bounds, transform: undefined, canvas: undefined
        };
        return true;
    }

    moveDrag(x: number, y: number) {
        if (!this.drag) return;
        this.pendingPoint = { x, y };
        this.dragFrame ??= requestAnimationFrame(() => {
            this.dragFrame = undefined;
            this.applyDrag();
        });
    }

    /**
     * Ends the drag and removes the picture of the selection. Returns how the drag changed the
     * selection, which the surface applies and draws, or `undefined` for a drag that did not move
     * it, whose objects the tiles draw again where they were.
     */
    endDrag(): SelectionTransform | undefined {
        const { drag } = this;
        if (!drag) return undefined;
        this.applyDrag();
        const { transform, canvas, bounds } = drag;
        this.drag = undefined;
        canvas?.remove();
        this.updateBox();
        if (transform && !isIdentity(transform)) return transform;
        if (canvas) this.host.redrawBounds(bounds);
        return undefined;
    }

    /** Ends the drag, leaving the selection where it was. */
    cancelDrag() {
        const { drag } = this;
        if (!drag) return;
        this.clearDragFrame();
        this.pendingPoint = undefined;
        this.drag = undefined;
        if (drag.canvas) {
            drag.canvas.remove();
            this.host.redrawBounds(drag.bounds);
        }
        this.updateBox();
    }

    private applyDrag() {
        this.clearDragFrame();
        const { drag, pendingPoint: point } = this;
        this.pendingPoint = undefined;
        if (!drag || !point) return;
        drag.transform = drag.handle
            ? getResizeTransform(drag.bounds, drag.handle, point.x, point.y)
            : getMoveTransform(point.x - drag.startX, point.y - drag.startY);
        if (!drag.canvas && !isIdentity(drag.transform)) {
            drag.canvas = this.paintDragCanvas(drag.bounds);
            this.host.redrawBounds(drag.bounds);
        }
        this.updateBox();
    }

    /** Draws the selection on a canvas over the tiles, which `updateBox()` places. */
    private paintDragCanvas(bounds: Bounds) {
        const canvas = document.createElement("canvas");
        canvas.className = "handwriting-selection-picture";
        const scale = this.host.getView().zoom * this.host.getDpr();
        const width = (bounds.maxX - bounds.minX) * scale;
        const height = (bounds.maxY - bounds.minY) * scale;
        const resolution = Math.min(
            1,
            Math.sqrt(MAX_DRAG_PIXELS / (width * height)),
            MAX_DRAG_SIDE / Math.max(width, height)
        );
        canvas.width = Math.max(1, Math.ceil(width * resolution));
        canvas.height = Math.max(1, Math.ceil(height * resolution));
        const ctx = getContext(canvas);
        const pixels = scale * resolution;
        ctx.setTransform(pixels, 0, 0, pixels, -bounds.minX * pixels, -bounds.minY * pixels);
        const { strokes, images } = this.getObjects();
        this.host.paint(ctx, strokes, images);
        this.box.before(canvas);
        return canvas;
    }

    private clearDragFrame() {
        if (this.dragFrame !== undefined) cancelAnimationFrame(this.dragFrame);
        this.dragFrame = undefined;
    }

    //#endregion

    /** Places the box, the picture of a drag and the lasso in the current view. */
    updateBox() {
        this.drawLasso();
        const transform = this.drag?.transform;
        const bounds = this.bounds && transform
            ? transformBounds(this.bounds, transform)
            : this.bounds;
        this.box.hidden = !bounds;
        if (!bounds) return;
        const { zoom, x, y } = this.host.getView();
        for (const element of [ this.box, this.drag?.canvas ]) {
            if (!element) continue;
            element.style.left = `${bounds.minX * zoom + x}px`;
            element.style.top = `${bounds.minY * zoom + y}px`;
            element.style.width = `${(bounds.maxX - bounds.minX) * zoom}px`;
            element.style.height = `${(bounds.maxY - bounds.minY) * zoom}px`;
        }
    }

    private changed() {
        this.bounds = getBounds([ ...this.strokes, ...this.images ]);
        this.updateBox();
        this.host.onSelectionChange();
    }

    private createBar() {
        const bar = document.createElement("div");
        bar.className = BAR_CLASS;
        const grip = document.createElement("span");
        grip.className = "bx bx-move";
        bar.append(grip);
        const buttons = [
            {
                icon: "bx-duplicate",
                title: t("handwriting.duplicate_selection"),
                action: () => this.host.onDuplicate()
            },
            {
                icon: "bx-trash",
                title: t("handwriting.delete_selection"),
                action: () => this.host.onDelete()
            }
        ];
        for (const { icon, title, action } of buttons) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = `bx ${icon}`;
            button.title = title;
            // iOS sends no `click` after the surface cancels a `touchstart`, so a press acts on
            // `pointerup`, and `click` only for the keyboard. A press is not the start of a drag.
            let pressedBy: number | undefined;
            button.addEventListener("pointerdown", (e) => {
                e.stopPropagation();
                pressedBy = e.pointerId;
            });
            button.addEventListener("pointerup", (e) => {
                if (e.pointerId !== pressedBy) return;
                pressedBy = undefined;
                action();
            });
            button.addEventListener("pointercancel", () => {
                pressedBy = undefined;
            });
            button.addEventListener("click", (e) => {
                if (e.detail === 0) action();
            });
            bar.append(button);
        }
        return bar;
    }
}

export function isImage(object: SelectableObject): object is InkImage {
    return "url" in object;
}

/** Returns the lasso through `points`, flat `x, y` pairs in world units, closed at its end. */
export function createLasso(points: number[]): Lasso {
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (let i = 0; i + 1 < points.length; i += 2) {
        bounds.minX = Math.min(bounds.minX, points[i]);
        bounds.maxX = Math.max(bounds.maxX, points[i]);
        bounds.minY = Math.min(bounds.minY, points[i + 1]);
        bounds.maxY = Math.max(bounds.maxY, points[i + 1]);
    }
    return { points, bounds };
}

/**
 * Whether the lasso encloses a point, by the non-zero winding rule: a loop drawn twice around a
 * point encloses it once, and a point inside a figure eight lies inside either half.
 */
export function isPointInLasso({ points, bounds }: Lasso, x: number, y: number) {
    if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) return false;
    let winding = 0;
    for (let i = 0; i + 1 < points.length; i += 2) {
        const ax = points[i];
        const ay = points[i + 1];
        const next = i + 2 < points.length ? i + 2 : 0;
        const bx = points[next];
        const by = points[next + 1];
        const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
        if (ay <= y) {
            if (by > y && side > 0) winding++;
        } else if (by <= y && side < 0) {
            winding--;
        }
    }
    return winding !== 0;
}

/**
 * Whether the lasso encloses at least `LASSO_COVERAGE` of the length of the stroke, measured on
 * the midpoints of its segments, so that a tail or a dot of another line that crosses the lasso
 * does not keep a word from being selected. A stroke of a single point needs that point inside.
 */
export function isStrokeInLasso(stroke: Stroke, lasso: Lasso) {
    if (!boundsIntersect(stroke.bounds, lasso.bounds)) return false;
    let total = 0;
    let inside = 0;
    for (const points of getPiecePoints(stroke)) {
        for (let i = 0; i + 5 < points.length; i += 3) {
            const length = Math.hypot(points[i + 3] - points[i], points[i + 4] - points[i + 1]);
            if (!length) continue;
            total += length;
            const middleX = (points[i] + points[i + 3]) / 2;
            const middleY = (points[i + 1] + points[i + 4]) / 2;
            if (isPointInLasso(lasso, middleX, middleY)) inside += length;
        }
    }
    if (!total) return isPointInLasso(lasso, stroke.points[0], stroke.points[1]);
    return inside >= total * LASSO_COVERAGE;
}

/**
 * Whether the lasso encloses at least `LASSO_COVERAGE` of an image, measured on a grid of points
 * across it, so that a lasso around ink written on a large picture leaves the picture out.
 */
export function isImageInLasso({ x, y, width, height, bounds }: InkImage, lasso: Lasso) {
    if (!boundsIntersect(bounds, lasso.bounds)) return false;
    let inside = 0;
    for (let i = 0; i < IMAGE_SAMPLES; i++) {
        for (let j = 0; j < IMAGE_SAMPLES; j++) {
            const sampleX = x + (i + 0.5) * width / IMAGE_SAMPLES;
            const sampleY = y + (j + 0.5) * height / IMAGE_SAMPLES;
            if (isPointInLasso(lasso, sampleX, sampleY)) inside++;
        }
    }
    return inside >= IMAGE_SAMPLES * IMAGE_SAMPLES * LASSO_COVERAGE;
}

/** The bounds of all of `objects`, or `undefined` for none. */
export function getBounds(objects: Iterable<{ bounds: Bounds }>): Bounds | undefined {
    let result: Bounds | undefined;
    for (const { bounds } of objects) {
        result = result
            ? {
                minX: Math.min(result.minX, bounds.minX),
                minY: Math.min(result.minY, bounds.minY),
                maxX: Math.max(result.maxX, bounds.maxX),
                maxY: Math.max(result.maxY, bounds.maxY)
            }
            : { ...bounds };
    }
    return result;
}

/**
 * Returns the transform that resizes `bounds` by dragging its `handle` corner to a point, in world
 * units. The opposite corner stays in place and the proportions are kept: the corner follows the
 * point along the diagonal, so that a selection much wider than tall does not grow with a small
 * move across it. The longer side keeps at least `MIN_SELECTION_SIZE`.
 */
export function getResizeTransform(
    bounds: Bounds, handle: SelectionHandle, x: number, y: number
): SelectionTransform {
    const isWest = handle.endsWith("w");
    const isNorth = handle.startsWith("n");
    const anchorX = isWest ? bounds.maxX : bounds.minX;
    const anchorY = isNorth ? bounds.maxY : bounds.minY;
    const diagonalX = (isWest ? bounds.minX : bounds.maxX) - anchorX;
    const diagonalY = (isNorth ? bounds.minY : bounds.maxY) - anchorY;
    const lengthSquared = diagonalX * diagonalX + diagonalY * diagonalY;
    const longest = Math.max(Math.abs(diagonalX), Math.abs(diagonalY));
    const smallest = longest ? Math.min(1, MIN_SELECTION_SIZE / longest) : 1;
    const projected = lengthSquared
        ? ((x - anchorX) * diagonalX + (y - anchorY) * diagonalY) / lengthSquared
        : 1;
    const scale = Math.max(smallest, projected);
    return { originX: anchorX, originY: anchorY, scale, dx: 0, dy: 0 };
}

/** Returns `stroke` moved and scaled by `transform`, with the same `id`, its width scaled too. */
export function transformStroke(stroke: Stroke, transform: SelectionTransform): Stroke {
    const points = stroke.points.slice();
    for (let i = 0; i + 1 < points.length; i += 3) {
        points[i] = transformX(transform, points[i]);
        points[i + 1] = transformY(transform, points[i + 1]);
    }
    return recreateStroke(stroke, { points, size: scaleSize(stroke.size, transform.scale) });
}

/** Returns `stroke` with `changes`, keeping its `id` and its place in the drawing order. */
export function recreateStroke(
    stroke: Stroke, changes: Partial<Pick<Stroke, "points" | "size" | "color">>
): Stroke {
    const {
        id, at, order, extra, tool, color, size, simulatePressure, sensitivity, pieces, points
    } = stroke;
    return createStroke({
        id, at, order, extra, tool, color, size, simulatePressure, sensitivity, pieces, points, ...changes
    });
}

/** Returns `image` moved and scaled by `transform`, with the same `id`. */
export function transformImage(image: InkImage, transform: SelectionTransform): InkImage {
    return createImage({
        ...image,
        x: transformX(transform, image.x),
        y: transformY(transform, image.y),
        width: image.width * transform.scale,
        height: image.height * transform.scale
    });
}

export function transformBounds(bounds: Bounds, transform: SelectionTransform): Bounds {
    return {
        minX: transformX(transform, bounds.minX),
        minY: transformY(transform, bounds.minY),
        maxX: transformX(transform, bounds.maxX),
        maxY: transformY(transform, bounds.maxY)
    };
}

/** Returns the transform that moves objects by `dx, dy`. */
export function getMoveTransform(dx: number, dy: number): SelectionTransform {
    return { originX: 0, originY: 0, scale: 1, dx, dy };
}

function transformX({ originX, scale, dx }: SelectionTransform, x: number) {
    return originX + (x - originX) * scale + dx;
}

function transformY({ originY, scale, dy }: SelectionTransform, y: number) {
    return originY + (y - originY) * scale + dy;
}

/** The width of ink scaled by `scale`, to two decimals, and within what a document can hold. */
function scaleSize(size: number, scale: number) {
    if (scale === 1) return size;
    return Math.min(MAX_STROKE_SIZE, Math.max(0.01, Math.round(size * scale * 100) / 100));
}

function isIdentity({ scale, dx, dy }: SelectionTransform) {
    return scale === 1 && dx === 0 && dy === 0;
}

function round(value: number) {
    return Math.round(value * 10) / 10;
}
