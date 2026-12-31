/** The size Reveal.js lays a slide out at, before scaling it to the viewport. */
export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;
/** The share of the slide's size that Reveal.js leaves around it, on screen and on each printed page. */
export const SLIDE_MARGIN = 0.04;
/** The size of a page of a printed presentation, as Reveal.js's print layout computes it. */
export const PRINTED_PAGE_SIZE = {
    width: Math.floor(SLIDE_WIDTH * (1 + SLIDE_MARGIN)),
    height: Math.floor(SLIDE_HEIGHT * (1 + SLIDE_MARGIN))
};

const MAX_FIT_ATTEMPTS = 8;
/**
 * The least share of a proportional shrink that a zoom step must take off the overflow. Below it the
 * overflow holds about the same share of the slide at any zoom, and no zoom makes the content fit.
 */
const MIN_RELATIVE_SLOPE = 0.1;

/**
 * Fits each observed slide content again whenever its size changes: an image or a font loads, the theme
 * changes, or Reveal.js shows a slide it had hidden. The size each fit leaves behind is remembered, so the
 * fit's own zoom does not trigger another fit.
 */
export function createFitObserver(onFitted: () => void) {
    const fittedSizes = new WeakMap<Element, string>();
    return new ResizeObserver((entries) => {
        let fitted = false;
        for (const { target } of entries) {
            if (!(target instanceof HTMLElement) || fittedSizes.get(target) === measureSize(target)) continue;
            fitSlideContent(target);
            fittedSizes.set(target, measureSize(target));
            fitted = true;
        }
        if (fitted) onFitted();
    });
}

function measureSize(element: HTMLElement) {
    return `${element.offsetWidth}x${element.offsetHeight}`;
}

/**
 * Zooms out the content of a slide that is larger than the slide, so that it fits. A hidden slide measures
 * as empty and keeps no zoom until it is fitted again.
 *
 * Some lengths (percentages, container query units) do not scale with `zoom`, so the content is measured
 * again after each zoom. The overflow is close to linear in the zoom, so each next zoom is a secant step.
 * Zooming stops when it barely shrinks the overflow, as for the UI of a table widget, which reaches past a
 * full-width table by the same share at any zoom.
 */
export function fitSlideContent(content: HTMLElement) {
    content.style.zoom = "";
    let previous = { scale: 1, overflow: measureOverflow(content) };
    if (previous.overflow <= 1) return;

    let scale = 1 / previous.overflow;
    for (let attempt = 0; attempt < MAX_FIT_ATTEMPTS; attempt++) {
        content.style.zoom = String(scale);
        const overflow = measureOverflow(content);
        if (overflow <= 1) break;

        const slope = (previous.overflow - overflow) / (previous.scale - scale);
        if (slope < MIN_RELATIVE_SLOPE * overflow / scale) break;
        const next = scale - (overflow - 1) / slope;
        previous = { scale, overflow };
        scale = next > 0 ? next : scale / overflow;
    }
}

/**
 * Returns how many times larger the content is than the slide, as measured on screen. Printing
 * stacks every page in `.slides` and lays each slide out at {@link SLIDE_HEIGHT} without scaling.
 */
function measureOverflow(content: HTMLElement) {
    const slides = content.closest<HTMLElement>(".slides");
    const slidesHeight = content.closest(".reveal-print")
        ? SLIDE_HEIGHT
        : slides?.getBoundingClientRect().height;
    if (!slidesHeight || !content.clientWidth) return 0;

    const heightRatio = content.getBoundingClientRect().height / slidesHeight;
    const widthRatio = content.scrollWidth / content.clientWidth;
    return Math.max(heightRatio, widthRatio);
}
