import { MIN_TEXT_BOX_WIDTH } from "@triliumnext/commons/src/lib/handwriting.js";
import clsx from "clsx";
import type { RefObject, TargetedPointerEvent } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import { sanitizeNoteContentHtml } from "../../../services/sanitize_content";
import { isHtmlEmpty } from "../../../services/utils";
import { RawHtmlBlock } from "../../react/RawHtml";
import { createObjectId, type InkTextBox, type InkView } from "./ink_document";
import { getBoxTransformCss, type SelectionTransform } from "./ink_selection";
import type InkSurface from "./ink_surface";

const loadTextBoxEditor = () => import("./TextBoxEditor");
const TextBoxEditor = lazy(loadTextBoxEditor);

/** The width of a new text box, in world units. */
export const DEFAULT_TEXT_BOX_WIDTH = 320;
/** How far a press can move, in CSS pixels, and still be a tap that adds a text box. */
const TAP_SLOP = 6;
/** How soon a second press on a box opens its editor, in ms, and how near the first, in CSS pixels. */
const DOUBLE_PRESS_TIME = 500;
const DOUBLE_PRESS_SLOP = 10;

/** What the boxes over the paper ask of the surface, which holds them and their selection. */
export type BoxSurface = Pick<
    InkSurface, "beginTextBox" | "editTextBox" | "editNoteBox" | "commitBoxEdits" | "pressBox" | "clearSelection"
    | "takeOrder" | "toWorld" | "getView"
>;

/** A drag of the selection that holds the boxes of `ids`, which follow it. */
export interface BoxDrag {
    ids: ReadonlySet<string>;
    transform: SelectionTransform;
}

interface TextBoxLayerProps {
    /** The element that the view of the surface moves and scales, as `Handwriting` places it. */
    layerRef: RefObject<HTMLDivElement | null>;
    /** The element of the surface, where a tap adds a text box. */
    surfaceRef: RefObject<HTMLDivElement | null>;
    surface: BoxSurface;
    /** The note that `boxes` belong to. The editors of another note do not carry over. */
    noteId: string | undefined;
    boxes: InkTextBox[];
    /**
     * Whether a tap on the paper adds a text box and a press on a box edits it, as with the text
     * tool. Drags and pinches still move the view.
     */
    isAdding: boolean;
    /** Whether a press on a box selects it and moves the selection, as with the select tool. */
    isSelecting: boolean;
    /** The ID of the box that is the whole selection, which shows the handle that sets its width. */
    selectedBoxId: string | undefined;
    drag: BoxDrag | undefined;
}

/**
 * The text boxes of a handwriting note, over the paper and the ink. The note holds the text of
 * each box as HTML, which the box edits in place with a text editor. The surface holds the boxes
 * and selects them with its other objects; a second press on a box opens its editor.
 */
export default function TextBoxLayer({
    layerRef, surfaceRef, surface, noteId, boxes, isAdding, isSelecting, selectedBoxId, drag
}: TextBoxLayerProps) {
    const isInteractive = isAdding || isSelecting;
    // The surface reports a change of its view, and has shown its first one before the layer is there.
    useLayoutEffect(() => showLayerView(layerRef.current, surface.getView()), []);
    // Keyed by the note as well, as two imported notes can hold boxes of the same ID.
    const [ editedKey, setEditedKey ] = useState<string>();
    /** Whether a box has been edited, after which the layer keeps its one editor. */
    const [ hasEditor, setHasEditor ] = useState(false);
    const [ isEditorReady, setEditorReady ] = useState(false);
    const noteIdRef = useRef(noteId);
    noteIdRef.current = noteId;
    const addBoxRef = useRef(addBox);
    addBoxRef.current = addBox;
    const getKey = (id: string) => `${noteId}:${id}`;
    const setEditedId = (id: string | undefined) => setEditedKey(id && getKey(id));
    const editedBox = editedKey === undefined ? undefined : boxes.find((box) => getKey(box.id) === editedKey);

    useEffect(() => {
        if (isInteractive) {
            // Loads the text editor before the first box is opened.
            void loadTextBoxEditor();
            return;
        }
        setEditedId(undefined);
    }, [ isInteractive ]);

    // A tap adds a box, which leaves drags and pinches to the surface, as the text tool pans it.
    useEffect(() => {
        const surface = surfaceRef.current;
        if (!isAdding || !surface) return;
        const presses = new Map<number, { x: number, y: number }>();
        let isGesture = false;
        const onDown = (e: PointerEvent) => {
            presses.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (presses.size > 1) isGesture = true;
        };
        const onEnd = (e: PointerEvent) => {
            const start = presses.get(e.pointerId);
            presses.delete(e.pointerId);
            if (e.type === "pointerup" && start && !isGesture && e.button === 0
                && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= TAP_SLOP) {
                addBoxRef.current(e.clientX, e.clientY);
            }
            if (!presses.size) isGesture = false;
        };
        surface.addEventListener("pointerdown", onDown);
        surface.addEventListener("pointerup", onEnd);
        surface.addEventListener("pointercancel", onEnd);
        return () => {
            surface.removeEventListener("pointerdown", onDown);
            surface.removeEventListener("pointerup", onEnd);
            surface.removeEventListener("pointercancel", onEnd);
        };
    }, [ isAdding, surfaceRef ]);

    // A press outside the box finishes the edit.
    useEffect(() => {
        if (!editedKey) return;
        const onPointerDown = (e: PointerEvent) => {
            const box = e.target instanceof Element ? e.target.closest<HTMLElement>(".handwriting-text-box") : null;
            if (box?.dataset.boxId && getKey(box.dataset.boxId) === editedKey) return;
            if (isEditorPopup(e.target)) return;
            setEditedId(undefined);
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
    }, [ editedKey ]);

    function addBox(clientX: number, clientY: number) {
        const { x, y } = surface.toWorld(clientX, clientY);
        const id = createObjectId();
        surface.beginTextBox({
            id, at: Date.now(), order: surface.takeOrder(), x, y, width: DEFAULT_TEXT_BOX_WIDTH, html: ""
        });
        edit(id);
    }

    function edit(id: string) {
        surface.clearSelection();
        setEditedId(id);
        setHasEditor(true);
    }

    // An editor that closes as another note opens changes nothing in the note now shown.
    const ifShown = <A extends unknown[]>(action: (...args: A) => void) => {
        const boxNoteId = noteId;
        return (...args: A) => {
            if (noteIdRef.current === boxNoteId) action(...args);
        };
    };

    return (
        <div ref={layerRef} className="handwriting-text-layer">
            {boxes.map((box) => (
                <TextBox
                    key={getKey(box.id)}
                    box={box}
                    isInteractive={isInteractive}
                    isSelected={selectedBoxId === box.id}
                    isEditing={editedKey === getKey(box.id)}
                    isCovered={editedKey === getKey(box.id) && isEditorReady}
                    dragTransform={drag?.ids.has(box.id) ? drag.transform : undefined}
                    getZoom={() => surface.getView().zoom}
                    onPress={(e) => {
                        if (isAdding) edit(box.id);
                        else if (isSelecting) surface.pressBox(e, box, true);
                    }}
                    onEdit={() => edit(box.id)}
                    onChange={ifShown((changes: Partial<InkTextBox>) => surface.editTextBox(box.id, changes))}
                    onEditEnd={ifShown((isEmpty: boolean) => {
                        if (isEmpty) surface.editTextBox(box.id, null);
                        surface.commitBoxEdits();
                    })}
                />
            ))}
            {hasEditor && (
                // The one editor of the layer, over the box being edited. It carries the ID of that
                // box, so `TextBoxMeasurer` measures the text as it is typed.
                <div
                    className={clsx(
                        "handwriting-text-box interactive editing handwriting-text-editor-box",
                        editedBox?.fontSize !== undefined && "sized", !isEditorReady && "pending"
                    )}
                    hidden={!editedBox}
                    data-box-id={editedBox?.id}
                    style={editedBox && {
                        left: `${editedBox.x}px`, top: `${editedBox.y}px`, width: `${editedBox.width}px`,
                        ...(editedBox.fontSize !== undefined && { fontSize: `${editedBox.fontSize}px` }),
                        ...getDragStyle(drag?.ids.has(editedBox.id) ? drag.transform : undefined, editedBox)
                    }}
                    onKeyDown={(e) => {
                        if (e.key === "Escape" && !e.defaultPrevented && editedBox) {
                            e.preventDefault();
                            setEditedId(undefined);
                        }
                    }}
                >
                    <Suspense fallback={null}>
                        <TextBoxEditor
                            edited={editedBox && editedKey ? { key: editedKey, html: editedBox.html } : undefined}
                            onReady={() => setEditorReady(true)}
                            onChange={(html) => {
                                if (editedBox) surface.editTextBox(editedBox.id, { html });
                            }}
                        />
                    </Suspense>
                </div>
            )}
        </div>
    );
}

/** Whether `target` is inside a text box or a note box, whose keys and presses are not the surface's. */
export function isInTextBox(target: EventTarget | null) {
    return target instanceof Element && !!target.closest(".handwriting-text-box, .handwriting-note-box");
}

/** Whether `target` is inside a text box being edited or a note box, which handle their own focus. */
export function isInEditedBox(target: EventTarget | null) {
    return target instanceof Element
        && !!target.closest(".handwriting-text-box.editing, .handwriting-note-box");
}

/** Moves and scales `layer`, whose content is laid out in world units, to `view`. */
export function showLayerView(layer: HTMLElement | null, { x, y, zoom }: InkView) {
    if (layer) layer.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
}

/** Returns the style that turns `box` by its rotation, and changes it by `transform` while it is dragged. */
export function getDragStyle(
    transform: SelectionTransform | undefined, { x, y, rotation }: { x: number, y: number, rotation?: number }
) {
    const css = getBoxTransformCss(transform, x, y, rotation);
    return css ? { transform: css } : {};
}

/** Whether `target` is in a toolbar or a panel of the text editor, which float outside the box. */
function isEditorPopup(target: EventTarget | null) {
    return target instanceof Element && !!target.closest(".ck-body-wrapper, .ck-balloon-panel, .dropdown-menu");
}

interface TextBoxProps {
    box: InkTextBox;
    isInteractive: boolean;
    /** Whether the box is the whole selection, which shows the handle that sets its width. */
    isSelected: boolean;
    isEditing: boolean;
    /** Whether the editor of the layer lies over the box, which shows its text instead. */
    isCovered: boolean;
    /** The drag of the selection that the box follows. */
    dragTransform: SelectionTransform | undefined;
    getZoom(): number;
    /** Called for a press that does not open the editor. */
    onPress(e: TargetedPointerEvent<HTMLElement>): void;
    /** Called for a second press, which opens the editor. */
    onEdit(): void;
    onChange(changes: Partial<InkTextBox>): void;
    /** Called once the editor closes, with whether the box was left without text. */
    onEditEnd(isEmpty: boolean): void;
}

function TextBox({
    box, isInteractive, isSelected, isEditing, isCovered, dragTransform, getZoom, onPress, onEdit, onChange, onEditEnd
}: TextBoxProps) {
    const startResize = useDrag(
        getZoom,
        // The width grows along the box as it is turned.
        (dx, dy, start) => onChange({
            width: Math.max(MIN_TEXT_BOX_WIDTH, start.width + dx * Math.cos(start.rotation ?? 0) + dy * Math.sin(start.rotation ?? 0))
        }),
        () => onEditEnd(false)
    );
    const htmlRef = useRef(box.html);
    htmlRef.current = box.html;
    const onEditEndRef = useRef(onEditEnd);
    onEditEndRef.current = onEditEnd;
    const lastPressRef = useRef<{ at: number, x: number, y: number } | undefined>(undefined);

    // A box left without text goes away, so that pressing around with the text tool leaves none.
    useEffect(() => {
        if (!isEditing) return;
        return () => onEditEndRef.current(isHtmlEmpty(htmlRef.current));
    }, [ isEditing ]);

    return (
        <div
            className={clsx(
                "handwriting-text-box",
                isInteractive && "interactive", isSelected && "selected", isCovered && "covered",
                box.fontSize !== undefined && "sized"
            )}
            data-box-id={box.id}
            style={{
                left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`,
                ...(box.fontSize !== undefined && { fontSize: `${box.fontSize}px` }),
                ...getDragStyle(dragTransform, box)
            }}
            onPointerDown={(e) => {
                if (isEditing || !isInteractive) return;
                const last = lastPressRef.current;
                const isDoublePress = !!last && e.timeStamp - last.at < DOUBLE_PRESS_TIME
                    && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= DOUBLE_PRESS_SLOP;
                lastPressRef.current = isDoublePress ? undefined : { at: e.timeStamp, x: e.clientX, y: e.clientY };
                if (isDoublePress) onEdit();
                else onPress(e);
            }}
        >
            <TextPreview html={box.html} />
            {isSelected && !isEditing && (
                <div className="handwriting-text-box-resize" onPointerDown={(e) => startResize(e, box)} />
            )}
        </div>
    );
}

/** The KaTeX service once loaded, so that a preview renders its formulas before it is painted. */
let mathModule: typeof import("../../../services/math") | undefined;

/**
 * The text of a box as it is shown while it is not edited. A box without text shows an empty line,
 * as its editor will.
 */
function TextPreview({ html }: { html: string }) {
    const previewRef = useRef<HTMLDivElement>(null);
    const isEmpty = isHtmlEmpty(html);
    useLayoutEffect(() => {
        const preview = previewRef.current;
        if (isEmpty || !preview?.querySelector("span.math-tex")) return;
        if (mathModule) {
            mathModule.renderFormulas(preview);
            return;
        }
        // KaTeX is heavy, so it loads only for a box with formulas.
        void import("../../../services/math").then((loaded) => {
            mathModule = loaded;
            if (preview.isConnected) loaded.renderFormulas(preview);
        });
    }, [ html, isEmpty ]);

    if (isEmpty) {
        return (
            <div className="handwriting-text-preview">
                {"\u00a0"}
            </div>
        );
    }
    // The HTML comes from the saved note, which a sync or an import can have written.
    return (
        <div className="handwriting-text-preview" ref={previewRef}>
            <RawHtmlBlock className="ck-content" html={sanitizeNoteContentHtml(html)} />
        </div>
    );
}

/**
 * Returns the `pointerdown` handler of a handle that drags a box. `onDrag` gets how far the
 * pointer went since the press, in world units, and the box as it was at the press, and `onEnd`
 * is called once the pointer is lifted.
 */
export function useDrag<T = InkTextBox>(
    getZoom: () => number, onDrag: (dx: number, dy: number, start: T) => void, onEnd: () => void
) {
    const onDragRef = useRef(onDrag);
    onDragRef.current = onDrag;
    const onEndRef = useRef(onEnd);
    onEndRef.current = onEnd;

    return (e: TargetedPointerEvent<HTMLElement>, start: T) => {
        const handle = e.currentTarget;
        const { clientX, clientY, pointerId } = e;
        e.preventDefault();
        e.stopPropagation();
        handle.setPointerCapture(pointerId);
        const onMove = (move: PointerEvent) => {
            if (move.pointerId !== pointerId) return;
            const zoom = getZoom();
            onDragRef.current((move.clientX - clientX) / zoom, (move.clientY - clientY) / zoom, start);
        };
        const onEnd = (end: PointerEvent) => {
            if (end.pointerId !== pointerId) return;
            handle.removeEventListener("pointermove", onMove);
            handle.removeEventListener("pointerup", onEnd);
            handle.removeEventListener("pointercancel", onEnd);
            onEndRef.current();
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onEnd);
        handle.addEventListener("pointercancel", onEnd);
    };
}
