import "./RightPanelContainer.css";

import clsx from "clsx";
import { useCallback, useRef, useState } from "preact/hooks";

import type { WidgetsByParent } from "../../services/bundle";
import { t } from "../../services/i18n";
import options from "../../services/options";
import { isDesktop } from "../../services/utils";
import { useBodyClass } from "../react/hooks/dom";
import { useTriliumEvent } from "../react/hooks/events";
import { WithLazyModule } from "../react/LazyComponent";
import { PaneMode, usePaneMode, usePaneWidth, usePeekDismiss } from "../react/peek_pane";
import PeekPaneButton from "../react/PeekPaneButton";
import ResizeGutter from "../react/ResizeGutter";
import type { RightPaneTabId } from "./RightPaneTabs";

const loadContent = () => import("./RightPaneContent");

export default function RightPanelContainer({ widgetsByParent }: { widgetsByParent?: WidgetsByParent }) {
    const { mode, visible, mounted, togglePeek, toggleDocked, dock, close, dismiss } = usePaneMode("rightPaneVisible", "right");
    // This window's own choice, seeded from the option and written back for the next window to start
    // from — the same treatment usePaneMode gives the pane's visibility. Subscribing to the option
    // (useTriliumOption) would let a click in one window flip the strip in every other.
    const [ selectedTabId, setSelectedTabIdState ] = useState(() => options.get("rightPaneSelectedTab"));
    const setSelectedTabId = useCallback((tabId: RightPaneTabId) => {
        setSelectedTabIdState(tabId);
        void options.save("rightPaneSelectedTab", tabId);
    }, []);
    // The tab on show, which `RightPaneContent` writes once it has the tabs of the note.
    const activeTabIdRef = useRef<RightPaneTabId | undefined>(undefined);
    const { hostRef, gutterProps } = usePaneWidth("rightPaneWidthInPixels", "rightPaneWidth");
    // The left pane leaves room for the docked pane.
    useBodyClass("right-pane-docked", mode === "docked");

    // Legacy entry points (tab-row toggle, empty-state button) open/close the *docked* pane;
    // the keyboard shortcut peeks it (same as clicking the peek button).
    useTriliumEvent("toggleRightPane", toggleDocked);
    useTriliumEvent("peekRightPane", togglePeek);

    // An entry point aimed at one tab (the chat launcher, the status bar badges): it opens the pane
    // on that tab, brings it to the front if the pane is already open on another one, and puts it
    // away again when it is the tab on show — see reduceTabSelection for what that amounts to.
    // `peek` opens it as a glance instead of a dock.
    useTriliumEvent("selectRightPaneTab", ({ tabId, peek }) => {
        const action = reduceTabSelection(mode, activeTabIdRef.current, { tabId, peek });
        if (action === "dismiss") {
            dismiss();
            return;
        }
        if (action === "close") {
            close();
            return;
        }

        setSelectedTabId(tabId);
        if (action === "open") {
            if (peek) {
                togglePeek();
            } else {
                toggleDocked();
            }
        }
    });


    // Outside-press / Esc *soft*-dismisses the peek: it hides but stays mounted, so re-peeking is
    // instant and preserves widget state. The × button and the docked toggle hard-close (unmount).
    usePeekDismiss(mode === "peek", dismiss, {
        keepOpenSelector: "#right-pane, .right-pane-peek-button, .mobile-note-panel-button",
        focusSelector: ".right-pane-peek-button"
    });

    return (
        <>
            {/* Absolutely positioned in a reserved gutter on the viewport's right edge, so it
                stays put regardless of the right pane's open/collapsed state (see RightPanelContainer.css). */}
            <PeekPaneButton
                side="end"
                className="right-pane-peek-button"
                isOpen={visible}
                onToggle={togglePeek}
                hideText={t("right_pane.hide")}
                peekText={t("right_pane.peek")}
                keyboardAction="peekRightPane"
            />
            {/* On a tablet, the stylesheet sets the width of the docked pane. */}
            {mode === "docked" && isDesktop() && <ResizeGutter {...gutterProps} />}
            {/* One host in every mode, so that #right-pane never moves to another parent, which would
                mount its widgets again. Docked, it is a flex child beside #center-pane. In a peek, it
                is an absolute layer over the content. `hidden` (display:none) keeps the content of a
                dismissed peek mounted but out of the layout. */}
            <div
                ref={hostRef}
                id="right-pane-host"
                class={clsx("peek-pane-host side-end", mode === "peek" && "peek", !visible && "hidden")}
            >
                {/* The backdrop of a peek: it covers the content, and a click on it dismisses the peek. */}
                <div class="peek-pane-spacer" />
                {mode === "peek" && <ResizeGutter {...gutterProps} />}
                {/* Mode class (right-pane-mode-docked / -peek) as a styling hook; none when closed. */}
                <div id="right-pane" class={clsx("peek-pane", visible && `right-pane-mode-${mode}`)}>
                    {mounted && (
                        <WithLazyModule load={loadContent}>
                            {({ default: RightPaneContent }) => (
                                <RightPaneContent
                                    mode={mode}
                                    selectedTabId={selectedTabId}
                                    setSelectedTabId={setSelectedTabId}
                                    activeTabIdRef={activeTabIdRef}
                                    dock={dock}
                                    close={close}
                                    widgetsByParent={widgetsByParent}
                                />
                            )}
                        </WithLazyModule>
                    )}
                </div>
            </div>
        </>
    );
}

export type TabSelection = "open" | "select" | "dismiss" | "close";

/**
 * What a `selectRightPaneTab` press amounts to, given how the pane stands (pure):
 *
 * - `open`: the pane is closed, so open it — peeked or docked, as the entry point asks.
 * - `select`: bring the tab to the front of an open pane.
 * - `dismiss`: put away the peek the press is toggling, softly so that the next one is instant.
 * - `close`: an entry point that opens the pane docked closes it again, so its button stays a toggle
 *   for its own tab.
 *
 * A `peek` entry point is only a glance, so pressing it for the tab already on show in a *docked* pane
 * selects rather than closes: the dock is the user's layout, not the badge's to undo — the press is
 * left to expand the widget it is about.
 */
export function reduceTabSelection(mode: PaneMode, activeTabId: RightPaneTabId | undefined, { tabId, peek }: { tabId: RightPaneTabId; peek?: boolean }): TabSelection {
    if (mode === "closed") return "open";
    if (activeTabId !== tabId) return "select";
    if (mode === "peek") return "dismiss";
    return peek ? "select" : "close";
}
