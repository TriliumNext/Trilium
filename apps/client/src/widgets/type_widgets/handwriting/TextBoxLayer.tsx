import { MIN_TEXT_BOX_WIDTH } from "@triliumnext/commons/src/lib/handwriting.js";
import clsx from "clsx";
import type { RefObject, TargetedPointerEvent } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import { sanitizeNoteContentHtml } from "../../../services/sanitize_content";
import { isHtmlEmpty } from "../../../services/utils";
import { RawHtmlBlock } from "../../react/RawHtml";
import { createObjectId, type InkTextBox } from "./ink_document";

const loadTextBoxEditor = () => import("./TextBoxEditor");
const TextBoxEditor = lazy(loadTextBoxEditor);

/** The width of a new text box, in world units. */
const DEFAULT_WIDTH = 320;
/** How far a press can move, in CSS pixels, and still be a tap that adds a text box. */
const TAP_SLOP = 6;

interface TextBoxLayerProps {
    /** The element that the view of the surface moves and scales, as `Handwriting` places it. */
    layerRef: RefObject<HTMLDivElement | null>;
    /** The element of the surface, where a tap adds a text box. */
    surfaceRef: RefObject<HTMLDivElement | null>;
    /** The note that `boxes` belong to. The selection and the editors of another note do not carry over. */
    noteId: string | undefined;
    boxes: InkTextBox[];
    /** Whether a tap on the paper adds a text box, as with the text tool. Drags and pinches still move the view. */
    isAdding: boolean;
    /** Whether the boxes take presses: to select, move and edit them. Otherwise the pen writes through them. */
    isInteractive: boolean;
    /** Returns the point of the paper under a point of the window, in world units. */
    toWorld(clientX: number, clientY: number): { x: number, y: number };
    getZoom(): number;
    /** Returns the place of a new box in the drawing order of the note. */
    takeOrder(): number;
    onChange(boxes: InkTextBox[]): void;
    /** Called when a box is selected, for the surface to let go of the selected image. */
    onSelect(): void;
}

/**
 * The text boxes of a handwriting note, over the paper and the ink. The note holds the text of
 * each box as HTML, which the box edits in place with a text editor.
 *
 * A prototype: the boxes have no undo, are not part of the thumbnail and lie over the ink.
 */
export default function TextBoxLayer({
    layerRef, surfaceRef, noteId, boxes, isAdding, isInteractive, toWorld, getZoom, takeOrder, onChange, onSelect
}: TextBoxLayerProps) {
    // Keyed by the note as well, as two imported notes can hold boxes of the same ID.
    const [ selectedKey, setSelectedKey ] = useState<string>();
    const [ editedKey, setEditedKey ] = useState<string>();
    const boxesRef = useRef(boxes);
    boxesRef.current = boxes;
    const noteIdRef = useRef(noteId);
    noteIdRef.current = noteId;
    const addBoxRef = useRef(addBox);
    addBoxRef.current = addBox;
    const getKey = (id: string) => `${noteId}:${id}`;
    const setSelectedId = (id: string | undefined) => setSelectedKey(id && getKey(id));
    const setEditedId = (id: string | undefined) => setEditedKey(id && getKey(id));

    useEffect(() => {
        if (isInteractive) {
            // Loads the text editor before the first box is opened.
            void loadTextBoxEditor();
            return;
        }
        setSelectedId(undefined);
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

    // A press outside the boxes lets go of the selection and finishes the edit.
    useEffect(() => {
        if (!selectedKey && !editedKey) return;
        const onPointerDown = (e: PointerEvent) => {
            if (isInTextBox(e.target) || isEditorPopup(e.target)) return;
            setSelectedId(undefined);
            setEditedId(undefined);
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
    }, [ selectedKey, editedKey ]);

    function setBoxes(next: InkTextBox[]) {
        boxesRef.current = next;
        onChange(next);
    }

    function addBox(clientX: number, clientY: number) {
        const { x, y } = toWorld(clientX, clientY);
        const id = createObjectId();
        setBoxes([
            ...boxesRef.current,
            { id, at: Date.now(), order: takeOrder(), x, y, width: DEFAULT_WIDTH, html: "" }
        ]);
        select(id);
        setEditedId(id);
    }

    function select(id: string) {
        setSelectedId(id);
        onSelect();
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
                    isSelected={selectedKey === getKey(box.id)}
                    isEditing={editedKey === getKey(box.id)}
                    getZoom={getZoom}
                    onSelect={() => select(box.id)}
                    onEdit={(isEditing) => setEditedId(isEditing ? box.id : undefined)}
                    onChange={ifShown((changes: Partial<InkTextBox>) => setBoxes(boxesRef.current.map((other) => (
                        other.id === box.id ? { ...other, ...changes } : other
                    ))))}
                    onDelete={ifShown(() => setBoxes(boxesRef.current.filter((other) => other.id !== box.id)))}
                />
            ))}
        </div>
    );
}

/** Whether `target` is inside a text box or a note box, whose keys and presses are not the surface's. */
export function isInTextBox(target: EventTarget | null) {
    return target instanceof Element && !!target.closest(".handwriting-text-box, .handwriting-note-box");
}

/** Whether `target` is in a toolbar or a panel of the text editor, which float outside the box. */
function isEditorPopup(target: EventTarget | null) {
    return target instanceof Element && !!target.closest(".ck-body-wrapper, .ck-balloon-panel, .dropdown-menu");
}

interface TextBoxProps {
    box: InkTextBox;
    isInteractive: boolean;
    isSelected: boolean;
    isEditing: boolean;
    getZoom(): number;
    onSelect(): void;
    onEdit(isEditing: boolean): void;
    onChange(changes: Partial<InkTextBox>): void;
    onDelete(): void;
}

function TextBox({
    box, isInteractive, isSelected, isEditing, getZoom, onSelect, onEdit, onChange, onDelete
}: TextBoxProps) {
    /** Whether the editor shows the text, and so stands in place of the rendered text. */
    const [ isEditorReady, setEditorReady ] = useState(false);
    const startMove = useDrag(getZoom, (dx, dy, start) => onChange({ x: start.x + dx, y: start.y + dy }));
    const startResize = useDrag(getZoom, (dx, _dy, start) => onChange({ width: Math.max(MIN_TEXT_BOX_WIDTH, start.width + dx) }));
    const htmlRef = useRef(box.html);
    htmlRef.current = box.html;
    const onDeleteRef = useRef(onDelete);
    onDeleteRef.current = onDelete;

    // A box left without text goes away, so that pressing around with the text tool leaves none.
    useEffect(() => {
        if (!isEditing) return;
        return () => {
            setEditorReady(false);
            if (isHtmlEmpty(htmlRef.current)) onDeleteRef.current();
        };
    }, [ isEditing ]);

    return (
        <div
            className={clsx(
                "handwriting-text-box",
                isInteractive && "interactive", isSelected && "selected",
                isEditing && isEditorReady && "editing",
                box.fontSize !== undefined && "sized"
            )}
            data-box-id={box.id}
            style={{
                left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`,
                ...(box.fontSize !== undefined && { fontSize: `${box.fontSize}px` })
            }}
            onPointerDown={() => {
                if (!isSelected) onSelect();
            }}
            onDblClick={() => {
                if (!isEditing) onEdit(true);
            }}
            onKeyDown={(e) => {
                if (e.key === "Escape" && !e.defaultPrevented && isEditing) {
                    e.preventDefault();
                    onEdit(false);
                }
            }}
        >
            {isSelected && (
                <div className="handwriting-box-bar" onPointerDown={(e) => startMove(e, box)}>
                    <span className="bx bx-move" />
                    <button
                        type="button"
                        className="bx bx-trash"
                        title={t("handwriting.delete_text_box")}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={onDelete}
                    />
                </div>
            )}
            {isEditing && (
                <div className={clsx("handwriting-text-editor-host", !isEditorReady && "pending")}>
                    <Suspense fallback={null}>
                        <TextBoxEditor
                            html={box.html}
                            onReady={() => setEditorReady(true)}
                            onChange={(html) => onChange({ html })}
                        />
                    </Suspense>
                </div>
            )}
            {!(isEditing && isEditorReady) && <TextPreview html={box.html} isOpening={isEditing} />}
            {isSelected && (
                <div className="handwriting-text-box-resize" onPointerDown={(e) => startResize(e, box)} />
            )}
        </div>
    );
}

/** The KaTeX service once loaded, so that a preview renders its formulas before it is painted. */
let mathModule: typeof import("../../../services/math") | undefined;

/**
 * The text of a box as it is shown while it is not edited, or a hint for a box without text. A
 * box without text whose editor `isOpening` shows an empty line, as the editor will.
 */
function TextPreview({ html, isOpening }: { html: string, isOpening: boolean }) {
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
            <div className="handwriting-text-preview empty">
                {isOpening ? "\u00a0" : t("handwriting.text_box_empty")}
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
 * pointer went since the press, in world units, and the box as it was at the press.
 */
export function useDrag<T = InkTextBox>(getZoom: () => number, onDrag: (dx: number, dy: number, start: T) => void) {
    const onDragRef = useRef(onDrag);
    onDragRef.current = onDrag;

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
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onEnd);
        handle.addEventListener("pointercancel", onEnd);
    };
}
