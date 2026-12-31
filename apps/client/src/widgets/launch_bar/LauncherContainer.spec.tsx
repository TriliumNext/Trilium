import { untracked } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component.js";
import type FNote from "../../entities/fnote.js";
import type { EntityChange } from "../../server_types.js";
import dateNotes from "../../services/date_notes.js";
import LoadResults from "../../services/load_results.js";
import options from "../../services/options.js";
import { buildNote } from "../../test/easy-froca.js";
import { TREE_CLIPBOARD_TYPE } from "../react/hooks/drag.js";
import { ParentComponent } from "../react/react_utils.js";
import { LaunchBarContext, useLaunchBarTitlePosition } from "./launch_bar_widgets.js";
import LauncherContainer, { useLauncherChildNotes } from "./LauncherContainer.js";

const h = vi.hoisted(() => ({
    isElectron: false, isMobile: false, isTablet: false, showLauncherContextMenu: vi.fn(), tabSwitcherLoaded: false, recordMeetingLoaded: false,
    dropTargetLoaded: false, customWidgetLoaded: false, ...gate()
}));

/** A promise the tab switcher's module waits on, so a case can see the bar before it loads. */
function gate() {
    let openTabSwitcherGate = () => {};
    const tabSwitcherGate = new Promise<void>((resolve) => { openTabSwitcherGate = resolve; });
    return { tabSwitcherGate, openTabSwitcherGate };
}

vi.mock("../../services/utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/utils")>(),
    isElectron: () => h.isElectron,
    isMobile: () => h.isMobile,
    isTablet: () => h.isTablet,
    hasDesktopLaunchBar: () => !h.isMobile || h.isTablet
}));
vi.mock("../../menus/launcher_button_context_menu", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../menus/launcher_button_context_menu")>(),
    showLauncherContextMenu: h.showLauncherContextMenu
}));
vi.mock("../mobile_widgets/TabSwitcher", async () => {
    h.tabSwitcherLoaded = true;
    await h.tabSwitcherGate;
    return {
        default: () => <span className="tab-switcher-stub" />,
        LaunchBarTabSwipe: () => <span className="tab-swipe-stub" />
    };
});
vi.mock("./RecordMeetingButton", () => {
    h.recordMeetingLoaded = true;
    return { default: () => <span className="record-meeting-button" /> };
});
vi.mock("./LauncherDropTarget", async (importOriginal) => {
    h.dropTargetLoaded = true;
    return await importOriginal<typeof import("./LauncherDropTarget")>();
});
vi.mock("./CustomWidget", () => {
    h.customWidgetLoaded = true;
    return { default: () => <span className="custom-widget-stub" /> };
});
vi.mock("./GenericButtons", async (importOriginal) => ({
    ...await importOriginal<typeof import("./GenericButtons")>(),
    CustomNoteLauncher: ({ launcherNote, getTargetNoteId, getOpenMode, parentNoteId }: {
        launcherNote: FNote,
        getTargetNoteId: (launcherNote: FNote) => unknown,
        getOpenMode?: (launcherNote: FNote) => unknown,
        parentNoteId?: string
    }) => (
        <span
            className="custom-note-launcher"
            // Untracked, as a missing target shows a toast: writing the list of toasts that this
            // render reads would render it again without end.
            data-target={`${untracked(() => getTargetNoteId(launcherNote))}`}
            data-open-mode={`${getOpenMode?.(launcherNote)}`}
            data-parent={`${parentNoteId}`}
        />
    )
}));

let container: HTMLDivElement;

afterEach(() => {
    act(() => render(null, container));
    container.remove();
});

function mountHook() {
    const host = new Component();
    let childNotes: FNote[] | undefined;

    function Harness() {
        childNotes = useLauncherChildNotes();
        return null;
    }

    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => render(<ParentComponent.Provider value={host}><Harness /></ParentComponent.Provider>, container));

    return { host, getChildNotes: () => childNotes };
}

// The hook resolves the root note, re-renders, then resolves the children — each async step
// needs its own act() round so the intermediate state commits and the next effect fires.
async function flush() {
    for (let i = 0; i < 3; i++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
    }
}

describe("useLauncherChildNotes", () => {
    it("swaps to fresh FNote refs on frocaReloaded (protected launcher titles decrypt after unlock)", async () => {
        // Locked protected session: the launcher note's title is the encrypted placeholder.
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "_lbTestLauncher", title: "[protected]", type: "launcher" } ]
        });

        const { host, getChildNotes } = mountHook();
        await flush();

        const staleNote = getChildNotes()?.[0];
        expect(staleNote?.title).toBe("[protected]");

        // Unlocking rebuilds froca from scratch: same noteIds, brand-new FNote instances,
        // now with decrypted titles. The old instances stay orphaned in the hook's state
        // unless frocaReloaded triggers a re-resolve.
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { id: "_lbTestLauncher", title: "My secret launcher", type: "launcher" } ]
        });

        await act(async () => { await host.handleEvent("frocaReloaded", {}); });
        await flush();

        const freshNote = getChildNotes()?.[0];
        expect(freshNote?.title).toBe("My secret launcher");
        expect(freshNote).not.toBe(staleNote);
    });
});

describe("LauncherContainer", () => {
    it("shows the meeting transcription launcher only in the desktop app", async () => {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ {
                title: "Transcribe meeting",
                type: "launcher",
                "#launcherType": "builtinWidget",
                "#builtinWidget": "recordMeeting"
            } ]
        });
        const mount = () => {
            container = document.createElement("div");
            document.body.appendChild(container);
            act(() => render(
                <ParentComponent.Provider value={new Component()}>
                    <LauncherContainer isHorizontalLayout={false} />
                </ParentComponent.Provider>, container));
        };

        mount();
        await flush();
        expect(container.querySelector("#launcher-container")).not.toBeNull();
        expect(container.querySelector(".record-meeting-button")).toBeNull();
        expect(h.recordMeetingLoaded).toBe(false);
        act(() => render(null, container));
        container.remove();

        // The button is hidden while transcription is off, so the desktop app loads it only once on.
        h.isElectron = true;
        options.set("transcriptionEnabled", "false");
        const getState = vi.fn(async () => ({ status: "idle", noteId: null, pendingSources: [] }));
        window.electronApi = { transcription: { getState } } as unknown as typeof window.electronApi;
        mount();
        await flush();
        expect(container.querySelector("#launcher-container")).not.toBeNull();
        expect(getState).toHaveBeenCalled();
        expect(h.recordMeetingLoaded).toBe(false);
        act(() => render(null, container));
        container.remove();

        // A recording outlives the switch, so a frontend reloaded during one shows its stop button.
        getState.mockResolvedValue({ status: "recording", noteId: null, pendingSources: [] });
        mount();
        await vi.waitFor(() => expect(container.querySelector(".record-meeting-button")).not.toBeNull());
        act(() => render(null, container));
        container.remove();
        delete window.electronApi;

        options.set("transcriptionEnabled", "true");
        mount();
        await vi.waitFor(() => expect(container.querySelector(".record-meeting-button")).not.toBeNull());
    });

    it("shows a note cloned into the bar as a launcher of itself, and takes drops", async () => {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [
                { id: "clonedNote", title: "Cloned note", "#bookmarkOpenMode": "newWindow" },
                { id: "widgetLauncher", title: "Widget", type: "launcher", "#launcherType": "customWidget" }
            ]
        });
        container = document.createElement("div");
        document.body.appendChild(container);
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <LauncherContainer isHorizontalLayout={false} />
            </ParentComponent.Provider>, container));
        await flush();

        const slot = container.querySelector(".launcher-slot[data-launcher-id='clonedNote']");
        const launcher = slot?.querySelector(".custom-note-launcher");
        expect(launcher?.getAttribute("data-target")).toBe("clonedNote");
        expect(launcher?.getAttribute("data-open-mode")).toBe("newWindow");
        // "Remove from launch bar" removes this placement, not a bookmark of the note.
        expect(launcher?.getAttribute("data-parent")).toBe("_lbVisibleLaunchers");

        // A custom widget loads with its launcher, and the drop target with the first drag.
        await vi.waitFor(() => expect(container.querySelector(".custom-widget-stub")).not.toBeNull());
        expect(h.customWidgetLoaded).toBe(true);
        expect(h.dropTargetLoaded).toBe(false);

        const bar = container.querySelector("#launcher-container");
        expect(bar).not.toBeNull();
        const dispatchDrag = (type: string) => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, "dataTransfer", {
                value: { types: [ TREE_CLIPBOARD_TYPE ] }
            });
            act(() => {
                bar?.dispatchEvent(event);
            });
        };
        dispatchDrag("dragenter");
        await vi.waitFor(() => {
            dispatchDrag("dragover");
            expect(document.body.querySelector(".launcher-drop-indicator")).not.toBeNull();
        });
        expect(h.dropTargetLoaded).toBe(true);
    });

    it("shows a cloned note with #bookmarkFolder as a folder of its children", async () => {
        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ {
                id: "clonedFolder",
                title: "Cloned folder",
                "#bookmarkFolder": "",
                children: [ { id: "child", title: "Child" } ]
            } ]
        });
        container = document.createElement("div");
        document.body.appendChild(container);
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <LauncherContainer isHorizontalLayout={false} />
            </ParentComponent.Provider>, container));
        await flush();

        const slot = container.querySelector(".launcher-slot[data-launcher-id='clonedFolder']");
        expect(slot?.querySelector(".custom-note-launcher")).toBeNull();
        const button = slot?.querySelector(".right-dropdown-button");
        expect(button).not.toBeNull();

        // "Remove from launch bar" removes this placement, not a bookmark of the note.
        act(() => {
            button?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        });
        await vi.waitFor(() => expect(h.showLauncherContextMenu).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ noteId: "clonedFolder" }),
            expect.anything(),
            { parentNoteId: "_lbVisibleLaunchers" }
        ));
    });

    it("loads the tab switcher only for a bar that shows it", async () => {
        const mount = (isHorizontalLayout: boolean) => {
            container = document.createElement("div");
            document.body.appendChild(container);
            act(() => render(
                <ParentComponent.Provider value={new Component()}>
                    <LauncherContainer isHorizontalLayout={isHorizontalLayout} />
                </ParentComponent.Provider>, container));
        };

        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ { title: "Spacer", type: "launcher", "#launcherType": "builtinWidget", "#builtinWidget": "spacer" } ]
        });
        mount(true);
        await flush();
        expect(container.querySelector(".spacer")).not.toBeNull();
        expect(h.tabSwitcherLoaded).toBe(false);
        act(() => render(null, container));
        container.remove();

        buildNote({
            id: "_lbVisibleLaunchers",
            title: "Visible Launchers",
            children: [ {
                id: "_lbTabSwitcher",
                title: "Tabs",
                type: "launcher",
                "#launcherType": "builtinWidget",
                "#builtinWidget": "mobileTabSwitcher"
            } ]
        });
        mount(true);
        await flush();
        expect(h.tabSwitcherLoaded).toBe(true);
        // Until it loads, a button of the same size holds its place, so the launchers do not move.
        const slot = container.querySelector(".launcher-slot[data-launcher-id='_lbTabSwitcher']");
        expect(slot?.querySelector("button.launcher-button.mobile-tab-switcher")).not.toBeNull();
        expect(slot?.querySelector(".tab-switcher-stub")).toBeNull();

        h.openTabSwitcherGate();
        await flush();
        expect(slot?.querySelector(".tab-switcher-stub")).not.toBeNull();
        expect(slot?.querySelector("button.mobile-tab-switcher")).toBeNull();
        expect(container.querySelector(".tab-swipe-stub")).not.toBeNull();
    });
});

describe("LauncherContainer launcher types", () => {
    afterEach(() => {
        window.glob.TRILIUM_SAFE_MODE = false;
        options.set("syncServerHost", "");
        vi.restoreAllMocks();
    });

    async function mountLaunchers(
        launchers: NonNullable<Parameters<typeof buildNote>[0]["children"]>,
        isHorizontalLayout = false
    ) {
        buildNote({ id: "_lbVisibleLaunchers", title: "Visible Launchers",
            children: launchers.map((launcher) => ({ type: "launcher", ...launcher })) });
        container = document.createElement("div");
        document.body.appendChild(container);
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <LauncherContainer isHorizontalLayout={isHorizontalLayout} />
            </ParentComponent.Provider>, container));
        await flush();
        return (id: string) => container.querySelector(`[data-launcher-id='${id}']`);
    }

    it("draws each built-in launcher, and warns about the unknown ones", async () => {
        const warn = vi.spyOn(console, "warn").mockReturnValue(undefined);
        const getTodayNote = vi.spyOn(dateNotes, "getTodayNote").mockResolvedValue(null);
        const triggerCommand = vi.spyOn(Component.prototype, "triggerCommand")
            .mockReturnValue(undefined);
        const executeScript = vi.spyOn(
            buildNote({ id: "scriptToRun", title: "Script", type: "code" }), "executeScript")
            .mockResolvedValue(undefined);
        options.set("syncServerHost", "https://example.com");
        buildNote({ id: "_lbBookmarks", title: "Bookmarks", children: [
            { id: "bookmarked", title: "Bookmarked" }
        ] });
        const builtin = (id: string, builtinWidget: string) => ({
            id, title: id, "#launcherType": "builtinWidget", "#builtinWidget": builtinWidget
        });
        const slot = await mountLaunchers([
            builtin("back", "backInHistoryButton"), builtin("forward", "forwardInHistoryButton"),
            builtin("session", "protectedSession"), builtin("scheme", "colorSchemeSwitcher"),
            builtin("marks", "bookmarks"), builtin("sync", "syncStatus"),
            builtin("days", "calendar"), builtin("today", "todayInJournal"),
            builtin("find", "quickSearch"),
            { ...builtin("gap", "spacer"), "#baseSize": "0", "#growthFactor": "7" },
            { ...builtin("defaultGap", "spacer") },
            { id: "note", title: "note", "#launcherType": "note", "~target": "targetNote" },
            {
                id: "script", title: "script", "#launcherType": "script", "~script": "scriptToRun"
            },
            { id: "cmd", title: "cmd", "#launcherType": "command", "#command": "showOptions" },
            builtin("newer", "fromNewerVersion"),
            { id: "odd", title: "odd", "#launcherType": "odd" }
        ]);
        const commandOf = (id: string) => {
            triggerCommand.mockClear();
            act(() => slot(id)?.querySelector("button")?.click());
            return triggerCommand.mock.lastCall?.[0];
        };
        expect([ "back", "forward", "cmd" ].map(commandOf))
            .toEqual([ "backInNoteHistory", "forwardInNoteHistory", "showOptions" ]);
        expect(commandOf("script")).toBeUndefined();
        await vi.waitFor(() => expect(executeScript).toHaveBeenCalledOnce());
        expect(slot("session")?.querySelector(".bx-shield-quarter, .bx-check-shield"))
            .not.toBeNull();
        expect(slot("scheme")?.querySelector(".color-scheme-switcher")).not.toBeNull();
        expect(slot("sync")?.querySelector(".sync-status")).not.toBeNull();
        expect(slot("note")?.querySelector(".custom-note-launcher")?.getAttribute("data-target"))
            .toBe("targetNote");
        expect(slot("marks")?.querySelector("[data-target=bookmarked]")).not.toBeNull();

        expect(slot("days")?.querySelector("button")).not.toBeNull();
        expect(getTodayNote).toHaveBeenCalled();
        expect(slot("today")?.querySelector(".custom-note-launcher")).not.toBeNull();
        // A vertical bar has no room for its field.
        expect(slot("find")?.childElementCount).toBe(1);

        const flexOf = (id: string) => {
            const { flexBasis, flexGrow } = slot(id)?.querySelector<HTMLElement>(".spacer")
                ?.style ?? {};
            return [ parseInt(flexBasis ?? "", 10), flexGrow ];
        };
        expect(flexOf("gap")).toEqual([ 0, "7" ]);
        expect(flexOf("defaultGap")).toEqual([ 40, "100" ]);

        for (const id of [ "newer", "odd" ]) {
            expect(slot(id)?.childElementCount).toBe(0);
            expect(warn.mock.calls.flat().some((text) => `${text}`.includes(id))).toBe(true);
        }
    });

    it("leaves custom widgets out in safe mode", async () => {
        window.glob.TRILIUM_SAFE_MODE = true;
        const custom = { id: "custom", title: "Custom", "#launcherType": "customWidget" };
        const inSafeMode = await mountLaunchers([ custom ]);
        expect(inSafeMode("custom")?.childElementCount).toBe(0);
        act(() => render(null, container));
        container.remove();

        window.glob.TRILIUM_SAFE_MODE = false;
        const slot = await mountLaunchers([ custom ]);
        await vi.waitFor(() =>
            expect(slot("custom")?.querySelector(".custom-widget-stub")).not.toBeNull());
    });

    it("scrolls a horizontal bar with the wheel, outside of its menus", async () => {
        const slot = await mountLaunchers([ {
            id: "gap", title: "gap", "#launcherType": "builtinWidget", "#builtinWidget": "spacer"
        } ], true);
        const bar = container.querySelector("#launcher-container");
        const wheel = (target: Element | null | undefined) => {
            const event = new WheelEvent("wheel",
                { deltaY: 30, bubbles: true, cancelable: true });
            target?.dispatchEvent(event);
            return [ event.defaultPrevented, bar?.scrollLeft ];
        };
        expect(wheel(slot("gap"))).toEqual([ true, 30 ]);
        const menu = document.createElement("div");
        menu.className = "dropdown-menu";
        slot("gap")?.append(menu);
        expect(wheel(menu)).toEqual([ false, 30 ]);
        menu.remove();
        act(() => render(null, container));
        container.remove();

        const inColumn = await mountLaunchers([ { id: "gap", title: "gap" } ]);
        const event = new WheelEvent("wheel", { deltaY: 30, bubbles: true, cancelable: true });
        inColumn("gap")?.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
    });

    it("shows a launcher added to the bar", async () => {
        const host = new Component();
        const root = buildNote({ id: "_lbVisibleLaunchers", title: "Visible", children: [
            { id: "first", title: "First", "#bookmarkOpenMode": "newTab" }
        ] });
        container = document.createElement("div");
        document.body.appendChild(container);
        act(() => render(
            <ParentComponent.Provider value={host}>
                <LauncherContainer isHorizontalLayout={false} />
            </ParentComponent.Provider>, container));
        await flush();
        const ids = () => [ ...container.querySelectorAll("[data-launcher-id]") ]
            .map((slot) => slot.getAttribute("data-launcher-id"));
        expect(ids()).toEqual([ "first" ]);

        const grown = buildNote({ id: "_lbVisibleLaunchers", title: "Visible", children: [
            { id: "first", title: "First" }, { id: "second", title: "Second" }
        ] });
        root.children = grown.children;
        root.childToBranch = grown.childToBranch;
        const change = async (parentNoteId: string) => {
            const loadResults = new LoadResults([ {
                entityName: "branches", entityId: "b",
                entity: { branchId: "b", noteId: "second", parentNoteId }
            } as unknown as EntityChange ]);
            loadResults.addBranch("b", "other");
            await act(async () => { await host.handleEvent("entitiesReloaded", { loadResults }); });
            await flush();
            return ids();
        };
        expect(await change("first")).toEqual([ "first" ]);
        expect(await change("_lbVisibleLaunchers")).toEqual([ "first", "second" ]);
    });
});

describe("LauncherContainer on a tablet", () => {
    afterEach(() => {
        h.isMobile = false;
        h.isTablet = false;
        options.set("aiEnabled", "false");
    });

    it("shows a phone the mobile launchers, without those marked desktop-only", async () => {
        h.isMobile = true;
        buildNote({ id: "_lbMobileVisibleLaunchers", title: "Mobile Visible Launchers", children: [
            { id: "_lbMobileSpacerStub", title: "Spacer", type: "launcher", "#launcherType": "builtinWidget", "#builtinWidget": "spacer" },
            { id: "_lbMobileJumpToStub", title: "Jump to", type: "launcher", "#launcherType": "command", "#command": "jumpToNote", "#desktopOnly": "" },
            {
                id: "_lbMobileBellStub", title: "Notifications", type: "launcher",
                "#launcherType": "builtinWidget", "#builtinWidget": "notifications"
            }
        ] });
        container = document.createElement("div");
        document.body.appendChild(container);
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <LauncherContainer isHorizontalLayout />
            </ParentComponent.Provider>, container));
        await flush();

        expect(container.querySelector(".launcher-slot[data-launcher-id='_lbMobileSpacerStub']")).not.toBeNull();
        expect(container.querySelector(".launcher-slot[data-launcher-id='_lbMobileJumpToStub']")).toBeNull();
        // A phone has no tab bar, so its bell is a launcher.
        const bell = "[data-launcher-id='_lbMobileBellStub'] .notification-bell-glyph";
        expect(container.querySelector(bell)).toBeInstanceOf(HTMLElement);
    });

    it("shows the AI chat launcher on desktop, where the right pane takes the chat", async () => {
        options.set("aiEnabled", "true");
        buildNote({ id: "_lbVisibleLaunchers", title: "Visible Launchers", children: [
            { id: "_lbDesktopChatStub", title: "Chat", type: "launcher", "#launcherType": "builtinWidget", "#builtinWidget": "sidebarChat" }
        ] });
        container = document.createElement("div");
        document.body.appendChild(container);
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <LauncherContainer isHorizontalLayout={false} />
            </ParentComponent.Provider>, container));
        await flush();

        const chatSlot = container.querySelector(".launcher-slot[data-launcher-id='_lbDesktopChatStub']");
        expect(chatSlot?.querySelector("button")).toBeInstanceOf(HTMLElement);
    });

    it("shows the desktop's launchers, those marked desktop-only among them, and leaves out the AI chat, with no tab switcher in either bar", async () => {
        h.isMobile = true;
        h.isTablet = true;
        options.set("aiEnabled", "true");
        buildNote({ id: "_lbMobileVisibleLaunchers", title: "Mobile Visible Launchers", children: [
            { id: "_lbMobileCalendarStub", title: "Calendar", type: "launcher", "#launcherType": "builtinWidget", "#builtinWidget": "spacer" }
        ] });
        buildNote({ id: "_lbVisibleLaunchers", title: "Visible Launchers", children: [
            { id: "_lbJumpToStub", title: "Jump to", type: "launcher", "#launcherType": "command", "#command": "jumpToNote", "#desktopOnly": "" },
            { id: "_lbSidebarChatStub", title: "Chat", type: "launcher", "#launcherType": "builtinWidget", "#builtinWidget": "sidebarChat" }
        ] });
        container = document.createElement("div");
        document.body.appendChild(container);
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <LauncherContainer isHorizontalLayout={false} />
            </ParentComponent.Provider>, container));
        await flush();

        // A tablet's tabs are in its tab bar.
        expect(container.querySelector("#launcher-container")?.firstElementChild?.classList.contains("launcher-slot")).toBe(true);
        expect(container.querySelector(".tab-switcher-stub, .mobile-tab-switcher")).toBeNull();
        expect(container.querySelector(".launcher-slot[data-launcher-id='_lbMobileCalendarStub']")).toBeNull();
        expect(container.querySelector(".launcher-slot[data-launcher-id='_lbJumpToStub'] button")).not.toBeNull();
        const chatSlot = container.querySelector(".launcher-slot[data-launcher-id='_lbSidebarChatStub']");
        expect(chatSlot).not.toBeNull();
        expect(chatSlot?.childElementCount).toBe(0);

        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <LauncherContainer isHorizontalLayout />
            </ParentComponent.Provider>, container));
        await flush();
        // The bottom bar of a tablet in portrait stands under a tab bar too, but takes a swipe between tabs.
        expect(container.querySelector(".tab-switcher-stub, .mobile-tab-switcher")).toBeNull();
        expect(container.querySelector(".tab-swipe-stub")).not.toBeNull();
    });
});

describe("useLaunchBarTitlePosition", () => {
    afterEach(() => { h.isMobile = false; });

    it("opens beside a vertical bar, below a desktop's horizontal one and above a phone's", () => {
        const positions: string[] = [];
        function Probe() {
            positions.push(useLaunchBarTitlePosition());
            return null;
        }
        container = document.createElement("div");
        document.body.appendChild(container);
        for (const [ isMobile, isHorizontalLayout ] of [ [ false, false ], [ false, true ], [ true, false ], [ true, true ] ]) {
            h.isMobile = isMobile;
            act(() => render(
                <LaunchBarContext.Provider value={{ isHorizontalLayout }}><Probe /></LaunchBarContext.Provider>,
                container));
            act(() => render(null, container));
        }
        expect(positions).toEqual([ "right", "bottom", "right", "top" ]);
    });
});
