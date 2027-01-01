import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type TabManager from "../../components/tab_manager";
import type FNote from "../../entities/fnote";
import dateNotes from "../../services/date_notes";
import toast from "../../services/toast";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import { LaunchBarContext } from "./launch_bar_widgets";
import {
    CommandButton, NoteLauncher, QuickSearchLauncherWidget, ScriptLauncher, TodayLauncher,
    useCommandLauncherContextMenu
} from "./LauncherDefinitions";

const mocks = vi.hoisted(() => ({
    quickSearchLoaded: false,
    showLauncherContextMenu: vi.fn(),
    getRecentlyChangedNotesMenuItems: vi.fn()
}));

vi.mock("../../menus/launcher_button_context_menu", () => ({
    showLauncherContextMenu: mocks.showLauncherContextMenu
}));
vi.mock("../quick_search", () => {
    mocks.quickSearchLoaded = true;
    return { default: () => <div className="quick-search-stub" /> };
});
vi.mock("../../menus/recent_changes_menu_items", () => ({
    getRecentlyChangedNotesMenuItems: mocks.getRecentlyChangedNotesMenuItems
}));

const SECTION = [ { kind: "header", title: "Recently changed notes" } ];

describe("useCommandLauncherContextMenu", () => {
    let container: HTMLElement;
    let launcherNote: FNote;

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getRecentlyChangedNotesMenuItems.mockResolvedValue(SECTION);
        launcherNote = buildNote({ id: "_lbRecentChanges", title: "Recent Changes" });
        container = document.createElement("div");
        document.body.append(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.useRealTimers();
    });

    it("adds the recently changed notes to the launcher menu on a right-click", async () => {
        const button = renderProbe("showRecentChanges");

        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        button.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);

        await vi.waitFor(() => expect(mocks.showLauncherContextMenu).toHaveBeenCalledOnce());
        expect(mocks.showLauncherContextMenu)
            .toHaveBeenCalledWith(launcherNote, event, { extraItems: SECTION });
    });

    it("opens the same menu on a held press", async () => {
        vi.useFakeTimers();
        const button = renderProbe("showRecentChanges");

        button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        vi.advanceTimersByTime(500);

        await vi.waitFor(() => expect(mocks.showLauncherContextMenu).toHaveBeenCalledOnce());
        const [ note, event, options ] = mocks.showLauncherContextMenu.mock.calls[0];
        expect(note).toBe(launcherNote);
        expect(event).toMatchObject({ type: "pointerdown" });
        expect(options).toEqual({ extraItems: SECTION });
    });

    it("holds through a jitter, but not through a press that moves on, as a swipe across the bar does", async () => {
        vi.useFakeTimers();
        const button = renderProbe("showRecentChanges");
        const press = (type: string, clientX: number) => button.dispatchEvent(
            new PointerEvent(type, { bubbles: true, button: 0, clientX, clientY: 10 }));

        press("pointerdown", 100);
        press("pointermove", 130);
        vi.advanceTimersByTime(500);
        await Promise.resolve();
        expect(mocks.showLauncherContextMenu).not.toHaveBeenCalled();
        press("pointerup", 130);

        press("pointerdown", 100);
        press("pointermove", 104);
        vi.advanceTimersByTime(500);
        await vi.waitFor(() => expect(mocks.showLauncherContextMenu).toHaveBeenCalledOnce());
    });

    it("leaves a command without a section to the default launcher menu", () => {
        const button = renderProbe("showDeletedNotes");

        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        button.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(mocks.getRecentlyChangedNotesMenuItems).not.toHaveBeenCalled();
        expect(mocks.showLauncherContextMenu).not.toHaveBeenCalled();
    });

    function renderProbe(command: string) {
        function Probe() {
            const menuProps = useCommandLauncherContextMenu(command, launcherNote);
            return <button type="button" {...menuProps} />;
        }

        act(() => render(<Probe />, container));
        const button = container.querySelector("button");
        if (!button) throw new Error("The probe did not render its button.");
        return button;
    }
});

describe("launcher buttons", () => {
    const originalTabManager = appContext.tabManager;
    const openInSameTab = vi.fn();
    const openInNewTab = vi.fn();
    let host: Component;

    beforeEach(() => {
        vi.clearAllMocks();
        appContext.tabManager = {
            openInSameTab, openInNewTab,
            getActiveContext: () => ({
                hoistedNoteId: "hoist", getSubContexts: () => [ { ntxId: "tab" } ]
            })
        } as unknown as TabManager;
        host = new Component();
    });

    afterEach(() => {
        appContext.tabManager = originalTabManager;
        vi.restoreAllMocks();
    });

    async function renderButton(vnode: VNode) {
        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={host}>{vnode}</ParentComponent.Provider>);
        });
        return container?.querySelector("button") ?? null;
    }

    const press = (button: HTMLElement | null, type: string, init: MouseEventInit = {}) =>
        act(async () => {
            const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
            // happy-dom does not derive the legacy `which` from `button`.
            Object.defineProperty(event, "which", { value: (init.button ?? 0) + 1 });
            button?.dispatchEvent(event);
        });

    it("run the command of a command launcher, which is hidden without one", async () => {
        const triggerCommand = vi.spyOn(host, "triggerCommand").mockReturnValue(undefined);
        const button = await renderButton(<CommandButton launcherNote={buildNote({
            title: "Jump", type: "launcher", "#command": "jumpToNote", "#iconClass": "bx bx-send"
        })} />);
        expect(button?.classList.contains("bx-send")).toBe(true);
        await press(button, "click");
        expect(triggerCommand.mock.lastCall?.[0]).toBe("jumpToNote");

        expect(await renderButton(<CommandButton launcherNote={
            buildNote({ title: "None", type: "launcher" })} />)).toBeNull();
    });

    it("open the target of a note launcher, and complain about a missing one", async () => {
        const showError = vi.spyOn(toast, "showError").mockReturnValue(undefined);
        const button = await renderButton(<NoteLauncher launcherNote={buildNote({
            title: "Open", type: "launcher", "~target": "targetNote", "~hoistedNote": "ownHoist"
        })} />);
        await press(button, "click");
        expect(openInSameTab).toHaveBeenCalledExactlyOnceWith("targetNote", "ownHoist");
        await press(button, "auxclick", { button: 1 });
        expect(openInNewTab)
            .toHaveBeenCalledExactlyOnceWith("targetNote", "ownHoist", false, "afterCurrent");
        expect(showError).not.toHaveBeenCalled();

        const broken = await renderButton(<NoteLauncher launcherNote={
            buildNote({ title: "Broken", type: "launcher" })} />);
        await press(broken, "click");
        expect(showError).toHaveBeenCalledOnce();
        expect(openInSameTab).toHaveBeenCalledOnce();
    });

    it("offer the link commands of the target in the menu of a note launcher", async () => {
        const { default: linkContextMenu } = await import("../../menus/link_context_menu");
        const handleItem = vi.spyOn(linkContextMenu, "handleLinkContextMenuItem")
            .mockReturnValue(false);
        const launcherNote = buildNote({
            title: "Open", type: "launcher", "~target": "targetNote", "~hoistedNote": "ownHoist"
        });
        await press(await renderButton(<NoteLauncher launcherNote={launcherNote} />),
            "contextmenu");
        await vi.waitFor(() => expect(mocks.showLauncherContextMenu).toHaveBeenCalledOnce());
        const [ note, event, options ] = mocks.showLauncherContextMenu.mock.calls[0];
        expect(note).toBe(launcherNote);
        expect(event.defaultPrevented).toBe(true);
        expect(options.extraItems.map((item: { command?: string }) => item.command))
            .toContain("openNoteInNewTab");

        options.onCommand(undefined);
        expect(handleItem).not.toHaveBeenCalled();
        options.onCommand("openNoteInNewTab");
        expect(handleItem).toHaveBeenCalledExactlyOnceWith(
            "openNoteInNewTab", event, "targetNote", {}, "ownHoist");

        // Without a target, the menu holds only the commands of the launcher.
        vi.spyOn(toast, "showError").mockReturnValue(undefined);
        await press(await renderButton(<NoteLauncher launcherNote={
            buildNote({ title: "Broken", type: "launcher" })} />), "contextmenu");
        await vi.waitFor(() => expect(mocks.showLauncherContextMenu).toHaveBeenCalledTimes(2));
        const brokenOptions = mocks.showLauncherContextMenu.mock.calls[1][2];
        expect(brokenOptions.extraItems).toEqual([]);
        brokenOptions.onCommand("openNoteInNewTab");
        expect(handleItem).toHaveBeenCalledOnce();
    });

    it("run the script of a script launcher, or the one in its own content", async () => {
        const script = buildNote({ id: "launchedScript", title: "Script", type: "code" });
        const linked = buildNote({
            title: "Linked", type: "launcher", "~script": "launchedScript"
        });
        const own = buildNote({
            title: "Own", type: "launcher", "~script": "launchedScript",
            "#scriptInLauncherContent": ""
        });
        const runs = [ script, linked, own ].map((note) =>
            vi.spyOn(note, "executeScript").mockResolvedValue(undefined));
        const counts = () => runs.map((run) => run.mock.calls.length);

        await press(await renderButton(<ScriptLauncher launcherNote={linked} />), "click");
        await vi.waitFor(() => expect(counts()).toEqual([ 1, 0, 0 ]));
        await press(await renderButton(<ScriptLauncher launcherNote={own} />), "click");
        await vi.waitFor(() => expect(counts()).toEqual([ 1, 0, 1 ]));

        // Nothing runs once the script is gone.
        const orphan = buildNote({ title: "Orphan", type: "launcher" });
        const getTarget = vi.spyOn(orphan, "getRelationTarget");
        await press(await renderButton(<ScriptLauncher launcherNote={orphan} />), "click");
        await vi.waitFor(() => expect(getTarget).toHaveBeenCalledWith("script"));
        expect(await getTarget.mock.results[0].value).toBeFalsy();
        expect(counts()).toEqual([ 1, 0, 1 ]);

        // Also with its shortcut, while it is shown.
        const shortcut = buildNote({
            title: "Shortcut", type: "launcher", "~script": "launchedScript",
            "#keyboardShortcut": "F6"
        });
        await renderButton(<ScriptLauncher launcherNote={shortcut} />);
        await act(async () => {
            document.dispatchEvent(
                new KeyboardEvent("keydown", { key: "F6", code: "F6", bubbles: true }));
        });
        await vi.waitFor(() => expect(counts()).toEqual([ 2, 0, 1 ]));
    });

    it("open the day note of today, if there is one", async () => {
        const getTodayNote = vi.spyOn(dateNotes, "getTodayNote").mockResolvedValue(null);
        const button = await renderButton(<TodayLauncher launcherNote={
            buildNote({ title: "Today", type: "launcher" })} />);
        await press(button, "click");
        expect(openInSameTab).not.toHaveBeenCalled();
        getTodayNote.mockResolvedValue(buildNote({ id: "today", title: "Today" }));
        await press(button, "click");
        expect(openInSameTab).toHaveBeenCalledExactlyOnceWith("today", "hoist");
    });
});

describe("QuickSearchLauncherWidget", () => {
    it("loads the search field only for the horizontal launch bar, which shows it", async () => {
        const launcherNote = buildNote({ id: "_lbQuickSearch", title: "Quick search" });
        const container = document.createElement("div");
        document.body.append(container);
        const draw = (isHorizontalLayout: boolean) => act(() => render(
            <LaunchBarContext.Provider value={{ isHorizontalLayout }}>
                <QuickSearchLauncherWidget launcherNote={launcherNote} />
            </LaunchBarContext.Provider>, container));

        draw(false);
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        expect(mocks.quickSearchLoaded).toBe(false);

        draw(true);
        await vi.waitFor(() => expect(container.querySelector(".quick-search-stub")).not.toBeNull());
        expect(mocks.quickSearchLoaded).toBe(true);

        act(() => render(null, container));
        container.remove();
    });
});
