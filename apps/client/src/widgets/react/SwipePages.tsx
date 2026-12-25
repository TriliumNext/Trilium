import "./SwipePages.css";

import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

export interface SwipePagesProps {
    /** The page shown, as its place in the sequence. Changing it slides the new page in. */
    page: number;
    /** Renders a page. Also called for a page that slides out or comes into view. */
    children(page: number): ComponentChildren;
    /**
     * Lets a finger swipe sideways to the page before or after. Receives the page a swipe moves
     * to, which the caller then passes as `page`.
     */
    onSwipe?(page: number): void;
    /** The first page, if the sequence has one. */
    min?: number;
    /** The last page, if the sequence has one. */
    max?: number;
    /**
     * With `min` and `max`, keeps every page drawn in one place, so that the tallest page sets the
     * height for all. The pages out of view are hidden and `inert`.
     */
    isStacked?: boolean;
    /** Whether a new `page` shows at once, without a slide. */
    isInstant?: boolean;
}

/** How far a finger moves sideways, in px, before it counts as a swipe. */
const SWIPE_START = 10;
/** How far toward a page, in page widths, a slow swipe must move to switch to it. */
const COMMIT_PROGRESS = 0.3;
/** How fast toward a page, in px/ms, a flick must move to switch to it at any distance. */
const COMMIT_VELOCITY = 0.3;
/** How long, in ms, a finger can rest before it lifts and still count as a flick. */
const FLICK_WINDOW = 100;
/** The stiffness of the spring that ends a slide, per ms: it settles in about 300 ms. */
const SPRING_OMEGA = 0.022;
/** How close to rest, in page widths, a slide counts as settled. */
const SPRING_REST = 0.002;
/** How long the device vibrates for a tick, in ms. */
const TICK_DURATION = 10;

/**
 * Pages in a sequence that slide sideways when `page` changes: a later page comes in from the
 * inline end, an earlier one from the inline start. With `onSwipe`, a finger on a touch screen
 * swipes between the pages, and they follow it until it lifts.
 *
 * The shown page sets the height, or with `isStacked` the tallest page. A page beside it during a
 * slide is `inert`.
 */
export default function SwipePages({
    page, children, onSwipe, min, max, isStacked, isInstant
}: SwipePagesProps) {
    const trackRef = useRef<HTMLDivElement>(null);
    const motionRef = useRef<Motion>({ page, offset: 0, velocity: 0 });
    const frameRef = useRef<number | undefined>(undefined);
    const dragRef = useRef<Drag | undefined>(undefined);
    const [ , redraw ] = useState(0);

    // Done while rendering, so the first frame of the new page already shows the slide.
    if (motionRef.current.page !== page) {
        motionRef.current = isInstant || isMotionDisabled()
            ? { page, offset: 0, velocity: 0 }
            : slideTo(motionRef.current, page);
    }

    useLayoutEffect(() => {
        place(trackRef.current, motionRef.current.offset);
        if (!dragRef.current) settle();
    });

    useEffect(() => stop, []);

    const swipe = useSwipe(!!onSwipe, {
        onStart() {
            stop();
            const { offset } = motionRef.current;
            const width = trackRef.current?.getBoundingClientRect().width ?? 0;
            dragRef.current = { from: offset, offset, width };
        },
        onMove(dx) {
            const drag = dragRef.current;
            if (!drag) return;
            drag.offset = drag.from + dx / drag.width;
            if (!isMotionDisabled()) follow(drag.offset);
        },
        onEnd(velocity) {
            const drag = dragRef.current;
            dragRef.current = undefined;
            if (!drag) return;
            const motion = motionRef.current;
            motion.velocity = velocity / drag.width;
            const target = getSwipeTarget(motion, drag, velocity);
            if (target !== undefined && isInSequence(target, min, max)) onSwipe?.(target);
            settle();
        },
        onCancel() {
            dragRef.current = undefined;
            settle();
        }
    });

    /** Runs the spring that brings the pages to rest, unless it is running already. */
    function settle() {
        const motion = motionRef.current;
        if (frameRef.current !== undefined) return;
        if (!motion.offset && !motion.other) {
            motion.velocity = 0;
            return;
        }

        let lastTime: number | undefined;
        const step = (time: number) => {
            const current = motionRef.current;
            const next = stepSpring(current, lastTime === undefined ? 0 : time - lastTime);
            lastTime = time;
            // The slide stops at the shown page instead of passing it.
            const isPast = Math.sign(next.offset) !== Math.sign(current.offset);
            if (Math.abs(next.offset) < SPRING_REST || isPast) {
                frameRef.current = undefined;
                motionRef.current = { page: current.page, offset: 0, velocity: 0 };
                place(trackRef.current, 0);
                if (current.other) redraw((count) => count + 1);
                return;
            }
            current.offset = next.offset;
            current.velocity = next.velocity;
            place(trackRef.current, current.offset);
            frameRef.current = requestAnimationFrame(step);
        };
        frameRef.current = requestAnimationFrame(step);
    }

    /** Stops the spring, leaving the pages where they are. */
    function stop() {
        if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
        frameRef.current = undefined;
        motionRef.current.velocity = 0;
    }

    /** Moves the pages to `offset`, and draws the page that comes into view. */
    function follow(offset: number) {
        const motion = motionRef.current;
        const side = offset < 0 ? 1 : -1;
        if (offset && motion.other?.side !== side) {
            // Without a page that way, the shown page stays at rest.
            if (!isInSequence(motion.page + side, min, max)) {
                motion.offset = 0;
                place(trackRef.current, 0);
                return;
            }
            motion.other = { page: motion.page + side, side };
            redraw((count) => count + 1);
        }
        motion.offset = Math.max(-1, Math.min(1, offset));
        place(trackRef.current, motion.offset);
    }

    const { other } = motionRef.current;
    const stackedPages = isStacked && min !== undefined && max !== undefined
        ? Array.from({ length: max - min + 1 }, (_, index) => min + index)
        : undefined;
    const drawnPages = stackedPages ?? (other ? [ page, other.page ] : [ page ]);

    /** The class of a page out of view: beside the shown page during a slide, or else hidden. */
    function getSideClass(drawn: number) {
        if (drawn === page) return undefined;
        if (drawn !== other?.page) return "swipe-page-hidden";
        return other.side > 0 ? "swipe-page-after" : "swipe-page-before";
    }

    return (
        <div
            className={clsx("swipe-pages", {
                "swipe-pages-swipeable": onSwipe,
                "swipe-pages-sliding": other,
                "swipe-pages-stacked": stackedPages
            })}
            onPointerDown={swipe.onPointerDown}
            onClickCapture={swipe.onClickCapture}
        >
            <div ref={trackRef} className="swipe-pages-track">
                {drawnPages.map((drawn) => (
                    <div
                        key={drawn} inert={drawn !== page}
                        className={clsx("swipe-page", getSideClass(drawn))}
                    >
                        {children(drawn)}
                    </div>
                ))}
            </div>
        </div>
    );
}

/** Where the pages are and how fast they move. */
interface Motion {
    /** The page shown, which is the one in the flow. */
    page: number;
    /** How far the pages are moved from rest toward the inline end, in page widths. */
    offset: number;
    /** How fast `offset` changes, in page widths per ms. */
    velocity: number;
    /** The page drawn beside the shown one: after it (`side` 1) or before it (`side` -1). */
    other?: { page: number; side: 1 | -1 };
}

/** A finger dragging the pages. */
interface Drag {
    /** The `offset` of the pages when the swipe started. */
    from: number;
    /** The `offset` the finger moves the pages to. */
    offset: number;
    /** The width of a page on screen, in px, as the finger moves: a zoom changes it. */
    width: number;
}

/**
 * The motion once `page` replaces the shown page. The page shown so far stays where it is drawn
 * and slides out: it is placed before a later page and after an earlier one.
 */
function slideTo(motion: Motion, page: number): Motion {
    const side = page > motion.page ? -1 : 1;
    return {
        page,
        offset: motion.offset - side,
        velocity: motion.velocity,
        other: { page: motion.page, side }
    };
}

/**
 * The page a swipe moves to when the finger lifts, or `undefined` to stay: the page coming into
 * view, if the finger moved far enough toward it or flicked toward it at `velocity` px/ms.
 */
function getSwipeTarget({ page, other }: Motion, { from, offset }: Drag, velocity: number) {
    if (!offset) return undefined;

    const side = offset < 0 ? 1 : -1;
    const moved = -side * (offset - from);
    const isFlick = Math.abs(velocity) >= COMMIT_VELOCITY;
    const commits = isFlick ? -side * velocity > 0 : moved >= COMMIT_PROGRESS;
    if (!commits) return undefined;
    return other?.side === side ? other.page : page + side;
}

/**
 * `offset` and `velocity` (per ms) after `elapsed` ms on a critically damped spring toward an
 * offset of 0, which does not bounce. It settles in about 300 ms.
 */
export function stepSpring(
    { offset, velocity }: { offset: number; velocity: number }, elapsed: number
) {
    const decay = Math.exp(-SPRING_OMEGA * elapsed);
    const drift = velocity + SPRING_OMEGA * offset;
    return {
        offset: (offset + drift * elapsed) * decay,
        velocity: (velocity - SPRING_OMEGA * drift * elapsed) * decay
    };
}

/** Moves the pages `offset` page widths toward the inline end. */
function place(track: HTMLElement | null, offset: number) {
    if (!track) return;
    track.style.transform = offset ? `translateX(${mirrorForRtl(offset) * 100}%)` : "";
}

function isInSequence(page: number, min: number | undefined, max: number | undefined) {
    return (min === undefined || page >= min) && (max === undefined || page <= max);
}

export function isMotionDisabled() {
    return document.body.classList.contains("motion-disabled");
}

/**
 * Gives the short pulse that marks a value, a page or a row that the user moves into place, on a
 * device that can vibrate.
 */
export function vibrateTick() {
    navigator.vibrate?.(TICK_DURATION);
}

/** A distance toward the inline end as one toward the right, and the reverse. */
function mirrorForRtl(x: number) {
    return glob.isRtl ? -x : x;
}

/** What a swipe reports. Distances and speeds are toward the inline end. */
interface SwipeHandlers {
    /** A touch moved far enough sideways to be a swipe. */
    onStart(): void;
    /** The finger is `dx` px from where it touched. */
    onMove(dx: number): void;
    /** The finger lifted at `velocity` px/ms, which is 0 unless it flicked. */
    onEnd(velocity: number): void;
    /** A second finger touched, so the swipe moves to no page. */
    onCancel(): void;
}

/** A touch on the element. */
interface Gesture {
    pointerId: number;
    /** Where the finger touched. */
    x: number;
    y: number;
    lastX: number;
    lastTime: number;
    /** How fast the finger last moved, in px/ms toward the inline end. */
    velocity: number;
    isSwiping: boolean;
}

/**
 * Reports a finger that touches the element given the returned handlers and moves sideways,
 * once it has moved far enough, and twice as far sideways as up or down. A touch that moves up or
 * down first is left to scrolling, and a second finger cancels the swipe. The click that ends a
 * swipe is dropped, because it is not a tap.
 */
function useSwipe(isEnabled: boolean, handlers: SwipeHandlers) {
    const handlersRef = useRef(handlers);
    handlersRef.current = handlers;
    const gestureRef = useRef<Gesture | null>(null);
    const hasSwipedRef = useRef(false);

    // On the window, as the finger can leave the element. In a layout effect, so a touch right
    // after the first render is followed.
    useLayoutEffect(() => {
        if (!isEnabled) return;

        const onPointerMove = (e: PointerEvent) => {
            const gesture = gestureRef.current;
            if (!gesture || gesture.pointerId !== e.pointerId) return;

            const dx = mirrorForRtl(e.clientX - gesture.x);
            if (!gesture.isSwiping) {
                const dy = e.clientY - gesture.y;
                if (Math.abs(dx) < SWIPE_START || Math.abs(dx) < 2 * Math.abs(dy)) {
                    if (Math.abs(dy) > SWIPE_START) gestureRef.current = null;
                    return;
                }
                gesture.isSwiping = true;
                hasSwipedRef.current = true;
                handlersRef.current.onStart();
            }

            const elapsed = e.timeStamp - gesture.lastTime;
            if (elapsed > 0) gesture.velocity = mirrorForRtl(e.clientX - gesture.lastX) / elapsed;
            gesture.lastX = e.clientX;
            gesture.lastTime = e.timeStamp;
            handlersRef.current.onMove(dx);
        };
        const onPointerEnd = (e: PointerEvent) => {
            const gesture = gestureRef.current;
            if (!gesture || gesture.pointerId !== e.pointerId) return;

            const isFlick = e.type === "pointerup"
                && e.timeStamp - gesture.lastTime <= FLICK_WINDOW;
            if (endGesture()) handlersRef.current.onEnd(isFlick ? gesture.velocity : 0);
        };
        const onPointerDown = (e: PointerEvent) => {
            // Two fingers pinch, so the second one cancels the swipe of the first.
            const isSecondFinger = e.pointerType === "touch" && !e.isPrimary;
            if (isSecondFinger && endGesture()) handlersRef.current.onCancel();
        };
        /** Stops following the finger, and returns whether it was swiping. */
        const endGesture = () => {
            const isSwiping = !!gestureRef.current?.isSwiping;
            gestureRef.current = null;
            return isSwiping;
        };

        window.addEventListener("pointerdown", onPointerDown, true);
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerEnd);
        window.addEventListener("pointercancel", onPointerEnd);
        return () => {
            window.removeEventListener("pointerdown", onPointerDown, true);
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerup", onPointerEnd);
            window.removeEventListener("pointercancel", onPointerEnd);
            // A swipe still running ends as if the finger lifted slowly.
            if (endGesture()) handlersRef.current.onEnd(0);
        };
    }, [ isEnabled ]);

    return {
        onPointerDown(e: PointerEvent) {
            hasSwipedRef.current = false;
            if (!isEnabled || e.pointerType !== "touch" || !e.isPrimary) return;
            gestureRef.current = {
                pointerId: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                lastX: e.clientX,
                lastTime: e.timeStamp,
                velocity: 0,
                isSwiping: false
            };
        },
        onClickCapture(e: MouseEvent) {
            // A click from the keyboard or a script has no click count.
            if (!hasSwipedRef.current || e.detail === 0) return;
            hasSwipedRef.current = false;
            e.preventDefault();
            e.stopPropagation();
        }
    };
}
