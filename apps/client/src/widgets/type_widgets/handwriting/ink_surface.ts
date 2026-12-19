import { adaptInkColor, PAGE_GAP, PAGE_HEIGHT, PAGE_WIDTH } from "@triliumnext/commons/src/lib/handwriting.js";

import { isIOS } from "../../../services/utils";
import {
    applyStrokePaint, AUTO_COLOR, type Bounds, boundsIntersect, createImage, createObjectId,
    createStroke, DEFAULT_PRESSURE_SENSITIVITY, getPdfUrls, getStrokePaint, getStrokePath,
    getTurnedBounds, type InkDocument, type InkImage, type InkLayout, type InkNoteBox,
    type InkTextBox, type InkTool, type InkView, MAX_SHEETS, NORMAL_PAINT,
    type OpaqueObject, PageLayout, type PaperStyle, parseInkDocument, type SheetSpec,
    serializeInkDocument, serializeStroke, splitStroke, type Stroke, strokeHitsSegment, StrokeIndex
} from "./ink_document";
import CropLayer from "./ink_crop";
import ImageLayer, { type Picture, placeImage } from "./ink_images";
import PdfLayer, { type PdfPages } from "./ink_pdf";
import LiveStroke, { getContext } from "./ink_live_stroke";
import type { MeasuredTextBox } from "./ink_text";
import { DESK_ALPHA, drawPaper, type PaperScene } from "./ink_paper";
import SelectionLayer, {
    getBounds, getMoveTransform, type InkBox, isBoxInLasso, isImage, isImageInLasso, isNoteBox, isStrokeInLasso,
    isTextBox, type Lasso, recreateStroke, type SelectableObject, type SelectionTransform, transformImage,
    transformNoteBox, transformStroke, transformTextBox
} from "./ink_selection";
import InkThumbnail from "./ink_thumbnail";
import TileLayer from "./ink_tiles";

export type SurfaceTool = InkTool | "eraser" | "select" | "insertSpace" | "pan";

/** Whether the eraser removes each stroke it touches whole, or only the parts of strokes it covers. */
export const ERASER_MODES = [ "stroke", "partial" ] as const;
export type EraserMode = (typeof ERASER_MODES)[number];

export interface InkSurfaceState {
    zoom: number;
    paper: PaperStyle;
    /** Whether the note is drawn in light colors in a dark theme too. */
    lightPaper: boolean;
    layout: InkLayout;
    canUndo: boolean;
    canRedo: boolean;
    /** Whether a button of the pen makes it erase, whatever the tool. */
    penErasing: boolean;
    /** The index of the page that fills most of the view, counted from zero. */
    page: number;
    pageCount: number;
    /** Whether the select tool has picked objects. */
    hasSelection: boolean;
    /** Whether the crop of an image is being edited. */
    isCropping: boolean;
    /** The look of the selected strokes, if any, for the rail that changes it. */
    selectionStyle: SelectionStyle | undefined;
    /** Whether the note has a PDF as its paper. */
    pdfs: string[];
}

/**
 * The look of the selected strokes: the highlighter when all are, the color they share, if any, and
 * the thickness of the first, as the rail of their tool shows it.
 */
export interface SelectionStyle {
    tool: InkTool;
    color: string | undefined;
    size: number;
}

interface InkSurfaceOptions {
    /** Called after the strokes, the images or the paper change through the surface, not after `load()`. */
    onChange(): void;
    /**
     * Called when a stroke or an erase starts, before it changes anything, and then every
     * `GESTURE_INTERVAL` ms until it ends, the pointer moving or not.
     */
    onGesture(): void;
    onStateChange(state: InkSurfaceState): void;
    /** Called when a gesture starts or ends. */
    onModeChange?(mode: SurfaceMode): void;
    /** Called when a hold makes a line or another shape of the stroke being drawn, before it ends. */
    onShape?(): void;
    /** Loads the picture of an image of the note. Without it, images show as empty rectangles. */
    loadImage?(url: string): Promise<Picture | undefined>;
    /** Called after a pan, a zoom or a resize moves the paper in the container. */
    onViewChange?(): void;
    /** Opens a PDF of the note. Without it, the sheets stay empty. */
    openPdf?(url: string): Promise<PdfPages | undefined>;
    /** Returns the text of `boxes` as it is laid out, for the thumbnail. Without it, the thumbnail shows none. */
    measureTexts?(boxes: InkTextBox[]): MeasuredTextBox[];
    /**
     * Returns the height of `box` and the font size of its text as it is laid out, in world units,
     * or `undefined` for a box not shown. Without it, a box is as tall as its top edge.
     */
    getTextBoxLayout?(box: InkTextBox): TextBoxLayout | undefined;
    /** Called after the surface changes the text boxes or the note boxes, as an undo does. */
    onBoxesChange?(): void;
    /**
     * Called with the transform of a drag of a selection that holds `boxes` at each frame, and
     * with `undefined` once the drag ends, for the boxes to follow it.
     */
    onBoxDrag?(boxes: InkBox[], transform: SelectionTransform | undefined): void;
    /** Opens the note that a note box shows, from the bar of the selection. */
    openNote?(noteId: string): void;
    /** Opens the editor of the text box `id`, from the bar of the selection. */
    openTextBox?(id: string): void;
}

/** A part of the paper that a box covers, turned around its top left corner by `rotation`. */
export type InkOverlayArea = Pick<InkNoteBox, "x" | "y" | "width" | "height" | "rotation">;

/** A text box as it is laid out, in world units. */
export interface TextBoxLayout {
    height: number;
    fontSize: number | undefined;
}

interface HistoryEntry {
    added: Stroke[];
    removed: Stroke[];
    addedImages?: InkImage[];
    removedImages?: InkImage[];
    addedBoxes?: InkBox[];
    removedBoxes?: InkBox[];
}

/** A finger on the screen: where it is, where and when it landed, and whether it left the slop. */
interface TouchPoint {
    x: number;
    y: number;
    downAt: number;
    downX: number;
    downY: number;
    moved: boolean;
}

export interface InkStats {
    strokes: number;
    /** How many tile canvases hold the finished content. */
    tiles: number;
    /** The size of the surface, in device pixels. */
    width: number;
    height: number;
    dpr: number;
    /** The mean time to draw a frame of the stroke in progress, in ms, if one was drawn. */
    strokeDrawTime: number | undefined;
}

/** What the pointer does on the surface, or `idle` between gestures. */
export type SurfaceMode = "idle" | "draw" | "erase" | "lasso" | "transform" | "crop" | "pan" | "pinch";
type Mode = SurfaceMode;

/** The look of the stroke the pen draws next, at the current zoom. */
export interface PenStyle {
    /** The drawn color, as the theme shows it. */
    color: string;
    /** In CSS pixels. */
    width: number;
    highlighter: boolean;
    /** Whether the width follows the pressure. */
    pressure: boolean;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const ERASER_RADIUS = 8;
/** How far from a stroke, in CSS pixels, a tap of the select tool picks it. */
const HIT_RADIUS = 6;
/** How far a duplicate, or a copy pasted beside its original, lies from it, in world units. */
const COPY_OFFSET = 24;
/** How much wider than the pen at the same thickness the highlighter draws. */
export const HIGHLIGHTER_WIDTH_FACTOR = 5;
/** The bit of `PointerEvent.buttons` that a pen sets while its eraser end touches the screen. */
const PEN_ERASER_BUTTON = 32;
/** The bit of `PointerEvent.buttons` of the barrel button of a pen, which erases while held. */
const PEN_BARREL_BUTTON = 2;
/** The bit of `PointerEvent.buttons` of a pen's button mapped to the middle button, which pans. */
const PEN_MIDDLE_BUTTON = 4;
/** How long two fingers can rest on the screen for a tap that undoes, in ms. */
const TWO_FINGER_TAP_TIME = 300;
/** How long after a tap of the select tool on an image a second one starts to edit its crop, in ms. */
const DOUBLE_TAP_TIME = 400;
/** How far a press moves, in CSS pixels, before it is no longer a tap. */
const TAP_SLOP = 6;
/**
 * How far a finger moves, in CSS pixels, before it pans, and before two fingers no longer count
 * as a tap.
 */
const TOUCH_SLOP = 10;
/**
 * How far a pen or a mouse moves, in CSS pixels, before it pans. A pen moves this far as it taps
 * and lifts, which with the text tool would pan the view under the box being placed.
 */
const PEN_SLOP = 16;
/** How much the distance between two fingers changes, in CSS pixels, before they zoom. */
const PINCH_ZOOM_SLOP = 24;
/** How long after the last event of a pen, hovering or not, a new touch counts as a palm, in ms. */
export const PEN_NEAR_TIME = 500;
/** How long after the first finger lands a palm that moved the view puts it back, in ms. */
const PALM_REVERT_TIME = 1000;
/** How often a stroke or an erase in progress calls `onGesture()`, in ms. */
const GESTURE_INTERVAL = 250;
/** How many loaded strokes `warmSerialization()` encodes per task. */
const WARM_BATCH = 2000;
/** How long after the last zoom step the strokes are drawn again at the new scale, in ms. */
const ZOOM_SETTLE_DELAY = 150;
/** The longest side of a canvas that shows the ink over a box, in pixels. */
const MAX_OVERLAY_SIDE = 4096;
/**
 * How often a zoom in progress calls `onStateChange()`, in ms. Each call renders the toolbar and
 * sets a cursor of the new size on the surface.
 */
const ZOOM_REPORT_INTERVAL = 100;
/** The room left around the content when the view fits it, in CSS pixels. */
const FIT_MARGIN = 32;
/** The largest zoom at which the view fits the width of the content. */
const MAX_FIT_WIDTH_ZOOM = 2;

/**
 * A canvas for handwriting. Finished strokes live on the tiles of a `TileLayer` and the stroke
 * being drawn on the canvases of a `LiveStroke` above it. Panning and zooming move the tiles
 * without painting them again.
 */
export default class InkSurface {

    color = AUTO_COLOR;
    size = 3;
    /** The pressure sensitivity of the pen strokes drawn from now on, from 0 to 100. */
    sensitivity = DEFAULT_PRESSURE_SENSITIVITY;
    eraserMode: EraserMode = "stroke";
    /** Whether one finger draws. Otherwise fingers only pan and zoom, and only a pen or a mouse draws. */
    fingerDrawing = false;
    /** Whether a short tap with two fingers undoes. */
    twoFingerUndo = true;
    /** Whether a pen or a mouse pans instead of drawing, as while the space bar is held. */
    spacePanning = false;

    private tiles: TileLayer;
    /** The size of the container, in device pixels. */
    private viewWidth = 0;
    private viewHeight = 0;
    private liveStroke: LiveStroke;
    /**
     * The outline of the eraser while a pen or a finger erases. Windows hides the cursor of a pen
     * that touches the screen, and a finger has none.
     */
    private eraserRing: HTMLElement;
    /** The band between where a drag of the insert space tool began and where it is now. */
    private spaceBand: HTMLElement;
    /** The two lines where the insert space tool would start space, down from one and right from the other. */
    private spaceCross: HTMLElement;
    private resizeObserver: ResizeObserver;
    private abort = new AbortController();

    private currentTool: SurfaceTool = "pen";
    private isReadOnly = false;
    private strokes = new Set<Stroke>();
    private index = new StrokeIndex();
    private images: ImageLayer;
    private selection: SelectionLayer;
    private pdf: PdfLayer;
    private thumbnail: InkThumbnail;
    /** The `order` of the next object, over every object of the note. */
    private nextOrder = 0;
    /** The text boxes, which `TextBoxLayer` shows, in drawing order. */
    private texts: InkTextBox[] = [];
    /**
     * The boxes that `editTextBox()` and the other edits changed since `commitBoxEdits()`, by
     * `getBoxKey()`, each as it was before, or `undefined` for a box they added.
     */
    private boxEdits = new Map<string, InkBox | undefined>();
    /** Where `Handwriting` puts the boxes that lie over the paper and under the stroke being drawn. */
    readonly boxHost: HTMLDivElement;
    /** The canvases that show the ink over a part of the paper, with that part. */
    private inkOverlays = new Map<HTMLCanvasElement, InkOverlayArea>();
    /** The note boxes, which `NoteBoxLayer` shows, in drawing order. */
    private notes: InkNoteBox[] = [];
    /** What the loaded document holds that this build does not read, for `serialize()` to write back. */
    private opaque: OpaqueObject[] = [];
    private extra: Record<string, unknown> | undefined;
    private penErasing = false;
    private paper: PaperStyle = "ruled";
    private lightPaper = false;
    private layout: InkLayout = "pages";
    private pages = new PageLayout();
    /** Counts the documents loaded, to tell when a PDF opens for a note no longer shown. */
    private generation = 0;
    private pageCount = 1;
    /** The page last passed to `onStateChange()`, so that a pan reports only a new one. */
    private reportedPage = 0;
    private undoStack: HistoryEntry[] = [];
    private redoStack: HistoryEntry[] = [];

    private dpr = 1;
    /** Whether the canvases have been sized to the container, which the first `resize()` does. */
    private sized = false;
    private zoom = 1;
    /** The position of the world origin on the canvas, in whole device pixels. */
    private tx = 0;
    private ty = 0;
    /** The view that `showView()` was asked for while the container had no size. */
    private pendingView: InkView | "content" | undefined;
    /** Whether `showView()` has placed the view since the note was loaded. */
    private viewShown = false;
    private settleTimer: ReturnType<typeof setTimeout> | undefined;
    private zoomReportTimer: ReturnType<typeof setTimeout> | undefined;
    private autoColor = "#000";
    private backgroundColor = "#fff";
    /** Whether the theme's background is dark, in which the pages of a PDF are shown dark too. */
    private isDark = false;
    /** The color that each ink color is drawn in, in the theme of `isDark`. */
    private inkColors = new Map<string, string>();
    /** The theme's `--note-list-view-content-background` around the pages, if it has one. */
    private deskColor: string | undefined;
    private edgeColor: string | undefined;
    private paperColor: string | undefined;

    private mode: Mode = "idle";
    private activePointerId: number | undefined;
    private activePointerType: string | undefined;
    private touches = new Map<number, TouchPoint>();
    /** When a two-finger contact started, while it can still be a tap that undoes. */
    private twoFingerTapStart: number | undefined;
    /**
     * Touches taken for a palm: those down when a pen came near or a third finger landed, and
     * those that land while a pen is near or another touch is ignored, until they are lifted.
     */
    private ignoredTouches = new Set<number>();
    /** When a pen last sent an event, hovering or on the screen. */
    private lastPenAt = -Infinity;
    /** The view when the first finger of the touches on the screen landed, and when it landed. */
    private touchStart: { tx: number, ty: number, zoom: number, at: number } | undefined;
    /** The distance between the fingers when the pinch began, and whether they zoom yet. */
    private pinchStartDistance = 0;
    private pinchZooms = false;
    private warmTimer: ReturnType<typeof setTimeout> | undefined;
    private gestureTimer: ReturnType<typeof setInterval> | undefined;
    /** The strokes that the erase in progress removed, and the pieces of them it left. */
    private erased: Stroke[] = [];
    private erasePieces = new Set<Stroke>();
    /** Whether the lasso in progress adds to the selection, as Shift was held when it began. */
    private lassoAdds = false;
    /** The image whose crop is being edited, which the tiles leave out, and the layer that shows it. */
    private crop: { image: InkImage, layer: CropLayer } | undefined;
    /**
     * The image under the press of the select tool in progress, where the press began, in CSS
     * pixels, and whether it has moved past `TAP_SLOP` since.
     */
    private imagePress: { image: InkImage, x: number, y: number, moved: boolean } | undefined;
    /**
     * The drag of the insert space tool in progress: where it began, in world units and on the
     * screen, and once the pointer has moved past `TAP_SLOP`, the axis it moves the objects along
     * ("y" down and up, "x" right and left). Along that axis, in world units: where the press was,
     * the lowest point that the pointer can move the objects back to, and where it moved them.
     * `moving` is false when no object lies beyond the press along the axis.
     */
    private spaceDrag: {
        x: number, y: number, clientX: number, clientY: number,
        axis?: "x" | "y", at: number, min: number, to: number, moving: boolean
    } | undefined;
    /**
     * Where the cross of the insert space tool is, in world units: under a hovering mouse or pen,
     * or at a press until its drag picks an axis.
     */
    private spaceCrossAt: { x: number, y: number } | undefined;
    /** The image that a tap of the select tool last picked, and when, which a second tap crops. */
    private lastImageTap: { image: InkImage, at: number } | undefined;
    private lastX = 0;
    private lastY = 0;
    /** The last `pointermove`, which iPadOS Safari delivers twice while an Apple Pencil moves. */
    private lastMove: Pick<PointerEvent, "pointerId" | "timeStamp" | "clientX" | "clientY"> | undefined;
    private panRemainderX = 0;
    private panRemainderY = 0;
    /** The pan, in CSS pixels, that the next animation frame applies. */
    private pendingPanX = 0;
    private pendingPanY = 0;
    private panFrame: number | undefined;
    private pinchDistance = 0;
    /** Where a pen or a mouse that pans was pressed, until it moves past `PEN_SLOP`. */
    private panStart: { x: number, y: number } | undefined;

    constructor(private container: HTMLElement, private options: InkSurfaceOptions) {
        this.tiles = new TileLayer(container, (ctx, scale, tx, ty, x, y, width, height) =>
            this.paintRegion(ctx, scale, tx, ty, x, y, width, height));
        this.boxHost = document.createElement("div");
        this.boxHost.className = "handwriting-box-host";
        container.append(this.boxHost);
        this.liveStroke = new LiveStroke(container, {
            toWorld: (clientX, clientY) => this.toWorld(clientX, clientY),
            getZoom: () => this.zoom,
            applyWorldTransform: (ctx) => this.applyWorldTransform(ctx),
            getWorldTransform: () => ({ scale: this.zoom * this.dpr, x: this.tx, y: this.ty }),
            getInkColor: (color) => this.getInkColor(color),
            isDarkPaper: () => this.isDark,
            onShape: () => this.options.onShape?.()
        });
        this.eraserRing = document.createElement("div");
        this.eraserRing.className = "handwriting-eraser-ring";
        this.eraserRing.hidden = true;
        container.append(this.eraserRing);
        this.spaceBand = document.createElement("div");
        this.spaceBand.className = "handwriting-space-band";
        this.spaceBand.hidden = true;
        container.append(this.spaceBand);
        this.spaceCross = document.createElement("div");
        this.spaceCross.className = "handwriting-space-cross";
        this.spaceCross.hidden = true;
        container.append(this.spaceCross);
        this.images = new ImageLayer({
            loadImage: async (url) => this.options.loadImage?.(url),
            redrawBounds: (bounds) => this.redrawBounds(bounds)
        });
        this.selection = new SelectionLayer(container, {
            getView: () => this.getView(),
            getDpr: () => this.dpr,
            redrawBounds: (bounds) => this.redrawBounds(bounds),
            paint: (ctx, strokes, images) => {
                for (const image of images) {
                    this.images.drawImage(ctx, image, this.autoColor);
                }
                for (const stroke of strokes) {
                    this.fillStroke(ctx, stroke);
                }
            },
            getBoxHeight: (box) => this.getBoxHeight(box),
            onBoxResize: (box, { width, height }) => {
                if (isTextBox(box)) this.editTextBox(box.id, { width });
                else this.editNoteBox(box.id, { width, height: height ?? box.height });
            },
            onBoxResizeEnd: () => this.commitBoxEdits(),
            onDragTransform: (transform) => {
                const boxes = this.selection.getBoxes();
                if (boxes.length) this.options.onBoxDrag?.(boxes, transform);
            },
            onSelectionChange: () => this.reportState(),
            onDuplicate: () => this.duplicateSelection(),
            onDelete: () => this.deleteSelection(),
            onOpenNote: (box) => this.options.openNote?.(box.noteId),
            onEditText: (box) => this.options.openTextBox?.(box.id),
            onCrop: (image) => this.startCrop(image)
        });
        this.pdf = new PdfLayer({
            openPdf: async (url) => this.options.openPdf?.(url),
            getLayout: () => this.pages,
            redrawBounds: (bounds) => this.redrawBounds(bounds),
            getScale: () => this.zoom * this.dpr,
            isBusy: () => this.mode !== "idle"
        });
        this.thumbnail = new InkThumbnail({
            getAll: () => this.strokes,
            query: (bounds) => this.index.query(bounds),
            getFirstSheet: () => {
                const { x, y, width, height } = this.pages.getSheet(0);
                return { minX: x, minY: y, maxX: x + width, maxY: y + height };
            },
            getImages: () => this.images.getAll(),
            getPicture: (image) => this.images.getPicture(image),
            whenImagesLoaded: async () => {
                await Promise.all([ this.images.whenLoaded(), this.pdf.prepareFirstPage() ]);
            },
            getBackground: () => this.pdf.getFirstPage(),
            isLightPaper: () => this.lightPaper,
            getTexts: (within) => this.options.measureTexts?.(within
                ? this.texts.filter((box) => boundsIntersect(getUnmeasuredBounds(box), within))
                : this.texts) ?? []
        });

        const listener = { signal: this.abort.signal };
        // A box that takes presses handles them itself, and scrolls its own content.
        const onPaper = <E extends Event>(handle: (e: E) => void) => (e: E) => {
            if (!(e.target instanceof Node && this.boxHost.contains(e.target))) handle(e);
        };
        container.addEventListener("pointerdown", onPaper((e) => this.onPointerDown(e)), listener);
        container.addEventListener("pointermove", onPaper((e) => this.onPointerMove(e)), listener);
        container.addEventListener("pointerup", onPaper((e) => this.onPointerEnd(e)), listener);
        container.addEventListener("pointercancel", onPaper((e) => this.onPointerEnd(e)), listener);
        container.addEventListener("pointerleave", () => {
            this.setPenErasing(false);
            this.moveSpaceCross(undefined);
        }, listener);
        container.addEventListener("wheel", onPaper((e) => this.wheel(e)), { ...listener, passive: false });
        // The barrel button of a pen also opens the context menu.
        container.addEventListener("contextmenu", (e) => e.preventDefault(), listener);
        // iPadOS gives short Apple Pencil strokes to Scribble unless the touch is canceled.
        container.addEventListener("touchstart", onPaper((e) => {
            if (isIOS()) e.preventDefault();
        }), { ...listener, passive: false });

        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(container);
        this.resize();
    }

    destroy() {
        this.abort.abort();
        this.resizeObserver.disconnect();
        this.cancelZoomSettle();
        this.liveStroke.destroy();
        if (this.panFrame !== undefined) cancelAnimationFrame(this.panFrame);
        clearTimeout(this.warmTimer);
        clearTimeout(this.zoomReportTimer);
        clearInterval(this.gestureTimer);
        this.tiles.destroy();
        this.boxHost.remove();
        this.eraserRing.remove();
        this.spaceBand.remove();
        this.spaceCross.remove();
        this.crop?.layer.destroy();
        this.selection.destroy();
        this.pdf.destroy();
    }

    get tool() {
        return this.currentTool;
    }

    /** Picks the tool. Only the select tool keeps a selection, and another tool keeps a crop being edited. */
    set tool(tool: SurfaceTool) {
        this.currentTool = tool;
        if (tool !== "insertSpace") {
            if (this.spaceDrag) this.cancelGesture();
            this.moveSpaceCross(undefined);
        }
        if (tool !== "select") {
            this.finishCrop();
            this.selection.clear();
        }
    }

    getPenStyle(): PenStyle {
        const highlighter = this.tool === "highlighter";
        return {
            color: this.getInkColor(this.color),
            width: (highlighter ? this.size * HIGHLIGHTER_WIDTH_FACTOR : this.size) * this.zoom,
            highlighter,
            pressure: !highlighter && this.sensitivity > 0
        };
    }

    get readOnly() {
        return this.isReadOnly;
    }

    set readOnly(readOnly: boolean) {
        this.isReadOnly = readOnly;
        if (readOnly) {
            this.cancelCrop();
            this.selection.clear();
        }
    }

    load(doc: InkDocument) {
        this.cancelGesture();
        this.cancelCrop();
        this.strokes = new Set(doc.strokes);
        this.index.clear();
        for (const stroke of doc.strokes) {
            this.index.add(stroke);
        }
        this.texts = doc.texts ?? [];
        this.notes = doc.notes ?? [];
        this.boxEdits.clear();
        const images = doc.images ?? [];
        this.images.load(images);
        this.selection.clear();
        this.opaque = doc.opaque ?? [];
        this.extra = doc.extra;
        this.nextOrder = 0;
        for (const { order } of [ ...doc.strokes, ...images, ...this.texts, ...this.notes, ...this.opaque ]) {
            this.nextOrder = Math.max(this.nextOrder, Math.floor(order) + 1);
        }
        this.generation++;
        this.pages = new PageLayout(doc.sheets);
        this.pdf.retain(this.getPdfs());
        this.paper = doc.paper;
        this.layout = doc.layout;
        this.thumbnail.reset(doc.layout);
        this.pageCount = this.countPages();
        this.viewShown = false;
        this.undoStack = [];
        this.redoStack = [];
        this.cancelZoomSettle();
        this.redrawAll();
        this.reportState();
        this.warmSerialization(doc.strokes);
    }

    /**
     * Encodes the JSON of loaded strokes in short tasks, so that the first save after loading a
     * large note does not encode them all at once.
     */
    private warmSerialization(strokes: Stroke[]) {
        clearTimeout(this.warmTimer);
        let next = 0;
        const step = () => {
            const end = Math.min(strokes.length, next + WARM_BATCH);
            for (; next < end; next++) {
                serializeStroke(strokes[next]);
            }
            this.warmTimer = next < strokes.length ? setTimeout(step, 0) : undefined;
        };
        this.warmTimer = setTimeout(step, 0);
    }

    serialize() {
        return serializeInkDocument({
            paper: this.paper,
            layout: this.layout,
            view: this.getCenterView(),
            strokes: this.strokes,
            images: this.images.getAll(),
            texts: this.texts,
            notes: this.notes,
            opaque: this.opaque,
            sheets: this.pages.sizes,
            extra: this.extra
        });
    }

    /** Returns the `order` of a new object, over every object of the note. */
    takeOrder() {
        return this.nextOrder++;
    }

    /**
     * Returns the `order` of a new image: under the strokes and the text boxes, as the surface
     * draws it, and over the images that are under them all.
     */
    private takeImageOrder() {
        let above = Infinity;
        for (const { order } of [ ...this.strokes, ...this.texts ]) {
            above = Math.min(above, order);
        }
        if (above === Infinity) return this.takeOrder();
        let below = above - 1;
        for (const { order } of [ ...this.images.getAll(), ...this.opaque ]) {
            if (order < above) below = Math.max(below, order);
        }
        return (below + above) / 2;
    }

    /** The URLs of the PDFs whose pages lie on the sheets of the note. */
    getPdfs() {
        return getPdfUrls(this.pages.sizes);
    }

    /**
     * Adds a sheet for each page of the PDF at `url`, of the size of the page, after the last
     * sheet in use, and shows the first of them. The note is then laid out in pages. Returns
     * `false`, adding nothing, for a PDF that cannot be read or whose first page would lie past
     * `MAX_SHEETS`.
     */
    async addPdf(url: string) {
        const { generation } = this;
        const pdf = await this.pdf.open(url);
        if (generation !== this.generation || this.abort.signal.aborted) return false;
        if (!pdf) {
            this.pdf.close(url);
            return false;
        }

        const sheets = [ ...this.pages.sizes ];
        const first = Math.max(sheets.length, this.pages.getPageCount(this.getItems()) - 1);
        if (first >= MAX_SHEETS) {
            this.pdf.close(url);
            return false;
        }
        while (sheets.length < first) {
            sheets.push({ width: PAGE_WIDTH, height: PAGE_HEIGHT });
        }
        const pages = pdf.sizes.slice(0, MAX_SHEETS - first);
        this.setSheets([ ...sheets, ...pages.map((size, page) => ({ ...size, source: { url, page } })) ], "pages");
        this.goToPage(first);
        this.options.onChange();
        return true;
    }

    /**
     * Takes the pages of the PDF at `url` off their sheets, which stay as they are, with the ink
     * and the images on them. The layout stays as it is.
     */
    removePdf(url: string) {
        if (!this.getPdfs().includes(url)) return;
        this.pdf.close(url);
        this.setSheets(this.pages.sizes.map(({ width, height, source }) =>
            (source && source.url !== url ? { width, height, source } : { width, height })));
        this.options.onChange();
    }

    /** Makes `sheets` the first sheets of the pages, lays the note out in `layout` and draws it again. */
    private setSheets(sheets: SheetSpec[], layout = this.layout) {
        this.pages = new PageLayout(sheets);
        this.layout = layout;
        this.thumbnail.setLayout(this.layout);
        this.pageCount = this.countPages();
        this.cancelZoomSettle();
        this.redrawAll();
        this.placeOverlays();
        this.reportState();
    }

    /**
     * Adds the image at `url`, whose picture is `naturalWidth` by `naturalHeight` pixels, in the
     * middle of the view, and selects it.
     */
    addImage(url: string, naturalWidth: number, naturalHeight: number) {
        const { x, y, zoom } = this.getCenterView();
        const visible = {
            x, y,
            width: this.viewWidth / this.dpr / zoom,
            height: this.viewHeight / this.dpr / zoom
        };
        const image = createImage({
            url,
            ...placeImage(naturalWidth, naturalHeight, visible, this.layout === "pages"
                ? this.pages.getSheet(this.pages.indexAt(y))
                : undefined),
            order: this.takeImageOrder(),
            at: Date.now()
        });
        this.record({ added: [], removed: [], addedImages: [ image ] });
        this.selection.set([ image ]);
        this.options.onChange();
    }

    //#region Selection

    /** Removes the selected objects from the note. */
    deleteSelection() {
        if (this.selection.isEmpty || this.selection.isDragging) return;
        const { strokes, images, texts, notes } = this.selection.getObjects();
        this.record({ added: [], removed: strokes, removedImages: images, removedBoxes: [ ...texts, ...notes ] });
        this.options.onChange();
    }

    clearSelection() {
        this.selection.clear();
    }

    /** Whether the crop of an image is being edited. */
    get isCropping() {
        return !!this.crop;
    }

    /**
     * Starts to edit the crop of `image`, in place of the selection, once its picture has loaded.
     * Returns whether it started.
     */
    startCrop(image: InkImage) {
        const picture = this.images.getPicture(image);
        if (this.readOnly || this.crop || !picture || !this.images.getAll().includes(image)) return false;
        this.cancelGesture();
        this.selection.clear();
        this.crop = {
            image,
            layer: new CropLayer(this.container, image, picture, {
                getView: () => this.getView(),
                onDone: () => this.finishCrop()
            })
        };
        this.redrawBounds(image.bounds);
        this.reportState();
        return true;
    }

    /** Ends the crop being edited, keeping it as one step to undo, and selects the image. */
    finishCrop() {
        const { crop } = this;
        if (!crop) return;
        const cropped = crop.layer.isChanged() ? crop.layer.getImage() : undefined;
        this.endCrop();
        if (!cropped) {
            this.selection.set([ crop.image ]);
            return;
        }
        this.record({ added: [], removed: [], addedImages: [ cropped ], removedImages: [ crop.image ] });
        this.selection.set([ cropped ]);
        this.options.onChange();
    }

    /** Ends the crop being edited, leaving the image as it was. */
    cancelCrop() {
        const image = this.crop?.image;
        if (!image) return;
        this.endCrop();
        if (!this.readOnly && this.images.getAll().includes(image)) this.selection.set([ image ]);
    }

    private endCrop() {
        const { crop } = this;
        if (!crop) return;
        if (this.mode === "crop") this.endGesture();
        crop.layer.destroy();
        this.crop = undefined;
        this.redrawBounds(crop.image.bounds);
        this.reportState();
    }

    /** Takes a press of the select tool on `image` that did not move it; the second in a row crops it. */
    private tapImage(image: InkImage) {
        const now = performance.now();
        const last = this.lastImageTap;
        this.lastImageTap = { image, at: now };
        if (last?.image === image && now - last.at < DOUBLE_TAP_TIME && this.startCrop(image)) {
            this.lastImageTap = undefined;
        }
    }

    /**
     * Places the box of the selection, the crop being edited and the band and the cross of the
     * insert space tool in the current view.
     */
    private placeOverlays() {
        this.selection.updateBox();
        this.crop?.layer.place();
        this.placeSpaceBand();
        this.moveSpaceCross(this.spaceCrossAt);
    }

    /** Selects every object of the note. */
    selectAll() {
        this.finishCrop();
        this.selection.set([ ...this.strokes, ...this.images.getAll(), ...this.texts, ...this.notes ]);
    }

    /** Adds a copy of the selected objects beside them, on top, and selects it. */
    duplicateSelection() {
        if (this.selection.isEmpty || this.selection.isDragging) return;
        const { strokes, images, texts, notes } = this.selection.getObjects();
        this.addCopies(strokes, images, [ ...texts, ...notes ], getMoveTransform(COPY_OFFSET, COPY_OFFSET));
    }

    /**
     * Returns the selected objects as the content of a note, for `paste()` to add to this note or
     * another, or `undefined` for an empty selection.
     */
    copySelection() {
        if (this.selection.isEmpty) return undefined;
        const { strokes, images, texts, notes } = this.selection.getObjects();
        return serializeInkDocument({ paper: this.paper, layout: "infinite", strokes, images, texts, notes });
    }

    /**
     * Adds a copy of the strokes, the text boxes and the note boxes of `content`, from
     * `copySelection()`, and `withImages`, of its images, on top of the note, and selects it. A
     * note box that would show `noteId`, the note itself, is left out. The copy keeps its place
     * when it is in view, beside its original if the note still holds it, and goes to the middle
     * of the view otherwise. Returns whether `content` held anything to add.
     */
    paste(content: string, withImages: boolean, noteId?: string) {
        if (this.readOnly) return false;
        const doc = parseInkDocument(content);
        const strokes = doc.strokes;
        const images = withImages ? doc.images ?? [] : [];
        const boxes = [ ...doc.texts ?? [], ...(doc.notes ?? []).filter((box) => box.noteId !== noteId) ];
        const bounds = getBounds([
            ...strokes, ...images, ...boxes.map((box) => ({ bounds: this.getBoxBounds(box) }))
        ]);
        if (!bounds) return false;

        const view = this.getCenterView();
        const halfWidth = this.viewWidth / this.dpr / view.zoom / 2;
        const halfHeight = this.viewHeight / this.dpr / view.zoom / 2;
        const visible = {
            minX: view.x - halfWidth, minY: view.y - halfHeight,
            maxX: view.x + halfWidth, maxY: view.y + halfHeight
        };
        let transform = getMoveTransform(0, 0);
        if (!boundsIntersect(bounds, visible)) {
            const middleX = (bounds.minX + bounds.maxX) / 2;
            const middleY = (bounds.minY + bounds.maxY) / 2;
            transform = getMoveTransform(view.x - middleX, view.y - middleY);
        } else {
            const ids = new Set([ ...this.strokes, ...this.images.getAll(), ...this.texts, ...this.notes ].map(({ id }) => id));
            if ([ ...strokes, ...images, ...boxes ].some(({ id }) => ids.has(id))) {
                transform = getMoveTransform(COPY_OFFSET, COPY_OFFSET);
            }
        }
        this.addCopies(strokes, images, boxes, transform);
        return true;
    }

    /**
     * Changes the color or the thickness of the selected strokes, in one step to undo. A
     * highlighter stroke takes the thickness that the highlighter draws at `size`.
     */
    restyleSelection({ color, size }: { color?: string, size?: number }) {
        const { strokes } = this.selection.getObjects();
        if (!strokes.length || this.selection.isDragging) return;
        const restyled = strokes.map((stroke) => recreateStroke(stroke, {
            ...(color !== undefined && { color }),
            ...(size !== undefined && {
                size: stroke.tool === "highlighter" ? size * HIGHLIGHTER_WIDTH_FACTOR : size
            })
        }));
        this.record({ added: restyled, removed: strokes });
        this.options.onChange();
    }

    /**
     * Adds copies of `strokes`, `images` and `boxes`, changed by `transform`, in the drawing
     * order of the originals, and selects them.
     */
    private addCopies(strokes: Stroke[], images: InkImage[], boxes: InkBox[], transform: SelectionTransform) {
        const at = Date.now();
        const byOrder = (a: SelectableObject, b: SelectableObject) => a.order - b.order;
        const copiedStrokes: Stroke[] = [];
        const copiedBoxes: InkBox[] = [];
        for (const object of [ ...strokes, ...boxes ].sort(byOrder)) {
            const order = this.takeOrder();
            if (isTextBox(object)) {
                copiedBoxes.push({ ...transformTextBox(object, transform, undefined), id: createObjectId(), at, order });
            } else if (isNoteBox(object)) {
                copiedBoxes.push({ ...transformNoteBox(object, transform), id: createObjectId(), at, order });
            } else {
                copiedStrokes.push(createStroke({ ...transformStroke(object, transform), id: undefined, at, order }));
            }
        }
        const copiedImages = [ ...images ].sort(byOrder).map((image) => createImage({
            ...transformImage(image, transform), id: undefined, at, order: this.takeImageOrder()
        }));
        this.record({ added: copiedStrokes, removed: [], addedImages: copiedImages, addedBoxes: copiedBoxes });
        this.selection.set([ ...copiedStrokes, ...copiedImages, ...copiedBoxes ]);
        this.options.onChange();
    }

    /** Applies `transform` to the selected objects, in one step to undo. */
    private transformSelection(transform: SelectionTransform) {
        const { strokes, images, texts, notes } = this.selection.getObjects();
        this.record({
            added: strokes.map((stroke) => transformStroke(stroke, transform)),
            removed: strokes,
            addedImages: images.map((image) => transformImage(image, transform)),
            removedImages: images,
            addedBoxes: [
                ...texts.map((box) => transformTextBox(box, transform, this.options.getTextBoxLayout?.(box)?.fontSize)),
                ...notes.map((box) => transformNoteBox(box, transform))
            ],
            removedBoxes: [ ...texts, ...notes ]
        });
        this.options.onChange();
    }

    /** Selects what `lasso` encloses, or with `add`, adds it to the selection. */
    private selectInLasso(lasso: Lasso, add: boolean) {
        const strokes = this.index.query(lasso.bounds)
            .filter((stroke) => isStrokeInLasso(stroke, lasso));
        const images = this.images.getAll().filter((image) => isImageInLasso(image, lasso));
        const boxes = [ ...this.texts, ...this.notes ].filter((box) => isBoxInLasso(box, this.getBoxHeight(box), lasso));
        if (add) this.selection.add([ ...strokes, ...images, ...boxes ]);
        else this.selection.set([ ...strokes, ...images, ...boxes ]);
    }

    /** The topmost stroke within `HIT_RADIUS` of a point in world units, else the topmost image. */
    private hitObject(x: number, y: number): SelectableObject | undefined {
        const radius = HIT_RADIUS / this.zoom;
        const around = { minX: x - radius, minY: y - radius, maxX: x + radius, maxY: y + radius };
        let hit: Stroke | undefined;
        for (const stroke of this.index.query(around)) {
            if (hit && stroke.order < hit.order) continue;
            if (strokeHitsSegment(stroke, x, y, x, y, radius)) hit = stroke;
        }
        return hit ?? this.images.hit(x, y);
    }

    /** The look of the selected strokes, or `undefined` for none. */
    private getSelectionStyle(): SelectionStyle | undefined {
        const strokes = [ ...this.selection.strokes ];
        if (!strokes.length) return undefined;
        const isHighlighter = strokes.every((stroke) => stroke.tool === "highlighter");
        const tool = isHighlighter ? "highlighter" : "pen";
        const first = strokes.find((stroke) => stroke.tool === tool) ?? strokes[0];
        const isOneColor = strokes.every((stroke) => stroke.color === first.color);
        const factor = first.tool === "highlighter" ? HIGHLIGHTER_WIDTH_FACTOR : 1;
        const size = first.size / factor;
        return { tool, color: isOneColor ? first.color : undefined, size };
    }

    //#endregion

    /** Returns the picture that previews show, or `undefined` while the saved one is current. */
    exportThumbnail() {
        return this.thumbnail.export();
    }

    /** Records that the picture of `version`, from {@link exportThumbnail}, was saved. */
    markThumbnailSaved(version: number) {
        this.thumbnail.markSaved(version);
    }

    /** Has the next save send the picture, as for a note whose picture was never saved. */
    invalidateThumbnail() {
        this.thumbnail.invalidate();
    }

    /** The world point at the middle of the container, and the zoom. */
    getCenterView(): InkView {
        if (this.pendingView && this.pendingView !== "content") return this.pendingView;
        const scale = this.zoom * this.dpr;
        return {
            x: (this.viewWidth / 2 - this.tx) / scale,
            y: (this.viewHeight / 2 - this.ty) / scale,
            zoom: this.zoom
        };
    }

    /**
     * Shows `view` around the middle of the container, or with `"content"`, all the strokes at
     * 100% or less. An empty note shows its origin at the top left, at 100%.
     */
    showView(view: InkView | "content") {
        if (this.viewWidth <= 1 || this.viewHeight <= 1) {
            this.pendingView = view;
            return;
        }
        this.pendingView = undefined;
        const target = view === "content" ? this.getContentView() : view;
        this.viewShown = true;
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, target.zoom));
        const scale = zoom * this.dpr;
        this.setView(
            zoom,
            Math.round(this.viewWidth / 2 - target.x * scale),
            Math.round(this.viewHeight / 2 - target.y * scale)
        );
    }

    /**
     * Puts the view at `zoom` and the translation `tx`, `ty` in device pixels, dropping any pan not
     * drawn yet.
     */
    private setView(zoom: number, tx: number, ty: number) {
        if (this.panFrame !== undefined) cancelAnimationFrame(this.panFrame);
        this.panFrame = undefined;
        this.pendingPanX = 0;
        this.pendingPanY = 0;
        this.panRemainderX = 0;
        this.panRemainderY = 0;
        this.zoom = zoom;
        this.tx = tx;
        this.ty = ty;
        this.cancelZoomSettle();
        this.redrawAll();
        this.liveStroke.redraw();
        this.placeOverlays();
        this.options.onViewChange?.();
        this.reportState();
    }

    /**
     * The view that fits the width of the content: of the page in view on pages, and of all the
     * strokes, images and text boxes on a canvas without bounds. It starts at the top of the content for a note just opened, and
     * keeps the part of it on screen otherwise.
     */
    private getContentView(): InkView {
        const width = this.viewWidth / this.dpr;
        const height = this.viewHeight / this.dpr;
        const sheet = this.pages.getSheet(this.viewShown ? this.getVisiblePage() : 0);
        const bounds = this.layout === "pages"
            ? { minX: sheet.x, minY: 0, maxX: sheet.x + sheet.width }
            : { minX: Infinity, minY: Infinity, maxX: -Infinity };
        if (this.layout === "infinite") {
            if (!this.strokes.size && !this.images.size && !this.texts.length && !this.notes.length) {
                return { x: width / 2, y: height / 2, zoom: 1 };
            }
            for (const item of this.getItems()) {
                bounds.minX = Math.min(bounds.minX, item.bounds.minX);
                bounds.minY = Math.min(bounds.minY, item.bounds.minY);
                bounds.maxX = Math.max(bounds.maxX, item.bounds.maxX);
            }
        }

        const fitWidth = Math.max(1, width - 2 * FIT_MARGIN) / (bounds.maxX - bounds.minX);
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_FIT_WIDTH_ZOOM, fitWidth));
        const firstTop = bounds.minY - FIT_MARGIN / zoom;
        const top = this.viewShown ? Math.max(firstTop, -this.ty / (this.zoom * this.dpr)) : firstTop;
        return { x: (bounds.minX + bounds.maxX) / 2, y: top + height / 2 / zoom, zoom };
    }

    /** The zoom, and the position of the world origin in the container, in CSS pixels. */
    getView() {
        return { zoom: this.zoom, x: this.tx / this.dpr, y: this.ty / this.dpr };
    }

    /** How many pages the note shows, which is one more than the last page holding ink. */
    getPageCount() {
        return this.pageCount;
    }

    /** Shows the top of page `index`, counted from zero, at the current zoom. */
    goToPage(index: number) {
        if (index < 0 || index >= this.pageCount) return;
        const height = this.viewHeight / this.dpr;
        this.showView({
            x: this.getCenterView().x,
            y: this.pages.getPageTop(index) + (height / 2 - FIT_MARGIN) / this.zoom,
            zoom: this.zoom
        });
    }

    setLayout(layout: InkLayout) {
        if (layout === this.layout) return;
        this.layout = layout;
        this.thumbnail.setLayout(layout);
        this.cancelZoomSettle();
        this.redrawAll();
        this.reportState();
        this.options.onChange();
    }

    getPaper() {
        return this.paper;
    }

    /** Draws the paper, the strokes and the stroke being drawn again, in the current theme's colors. */
    refreshTheme() {
        this.cancelZoomSettle();
        this.redrawAll();
        this.liveStroke.redraw();
    }

    setPaper(paper: PaperStyle) {
        if (paper === this.paper) return;
        this.paper = paper;
        this.cancelZoomSettle();
        this.redrawAll();
        this.reportState();
        this.options.onChange();
    }

    /**
     * Draws the note in light colors in a dark theme too, or in the colors of the theme, as the
     * `#alwaysLight` label of the note says. The `light-paper` class gives the surface the colors
     * of a light theme, which `redrawAll()` reads. The content does not change, but the thumbnail
     * does, so the caller saves it when this returns `true`.
     */
    setLightPaper(lightPaper: boolean) {
        if (lightPaper === this.lightPaper) return false;
        this.applyLightPaper(lightPaper);
        this.thumbnail.invalidate();
        this.cancelZoomSettle();
        this.redrawAll();
        this.liveStroke.redraw();
        this.reportState();
        return true;
    }

    /** Undoes the last step, or while a crop is edited, leaves the image as it was before it. */
    undo() {
        if (this.crop) {
            this.cancelCrop();
            return;
        }
        this.commitBoxEdits();
        const entry = this.undoStack.pop();
        if (!entry) return;
        this.applyHistory(reverse(entry));
        this.redoStack.push(entry);
        this.reportState();
        this.options.onChange();
    }

    redo() {
        this.cancelCrop();
        this.commitBoxEdits();
        const entry = this.redoStack.pop();
        if (!entry) return;
        this.applyHistory(entry);
        this.undoStack.push(entry);
        this.reportState();
        this.options.onChange();
    }

    /** Multiplies the zoom by `factor`, keeping the middle of the view in place. */
    zoomBy(factor: number) {
        this.zoomAround(this.viewWidth / 2, this.viewHeight / 2, factor);
    }

    resetZoom() {
        this.zoomBy(1 / this.zoom);
    }

    //#region Input

    private onPointerDown(e: PointerEvent) {
        this.trackPenButtons(e);
        if (e.pointerType === "touch") {
            this.onTouchDown(e);
            return;
        }

        this.notePen(e);
        if (this.mode !== "idle") return;
        if (e.pointerType === "pen") {
            if (this.pans() || (e.buttons & PEN_MIDDLE_BUTTON)) this.begin("pan", e);
            else this.beginTool(e);
        } else if (e.button === 1 || (e.button === 0 && this.pans())) {
            this.begin("pan", e);
        } else if (e.button === 0) {
            this.beginTool(e);
        }
    }

    /**
     * Ignores a finger that lands while a pen draws or is near, or while another touch is ignored.
     * One finger pans, draws or selects, two pinch, and a third makes them all a palm.
     */
    private onTouchDown(e: PointerEvent) {
        const now = performance.now();
        const isPenNear = this.activePointerType === "pen" || now - this.lastPenAt < PEN_NEAR_TIME;
        if (isPenNear || this.ignoredTouches.size > 0) {
            this.ignoredTouches.add(e.pointerId);
            return;
        }
        if (this.touches.size === 0) {
            this.touchStart = { tx: this.tx, ty: this.ty, zoom: this.zoom, at: now };
        }
        const { clientX: x, clientY: y } = e;
        this.touches.set(e.pointerId, { x, y, downAt: now, downX: x, downY: y, moved: false });
        this.container.setPointerCapture(e.pointerId);

        if (this.touches.size > 2) {
            this.rejectTouches();
            return;
        }
        if (this.touches.size === 2) {
            const isTap = [ ...this.touches.values() ].every((touch) =>
                now - touch.downAt < TWO_FINGER_TAP_TIME && isWithinSlop(touch));
            this.twoFingerTapStart = isTap ? now : undefined;
            this.cancelGesture();
            this.setMode("pinch");
            this.activePointerType = "touch";
            const { x, y, distance } = this.getPinch();
            this.pinchStartDistance = distance;
            this.pinchDistance = distance;
            this.pinchZooms = false;
            this.lastX = x;
            this.lastY = y;
            return;
        }
        if (this.mode !== "idle") return;
        if (this.selects() || this.insertsSpace()) this.beginTool(e);
        else this.begin(this.fingerDrawing && !this.pans() ? this.inkMode(e) : "pan", e);
    }

    /** Takes a pen's event, hovering or on the screen, as a sign that the fingers are a palm. */
    private notePen(e: PointerEvent) {
        if (e.pointerType !== "pen") return;
        this.lastPenAt = performance.now();
        if (this.touches.size > 0) this.rejectTouches();
    }

    /**
     * Takes the fingers on the screen for a palm: ends their gesture and ignores them until they
     * are lifted. If the first of them landed less than `PALM_REVERT_TIME` ago, or the browser
     * `cancelled` a touch, the view goes back to where it was when the first one landed.
     */
    private rejectTouches(cancelled = false) {
        if (this.activePointerType === "touch") this.cancelGesture();
        this.twoFingerTapStart = undefined;
        const start = this.touchStart;
        if (start && (cancelled || performance.now() - start.at < PALM_REVERT_TIME)) {
            this.setView(start.zoom, start.tx, start.ty);
        }
        this.touchStart = undefined;
        for (const pointerId of this.touches.keys()) {
            this.ignoredTouches.add(pointerId);
        }
        this.touches.clear();
    }

    /** Whether a pen or the main button of a mouse pans instead of drawing or erasing. */
    private pans() {
        return this.readOnly || this.spacePanning || this.tool === "pan";
    }

    /** Whether a pen, a mouse or a finger selects and drags strokes and images. */
    private selects() {
        return this.tool === "select" && !this.pans();
    }

    /** Whether a pen, a mouse or a finger moves what lies below it up or down, or right of it sideways. */
    private insertsSpace() {
        return this.tool === "insertSpace" && !this.pans();
    }

    /** Starts the gesture of the tool: drawing, erasing or that of `selectMode()` or `spaceMode()`. */
    private beginTool(e: PointerEvent) {
        let mode: Mode | undefined;
        if (this.selects()) mode = this.selectMode(e);
        else if (this.insertsSpace()) mode = this.spaceMode(e);
        else mode = this.inkMode(e);
        if (mode) this.begin(mode, e);
    }

    /**
     * Starts the gesture of the insert space tool for the pointer of `e`: a drag whose first
     * movement picks its axis. Down or up, it moves every object whose top lies below the press
     * with the pointer, as a selection; right or left, every object whose left side lies right of
     * the press. Moving them back stops where they meet the objects before them. A finger pans
     * unless fingers draw.
     */
    private spaceMode(e: PointerEvent): Mode {
        if (e.pointerType === "touch" && !this.fingerDrawing) return "pan";
        const { x, y } = this.toWorld(e.clientX, e.clientY);
        this.imagePress = undefined;
        this.selection.clear();
        this.spaceDrag = { x, y, clientX: e.clientX, clientY: e.clientY, at: 0, min: 0, to: 0, moving: false };
        this.moveSpaceCross({ x, y });
        return "transform";
    }

    /**
     * Moves the objects of the drag of the insert space tool to the pointer of `e`, at `x, y` in
     * world units, along its axis only. The first movement past `TAP_SLOP` picks the axis, and with
     * it the objects that the drag moves.
     */
    private moveSpaceDrag(e: PointerEvent, x: number, y: number) {
        const drag = this.spaceDrag;
        if (!drag) return;
        if (!drag.axis) {
            const dx = e.clientX - drag.clientX;
            const dy = e.clientY - drag.clientY;
            if (Math.hypot(dx, dy) <= TAP_SLOP) return;
            drag.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
            this.moveSpaceCross(undefined);
            this.beginSpaceDrag(e, drag);
        }
        if (!drag.moving) return;
        const horizontal = drag.axis === "x";
        drag.to = Math.max(horizontal ? x : y, drag.min);
        this.selection.moveDrag(horizontal ? drag.to : drag.x, horizontal ? drag.y : drag.to);
        this.placeSpaceBand();
    }

    /**
     * Selects the objects that lie beyond the press of `drag` along its axis and starts to drag
     * them, with the limit where they meet the objects before them. Beyond the last object it
     * starts nothing.
     */
    private beginSpaceDrag(e: PointerEvent, drag: NonNullable<typeof this.spaceDrag>) {
        const horizontal = drag.axis === "x";
        const at = horizontal ? drag.x : drag.y;
        const beyond: SelectableObject[] = [];
        const beforeEnds: number[] = [];
        let start = Infinity;
        for (const object of [ ...this.strokes, ...this.images.getAll(), ...this.texts, ...this.notes ]) {
            const bounds = isTextBox(object) || isNoteBox(object) ? this.getBoxBounds(object) : object.bounds;
            const [ low, high ] = horizontal ? [ bounds.minX, bounds.maxX ] : [ bounds.minY, bounds.maxY ];
            if (low >= at) {
                beyond.push(object);
                start = Math.min(start, low);
            } else {
                beforeEnds.push(high);
            }
        }
        if (!beyond.length) return;

        // An object before that reaches past `start` lies beside the moved ones and does not stop them.
        let floor = -Infinity;
        for (const end of beforeEnds) {
            if (end <= start) floor = Math.max(floor, end);
        }
        this.selection.set(beyond);
        this.selection.beginDrag(e, drag.x, drag.y, true);
        Object.assign(drag, { at, min: at - (start - floor), to: at, moving: true });
    }

    /** Ends the drag of the insert space tool, letting go of the objects it moved. */
    private endSpaceDrag() {
        if (!this.spaceDrag) return;
        this.spaceDrag = undefined;
        this.placeSpaceBand();
        this.moveSpaceCross(undefined);
        this.selection.clear();
    }

    /** Places the band between where the drag of the insert space tool began and the pointer. */
    private placeSpaceBand() {
        const drag = this.spaceDrag;
        this.spaceBand.hidden = !drag?.moving;
        if (!drag?.moving) return;
        const horizontal = drag.axis === "x";
        const view = this.getView();
        const start = `${Math.min(drag.at, drag.to) * view.zoom + (horizontal ? view.x : view.y)}px`;
        const size = `${Math.abs(drag.to - drag.at) * view.zoom}px`;
        this.spaceBand.dataset.axis = drag.axis;
        Object.assign(this.spaceBand.style, horizontal
            ? { left: start, width: size, top: "", height: "" }
            : { top: start, height: size, left: "", width: "" });
    }

    /** Shows the cross of the insert space tool at `at`, in world units, or hides it for `undefined`. */
    private moveSpaceCross(at: { x: number, y: number } | undefined) {
        this.spaceCrossAt = at;
        this.spaceCross.hidden = !at;
        if (!at) return;
        const { zoom, x, y } = this.getView();
        this.spaceCross.style.setProperty("--x", `${at.x * zoom + x}px`);
        this.spaceCross.style.setProperty("--y", `${at.y * zoom + y}px`);
    }

    /**
     * Starts the gesture of the select tool for the pointer of `e`. On the selection, its bar or
     * a handle, it drags the selection. On a stroke or an image, it selects it and drags it, and
     * with Shift, adds it to the selection or takes it out. Elsewhere it draws a lasso, which with
     * Shift adds to the selection, except that a finger pans unless fingers draw. A second tap on
     * an image starts to edit its crop. While a crop is edited, a press drags its sides or its
     * picture, and a press outside it keeps it.
     */
    private selectMode(e: PointerEvent): Mode | undefined {
        const { x, y } = this.toWorld(e.clientX, e.clientY);
        if (this.crop) {
            if (this.crop.layer.beginDrag(e, x, y)) return "crop";
            this.finishCrop();
            return undefined;
        }
        const hit = this.hitObject(x, y);
        this.imagePress = hit && isImage(hit) && !e.shiftKey
            ? { image: hit, x: e.clientX, y: e.clientY, moved: false }
            : undefined;
        if (!e.shiftKey && this.selection.beginDrag(e, x, y)) return "transform";
        if (hit && e.shiftKey && this.selection.has(hit)) {
            this.selection.remove(hit);
            return undefined;
        }
        if (hit) {
            if (e.shiftKey) this.selection.add([ hit ]);
            else if (!this.selection.has(hit)) this.selection.set([ hit ]);
            this.selection.beginDrag(e, x, y, true);
            return "transform";
        }
        if (!e.shiftKey) this.selection.clear();
        if (e.pointerType === "touch" && !this.fingerDrawing) return "pan";
        this.lassoAdds = e.shiftKey;
        this.selection.beginLasso(x, y);
        return "lasso";
    }

    /** Reports whether the buttons of a pen, hovering or on the screen, make it erase. */
    private trackPenButtons(e: PointerEvent) {
        if (e.pointerType === "pen") this.setPenErasing(isPenErasing(e));
    }

    private setPenErasing(erasing: boolean) {
        if (erasing === this.penErasing) return;
        this.penErasing = erasing;
        this.reportState();
    }

    private inkMode(e: PointerEvent): Mode {
        return this.tool === "eraser" || (e.pointerType === "pen" && isPenErasing(e)) ? "erase" : "draw";
    }

    private setMode(mode: Mode) {
        if (mode === this.mode) return;
        this.mode = mode;
        this.options.onModeChange?.(mode);
    }

    private begin(mode: Mode, e: PointerEvent) {
        e.preventDefault();
        this.applyPendingPan();
        this.container.setPointerCapture(e.pointerId);
        this.setMode(mode);
        this.activePointerId = e.pointerId;
        this.activePointerType = e.pointerType;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.panRemainderX = 0;
        this.panRemainderY = 0;
        this.panStart = mode === "pan" && e.pointerType !== "touch" ? { x: e.clientX, y: e.clientY } : undefined;
        if (mode === "draw" || mode === "erase" || mode === "transform") {
            this.options.onGesture();
            clearInterval(this.gestureTimer);
            this.gestureTimer = setInterval(() => this.options.onGesture(), GESTURE_INTERVAL);
        }

        if (mode === "draw") {
            const tool = this.tool === "highlighter" ? "highlighter" : "pen";
            this.liveStroke.start(e, {
                tool,
                color: this.color,
                size: tool === "highlighter" ? this.size * HIGHLIGHTER_WIDTH_FACTOR : this.size,
                order: this.nextOrder,
                sensitivity: tool === "highlighter" ? undefined : this.sensitivity,
                at: Date.now()
            });
        } else if (mode === "erase") {
            this.erased = [];
            this.erasePieces.clear();
            this.eraserRing.hidden = e.pointerType === "mouse";
            this.moveEraserRing(e);
            this.eraseAlong(e.clientX, e.clientY, e.clientX, e.clientY);
        }
    }

    private onPointerMove(e: PointerEvent) {
        // The second copy would look like a move of no length, which drops the predicted points.
        const last = this.lastMove;
        if (last && last.pointerId === e.pointerId && last.timeStamp === e.timeStamp
            && last.clientX === e.clientX && last.clientY === e.clientY) {
            return;
        }
        this.lastMove = { pointerId: e.pointerId, timeStamp: e.timeStamp, clientX: e.clientX, clientY: e.clientY };
        this.trackPenButtons(e);
        this.notePen(e);
        if (this.ignoredTouches.has(e.pointerId)) return;
        const touch = e.pointerType === "touch" ? this.touches.get(e.pointerId) : undefined;
        if (touch) {
            touch.x = e.clientX;
            touch.y = e.clientY;
            if (!touch.moved && !isWithinSlop(touch)) {
                touch.moved = true;
                this.twoFingerTapStart = undefined;
            }
        }

        if (this.mode === "pinch") {
            const { x, y, distance } = this.getPinch();
            const spread = Math.abs(distance - this.pinchStartDistance);
            if (!this.pinchZooms && spread > PINCH_ZOOM_SLOP) {
                this.pinchZooms = true;
                this.pinchDistance = distance;
            }
            if (this.pinchZooms && this.pinchDistance > 0 && distance > 0) {
                const origin = this.toDevice(x, y);
                this.zoomAround(origin.x, origin.y, distance / this.pinchDistance);
            }
            if ([ ...this.touches.values() ].some(({ moved }) => moved)) {
                this.panByClient(x - this.lastX, y - this.lastY);
            }
            this.pinchDistance = distance;
            this.lastX = x;
            this.lastY = y;
            return;
        }

        if (this.activePointerId === undefined) {
            const hovers = this.insertsSpace() && e.pointerType !== "touch";
            this.moveSpaceCross(hovers ? this.toWorld(e.clientX, e.clientY) : undefined);
        }
        if (e.pointerId !== this.activePointerId) return;

        if (this.mode === "draw") {
            this.liveStroke.move(e, this.lastX, this.lastY);
        } else if (this.mode === "erase") {
            this.moveEraserRing(e);
            this.eraseAlong(this.lastX, this.lastY, e.clientX, e.clientY);
        } else if (this.mode === "crop") {
            const { x, y } = this.toWorld(e.clientX, e.clientY);
            this.crop?.layer.moveDrag(x, y);
        } else if (this.mode === "lasso" || this.mode === "transform") {
            const press = this.imagePress;
            if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP) press.moved = true;
            const { x, y } = this.toWorld(e.clientX, e.clientY);
            if (this.mode === "lasso") this.selection.extendLasso(x, y);
            else if (this.spaceDrag) this.moveSpaceDrag(e, x, y);
            else this.selection.moveDrag(x, y, e.shiftKey);
        } else if (this.mode === "pan" && (!touch || touch.moved) && this.isPastPanSlop(e)) {
            this.panByClient(e.clientX - this.lastX, e.clientY - this.lastY);
        }
        this.lastX = e.clientX;
        this.lastY = e.clientY;
    }

    private onPointerEnd(e: PointerEvent) {
        this.trackPenButtons(e);
        this.notePen(e);
        if (this.ignoredTouches.delete(e.pointerId)) return;
        // Browsers cancel a touch that the system takes for a palm, sometimes after it has moved.
        const isTouchGesture = this.mode === "pan" || this.mode === "pinch";
        if (e.type === "pointercancel" && this.touches.has(e.pointerId) && isTouchGesture) {
            this.rejectTouches(true);
            this.ignoredTouches.delete(e.pointerId);
            return;
        }
        this.touches.delete(e.pointerId);
        if (this.twoFingerTapStart !== undefined && this.touches.size === 0) {
            const isTap = performance.now() - this.twoFingerTapStart < TWO_FINGER_TAP_TIME
                && e.type !== "pointercancel";
            this.twoFingerTapStart = undefined;
            if (isTap && this.twoFingerUndo && !this.readOnly) this.undo();
        }

        if (this.mode === "pinch") {
            if (this.touches.size < 2) {
                this.setMode("idle");
                this.activePointerType = undefined;
            }
            return;
        }
        if (e.pointerId !== this.activePointerId) return;

        if (this.mode === "draw" && this.liveStroke.active) {
            if (e.type === "pointercancel") {
                this.cancelGesture();
                return;
            }
            this.commitLiveStroke();
        } else if (this.mode === "erase" && this.erased.length) {
            this.pushHistory({ added: [ ...this.erasePieces ], removed: this.erased });
            this.erased = [];
            this.erasePieces.clear();
            this.updatePageCount();
            this.options.onChange();
        } else if (this.mode === "lasso") {
            const lasso = this.selection.endLasso();
            if (lasso && e.type !== "pointercancel") this.selectInLasso(lasso, this.lassoAdds);
        } else if (this.mode === "crop") {
            this.crop?.layer.endDrag();
        } else if (this.mode === "transform") {
            if (e.type === "pointercancel") {
                this.selection.cancelDrag();
            } else {
                const transform = this.selection.endDrag();
                if (transform) this.transformSelection(transform);
                else if (this.imagePress && !this.imagePress.moved) this.tapImage(this.imagePress.image);
            }
            this.endSpaceDrag();
        }
        this.endGesture();
    }

    /** Zooms with Ctrl or Cmd held, pans otherwise. */
    wheel(e: WheelEvent) {
        e.preventDefault();

        const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
        if (e.ctrlKey || e.metaKey) {
            const origin = this.toDevice(e.clientX, e.clientY);
            this.zoomAround(origin.x, origin.y, Math.exp(-e.deltaY * unit * 0.002));
        } else if (e.shiftKey) {
            this.panByClient(-e.deltaY * unit, 0);
        } else {
            this.panByClient(-e.deltaX * unit, -e.deltaY * unit);
        }
    }

    /** Whether a pen or a mouse that pans has moved past `PEN_SLOP`, which a finger tracks itself. */
    private isPastPanSlop(e: PointerEvent) {
        const start = this.panStart;
        if (!start) return true;
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) <= PEN_SLOP) return false;
        this.panStart = undefined;
        return true;
    }

    private getPinch() {
        const [ a, b ] = [ ...this.touches.values() ];
        return {
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            distance: Math.hypot(a.x - b.x, a.y - b.y)
        };
    }

    private cancelGesture() {
        this.liveStroke.cancel();
        this.selection.cancelLasso();
        this.selection.cancelDrag();
        this.endSpaceDrag();
        if (this.erased.length) {
            this.applyHistory({ added: this.erased, removed: [ ...this.erasePieces ] });
            this.erased = [];
            this.erasePieces.clear();
        }
        this.endGesture();
    }

    private endGesture() {
        this.eraserRing.hidden = true;
        clearInterval(this.gestureTimer);
        this.gestureTimer = undefined;
        this.setMode("idle");
        this.activePointerId = undefined;
        this.activePointerType = undefined;
        this.pdf.resume();
    }

    //#endregion

    //#region Drawing and erasing

    private commitLiveStroke() {
        const finished = this.liveStroke.finish();
        if (!finished) return;
        const { stroke: live, drawn } = finished;

        // Undoing a stroke that a hold made a shape of first gives back the stroke as it was drawn.
        // The shape is another stroke, with an `id` of its own.
        const original = drawn && createStroke(drawn);
        if (original) {
            this.nextOrder++;
            this.pushHistory({ added: [ original ], removed: [] });
        }
        const id = original ? undefined : live.id;
        const stroke = createStroke({ ...live, id, order: this.takeOrder() });
        this.strokes.add(stroke);
        this.index.add(stroke);
        this.thumbnail.add(stroke);
        this.pushHistory({ added: [ stroke ], removed: original ? [ original ] : [] });

        this.tiles.drawOver(stroke.bounds, (ctx) => this.fillStroke(ctx, stroke));
        this.paintInkOverlays(stroke.bounds);
        this.updatePageCount();
        this.options.onChange();
    }

    private moveEraserRing(e: PointerEvent) {
        if (this.eraserRing.hidden) return;
        const rect = this.container.getBoundingClientRect();
        this.eraserRing.style.transform = `translate(${e.clientX - rect.left}px, ${e.clientY - rect.top}px)`;
    }

    private eraseAlong(fromX: number, fromY: number, toX: number, toY: number) {
        const from = this.toWorld(fromX, fromY);
        const to = this.toWorld(toX, toY);
        const radius = ERASER_RADIUS / this.zoom;
        const candidates = this.index.query({
            minX: Math.min(from.x, to.x) - radius,
            minY: Math.min(from.y, to.y) - radius,
            maxX: Math.max(from.x, to.x) + radius,
            maxY: Math.max(from.y, to.y) + radius
        });

        for (const stroke of candidates) {
            const pieces = this.eraserMode === "partial"
                ? splitStroke(stroke, from.x, from.y, to.x, to.y, radius)
                : strokeHitsSegment(stroke, from.x, from.y, to.x, to.y, radius) ? [] : undefined;
            if (!pieces) continue;
            this.strokes.delete(stroke);
            this.index.remove(stroke);
            this.thumbnail.markChanged(stroke);
            // A piece that this erase made and now removes was never in the note.
            if (!this.erasePieces.delete(stroke)) this.erased.push(stroke);
            for (const piece of pieces) {
                this.strokes.add(piece);
                this.index.add(piece);
                this.thumbnail.markChanged(piece);
                this.erasePieces.add(piece);
            }
            this.redrawBounds(stroke.bounds);
        }
    }

    /**
     * Pushes `entry` on the history to undo, after the edits of boxes before it unless
     * `commitsBoxEdits` is false, as for the step of those edits themselves.
     */
    private pushHistory(entry: HistoryEntry, commitsBoxEdits = true) {
        if (commitsBoxEdits) this.commitBoxEdits();
        this.undoStack.push(entry);
        this.redoStack = [];
        this.reportState();
    }

    /** Makes `entry` a step to undo and applies it. */
    private record(entry: HistoryEntry) {
        this.pushHistory(entry);
        this.applyHistory(entry);
    }

    private applyHistory({
        added, removed, addedImages = [], removedImages = [], addedBoxes = [], removedBoxes = []
    }: HistoryEntry) {
        const removedObjects = new Set<SelectableObject>([ ...removed, ...removedImages, ...removedBoxes ]);
        // Objects put back in the place of selected ones, as by undoing a move, are selected.
        const reselect = [ ...removedObjects ].some((object) => this.selection.has(object));
        for (const image of removedImages) {
            this.images.remove(image);
            this.thumbnail.markChanged(image);
        }
        for (const image of addedImages) {
            this.images.add(image);
            this.thumbnail.markChanged(image);
        }
        for (const stroke of removed) {
            this.strokes.delete(stroke);
            this.index.remove(stroke);
            this.thumbnail.markChanged(stroke);
            this.redrawBounds(stroke.bounds);
        }
        for (const stroke of added) {
            this.strokes.add(stroke);
            this.index.add(stroke);
            this.thumbnail.markChanged(stroke);
            this.redrawBounds(stroke.bounds);
        }
        if (addedBoxes.length || removedBoxes.length) this.replaceBoxes(removedBoxes, addedBoxes);
        if (reselect) this.reselect(removedObjects, [ ...added, ...addedImages, ...addedBoxes ]);
        this.updatePageCount();
    }

    /** Selects `added` in the place of the selected objects among `removed`. */
    private reselect(removed: Set<SelectableObject>, added: SelectableObject[]) {
        const { strokes, images, texts, notes } = this.selection.getObjects();
        this.selection.set([
            ...[ ...strokes, ...images, ...texts, ...notes ].filter((object) => !removed.has(object)),
            ...added
        ]);
    }

    /** How many pages the note shows: its sheets with a size of their own at least. */
    private countPages() {
        return Math.max(this.pages.getPageCount(this.getItems()), this.pages.sizes.length);
    }

    /**
     * The strokes, the images and the boxes, for what needs only their bounds. A text box counts
     * by its top edge as it is turned, as the surface does not know how tall its text is.
     */
    private *getItems(): Iterable<{ bounds: Bounds }> {
        yield* this.strokes;
        yield* this.images.getAll();
        for (const text of this.texts) {
            yield { bounds: getTurnedBounds(text, 0) };
        }
        for (const note of this.notes) {
            yield { bounds: getTurnedBounds(note, note.height) };
        }
    }

    /** Adds an empty page after the last one holding an object, or drops the pages after it. */
    private updatePageCount() {
        const count = this.countPages();
        if (count === this.pageCount) return;
        const from = Math.min(count, this.pageCount);
        const to = Math.max(count, this.pageCount);
        this.pageCount = count;
        this.reportState();
        if (this.layout === "pages") {
            this.redrawBounds({
                minX: -Infinity, minY: this.pages.getPageTop(from) - PAGE_GAP,
                maxX: Infinity, maxY: this.pages.getPageTop(to)
            });
        }
    }

    //#endregion

    //#region View

    private zoomAround(deviceX: number, deviceY: number, factor: number) {
        this.applyPendingPan();
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom * factor));
        if (zoom === this.zoom) return;
        clearTimeout(this.settleTimer);
        this.settleTimer = setTimeout(() => {
            this.tiles.settle();
            this.paintInkOverlays();
        }, ZOOM_SETTLE_DELAY);

        const applied = zoom / this.zoom;
        this.tx = Math.round(deviceX - (deviceX - this.tx) * applied);
        this.ty = Math.round(deviceY - (deviceY - this.ty) * applied);
        this.zoom = zoom;
        this.showTiles();
        this.liveStroke.redraw();
        this.placeOverlays();
        this.options.onViewChange?.();
        this.zoomReportTimer ??= setTimeout(() => {
            this.zoomReportTimer = undefined;
            this.reportState();
        }, ZOOM_REPORT_INTERVAL);
    }

    /**
     * Pans the view in the next animation frame. Pointers and wheels report several moves per
     * frame, and each one would move the tiles again.
     */
    private panByClient(dx: number, dy: number) {
        this.pendingPanX += dx;
        this.pendingPanY += dy;
        this.panFrame ??= requestAnimationFrame(() => {
            this.panFrame = undefined;
            this.applyPendingPan();
        });
    }

    private applyPendingPan() {
        if (this.panFrame !== undefined) cancelAnimationFrame(this.panFrame);
        this.panFrame = undefined;
        const dx = this.pendingPanX;
        const dy = this.pendingPanY;
        this.pendingPanX = 0;
        this.pendingPanY = 0;
        if (dx === 0 && dy === 0) return;

        const deviceX = dx * this.dpr + this.panRemainderX;
        const deviceY = dy * this.dpr + this.panRemainderY;
        const wholeX = Math.trunc(deviceX);
        const wholeY = Math.trunc(deviceY);
        this.panRemainderX = deviceX - wholeX;
        this.panRemainderY = deviceY - wholeY;
        if (wholeX === 0 && wholeY === 0) return;

        this.tx += wholeX;
        this.ty += wholeY;
        this.showTiles();
        this.liveStroke.redraw();
        this.placeOverlays();
        this.options.onViewChange?.();
        if (this.getVisiblePage() !== this.reportedPage) this.reportState();
    }

    private resize() {
        const rect = this.container.getBoundingClientRect();
        this.dpr = window.devicePixelRatio || 1;
        const width = Math.max(1, Math.round(rect.width * this.dpr));
        const height = Math.max(1, Math.round(rect.height * this.dpr));
        if (width === this.viewWidth && height === this.viewHeight) return;

        // The view keeps its middle in place, as when the note goes fullscreen.
        if (this.sized) {
            this.tx += Math.round((width - this.viewWidth) / 2);
            this.ty += Math.round((height - this.viewHeight) / 2);
        }
        this.sized = true;
        this.viewWidth = width;
        this.viewHeight = height;
        this.tiles.resize(width, height, this.dpr);
        this.liveStroke.resize(width, height);
        this.cancelZoomSettle();
        if (this.pendingView && width > 1 && height > 1) {
            this.showView(this.pendingView);
            return;
        }
        this.redrawAll();
        this.liveStroke.redraw();
        this.placeOverlays();
        this.options.onViewChange?.();
        if (this.getVisiblePage() !== this.reportedPage) this.reportState();
    }

    private reportState() {
        this.reportedPage = this.getVisiblePage();
        this.options.onStateChange({
            zoom: this.zoom,
            paper: this.paper,
            lightPaper: this.lightPaper,
            layout: this.layout,
            canUndo: this.undoStack.length > 0 || !!this.crop,
            canRedo: this.redoStack.length > 0,
            penErasing: this.penErasing,
            page: this.reportedPage,
            pageCount: this.pageCount,
            hasSelection: !this.selection.isEmpty,
            isCropping: !!this.crop,
            selectionStyle: this.getSelectionStyle(),
            pdfs: this.getPdfs()
        });
    }

    private getVisiblePage() {
        const scale = this.zoom * this.dpr;
        const top = -this.ty / scale;
        return this.pages.getVisiblePage(top, top + this.viewHeight / scale, this.pageCount);
    }

    private toDevice(clientX: number, clientY: number) {
        const rect = this.container.getBoundingClientRect();
        return { x: (clientX - rect.left) * this.dpr, y: (clientY - rect.top) * this.dpr };
    }

    /** What `TechnicalInfo` shows of the surface. Each call starts the mean of `strokeDrawTime` again. */
    getStats(): InkStats {
        return {
            strokes: this.strokes.size,
            tiles: this.tiles.tileCount,
            width: this.viewWidth,
            height: this.viewHeight,
            dpr: this.dpr,
            strokeDrawTime: this.liveStroke.takeDrawStats()
        };
    }

    //#region Boxes

    getTextBoxes() {
        return this.texts;
    }

    getNoteBoxes() {
        return this.notes;
    }

    /** Adds `boxes` in one step to undo, and selects them. */
    addBoxes(boxes: InkBox[]) {
        if (!boxes.length) return;
        this.record({ added: [], removed: [], addedBoxes: boxes });
        this.selection.set(boxes);
        this.options.onChange();
    }

    /** Adds `box`, a text box about to be typed in, as an edit that `commitBoxEdits()` records. */
    beginTextBox(box: InkTextBox) {
        this.editBox(undefined, box);
    }

    /**
     * Changes the text box `id`, as its text is typed or its width dragged, or with `null`, removes
     * it, as an edit that `commitBoxEdits()` records.
     */
    editTextBox(id: string, changes: Partial<InkTextBox> | null) {
        const box = this.texts.find((text) => text.id === id);
        if (box) this.editBox(box, changes ? { ...box, ...changes } : undefined);
    }

    /** Changes the note box `id`, as its size is dragged, as an edit that `commitBoxEdits()` records. */
    editNoteBox(id: string, changes: Partial<InkNoteBox>) {
        const box = this.notes.find((note) => note.id === id);
        if (box) this.editBox(box, { ...box, ...changes });
    }

    /**
     * Makes the edits of boxes since the last call one step to undo, as when the text of a box is
     * no longer edited, or with `textBoxId`, the edits of that text box alone, leaving those of the
     * next box the text tool already added to its own step. A box that the edits added and then
     * removed leaves no step.
     */
    commitBoxEdits(textBoxId?: string) {
        const addedBoxes: InkBox[] = [];
        const removedBoxes: InkBox[] = [];
        for (const [ key, before ] of this.boxEdits) {
            if (textBoxId !== undefined && key !== `text:${textBoxId}`) continue;
            this.boxEdits.delete(key);
            const after = [ ...this.texts, ...this.notes ].find((box) => getBoxKey(box) === key);
            if (after === before) continue;
            if (before) removedBoxes.push(before);
            if (after) addedBoxes.push(after);
        }
        if (addedBoxes.length || removedBoxes.length) {
            this.pushHistory({ added: [], removed: [], addedBoxes, removedBoxes }, false);
        }
    }

    /**
     * Takes a press of the select tool on `box`, which is outside the paper: with Shift, adds the
     * box to the selection or takes it out. Otherwise, selects it unless it is selected, and with
     * `drag`, starts to move the selection with the pointer.
     */
    pressBox(e: PointerEvent, box: InkBox, drag: boolean) {
        const shown = [ ...this.texts, ...this.notes ].find((other) => getBoxKey(other) === getBoxKey(box));
        if (!shown || !this.selects() || this.mode !== "idle") return;
        if (e.shiftKey) {
            if (this.selection.has(shown)) this.selection.remove(shown);
            else this.selection.add([ shown ]);
            return;
        }
        if (!this.selection.has(shown)) this.selection.set([ shown ]);
        if (!drag) return;
        const { x, y } = this.toWorld(e.clientX, e.clientY);
        this.selection.beginDrag(e, x, y, true);
        this.begin("transform", e);
    }

    /** Places the selection again around its boxes, as they are laid out once more. */
    refreshSelection() {
        this.selection.refresh();
    }

    /** Replaces `before` with `after`, adds `after` or removes `before`, as an edit to record later. */
    private editBox(before: InkBox | undefined, after: InkBox | undefined) {
        for (const box of [ before, after ]) {
            if (box && !this.boxEdits.has(getBoxKey(box))) this.boxEdits.set(getBoxKey(box), before);
        }
        this.replaceBoxes(before ? [ before ] : [], after ? [ after ] : []);
        if (before && this.selection.has(before)) this.reselect(new Set([ before ]), after ? [ after ] : []);
        this.updatePageCount();
        this.options.onChange();
    }

    private replaceBoxes(removed: InkBox[], added: InkBox[]) {
        for (const box of [ ...removed, ...added ]) {
            if (isTextBox(box)) this.thumbnail.markChanged({ bounds: getUnmeasuredBounds(box) });
        }
        const kept = (box: InkBox) => !removed.includes(box);
        const byOrder = (a: InkBox, b: InkBox) => a.order - b.order;
        this.texts = [ ...this.texts.filter(kept), ...added.filter(isTextBox) ].sort(byOrder);
        this.notes = [ ...this.notes.filter(kept), ...added.filter(isNoteBox) ].sort(byOrder);
        this.options.onBoxesChange?.();
    }

    /** The bounds of `box`, a text box as tall as it is laid out and as it is turned. */
    private getBoxBounds(box: InkBox): Bounds {
        return getTurnedBounds(box, this.getBoxHeight(box));
    }

    private getBoxHeight(box: InkBox) {
        return isTextBox(box) ? this.options.getTextBoxLayout?.(box)?.height ?? 0 : box.height;
    }

    //#endregion

    toWorld(clientX: number, clientY: number) {
        const device = this.toDevice(clientX, clientY);
        const scale = this.zoom * this.dpr;
        return { x: (device.x - this.tx) / scale, y: (device.y - this.ty) / scale };
    }

    //#endregion

    //#region Rendering

    private cancelZoomSettle() {
        clearTimeout(this.settleTimer);
        this.settleTimer = undefined;
    }

    private showTiles() {
        this.tiles.show({ scale: this.zoom * this.dpr, tx: this.tx, ty: this.ty });
    }

    private applyLightPaper(lightPaper: boolean) {
        this.lightPaper = lightPaper;
        this.container.classList.toggle("light-paper", lightPaper);
    }

    private redrawAll() {
        const style = getComputedStyle(this.container);
        this.autoColor = style.color;
        this.backgroundColor = style.backgroundColor;
        const isDark = isDarkColor(style.backgroundColor);
        if (isDark !== this.isDark) this.inkColors.clear();
        this.isDark = isDark;
        this.deskColor = style.getPropertyValue("--note-list-view-content-background").trim() || undefined;
        this.edgeColor =
            style.getPropertyValue("--handwriting-page-edge-color").trim() || undefined;
        this.paperColor = style.getPropertyValue("--handwriting-paper-color").trim() || undefined;
        this.tiles.setBackdrop(this.layout === "infinite"
            ? this.backgroundColor
            : this.deskColor ?? `color-mix(in srgb, ${this.autoColor} ${DESK_ALPHA * 100}%, ${this.backgroundColor})`);
        this.tiles.redraw({ scale: this.zoom * this.dpr, tx: this.tx, ty: this.ty });
        this.paintInkOverlays();
    }

    private redrawBounds(bounds: Bounds) {
        this.tiles.invalidate(bounds);
        this.paintInkOverlays(bounds);
    }

    /**
     * Shows the ink that crosses `area` on `canvas`, which lies over that part of the paper, turned
     * with it, and keeps it up to date until `removeInkOverlay()`. The tiles hold the paper and the
     * ink as one, so what lies over the paper covers its ink, which the canvas draws again.
     */
    setInkOverlay(canvas: HTMLCanvasElement, area: InkOverlayArea) {
        this.inkOverlays.set(canvas, area);
        this.paintInkOverlay(canvas, area);
    }

    removeInkOverlay(canvas: HTMLCanvasElement) {
        this.inkOverlays.delete(canvas);
    }

    /** Draws the ink overlays again: those that cross `changed`, or all of them. */
    private paintInkOverlays(changed?: Bounds) {
        for (const [ canvas, area ] of this.inkOverlays) {
            if (!changed || boundsIntersect(getTurnedBounds(area, area.height), changed)) this.paintInkOverlay(canvas, area);
        }
    }

    private paintInkOverlay(canvas: HTMLCanvasElement, area: InkOverlayArea) {
        const { x, y, width, height, rotation } = area;
        const scale = Math.min(this.zoom * this.dpr, MAX_OVERLAY_SIDE / Math.max(width, height));
        const [ pixelWidth, pixelHeight ] = [ Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)) ];
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

        const ctx = getContext(canvas);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, pixelWidth, pixelHeight);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        if (rotation) ctx.rotate(-rotation);
        ctx.translate(-x, -y);
        for (const stroke of this.index.query(getTurnedBounds(area, height))) {
            if (!this.selection.hides(stroke)) this.fillStroke(ctx, stroke);
        }
    }

    /**
     * Paints a rectangle of `ctx`, in device pixels, with the paper and the content of the world
     * drawn at `scale` with its origin at `tx, ty`.
     */
    private paintRegion(
        ctx: CanvasRenderingContext2D, scale: number, tx: number, ty: number,
        x: number, y: number, width: number, height: number
    ) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.clip();
        drawPaper(ctx, x, y, width, height, this.getPaperScene(scale, tx, ty));
        ctx.setTransform(scale, 0, 0, scale, tx, ty);

        const bounds = {
            minX: (x - tx) / scale,
            minY: (y - ty) / scale,
            maxX: (x + width - tx) / scale,
            maxY: (y + height - ty) / scale
        };
        this.pdf.draw(ctx, bounds, this.isDark);
        const hides = (image: InkImage) => image === this.crop?.image || this.selection.hides(image);
        this.images.draw(ctx, bounds, this.autoColor, hides);
        for (const stroke of this.index.query(bounds)) {
            if (!this.selection.hides(stroke)) this.fillStroke(ctx, stroke);
        }
        ctx.restore();
    }

    /** The note's paper as `drawPaper()` draws it at `scale` with the world origin at `tx, ty`. */
    private getPaperScene(scale: number, tx: number, ty: number): PaperScene {
        return {
            paper: this.paper,
            layout: this.layout,
            pages: this.pages,
            pageCount: this.pageCount,
            tx,
            ty,
            scale,
            dpr: this.dpr,
            textColor: this.autoColor,
            backgroundColor: this.backgroundColor,
            deskColor: this.deskColor,
            edgeColor: this.edgeColor,
            paperColor: this.paperColor
        };
    }

    private applyWorldTransform(ctx: CanvasRenderingContext2D) {
        const scale = this.zoom * this.dpr;
        ctx.setTransform(scale, 0, 0, scale, this.tx, this.ty);
    }

    private fillStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
        applyStrokePaint(ctx, getStrokePaint(stroke.tool, this.isDark));
        ctx.fillStyle = this.getInkColor(stroke.color);
        ctx.fill(getStrokePath(stroke));
        applyStrokePaint(ctx, NORMAL_PAINT);
    }

    /**
     * Returns the color that ink of `color` is drawn in: the text color for `AUTO_COLOR`, and
     * otherwise the color as `adaptInkColor()` adapts it to the theme. The saved color is kept.
     */
    private getInkColor(color: string) {
        if (color === AUTO_COLOR) return this.autoColor;
        let drawn = this.inkColors.get(color);
        if (drawn === undefined) {
            drawn = adaptInkColor(color, this.isDark);
            this.inkColors.set(color, drawn);
        }
        return drawn;
    }

    //#endregion
}

/** Returns the step that undoes `entry`. */
function reverse(entry: HistoryEntry): HistoryEntry {
    return {
        added: entry.removed,
        removed: entry.added,
        addedImages: entry.removedImages,
        removedImages: entry.addedImages,
        addedBoxes: entry.removedBoxes,
        removedBoxes: entry.addedBoxes
    };
}

/**
 * The bounds that a text box can reach before it is measured, as its height is not known: below
 * its top edge, or anywhere for a box that is turned.
 */
function getUnmeasuredBounds({ x, y, width, rotation }: InkTextBox): Bounds {
    if (rotation) return { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };
    return { minX: x, minY: y, maxX: x + width, maxY: Infinity };
}

/** A key of `box` that tells a text box from a note box of the same ID. */
function getBoxKey(box: InkBox) {
    return `${isTextBox(box) ? "text" : "note"}:${box.id}`;
}

/**
 * How far a pointer of `pointerType` moves, in CSS pixels, before it pans: a press that stays
 * within it is a tap.
 */
export function getPanSlop(pointerType: string) {
    return pointerType === "touch" ? TOUCH_SLOP : PEN_SLOP;
}

/** Whether the eraser end or the barrel button of the pen of `e` is pressed. */
function isPenErasing(e: PointerEvent) {
    return (e.buttons & (PEN_ERASER_BUTTON | PEN_BARREL_BUTTON)) !== 0;
}

/** Whether a computed color, `rgb(r, g, b)` or `color(srgb r g b)`, is nearer to black than to white. */
export function isDarkColor(color: string) {
    const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    if (channels.length < 3) return false;
    const range = color.startsWith("rgb") ? 255 : 1;
    return (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]) / range < 0.5;
}

function isWithinSlop(touch: TouchPoint) {
    return Math.hypot(touch.x - touch.downX, touch.y - touch.downY) <= TOUCH_SLOP;
}
