import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const eInkMode = vi.hoisted(() => ({ enabled: false }));

vi.mock("../../services/options.js", () => ({
    default: { is: (name: string) => name === "eInkMode" && eInkMode.enabled }
}));
vi.mock("../../services/utils.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/utils.js")>(),
    isTreeStacked: () => true,
    onTreeStackedChange: () => () => {}
}));

import type NoteContext from "../../components/note_context";
import SidebarNavigation from "./sidebar_container";

describe("SidebarNavigation", () => {
    let navigation: SidebarNavigation | undefined;

    beforeEach(() => {
        vi.stubGlobal("glob", { isRtl: false });
    });

    afterEach(() => {
        navigation?.dispose();
        navigation = undefined;
        eInkMode.enabled = false;
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    function swipeFromLeftEdge(target: Element = document.body) {
        const sidebar = document.createElement("div");
        document.body.append(sidebar);
        const setActiveScreen = vi.fn();
        navigation = new SidebarNavigation(sidebar, setActiveScreen);
        for (const [ type, x ] of [ [ "touchstart", 5 ], [ "touchmove", 40 ], [ "touchmove", 300 ] ] as const) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, "touches", { value: [ { clientX: x, clientY: 400 } ] });
            target.dispatchEvent(event);
        }
        target.dispatchEvent(new Event("touchend", { bubbles: true }));
        return setActiveScreen;
    }

    it("opens the tree with a swipe from the edge, except in E-ink mode", () => {
        expect(swipeFromLeftEdge()).toHaveBeenCalledExactlyOnceWith("tree");
        navigation?.dispose();

        // A palm resting on the edge of an e-paper tablet moves like a swipe.
        eInkMode.enabled = true;
        expect(swipeFromLeftEdge()).not.toHaveBeenCalled();
    });

    it("leaves a swipe that starts in swipeable pages to them", () => {
        const pages = document.createElement("div");
        pages.className = "swipe-pages swipe-pages-swipeable";
        const day = document.createElement("a");
        pages.append(day);
        document.body.append(pages);

        expect(swipeFromLeftEdge(day)).not.toHaveBeenCalled();
    });

    it("leaves a swipe that starts on the buttons of a toast to their scrolling", () => {
        const toast = document.createElement("div");
        const buttons = document.createElement("div");
        buttons.className = "toast-buttons";
        const button = document.createElement("button");
        buttons.append(button);
        toast.append(buttons);
        document.body.append(toast);

        expect(swipeFromLeftEdge(toast)).toHaveBeenCalledExactlyOnceWith("tree");
        navigation?.dispose();
        expect(swipeFromLeftEdge(button)).not.toHaveBeenCalled();
    });

    describe("a drag in steps", () => {
        let sidebar: HTMLElement;
        let detail: HTMLElement;
        const setActiveScreen = vi.fn();

        beforeEach(() => {
            setActiveScreen.mockClear();
            vi.spyOn(document.body, "getBoundingClientRect")
                .mockReturnValue({ width: 400 } as DOMRect);
            sidebar = document.body.appendChild(document.createElement("div"));
            Object.defineProperty(sidebar, "offsetWidth", { value: 400 });
            detail = document.body.appendChild(document.createElement("div"));
            detail.id = "detail-container";
        });

        afterEach(() => {
            vi.restoreAllMocks();
        });

        const context = (ntxId: string, isMain = true) => ({
            ntxId, isMainContext: () => isMain, getMainContext: () => ({ ntxId })
        }) as unknown as NoteContext;

        function touch(type: string, clientX = 0) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, "touches", { value: [ { clientX } ] });
            document.body.dispatchEvent(event);
            return event;
        }

        it("springs back when the finger lifts too early, and ignores one away from the edge",
            () => {
            navigation = new SidebarNavigation(sidebar, setActiveScreen);
            navigation.activeScreenChanged("detail");

            touch("touchstart", 200);
            expect(touch("touchmove", 390).defaultPrevented).toBe(false);
            touch("touchend");
            expect(detail.style.transform).toBe("");

            // Not far enough to move the note yet.
            touch("touchstart", 5);
            expect(touch("touchmove", 12).defaultPrevented).toBe(true);
            expect(sidebar.classList.contains("dragging")).toBe(false);
            touch("touchend");
            expect(touch("touchmove", 200).defaultPrevented).toBe(false);

            touch("touchstart", 5);
            touch("touchmove", 20);
            touch("touchmove", 35);
            expect(detail.style.transform).toBe("translateX(7.5%)");
            touch("touchend");
            expect(detail.style.transform).toBe("");
            expect(sidebar.classList.contains("dragging")).toBe(false);
            expect(sidebar.classList.contains("show")).toBe(false);
            expect(setActiveScreen).not.toHaveBeenCalled();

            touch("touchstart", 5);
            touch("touchmove", 20);
            touch("touchmove", 55);
            touch("touchend");
            expect(setActiveScreen).toHaveBeenCalledExactlyOnceWith("tree");
        });

        it("starts at the right edge in a right-to-left layout, and moves the note left", () => {
            vi.stubGlobal("glob", { isRtl: true });
            navigation = new SidebarNavigation(sidebar, setActiveScreen);
            touch("touchstart", 5);
            touch("touchmove", 40);
            expect(sidebar.classList.contains("dragging")).toBe(false);
            touch("touchend");

            touch("touchstart", 395);
            touch("touchmove", 360);
            touch("touchmove", 195);
            expect(detail.style.transform).toBe("translateX(-50%)");
            expect(sidebar.style.transform).toBe("translateX(15%)");
            touch("touchend");
            expect(setActiveScreen).toHaveBeenCalledExactlyOnceWith("tree");
        });

        it("restores a tab's screen when it becomes active, not each time it is reported", () => {
            navigation = new SidebarNavigation(sidebar, setActiveScreen);
            navigation.switchToTab(context("one"));
            navigation.switchToTab(context("one"));
            expect(setActiveScreen).toHaveBeenCalledExactlyOnceWith("detail");
            navigation.switchToTab(context("two"));
            expect(setActiveScreen).toHaveBeenCalledTimes(2);
        });

        it("keeps the screen a tab was left on, until the tab is closed", () => {
            const nav = navigation = new SidebarNavigation(sidebar, setActiveScreen);
            nav.switchToTab(context("left"));
            nav.activeScreenChanged("tree");
            nav.switchToTab(context("other"));
            nav.switchToTab(context("left"));
            expect(setActiveScreen).toHaveBeenLastCalledWith("tree");

            nav.switchToTab(context("other"));
            nav.noteContextsRemoved([ "left" ]);
            nav.switchToTab(context("left"));
            expect(setActiveScreen).toHaveBeenLastCalledWith("detail");
        });

        it("shows the tree once the active tab is emptied, and for nothing else", () => {
            const nav = navigation = new SidebarNavigation(sidebar, setActiveScreen);
            nav.switchToTab(context("active"));
            setActiveScreen.mockClear();
            nav.noteSwitched(context("active"), "root/note");
            nav.noteSwitched(context("background"), null);
            nav.noteSwitched(context("active", false), null);
            expect(setActiveScreen).not.toHaveBeenCalled();
            expect(sidebar.classList.contains("show")).toBe(false);
            nav.noteSwitched(context("active"), null);
            expect(setActiveScreen).toHaveBeenCalledExactlyOnceWith("tree");
            expect(sidebar.classList.contains("show")).toBe(true);
        });
    });
});
