import "./PickerColumn.css";

import clsx from "clsx";
import {
    createRef, type RefObject, type TargetedMouseEvent, type TargetedPointerEvent
} from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { isModified, useCapturedKeys } from "../launch_bar/CalendarViews";
import Icon from "./Icon";
import { pointerMoved } from "./menu_context";
import { isMotionDisabled, stepSpring, vibrateTick } from "./SwipePages";
import { useViewZoom } from "./view_zoom";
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
     * or `undefined` for the entry of `emptyLabel`. A new `value` reports nothing, and neither does
     * a press on an arrow that turns into a pinch.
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
     * Shows only the values whose index is a multiple of `step`, 1 by default, and the entry of
     * `emptyLabel`. The wheel, a finger, Page Up and Page Down stop on the values shown. The
     * arrows, Up and Down move by one value, and the band shows a value without a row between the
     * two rows around it.
     */
    step?: number;
    /**
     * The sizes that `step` changes between, the smallest first, which must include `step`. The
     * values then zoom when `step` changes. Without `steps`, they change at once.
     */
    steps?: number[];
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

/** The rows shown above and below the center. */
const SIDE_VALUES = 3;
/** The values that Page Up and Page Down move by, rounded up to a whole number of rows. */
const PAGE_STEP = 5;
/** How close to its target, in entries of the band, the spring counts as settled. */
const SPRING_REST = 0.005;
/** How far a finger moves, in px, before it drags the values. */
const DRAG_START = 6;
/** The last part of a drag, in ms, whose speed the values keep when the finger lifts. */
const FLICK_WINDOW = 100;
/** How fast the values must move when the finger lifts, in rows per ms, to glide on. */
const GLIDE_MIN_VELOCITY = 0.002;
/** How fast a glide slows down, per ms. A glide covers its starting speed divided by this. */
const GLIDE_DECELERATION = 0.003;
/** How close to its target, in entries of the band, a glide counts as settled. */
const GLIDE_REST = 0.01;
/** How long, in ms, an arrow is held before the values start to run. */
const HOLD_DELAY = 300;
/** How long after the press, in ms, the values run at the slow speed. */
const HOLD_SLOW_TIME = 1000;
/** How fast the values run while an arrow is held, in values per ms: first slow, then fast. */
const HOLD_SLOW_SPEED = 0.006;
const HOLD_FAST_SPEED = 0.02;
/**
 * The speed, in entries that pass the band per ms, above which a held arrow or a glide counts as
 * fast: halfway between the two speeds of a held arrow.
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
 * On the focused column, Up and Down move by a value, Page Up and Page Down by five values, or to
 * the next value shown with a larger `step`, and Home and End to the first and the last value that
 * can be picked, in the order the column reads.
 */
export default function PickerColumn({
    values, value, onChange, onRest, emptyLabel, emptyValueText, loopStart = 0, label,
    isLooping = false, step = 1, steps = [ step ], min, max, hasArrows = true,
    enableScrollWheel = false, className
}: PickerColumnProps) {
    const hasEmpty = emptyLabel !== undefined;
    const getStepBounds = (size: number) =>
        getBounds(values.length, isLooping, min, max, { hasEmpty, loopStart, step: size });
    const limits = [ values.length, isLooping, min, max, hasEmpty, loopStart ];
    const bounds = useMemo(() => getStepBounds(step), [ ...limits, step ]);
    /** The bounds of the band, which has a row for each entry. */
    const bandBounds = useMemo(() => getStepBounds(1), limits);
    const { emptyEntry } = bounds;
    /** The bounds that the motion is in. */
    const boundsRef = useRef(bounds);
    const columnRef = useRef<HTMLDivElement>(null);
    const viewportRef = useRef<HTMLDivElement>(null);
    /** The track of the rows of each step drawn. */
    const trackRefs = useRef<Record<string, RefObject<HTMLDivElement | null>>>({});
    const bandTrackRef = useRef<HTMLDivElement>(null);
    /** The rows of the band that are not in their own place. */
    const swappedRowsRef = useRef<SwappedRows>([]);
    const motionRef = useRef(getMotionAt(getEntryOf(value, emptyEntry), bounds));
    const frameRef = useRef<number | undefined>(undefined);
    const dragRef = useRef<Drag | undefined>(undefined);
    /** Whether the next click ends a touch that dragged or stopped the values. */
    const isClickDroppedRef = useRef(false);
    /** The value given, or the value reported since. */
    const shownRef = useRef(value);
    /** The position of the values at the last paint, and the value nearest to the center. */
    const paintedRef = useRef(motionRef.current.position);
    const centeredRef = useRef(value);
    const [ shown, setShown ] = useState(value);
    const shownEntry = getEntryOf(shown, emptyEntry);
    /** Whether the values moved since the pointer last moved, which turns the rows' hover off. */
    const [ isScrolled, setIsScrolled ] = useState(false);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onRestRef = useRef(onRest);
    onRestRef.current = onRest;
    const labels = useMemo(() => getEntryLabels(values, emptyLabel, emptyEntry),
        [ values, emptyLabel, emptyEntry ]);
    const bandRows = useMemo(() => renderRows(labels, bandBounds, false), [ labels, bandBounds ]);
    /** The steps whose rows are drawn: `step`, and during a zoom also those it goes through. */
    const drawnSteps = useViewZoom(String(step), {
        levels: Object.fromEntries(steps.map((size, level) => [ size, level ])),
        getView: (size) => trackRefs.current[size]?.current?.parentElement ?? null,
        getCell: () => null
    }).map(Number);
    const paintRef = useRef(paint);
    paintRef.current = paint;
    const onWheel = useWheelSteps((direction) =>
        moveTo(moveByRows(getHeading(), direction, bounds)));

    // Before the paint: a new step has other rows, and new limits can move the empty entry. The
    // motion goes on in the new rows, so that the shown value stays in the center.
    useLayoutEffect(() => {
        const previous = boundsRef.current;
        boundsRef.current = bounds;
        const isNewStep = previous.step !== step;
        if (isNewStep || previous.emptyEntry !== emptyEntry) {
            const motion = motionRef.current;
            const { position } = motion;
            const shift = getEntryOf(shownRef.current, emptyEntry)
                - getEntryOf(shownRef.current, previous.emptyEntry);
            convertMotion(motion, shift, previous, bounds);
            paintedRef.current = motion.position;
            if (dragRef.current) dragRef.current.startPosition += motion.position - position;
            if (isNewStep) setIsScrolled(true);
        }
        paint();
    });

    useLayoutEffect(() => {
        if (value === shownRef.current) return;
        show(value);
        dragRef.current = undefined;
        const motion = motionRef.current;
        motion.hold = undefined;
        motion.isUserMove = false;
        motion.isRestPending = false;
        moveToShown();
    }, [ value ]);

    useEffect(() => stop, []);

    // On the window, as the finger or the pointer can leave the column.
    const pointerHandlersRef = useRef({ onSecondFinger, onPointerMove, onPointerEnd, endHold });
    pointerHandlersRef.current = { onSecondFinger, onPointerMove, onPointerEnd, endHold };
    useLayoutEffect(() => {
        const onDown = (e: PointerEvent) => {
            if (isSecondFinger(e)) pointerHandlersRef.current.onSecondFinger();
        };
        const onMove = (e: PointerEvent) => pointerHandlersRef.current.onPointerMove(e);
        const onEnd = (e: PointerEvent) => pointerHandlersRef.current.onPointerEnd(e);
        const onBlur = () => pointerHandlersRef.current.endHold();
        window.addEventListener("pointerdown", onDown, true);
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onEnd);
        window.addEventListener("pointercancel", onEnd);
        window.addEventListener("blur", onBlur);
        return () => {
            window.removeEventListener("pointerdown", onDown, true);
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
        moveTo(target, e.key === "ArrowUp" || e.key === "ArrowDown");
        e.preventDefault();
        e.stopPropagation();
    });

    /** The entry the values move to, or the nearest one while they rest or are dragged. */
    function getHeading() {
        return Math.round(motionRef.current.target);
    }

    function show(shownValue: number | undefined) {
        shownRef.current = shownValue;
        setShown(shownValue);
    }

    /**
     * Moves the values to the entry `target`, or the nearest entry that can be picked, on the
     * spring, and reports its value. With `isFine`, each entry on the way passes the band, unless
     * the move goes on from one without it. `isRestPending` is whether `onRest` reports its end.
     */
    function moveTo(target: number, isFine = false, isRestPending = true) {
        const motion = motionRef.current;
        const isAtRest = frameRef.current === undefined;
        motion.isUserMove = true;
        motion.isRestPending = isRestPending;
        aimMotion(motion, bounds, {
            target: constrain(target, bounds), isFine: isFine && (isAtRest || motion.isFine)
        });
        report(motion.target);
        run();
    }

    /** Moves the values to the shown one, the short way round, without a report. */
    function moveToShown() {
        const motion = motionRef.current;
        const entry = getEntryOf(shownRef.current, emptyEntry);
        aimMotion(motion, bounds, {
            target: bounds.isTurning
                ? getNearestTurn(entry, getNearestStop(motion).entry, bounds.count)
                : entry
        });
        run();
    }

    /** Calls `onChange` with the value at `target`, unless that value is shown already. */
    function report(target: number) {
        const reported = getValueAt(getIndex(target, bounds), emptyEntry);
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
            settle(motion, bounds);
            paint();
            if (!motion.hold) {
                reportRest();
                return;
            }
        }
        if (frameRef.current !== undefined) return;

        let lastTime: number | undefined;
        const onFrame = (time: number) => {
            const elapsed = lastTime === undefined ? 0 : time - lastTime;
            lastTime = time;
            const isAtRest = advance(motionRef.current, elapsed, boundsRef.current);
            paintRef.current();
            frameRef.current = isAtRest ? undefined : requestAnimationFrame(onFrame);
            if (isAtRest) reportRest();
        };
        frameRef.current = requestAnimationFrame(onFrame);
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
     * Moves the rows of each step drawn so that the position of the values is in the center, and
     * the band with them. Vibrates the device when the user moved another value there.
     */
    function paint() {
        const motion = motionRef.current;
        const { position } = motion;
        // The browser keeps `:hover` on a row that moves from under the pointer.
        if (position !== paintedRef.current) setIsScrolled(true);
        paintedRef.current = position;
        for (const size of drawnSteps) {
            const track = trackRefs.current[size].current;
            const isShown = size === step;
            const stepBounds = isShown ? bounds : getStepBounds(size);
            const center = isShown ? position : toRow(toEntry(position, bounds), stepBounds);
            if (track) track.style.transform = getTrackTransform(center, stepBounds);
        }
        if (bandTrackRef.current) {
            swappedRowsRef.current = paintBand(
                bandTrackRef.current, swappedRowsRef.current, motion, bandBounds);
        }
        const centered = getValueAt(getIndex(getNearestStop(motion).entry, bounds), emptyEntry);
        if (centered !== centeredRef.current && motion.isUserMove) vibrateTick();
        centeredRef.current = centered;
    }

    function onPointerDown(e: TargetedPointerEvent<HTMLDivElement>) {
        if (isSecondFinger(e)) return;
        isClickDroppedRef.current = false;
        if (e.pointerType !== "touch") return;

        const wasMoving = frameRef.current !== undefined;
        stop();
        const motion = motionRef.current;
        motion.velocity = 0;
        motion.hold = undefined;
        motion.isUserMove = true;
        // The band moves with the finger from the start, also after a fast glide.
        motion.band.isStill = false;
        aimMotion(motion, bounds, { target: getNearestStop(motion).entry });
        paint();
        dragRef.current = {
            pointerId: e.pointerId,
            startY: e.clientY,
            startPosition: motion.position,
            rowHeight: getRowHeight(viewportRef.current),
            samples: [ { y: e.clientY, time: e.timeStamp } ],
            isDragging: false,
            wasMoving
        };
    }

    /**
     * Drops what the first finger does once a second one joins it, as for a pinch. Dragged values
     * go back to the shown one, and a press on an arrow is taken back unless the values run.
     */
    function onSecondFinger() {
        const motion = motionRef.current;
        const { hold } = motion;
        if (hold && hold.elapsed <= HOLD_DELAY) {
            motion.hold = undefined;
            moveTo(getHeading() - hold.direction, true, hold.wasRestPending);
        } else {
            endHold();
        }
        if (dragRef.current) {
            dragRef.current = undefined;
            isClickDroppedRef.current = true;
            moveToShown();
        }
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
        const position = drag.startPosition - distance / drag.rowHeight;
        const motion = motionRef.current;
        motion.position = bounds.isTurning
            ? wrap(position, bounds.rows.length)
            : clamp(position, toRow(bounds.min, bounds), toRow(bounds.max, bounds));
        moveBand(motion, bounds);
        motion.target = getNearestStop(motion).entry;
        if (!isMotionDisabled()) paint();
    }

    function onPointerEnd(e: PointerEvent) {
        if (motionRef.current.hold?.pointerId === e.pointerId) endHold();
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointerId) return;

        dragRef.current = undefined;
        if (drag.isDragging) {
            const speed = e.type === "pointerup" ? getFingerSpeed(drag, e.timeStamp) : 0;
            release(-speed / drag.rowHeight);
        } else if (drag.wasMoving) {
            // A touch that stops moving values does not pick the value under it.
            isClickDroppedRef.current = true;
            moveTo(getNearestStop(motionRef.current).entry);
        }
    }

    /** Lets go of the values at `velocity`, in rows per ms. */
    function release(velocity: number) {
        const motion = motionRef.current;
        const glide = isMotionDisabled() ? undefined : getGlide(motion.position, velocity, bounds);
        motion.velocity = isMotionDisabled() ? 0 : velocity;
        if (!glide) {
            moveTo(getNearestStop(motion).entry);
            return;
        }
        motion.isRestPending = true;
        aimMotion(motion, bounds, glide);
        report(glide.target);
        run();
    }

    function startHold(e: TargetedPointerEvent<HTMLElement>, direction: 1 | -1) {
        if (e.button !== 0 || isSecondFinger(e)) return;
        // A touch on an arrow does not drag the values.
        e.stopPropagation();
        isClickDroppedRef.current = false;
        const motion = motionRef.current;
        // Set before `moveTo()`, so that `run()` does not report the first step to `onRest`.
        motion.hold = {
            direction, elapsed: 0, pointerId: e.pointerId, wasRestPending: !!motion.isRestPending
        };
        moveTo(getHeading() + direction, true);
    }

    /** Stops the values of a held arrow on the next whole value. */
    function endHold() {
        const motion = motionRef.current;
        const { hold, target } = motion;
        if (!hold) return;
        motion.hold = undefined;
        moveTo(hold.direction > 0 ? Math.ceil(target) : Math.floor(target), true);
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
        const target = e.target instanceof Element ? getClickTarget(e.target) : undefined;
        if (target !== undefined && !isDisabled(target, bounds)) moveTo(target);
    }

    /** The entry that a click on `element` picks: the one shown for the band, which covers rows. */
    function getClickTarget(element: Element) {
        if (element.closest(".picker-column-band")) return getHeading();
        const row = element.closest<HTMLElement>("[data-picker-offset], [data-picker-empty]");
        return row ? getClickedEntry(row.dataset, values.length, bounds) : undefined;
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
            aria-valuemax={getValueAt(bounds.max, emptyEntry)}
            aria-valuenow={shown}
            aria-valuetext={shown === undefined ? emptyValueText ?? emptyLabel : values[shown]}
            data-menu-keys="ArrowUp ArrowDown"
            onWheel={enableScrollWheel ? onWheel : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={restoreHover}
            onClickCapture={onClickCapture}
            onClick={onClick}
        >
            {hasArrows && renderArrow(-1, !bounds.isTurning && shownEntry <= bounds.min)}
            <div ref={viewportRef} className="picker-column-viewport" aria-hidden="true">
                {drawnSteps.map((size) => (
                    <PickerRows
                        key={size}
                        trackRef={trackRefs.current[size] ??= createRef()}
                        labels={labels}
                        bounds={size === step ? bounds : getStepBounds(size)}
                        isLeaving={size !== step}
                    />
                ))}
                <div className="picker-column-band">
                    <div ref={bandTrackRef} className="picker-column-track">{bandRows}</div>
                </div>
            </div>
            {hasArrows && renderArrow(1, !bounds.isTurning && shownEntry >= bounds.max)}
        </div>
    );
}

interface PickerRowsProps {
    trackRef: RefObject<HTMLDivElement | null>;
    labels: string[];
    bounds: Bounds;
    /** Set during a zoom from these rows to those of another step. */
    isLeaving: boolean;
}

/** The rows of a column for one step. */
function PickerRows({ trackRef, labels, bounds, isLeaving }: PickerRowsProps) {
    const rows = useMemo(() => renderRows(labels, bounds, true), [ labels, bounds ]);
    return (
        <div className="picker-column-layer" inert={isLeaving}>
            <div ref={trackRef} className="picker-column-track">{rows}</div>
        </div>
    );
}

/**
 * The entries of a column, which are its values and the empty entry, counted in the order they are
 * read, and the ones it can stop on. In a looping column, an entry can be past either end.
 */
interface Bounds {
    /** The number of entries. */
    count: number;
    /** The entries that have a row: the values at a multiple of `step`, and the empty entry. */
    rows: number[];
    /** The position of each entry, between two rows for an entry without a row. */
    positions: number[];
    step: number;
    isLooping: boolean;
    /** Whether the values turn past the ends: in a looping column with no disabled value. */
    isTurning: boolean;
    /** The first and the last entry that can be picked. */
    min: number;
    max: number;
    /** The empty entry, or `undefined` for a column without one. */
    emptyEntry?: number;
    /** The entry where the loop of a column that turns starts: Home goes to it. */
    start: number;
}

/** Where a move takes the values. */
interface Aim {
    /**
     * The entry the values stop on, fractional while a held arrow runs, or the nearest entry while
     * a finger drags them.
     */
    target: number;
    /** For a glide after a flick, how much it slows down, per ms. Without it, a spring moves. */
    rate?: number;
    /** Whether each entry passes the band, as for the arrows, and not only those with a row. */
    isFine?: boolean;
}

/** Where the values are and how they move. */
interface Motion extends Aim {
    /**
     * The row in the center, fractional while the values move or for an entry between two rows. In
     * a looping column, it is kept from 0 to the number of rows.
     */
    position: number;
    /** How fast `position` changes, in rows per ms. */
    velocity: number;
    hold?: Hold;
    /** Whether the user moves the values, rather than a new `value`, which moves them silently. */
    isUserMove?: boolean;
    /** Whether a move of the user has yet to come to rest, which `onRest` then reports. */
    isRestPending?: boolean;
    band: Band;
}

/** The two entries that the center is between, which slide through the band. */
interface Band {
    above: Stop;
    below: Stop;
    /**
     * A position between them, and how far the band was from the entry above, 0, to the one below,
     * 1, when the values were there. From there, it reaches either entry as its row does.
     */
    from: { row: number; share: number };
    /** Whether the nearest one is in the center without sliding, as the values move fast. */
    isStill: boolean;
}

/** An entry and its position. */
interface Stop {
    entry: number;
    row: number;
}

/** An arrow held down, toward the values below (`direction` 1) or above (-1), for `elapsed` ms. */
interface Hold {
    direction: 1 | -1;
    elapsed: number;
    /** The pointer that holds the arrow. */
    pointerId: number;
    /** Whether a move from before the press has yet to come to rest. */
    wasRestPending: boolean;
}

/** A finger on the values. */
interface Drag {
    pointerId: number;
    /** Where the finger touched, in px. */
    startY: number;
    /** The position of the values when the finger touched. */
    startPosition: number;
    /** The height of a row, in px. */
    rowHeight: number;
    /** The last positions of the finger and their times, the oldest first. */
    samples: { y: number; time: number }[];
    isDragging: boolean;
    /** Whether the values were moving when the finger touched them, which stops them. */
    wasMoving: boolean;
}

/**
 * The bounds of a column of `count` values, whose values from `min` to `max` can be picked. With
 * `hasEmpty`, the empty entry comes before the value `loopStart` when that value and the one before
 * it can be picked, or else before the value `min`. The entries after it are one more than their
 * values.
 */
function getBounds(
    count: number, isLooping: boolean, min = 0, max = count - 1,
    { hasEmpty = false, loopStart = 0, step = 1 } = {}
): Bounds {
    const first = Math.max(min, 0);
    const last = Math.min(max, count - 1);
    const isEmptyAtStart = first < loopStart && loopStart <= last;
    const emptyEntry = hasEmpty ? (isEmptyAtStart ? loopStart : first) : undefined;
    const entries = Array.from({ length: hasEmpty ? count + 1 : count }, (_, entry) => entry);
    const rows = entries.filter((entry) => (getValueAt(entry, emptyEntry) ?? 0) % step === 0);
    return {
        count: entries.length,
        rows,
        positions: rows.flatMap((entry, row) => {
            const length = (rows[row + 1] ?? entries.length) - entry;
            return Array.from({ length }, (_, index) => row + index / length);
        }),
        step,
        isLooping,
        isTurning: isLooping && first === 0 && last === count - 1,
        min: first,
        max: hasEmpty ? last + 1 : last,
        emptyEntry,
        start: loopStart
    };
}

/** The entry of `value` in a column with the empty entry `emptyEntry`. */
function getEntryOf(value: number | undefined, emptyEntry: number | undefined) {
    if (value === undefined) return emptyEntry ?? 0;
    return emptyEntry !== undefined && value >= emptyEntry ? value + 1 : value;
}

/** The value of `entry`, or `undefined` for the empty entry. */
function getValueAt(entry: number, emptyEntry: number | undefined) {
    if (emptyEntry === undefined || entry < emptyEntry) return entry;
    return entry === emptyEntry ? undefined : entry - 1;
}

/** `entry` without the turns that it is past either end of a looping column. */
function getIndex(entry: number, { count, isLooping }: Bounds) {
    return isLooping ? wrap(entry, count) : entry;
}

/** The labels of the entries: `values`, with `emptyLabel` at `emptyEntry`. */
function getEntryLabels(values: string[], emptyLabel: string | undefined, emptyEntry?: number) {
    if (emptyLabel === undefined || emptyEntry === undefined) return values;
    return [ ...values.slice(0, emptyEntry), emptyLabel, ...values.slice(emptyEntry) ];
}

/** The position of `entry`, which can be fractional or past either end. */
function toRow(entry: number, { count, rows, positions }: Bounds) {
    const turn = Math.floor(entry / count);
    const index = Math.floor(entry) - turn * count;
    const position = positions[index];
    const next = positions[index + 1] ?? rows.length;
    return turn * rows.length + position + (entry - Math.floor(entry)) * (next - position);
}

/** The entry at `position`, fractional between two entries. */
function toEntry(position: number, { count, rows }: Bounds) {
    const turn = Math.floor(position / rows.length);
    const index = position - turn * rows.length;
    const row = Math.floor(index);
    const next = rows[row + 1] ?? count;
    return turn * count + rows[row] + (index - row) * (next - rows[row]);
}

/**
 * The entry `distance` rows below `entry`, or above it if negative. From an entry between two rows,
 * the row that the move reaches first counts as one.
 */
function moveByRows(entry: number, distance: number, bounds: Bounds) {
    const position = toRow(entry, bounds);
    return toEntry((distance > 0 ? Math.floor(position) : Math.ceil(position)) + distance, bounds);
}

/**
 * The entry of a clicked row whose dataset has `pickerOffset`, the offset of its value from the
 * first value of the middle copy, or `pickerEmpty`, the copy of its empty entry.
 */
function getClickedEntry(dataset: DOMStringMap, valueCount: number, bounds: Bounds) {
    const { pickerOffset, pickerEmpty } = dataset;
    if (pickerEmpty !== undefined) {
        return Number(pickerEmpty) * bounds.count + (bounds.emptyEntry ?? 0);
    }
    if (pickerOffset === undefined) return undefined;
    const offset = Number(pickerOffset);
    const copy = Math.floor(offset / valueCount);
    return copy * bounds.count + getEntryOf(offset - copy * valueCount, bounds.emptyEntry);
}

/** `target`, or the nearest entry within the bounds in a column that does not turn. */
function constrain(target: number, bounds: Bounds) {
    return bounds.isTurning ? target : clamp(target, bounds.min, bounds.max);
}

/**
 * Whether `entry` cannot be picked. In a looping column with disabled values, no entry past the
 * ends can.
 */
function isDisabled(entry: number, { isTurning, min, max }: Bounds) {
    return !isTurning && (entry < min || entry > max);
}

/**
 * The rows of a column with `labels`, and for a looping column copies of the first and the last
 * rows past the ends. A clickable row has the offset of its value from the first value of the
 * middle copy, which has every row, in `data-picker-offset`, or for an empty entry its copy in
 * `data-picker-empty`.
 */
function renderRows(labels: string[], bounds: Bounds, isClickable: boolean) {
    const { count, rows, emptyEntry } = bounds;
    const valueCount = emptyEntry === undefined ? count : count - 1;
    const sideRows = getSideRows(bounds);
    return Array.from({ length: rows.length + 2 * sideRows }, (_, child) => {
        const row = child - sideRows;
        const copy = Math.floor(row / rows.length);
        const index = rows[row - copy * rows.length];
        const entry = copy * count + index;
        const value = getValueAt(index, emptyEntry);
        const isEmpty = value === undefined;
        return (
            <span
                key={entry}
                className={clsx("picker-column-value",
                    isDisabled(entry, bounds) && "picker-column-value-disabled")}
                data-picker-offset={isClickable && !isEmpty
                    ? copy * valueCount + value
                    : undefined}
                data-picker-empty={isClickable && isEmpty ? copy : undefined}
            >
                {labels[index]}
            </span>
        );
    });
}

/** How many rows a looping column has past each end, to fill the viewport there. */
function getSideRows({ isLooping }: Bounds) {
    return isLooping ? SIDE_VALUES + 1 : 0;
}

/** The `transform` of a track that puts the row at `position` in the center of the viewport. */
function getTrackTransform(position: number, bounds: Bounds) {
    const sideRows = getSideRows(bounds);
    const topRow = sideRows + position - SIDE_VALUES;
    return `translateY(${(-100 * topRow) / (bounds.rows.length + 2 * sideRows)}%)`;
}

/** Two rows, either of which can be missing past an end of a column that does not loop. */
type SwappedRows = (HTMLElement | undefined)[];

/**
 * Moves `track`, the rows of all entries, so that the band shows the two entries that it is
 * between, or the nearest one while it does not slide. To slide between two that are not
 * neighbors, the row of the lower one swaps places with the row below the upper one. Returns the
 * rows swapped, which the next call takes as `swapped`.
 */
function paintBand(track: HTMLElement, swapped: SwappedRows, motion: Motion, bounds: Bounds) {
    const { above, below, isStill } = motion.band;
    const share = getBandShare(motion);
    const distance = below.entry - above.entry;
    const upper = getIndex(above.entry, bounds);
    track.style.transform =
        getTrackTransform(upper + (isStill ? Math.round(share) * distance : share), bounds);

    const isSwapping = share > 0 && !isStill && distance > 1;
    const rows = track.children as HTMLCollectionOf<HTMLElement>;
    const neighbor = getSideRows(bounds) + upper + 1;
    const lower = getSideRows(bounds) + getIndex(below.entry, bounds);
    const swap: SwappedRows = isSwapping ? [ rows[neighbor], rows[lower] ] : [];
    for (const row of swapped) {
        if (!swap.includes(row)) row?.style.removeProperty("transform");
    }
    swap[0]?.style.setProperty("transform", `translateY(${100 * (lower - neighbor)}%)`);
    swap[1]?.style.setProperty("transform", `translateY(${100 * (neighbor - lower)}%)`);
    return swap;
}

/** A motion at rest on `entry`. */
function getMotionAt(entry: number, bounds: Bounds): Motion {
    const above = getStop(entry, bounds);
    const from = { row: above.row, share: 0 };
    const motion = {
        target: entry, position: above.row, velocity: 0,
        band: { above, below: above, from, isStill: false }
    };
    aimBand(motion, bounds);
    return motion;
}

/** Puts the values on the entry nearest to their target, at rest. */
function settle(motion: Motion, bounds: Bounds) {
    Object.assign(motion, getMotionAt(getIndex(Math.round(motion.target), bounds), bounds));
    motion.rate = undefined;
}

/** Moves the values toward another target from where they are, at the speed they have. */
function aimMotion(motion: Motion, bounds: Bounds, { target, rate, isFine }: Aim) {
    motion.target = target;
    motion.rate = rate;
    motion.isFine = isFine;
    aimBand(motion, bounds);
}

/** Moves `motion` on by `elapsed` ms. Returns whether the values came to rest. */
function advance(motion: Motion, elapsed: number, bounds: Bounds) {
    if (motion.hold) runHold(motion, motion.hold, elapsed, bounds);
    const isOnTarget = motion.rate === undefined
        ? stepToTarget(motion, elapsed, bounds)
        : stepGlide(motion, motion.rate, elapsed, bounds);
    if (isOnTarget && !motion.hold) {
        settle(motion, bounds);
        return true;
    }
    if (bounds.isLooping) wrapMotion(motion, bounds);
    moveBand(motion, bounds);
    return false;
}

function getStop(entry: number, bounds: Bounds): Stop {
    return { entry, row: toRow(entry, bounds) };
}

/** How far the band is from its entry above, 0, to the one below, 1. */
function getBandShare(motion: Motion) {
    const { row, share } = motion.band.from;
    return share + (motion.position - row) / getBandLength(motion);
}

/** How many rows the values move by while the band slides by a whole entry. */
function getBandLength({ position, band: { above, below, from } }: Motion) {
    return position < from.row
        ? (from.row - above.row) / from.share
        : (below.row - from.row) / (1 - from.share);
}

/** The entry of the band that is nearest to the center. */
function getNearestStop(motion: Motion) {
    return getBandShare(motion) < 0.5 ? motion.band.above : motion.band.below;
}

/**
 * Moves the band on to the entries that the position is between. As an entry passes the center,
 * the band starts or stops sliding, since both placements match there.
 */
function moveBand(motion: Motion, bounds: Bounds) {
    const { position, band } = motion;
    const { above, below } = band;
    while (position >= band.below.row) {
        band.above = band.below;
        band.below = getNextStop(motion, band.above.entry, 1, bounds);
    }
    while (position < band.above.row) {
        band.below = band.above;
        band.above = getNextStop(motion, band.below.entry, -1, bounds);
    }
    const hasMoved = band.above !== above || band.below !== below;
    if (hasMoved) band.from = { row: band.above.row, share: 0 };
    if (hasMoved || position === band.above.row) band.isStill = isMovingFast(motion);
}

/**
 * The entry that passes the band after `entry` on the way down (1) or up (-1): for the arrows the
 * next one, or else the next one with a row, unless the target or a limit comes before it.
 */
function getNextStop(motion: Motion, entry: number, direction: 1 | -1, bounds: Bounds) {
    if (motion.isFine) return getStop(entry + direction, bounds);
    const { isTurning, min, max } = bounds;
    const ends = isTurning ? [ motion.target ] : [ motion.target, min, max ];
    const distances = [ moveByRows(entry, direction, bounds), ...ends ]
        .map((next) => (next - entry) * direction)
        .filter((distance) => distance > 0);
    return getStop(entry + Math.min(...distances) * direction, bounds);
}

/**
 * Fits the band to a new target. A target between the two entries of the band takes the place of
 * the one behind it, which the values do not reach, and the band slides on from where it is.
 */
function aimBand(motion: Motion, bounds: Bounds) {
    const { band } = motion;
    const share = getBandShare(motion);
    const target = getStop(Math.round(motion.target), bounds);
    if (Math.abs(target.row - motion.position) < SPRING_REST / bounds.step) {
        motion.position = target.row;
        band.above = target;
    }
    const { position } = motion;
    if (position === band.above.row) {
        band.below = getNextStop(motion, band.above.entry, 1, bounds);
        band.from = { row: position, share: 0 };
        return;
    }
    if (target.row > band.above.row && target.row < band.below.row) {
        band[target.row < position ? "above" : "below"] = target;
    }
    band.from = { row: position, share };
}

/**
 * Takes `motion` from the rows of `previous` into those of `bounds`, where its entries are `shift`
 * further down. The band shows what it did.
 */
function convertMotion(motion: Motion, shift: number, previous: Bounds, bounds: Bounds) {
    const { above, below } = motion.band;
    const share = getBandShare(motion);
    motion.target += shift;
    motion.position = toRow(toEntry(motion.position, previous) + shift, bounds);
    motion.band.above = getStop(above.entry + shift, bounds);
    motion.band.below = getStop(below.entry + shift, bounds);
    motion.band.from = { row: motion.position, share };
    motion.velocity *= (motion.band.below.row - motion.band.above.row) / (below.row - above.row);
    aimBand(motion, bounds);
}

/**
 * Whether a held arrow or a glide moves the values faster than {@link FAST_SPEED}. A move to a
 * value on the spring, such as after a click, does not count.
 */
function isMovingFast(motion: Motion) {
    const { hold, rate, velocity } = motion;
    return (hold !== undefined || rate !== undefined)
        && Math.abs(velocity) / getBandLength(motion) > FAST_SPEED;
}

/** Moves the target of a held arrow on, once the arrow is held longer than {@link HOLD_DELAY}. */
function runHold(motion: Motion, hold: Hold, elapsed: number, bounds: Bounds) {
    const ranBefore = Math.max(0, hold.elapsed - HOLD_DELAY);
    hold.elapsed += elapsed;
    const running = Math.max(0, hold.elapsed - HOLD_DELAY) - ranBefore;
    if (!running) return;

    const speed = hold.elapsed <= HOLD_SLOW_TIME ? HOLD_SLOW_SPEED : HOLD_FAST_SPEED;
    const target = constrain(motion.target + hold.direction * speed * running, bounds);
    aimMotion(motion, bounds, { target, isFine: true });
}

/** Moves `motion` on the spring toward its target. Returns whether it arrived. */
function stepToTarget(motion: Motion, elapsed: number, bounds: Bounds) {
    if (isMotionDisabled()) {
        motion.position = toRow(Math.round(motion.target), bounds);
        motion.velocity = 0;
        return true;
    }

    const target = toRow(motion.target, bounds);
    const offset = motion.position - target;
    const next = stepSpring({ offset, velocity: motion.velocity }, elapsed);
    motion.position += next.offset - offset;
    motion.velocity = next.velocity;
    // The values stop on the target instead of passing it.
    const isPast = Math.sign(next.offset) !== Math.sign(offset);
    if (Math.abs(next.offset) < SPRING_REST * getBandLength(motion) || isPast) {
        motion.position = target;
        motion.velocity = 0;
        return true;
    }
    return false;
}

/** Moves `motion` on its glide, which slows down by `rate`. Returns whether the glide stopped. */
function stepGlide(motion: Motion, rate: number, elapsed: number, bounds: Bounds) {
    const offset = motion.position - toRow(motion.target, bounds);
    const next = offset * Math.exp(-rate * elapsed);
    motion.position += next - offset;
    motion.velocity = -rate * next;
    return Math.abs(next) < GLIDE_REST * getBandLength(motion);
}

/**
 * The glide of values let go at `position` with `velocity`, in rows per ms. It stops on the row
 * nearest to the end of a coast that slows down by {@link GLIDE_DECELERATION}. `undefined` when the
 * values are too slow to glide, or when that row is not ahead of them, at the first or the last
 * value that can be picked in a column that does not turn.
 */
function getGlide(position: number, velocity: number, bounds: Bounds) {
    if (Math.abs(velocity) < GLIDE_MIN_VELOCITY) return undefined;
    const row = Math.round(position + velocity / GLIDE_DECELERATION);
    const target = constrain(toEntry(row, bounds), bounds);
    // The rate that stops the glide on `target`.
    const rate = velocity / (toRow(target, bounds) - position);
    return rate > 0 && Number.isFinite(rate) ? { target, rate } : undefined;
}

/** Moves `motion` by whole turns of a looping column, so that `position` is within the first. */
function wrapMotion(motion: Motion, { count, rows }: Bounds) {
    const turns = Math.floor(motion.position / rows.length);
    if (!turns) return;
    const { above, below, from } = motion.band;
    motion.target -= turns * count;
    motion.position -= turns * rows.length;
    from.row -= turns * rows.length;
    for (const stop of [ above, below ]) {
        stop.entry -= turns * count;
        stop.row -= turns * rows.length;
    }
}

/**
 * The entry that `key` moves to from `from`, which can be past either end of a column that turns,
 * or `undefined` for other keys.
 */
function getKeyTarget(key: string, from: number, bounds: Bounds) {
    const { count, isTurning, min, max, start } = bounds;
    const pageRows = Math.ceil(PAGE_STEP / bounds.step);
    switch (key) {
        case "ArrowUp": return from - 1;
        case "ArrowDown": return from + 1;
        case "PageUp": return moveByRows(from, -pageRows, bounds);
        case "PageDown": return moveByRows(from, pageRows, bounds);
        case "Home": return isTurning ? getNearestTurn(start, from, count) : min;
        case "End": return isTurning ? getNearestTurn(start - 1, from, count) : max;
        default: return undefined;
    }
}

/** The turn of `entry` nearest to `from`, in a looping column of `count` entries. */
function getNearestTurn(entry: number, from: number, count: number) {
    return entry + count * Math.round((from - entry) / count);
}

/** The height of a row in `viewport`, in px, or 1 before it is laid out. */
function getRowHeight(viewport: HTMLElement | null) {
    return (viewport?.clientHeight ?? 0) / (2 * SIDE_VALUES + 1) || 1;
}

/** Whether `e` is of a finger that touches the screen after another one, as in a pinch. */
function isSecondFinger(e: Pick<PointerEvent, "pointerType" | "isPrimary">) {
    return e.pointerType === "touch" && !e.isPrimary;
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
