import "./Handwriting.css";

import { HANDWRITING_FORMAT_VERSION } from "@triliumnext/commons/src/lib/handwriting.js";
import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import clsx from "clsx";
import { createPortal, type TargetedKeyboardEvent } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import appContext from "../../../components/app_context";
import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import server from "../../../services/server";
import toast from "../../../services/toast";
import { escapeHtml } from "../../../services/utils";
import Admonition from "../../react/Admonition";
import FormFileUpload from "../../react/FormFileUpload";
import { TREE_CLIPBOARD_TYPE } from "../../react/hooks/drag";
import { type SavedData, useEditorSpacedUpdate } from "../../react/hooks/editor";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabelBoolean } from "../../react/hooks/note";
import { useEffectiveReadOnly } from "../../react/hooks/note_context";
import { useTriliumOption, useTriliumOptionBool, useTriliumOptionInt } from "../../react/hooks/options";
import OverlayControlGroup, {
    OverlayControlButton, OverlayFullscreenButton, ZoomControls
} from "../../react/OverlayControlGroup";
import TechnicalInfo, { type TechnicalFigures, useTechnicalInfoShown } from "../../react/TechnicalInfo";
import { useNoteFullscreen } from "../helpers/note_fullscreen";
import { TypeWidgetProps } from "../type_widget";
import { getBooxInkPlugin, useBooxInk } from "./boox_ink";
import {
    exportThumbnail, getDroppedNoteIds, getImageFiles, getThumbnailRow, isPdf, loadPicture, uploadImage, uploadPdf
} from "./handwriting_files";
import HandwritingToolbar, { type NoteTool, TOOLS, type WritingHand } from "./HandwritingToolbar";
import {
    createObjectId, DEFAULT_PRESSURE_SENSITIVITY, hasObjects, type InkDocument, type InkNoteBox, type InkTextBox, type InkTool,
    type InkView, parseInkDocument
} from "./ink_document";
import { useInkPalette } from "./ink_palette";
import { openPdf } from "./ink_pdf";
import InkSurface, { type EraserMode, HIGHLIGHTER_WIDTH_FACTOR, type InkSurfaceState } from "./ink_surface";
import TextBoxMeasurer from "./ink_text";
import {
    EraserRail, InkRail, type InkSettings, MAX_SIZE, MIN_SIZE, SIZE_STEP, useInkSettings
} from "./InkRails";
import NoteBoxLayer, { createNoteBoxes } from "./NoteBoxLayer";
import TextBoxLayer, {
    type BoxDrag, DEFAULT_TEXT_BOX_WIDTH, isInEditedBox, isInTextBox, showLayerView
} from "./TextBoxLayer";

/** The view of each note left in this session, which reopening the note shows again. */
const sessionViews = new Map<string, InkView>();

/**
 * The clipboard format of strokes and images copied from a handwriting note: the JSON of
 * `ClipboardInk`.
 */
const INK_CLIPBOARD_TYPE = "application/x-trilium-handwriting";

interface ClipboardInk {
    /** The note copied from, as only that note can show its images. */
    noteId: string | undefined;
    /** The content that `InkSurface.copySelection()` returns. */
    content: string;
}

/** The version of the thumbnail that each save sends. */
const thumbnailVersions = new WeakMap<SavedData, number>();

/** A drawing of a text note, shown in place of the content of a handwriting note. */
export interface HandwritingDrawing {
    /** Tells the drawings opened in this session apart. */
    id: string;
    /** The content to start from. */
    content: string;
    /** Whether it starts on light paper in any theme, as `#alwaysLight` keeps a handwriting note. */
    lightPaper: boolean;
    /** Called with each change, which nothing saves until the drawing closes. */
    onChange(): void;
    /** Called with the content, and whether its paper is always light, once the user is done. */
    onClose(content: string, lightPaper: boolean): void;
}

interface HandwritingProps extends Pick<TypeWidgetProps, "note" | "noteContext"> {
    /** Edits this drawing instead of `note`, which then only owns the images and PDFs added. */
    drawing?: HandwritingDrawing;
}

export default function Handwriting({ note: ownerNote, noteContext, drawing }: HandwritingProps) {
    /** The handwriting note shown, or `undefined` for a drawing, which has no note of its own. */
    const note = drawing ? undefined : ownerNote;
    const documentId = drawing?.id ?? note?.noteId;
    const drawingRef = useRef(drawing);
    drawingRef.current = drawing;
    const surfaceElRef = useRef<HTMLDivElement>(null);
    const [ containerEl, setContainerEl ] = useState<HTMLDivElement | null>(null);
    const [ isFullscreen, isPageFullscreen, toggleFullscreen ] = useNoteFullscreen(containerEl, documentId);
    const surfaceRef = useRef<InkSurface | undefined>(undefined);
    /** The surface once it exists, for what is rendered into it. */
    const [ shownSurface, setShownSurface ] = useState<InkSurface>();
    const [ showsTechnicalInfo, setShowsTechnicalInfo ] = useTechnicalInfoShown();
    const [ drawnDoc ] = useState(() => drawing && parseInkDocument(drawing.content));
    const pendingDocRef = useRef<InkDocument | undefined>(drawnDoc);
    const noteIdRef = useRef(documentId);
    noteIdRef.current = documentId;
    /** The note whose strokes the surface shows. */
    const shownNoteIdRef = useRef<string | undefined>(undefined);
    const [ tool, setTool ] = useState<NoteTool>("pen");
    const [ textBoxes, setTextBoxes ] = useState<InkTextBox[]>([]);
    const [ textBoxesNoteId, setTextBoxesNoteId ] = useState<string>();
    const [ noteBoxes, setNoteBoxes ] = useState<InkNoteBox[]>([]);
    const [ boxDrag, setBoxDrag ] = useState<BoxDrag>();
    const noteLayerRef = useRef<HTMLDivElement>(null);
    const textLayerRef = useRef<HTMLDivElement>(null);
    /** Opens the editor of a text box, once `TextBoxLayer` gives the function. */
    const editTextBoxRef = useRef<((id: string) => void) | undefined>(undefined);
    const textMeasurerRef = useRef(new TextBoxMeasurer(() => textLayerRef.current));
    const [ inkSettings, setInkSettings ] = useInkSettings();
    const inkTool: InkTool | undefined = tool === "pen" || tool === "highlighter" ? tool : undefined;
    const imageInputRef = useRef<HTMLInputElement>(null);
    const pdfInputRef = useRef<HTMLInputElement>(null);
    const { color, size } = inkSettings[inkTool ?? "pen"];
    const [ state, setState ] = useState<InkSurfaceState>({
        zoom: 1, paper: "ruled", lightPaper: false, layout: "pages", canUndo: false, canRedo: false, penErasing: false,
        page: 0, pageCount: 1, hasSelection: false, isCropping: false, selectionStyle: undefined, pdfs: []
    });
    /** Whether a later build saved the note, which this one shows and does not save. */
    const [ isNewer, setNewer ] = useState(false);
    const isNewerRef = useRef(isNewer);
    isNewerRef.current = isNewer;
    const isReadOnly = useEffectiveReadOnly(note, noteContext) || isNewer;
    const [ isNoteAlwaysLight, setNoteAlwaysLight ] = useNoteLabelBoolean(note, "alwaysLight");
    const [ isDrawingAlwaysLight, setDrawingAlwaysLight ] = useState(!!drawing?.lightPaper);
    const isAlwaysLight = drawing ? isDrawingAlwaysLight : isNoteAlwaysLight;
    const [ fingerDrawing, setFingerDrawing ] = useTriliumOptionBool("handwritingFingerDrawing");
    const [ twoFingerUndo ] = useTriliumOptionBool("handwritingTwoFingerUndo");
    const [ savedSensitivity, setSensitivity ] = useTriliumOptionInt("handwritingPressureSensitivity");
    const sensitivity = Number.isFinite(savedSensitivity) ? savedSensitivity : DEFAULT_PRESSURE_SENSITIVITY;
    const [ savedEraserMode, setEraserMode ] = useTriliumOption("handwritingEraserMode");
    const eraserMode: EraserMode = savedEraserMode === "partial" ? "partial" : "stroke";
    const [ savedHand ] = useTriliumOption("handwritingHand");
    const palette = useInkPalette();
    const hand: WritingHand = savedHand === "left" ? "left" : "right";
    /** Whether the space bar is held over the surface, which makes a pen or a mouse pan. */
    const [ spaceHeld, setSpaceHeld ] = useState(false);
    /**
     * The tool the pen uses now: the pan tool while the space bar is held, and the eraser while a
     * button of the pen erases.
     */
    let activeTool: NoteTool = tool;
    /** The look of the selected strokes, which the rail changes while the select tool is picked. */
    const selectionStyle = tool === "select" && !isReadOnly ? state.selectionStyle : undefined;
    if (spaceHeld) activeTool = "pan";
    else if (state.penErasing && inkTool) activeTool = "eraser";

    const spacedUpdate = useEditorSpacedUpdate({
        note,
        noteContext,
        noteType: "code",
        async getData() {
            const surface = surfaceRef.current;
            if (!surface || isNewerRef.current) return undefined;
            const content = surface.serialize();
            const thumbnail = await exportThumbnail(surface);
            if (!thumbnail) return { content };
            const data: SavedData = { content, attachments: [ getThumbnailRow(thumbnail.svg) ] };
            thumbnailVersions.set(data, thumbnail.version);
            return data;
        },
        dataSaved(data) {
            const version = thumbnailVersions.get(data);
            if (version !== undefined) surfaceRef.current?.markThumbnailSaved(version);
        },
        onContentChange(content) {
            const doc = parseInkDocument(content);
            if (surfaceRef.current) {
                showDocument(surfaceRef.current, doc);
            } else {
                pendingDocRef.current = doc;
            }
        }
    });

    /**
     * Loads `doc`. A note opened anew shows the view it was left at in this session, else the one
     * it was saved at, else all its content; a note changed elsewhere keeps the view it has.
     */
    function showDocument(surface: InkSurface, doc: InkDocument) {
        const noteId = noteIdRef.current;
        const previous = shownNoteIdRef.current;
        if (previous && previous !== noteId) sessionViews.set(previous, surface.getCenterView());
        // Set before the document is loaded, as loading one can ask for a save.
        isNewerRef.current = doc.version > HANDWRITING_FORMAT_VERSION;
        setNewer(isNewerRef.current);
        surface.load(doc);
        setTextBoxes(doc.texts ?? []);
        setNoteBoxes(doc.notes ?? []);
        setTextBoxesNoteId(noteId);
        if (!previous || previous !== noteId) {
            shownNoteIdRef.current = noteId;
            surface.showView((noteId && sessionViews.get(noteId)) || doc.view || "content");
            if (note && note.noteId === noteId && hasObjects(doc)) void saveMissingThumbnail(surface, note);
        }
    }

    /** Saves the thumbnail of `shown`, a note saved before thumbnails or imported without one. */
    async function saveMissingThumbnail(surface: InkSurface, shown: FNote) {
        const attachments = await shown.getAttachments();
        if (attachments.some((attachment) => attachment.title === NOTE_TYPE_IMAGE_ATTACHMENTS.handwriting)) return;
        await saveThumbnail(surface, shown);
    }

    /** Saves the thumbnail of `shown` alone, for a change that leaves its content as it is. */
    async function saveThumbnail(surface: InkSurface, shown: FNote) {
        if (surface.readOnly || isNewerRef.current || shownNoteIdRef.current !== shown.noteId) return;

        surface.invalidateThumbnail();
        const thumbnail = await exportThumbnail(surface);
        if (!thumbnail) return;
        try {
            await server.post(`notes/${shown.noteId}/attachments?matchBy=title`, getThumbnailRow(thumbnail.svg));
            surface.markThumbnailSaved(thumbnail.version);
        } catch (e) {
            console.error(`Could not save the thumbnail of the handwriting note '${shown.noteId}'`, e);
        }
    }

    useEffect(() => {
        if (!surfaceElRef.current) return;
        const surface = new InkSurface(surfaceElRef.current, {
            // As in canvas notes, each change postpones the save, so it runs once writing pauses.
            onChange: () => {
                if (drawingRef.current) {
                    drawingRef.current.onChange();
                    return;
                }
                spacedUpdate.resetUpdateTimer();
                spacedUpdate.scheduleUpdate();
            },
            onGesture: () => spacedUpdate.resetUpdateTimer(),
            onStateChange: setState,
            onModeChange: (mode) => booxInkRef.current?.setMode(mode),
            onShape: () => booxInkRef.current?.handOverStroke(),
            loadImage: loadPicture,
            openPdf,
            measureTexts: (boxes) => textMeasurerRef.current.measure(boxes),
            getTextBoxLayout: (box) => textMeasurerRef.current.getLayout(box),
            onBoxesChange: () => {
                if (!surfaceRef.current) return;
                setTextBoxes(surfaceRef.current.getTextBoxes());
                setNoteBoxes(surfaceRef.current.getNoteBoxes());
            },
            onBoxDrag: (boxes, transform) => setBoxDrag(transform && { ids: new Set(boxes.map(({ id }) => id)), transform }),
            openNote: (noteId) => void appContext.tabManager.openInNewTab(noteId, null, true),
            openTextBox: (id) => editTextBoxRef.current?.(id),
            onViewChange: () => {
                // The surface reports its first view from its constructor, before the ref holds it.
                const view = surfaceRef.current?.getView() ?? { zoom: 1, x: 0, y: 0 };
                showLayerView(noteLayerRef.current, view);
                showLayerView(textLayerRef.current, view);
            }
        });
        surfaceRef.current = surface;
        setShownSurface(surface);
        if (pendingDocRef.current) {
            showDocument(surface, pendingDocRef.current);
            pendingDocRef.current = undefined;
        }
        return () => {
            if (shownNoteIdRef.current) sessionViews.set(shownNoteIdRef.current, surface.getCenterView());
            shownNoteIdRef.current = undefined;
            surface.destroy();
            surfaceRef.current = undefined;
            setShownSurface(undefined);
        };
    }, [ spacedUpdate ]);

    useEffect(() => {
        const surface = surfaceRef.current;
        if (!surface) return;
        surface.tool = tool === "text" ? "pan" : tool;
        surface.color = color;
        surface.size = size;
        surface.readOnly = isReadOnly;
        surface.sensitivity = sensitivity;
        surface.eraserMode = eraserMode;
        surface.fingerDrawing = fingerDrawing;
        surface.twoFingerUndo = twoFingerUndo;
        surface.spacePanning = spaceHeld;
    }, [ tool, color, size, sensitivity, eraserMode, isReadOnly, fingerDrawing, twoFingerUndo, spaceHeld ]);

    useAlwaysLightPaper(shownSurface, documentId, isAlwaysLight, (surface) => {
        if (note) void saveThumbnail(surface, note);
        drawing?.onChange();
    });

    // On a Boox tablet the firmware draws the stroke being written; it is told where and how here.
    const inkActive = !isReadOnly && (activeTool === "pen" || activeTool === "highlighter");
    const booxInkRef = useBooxInk(getBooxInkPlugin(), shownSurface, containerEl, surfaceElRef, inkActive);
    usePageKeysFromBody((step) => {
        const surface = surfaceRef.current;
        if (!surface || state.layout !== "pages" || !noteContext?.isActive()) return false;
        if (!containerEl?.getClientRects().length) return false;
        surface.goToPage(state.page + step);
        return true;
    });

    // The selection is as tall as its text boxes, which are laid out once rendered.
    useLayoutEffect(() => surfaceRef.current?.refreshSelection(), [ textBoxes ]);

    useTriliumEvent("themeChanged", () => {
        surfaceRef.current?.refreshTheme();
        // The ink's color adapts to the paper, which the theme changes without a render.
        booxInkRef.current?.schedule();
    });

    /**
     * Uploads `files` as attachments of the note and adds each to the middle of the view. The
     * select tool is picked, for the image to be moved to its place.
     */
    async function insertImages(files: Iterable<File>) {
        const noteId = ownerNote?.noteId;
        if (!noteId || isReadOnly) return;
        for (const file of files) {
            if (!file.type.startsWith("image/")) continue;
            const url = await uploadImage(noteId, file);
            const picture = url ? await loadPicture(url) : undefined;
            if (!url || !picture?.naturalWidth || !picture.naturalHeight) {
                toast.showError(t("handwriting.image_failed", { name: file.name }));
                continue;
            }
            if (shownNoteIdRef.current !== documentId || !surfaceRef.current) return;
            surfaceRef.current.addImage(url, picture.naturalWidth, picture.naturalHeight);
            setTool("select");
        }
    }

    /**
     * Uploads each of `files` as an attachment of the note and adds its pages after the last
     * sheet in use, one PDF after the other so that they keep their order.
     */
    async function insertPdfs(files: File[]) {
        const noteId = ownerNote?.noteId;
        if (!noteId || isReadOnly) return;
        for (const file of files) {
            const url = await uploadPdf(noteId, file);
            if (shownNoteIdRef.current !== documentId || !surfaceRef.current) return;
            if (!url || !await surfaceRef.current.addPdf(url)) {
                toast.showError(t("handwriting.pdf_failed", { name: file.name }));
            }
        }
    }

    function updateInk(changes: Partial<InkSettings>, target = inkTool) {
        if (!target) return;
        setInkSettings(target, changes);
    }

    /** Restyles the selected strokes, and keeps a color picked for them as their tool's custom color. */
    function restyleSelection(changes: Partial<InkSettings>, selectionTool: InkTool) {
        surfaceRef.current?.restyleSelection(changes);
        if (changes.customColor) updateInk({ customColor: changes.customColor }, selectionTool);
    }

    /** Puts the selected strokes and images on the clipboard of `e`; `cut` removes them. */
    function copySelection(e: ClipboardEvent, cut: boolean) {
        const content = surfaceRef.current?.copySelection();
        if (isInTextBox(e.target) || !content || !e.clipboardData) return;
        const data: ClipboardInk = { noteId: ownerNote?.noteId, content };
        e.clipboardData.setData(INK_CLIPBOARD_TYPE, JSON.stringify(data));
        e.preventDefault();
        if (cut && !isReadOnly) surfaceRef.current?.deleteSelection();
    }

    /** Adds the strokes and images on the clipboard of `e`, and returns whether it held any. */
    function pasteInk(e: ClipboardEvent) {
        const raw = e.clipboardData?.getData(INK_CLIPBOARD_TYPE);
        if (!raw || !surfaceRef.current) return false;
        let data: Partial<ClipboardInk>;
        try {
            data = JSON.parse(raw);
        } catch {
            return false;
        }
        if (typeof data.content !== "string") return false;
        if (!surfaceRef.current.paste(data.content, data.noteId === ownerNote?.noteId, ownerNote?.noteId)) return false;
        setTool("select");
        return true;
    }

    /** Adds the plain text on the clipboard of `e` as a text box in the middle of the view. */
    function pasteText(e: ClipboardEvent) {
        const surface = surfaceRef.current;
        const text = e.clipboardData?.getData("text/plain");
        if (!surface || !text?.trim()) return false;
        const { x, y } = surface.getCenterView();
        const html = text.split(/\r?\n/).map((line) => `<p>${escapeHtml(line)}</p>`).join("");
        const box: InkTextBox = {
            id: createObjectId(), at: Date.now(), order: surface.takeOrder(),
            x: x - DEFAULT_TEXT_BOX_WIDTH / 2, y, width: DEFAULT_TEXT_BOX_WIDTH, html
        };
        surface.addBoxes([ box ]);
        setTool("select");
        return true;
    }

    /** Handles a paste while the focus lies in the note, which a `div` does not receive in Firefox. */
    function onPaste(e: ClipboardEvent) {
        if (isInTextBox(e.target) || isReadOnly) return;
        if (pasteInk(e)) {
            e.preventDefault();
            return;
        }
        const files = getImageFiles(e.clipboardData);
        if (files.length) {
            e.preventDefault();
            void insertImages(files);
        } else if (pasteText(e)) {
            e.preventDefault();
        }
    }

    const onPasteRef = useRef(onPaste);
    onPasteRef.current = onPaste;
    useEffect(() => {
        if (!containerEl) return;
        const listener = (e: ClipboardEvent) => {
            if (!containerEl.contains(document.activeElement)) return;
            onPasteRef.current(e);
        };
        document.addEventListener("paste", listener);
        return () => document.removeEventListener("paste", listener);
    }, [ containerEl ]);

    function onKeyDown(e: TargetedKeyboardEvent<HTMLDivElement>) {
        // The zoom chords zoom the canvas from a text box too, instead of the whole application.
        const keyboardZoom = getKeyboardZoom(e);
        if (keyboardZoom) {
            if (keyboardZoom === "reset") surfaceRef.current?.resetZoom();
            else surfaceRef.current?.zoomBy(keyboardZoom);
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (isInTextBox(e.target)) return;
        // Only on the surface itself, so that the space bar still presses a toolbar button that
        // the keyboard focused. A click on one leaves the focus here (`keepFocusOnSurface()`).
        if (e.key === " " && e.target === e.currentTarget && !e.ctrlKey && !e.metaKey && !e.altKey) {
            setSpaceHeld(true);
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        const pageStep = getPageStep(e);
        if (pageStep && state.layout === "pages") {
            surfaceRef.current?.goToPage(state.page + pageStep);
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (isReadOnly) return;
        const key = e.key.toLowerCase();
        const modifier = e.ctrlKey || e.metaKey;
        let handled = true;
        if (state.isCropping && e.key === "Enter") {
            surfaceRef.current?.finishCrop();
        } else if (state.isCropping && e.key === "Escape") {
            surfaceRef.current?.cancelCrop();
        } else if (state.hasSelection && (e.key === "Delete" || e.key === "Backspace")) {
            surfaceRef.current?.deleteSelection();
        } else if (state.hasSelection && e.key === "Escape") {
            surfaceRef.current?.clearSelection();
        } else if (drawing && e.key === "Escape") {
            closeDrawing();
        } else if (modifier && !e.altKey && !e.shiftKey && key === "a") {
            setTool("select");
            surfaceRef.current?.selectAll();
        } else if (modifier && !e.altKey && !e.shiftKey && key === "d" && state.hasSelection) {
            surfaceRef.current?.duplicateSelection();
        } else if (modifier && !e.altKey && key === "z") {
            if (e.shiftKey) surfaceRef.current?.redo();
            else surfaceRef.current?.undo();
        } else if (modifier && !e.altKey && !e.shiftKey && key === "y") {
            surfaceRef.current?.redo();
        } else if (modifier || e.altKey) {
            handled = false;
        } else if (e.key === "[" || e.key === "]") {
            const step = e.key === "]" ? SIZE_STEP : -SIZE_STEP;
            const current = selectionStyle?.size ?? size;
            const next = { size: Math.min(MAX_SIZE, Math.max(MIN_SIZE, current + step)) };
            if (selectionStyle) surfaceRef.current?.restyleSelection(next);
            else updateInk(next);
        } else {
            const match = TOOLS.find((item) => item.key === key && !!item.shift === e.shiftKey);
            if (match) setTool(match.tool);
            else handled = false;
        }
        if (handled) {
            e.preventDefault();
            e.stopPropagation();
        }
    }

    /** Hands the drawing to its host, with the text box being edited. */
    function closeDrawing() {
        if (surfaceRef.current) drawing?.onClose(surfaceRef.current.serialize(), isAlwaysLight);
    }

    // The keys of the tools work at once, as no click has given the surface the focus yet.
    useEffect(() => {
        if (drawingRef.current) containerEl?.focus({ preventScroll: true });
    }, [ containerEl ]);

    function addNoteBoxes(surface: InkSurface, boxes: InkNoteBox[]) {
        surface.addBoxes(boxes);
        // The boxes take presses with the select tool, to be moved and resized.
        setTool("select");
    }

    /** Asks for a note and shows it in a box in the middle of the view. */
    async function insertNote() {
        const { default: dialog } = await import("../../../services/dialog");
        const noteId = await dialog.chooseNote({
            title: t("handwriting.insert_note_title"), okLabel: t("handwriting.insert")
        });
        const surface = surfaceRef.current;
        if (!noteId || !surface || isReadOnly || noteIdRef.current !== documentId) return;
        if (noteId === ownerNote?.noteId) {
            toast.showMessage(t("handwriting.insert_note_self"));
            return;
        }
        const [ box ] = createNoteBoxes([ noteId ], 0, 0, () => surface.takeOrder());
        const { x, y } = surface.getCenterView();
        addNoteBoxes(surface, [ { ...box, x: x - box.width / 2, y: y - box.height / 2 } ]);
    }

    return (
        <div
            ref={setContainerEl}
            className={clsx("handwriting-container", isPageFullscreen && "handwriting-page-fullscreen",
                hand === "left" && "handwriting-left-handed")}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            onKeyUp={(e) => {
                if (e.key === " ") setSpaceHeld(false);
            }}
            onBlur={() => setSpaceHeld(false)}
            onWheel={(e) => zoomOnCtrlWheel(e, surfaceRef.current)}
            onMouseDown={keepFocusOnSurface}
            onPointerDown={(e) => {
                if (!isInEditedBox(e.target)) containerEl?.focus({ preventScroll: true });
            }}
            onCopy={(e) => copySelection(e, false)}
            onCut={(e) => copySelection(e, true)}
            onDragOver={(e) => {
                const types = e.dataTransfer?.types ?? [];
                if (!isReadOnly && (types.includes("Files") || types.includes(TREE_CLIPBOARD_TYPE))) e.preventDefault();
            }}
            onDrop={(e) => {
                const surface = surfaceRef.current;
                // A note cannot show itself.
                // A drawing shows no note boxes in its picture.
                const noteIds = drawing ? [] : getDroppedNoteIds(e.dataTransfer).filter((noteId) => noteId !== ownerNote?.noteId);
                if (noteIds.length && surface && !isReadOnly) {
                    e.preventDefault();
                    e.stopPropagation();
                    const { x, y } = surface.toWorld(e.clientX, e.clientY);
                    addNoteBoxes(surface, createNoteBoxes(noteIds, x, y, () => surface.takeOrder()));
                    return;
                }
                const files = getImageFiles(e.dataTransfer);
                const pdfs = [ ...(e.dataTransfer?.files ?? []) ].filter(isPdf);
                if ((!files.length && !pdfs.length) || isReadOnly) return;
                e.preventDefault();
                e.stopPropagation();
                void insertPdfs(pdfs);
                void insertImages(files);
            }}
        >
            <div
                ref={surfaceElRef}
                className="handwriting-surface"
                data-tool={isReadOnly ? "pan" : activeTool}
                style={{ cursor: isReadOnly ? undefined : getInkCursor(activeTool, size, state.zoom) }}
            />

            {shownSurface && createPortal((
                <NoteBoxLayer
                    layerRef={noteLayerRef}
                    surface={shownSurface}
                    noteId={textBoxesNoteId}
                    boxes={noteBoxes}
                    isInteractive={!isReadOnly && activeTool === "select"}
                    drag={boxDrag}
                />
            ), shownSurface.boxHost)}

            {shownSurface && (
                <TextBoxLayer
                    layerRef={textLayerRef}
                    surfaceRef={surfaceElRef}
                    surface={shownSurface}
                    noteId={textBoxesNoteId}
                    boxes={textBoxes}
                    isAdding={!isReadOnly && activeTool === "text"}
                    isSelecting={!isReadOnly && activeTool === "select"}
                    drag={boxDrag}
                    editRef={editTextBoxRef}
                />
            )}

            {!isReadOnly && (
                <HandwritingToolbar
                    note={ownerNote}
                    onDone={drawing && closeDrawing}
                    isAlwaysLight={isAlwaysLight}
                    onAlwaysLightChange={drawing ? setDrawingAlwaysLight : setNoteAlwaysLight}
                    surfaceRef={surfaceRef}
                    state={state}
                    activeTool={activeTool}
                    onToolChange={setTool}
                    sensitivity={sensitivity}
                    onSensitivityChange={setSensitivity}
                    fingerDrawing={fingerDrawing}
                    onFingerDrawingChange={setFingerDrawing}
                    showsTechnicalInfo={showsTechnicalInfo}
                    onTechnicalInfoChange={setShowsTechnicalInfo}
                    onInsertImage={() => imageInputRef.current?.click()}
                    onInsertPdf={() => pdfInputRef.current?.click()}
                    onInsertNote={drawing ? undefined : () => void insertNote()}
                />
            )}

            {showsTechnicalInfo && (
                <TechnicalInfo
                    className="handwriting-technical-info"
                    getFigures={() => getInkFigures(surfaceRef.current)} />
            )}

            {isNewer && (
                <div className="handwriting-toolbar">
                    <Admonition type="warning">{t("handwriting.newer_version")}</Admonition>
                </div>
            )}

            {!isReadOnly && inkTool && (
                <InkRail
                    tool={inkTool}
                    color={color}
                    size={size}
                    customColor={inkSettings[inkTool].customColor}
                    palette={palette}
                    hand={hand}
                    onChange={(changes) => updateInk(changes)}
                />
            )}
            {!isReadOnly && tool === "eraser" && <EraserRail mode={eraserMode} hand={hand} onChange={setEraserMode} />}
            {selectionStyle && (
                <InkRail
                    tool={selectionStyle.tool}
                    color={selectionStyle.color}
                    size={selectionStyle.size}
                    customColor={inkSettings[selectionStyle.tool].customColor}
                    palette={palette}
                    hand={hand}
                    onChange={(changes) => restyleSelection(changes, selectionStyle.tool)}
                />
            )}

            {/* The browser's own file choosers, which the items of `InsertMenu` open. */}
            <FormFileUpload
                inputRef={imageInputRef}
                hidden
                accept="image/*"
                multiple
                clearAfterChange
                onChange={(files) => {
                    if (files?.length) void insertImages([ ...files ]);
                }}
            />
            <FormFileUpload
                inputRef={pdfInputRef}
                hidden
                accept="application/pdf"
                multiple
                clearAfterChange
                onChange={(files) => {
                    if (files?.length) void insertPdfs([ ...files ]);
                }}
            />

            {(!isReadOnly || state.layout === "pages") && (
                <div className="handwriting-bottom-start">
                    {!isReadOnly && (
                        <OverlayControlGroup>
                            <OverlayControlButton
                                title={t("handwriting.undo")}
                                icon="bx-undo"
                                shortcut="CommandOrControl+Z"
                                disabled={!state.canUndo}
                                onClick={() => surfaceRef.current?.undo()}
                            />
                            <OverlayControlButton
                                title={t("handwriting.redo")}
                                icon="bx-redo"
                                shortcut="CommandOrControl+Shift+Z"
                                disabled={!state.canRedo}
                                onClick={() => surfaceRef.current?.redo()}
                            />
                        </OverlayControlGroup>
                    )}
                    {state.layout === "pages" && (
                        <OverlayControlGroup>
                            <OverlayControlButton
                                title={t("pagination.prev_page")}
                                icon="bx-chevron-up"
                                shortcut="PageUp"
                                disabled={state.page <= 0}
                                onClick={() => surfaceRef.current?.goToPage(state.page - 1)}
                            />
                            <span className="handwriting-page-counter">
                                {t("handwriting.page_counter", { current: state.page + 1, total: state.pageCount })}
                            </span>
                            <OverlayControlButton
                                title={t("pagination.next_page")}
                                icon="bx-chevron-down"
                                shortcut="PageDown"
                                disabled={state.page >= state.pageCount - 1}
                                onClick={() => surfaceRef.current?.goToPage(state.page + 1)}
                            />
                        </OverlayControlGroup>
                    )}
                </div>
            )}

            <OverlayControlGroup placement="bottom-end" className="handwriting-zoom">
                <ZoomControls
                    percent={Math.round(state.zoom * 100)}
                    onZoomIn={() => surfaceRef.current?.zoomBy(ZOOM_STEP)}
                    onZoomOut={() => surfaceRef.current?.zoomBy(1 / ZOOM_STEP)}
                    onReset={() => surfaceRef.current?.resetZoom()}
                />
                <OverlayControlButton
                    title={t("handwriting.zoom_to_fit")}
                    icon="bx-target-lock"
                    onClick={() => surfaceRef.current?.showView("content")}
                />
                <OverlayFullscreenButton isFullscreen={isFullscreen} onToggle={toggleFullscreen} />
            </OverlayControlGroup>
        </div>
    );
}

/** What one press of the zoom buttons, or of Ctrl+= and Ctrl+-, multiplies the zoom by. */
export const ZOOM_STEP = 1.25;

/** Cursors browsers show reliably are at most 128 px wide; this leaves room for the outline. */
const MAX_CURSOR_DIAMETER = 120;
const MIN_CURSOR_DIAMETER = 4;

/**
 * Returns the cursor of the pen and the highlighter: a ring as wide on screen as the line they
 * draw at a pressure of one half, drawn black inside white to show on any background. Returns
 * `undefined` for the eraser, whose cursor is in the stylesheet.
 */
/**
 * Draws the note on light paper while its `#alwaysLight` label is set. The thumbnail shows whether
 * the paper is light, so a change of the label on the note shown calls `onChange` to save it
 * again, while opening a note applies its label without a save.
 */
export function useAlwaysLightPaper<S extends Pick<InkSurface, "setLightPaper">>(
    surface: S | undefined,
    noteId: string | undefined,
    isAlwaysLight: boolean,
    onChange: (surface: S) => void
) {
    const appliedNoteIdRef = useRef<string | undefined>(undefined);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useEffect(() => {
        if (!surface) return;
        const isChanged = surface.setLightPaper(isAlwaysLight);
        if (isChanged && noteId && appliedNoteIdRef.current === noteId) {
            onChangeRef.current(surface);
        }
        appliedNoteIdRef.current = noteId;
    }, [ surface, noteId, isAlwaysLight ]);
}

/**
 * Calls `onStep` with -1 or 1 for a Page Up or Page Down that reaches the body because nothing has
 * the focus, as after a tap outside the note; a Boox tablet's page buttons send these keys. The key
 * is prevented when `onStep` returns `true`.
 */
export function usePageKeysFromBody(onStep: (step: number) => boolean) {
    const onStepRef = useRef(onStep);
    onStepRef.current = onStep;

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.target !== document.body || e.defaultPrevented) return;
            const step = getPageStep(e);
            if (step && onStepRef.current(step)) {
                e.preventDefault();
            }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, []);
}

/** Returns -1 for Page Up and 1 for Page Down without a modifier, otherwise `undefined`. */
function getPageStep(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return undefined;
    return ({ PageUp: -1, PageDown: 1 } as Record<string, number | undefined>)[e.key];
}

function getInkCursor(tool: NoteTool, size: number, zoom: number) {
    if (tool !== "pen" && tool !== "highlighter") return undefined;
    const width = tool === "highlighter" ? size * HIGHLIGHTER_WIDTH_FACTOR : size;
    const diameter = Math.min(MAX_CURSOR_DIAMETER, Math.max(MIN_CURSOR_DIAMETER, width * zoom));
    const box = Math.ceil(diameter) + 4;
    const center = box / 2;
    const ring = (color: string, strokeWidth: number) =>
        `<circle cx='${center}' cy='${center}' r='${diameter / 2}' fill='none' stroke='${color}' stroke-width='${strokeWidth}'/>`;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${box}' height='${box}'>${ring("white", 3)}${ring("black", 1)}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${center} ${center}, crosshair`;
}

/** What `TechnicalInfo` shows of a handwriting note, once its surface exists. */
export function getInkFigures(surface: Pick<InkSurface, "getStats"> | undefined): TechnicalFigures | undefined {
    const stats = surface?.getStats();
    if (!stats) return undefined;
    const { width, height, dpr, strokeDrawTime } = stats;
    return {
        width, height, dpr,
        lines: [
            strokeDrawTime !== undefined
                && t("handwriting.technical_info_stroke", { time: strokeDrawTime.toFixed(2) }),
            t("handwriting.technical_info_strokes", { count: stats.strokes }),
            t("handwriting.technical_info_tiles", { count: stats.tiles })
        ]
    };
}

/**
 * Keeps a click on a button of the note's controls from moving the focus to it, so that the
 * surface keeps it and the space bar pans. A button reached with Tab still takes the focus, and a
 * text box handles its own.
 */
export function keepFocusOnSurface(e: MouseEvent) {
    if (e.target instanceof Element && e.target.closest("button") && !isInTextBox(e.target)) {
        e.preventDefault();
    }
}

/**
 * Zooms the canvas on a Ctrl+wheel over a text or note box, which the surface leaves to the box,
 * so that `zoom.ts` does not zoom the whole application.
 */
export function zoomOnCtrlWheel(e: WheelEvent, surface: Pick<InkSurface, "wheel"> | null | undefined) {
    if ((e.ctrlKey || e.metaKey) && !e.defaultPrevented) surface?.wheel(e);
}

/**
 * The zoom that the application's zoom chords (Ctrl+=, Ctrl+- and Ctrl+0) ask of the note: a factor,
 * `"reset"`, or `undefined` for any other key, which is left to the application.
 */
export function getKeyboardZoom(e: { key: string, ctrlKey: boolean, metaKey: boolean, altKey: boolean }) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return undefined;
    switch (e.key) {
        case "=": case "+": return ZOOM_STEP;
        case "-": return 1 / ZOOM_STEP;
        case "0": return "reset";
        default: return undefined;
    }
}
