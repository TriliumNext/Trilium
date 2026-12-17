/**
 * Installs a deliberately *thin* `window.PDFViewerApplication` for tests.
 *
 * Only the parts pdf.js builds inside its viewer application — which no public entry point
 * lets us construct standalone — are stubbed here: the page-view geometry and the current
 * page number. A page view's `viewport` is pdf.js' own, at a scale of 1. Everything with a real upstream implementation is the real thing:
 *
 * - `pdfDocument` is a genuine `PDFDocumentProxy` from `getDocument()`, so `getOutline()`,
 *   `getAttachments()`, `getOptionalContentConfig()` and `getAnnotations()` return whatever
 *   pdf.js actually returns today (see {@link ./fixture_pdf}).
 * - `eventBus` is pdf.js' own `EventBus`, so our `on`/`dispatch` calls are checked against
 *   the real implementation rather than a lookalike.
 *
 * Keeping the stub this small is the point: a fatter fake would start asserting our own
 * assumptions back at us instead of pdf.js' behaviour.
 */
import type { PageViewport } from "pdfjs-dist";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { EventBus } from "pdfjs-dist/web/pdf_viewer.mjs";
import { Mock, vi } from "vitest";

export interface PageGeometry {
    /** Distance of the page from the top of the scroll container. */
    offsetTop: number;
    /** Rendered height of the page. */
    clientHeight: number;
    /** Distance of the page from the left of the scroll container, 0 when absent. */
    offsetLeft?: number;
    /** The rotation of the view, as pdf.js' `PDFPageView.rotation`. */
    rotation?: number;
    /** The page's own rotation, as `PDFPageView.pdfPageRotate`; its `/Rotate` when absent. */
    pdfPageRotate?: number;
}

/** The fields of a pdf.js `PDFPageView` that the viewer code reads. */
export interface FakePageView {
    div: HTMLDivElement;
    viewport: PageViewport;
    rotation: number;
    pdfPageRotate: number;
}

export interface InstalledViewer {
    pdfDocument: Awaited<ReturnType<typeof getDocument>["promise"]>;
    eventBus: EventBus;
    /** Stubbed link service — pdf.js' own needs a full viewer to construct. */
    pdfLinkService: { goToDestination: Mock };
    /**
     * The single `OptionalContentConfig` the viewer holds. `getOptionalContentConfig()` mints a
     * fresh instance per call, so tests asserting on toggles must use this one — as `layers.ts`
     * does via `pdfViewer.optionalContentConfigPromise`.
     */
    optionalContentConfig(): Promise<any>;
    /** Every message our code posted to the parent frame, oldest first. */
    messages: any[];
    /** Messages narrowed to a single `type`. */
    messagesOfType(type: string): any[];
    /** The most recent message of a given `type`, or `undefined`. */
    lastMessageOfType(type: string): any;
    /** Simulates the parent frame posting a command into the viewer. */
    sendFromParent(data: unknown): void;
    /** Scrolls the fake container without a scroll event, which happy-dom does not dispatch. */
    scrollTo(scrollTop: number, scrollLeft?: number): void;
    /** The `#viewer` element pdf.js renders pages into. */
    viewerEl: HTMLElement;
    /** Records `container.scrollTo` calls, since happy-dom does not scroll. */
    scrollRequests: Mock;
    /** Records `pdfViewer.scrollPageIntoView()` calls, which turn to the page they name. */
    scrollPageIntoView: Mock;
    /** The page view of the page at `pageIndex`, which a test can change in place. */
    pageView(pageIndex: number): FakePageView | undefined;
    /** Turns the view of a page, as pdf.js does on a rotation: a new viewport at the rotation. */
    rotatePage(pageIndex: number, rotation: number): Promise<void>;
}

/**
 * Loads `data` with real pdf.js and exposes it through a minimal viewer application.
 *
 * `pageGeometry` maps a zero-based page index to its on-screen box, which the reading position
 * and the scroll to an annotation read. Pages without an entry have no page view.
 */
export async function installViewerApp(data: Uint8Array, pageGeometry: Record<number, PageGeometry> = {}): Promise<InstalledViewer> {
    const pdfDocument = await getDocument({ data }).promise;
    const eventBus = new EventBus();

    // Resolved once and shared, mirroring the real viewer: pdf.js returns a new config object
    // from every getOptionalContentConfig() call, and toggling mutates whichever one you hold.
    const optionalContentConfigPromise = pdfDocument.getOptionalContentConfig();

    const container = document.createElement("div");
    container.style.height = "800px";
    // `#viewer` is where pdf.js appends rendered pages; `scrollToAnnotation` observes it for
    // annotations that have not been rendered yet, and throws outright if it is missing.
    const viewerEl = document.createElement("div");
    viewerEl.id = "viewer";
    container.append(viewerEl);
    document.body.append(container);

    // Created once and attached, as pdf.js keeps a view per page; the scroll page mode detaches
    // the views of the pages it does not show.
    const pageViews = new Map<number, FakePageView>();
    for (const [ key, geometry ] of Object.entries(pageGeometry)) {
        const pageIndex = Number(key);
        const page = await pdfDocument.getPage(pageIndex + 1);
        const rotation = geometry.rotation ?? 0;
        const pdfPageRotate = geometry.pdfPageRotate ?? page.rotate;
        const div = document.createElement("div");
        Object.defineProperty(div, "offsetTop", { value: geometry.offsetTop });
        Object.defineProperty(div, "offsetLeft", { value: geometry.offsetLeft ?? 0 });
        Object.defineProperty(div, "clientHeight", { value: geometry.clientHeight });
        viewerEl.append(div);
        const viewport = page.getViewport({ scale: 1, rotation: (rotation + pdfPageRotate) % 360 });
        pageViews.set(pageIndex, { div, viewport, rotation, pdfPageRotate });
    }
    // happy-dom leaves layout at zero; the tracker only needs a readable clientHeight.
    Object.defineProperty(container, "clientHeight", { value: 800, configurable: true });
    Object.defineProperty(container, "clientWidth", { value: 600, configurable: true });
    // happy-dom performs no scrolling, so record the requests instead. Positions asserted
    // against this will be zero-based, since getBoundingClientRect() is also flat.
    const scrollRequests = vi.fn();
    container.scrollTo = scrollRequests;

    const pdfLinkService = { goToDestination: vi.fn() };
    const messages: any[] = [];
    const scrollPageIntoView = vi.fn(({ pageNumber }: { pageNumber: number }) => {
        if (window.PDFViewerApplication) {
            window.PDFViewerApplication.pdfViewer.currentPageNumber = pageNumber;
        }
    });
    // The library that viewer.html loads, which the build of a saved document opens it with.
    window.pdfjsLib = { getDocument: (src) => getDocument(src) } as Window["pdfjsLib"];

    // Each `setup*()` registers its own anonymous window listener, which it never removes
    // (the real viewer lives for the document's lifetime, so it has no reason to). Across a
    // spec file those would pile up and every message would be handled several times, so
    // record them here and strip them in uninstallViewerApp().
    trackWindowListeners();
    trackWindowTimers();
    // happy-dom has no real parent frame (window.parent === window), so intercept instead of
    // racing the async message event — matches the approach in persistence.spec.ts.
    vi.spyOn(window.parent, "postMessage").mockImplementation((message: any) => {
        // Cloned, as a real cross-frame postMessage would. This is load-bearing for the saved
        // document: the viewer hands the bytes to the parent and then immediately reopens them,
        // and pdf.js transfers that ArrayBuffer to its worker — which would leave a captured
        // reference detached and empty by the time a test looked at it.
        messages.push(structuredClone(message));
    });

    window.PDFViewerApplication = {
        initializedPromise: Promise.resolve(),
        pdfDocument,
        eventBus,
        pdfViewer: {
            container,
            currentPageNumber: 1,
            pagesPromise: Promise.resolve(),
            scrollPageIntoView,
            update: vi.fn(),
            optionalContentConfigPromise,
            getPageView: (pageIndex: number) => pageViews.get(pageIndex)
        },
        pdfLinkService,
        store: undefined
    } as unknown as Window["PDFViewerApplication"];

    return {
        pdfDocument,
        eventBus,
        pdfLinkService,
        optionalContentConfig: () => window.PDFViewerApplication?.pdfViewer.optionalContentConfigPromise,
        messages,
        messagesOfType: (type) => messages.filter((message) => message?.type === type),
        lastMessageOfType: (type) => messages.filter((message) => message?.type === type).at(-1),
        sendFromParent: (data) => {
            window.dispatchEvent(new MessageEvent("message", { data, origin: window.location.origin }));
        },
        scrollTo: (scrollTop, scrollLeft = 0) => {
            container.scrollTop = scrollTop;
            container.scrollLeft = scrollLeft;
        },
        viewerEl,
        scrollRequests,
        scrollPageIntoView,
        pageView: (pageIndex) => pageViews.get(pageIndex),
        async rotatePage(pageIndex, rotation) {
            const view = pageViews.get(pageIndex);
            if (!view) {
                return;
            }
            const page = await pdfDocument.getPage(pageIndex + 1);
            view.rotation = rotation;
            view.viewport = page.getViewport({
                scale: 1, rotation: (rotation + view.pdfPageRotate) % 360
            });
        }
    };
}

/**
 * Tears down the globals `installViewerApp` touched, including the listeners and timers it
 * recorded.
 */
export function uninstallViewerApp() {
    untrackWindowListeners();
    untrackWindowTimers();
    delete window.PDFViewerApplication;
    window.TRILIUM_LOAD_TOKEN = undefined;
    document.body.replaceChildren();
    vi.restoreAllMocks();
}

type TrackedListener = Parameters<typeof window.addEventListener>;

let trackedListeners: TrackedListener[] = [];
let realAddEventListener: typeof window.addEventListener | null = null;

/** Starts recording `window.addEventListener` calls made by the code under test. */
function trackWindowListeners() {
    untrackWindowListeners();
    realAddEventListener = window.addEventListener;
    window.addEventListener = function (...args: TrackedListener) {
        trackedListeners.push(args);
        return realAddEventListener?.apply(this, args);
    } as typeof window.addEventListener;
}

/** Removes every recorded listener and restores the original `addEventListener`. */
function untrackWindowListeners() {
    if (realAddEventListener) {
        window.addEventListener = realAddEventListener;
        realAddEventListener = null;
    }
    for (const [ type, listener, options ] of trackedListeners) {
        window.removeEventListener(type, listener, options as EventListenerOptions);
    }
    trackedListeners = [];
}

let trackedTimers: number[] = [];
let timerTracking: { real: typeof window.setTimeout; wrapper: typeof window.setTimeout } | null = null;

/**
 * Starts recording `window.setTimeout` calls made by the code under test, such as the debounce
 * of `setupAnnotationLiveUpdates()`, which would otherwise fire into the next test or after the
 * environment is torn down.
 */
function trackWindowTimers() {
    if (timerTracking) {
        return;
    }
    const real = window.setTimeout;
    const wrapper = ((...args: Parameters<typeof window.setTimeout>) => {
        const id = real.apply(window, args);
        trackedTimers.push(id);
        return id;
    }) as typeof window.setTimeout;
    timerTracking = { real, wrapper };
    window.setTimeout = wrapper;
}

/**
 * Clears every recorded timer and restores the original `setTimeout`, unless `vi.useRealTimers()`
 * has already replaced the wrapper of a fake one.
 */
function untrackWindowTimers() {
    if (timerTracking?.wrapper === window.setTimeout) {
        window.setTimeout = timerTracking.real;
    }
    timerTracking = null;
    for (const id of trackedTimers) {
        window.clearTimeout(id);
    }
    trackedTimers = [];
}
