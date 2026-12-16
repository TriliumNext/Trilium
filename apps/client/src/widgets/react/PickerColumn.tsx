import "./PickerColumn.css";

import clsx from "clsx";
import type { TargetedMouseEvent, TargetedPointerEvent, VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { isModified, useCapturedKeys } from "../launch_bar/CalendarViews";
import Icon from "./Icon";
import { isMotionDisabled, stepSpring } from "./SwipePages";
import { useWheelSteps } from "./zoom_pan";

export interface PickerColumnProps {
    /** The labels of the values, from the top down. */
    values: string[];
    /** The index of the value in the center. */
    value: number;
    /**
     * Receives the index of the value that a click, a key, the wheel, an arrow or a swipe moves to
     * the center, as soon as it is known. The column shows that value until `value` changes.
     */
    onChange(value: number): void;
    /** The name of the column for assistive technology, such as "Hour". */
    label: string;
    /** Whether the first value follows the last, so that the column turns without an end. */
    isLooping?: boolean;
    /**
     * Whether the column has arrows at its ends. A column without them keeps their room, so that
     * its values line up with those of a column beside it.
     */
    hasArrows?: boolean;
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
 * A column of values that scrolls up and down, with the picked value in the center and three
 * values above and below it, fading toward the ends. A click on a value, a key, a notch of the
 * wheel and the arrows at the ends move the values on a spring. Holding an arrow runs them,
 * slowly for the first second and then fast. A finger drags them, and after a flick they glide on
 * and stop on a value.
 *
 * On the focused column, Up and Down move by a value, Page Up and Page Down by five values, and
 * Home and End to the first and the last value.
 */
export default function PickerColumn({
    values, value, onChange, label, isLooping = false, hasArrows = true, className
}: PickerColumnProps) {
    const count = values.length;
    const copies = getSideCopies(count, isLooping);
    const columnRef = useRef<HTMLDivElement>(null);
    const viewportRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const bandTrackRef = useRef<HTMLDivElement>(null);
    const motionRef = useRef<Motion>({ position: value, velocity: 0 });
    const frameRef = useRef<number | undefined>(undefined);
    const dragRef = useRef<Drag | undefined>(undefined);
    /** Whether the next click ends a touch that dragged or stopped the values. */
    const isClickDroppedRef = useRef(false);
    /** The value given, or the value reported since. */
    const shownRef = useRef(value);
    const [ shown, setShown ] = useState(value);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const valueRows = useMemo(() => renderValues(values, copies, true), [ values, copies ]);
    const bandRows = useMemo(() => renderValues(values, copies, false), [ values, copies ]);
    const onWheel = useWheelSteps((direction) => moveTo(getHeading() + direction));

    useLayoutEffect(() => paint());

    useLayoutEffect(() => {
        if (value === shownRef.current) return;
        show(value);
        dragRef.current = undefined;
        const motion = motionRef.current;
        motion.glide = undefined;
        motion.hold = undefined;
        motion.target = isLooping ? getNearestTurn(value, getHeading(), count) : value;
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
        const target = getKeyTarget(e.key, getHeading(), count, isLooping);
        if (target === undefined) return;
        moveTo(target);
        e.preventDefault();
        e.stopPropagation();
    });

    /** The value the values move to, or the nearest one while they rest or are dragged. */
    function getHeading() {
        const motion = motionRef.current;
        return Math.round(motion.glide?.target ?? motion.target ?? motion.position);
    }

    function show(shownValue: number) {
        shownRef.current = shownValue;
        setShown(shownValue);
    }

    /** Moves the values to `target` on the spring, and reports the value there. */
    function moveTo(target: number) {
        const motion = motionRef.current;
        motion.glide = undefined;
        motion.target = isLooping ? target : clamp(target, 0, count - 1);
        report(motion.target);
        run();
    }

    /** Calls `onChange` with the value at `target`, unless that value is shown already. */
    function report(target: number) {
        const reported = toValue(target, count, isLooping);
        if (reported === shownRef.current) return;
        show(reported);
        onChangeRef.current(reported);
    }

    /** Moves the values on each frame until they rest. */
    function run() {
        const motion = motionRef.current;
        if (isMotionDisabled() && !motion.hold) {
            settleAtOnce(motion, count, isLooping);
            paint();
            return;
        }
        if (frameRef.current !== undefined) return;

        let lastTime: number | undefined;
        const step = (time: number) => {
            const elapsed = lastTime === undefined ? 0 : time - lastTime;
            lastTime = time;
            const isAtRest = advance(motionRef.current, elapsed, count, isLooping);
            paint();
            frameRef.current = isAtRest ? undefined : requestAnimationFrame(step);
        };
        frameRef.current = requestAnimationFrame(step);
    }

    /** Stops the values where they are. */
    function stop() {
        if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
        frameRef.current = undefined;
    }

    /** Moves both tracks so that the position of the values is in the center. */
    function paint() {
        const transform = getTrackTransform(motionRef.current.position, count, copies);
        for (const track of [ trackRef.current, bandTrackRef.current ]) {
            if (track) track.style.transform = transform;
        }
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
        motionRef.current.position = isLooping
            ? wrap(position, count)
            : clamp(position, 0, count - 1);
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
        const glide = isMotionDisabled()
            ? undefined
            : getGlide(motion.position, velocity, count, isLooping);
        motion.velocity = isMotionDisabled() ? 0 : velocity;
        if (!glide) {
            moveTo(Math.round(motion.position));
            return;
        }
        motion.target = undefined;
        motion.glide = glide;
        report(glide.target);
        run();
    }

    function startHold(e: TargetedPointerEvent<HTMLElement>, direction: 1 | -1) {
        if (e.button !== 0) return;
        // A touch on an arrow does not drag the values.
        e.stopPropagation();
        isClickDroppedRef.current = false;
        moveTo(getHeading() + direction);
        motionRef.current.hold = { direction, elapsed: 0, pointerId: e.pointerId };
        run();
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
            ? e.target.closest<HTMLElement>("[data-picker-offset]")
            : null;
        const offset = row?.dataset.pickerOffset;
        if (offset !== undefined) moveTo(Number(offset));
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
                className)}
            role="spinbutton"
            tabIndex={0}
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={count - 1}
            aria-valuenow={shown}
            aria-valuetext={values[shown]}
            data-menu-keys="ArrowUp ArrowDown"
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onClickCapture={onClickCapture}
            onClick={onClick}
        >
            {hasArrows && renderArrow(-1, !isLooping && shown <= 0)}
            <div ref={viewportRef} className="picker-column-viewport" aria-hidden="true">
                <div ref={trackRef} className="picker-column-track">{valueRows}</div>
                <div className="picker-column-band">
                    <div ref={bandTrackRef} className="picker-column-track">{bandRows}</div>
                </div>
            </div>
            {hasArrows && renderArrow(1, !isLooping && shown >= count - 1)}
        </div>
    );
}

/** Where the values are and how they move. */
interface Motion {
    /**
     * The index of the value in the center, fractional while the values move. In a looping
     * column, it is kept from 0 to the number of values.
     */
    position: number;
    /** How fast `position` changes, in values per ms. */
    velocity: number;
    /** Where the spring takes `position`. In a looping column, it can be past either end. */
    target?: number;
    glide?: Glide;
    hold?: Hold;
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
 * The rows of `values`, with `copies` of them above and below for a looping column. A clickable
 * row knows its value as an offset from the first value of the middle copy.
 */
function renderValues(values: string[], copies: number, isClickable: boolean) {
    const rows: VNode[] = [];
    for (let copy = -copies; copy <= copies; copy++) {
        for (const [ index, label ] of values.entries()) {
            const offset = copy * values.length + index;
            rows.push(
                <span
                    key={offset} className="picker-column-value"
                    data-picker-offset={isClickable ? offset : undefined}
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

/** The `transform` of a track that puts the value at `position` in the center of the viewport. */
function getTrackTransform(position: number, count: number, copies: number) {
    const rows = (2 * copies + 1) * count;
    const topRow = copies * count + position - SIDE_VALUES;
    return `translateY(${(-100 * topRow) / rows}%)`;
}

/** Moves `motion` on by `elapsed` ms. Returns whether the values came to rest. */
function advance(motion: Motion, elapsed: number, count: number, isLooping: boolean) {
    if (motion.hold) runHold(motion, motion.hold, elapsed, count, isLooping);
    const isAtRest = motion.glide
        ? stepGlide(motion, motion.glide, elapsed)
        : stepToTarget(motion, elapsed);
    if (isLooping) wrapMotion(motion, count);
    return isAtRest && !motion.hold;
}

/** Moves the target of a held arrow on, once the arrow is held longer than {@link HOLD_DELAY}. */
function runHold(motion: Motion, hold: Hold, elapsed: number, count: number, isLooping: boolean) {
    const ranBefore = Math.max(0, hold.elapsed - HOLD_DELAY);
    hold.elapsed += elapsed;
    const running = Math.max(0, hold.elapsed - HOLD_DELAY) - ranBefore;
    if (!running) return;

    const speed = hold.elapsed <= HOLD_SLOW_TIME ? HOLD_SLOW_SPEED : HOLD_FAST_SPEED;
    const target = (motion.target ?? motion.position) + hold.direction * speed * running;
    motion.target = isLooping ? target : clamp(target, 0, count - 1);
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
 * when the values are too slow to glide, or when that value is not ahead of them, at an end of a
 * column that does not loop.
 */
function getGlide(position: number, velocity: number, count: number, isLooping: boolean) {
    if (Math.abs(velocity) < GLIDE_MIN_VELOCITY) return undefined;
    const end = Math.round(position + velocity / GLIDE_DECELERATION);
    const target = isLooping ? end : clamp(end, 0, count - 1);
    // The rate that stops the glide on `target`.
    const rate = velocity / (target - position);
    return rate > 0 && Number.isFinite(rate) ? { target, rate } : undefined;
}

/** Puts the values where they head to at once, as with motion turned off. */
function settleAtOnce(motion: Motion, count: number, isLooping: boolean) {
    const target = Math.round(motion.glide?.target ?? motion.target ?? motion.position);
    motion.position = target;
    motion.target = target;
    motion.velocity = 0;
    motion.glide = undefined;
    if (isLooping) wrapMotion(motion, count);
}

/** Moves `motion` by whole turns of a looping column, so that `position` is from 0 to `count`. */
function wrapMotion(motion: Motion, count: number) {
    const shift = Math.floor(motion.position / count) * count;
    if (!shift) return;
    motion.position -= shift;
    if (motion.target !== undefined) motion.target -= shift;
    if (motion.glide) motion.glide.target -= shift;
}

/**
 * The value that `key` moves to from `from`, which can be past either end of a looping column, or
 * `undefined` for other keys.
 */
function getKeyTarget(key: string, from: number, count: number, isLooping: boolean) {
    switch (key) {
        case "ArrowUp": return from - 1;
        case "ArrowDown": return from + 1;
        case "PageUp": return from - PAGE_STEP;
        case "PageDown": return from + PAGE_STEP;
        case "Home": return isLooping ? getNearestTurn(0, from, count) : 0;
        case "End": return isLooping ? getNearestTurn(count - 1, from, count) : count - 1;
        default: return undefined;
    }
}

/** The turn of `value` nearest to `from`, in a looping column of `count` values. */
function getNearestTurn(value: number, from: number, count: number) {
    return value + count * Math.round((from - value) / count);
}

/** The index of the value at `target`, which can be past either end of a looping column. */
function toValue(target: number, count: number, isLooping: boolean) {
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
