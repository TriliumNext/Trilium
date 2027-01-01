import "./MobileSidebar.css";

import clsx from "clsx";
import { useContext, useLayoutEffect, useRef } from "preact/hooks";

import { STACKED_TREE_LAYOUT } from "../../services/utils";
import LazyQuickSearch from "../LazyQuickSearch";
import { useMediaQuery } from "../react/hooks/dom";
import { useTriliumEvent } from "../react/hooks/events";
import { useLazyModule } from "../react/LazyComponent";
import { usePaneMode, usePaneWidth, usePeekDismiss } from "../react/peek_pane";
import { ParentComponent } from "../react/react_utils";
import ResizeGutter from "../react/ResizeGutter";
import SidebarNavigation from "./sidebar_container";

/**
 * The note tree of the mobile layout: the quick search above the note navigator. The sidebar itself
 * renders with the layout, to follow the tabs as they are restored; the navigator loads after the
 * first paint. On a tablet it is docked, closed or peeked over the note like the left pane on
 * desktop, through `usePaneMode()` and the same option: the `LeftPaneToggle` of the launch bar docks
 * and closes it, and while it is not docked the desktop's peek button on the edge peeks it. A gutter
 * after the docked tree resizes it, to a width of its own (`mobileLeftPaneWidth`, in pixels, which
 * suits either orientation).
 */
export default function MobileSidebar() {
    const { hostRef: sidebarRef, gutterProps } = usePaneWidth("mobileLeftPaneWidth");
    const navigationRef = useRef<SidebarNavigation | null>(null);
    const parentComponent = useContext(ParentComponent);
    const { mode, dock, close, toggleDocked, togglePeek, dismiss } = usePaneMode("leftPaneVisible", "left");
    const isTreeStacked = useMediaQuery(STACKED_TREE_LAYOUT);

    useLayoutEffect(() => {
        const sidebar = sidebarRef.current;
        if (!sidebar) return;
        const navigation = new SidebarNavigation(sidebar, (screen) => {
            void parentComponent?.triggerCommand("setActiveScreen", { screen });
        });
        navigationRef.current = navigation;
        return () => navigation.dispose();
    }, [ parentComponent ]);

    useTriliumEvent("setLeftPaneVisibility", ({ leftPaneVisible }) => {
        if (leftPaneVisible === null) toggleDocked();
        else if (leftPaneVisible) dock();
        else close();
    });
    useTriliumEvent("peekLeftPane", () => {
        if (!isTreeStacked && mode !== "docked") togglePeek();
    });
    usePeekDismiss(mode === "peek", dismiss, {
        keepOpenSelector: "#mobile-sidebar-wrapper, .left-pane-peek-button, .left-pane-toggle-button",
        focusSelector: ".left-pane-peek-button"
    });
    useTriliumEvent("activeContextChanged", ({ noteContext }) => navigationRef.current?.switchToTab(noteContext));
    useTriliumEvent("noteSwitchedAndActivated", ({ noteContext }) => navigationRef.current?.switchToTab(noteContext));
    useTriliumEvent("noteSwitched", ({ noteContext, notePath }) => navigationRef.current?.noteSwitched(noteContext, notePath));
    useTriliumEvent("noteContextRemoved", ({ ntxIds }) => navigationRef.current?.noteContextsRemoved(ntxIds));
    useTriliumEvent("activeScreenChanged", ({ activeScreen }) => navigationRef.current?.activeScreenChanged(activeScreen));

    return (
        <>
            <div
                ref={sidebarRef}
                id="mobile-sidebar-wrapper"
                className={clsx(mode === "closed" && "left-pane-hidden", mode === "peek" && "peek")}
            >
                <div className="mobile-sidebar-content">
                    <LazyQuickSearch />
                    <LazyNoteNavigator />
                </div>
            </div>
            {!isTreeStacked && mode !== "docked" && <LazyPeekButton />}
            {!isTreeStacked && mode === "docked" && (
                <ResizeGutter className="mobile-sidebar-gutter" {...gutterProps} />
            )}
        </>
    );
}

const loadNoteNavigator = () => import("./MobileNoteNavigator");

function LazyNoteNavigator() {
    const noteNavigator = useLazyModule(loadNoteNavigator);
    return noteNavigator ? <noteNavigator.default /> : null;
}

const loadLeftPaneToggle = () => import("../buttons/left_pane_toggle");

/** The desktop's edge button that peeks the hidden tree over the note, or hides the peeked one. */
function LazyPeekButton() {
    const leftPaneToggle = useLazyModule(loadLeftPaneToggle);
    return leftPaneToggle ? <leftPaneToggle.LeftPanePeekButton /> : null;
}
