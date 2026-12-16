import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { isMotionDisabled, stepSpring } from "./SwipePages";

export interface ViewZoomOptions<V extends string> {
    /**
     * The level of each view. A view has a cell for each part that a lower view shows, as the
     * months view of the calendar has a cell for the days of each month.
     */
    levels: Record<V, number>;
    /** The area that each view fills. */
    areaRef: RefObject<HTMLElement | null>;
    /** The element of `view`, or `null` while it is not rendered. */
    getView(view: V): HTMLElement | null;
    /** The cell of the `upper` view for what the `lower` view shows, or `null` if it has none. */
    getCell(upper: V, lower: V): HTMLElement | null;
}

/** How close to its end level a zoom counts as settled. */
const ZOOM_REST = 0.002;
/** Where the lower view goes when no cell of the upper view matches it. */
const CENTER_TARGET: ZoomTarget = { x: 1 / 3, y: 1 / 3, scale: 1 / 3 };

/**
 * Zooms between two views of an area when `view` changes. Going to a higher level, the view left
 * shrinks into its cell of the new view and fades out, while the new view fades in. Going to a
 * lower level, the same happens in reverse. A zoom back to the view it left reverses from where
 * it is. With motion turned off, the view changes at once.
 *
 * Each frame writes only `transform` and `opacity`, and the geometry is read once per zoom.
 * Returns `from`, the view a running zoom leaves, which must stay rendered until the zoom ends.
 * Each view must fill the area and have `transform-origin: 0 0`, and a lower view must paint
 * above a higher one.
 */
export function useViewZoom<V extends string>(view: V, options: ViewZoomOptions<V>) {
    const zoomRef = useRef<Zoom<V>>({ view, level: 0, velocity: 0 });
    const optionsRef = useRef(options);
    optionsRef.current = options;
    const frameRef = useRef<number | undefined>(undefined);
    const hasStylesRef = useRef(false);
    const [ , redraw ] = useState(0);

    // Done while rendering, so the first render of the new view also renders the view it left.
    if (zoomRef.current.view !== view) {
        zoomRef.current = startZoom(zoomRef.current, view, options.levels);
    }

    useLayoutEffect(() => {
        const zoom = zoomRef.current;
        const isZooming = zoom.from !== undefined;
        if (!isZooming && !hasStylesRef.current) return;

        if (isZooming && !zoom.target) zoom.target = measure(zoom, optionsRef.current);
        paintViews(zoom, optionsRef.current);
        hasStylesRef.current = isZooming;
        if (isZooming) run();
    });

    useEffect(() => stop, []);

    /** Runs the spring that takes the zoom to its end, unless it is running already. */
    function run() {
        if (frameRef.current !== undefined) return;

        let lastTime: number | undefined;
        const step = (time: number) => {
            const zoom = zoomRef.current;
            const { levels } = optionsRef.current;
            if (zoom.from === undefined) {
                frameRef.current = undefined;
                return;
            }

            const end = getEndLevel(zoom, levels);
            const offset = zoom.level - end;
            const next = stepSpring(
                { offset, velocity: zoom.velocity }, lastTime === undefined ? 0 : time - lastTime);
            lastTime = time;
            // The zoom stops at its end instead of passing it.
            const isPast = Math.sign(next.offset) !== Math.sign(offset);
            if (Math.abs(next.offset) < ZOOM_REST || isPast) {
                frameRef.current = undefined;
                zoomRef.current = { view: zoom.view, level: 0, velocity: 0 };
                paintViews(zoomRef.current, optionsRef.current);
                hasStylesRef.current = false;
                redraw((count) => count + 1);
                return;
            }

            zoom.level = end + next.offset;
            zoom.velocity = next.velocity;
            paintZoom(zoom, optionsRef.current);
            frameRef.current = requestAnimationFrame(step);
        };
        frameRef.current = requestAnimationFrame(step);
    }

    function stop() {
        if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
        frameRef.current = undefined;
    }

    return { from: zoomRef.current.from };
}

/** A zoom between two views, or the view shown when `from` is not set. */
interface Zoom<V extends string> {
    /** The view shown, which a running zoom moves to. */
    view: V;
    /** The view a running zoom leaves. */
    from?: V;
    /** How far the zoom is: 0 shows the lower of the two views, 1 the upper one. */
    level: number;
    /** How fast `level` changes, per ms. */
    velocity: number;
    /** Where the lower view goes at level 1. It is measured when the zoom starts. */
    target?: ZoomTarget;
}

/** A place in the area, as fractions of its width and height. */
interface ZoomTarget {
    x: number;
    y: number;
    scale: number;
}

/** The zoom once `view` replaces the view shown. */
function startZoom<V extends string>(zoom: Zoom<V>, view: V, levels: Record<V, number>): Zoom<V> {
    if (isMotionDisabled()) return { view, level: 0, velocity: 0 };

    if (zoom.from === view) {
        return { view, from: zoom.view, level: zoom.level, velocity: zoom.velocity };
    }
    const isGoingUp = levels[view] > levels[zoom.view];
    return { view, from: zoom.view, level: isGoingUp ? 0 : 1, velocity: 0 };
}

function getEndLevel<V extends string>(zoom: Zoom<V>, levels: Record<V, number>) {
    return zoom.from !== undefined && levels[zoom.view] > levels[zoom.from] ? 1 : 0;
}

/** The two views of a zoom, the lower one first. */
function getLowerAndUpper<V extends string>({ view, from }: Zoom<V>, levels: Record<V, number>) {
    if (from === undefined) return [];
    return levels[view] < levels[from] ? [ view, from ] : [ from, view ];
}

/**
 * Where the lower view goes at level 1: into the middle of its cell of the upper view, at the
 * largest scale that fits the cell without changing the view's shape.
 */
function measure<V extends string>(zoom: Zoom<V>, options: ViewZoomOptions<V>): ZoomTarget {
    const [ lower, upper ] = getLowerAndUpper(zoom, options.levels);
    const area = options.areaRef.current?.getBoundingClientRect();
    const cell = lower && upper ? options.getCell(upper, lower)?.getBoundingClientRect() : null;
    if (!area?.width || !area.height || !cell) return CENTER_TARGET;

    const width = cell.width / area.width;
    const height = cell.height / area.height;
    const scale = Math.min(width, height);
    return {
        x: (cell.left - area.left) / area.width + (width - scale) / 2,
        y: (cell.top - area.top) / area.height + (height - scale) / 2,
        scale
    };
}

/** Styles both views of the zoom, and clears the styles of the other views. */
function paintViews<V extends string>(zoom: Zoom<V>, options: ViewZoomOptions<V>) {
    const zoomed = getLowerAndUpper(zoom, options.levels);
    for (const view of Object.keys(options.levels) as V[]) {
        const element = options.getView(view);
        if (!element || zoomed.includes(view)) continue;
        element.style.transform = "";
        element.style.opacity = "";
    }
    paintZoom(zoom, options);
}

/** Moves the lower view of the zoom toward its cell, and fades the two views. */
function paintZoom<V extends string>(zoom: Zoom<V>, options: ViewZoomOptions<V>) {
    const [ lower, upper ] = getLowerAndUpper(zoom, options.levels);
    const lowerElement = lower && options.getView(lower);
    const upperElement = upper && options.getView(upper);
    const { level, target = CENTER_TARGET } = zoom;

    if (lowerElement) {
        const scale = 1 + (target.scale - 1) * level;
        lowerElement.style.transform =
            `translate(${target.x * level * 100}%, ${target.y * level * 100}%) scale(${scale})`;
        lowerElement.style.opacity = String(1 - level);
    }
    if (upperElement) {
        upperElement.style.transform = "";
        upperElement.style.opacity = String(level);
    }
}
