import "./NoteSplitPanes.css";

import clsx from "clsx";
import type { RefObject } from "preact";
import { flushSync, memo } from "preact/compat";
import { useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "preact/hooks";

import appContext from "../../components/app_context";
import type Component from "../../components/component";
import { isDesktop } from "../../services/utils";
import type NoteSplitPane from "../note_wrapper";
import type { NoteSplitPart } from "../note_wrapper";
import { ParentComponent } from "../react/react_utils";
import ResizeGutter from "../react/ResizeGutter";
import SplitNoteContainer from "./split_note_container";

/** The smallest width, in pixels, that a drag of a gutter leaves to a pane. */
const MIN_SPLIT_WIDTH = 150;

/**
 * Renders the panes of a {@link SplitNoteContainer}, which receives the events and decides which
 * panes exist, their order and their classes. `createParts` builds the parts of each new pane.
 */
export default function NoteSplitPanes({ createParts, containerId, containerClassName }: {
    createParts: () => NoteSplitPart[];
    /** The ID of the element around the container, for stylesheets that select the container as its child. */
    containerId?: string;
    containerClassName?: string;
}) {
    const container = useSplitNoteContainer(createParts);
    const ref = useRef<HTMLDivElement>(null);
    useComponentElement(ref, container);

    const { views } = container;
    const visibleViews = views.filter((view) => view.isShown);
    const isFirstTranslucent = !!visibleViews.at(0)?.isTranslucent;
    const isLastTranslucent = !!visibleViews.at(-1)?.isTranslucent;
    // For the peek buttons on either side of `#center-pane`.
    useLayoutEffect(() => {
        document.body.classList.toggle("first-split-bgfx", isFirstTranslucent);
        document.body.classList.toggle("last-split-bgfx", isLastTranslucent);
    }, [ isFirstTranslucent, isLastTranslucent ]);

    // The docked side panes leave room for the splits. The layout can still be outside the document.
    useLayoutEffect(() => {
        const root = ref.current?.getRootNode() as ParentNode | undefined;
        for (const host of root?.querySelectorAll<HTMLElement>("#left-pane-host, #right-pane-host") ?? []) {
            host.style.setProperty("--shown-splits", String(Math.max(visibleViews.length, 1)));
        }
    }, [ visibleViews.length ]);

    const visibleIds = visibleViews.map(({ pane }) => pane.componentId).join();
    useLayoutEffect(() => {
        if (ref.current) {
            normalizeWeights(getVisiblePanes(ref.current));
        }
    }, [ visibleIds ]);

    return (
        <div id={containerId} className={containerClassName}>
            <div
                ref={ref}
                className={clsx("split-note-container-widget component", visibleViews.length > 1 && "multiple-splits")}
            >
                <CaretStop />
                {views.flatMap(({ pane, className, isShown }) => [
                    isShown && pane !== visibleViews[0].pane && isDesktop() && (
                        <ResizeGutter
                            key={`gutter-${pane.componentId}`}
                            orientation="horizontal"
                            getPane={getPaneBefore}
                            onResize={resizeSplits}
                        />
                    ),
                    <NoteSplit key={pane.componentId} pane={pane} className={className} isShown={isShown} />
                ])}
                <CaretStop />
            </div>
        </div>
    );
}

function getVisiblePanes(container: HTMLElement | null) {
    return [ ...container?.querySelectorAll<HTMLElement>(":scope > .note-split.visible") ?? [] ];
}

function getPaneBefore(gutter: HTMLElement) {
    const panes = getVisiblePanes(gutter.parentElement);
    return panes.at(panes.findIndex((pane) => pane === gutter.nextElementSibling) - 1);
}

/**
 * Gives the pane before `gutter` a new width, at the expense of the pane after it. Each pane keeps
 * its width as a weight, where `1` is the average of the tab: the panes share any other window width
 * in the same proportions, and a pane opened later gets an average share.
 */
function resizeSplits(width: number, gutter: HTMLElement) {
    const panes = getVisiblePanes(gutter.parentElement);
    const after = panes.findIndex((pane) => pane === gutter.nextElementSibling);
    if (after < 1) return;

    const widths = panes.map((pane) => pane.getBoundingClientRect().width);
    const pairWidth = widths[after - 1] + widths[after];
    const minWidth = Math.min(MIN_SPLIT_WIDTH, pairWidth / 2);
    widths[after - 1] = Math.min(Math.max(width, minWidth), pairWidth - minWidth);
    widths[after] = pairWidth - widths[after - 1];

    setWeights(panes, widths);
}

/**
 * Scales the weights of the panes on show to an average of `1`, which a closed pane changes. Panes
 * that were never resized have no weight of their own and count as `1`.
 */
function normalizeWeights(panes: HTMLElement[]) {
    const weights = panes.map((pane) => pane.style.getPropertyValue("--split-weight"));
    if (weights.some(Boolean)) {
        setWeights(panes, weights.map((weight) => Number(weight || 1)));
    }
}

/** Gives the panes weights in the proportions of `shares`. */
function setWeights(panes: HTMLElement[], shares: number[]) {
    const average = shares.reduce((sum, share) => sum + share, 0) / shares.length;
    for (const [ index, pane ] of panes.entries()) {
        pane.style.setProperty("--split-weight", (shares[index] / average).toFixed(4));
    }
}

/**
 * Creates the container once, as a child of the surrounding component, and renders the caller again
 * whenever `views` changes. The render is synchronous: the widgets in a pane measure their elements
 * while they handle the event that created or showed the pane.
 */
function useSplitNoteContainer(createParts: () => NoteSplitPart[]) {
    const parentComponent = useContext(ParentComponent);
    const [ , rerender ] = useReducer<number, void>((count) => count + 1, 0);
    const container = useMemo(() => {
        const container = new SplitNoteContainer(createParts);
        parentComponent?.child(container);
        return container;
    }, [ parentComponent ]);

    useLayoutEffect(() => {
        container.onViewsChanged = () => flushSync(() => rerender());
        return () => { container.onViewsChanged = undefined; };
    }, [ container ]);
    useEffect(() => () => parentComponent?.removeChild(container), [ parentComponent, container ]);

    return container;
}

/** The element of a pane. Its parts are legacy widgets, placed between the two caret stops. */
const NoteSplit = memo(({ pane, className, isShown }: {
    pane: NoteSplitPane;
    className: string;
    isShown: boolean;
}) => {
    const ref = useRef<HTMLDivElement>(null);
    useComponentElement(ref, pane);
    useLayoutEffect(() => {
        ref.current?.lastElementChild?.before(...pane.partElements);
    }, [ pane ]);
    useLayoutEffect(() => {
        if (!isShown && ref.current) {
            releaseFocusAndSelection(ref.current);
        }
    }, [ isShown ]);

    return (
        <div
            ref={ref}
            className={className}
            data-ntx-id={pane.ntxId}
            onClick={() => void appContext.tabManager.activateNoteContext(pane.ntxId)}
        >
            <CaretStop />
            <CaretStop />
        </div>
    );
});

/**
 * An invisible, selectable element. When an editor takes focus, Chromium searches the page for the
 * nearest selectable position, and stops at this element instead of walking through the notes of
 * the hidden tabs.
 */
function CaretStop() {
    return <div className="caret-stop" aria-hidden="true">{"\u200B"}</div>;
}

/**
 * Links `component` and its element as `BasicWidget.render()` does, for the code that looks for a
 * component by element or reads `$widget`. A layout effect, so both are set once the render ends.
 */
function useComponentElement(ref: RefObject<HTMLElement | null>, component: Component) {
    useLayoutEffect(() => {
        if (!ref.current) return;
        component.$widget = $(ref.current);
        component.$widget.attr("data-component-id", component.componentId).prop("component", component);
    }, [ component ]);
}

/**
 * Blurs the focused element and clears the selection inside a split that is being hidden. Chromium
 * keeps both in a `content-visibility: hidden` split, where resolving the caret walks the note.
 */
function releaseFocusAndSelection(split: HTMLElement) {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && split.contains(focused)) {
        focused.blur();
    }

    const selection = document.getSelection();
    if (selection?.anchorNode && split.contains(selection.anchorNode)) {
        selection.removeAllRanges();
    }
}
