import "./NoteSplitPanes.css";

import clsx from "clsx";
import type { RefObject } from "preact";
import { flushSync, memo } from "preact/compat";
import { useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "preact/hooks";

import appContext from "../../components/app_context";
import type Component from "../../components/component";
import type NoteSplitPane from "../note_wrapper";
import type { NoteSplitPart } from "../note_wrapper";
import { ParentComponent } from "../react/react_utils";
import SplitNoteContainer from "./split_note_container";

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

    return (
        <div id={containerId} className={containerClassName}>
            <div
                ref={ref}
                className={clsx("split-note-container-widget component", visibleViews.length > 1 && "multiple-splits")}
            >
                <CaretStop />
                {views.map(({ pane, className, isShown }) => (
                    <NoteSplit key={pane.componentId} pane={pane} className={className} isShown={isShown} />
                ))}
                <CaretStop />
            </div>
        </div>
    );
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
