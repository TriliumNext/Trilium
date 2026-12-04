import "./NoteBoxLayer.css";

import clsx from "clsx";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

import NoteEmbeddable from "../canvas/NoteEmbeddable";
import { createObjectId, type InkNoteBox } from "./ink_document";
import type { SelectionTransform } from "./ink_selection";
import type InkSurface from "./ink_surface";
import { type BoxDrag, type BoxSurface, getDragStyle, showLayerView, useDrag } from "./TextBoxLayer";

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
    surface: BoxSurface & InkOverlays;
    /** The note that `boxes` belong to. */
    noteId: string | undefined;
    boxes: InkNoteBox[];
    /**
     * Whether the boxes take presses, which select them with the select tool and use the note.
     * Otherwise the pen writes through them.
     */
    isInteractive: boolean;
    /** The ID of the box that is the whole selection, which shows the handle that resizes it. */
    selectedBoxId: string | undefined;
    drag: BoxDrag | undefined;
}

/** Where each box shows the ink that crosses it, which the box itself covers. */
type InkOverlays = Pick<InkSurface, "setInkOverlay" | "removeInkOverlay">;

/**
 * The note boxes of a handwriting note, each showing another note as a canvas shows an embedded
 * one. `Handwriting` renders them into the `boxHost` of the surface, over the paper and under the
 * stroke being drawn, and each box shows the ink that crosses it on a canvas of its own. A press
 * selects a box, which the bar of the selection moves, as a drag inside it is the note's own.
 *
 * A draft: the boxes are not part of the thumbnail.
 */
export default function NoteBoxLayer({
    layerRef, surface, noteId, boxes, isInteractive, selectedBoxId, drag
}: NoteBoxLayerProps) {
    // The surface reports a change of its view, and has shown its first one before the layer is there.
    useLayoutEffect(() => showLayerView(layerRef.current, surface.getView()), []);

    return (
        <div ref={layerRef} className="handwriting-note-layer">
            {boxes.map((box) => (
                <NoteBox
                    // Keyed by the note as well, as two notes can hold boxes of the same ID.
                    key={`${noteId}:${box.id}`}
                    box={box}
                    surface={surface}
                    isInteractive={isInteractive}
                    isSelected={selectedBoxId === box.id}
                    dragTransform={drag?.ids.has(box.id) ? drag.transform : undefined}
                />
            ))}
        </div>
    );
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
    surface: BoxSurface & InkOverlays;
    isInteractive: boolean;
    /** Whether the box is the whole selection, which shows the handle that resizes it. */
    isSelected: boolean;
    /** The drag of the selection that the box follows. */
    dragTransform: SelectionTransform | undefined;
}

function NoteBox({ box, surface, isInteractive, isSelected, dragTransform }: NoteBoxProps) {
    const inkRef = useRef<HTMLCanvasElement>(null);
    const { x, y, width, height, rotation } = box;
    useLayoutEffect(() => {
        const canvas = inkRef.current;
        if (!canvas) return;
        surface.setInkOverlay(canvas, { x, y, width, height, rotation });
        return () => surface.removeInkOverlay(canvas);
    }, [ surface, x, y, width, height, rotation ]);

    const startResize = useDrag<InkNoteBox>(
        () => surface.getView().zoom,
        (dx, dy, start) => {
            // The size grows along the sides of the box as it is turned.
            const cos = Math.cos(start.rotation ?? 0);
            const sin = Math.sin(start.rotation ?? 0);
            surface.editNoteBox(box.id, {
                width: Math.max(MIN_WIDTH, start.width + dx * cos + dy * sin),
                height: Math.max(MIN_HEIGHT, start.height - dx * sin + dy * cos)
            });
        },
        () => surface.commitBoxEdits()
    );

    return (
        <div
            className={clsx("handwriting-note-box", isInteractive && "interactive")}
            data-box-id={box.id}
            style={{
                left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`,
                ...getDragStyle(dragTransform, box)
            }}
            onPointerDown={(e) => {
                if (isInteractive) surface.pressBox(e, box, false);
            }}
        >
            <NoteEmbeddable noteId={box.noteId} isReadOnly />
            <canvas ref={inkRef} className="handwriting-note-box-ink" />
            {isSelected && (
                <div className="handwriting-note-box-resize" onPointerDown={(e) => startResize(e, box)} />
            )}
        </div>
    );
}
