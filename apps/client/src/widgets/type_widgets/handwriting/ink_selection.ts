import { MAX_STROKE_SIZE, MIN_TEXT_BOX_WIDTH } from "@triliumnext/commons/src/lib/handwriting.js";
import { h, render } from "preact";

import { t } from "../../../services/i18n";
import BoxBar, { type BoxBarAction } from "./BoxBar";
import {
    type Bounds, boundsIntersect, clampFontSize, createImage, createStroke, getPiecePoints, getTurnedBounds,
    type InkImage, type InkNoteBox, type InkTextBox, normalizeRotation, type Stroke, turnPoint
} from "./ink_document";
import { getContext } from "./ink_live_stroke";

/** A text box or a note box: an element over the paper, which the surface does not draw. */
export type InkBox = InkTextBox | InkNoteBox;

/** The objects that the select tool picks. */
export type SelectableObject = Stroke | InkImage | InkBox;

/** The corner of the selection that a resize drags. */
export type SelectionHandle = "nw" | "ne" | "sw" | "se";
const HANDLES: SelectionHandle[] = [ "nw", "ne", "sw", "se" ];
/** The handle below the selection that rotates it. */
const ROTATE_HANDLE = "rotate";
/**
 * The handle of a box selected alone that resizes it, placed on the box as it is turned: on the
 * middle of the right side of a text box, which sets its width, and on the bottom right corner of
 * a note box, which sets its width and its height.
 */
const BOX_HANDLE = "box";
/** The smallest note box that its handle leaves, in world units. */
export const MIN_NOTE_BOX_WIDTH = 120;
export const MIN_NOTE_BOX_HEIGHT = 80;
/** The step that a rotation with Shift snaps to, in radians. */
const ROTATION_STEP = Math.PI / 12;

/** The share of a stroke's length, or an image's area, that a lasso encloses to select it. */
export const LASSO_COVERAGE = 0.8;
/** How many points across and down `isImageInLasso()` and `isBoxInLasso()` test on a rectangle. */
const RECTANGLE_SAMPLES = 5;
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

/** The bar over the box of the selection, which `BoxBar` renders. */
const BAR_CLASS = "handwriting-box-bar";

/** A closed path drawn around objects, as flat `x, y` pairs in world units. */
export interface Lasso {
    points: number[];
    bounds: Bounds;
}

/**
 * How a drag changes the selection: each point moves to
 * `origin + rotate(point - origin) * scale + (dx, dy)`, and the width of the ink scales with it.
 */
export interface SelectionTransform {
    originX: number;
    originY: number;
    scale: number;
    /** The rotation around the origin, in radians, clockwise on the screen. */
    rotation: number;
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
    /** The height of `box` as it is laid out, in world units. */
    getBoxHeight(box: InkBox): number;
    /**
     * Called as the handle of a box selected alone is dragged, with the new size of the box, which
     * changes it at once, and `onBoxResizeEnd()` once the drag ends.
     */
    onBoxResize(box: InkBox, size: BoxSize): void;
    onBoxResizeEnd(): void;
    /**
     * Called with the transform of a drag of the selection at each frame, and with `undefined`
     * once the drag ends, for the boxes, which are elements, to follow it.
     */
    onDragTransform(transform: SelectionTransform | undefined): void;
    onSelectionChange(): void;
    /** Called when the buttons of the bar ask for the selection to be duplicated or deleted. */
    onDuplicate(): void;
    onDelete(): void;
    /** Called when the button of the bar asks for the note of the selected note box to be opened. */
    onOpenNote(box: InkNoteBox): void;
    /** Called when the button of the bar asks for the selected text box to be edited. */
    onEditText(box: InkTextBox): void;
    /** Called when the button of the bar asks for the selected image to be cropped. */
    onCrop(image: InkImage): void;
}

/** The size of a box that its handle sets: the width, and for a note box, the height. */
export interface BoxSize {
    width: number;
    height?: number;
}

interface Drag {
    /**
     * The corner that resizes the selection, the handle that rotates it, the handle of a box, or
     * `undefined` for a move.
     */
    handle: SelectionHandle | typeof ROTATE_HANDLE | typeof BOX_HANDLE | undefined;
    /** Where the drag began, in world units. */
    startX: number;
    startY: number;
    /** The bounds of the selection when the drag began. */
    bounds: Bounds;
    transform: SelectionTransform | undefined;
    /** The picture of the selection that the drag moves, made once the selection first moves. */
    canvas: HTMLCanvasElement | undefined;
    /** The box that the handle of a box resizes, as it was when the drag began. */
    box: InkBox | undefined;
}

/**
 * The strokes, images, text boxes and note boxes that the select tool picked, shown as a box with a
 * bar above it, a handle at each corner and one below it, and the lasso that picks them. A drag
 * inside the box or of the bar moves the selection, a drag of a corner resizes it, keeping its
 * proportions, a drag of the handle below rotates it around its middle, and the buttons of the bar
 * duplicate and delete it. A text box or a note box selected alone also has the handle that
 * resizes it on its own (`BOX_HANDLE`), and a note box then has no corners.
 *
 * While a drag moves the selection, the tiles leave its strokes and images out and a picture of
 * them follows the pointer, and `onDragTransform()` moves the boxes. `endDrag()` returns the
 * transform, which the surface applies to the objects.
 */
export default class SelectionLayer {

    readonly strokes = new Set<Stroke>();
    readonly images = new Set<InkImage>();
    readonly texts = new Set<InkTextBox>();
    readonly notes = new Set<InkNoteBox>();
    private bounds: Bounds | undefined;
    private box: HTMLElement;
    private boxHandle: HTMLElement;
    /** The text box or note box that is the whole selection, if one is. */
    private soleBox: InkBox | undefined;
    private barHost = document.createElement("div");
    private lassoElement: SVGSVGElement;
    private lassoPath: SVGPathElement;
    private lassoPoints: number[] | undefined;
    private drag: Drag | undefined;
    /**
     * Where the pointer of the drag is, in world units, and whether a rotation snaps, until the
     * next frame applies it.
     */
    private pendingPoint: { x: number, y: number, snap: boolean } | undefined;
    private dragFrame: number | undefined;

    constructor(private container: HTMLElement, private host: SelectionLayerHost) {
        this.box = document.createElement("div");
        this.box.className = "handwriting-selection-box";
        this.box.hidden = true;
        this.renderBar();
        this.box.append(this.barHost);
        for (const handle of HANDLES) {
            const element = document.createElement("div");
            element.className = "handwriting-selection-handle";
            element.dataset.handle = handle;
            this.box.append(element);
        }
        const rotateHandle = document.createElement("div");
        rotateHandle.className = "handwriting-selection-handle";
        rotateHandle.dataset.handle = ROTATE_HANDLE;
        rotateHandle.title = t("handwriting.rotate_selection");
        this.boxHandle = document.createElement("div");
        this.boxHandle.className = "handwriting-selection-handle";
        this.boxHandle.dataset.handle = BOX_HANDLE;
        this.boxHandle.hidden = true;
        this.box.append(rotateHandle, this.boxHandle);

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
        render(null, this.barHost);
        this.box.remove();
        this.lassoElement.remove();
    }

    get isEmpty() {
        return !this.strokes.size && !this.images.size && !this.texts.size && !this.notes.size;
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
        return this.getSet(object).has(object);
    }

    /** Selects `objects`, and only them. */
    set(objects: Iterable<SelectableObject>) {
        this.strokes.clear();
        this.images.clear();
        this.texts.clear();
        this.notes.clear();
        this.add(objects);
    }

    add(objects: Iterable<SelectableObject>) {
        for (const object of objects) {
            this.getSet(object).add(object);
        }
        this.changed();
    }

    remove(object: SelectableObject) {
        this.getSet(object).delete(object);
        this.changed();
    }

    /** Places the box again around the selection, whose boxes can have changed their height. */
    refresh() {
        if (this.isEmpty || this.drag?.transform) return;
        this.bounds = this.getSelectionBounds();
        this.updateBox();
    }

    clear() {
        if (this.isEmpty) return;
        this.cancelDrag();
        this.set([]);
    }

    /** The selected objects, each kind in drawing order. */
    getObjects() {
        const byOrder = (a: SelectableObject, b: SelectableObject) => a.order - b.order;
        return {
            strokes: [ ...this.strokes ].sort(byOrder),
            images: [ ...this.images ].sort(byOrder),
            texts: [ ...this.texts ].sort(byOrder),
            notes: [ ...this.notes ].sort(byOrder)
        };
    }

    /** The selected text boxes and note boxes, each as tall as it is laid out. */
    getBoxes(): InkBox[] {
        return [ ...this.texts, ...this.notes ];
    }

    private getSet(object: SelectableObject): Set<SelectableObject> {
        if (isImage(object)) return this.images;
        if (isTextBox(object)) return this.texts;
        if (isNoteBox(object)) return this.notes;
        return this.strokes;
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
     * Starts a drag for the pointer of `e` at `x, y` in world units: a resize on a corner, a
     * rotation on the handle below, a resize of a box on its handle, and a move on the bar or
     * inside the box, or anywhere with `force`. Returns `false`, starting nothing, for a pointer
     * elsewhere or an empty selection.
     */
    beginDrag(e: PointerEvent, x: number, y: number, force = false) {
        const { bounds } = this;
        if (!bounds) return false;
        const target = e.target instanceof HTMLElement && this.box.contains(e.target)
            ? e.target
            : undefined;
        const name = target?.dataset.handle;
        const handle = name === ROTATE_HANDLE || (name === BOX_HANDLE && this.soleBox)
            ? name
            : HANDLES.find((corner) => corner === name);
        const isOnBar = !!target?.closest(`.${BAR_CLASS}`);
        const isInside = x >= bounds.minX && x <= bounds.maxX
            && y >= bounds.minY && y <= bounds.maxY;
        if (!force && !handle && !isOnBar && !isInside) return false;
        this.drag = {
            handle, startX: x, startY: y, bounds, transform: undefined, canvas: undefined,
            box: handle === BOX_HANDLE ? this.soleBox : undefined
        };
        return true;
    }

    /** Moves the pointer of the drag to `x, y` in world units; with `snap`, a rotation snaps to 15°. */
    moveDrag(x: number, y: number, snap = false) {
        if (!this.drag) return;
        this.pendingPoint = { x, y, snap };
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
        if (drag.box) this.host.onBoxResizeEnd();
        else this.host.onDragTransform(undefined);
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
        if (drag.box) this.host.onBoxResizeEnd();
        else this.host.onDragTransform(undefined);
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
        const { handle, bounds, startX, startY } = drag;
        if (handle === BOX_HANDLE) {
            if (drag.box) this.host.onBoxResize(drag.box, getBoxSize(drag.box, point.x - startX, point.y - startY));
            return;
        }
        if (handle === ROTATE_HANDLE) {
            drag.transform = getRotateTransform(bounds, startX, startY, point.x, point.y, point.snap);
        } else if (handle) {
            drag.transform = getResizeTransform(bounds, handle, point.x, point.y);
        } else {
            drag.transform = getMoveTransform(point.x - startX, point.y - startY);
        }
        if (!drag.canvas && !isIdentity(drag.transform)) {
            drag.canvas = this.paintDragCanvas(drag.bounds);
            this.host.redrawBounds(drag.bounds);
        }
        this.host.onDragTransform(drag.transform);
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

    /**
     * Places the box, the picture of a drag and the lasso in the current view. A rotation turns
     * the box and the picture around their middle, which is the origin of the rotation.
     */
    updateBox() {
        this.drawLasso();
        const transform = this.drag?.transform;
        const rotation = transform?.rotation ?? 0;
        const bounds = this.bounds && transform && !rotation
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
            element.style.transform = getRotateCss(rotation);
        }
        this.placeBoxHandle(bounds, zoom);
    }

    /** Places the handle of the box that is the whole selection on that box, as it is turned. */
    private placeBoxHandle(bounds: Bounds, zoom: number) {
        const box = this.soleBox;
        this.boxHandle.hidden = !box || !!this.drag?.transform;
        if (!box) return;
        const height = this.host.getBoxHeight(box);
        const [ handleX, handleY ] = turnPoint(
            box.x, box.y, box.rotation, box.x + box.width, box.y + (isTextBox(box) ? height / 2 : height)
        );
        this.boxHandle.classList.toggle("width", isTextBox(box));
        this.boxHandle.style.left = `${(handleX - bounds.minX) * zoom}px`;
        this.boxHandle.style.top = `${(handleY - bounds.minY) * zoom}px`;
    }

    private changed() {
        this.bounds = this.getSelectionBounds();
        const boxes = this.getBoxes();
        this.soleBox = boxes.length === 1 && !this.strokes.size && !this.images.size ? boxes[0] : undefined;
        this.box.classList.toggle("sole-note-box", !!this.soleBox && isNoteBox(this.soleBox));
        const isSoleImage = this.images.size === 1 && !this.strokes.size && !boxes.length;
        this.renderBar(this.soleBox, isSoleImage ? [ ...this.images ][0] : undefined);
        this.updateBox();
        this.host.onSelectionChange();
    }

    private getSelectionBounds() {
        return getBounds([
            ...this.strokes, ...this.images,
            ...this.getBoxes().map((box) => ({ bounds: getTurnedBounds(box, this.host.getBoxHeight(box)) }))
        ]);
    }

    /**
     * Renders the bar, with a button that opens the note of `soleBox`, or edits its text, when
     * that box is the selection, and one that crops `soleImage` when that image is.
     */
    private renderBar(soleBox?: InkBox, soleImage?: InkImage) {
        const actions: BoxBarAction[] = [
            {
                icon: "bx-duplicate",
                title: t("handwriting.duplicate_selection"),
                run: () => this.host.onDuplicate()
            },
            {
                icon: "bx-trash",
                title: t("handwriting.delete_selection"),
                run: () => this.host.onDelete()
            }
        ];
        if (soleBox && isNoteBox(soleBox)) {
            actions.unshift({
                icon: "bx-link-external",
                title: t("handwriting.open_note_box"),
                run: () => this.host.onOpenNote(soleBox)
            });
        } else if (soleBox && isTextBox(soleBox)) {
            actions.unshift({
                icon: "bx-edit",
                title: t("handwriting.edit_text_box"),
                run: () => this.host.onEditText(soleBox)
            });
        } else if (soleImage) {
            actions.unshift({
                icon: "bx-crop",
                title: t("handwriting.crop_image"),
                run: () => this.host.onCrop(soleImage)
            });
        }
        render(h(BoxBar, { actions }), this.barHost);
    }
}

export function isImage(object: SelectableObject): object is InkImage {
    return "url" in object;
}

export function isTextBox(object: SelectableObject): object is InkTextBox {
    return "html" in object;
}

export function isNoteBox(object: SelectableObject): object is InkNoteBox {
    return "noteId" in object;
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
 * across it as rotated, so that a lasso around ink written on a large picture leaves the picture out.
 */
export function isImageInLasso(image: InkImage, lasso: Lasso) {
    if (!boundsIntersect(image.bounds, lasso.bounds)) return false;
    const { x, y, width, height, rotation } = image;
    return isRectangleInLasso(image, lasso, (pointX, pointY) => turnPoint(x + width / 2, y + height / 2, rotation, pointX, pointY));
}

/**
 * Whether the lasso encloses at least `LASSO_COVERAGE` of a box of `height`, turned around its
 * top left corner by its rotation.
 */
export function isBoxInLasso(box: Pick<InkTextBox, "x" | "y" | "width" | "rotation">, height: number, lasso: Lasso) {
    if (!boundsIntersect(getTurnedBounds(box, height), lasso.bounds)) return false;
    return isRectangleInLasso({ ...box, height }, lasso, (x, y) => turnPoint(box.x, box.y, box.rotation, x, y));
}

/**
 * Whether the lasso encloses at least `LASSO_COVERAGE` of a grid of points across a rectangle,
 * each placed by `place`, which turns the rectangle.
 */
function isRectangleInLasso(
    { x, y, width, height }: { x: number, y: number, width: number, height: number }, lasso: Lasso,
    place = (pointX: number, pointY: number): [ number, number ] => [ pointX, pointY ]
) {
    let inside = 0;
    for (let i = 0; i < RECTANGLE_SAMPLES; i++) {
        for (let j = 0; j < RECTANGLE_SAMPLES; j++) {
            const [ sampleX, sampleY ] = place(
                x + (i + 0.5) * width / RECTANGLE_SAMPLES, y + (j + 0.5) * height / RECTANGLE_SAMPLES
            );
            if (isPointInLasso(lasso, sampleX, sampleY)) inside++;
        }
    }
    return inside >= RECTANGLE_SAMPLES * RECTANGLE_SAMPLES * LASSO_COVERAGE;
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
    return { originX: anchorX, originY: anchorY, scale, rotation: 0, dx: 0, dy: 0 };
}

/**
 * Returns the transform that rotates `bounds` around its middle by the angle between where the
 * drag began, `startX, startY`, and the point `x, y`, all in world units. With `snap`, the angle
 * is rounded to a multiple of 15°.
 */
export function getRotateTransform(
    bounds: Bounds, startX: number, startY: number, x: number, y: number, snap: boolean
): SelectionTransform {
    const originX = (bounds.minX + bounds.maxX) / 2;
    const originY = (bounds.minY + bounds.maxY) / 2;
    const turn = Math.atan2(y - originY, x - originX) - Math.atan2(startY - originY, startX - originX);
    let rotation = Math.atan2(Math.sin(turn), Math.cos(turn));
    if (snap) rotation = Math.round(rotation / ROTATION_STEP) * ROTATION_STEP;
    return { originX, originY, scale: 1, rotation, dx: 0, dy: 0 };
}

/** Returns `stroke` changed by `transform`, with the same `id`, its width scaled too. */
export function transformStroke(stroke: Stroke, transform: SelectionTransform): Stroke {
    const points = stroke.points.slice();
    for (let i = 0; i + 1 < points.length; i += 3) {
        [ points[i], points[i + 1] ] = transformPoint(transform, points[i], points[i + 1]);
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

/** Returns `image` moved, scaled and rotated by `transform`, with the same `id`. */
export function transformImage(image: InkImage, transform: SelectionTransform): InkImage {
    const width = image.width * transform.scale;
    const height = image.height * transform.scale;
    const [ middleX, middleY ] = transformPoint(
        transform, image.x + image.width / 2, image.y + image.height / 2
    );
    return createImage({
        ...image, x: middleX - width / 2, y: middleY - height / 2, width, height,
        rotation: (image.rotation ?? 0) + transform.rotation
    });
}

/**
 * Returns `box` moved, scaled and rotated by `transform`, with the same `id`: its top left
 * corner follows the transform and the box turns around it. Its font is scaled from its own size,
 * or from `fontSize`, the size it is shown at, for a box without one.
 */
export function transformTextBox(
    box: InkTextBox, transform: SelectionTransform, fontSize: number | undefined
): InkTextBox {
    const placed = placeBox(box, transform);
    const { scale } = transform;
    if (scale === 1) return placed;
    const shownSize = box.fontSize ?? fontSize;
    return {
        ...placed, width: box.width * scale,
        ...(shownSize !== undefined && { fontSize: clampFontSize(Math.round(shownSize * scale * 100) / 100) })
    };
}

/** Returns `box` moved, scaled and rotated by `transform` as a text box is, with the same `id`. */
export function transformNoteBox(box: InkNoteBox, transform: SelectionTransform): InkNoteBox {
    return { ...placeBox(box, transform), width: box.width * transform.scale, height: box.height * transform.scale };
}

/** Returns `box` with its top left corner moved by `transform`, turned by it as well. */
function placeBox<B extends InkBox>(box: B, transform: SelectionTransform) {
    const [ x, y ] = transformPoint(transform, box.x, box.y);
    const { rotation: _, ...upright } = box;
    const rotation = normalizeRotation((box.rotation ?? 0) + transform.rotation);
    return { ...upright, x, y, ...(rotation !== undefined && { rotation }) };
}

/**
 * Returns the size of `box` once its handle (`BOX_HANDLE`) is dragged by `dx, dy`, in world
 * units: along the sides of the box as it is turned. A text box takes only the width.
 */
export function getBoxSize(box: InkBox, dx: number, dy: number): BoxSize {
    const cos = Math.cos(box.rotation ?? 0);
    const sin = Math.sin(box.rotation ?? 0);
    const along = dx * cos + dy * sin;
    if (isTextBox(box)) return { width: Math.max(MIN_TEXT_BOX_WIDTH, box.width + along) };
    return {
        width: Math.max(MIN_NOTE_BOX_WIDTH, box.width + along),
        height: Math.max(MIN_NOTE_BOX_HEIGHT, box.height - dx * sin + dy * cos)
    };
}

/**
 * Returns the CSS `transform` that shows a box whose top left corner is at `x, y`, in world
 * units, turned by `rotation` around that corner, and changed by `transform` if any.
 */
export function getBoxTransformCss(
    transform: SelectionTransform | undefined, x: number, y: number, rotation: number | undefined
) {
    if (!transform) return getRotateCss(rotation);
    const [ movedX, movedY ] = transformPoint(transform, x, y);
    return [
        `translate(${movedX - x}px, ${movedY - y}px)`, getRotateCss(transform.rotation),
        transform.scale === 1 ? "" : `scale(${transform.scale})`, getRotateCss(rotation)
    ].filter(Boolean).join(" ");
}

/** The CSS `rotate()` of `rotation` radians, to a tenth of a degree, or nothing for none. */
function getRotateCss(rotation: number | undefined) {
    return rotation ? `rotate(${round(rotation * 180 / Math.PI)}deg)` : "";
}

/** Returns the bounds of `bounds` changed by `transform`, around all four of its corners. */
export function transformBounds(bounds: Bounds, transform: SelectionTransform): Bounds {
    const corners = [
        transformPoint(transform, bounds.minX, bounds.minY),
        transformPoint(transform, bounds.maxX, bounds.minY),
        transformPoint(transform, bounds.minX, bounds.maxY),
        transformPoint(transform, bounds.maxX, bounds.maxY)
    ];
    const xs = corners.map(([ x ]) => x);
    const ys = corners.map(([ , y ]) => y);
    return {
        minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys)
    };
}

/** Returns the transform that moves objects by `dx, dy`. */
export function getMoveTransform(dx: number, dy: number): SelectionTransform {
    return { originX: 0, originY: 0, scale: 1, rotation: 0, dx, dy };
}

function transformPoint(
    { originX, originY, scale, rotation, dx, dy }: SelectionTransform, x: number, y: number
): [ number, number ] {
    const offsetX = x - originX;
    const offsetY = y - originY;
    if (!rotation) return [ originX + offsetX * scale + dx, originY + offsetY * scale + dy ];
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    return [
        originX + (offsetX * cos - offsetY * sin) * scale + dx,
        originY + (offsetX * sin + offsetY * cos) * scale + dy
    ];
}

/** The width of ink scaled by `scale`, to two decimals, and within what a document can hold. */
function scaleSize(size: number, scale: number) {
    if (scale === 1) return size;
    return Math.min(MAX_STROKE_SIZE, Math.max(0.01, Math.round(size * scale * 100) / 100));
}

function isIdentity({ scale, rotation, dx, dy }: SelectionTransform) {
    return scale === 1 && rotation === 0 && dx === 0 && dy === 0;
}

function round(value: number) {
    return Math.round(value * 10) / 10;
}
