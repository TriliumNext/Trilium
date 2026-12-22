import "./PickerColumn.css";

import clsx from "clsx";
import type { TargetedMouseEvent, TargetedPointerEvent, VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { isModified, useCapturedKeys } from "../launch_bar/CalendarViews";
import Icon from "./Icon";
import { pointerMoved } from "./menu_context";
import { isMotionDisabled, stepSpring, vibrateTick } from "./SwipePages";
import { useWheelSteps } from "./zoom_pan";

export interface PickerColumnProps {
    /** The labels of the values, from the top down. */
    values: string[];
    /** The index of the value in the center, or `undefined` for the entry of `emptyLabel`. */
    value: number | undefined;
    /**
     * Receives the index of the value that a click, a key, the wheel, an arrow or a swipe moves to
     * the center, as soon as it is known, or `undefined` for the entry of `emptyLabel`. The column
     * shows that value until `value` changes.
     */
    onChange(value: number | undefined): void;
    /**
     * Receives the index of the value in the center once a move of the user comes to rest there,
     * or `undefined` for the entry of `emptyLabel`. A new `value` reports nothing.
     */
    onRest?(value: number | undefined): void;
    /**
     * Adds an entry for no value with this label, such as "--", right before the value at
     * `loopStart` when that value and the one before it can be picked, or else right before the
     * first value that can be picked. `min` and `max` never disable it.
     */
    emptyLabel?: string;
    /** The text of the entry of `emptyLabel` for assistive technology, `emptyLabel` by default. */
    emptyValueText?: string;
    /**
     * The index of the value that a looping column reads from, 0 by default. Without disabled
     * values, Home goes to it, or to the entry of `emptyLabel` before it, and End to the value
     * before it.
     */
    loopStart?: number;
    /** The name of the column for assistive technology, such as "Hour". */
    label: string;
    /** Whether the first value follows the last, so that the column turns without an end. */
    isLooping?: boolean;
    /**
     * The first index that can be picked, 0 by default. The values before `min` and after `max`
     * are disabled: the column does not stop on them, and a looping column stops at `min` and
     * `max` instead of turning.
     */
    min?: number;
    /** The last index that can be picked, the last value by default. */
    max?: number;
    /**
     * Whether the column has arrows at its ends. A column without them keeps their room, so that
     * its values line up with those of a column beside it.
     */
    hasArrows?: boolean;
    /**
     * Whether a notch of the wheel moves the values. Off by default, so that the wheel scrolls the
     * page that the column is on.
     */
    enableScrollWheel?: boolean;
    className?: string;
}

/** The values shown above and below the value in the center. */
const SIDE_VALUES = 3;
/** The values that Page Up and Page Down move by. */
const PAGE_STEP = 5;
/** How close to its target, in values, the spring counts as settled. */
const SPRING_REST = 0.005;
/** How far a finger moves, in px, before it drags the values. */
const DRAG_START = 6;
/** The last part of a drag, in ms, whose speed the values keep when the finger lifts. */
const FLICK_WINDOW = 100;
/** How fast the values must move when the finger lifts, in values per ms, to glide on. */
const GLIDE_MIN_VELOCITY = 0.002;
/** How fast a glide slows down, per ms. A glide covers its starting speed divided by this. */
const GLIDE_DECELERATION = 0.003;
/** How close to its target, in values, a glide counts as settled. */
const GLIDE_REST = 0.01;
/** How long, in ms, an arrow is held before the values start to run. */
const HOLD_DELAY = 300;
/** How long after the press, in ms, the values run at the slow speed. */
const HOLD_SLOW_TIME = 1000;
/** How fast the values run while an arrow is held, in values per ms: first slow, then fast. */
const HOLD_SLOW_SPEED = 0.006;
const HOLD_FAST_SPEED = 0.02;
/**
 * The speed, in values per ms, above which a held arrow or a glide counts as fast: halfway between
 * the two speeds of a held arrow.
 */
const FAST_SPEED = (HOLD_SLOW_SPEED + HOLD_FAST_SPEED) / 2;

/**
 * A column of values that scrolls up and down, with the picked value in the center and three
 * values above and below it, fading toward the ends. A click on a value, a key, the arrows at the
 * ends and, with `enableScrollWheel`, a notch of the wheel move the values on a spring. Holding an
 * arrow runs them, slowly for the first second and then fast. A finger drags them, and after a
 * flick they glide on and stop on a value. While a held arrow or a glide moves them fast, the value
 * in the center does not slide, so that it can be read. On a device that can vibrate, each value
 * that the user moves to the center gives a short pulse.
 *
 * On the focused column, Up and Down move by a value, Page Up and Page Down by five values, and
 * Home and End to the first and the last value that can be picked, in the order the column reads.
 */
export default function PickerColumn({
    values, value, onChange, onRest, emptyLabel, emptyValueText, loopStart = 0, label,
    isLooping = false, min, max, hasArrows = true, enableScrollWheel = false, className
}: PickerColumnProps) {
    const bounds = getBounds(values.length, isLooping, min, max, {
        hasEmpty: emptyLabel !== undefined, loopStart
    });
    const { count, emptyRow } = bounds;
    const boundsRef = useRef(bounds);
    boundsRef.current = bounds;
    const copies = getSideCopies(count, isLooping);
    const columnRef = useRef<HTMLDivElement>(null);
    const viewportRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const bandTrackRef = useRef<HTMLDivElement>(null);
    const motionRef = useRef<Motion>({ position: getRowOf(value, emptyRow), velocity: 0 });
    const frameRef = useRef<number | undefined>(undefined);
    const dragRef = useRef<Drag | undefined>(undefined);
    /** Whether the next click ends a touch that dragged or stopped the values. */
    const isClickDroppedRef = useRef(false);
    /** The value given, or the value reported since. */
    const shownRef = useRef(value);
    /** The position of the values at the last paint. */
    const paintedRef = useRef(motionRef.current.position);
    /** The row of the empty entry at the last render. */
    const emptyRowRef = useRef(emptyRow);
    /** Whether the band's track is on the nearest whole value, as the values move fast. */
    const isBandStillRef = useRef(false);
    const [ shown, setShown ] = useState(value);
    const shownRow = getRowOf(shown, emptyRow);
    /** Whether the values moved since the pointer last moved, which turns the rows' hover off. */
    const [ isScrolled, setIsScrolled ] = useState(false);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onRestRef = useRef(onRest);
    onRestRef.current = onRest;
    const labels = useMemo(() => getRowLabels(values, emptyLabel, emptyRow),
        [ values, emptyLabel, emptyRow ]);
    const rowDeps = [ labels, copies, bounds.isTurning, bounds.min, bounds.max ];
    const valueRows = useMemo(() => renderRows(labels, copies, bounds, true), rowDeps);
    const bandRows = useMemo(() => renderRows(labels, copies, bounds, false), rowDeps);
    const onWheel = useWheelSteps((direction) => moveTo(getHeading() + direction));

    // Before the paint: when new limits move the empty entry, the motion moves by as many rows, so
    // that the shown value stays in the center.
    useLayoutEffect(() => {
        const shift = getRowOf(shownRef.current, emptyRow)
            - getRowOf(shownRef.current, emptyRowRef.current);
        emptyRowRef.current = emptyRow;
        if (!shift) return;
        shiftMotion(motionRef.current, shift);
        paintedRef.current += shift;
        if (dragRef.current) dragRef.current.startPosition += shift;
    }, [ emptyRow ]);

    useLayoutEffect(() => paint());

    useLayoutEffect(() => {
        if (value === shownRef.current) return;
        show(value);
        dragRef.current = undefined;
        const motion = motionRef.current;
        motion.glide = undefined;
        motion.hold = undefined;
        motion.isUserMove = false;
        motion.isRestPending = false;
        const row = getRowOf(value, emptyRow);
        motion.target = bounds.isTurning ? getNearestTurn(row, getHeading(), count) : row;
        run();
    }, [ value ]);

    useEffect(() => stop, []);

    // On the window, as the finger or the pointer can leave the column.
    const pointerHandlersRef = useRef({ onPointerMove, onPointerEnd, endHold });
    pointerHandlersRef.current = { onPointerMove, onPointerEnd, endHold };
    useLayoutEffect(() => {
        const onMove = (e: PointerEvent) => pointerHandlersRef.current.onPointerMove(e);
        const onEnd = (e: PointerEvent) => pointerHandlersRef.current.onPointerEnd(e);
        const onBlur = () => pointerHandlersRef.current.endHold();
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onEnd);
        window.addEventListener("pointercancel", onEnd);
        window.addEventListener("blur", onBlur);
        return () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onEnd);
            window.removeEventListener("pointercancel", onEnd);
            window.removeEventListener("blur", onBlur);
        };
    }, []);

    useCapturedKeys((e) => {
        if (e.target !== columnRef.current || isModified(e)) return;
        const target = getKeyTarget(e.key, getHeading(), bounds);
        if (target === undefined) return;
        moveTo(target);
        e.preventDefault();
        e.stopPropagation();
    });

    /** The row the values move to, or the nearest one while they rest or are dragged. */
    function getHeading() {
        const motion = motionRef.current;
        return Math.round(motion.glide?.target ?? motion.target ?? motion.position);
    }

    function show(shownValue: number | undefined) {
        shownRef.current = shownValue;
        setShown(shownValue);
    }

    /**
     * Moves the values to the row `target`, or the nearest row that can be picked, on the spring,
     * and reports the value there.
     */
    function moveTo(target: number) {
        const motion = motionRef.current;
        motion.glide = undefined;
        motion.isUserMove = true;
        motion.isRestPending = true;
        motion.target = constrain(target, bounds);
        report(motion.target);
        run();
    }

    /** Calls `onChange` with the value at `target`, unless that value is shown already. */
    function report(target: number) {
        const reported = getValueAt(toRow(target, count, isLooping), emptyRow);
        if (reported === shownRef.current) return;
        show(reported);
        onChangeRef.current(reported);
    }

    /**
     * Moves the values on each frame until they rest. With motion turned off, it puts them where
     * they head to at once, and only a held arrow moves them on each frame.
     */
    function run() {
        const motion = motionRef.current;
        if (isMotionDisabled()) {
            settleAtOnce(motion, bounds);
            paint();
            if (!motion.hold) {
                reportRest();
                return;
            }
        }
        if (frameRef.current !== undefined) return;

        let lastTime: number | undefined;
        const step = (time: number) => {
            const elapsed = lastTime === undefined ? 0 : time - lastTime;
            lastTime = time;
            const isAtRest = advance(motionRef.current, elapsed, boundsRef.current);
            paint();
            frameRef.current = isAtRest ? undefined : requestAnimationFrame(step);
            if (isAtRest) reportRest();
        };
        frameRef.current = requestAnimationFrame(step);
    }

    /** Calls `onRest` with the value shown, once per move of the user that came to rest. */
    function reportRest() {
        const motion = motionRef.current;
        if (!motion.isRestPending) return;
        motion.isRestPending = false;
        onRestRef.current?.(shownRef.current);
    }

    /** Stops the values where they are. */
    function stop() {
        if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
        frameRef.current = undefined;
    }

    /**
     * Moves both tracks so that the position of the values is in the center, and vibrates the
     * device when the user moved another value there. While the values move fast, the band's track
     * is placed on the nearest whole value instead.
     */
    function paint() {
        const motion = motionRef.current;
        const { position } = motion;
        const painted = paintedRef.current;
        paintedRef.current = position;
        // The browser keeps `:hover` on a row that moves from under the pointer.
        if (position !== painted) setIsScrolled(true);
        // The band's track changes placement only on a whole value, where both placements match.
        if (Math.floor(position) !== Math.floor(painted) || Number.isInteger(position)) {
            isBandStillRef.current = isMovingFast(motion);
        }
        const bandPosition = isBandStillRef.current ? Math.round(position) : position;
        if (trackRef.current) {
            trackRef.current.style.transform = getTrackTransform(position, count, copies);
        }
        if (bandTrackRef.current) {
            bandTrackRef.current.style.transform = getTrackTransform(bandPosition, count, copies);
        }
        const centered = toRow(position, count, isLooping);
        if (centered !== toRow(painted, count, isLooping) && motion.isUserMove) vibrateTick();
    }

    function onPointerDown(e: TargetedPointerEvent<HTMLDivElement>) {
        isClickDroppedRef.current = false;
        if (e.pointerType !== "touch" || !e.isPrimary) return;

        const wasMoving = frameRef.current !== undefined;
        stop();
        const motion = motionRef.current;
        motion.velocity = 0;
        motion.target = undefined;
        motion.glide = undefined;
        motion.hold = undefined;
        motion.isUserMove = true;
        // The band's track moves with the finger from the start, also after a fast glide.
        isBandStillRef.current = false;
        paint();
        dragRef.current = {
            pointerId: e.pointerId,
            startY: e.clientY,
            startPosition: motion.position,
            valueHeight: getValueHeight(viewportRef.current),
            samples: [ { y: e.clientY, time: e.timeStamp } ],
            isDragging: false,
            wasMoving
        };
    }

    function onPointerMove(e: PointerEvent) {
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointerId) return;

        const distance = e.clientY - drag.startY;
        if (!drag.isDragging) {
            if (Math.abs(distance) < DRAG_START) return;
            drag.isDragging = true;
            isClickDroppedRef.current = true;
        }
        addSample(drag, e.clientY, e.timeStamp);
        const position = drag.startPosition - distance / drag.valueHeight;
        motionRef.current.position = bounds.isTurning
            ? wrap(position, count)
            : clamp(position, bounds.min, bounds.max);
        if (!isMotionDisabled()) paint();
    }

    function onPointerEnd(e: PointerEvent) {
        if (motionRef.current.hold?.pointerId === e.pointerId) endHold();
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointerId) return;

        dragRef.current = undefined;
        if (drag.isDragging) {
            const speed = e.type === "pointerup" ? getFingerSpeed(drag, e.timeStamp) : 0;
            release(-speed / drag.valueHeight);
        } else if (drag.wasMoving) {
            // A touch that stops moving values does not pick the value under it.
            isClickDroppedRef.current = true;
            moveTo(Math.round(motionRef.current.position));
        }
    }

    /** Lets go of the values at `velocity`, in values per ms. */
    function release(velocity: number) {
        const motion = motionRef.current;
        const glide = isMotionDisabled() ? undefined : getGlide(motion.position, velocity, bounds);
        motion.velocity = isMotionDisabled() ? 0 : velocity;
        if (!glide) {
            moveTo(Math.round(motion.position));
            return;
        }
        motion.target = undefined;
        motion.glide = glide;
        motion.isRestPending = true;
        report(glide.target);
        run();
    }

    function startHold(e: TargetedPointerEvent<HTMLElement>, direction: 1 | -1) {
        if (e.button !== 0) return;
        // A touch on an arrow does not drag the values.
        e.stopPropagation();
        isClickDroppedRef.current = false;
        // Set before `moveTo()`, so that `run()` does not report the first step to `onRest`.
        motionRef.current.hold = { direction, elapsed: 0, pointerId: e.pointerId };
        moveTo(getHeading() + direction);
    }

    /** Stops the values of a held arrow on the next whole value. */
    function endHold() {
        const motion = motionRef.current;
        const { hold } = motion;
        if (!hold) return;
        motion.hold = undefined;
        const target = motion.target ?? motion.position;
        moveTo(hold.direction > 0 ? Math.ceil(target) : Math.floor(target));
    }

    /**
     * Gives the rows their hover back on a real move of a mouse or a pen while the values rest, as
     * the browser then puts `:hover` on the row under the pointer.
     */
    function restoreHover(e: TargetedPointerEvent<HTMLDivElement>) {
        if (e.pointerType === "touch" || !pointerMoved(e) || frameRef.current !== undefined) return;
        setIsScrolled(false);
    }

    function onClickCapture(e: TargetedMouseEvent<HTMLDivElement>) {
        // A click from the keyboard or a script has no click count.
        if (!isClickDroppedRef.current || e.detail === 0) return;
        isClickDroppedRef.current = false;
        e.preventDefault();
        e.stopPropagation();
    }

    function onClick(e: TargetedMouseEvent<HTMLDivElement>) {
        // Keeps a menu around the column open.
        e.stopPropagation();
        const row = e.target instanceof Element
            ? e.target.closest<HTMLElement>("[data-picker-offset], [data-picker-empty]")
            : null;
        const target = row ? getClickedRow(row.dataset, values.length, bounds) : undefined;
        if (target !== undefined && !isDisabled(target, bounds)) moveTo(target);
    }

    function renderArrow(direction: 1 | -1, isDisabled: boolean) {
        return (
            <span
                className={clsx("picker-column-arrow",
                    isDisabled && "picker-column-arrow-disabled")}
                aria-hidden="true"
                onPointerDown={(e) => startHold(e, direction)}
            >
                <Icon icon={direction < 0 ? "bx bx-chevron-up" : "bx bx-chevron-down"} />
            </span>
        );
    }

    return (
        <div
            ref={columnRef}
            className={clsx("picker-column", !hasArrows && "picker-column-without-arrows",
                isScrolled && "picker-column-scrolled", className)}
            role="spinbutton"
            tabIndex={0}
            aria-label={label}
            aria-valuemin={bounds.min}
            aria-valuemax={getValueAt(bounds.max, emptyRow)}
            aria-valuenow={shown}
            aria-valuetext={shown === undefined ? emptyValueText ?? emptyLabel : values[shown]}
            data-menu-keys="ArrowUp ArrowDown"
            onWheel={enableScrollWheel ? onWheel : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={restoreHover}
            onClickCapture={onClickCapture}
            onClick={onClick}
        >
            {hasArrows && renderArrow(-1, !bounds.isTurning && shownRow <= bounds.min)}
            <div ref={viewportRef} className="picker-column-viewport" aria-hidden="true">
                <div ref={trackRef} className="picker-column-track">{valueRows}</div>
                <div className="picker-column-band">
                    <div ref={bandTrackRef} className="picker-column-track">{bandRows}</div>
                </div>
            </div>
            {hasArrows && renderArrow(1, !bounds.isTurning && shownRow >= bounds.max)}
        </div>
    );
}

/** The rows of a column, and the ones it can stop on. */
interface Bounds {
    /** The number of rows: the values, and the empty entry if there is one. */
    count: number;
    isLooping: boolean;
    /** Whether the values turn past the ends: in a looping column with no disabled value. */
    isTurning: boolean;
    /** The first and the last row that can be picked. */
    min: number;
    max: number;
    /** The row of the empty entry, or `undefined` for a column without one. */
    emptyRow?: number;
    /** The row where the loop of a column that turns starts: Home goes to it. */
    start: number;
}

/** Where the values are and how they move. */
interface Motion {
    /**
     * The row in the center, fractional while the values move. In a looping column, it is kept
     * from 0 to the number of rows.
     */
    position: number;
    /** How fast `position` changes, in values per ms. */
    velocity: number;
    /** Where the spring takes `position`. In a looping column, it can be past either end. */
    target?: number;
    glide?: Glide;
    hold?: Hold;
    /** Whether the user moves the values, rather than a new `value`, which moves them silently. */
    isUserMove?: boolean;
    /** Whether a move of the user has yet to come to rest, which `onRest` then reports. */
    isRestPending?: boolean;
}

/** The values gliding on after a flick, slowing down by `rate` per ms to stop on `target`. */
interface Glide {
    target: number;
    rate: number;
}

/** An arrow held down, toward the values below (`direction` 1) or above (-1), for `elapsed` ms. */
interface Hold {
    direction: 1 | -1;
    elapsed: number;
    /** The pointer that holds the arrow. */
    pointerId: number;
}

/** A finger on the values. */
interface Drag {
    pointerId: number;
    /** Where the finger touched, in px. */
    startY: number;
    /** The position of the values when the finger touched. */
    startPosition: number;
    /** The height of a value, in px. */
    valueHeight: number;
    /** The last positions of the finger and their times, the oldest first. */
    samples: { y: number; time: number }[];
    isDragging: boolean;
    /** Whether the values were moving when the finger touched them, which stops them. */
    wasMoving: boolean;
}

/**
 * The bounds of a column of `count` values, whose values from `min` to `max` can be picked. With
 * `hasEmpty`, the empty entry is the row before the value `loopStart` when that value and the one
 * before it can be picked, or else the row before the value `min`. The rows from it on are one row
 * lower than their values.
 */
function getBounds(
    count: number, isLooping: boolean, min = 0, max = count - 1,
    { hasEmpty = false, loopStart = 0 } = {}
): Bounds {
    const first = Math.max(min, 0);
    const last = Math.min(max, count - 1);
    const isEmptyAtStart = first < loopStart && loopStart <= last;
    return {
        count: hasEmpty ? count + 1 : count,
        isLooping,
        isTurning: isLooping && first === 0 && last === count - 1,
        min: first,
        max: hasEmpty ? last + 1 : last,
        emptyRow: hasEmpty ? (isEmptyAtStart ? loopStart : first) : undefined,
        start: loopStart
    };
}

/** The row of `value` in a column whose empty entry is the row `emptyRow`. */
function getRowOf(value: number | undefined, emptyRow: number | undefined) {
    if (value === undefined) return emptyRow ?? 0;
    return emptyRow !== undefined && value >= emptyRow ? value + 1 : value;
}

/** The value at `row`, or `undefined` at the empty entry. */
function getValueAt(row: number, emptyRow: number | undefined) {
    if (emptyRow === undefined || row < emptyRow) return row;
    return row === emptyRow ? undefined : row - 1;
}

/** The labels of the rows: `values`, with `emptyLabel` at `emptyRow`. */
function getRowLabels(values: string[], emptyLabel: string | undefined, emptyRow?: number) {
    if (emptyLabel === undefined || emptyRow === undefined) return values;
    return [ ...values.slice(0, emptyRow), emptyLabel, ...values.slice(emptyRow) ];
}

/**
 * The row of a clicked row whose dataset has `pickerOffset`, the offset of its value from the
 * first value of the middle copy, or `pickerEmpty`, the copy of its empty entry.
 */
function getClickedRow(dataset: DOMStringMap, valueCount: number, bounds: Bounds) {
    const { pickerOffset, pickerEmpty } = dataset;
    if (pickerEmpty !== undefined) {
        return Number(pickerEmpty) * bounds.count + (bounds.emptyRow ?? 0);
    }
    if (pickerOffset === undefined) return undefined;
    const offset = Number(pickerOffset);
    const copy = Math.floor(offset / valueCount);
    return copy * bounds.count + getRowOf(offset - copy * valueCount, bounds.emptyRow);
}

/** `target`, or the nearest position within the bounds in a column that does not turn. */
function constrain(target: number, bounds: Bounds) {
    return bounds.isTurning ? target : clamp(target, bounds.min, bounds.max);
}

/**
 * Whether the row `offset` from the first row of the middle copy cannot be picked. In a looping
 * column with disabled values, no row of the copies can.
 */
function isDisabled(offset: number, { isTurning, min, max }: Bounds) {
    return !isTurning && (offset < min || offset > max);
}

/**
 * The rows of `labels`, with `copies` of them above and below for a looping column. A clickable
 * row has the offset of its value from the first value of the middle copy in `data-picker-offset`,
 * or for an empty entry its copy in `data-picker-empty`.
 */
function renderRows(labels: string[], copies: number, bounds: Bounds, isClickable: boolean) {
    const { emptyRow } = bounds;
    const valueCount = emptyRow === undefined ? labels.length : labels.length - 1;
    const rows: VNode[] = [];
    for (let copy = -copies; copy <= copies; copy++) {
        for (const [ index, label ] of labels.entries()) {
            const offset = copy * labels.length + index;
            const value = getValueAt(index, emptyRow);
            const isEmpty = value === undefined;
            rows.push(
                <span
                    key={offset}
                    className={clsx("picker-column-value",
                        isDisabled(offset, bounds) && "picker-column-value-disabled")}
                    data-picker-offset={isClickable && !isEmpty
                        ? copy * valueCount + value
                        : undefined}
                    data-picker-empty={isClickable && isEmpty ? copy : undefined}
                >
                    {label}
                </span>
            );
        }
    }
    return rows;
}

/** How many copies of its values a looping column has above and below, to fill the viewport. */
function getSideCopies(count: number, isLooping: boolean) {
    return isLooping ? Math.ceil((SIDE_VALUES + 1) / count) : 0;
}

/** The `transform` of a track that puts the row at `position` in the center of the viewport. */
function getTrackTransform(position: number, count: number, copies: number) {
    const rows = (2 * copies + 1) * count;
    const topRow = copies * count + position - SIDE_VALUES;
    return `translateY(${(-100 * topRow) / rows}%)`;
}

/** Moves `motion` on by `elapsed` ms. Returns whether the values came to rest. */
function advance(motion: Motion, elapsed: number, bounds: Bounds) {
    if (motion.hold) runHold(motion, motion.hold, elapsed, bounds);
    const isAtRest = motion.glide
        ? stepGlide(motion, motion.glide, elapsed)
        : stepToTarget(motion, elapsed);
    if (bounds.isLooping) wrapMotion(motion, bounds.count);
    return isAtRest && !motion.hold;
}

/**
 * Whether a held arrow or a glide moves the values faster than {@link FAST_SPEED}. A move to a
 * value on the spring, such as after a click, does not count.
 */
function isMovingFast({ hold, glide, velocity }: Motion) {
    return (hold !== undefined || glide !== undefined) && Math.abs(velocity) > FAST_SPEED;
}

/** Moves the target of a held arrow on, once the arrow is held longer than {@link HOLD_DELAY}. */
function runHold(motion: Motion, hold: Hold, elapsed: number, bounds: Bounds) {
    const ranBefore = Math.max(0, hold.elapsed - HOLD_DELAY);
    hold.elapsed += elapsed;
    const running = Math.max(0, hold.elapsed - HOLD_DELAY) - ranBefore;
    if (!running) return;

    const speed = hold.elapsed <= HOLD_SLOW_TIME ? HOLD_SLOW_SPEED : HOLD_FAST_SPEED;
    const target = (motion.target ?? motion.position) + hold.direction * speed * running;
    motion.target = constrain(target, bounds);
}

/** Moves `motion` on the spring toward its target. Returns whether it arrived. */
function stepToTarget(motion: Motion, elapsed: number) {
    const target = motion.target ?? Math.round(motion.position);
    if (isMotionDisabled()) {
        motion.position = Math.round(target);
        motion.velocity = 0;
        return true;
    }

    const offset = motion.position - target;
    const next = stepSpring({ offset, velocity: motion.velocity }, elapsed);
    // The values stop on the target instead of passing it.
    const isPast = Math.sign(next.offset) !== Math.sign(offset);
    if (Math.abs(next.offset) < SPRING_REST || isPast) {
        motion.position = target;
        motion.velocity = 0;
        return true;
    }
    motion.position = target + next.offset;
    motion.velocity = next.velocity;
    return false;
}

/** Moves `motion` on its glide. Returns whether the glide stopped. */
function stepGlide(motion: Motion, glide: Glide, elapsed: number) {
    const offset = (motion.position - glide.target) * Math.exp(-glide.rate * elapsed);
    if (Math.abs(offset) < GLIDE_REST) {
        motion.position = glide.target;
        motion.target = glide.target;
        motion.velocity = 0;
        motion.glide = undefined;
        return true;
    }
    motion.position = glide.target + offset;
    motion.velocity = -glide.rate * offset;
    return false;
}

/**
 * The glide of values let go at `position` with `velocity`, in values per ms. It stops on the
 * value nearest to the end of a coast that slows down by {@link GLIDE_DECELERATION}. `undefined`
 * when the values are too slow to glide, or when that value is not ahead of them, at the first or
 * the last value that can be picked in a column that does not turn.
 */
function getGlide(position: number, velocity: number, bounds: Bounds) {
    if (Math.abs(velocity) < GLIDE_MIN_VELOCITY) return undefined;
    const target = constrain(Math.round(position + velocity / GLIDE_DECELERATION), bounds);
    // The rate that stops the glide on `target`.
    const rate = velocity / (target - position);
    return rate > 0 && Number.isFinite(rate) ? { target, rate } : undefined;
}

/** Puts the values where they head to at once, as with motion turned off. */
function settleAtOnce(motion: Motion, bounds: Bounds) {
    const target = Math.round(motion.glide?.target ?? motion.target ?? motion.position);
    motion.position = target;
    motion.target = target;
    motion.velocity = 0;
    motion.glide = undefined;
    if (bounds.isLooping) wrapMotion(motion, bounds.count);
}

/** Moves `motion` by whole turns of a looping column, so that `position` is from 0 to `count`. */
function wrapMotion(motion: Motion, count: number) {
    const shift = Math.floor(motion.position / count) * count;
    if (shift) shiftMotion(motion, -shift);
}

/** Moves `motion` and where it heads to by `shift` rows. */
function shiftMotion(motion: Motion, shift: number) {
    motion.position += shift;
    if (motion.target !== undefined) motion.target += shift;
    if (motion.glide) motion.glide.target += shift;
}

/**
 * The row that `key` moves to from `from`, which can be past either end of a column that turns,
 * or `undefined` for other keys.
 */
function getKeyTarget(key: string, from: number, { count, isTurning, min, max, start }: Bounds) {
    switch (key) {
        case "ArrowUp": return from - 1;
        case "ArrowDown": return from + 1;
        case "PageUp": return from - PAGE_STEP;
        case "PageDown": return from + PAGE_STEP;
        case "Home": return isTurning ? getNearestTurn(start, from, count) : min;
        case "End": return isTurning ? getNearestTurn(start - 1, from, count) : max;
        default: return undefined;
    }
}

/** The turn of `row` nearest to `from`, in a looping column of `count` rows. */
function getNearestTurn(row: number, from: number, count: number) {
    return row + count * Math.round((from - row) / count);
}

/** The row at `target`, which can be past either end of a looping column. */
function toRow(target: number, count: number, isLooping: boolean) {
    const index = Math.round(target);
    return isLooping ? wrap(index, count) : clamp(index, 0, count - 1);
}

/** The height of a value in `viewport`, in px, or 1 before it is laid out. */
function getValueHeight(viewport: HTMLElement | null) {
    return (viewport?.clientHeight ?? 0) / (2 * SIDE_VALUES + 1) || 1;
}

/** Adds where the finger is, and keeps the samples of the last {@link FLICK_WINDOW} ms. */
function addSample({ samples }: Drag, y: number, time: number) {
    samples.push({ y, time });
    const firstRecent = samples.findIndex((sample) => time - sample.time <= FLICK_WINDOW);
    samples.splice(0, Math.min(firstRecent, samples.length - 2));
}

/**
 * How fast the finger moved down over its last samples, in px per ms, or 0 if it rested longer
 * than {@link FLICK_WINDOW} before lifting at `time`.
 */
function getFingerSpeed({ samples }: Drag, time: number) {
    const first = samples[0];
    const last = samples.at(-1);
    if (!first || !last || last.time <= first.time || time - last.time > FLICK_WINDOW) return 0;
    return (last.y - first.y) / (last.time - first.time);
}

function wrap(value: number, count: number) {
    return ((value % count) + count) % count;
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max);
}
