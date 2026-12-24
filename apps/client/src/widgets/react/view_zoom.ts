import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { isMotionDisabled, stepSpring } from "./SwipePages";

export interface ViewZoomOptions<V extends string> {
    /**
     * The level of each view, counted from 0. A view has a cell for each part that the view a
     * level below shows, as the months view of the calendar has a cell for the days of each month.
     */
    levels: Record<V, number>;
    /** The element of `view`, or `null` while it is not rendered. */
    getView(view: V): HTMLElement | null;
    /** The cell of the `upper` view for what the view below shows, or `null` if it has none. */
    getCell(upper: V): HTMLElement | null;
}

/** How close to its end, in levels, a zoom counts as settled. */
const ZOOM_REST = 0.002;
/** Where the lower view goes when no cell of the upper view matches it. */
const CENTER_TARGET: ZoomTarget = { x: 1 / 3, y: 1 / 3, scale: 1 / 3 };

/**
 * Zooms between the views of an area when `view` changes, through the views between them. Going up
 * a level, the lower view shrinks into its cell of the upper one and fades out, while the upper
 * view fades in. Going down, the same happens in reverse. When `view` changes during a zoom, the
 * zoom goes on to the new view from where it is, at its speed. With motion turned off, the view
 * changes at once.
 *
 * Each frame writes only `transform` and `opacity`, and the geometry is read once per level.
 * Returns the views to render: `view`, and during a zoom also the two views that the zoom is
 * between. Each view must fill the area and have `transform-origin: 0 0`, and a lower view must
 * paint above a higher one.
 */
export function useViewZoom<V extends string>(view: V, options: ViewZoomOptions<V>) {
    const { levels } = options;
    const zoomRef = useRef<Zoom<V>>(getZoomAtRest(view, levels));
    const optionsRef = useRef(options);
    optionsRef.current = options;
    const frameRef = useRef<number | undefined>(undefined);
    const hasStylesRef = useRef(false);
    const [ , redraw ] = useState(0);

    // Done while rendering, so the first render of the new view also renders the view it left.
    if (zoomRef.current.view !== view) {
        const { position, velocity } = zoomRef.current;
        zoomRef.current = isMotionDisabled()
            ? getZoomAtRest(view, levels)
            : { view, position, velocity };
    }

    useLayoutEffect(() => {
        const isZooming = getLowerLevel(zoomRef.current, levels) !== undefined;
        if (!isZooming && !hasStylesRef.current) return;

        paintViews(zoomRef.current, optionsRef.current);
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
            const currentOptions = optionsRef.current;
            const end = currentOptions.levels[zoom.view];
            const offset = zoom.position - end;
            const next = stepSpring(
                { offset, velocity: zoom.velocity }, lastTime === undefined ? 0 : time - lastTime);
            lastTime = time;
            // The zoom stops at its end instead of passing it.
            const isPast = Math.sign(next.offset) !== Math.sign(offset);
            if (Math.abs(next.offset) < ZOOM_REST || isPast) {
                frameRef.current = undefined;
                zoomRef.current = getZoomAtRest(zoom.view, currentOptions.levels);
                paintViews(zoomRef.current, currentOptions);
                hasStylesRef.current = false;
                redraw((count) => count + 1);
                return;
            }

            const lowerLevel = getLowerLevel(zoom, currentOptions.levels);
            zoom.position = end + next.offset;
            zoom.velocity = next.velocity;
            paintViews(zoom, currentOptions);
            // The zoom passed a view, so the views to render change.
            if (getLowerLevel(zoom, currentOptions.levels) !== lowerLevel) {
                redraw((count) => count + 1);
            }
            frameRef.current = requestAnimationFrame(step);
        };
        frameRef.current = requestAnimationFrame(step);
    }

    function stop() {
        if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
        frameRef.current = undefined;
    }

    const lowerLevel = getLowerLevel(zoomRef.current, levels);
    return getViews(levels).filter((shown) => shown === view
        || (lowerLevel !== undefined && isBetween(levels[shown], lowerLevel)));
}

/** A zoom between the levels of the views. */
interface Zoom<V extends string> {
    /** The view shown, which a running zoom moves to. */
    view: V;
    /** Where the zoom is: 1.5 is halfway between the views of the levels 1 and 2. */
    position: number;
    /** How fast `position` changes, per ms. */
    velocity: number;
    /** Where the view of `lowerLevel` goes in the view above it. */
    measured?: { lowerLevel: number; target: ZoomTarget };
}

/** A place in the area, as fractions of its width and height. */
interface ZoomTarget {
    x: number;
    y: number;
    scale: number;
}

function getZoomAtRest<V extends string>(view: V, levels: Record<V, number>): Zoom<V> {
    return { view, position: levels[view], velocity: 0 };
}

/** The level of the lower view of the two that a zoom is between, or `undefined` at rest. */
function getLowerLevel<V extends string>(
    { view, position }: Zoom<V>, levels: Record<V, number>
) {
    const end = levels[view];
    if (position === end) return undefined;
    return position < end ? Math.floor(position) : Math.ceil(position) - 1;
}

/** Whether `level` is one of the two levels of a zoom whose lower level is `lowerLevel`. */
function isBetween(level: number, lowerLevel: number) {
    return level === lowerLevel || level === lowerLevel + 1;
}

function getViews<V extends string>(levels: Record<V, number>) {
    return Object.keys(levels) as V[];
}

/**
 * Where the view below `upper` goes at the level of `upper`: into the middle of its cell, at the
 * largest scale that fits the cell without changing the view's shape.
 */
function measure<V extends string>(upper: V, options: ViewZoomOptions<V>): ZoomTarget {
    const area = options.getView(upper)?.getBoundingClientRect();
    const cell = options.getCell(upper)?.getBoundingClientRect();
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

/**
 * Moves the lower view of a running zoom toward its cell, fades the two views that the zoom is
 * between, and hides the others. At rest, clears the styles of every view.
 */
function paintViews<V extends string>(zoom: Zoom<V>, options: ViewZoomOptions<V>) {
    const { levels, getView } = options;
    const lowerLevel = getLowerLevel(zoom, levels);
    for (const view of getViews(levels)) {
        const element = getView(view);
        if (!element) continue;
        element.style.transform = "";
        element.style.opacity = "";
        if (lowerLevel === undefined) continue;

        const progress = zoom.position - lowerLevel;
        if (levels[view] === lowerLevel) {
            const { x, y, scale } = getTarget(zoom, lowerLevel, options);
            element.style.transform = `translate(${x * progress * 100}%, ${y * progress * 100}%) `
                + `scale(${1 + (scale - 1) * progress})`;
            element.style.opacity = String(1 - progress);
        } else {
            element.style.opacity = levels[view] === lowerLevel + 1 ? String(progress) : "0";
        }
    }
}

/** The target of the view of `lowerLevel`, measured once while the zoom is above that level. */
function getTarget<V extends string>(
    zoom: Zoom<V>, lowerLevel: number, options: ViewZoomOptions<V>
) {
    if (zoom.measured?.lowerLevel !== lowerLevel) {
        const upper = getViews(options.levels)
            .find((view) => options.levels[view] === lowerLevel + 1);
        const target = upper === undefined ? CENTER_TARGET : measure(upper, options);
        zoom.measured = { lowerLevel, target };
    }
    return zoom.measured.target;
}
