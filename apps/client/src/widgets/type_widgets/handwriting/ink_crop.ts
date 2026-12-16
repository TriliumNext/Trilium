import { h, render } from "preact";

import { t } from "../../../services/i18n";
import BoxBar from "./BoxBar";
import { createImage, getUncroppedRect, type InkImage, turnPoint } from "./ink_document";
import type { Picture } from "./ink_images";
import { getPictureSize } from "./ink_images";
import { getContext } from "./ink_live_stroke";

/** The handle of the crop that a drag moves: a side, or a corner, which moves two sides. */
export type CropHandle = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";
const CROP_HANDLES: CropHandle[] = [ "n", "s", "e", "w", "nw", "ne", "sw", "se" ];

/** The shortest side of a crop, in world units. */
export const MIN_CROP_SIZE = 10;
/** The longest side of the copies of the picture that the crop shows, in pixels. */
const MAX_PICTURE_SIDE = 2048;
/** How far a side of the crop moves, in world units, before the crop counts as changed. */
const CHANGE_TOLERANCE = 0.01;

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * The whole picture of an image and the part of it shown, in the frame of the image as it was when
 * the crop began: world units turned back by its rotation around its middle, so that both are
 * upright and the part shown is the `x, y, width, height` of that image.
 */
export interface CropFrame {
    whole: Rect;
    shown: Rect;
}

export interface CropLayerHost {
    /** The zoom, and the position of the world origin in the container, in CSS pixels. */
    getView(): { zoom: number, x: number, y: number };
    /** Called when the buttons of the bar ask for the crop to be kept. */
    onDone(): void;
}

/**
 * The crop of an image being edited: the whole picture faded, the part shown at full strength in
 * a frame with a handle on each side and corner, and a bar with the buttons that keep the crop or
 * show the whole picture again. A drag of a handle moves the sides of the crop, and a drag inside
 * it slides the picture under it. `getImage()` returns the image as cropped.
 *
 * Every element is placed upright in the frame of the image, then turned around its middle by its
 * rotation, except the bar, which stays level above the crop.
 */
export default class CropLayer {

    private frame: CropFrame;
    private whole: HTMLCanvasElement;
    private shownFrame = document.createElement("div");
    private shown: HTMLCanvasElement;
    private handles = document.createElement("div");
    private barBox = document.createElement("div");
    private barHost = document.createElement("div");
    private drag: { handle: CropHandle | undefined, startX: number, startY: number, frame: CropFrame } | undefined;

    constructor(container: HTMLElement, private image: InkImage, picture: Picture, private host: CropLayerHost) {
        this.frame = getCropFrame(image);
        this.whole = copyPicture(picture);
        this.whole.className = "handwriting-crop-whole";
        this.shown = copyPicture(this.whole);
        this.shownFrame.className = "handwriting-crop-shown";
        this.shownFrame.append(this.shown);
        this.handles.className = "handwriting-crop-handles";
        for (const handle of CROP_HANDLES) {
            const element = document.createElement("div");
            element.className = "handwriting-selection-handle";
            element.dataset.cropHandle = handle;
            this.handles.append(element);
        }
        this.barBox.className = "handwriting-crop-box";
        this.barBox.append(this.barHost);
        render(h(BoxBar, {
            grip: false,
            actions: [
                { icon: "bx-check", title: t("handwriting.finish_crop"), run: () => this.host.onDone() },
                { icon: "bx-reset", title: t("handwriting.reset_crop"), run: () => this.reset() }
            ]
        }), this.barHost);
        container.append(this.whole, this.shownFrame, this.handles, this.barBox);
        this.place();
    }

    destroy() {
        render(null, this.barHost);
        for (const element of [ this.whole, this.shownFrame, this.handles, this.barBox ]) element.remove();
    }

    /** The image as cropped so far, with the `id` of the image the crop began with. */
    getImage() {
        return applyCropFrame(this.image, this.frame);
    }

    /** Whether the crop shows another part of the picture than when it began. */
    isChanged() {
        const { whole, shown } = getCropFrame(this.image);
        const before = [ shown.x - whole.x, shown.y - whole.y, shown.width, shown.height ];
        const after = [
            this.frame.shown.x - this.frame.whole.x, this.frame.shown.y - this.frame.whole.y,
            this.frame.shown.width, this.frame.shown.height
        ];
        return before.some((value, index) => Math.abs(value - after[index]) > CHANGE_TOLERANCE);
    }

    /** Shows the whole picture. */
    reset() {
        this.frame = { whole: this.frame.whole, shown: { ...this.frame.whole } };
        this.place();
    }

    /**
     * Starts a drag for the pointer of `e` at `x, y` in world units: of the sides on a handle, or
     * of the picture inside the crop. Returns `false`, starting nothing, for a pointer elsewhere.
     */
    beginDrag(e: PointerEvent, x: number, y: number) {
        const target = e.target instanceof HTMLElement && this.handles.contains(e.target) ? e.target : undefined;
        const handle = CROP_HANDLES.find((name) => name === target?.dataset.cropHandle);
        const [ localX, localY ] = this.toLocal(x, y);
        const { shown } = this.frame;
        const isInside = localX >= shown.x && localX <= shown.x + shown.width
            && localY >= shown.y && localY <= shown.y + shown.height;
        if (!handle && !isInside) return false;
        this.drag = { handle, startX: localX, startY: localY, frame: this.frame };
        return true;
    }

    /** Moves the pointer of the drag to `x, y` in world units. */
    moveDrag(x: number, y: number) {
        const { drag } = this;
        if (!drag) return;
        const [ localX, localY ] = this.toLocal(x, y);
        const dx = localX - drag.startX;
        const dy = localY - drag.startY;
        this.frame = drag.handle ? moveCropEdges(drag.frame, drag.handle, dx, dy) : slideCrop(drag.frame, dx, dy);
        this.place();
    }

    endDrag() {
        this.drag = undefined;
    }

    /** Places the elements in the current view. */
    place() {
        const { zoom, x: originX, y: originY } = this.host.getView();
        const { whole, shown } = this.frame;
        const { x, y, width, height, rotation } = this.image;
        const pivotX = x + width / 2;
        const pivotY = y + height / 2;
        const placeTurned = (element: HTMLElement, rect: Rect) => {
            placeElement(element, rect, zoom, originX, originY);
            element.style.transformOrigin = `${(pivotX - rect.x) * zoom}px ${(pivotY - rect.y) * zoom}px`;
            element.style.transform = rotation ? `rotate(${rotation}rad)` : "";
        };
        placeTurned(this.whole, whole);
        placeTurned(this.shownFrame, shown);
        placeTurned(this.handles, shown);
        placeElement(this.shown, { ...whole, x: whole.x - shown.x, y: whole.y - shown.y }, zoom, 0, 0);

        const corners = [ [ shown.x, shown.y ], [ shown.x + shown.width, shown.y ],
            [ shown.x, shown.y + shown.height ], [ shown.x + shown.width, shown.y + shown.height ] ]
            .map(([ cornerX, cornerY ]) => turnPoint(pivotX, pivotY, rotation, cornerX, cornerY));
        const minX = Math.min(...corners.map(([ cornerX ]) => cornerX));
        const minY = Math.min(...corners.map(([ , cornerY ]) => cornerY));
        const maxX = Math.max(...corners.map(([ cornerX ]) => cornerX));
        placeElement(this.barBox, { x: minX, y: minY, width: maxX - minX, height: 0 }, zoom, originX, originY);
    }

    /** The point `x, y` in world units in the frame of the image. */
    private toLocal(x: number, y: number) {
        const { image } = this;
        return turnPoint(image.x + image.width / 2, image.y + image.height / 2, -(image.rotation ?? 0), x, y);
    }
}

/** Returns the whole picture of `image` and the part of it shown, in the frame of `image`. */
export function getCropFrame(image: InkImage): CropFrame {
    const { x, y, width, height } = image;
    return { whole: getUncroppedRect(image), shown: { x, y, width, height } };
}

/**
 * Returns `frame` with the sides that `handle` names moved by `dx, dy` in the frame of the image,
 * each kept inside the whole picture and at least `MIN_CROP_SIZE` from the side across from it.
 */
export function moveCropEdges(frame: CropFrame, handle: CropHandle, dx: number, dy: number): CropFrame {
    const { whole, shown } = frame;
    let left = shown.x;
    let top = shown.y;
    let right = shown.x + shown.width;
    let bottom = shown.y + shown.height;
    if (handle.includes("w")) left = Math.max(whole.x, Math.min(left + dx, right - MIN_CROP_SIZE));
    if (handle.includes("e")) right = Math.min(whole.x + whole.width, Math.max(right + dx, left + MIN_CROP_SIZE));
    if (handle.includes("n")) top = Math.max(whole.y, Math.min(top + dy, bottom - MIN_CROP_SIZE));
    if (handle.includes("s")) bottom = Math.min(whole.y + whole.height, Math.max(bottom + dy, top + MIN_CROP_SIZE));
    return { whole, shown: { x: left, y: top, width: right - left, height: bottom - top } };
}

/**
 * Returns `frame` with the whole picture moved by `dx, dy` in the frame of the image, as far as it
 * still covers the part shown, which stays where it is.
 */
export function slideCrop({ whole, shown }: CropFrame, dx: number, dy: number): CropFrame {
    const x = Math.min(shown.x, Math.max(shown.x + shown.width - whole.width, whole.x + dx));
    const y = Math.min(shown.y, Math.max(shown.y + shown.height - whole.height, whole.y + dy));
    return { whole: { ...whole, x, y }, shown };
}

/**
 * Returns `image` cropped to `frame`, which is in the frame of `image`: the part shown placed where
 * it is on the screen, turned as `image` is, with the same `id`.
 */
export function applyCropFrame(image: InkImage, { whole, shown }: CropFrame): InkImage {
    const [ middleX, middleY ] = turnPoint(
        image.x + image.width / 2, image.y + image.height / 2, image.rotation,
        shown.x + shown.width / 2, shown.y + shown.height / 2
    );
    return createImage({
        ...image,
        x: middleX - shown.width / 2,
        y: middleY - shown.height / 2,
        width: shown.width,
        height: shown.height,
        crop: {
            x: (shown.x - whole.x) / whole.width,
            y: (shown.y - whole.y) / whole.height,
            width: shown.width / whole.width,
            height: shown.height / whole.height
        }
    });
}

/** Places `element` over `rect` in world units, for the view of `zoom` with the world origin at `originX, originY`. */
function placeElement(element: HTMLElement, rect: Rect, zoom: number, originX: number, originY: number) {
    element.style.left = `${rect.x * zoom + originX}px`;
    element.style.top = `${rect.y * zoom + originY}px`;
    element.style.width = `${rect.width * zoom}px`;
    element.style.height = `${rect.height * zoom}px`;
}

/** Returns a canvas holding `picture`, at most `MAX_PICTURE_SIDE` pixels on its longer side. */
function copyPicture(picture: Picture) {
    const [ width, height ] = getPictureSize(picture);
    const scale = Math.min(1, MAX_PICTURE_SIDE / Math.max(width, height, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    getContext(canvas).drawImage(picture, 0, 0, canvas.width, canvas.height);
    return canvas;
}
