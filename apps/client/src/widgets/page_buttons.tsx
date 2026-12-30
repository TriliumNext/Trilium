import "./page_buttons.css";

import { useEffect, useRef, useState } from "preact/hooks";

import { t } from "../services/i18n";
import { useNoteContext } from "./react/hooks/note_context";
import OverlayControlGroup, { OverlayControlButton } from "./react/OverlayControlGroup";

/** The share of the view that a page moves by. The rest stays in view, to keep the reader's place. */
const PAGE_SHARE = 0.875;

type PageDirection = 1 | -1;

interface PageState {
    hasPrevious: boolean;
    hasNext: boolean;
}

/**
 * The buttons that move a note or an AI chat by one page, for a screen on which scrolling is slow.
 * They show while the content scrolls. With `hasPageKeys`, Page Up and Page Down do the same while
 * the note split is active. Its host, `.page-buttons-host`, is the last child of the scroller. The buttons have no tooltip and no hover
 * color, as a tap would leave both on the screen, each at the cost of a refresh.
 */
export default function PageButtons({ hasPageKeys }: { hasPageKeys?: boolean }) {
    const rootRef = useRef<HTMLDivElement>(null);
    const { noteContext } = useNoteContext();
    const scroller = useScroller(rootRef);
    const state = usePageState(scroller);

    useEffect(() => {
        if (!scroller || !hasPageKeys) return;
        const onKeyDown = (e: KeyboardEvent) => {
            const direction = getPageDirection(e, scroller);
            if (!direction || !noteContext?.isActive() || !getPageState(scroller)) return;
            e.preventDefault();
            scrollByPage(scroller, direction);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [ scroller, noteContext, hasPageKeys ]);

    return (
        // A press keeps the focus, and so the virtual keyboard, where it is.
        <div ref={rootRef} className="page-buttons" onMouseDown={(e) => e.preventDefault()}>
            {scroller && state && (
                <OverlayControlGroup placement="bottom-end" vertical>
                    <OverlayControlButton
                        icon="bx-chevron-up" aria-label={t("pagination.prev_page")}
                        disabled={!state.hasPrevious} onClick={() => scrollByPage(scroller, -1)}
                    />
                    <OverlayControlButton
                        icon="bx-chevron-down" aria-label={t("pagination.next_page")}
                        disabled={!state.hasNext} onClick={() => scrollByPage(scroller, 1)}
                    />
                </OverlayControlGroup>
            )}
        </div>
    );
}

/** Moves `scroller` by one page at once, whatever its `scroll-behavior`. */
export function scrollByPage(scroller: HTMLElement, direction: PageDirection) {
    scroller.scrollBy({
        top: direction * Math.round(scroller.clientHeight * PAGE_SHARE),
        behavior: "instant"
    });
}

/** Which ways `scroller` can move, or `null` while its content fits. */
export function getPageState(scroller: HTMLElement): PageState | null {
    // The host takes room at the end of the note only while the buttons show.
    const hostHeight = scroller.querySelector<HTMLElement>(":scope > .page-buttons-host")
        ?.offsetHeight ?? 0;
    if (scroller.scrollHeight - hostHeight <= scroller.clientHeight + 1) return null;
    return {
        hasPrevious: scroller.scrollTop > 1,
        hasNext: scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1
    };
}

/** The direction of a page key that nothing else handles: a field, an editor, a dialog, the tree. */
function getPageDirection(e: KeyboardEvent, scroller: HTMLElement): PageDirection | null {
    if (e.key !== "PageUp" && e.key !== "PageDown") return null;
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return null;
    if (!(e.target instanceof HTMLElement) || document.querySelector(".modal.show")) return null;
    if (e.target !== document.body && !scroller.contains(e.target)) return null;
    if (e.target.closest("input, textarea, select, [contenteditable='true']")) return null;
    return e.key === "PageDown" ? 1 : -1;
}

/** The scroller around `rootRef`, which the layout attaches after the first render. */
function useScroller(rootRef: { current: HTMLElement | null }) {
    const [ scroller, setScroller ] = useState<HTMLElement | null>(null);
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const observer = new ResizeObserver(() => find());
        const find = () => {
            const found = root.closest<HTMLElement>(".scrolling-container, .chat-message-list");
            if (!found) return;
            observer.disconnect();
            setScroller(found);
        };
        observer.observe(root);
        find();
        return () => observer.disconnect();
    }, [ rootRef ]);
    return scroller;
}

function usePageState(scroller: HTMLElement | null) {
    const [ state, setState ] = useState<PageState | null>(null);
    useEffect(() => {
        if (!scroller) return;
        const update = () => setState((previous) => {
            const next = getPageState(scroller);
            return previous?.hasPrevious === next?.hasPrevious
                && previous?.hasNext === next?.hasNext ? previous : next;
        });
        const observer = new ResizeObserver(update);
        observer.observe(scroller);
        for (const child of scroller.children) {
            if (!child.classList.contains("page-buttons-host")) observer.observe(child);
        }
        // The messages of a chat come and go. Observing one also reports it, which updates the state.
        const childObserver = new MutationObserver((records) => {
            for (const { addedNodes, removedNodes } of records) {
                for (const node of removedNodes) if (node instanceof Element) observer.unobserve(node);
                for (const node of addedNodes) if (node instanceof Element) observer.observe(node);
            }
            update();
        });
        childObserver.observe(scroller, { childList: true });
        scroller.addEventListener("scroll", update, { passive: true });
        update();
        return () => {
            observer.disconnect();
            childObserver.disconnect();
            scroller.removeEventListener("scroll", update);
        };
    }, [ scroller ]);
    return state;
}
