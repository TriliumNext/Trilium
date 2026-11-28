import "./NoteBoxLayer.css";

import clsx from "clsx";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import appContext from "../../../components/app_context";
import { t } from "../../../services/i18n";
import NoteEmbeddable from "../canvas/NoteEmbeddable";
import { createObjectId, type InkNoteBox, type InkView } from "./ink_document";
import type InkSurface from "./ink_surface";
import { useDrag } from "./TextBoxLayer";

/** The size of a new note box, in world units. */
const DEFAULT_WIDTH = 480;
const DEFAULT_HEIGHT = 320;
/** The smallest note box, in world units. */
const MIN_WIDTH = 120;
const MIN_HEIGHT = 80;
/** How far apart the boxes of notes dropped together are, in world units. */
const STACK_OFFSET = 24;

interface NoteBoxLayerProps {
    /** The element that the view of the surface moves and scales, as `Handwriting` places it. */
    layerRef: RefObject<HTMLDivElement | null>;
    /** The note that `boxes` belong to. The selection of another note does not carry over. */
    noteId: string | undefined;
    boxes: InkNoteBox[];
    /** Whether the boxes take presses: to select, move and use them. Otherwise the pen writes through them. */
    isInteractive: boolean;
    /** Where each box shows the ink that crosses it, which the box itself covers. */
    inkOverlays: InkOverlays;
    /** The view of the surface: where the origin of the paper is in the layer's parent, and the zoom. */
    getView(): InkView;
    onChange(boxes: InkNoteBox[]): void;
    /** Called when a box is selected, for the surface to let go of its own selection. */
    onSelect(): void;
}

type InkOverlays = Pick<InkSurface, "setInkOverlay" | "removeInkOverlay">;

/**
 * The note boxes of a handwriting note, each showing another note as a canvas shows an embedded
 * one. `Handwriting` renders them into the `boxHost` of the surface, over the paper and under the
 * stroke being drawn, and each box shows the ink that crosses it on a canvas of its own.
 *
 * A draft: the boxes have no undo and are not part of the thumbnail.
 */
export default function NoteBoxLayer({
    layerRef, noteId, boxes, isInteractive, inkOverlays, getView, onChange, onSelect
}: NoteBoxLayerProps) {
    const getZoom = () => getView().zoom;
    // The surface reports a change of its view, and has shown its first one before the layer is there.
    useLayoutEffect(() => showLayerView(layerRef.current, getView()), []);
    // Keyed by the note as well, as two notes can hold boxes of the same ID.
    const [ selectedKey, setSelectedKey ] = useState<string>();
    const boxesRef = useRef(boxes);
    boxesRef.current = boxes;
    const getKey = (id: string) => `${noteId}:${id}`;

    useEffect(() => {
        if (!isInteractive) setSelectedKey(undefined);
    }, [ isInteractive ]);

    // A press outside the boxes lets go of the selection.
    useEffect(() => {
        if (!selectedKey) return;
        const onPointerDown = (e: PointerEvent) => {
            if (!(e.target instanceof Element && e.target.closest(".handwriting-note-box"))) setSelectedKey(undefined);
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
    }, [ selectedKey ]);

    function setBoxes(next: InkNoteBox[]) {
        boxesRef.current = next;
        onChange(next);
    }

    return (
        <div ref={layerRef} className="handwriting-note-layer">
            {boxes.map((box) => (
                <NoteBox
                    key={getKey(box.id)}
                    box={box}
                    isInteractive={isInteractive}
                    isSelected={selectedKey === getKey(box.id)}
                    inkOverlays={inkOverlays}
                    getZoom={getZoom}
                    onSelect={() => {
                        setSelectedKey(getKey(box.id));
                        onSelect();
                    }}
                    onChange={(changes) => setBoxes(boxesRef.current.map((other) => (
                        other.id === box.id ? { ...other, ...changes } : other
                    )))}
                    onDelete={() => setBoxes(boxesRef.current.filter((other) => other.id !== box.id))}
                />
            ))}
        </div>
    );
}

/** Moves and scales `layer`, whose content is laid out in world units, to `view`. */
export function showLayerView(layer: HTMLElement | null, { x, y, zoom }: InkView) {
    if (layer) layer.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
}

/**
 * Returns the boxes that show the notes `noteIds`, the first one with its top left corner at
 * `(x, y)` and each of the others `STACK_OFFSET` further down and to the right.
 */
export function createNoteBoxes(
    noteIds: string[], x: number, y: number, takeOrder: () => number
): InkNoteBox[] {
    return noteIds.map((noteId, index) => ({
        id: createObjectId(),
        at: Date.now(),
        order: takeOrder(),
        noteId,
        x: x + index * STACK_OFFSET,
        y: y + index * STACK_OFFSET,
        width: DEFAULT_WIDTH,
        height: DEFAULT_HEIGHT
    }));
}

interface NoteBoxProps {
    box: InkNoteBox;
    isInteractive: boolean;
    isSelected: boolean;
    inkOverlays: InkOverlays;
    getZoom(): number;
    onSelect(): void;
    onChange(changes: Partial<InkNoteBox>): void;
    onDelete(): void;
}

function NoteBox({
    box, isInteractive, isSelected, inkOverlays, getZoom, onSelect, onChange, onDelete
}: NoteBoxProps) {
    const inkRef = useRef<HTMLCanvasElement>(null);
    const { x, y, width, height } = box;
    useLayoutEffect(() => {
        const canvas = inkRef.current;
        if (!canvas) return;
        inkOverlays.setInkOverlay(canvas, { minX: x, minY: y, maxX: x + width, maxY: y + height });
        return () => inkOverlays.removeInkOverlay(canvas);
    }, [ inkOverlays, x, y, width, height ]);

    const startMove = useDrag<InkNoteBox>(getZoom, (dx, dy, start) => onChange({ x: start.x + dx, y: start.y + dy }));
    const startResize = useDrag<InkNoteBox>(getZoom, (dx, dy, start) => onChange({
        width: Math.max(MIN_WIDTH, start.width + dx),
        height: Math.max(MIN_HEIGHT, start.height + dy)
    }));

    return (
        <div
            className={clsx("handwriting-note-box", isInteractive && "interactive", isSelected && "selected")}
            data-box-id={box.id}
            style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }}
            onPointerDown={() => {
                if (!isSelected) onSelect();
            }}
        >
            {isSelected && (
                <div className="handwriting-box-bar" onPointerDown={(e) => startMove(e, box)}>
                    <span className="bx bx-move" />
                    <button
                        type="button"
                        className="bx bx-link-external"
                        title={t("handwriting.open_note_box")}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => void appContext.tabManager.openInNewTab(box.noteId, null, true)}
                    />
                    <button
                        type="button"
                        className="bx bx-trash"
                        title={t("handwriting.delete_note_box")}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={onDelete}
                    />
                </div>
            )}
            <NoteEmbeddable noteId={box.noteId} isReadOnly />
            <canvas ref={inkRef} className="handwriting-note-box-ink" />
            {isSelected && (
                <div className="handwriting-note-box-resize" onPointerDown={(e) => startResize(e, box)} />
            )}
        </div>
    );
}
