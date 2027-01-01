import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context";
import type NoteContext from "../components/note_context";
import type TabManager from "../components/tab_manager";
import type { MenuItem } from "../menus/context_menu";
import LoadResults from "../services/load_results";
import type { EntityChange } from "../server_types";
import { buildNote } from "../test/easy-froca";
import { getTooltipInstance } from "./react/hooks/tooltip";
import TabRowWidget from "./tab_row";

type DragHandler = (...args: unknown[]) => void;

/** Stands in for Draggabilly, which needs a layout; the drag events come from the tests. */
const drag = vi.hoisted(() => {
    class FakeDraggabilly {
        static live = new Map<Element, FakeDraggabilly>();
        handlers = new Map<string, DragHandler>();
        isDragging = false;
        dragEnd = vi.fn();
        positionDrag = () => {};
        constructor(public element: HTMLElement) {
            FakeDraggabilly.live.set(element, this);
        }
        on(name: string, handler: DragHandler) {
            this.handlers.set(name, handler);
        }
        destroy() {
            if (FakeDraggabilly.live.get(this.element) === this) {
                FakeDraggabilly.live.delete(this.element);
            }
        }
    }
    return { FakeDraggabilly };
});
const menu = vi.hoisted(() => ({ show: vi.fn(), searchForNotes: vi.fn(), recent: vi.fn() }));

vi.mock("draggabilly", () => ({ default: drag.FakeDraggabilly }));
vi.mock("../menus/context_menu", () => ({ default: { show: menu.show } }));
vi.mock("../services/search", () => ({ default: { searchForNotes: menu.searchForNotes } }));
vi.mock("../menus/recent_changes_menu_items", () => ({ getRecentChangesMenuItems: menu.recent }));
vi.mock("../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/i18n")>()),
    t: (key: string) => key
}));

interface FakeContext {
    ntxId: string;
    mainNtxId: string | null;
    note: ReturnType<typeof buildNote> | null;
    noteId?: string;
    hoistedNoteId: string;
    pinned: boolean;
    lastActiveNtxId?: string;
}

const originalTabManager = appContext.tabManager;
/** Every pane, in the order of the tab manager. */
let contexts: FakeContext[];
let activeNtxId: string | null;
let widget: TabRowWidget;
const openContextWithNote = vi.fn();
const removeNoteContext = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    contexts = [];
    activeNtxId = null;
    const getMainNoteContexts = () => contexts.filter(({ mainNtxId }) => !mainNtxId);
    appContext.tabManager = {
        tabsRestored: true,
        recentlyClosedTabs: [],
        get noteContexts() { return contexts; },
        getMainNoteContexts,
        getNoteContextById: (id: string) => contexts.find(({ ntxId }) => ntxId === id),
        getActiveContext: () => contexts.find(({ ntxId }) => ntxId === activeNtxId) ?? null,
        getActiveMainContext: () => contexts.find(({ ntxId }) => ntxId === activeNtxId) ?? null,
        openContextWithNote,
        removeNoteContext
    } as unknown as TabManager;
    widget = new TabRowWidget();
    document.body.append(widget.render()[0]);
});

afterEach(() => {
    for (const { ntxId } of contexts) widget.removeTab(ntxId);
    appContext.tabManager = originalTabManager;
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the tabs of the row", () => {
    it("have one title for all the splits, with the focused one emphasized", async () => {
        open("one", { title: "One <1>" });
        open("two", { title: "Two", type: "canvas" }, { mainNtxId: "one" });
        open("three", null);
        activeNtxId = "one";
        await widget.tabsRestoredEvent();
        expect(ids()).toEqual([ "one", "three" ]);
        expect(titleOf("one")).toBe("One <1> • Two");
        expect(focusedTitleOf("one")).toBe("One <1>");
        expect(tab("one").getAttribute("data-tab-title"))
            .toBe("<strong>One &lt;1&gt;</strong> • Two");
        expect(titleOf("three")).toBe("tab_row.new_tab");

        // The tab remembers the split that had the focus last, while that split is open.
        contextOf("one").lastActiveNtxId = "two";
        widget.refreshTab("one");
        await vi.waitFor(() => expect(focusedTitleOf("one")).toBe("Two"));
        await vi.waitFor(() =>
            expect(tab("one").classList.contains("type-canvas")).toBe(true));
        close("two");
        await vi.waitFor(() => expect(titleOf("one")).toBe("One <1>"));
        await vi.waitFor(() =>
            expect(tab("one").classList.contains("type-text")).toBe(true));
        expect(tab("one").classList.contains("type-canvas")).toBe(false);
        expect(focusedTitleOf("one")).toBe("One <1>");
        expect(tab("one").getAttribute("data-tab-title")).toBe("One &lt;1&gt;");
    });

    it("take the classes and the colors of their note and workspace", async () => {
        buildNote({
            id: "workspace", title: "Workspace", "#workspace": "", "#iconClass": "bx bx-star",
            "#workspaceIconClass": "bx bx-cube", "#workspaceTabBackgroundColor": "rebeccapurple"
        });
        buildNote({ id: "folder", title: "Folder", "#iconClass": "bx bx-folder" });
        open("one", { title: "One", type: "code", mime: "text/css", "#cssClass": "mine" },
            { hoistedNoteId: "workspace" });
        open("plain", { title: "Plain" }, { hoistedNoteId: "missing" });
        open("hoisted", { title: "Hoisted" }, { hoistedNoteId: "folder" });
        tab("plain").classList.add("type-canvas");
        await widget.tabsRestoredEvent();

        const wrapper = (ntxId: string) =>
            tab(ntxId).querySelector<HTMLElement>(".note-tab-wrapper")?.style
                .getPropertyValue("--workspace-tab-background-color");
        expect([ ...tab("one").classList ])
            .toEqual([ "note-tab", "mine", "type-code", "mime-text-css" ]);
        expect(iconOf("one").className).toBe("note-tab-icon tn-icon bx bx-star");
        // Only a workspace marks its tabs with its icon.
        expect(iconOf("hoisted").className).toBe("note-tab-icon");
        expect(wrapper("one")).toBe("rebeccapurple");
        expect(tab("plain").classList.contains("type-canvas")).toBe(false);
        expect(tab("plain").classList.contains("type-text")).toBe(true);
        expect(wrapper("plain")).toBe("");

        contextOf("one").hoistedNoteId = "missing";
        widget.hoistedNoteChangedEvent({ ntxId: "one", noteId: "missing" });
        await vi.waitFor(() => expect(wrapper("one")).toBe(""));
    });

    it("show the icon of the note where the theme asks for it", async () => {
        document.documentElement.style.setProperty("--tab-note-icons", "true");
        try {
            const themed = new TabRowWidget();
            document.body.append(themed.render()[0]);
            const context = addContext("themed", { title: "T", "#iconClass": "bx bx-cube" });
            themed.addTab("themed");
            await themed.tabsRestoredEvent();
            expect(context.note?.getIcon()).toContain("bx-cube");
            expect(themed.$widget.find(".note-tab-icon").hasClass("bx-cube")).toBe(true);
            // It replaces the icon of the workspace.
            buildNote({
                id: "workspace", title: "W", "#workspace": "", "#iconClass": "bx bx-star",
                "#workspaceTabBackgroundColor": "rebeccapurple"
            });
            context.hoistedNoteId = "workspace";
            themed.refreshTab("themed");
            await vi.waitFor(() => expect(themed.$widget.find(".note-tab-wrapper")[0].style
                .getPropertyValue("--workspace-tab-background-color")).toBe("rebeccapurple"));
            expect(themed.$widget.find(".note-tab-icon").hasClass("bx-cube")).toBe(true);
            expect(themed.$widget.find(".note-tab-icon").hasClass("bx-star")).toBe(false);
            themed.removeTab("themed");
        } finally {
            document.documentElement.style.removeProperty("--tab-note-icons");
        }
    });

    it("keep the newest title and icon when an older update finishes last", async () => {
        buildNote({ id: "before", title: "Before", "#workspace": "", "#iconClass": "bx bx-star" });
        buildNote({ id: "after", title: "After", "#workspace": "", "#iconClass": "bx bx-cube" });
        open("one", { title: "Old" }, { hoistedNoteId: "before" });
        const context = contextOf("one") as unknown as NoteContext;
        let finishOld = (_title: string) => {};
        const getTitle = vi.spyOn(context, "getNavigationTitle").mockReturnValueOnce(
            new Promise<string>((resolve) => { finishOld = resolve; }));
        const old = widget.updateTab(widget.getTabById("one"), context);
        getTitle.mockResolvedValue("New");
        contextOf("one").hoistedNoteId = "after";
        await widget.updateTab(widget.getTabById("one"), context);
        expect(titleOf("one")).toBe("New");
        finishOld("Old");
        await old;
        expect(titleOf("one")).toBe("New");
        expect(iconOf("one").className).toBe("note-tab-icon tn-icon bx bx-cube");
    });

    it("mark a pinned tab, in its tooltip too", async () => {
        open("pinned", { title: "Pinned" }, { pinned: true });
        open("plain", { title: "Plain" });
        await widget.tabsRestoredEvent();
        expect([ "pinned", "plain" ].map((id) => tab(id).hasAttribute("pinned")))
            .toEqual([ true, false ]);
        expect(tab("pinned").getAttribute("data-tab-title")).toContain("tab_row.pinned_prefix");
        expect(tab("plain").getAttribute("data-tab-title")).toBe("Plain");
    });

    it("follow a new order of the splits behind the main one", async () => {
        open("one", { title: "One" });
        open("two", { title: "Two" }, { mainNtxId: "one" });
        open("three", { title: "Three" }, { mainNtxId: "one" });
        await widget.tabsRestoredEvent();
        expect(titleOf("one")).toBe("One • Two • Three");
        contexts.reverse();
        contexts.unshift(...contexts.splice(2, 1));
        widget.noteContextReorderEvent({
            ntxIdsInOrder: [ "one", "three", "two" ], oldMainNtxId: "one", newMainNtxId: "one"
        });
        await vi.waitFor(() => expect(titleOf("one")).toBe("One • Three • Two"));
        expect(ids()).toEqual([ "one" ]);
    });

    it("mark the tab of the focused split as the active one", () => {
        open("one", { title: "One" });
        open("two", { title: "Two" });
        open("split", { title: "Split" }, { mainNtxId: "one" });
        const activeIds = () => ids().filter((ntxId) => tab(ntxId).hasAttribute("active"));

        widget.activeContextChangedEvent();
        expect(activeIds()).toEqual([]);
        activeNtxId = "two";
        widget.activeContextChangedEvent();
        expect(activeIds()).toEqual([ "two" ]);
        activeNtxId = "split";
        // The title of the tab that is left emphasizes its split no longer.
        const refreshTab = vi.spyOn(widget, "refreshTab");
        widget.activeContextChangedEvent();
        expect(activeIds()).toEqual([ "one" ]);
        expect(refreshTab.mock.calls).toEqual([ [ "two" ], [ "one" ] ]);
    });

    it("follow a note that changes in one of the splits", async () => {
        open("one", { title: "One" });
        open("split", { id: "splitNote", title: "Split" }, { mainNtxId: "one" });
        open("two", { title: "Two" });
        open("empty", null);
        await widget.tabsRestoredEvent();
        const refreshTab = vi.spyOn(widget, "refreshTab");

        const renamed = new LoadResults([]);
        for (const { note } of contexts.slice(0, 2)) {
            if (note) {
                note.title = `New ${note.title}`;
                renamed.addNote(note.noteId, "other");
            }
        }
        await widget.entitiesReloadedEvent({ loadResults: renamed });
        await vi.waitFor(() => expect(titleOf("one")).toBe("New One • New Split"));
        expect(refreshTab.mock.calls).toEqual([ [ "one" ] ]);

        // Of the attributes, only those that show in a tab count.
        refreshTab.mockClear();
        const labelChange = (name: string) => {
            const loadResults = new LoadResults([ {
                entityName: "attributes", entityId: "attr",
                entity: { attributeId: "attr", type: "label", name, noteId: "splitNote" }
            } as unknown as EntityChange ]);
            loadResults.addAttribute("attr", "other");
            return widget.entitiesReloadedEvent({ loadResults });
        };
        await labelChange("unrelated");
        expect(refreshTab).not.toHaveBeenCalled();
        for (const name of [
            "workspace", "iconClass", "workspaceIconClass", "workspaceTabBackgroundColor"
        ]) {
            refreshTab.mockClear();
            await labelChange(name);
            expect(refreshTab.mock.calls, name).toEqual([ [ "one" ] ]);
        }
    });

    it("show the note the user switched to, also in a split", async () => {
        open("one", { title: "One" });
        open("split", { title: "Split" }, { mainNtxId: "one" });
        await widget.tabsRestoredEvent();
        const switchTo = (ntxId: string, title: string) => {
            const context = contextOf(ntxId);
            context.note = buildNote({ title });
            return {
                noteContext: context as unknown as NoteContext, notePath: context.note.noteId
            };
        };
        widget.noteSwitchedEvent(switchTo("one", "First"));
        await vi.waitFor(() => expect(titleOf("one")).toBe("First • Split"));

        activeNtxId = "split";
        widget.noteSwitchedAndActivatedEvent(switchTo("split", "Second"));
        await vi.waitFor(() => expect(titleOf("one")).toBe("First • Second"));
        expect(tab("one").hasAttribute("active")).toBe(true);

        // A reload of froca can bring the titles of protected notes.
        contextOf("one").note = buildNote({ title: "Unlocked" });
        widget.frocaReloadedEvent();
        await vi.waitFor(() => expect(titleOf("one")).toBe("Unlocked • Second"));
    });
});

describe("the order of the tabs", () => {
    beforeEach(() => {
        for (const ntxId of [ "one", "two", "three" ]) open(ntxId, { title: ntxId });
    });

    it("places a tab opened between others", () => {
        const between = addContext("between", { title: "Between" });
        contexts.splice(1, 0, ...contexts.splice(contexts.indexOf(between), 1));
        widget.newNoteContextCreatedEvent({ noteContext: between as unknown as NoteContext });
        expect(ids()).toEqual([ "one", "between", "two", "three" ]);
    });

    it("follows the model when tabs are reordered or pinned", () => {
        contexts.reverse();
        widget.tabsReorderedEvent();
        expect(ids()).toEqual([ "three", "two", "one" ]);

        contexts.unshift(...contexts.splice(1, 1));
        widget.tabPinStateChangedEvent({ ntxId: "two", pinned: true });
        expect(ids()).toEqual([ "two", "three", "one" ]);
        expect(tab("two").hasAttribute("pinned")).toBe(true);
        widget.tabPinStateChangedEvent({ ntxId: "two", pinned: false });
        expect(tab("two").hasAttribute("pinned")).toBe(false);

        contexts.reverse();
        widget.tabPinStateChangedEvent({ ntxId: "gone", pinned: true });
        expect(ids()).toEqual([ "two", "three", "one" ]);
    });

    it("puts a reopened tab back in its position", () => {
        widget.contextsReopenedEvent({ mainNtxId: "three", tabPosition: 0 });
        expect(ids()).toEqual([ "three", "one", "two" ]);
        widget.contextsReopenedEvent({ mainNtxId: "two", tabPosition: -1 });
        widget.contextsReopenedEvent({ mainNtxId: null, tabPosition: 0 });
        expect(ids()).toEqual([ "three", "one", "two" ]);
    });

    it("hands the tab over to the split that became the main one", async () => {
        open("split", { title: "Split" }, { mainNtxId: "one" });
        contexts = contexts.filter(({ ntxId }) => ntxId !== "one");
        contextOf("split").mainNtxId = null;
        widget.noteContextReorderEvent({
            oldMainNtxId: "one", newMainNtxId: "split", ntxIdsInOrder: []
        });
        expect(ids()).toEqual([ "split", "two", "three" ]);
        await vi.waitFor(() => expect(titleOf("split")).toBe("Split"));
    });

    it("drops a closed tab with its tooltips", () => {
        const owners = [ ...tab("two")
            .querySelectorAll<HTMLElement>(".note-tab-drag-handle, .note-tab-close") ];
        const tooltips = () => owners.filter((owner) => getTooltipInstance(owner)).length;
        expect(tooltips()).toBe(2);
        widget.noteContextRemovedEvent({ ntxIds: [ "two", "unknown" ] });
        expect(ids()).toEqual([ "one", "three" ]);
        expect(tooltips()).toBe(0);
        contexts.splice(1, 1);
    });
});

describe("closing a tab", () => {
    beforeEach(() => {
        open("one", { title: "One" });
        open("two", { title: "Two" });
    });

    it("works with the close button and the middle mouse button", () => {
        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        tab("two").querySelector<HTMLElement>(".note-tab-close")?.click();
        const [ [ command, data ] ] = triggerCommand.mock.calls as unknown as
            [ string, { $el: JQuery<HTMLElement> } ][];
        expect(command).toBe("closeActiveTab");
        widget.closeActiveTabCommand(data as Parameters<typeof widget.closeActiveTabCommand>[0]);
        expect(removeNoteContext).toHaveBeenLastCalledWith("two");

        const press = (button: number) => {
            const event = new MouseEvent("mousedown", { bubbles: true, button });
            // happy-dom does not derive the legacy `which` from `button`.
            Object.defineProperty(event, "which", { value: button + 1 });
            tab("one").dispatchEvent(event);
        };
        press(0);
        expect(removeNoteContext).toHaveBeenCalledTimes(1);
        press(1);
        expect(removeNoteContext).toHaveBeenLastCalledWith("one");
    });
});

describe("the menus", () => {
    /** The items of the shown menu by their command. */
    function shownItems() {
        const { items } = menu.show.mock.calls[0][0] as { items: MenuItem<string>[] };
        return Object.fromEntries(items.flatMap((item) =>
            "command" in item && item.command ? [ [ item.command, item.enabled ] ] : []));
    }

    async function rightClick(ntxId: string) {
        menu.show.mockClear();
        tab(ntxId).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
        await vi.waitFor(() => expect(menu.show).toHaveBeenCalledOnce());
    }

    it("offer for a tab what its state allows, and run it on that tab", async () => {
        open("pinned", { title: "Pinned" }, { pinned: true });
        open("empty", null);

        await rightClick("pinned");
        expect(shownItems()).toMatchObject({
            unpinTab: undefined, closeTab: false, moveTabToNewWindow: false,
            closeOtherTabs: true, closeRightTabs: true, reopenLastTab: false
        });
        expect(shownItems()).not.toHaveProperty("pinTab");

        (appContext.tabManager.recentlyClosedTabs as unknown[]).push({});
        await rightClick("empty");
        expect(shownItems()).toMatchObject({
            pinTab: false, closeTab: true, moveTabToNewWindow: true,
            closeRightTabs: false, reopenLastTab: true
        });
        expect(shownItems()).not.toHaveProperty("unpinTab");

        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        const { selectMenuItemHandler } = menu.show.mock.calls[0][0];
        selectMenuItemHandler({});
        expect(triggerCommand).not.toHaveBeenCalled();
        selectMenuItemHandler({ command: "closeRightTabs" });
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("closeRightTabs",
            { ntxId: "empty" });

        contexts = contexts.filter(({ ntxId }) => ntxId === "empty");
        await rightClick("empty");
        expect(shownItems()).toMatchObject({ closeOtherTabs: false });
    });

    it("of the new tab button open a workspace hoisted, and list the recent changes", async () => {
        const recent = { title: "Recent", command: "showRecentChanges" };
        menu.recent.mockResolvedValue([ recent ]);
        menu.searchForNotes.mockResolvedValue([ buildNote({
            id: "ws", title: "<R&D>", "#iconClass": "bx bx-star",
            "#workspaceIconClass": "bx bx-cube", "#workspaceTabBackgroundColor": "#ff0000"
        }), buildNote({ id: "ws2", title: "Second", "#iconClass": "bx bx-cube" }) ]);
        await widget.showNewTabContextMenu(4, 5);

        const { x, y, items, selectMenuItemHandler } = menu.show.mock.calls[0][0];
        expect([ x, y ]).toEqual([ 4, 5 ]);
        expect(items).toHaveLength(5);
        expect(items[1].kind).toBe("separator");
        expect(items[2]).toMatchObject({ title: "&lt;R&amp;D&gt;", uiIcon: "tn-icon bx bx-star" });
        expect(items[2].iconColorClass).toBeTruthy();
        expect(items[3].uiIcon).toContain("bx-cube");
        expect(items[3].iconColorClass).toBeUndefined();
        expect(items[4]).toBe(recent);
        items[2].handler();
        expect(openContextWithNote).toHaveBeenCalledExactlyOnceWith("ws",
            { activate: true, hoistedNoteId: "ws" });

        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        // A workspace has a handler in place of a command.
        selectMenuItemHandler({});
        expect(triggerCommand).not.toHaveBeenCalled();
        selectMenuItemHandler({ command: "openNewTab" });
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("openNewTab");
    });
});

describe("the width of the tabs", () => {
    it("shares the row between the tabs, within the limits of a tab", () => {
        setRowWidth(1050);
        for (const ntxId of [ "one", "two", "three" ]) open(ntxId, null);
        const widths = () => ids().map((ntxId) => tab(ntxId).style.width);
        expect(widths()).toEqual([ "240px", "240px", "240px" ]);
        expect(scrollButtonsShown()).toBe(false);

        // 552 px less the 50 px kept free, less two margins of 5 px, is 492 px for three tabs.
        setRowWidth(553);
        widget.layoutTabs();
        expect(widths()).toEqual([ "165px", "164px", "164px" ]);
        expect(scrollButtonsShown()).toBe(false);

        setRowWidth(200);
        widget.layoutTabs();
        expect(widths()).toEqual([ "100px", "100px", "100px" ]);
        expect(scrollButtonsShown()).toBe(true);
    });

    it("places the tabs from the end of the row in a right-to-left layout", () => {
        setRowWidth(1050);
        const positions = () => [ ...(widget.$widget[0].innerHTML
            .matchAll(/nth-child\((\d)\) \{ transform: translate3d\((\d+)px/g)) ]
            .map(([ , , position ]) => Number(position));
        for (const ntxId of [ "one", "two", "three" ]) open(ntxId, null);
        expect(positions()).toEqual([ 0, 245, 490 ]);
        const { isRtl } = window.glob;
        window.glob.isRtl = true;
        try {
            widget.layoutTabs();
            expect(positions()).toEqual([ 490, 245, 0 ]);
        } finally {
            window.glob.isRtl = isRtl;
        }
    });

    it("scrolls with the buttons, and disables the one at the end", () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        const scroller = widget.$widget.find(".tab-row-widget-scrolling-container")[0];
        const scrollBy = vi.spyOn(scroller, "scrollBy").mockReturnValue(undefined);
        const [ left ] = widget.$widget.find(".tab-scroll-button-left");
        const [ right ] = widget.$widget.find(".tab-scroll-button-right");
        left.click();
        right.click();
        expect(scrollBy.mock.calls.map(([ options ]) => (options as ScrollToOptions).left))
            .toEqual([ -210, 210 ]);

        vi.spyOn(scroller, "scrollWidth", "get").mockReturnValue(500);
        vi.spyOn(scroller, "clientWidth", "get").mockReturnValue(200);
        const scrollLeft = vi.spyOn(scroller, "scrollLeft", "get");
        const disabledAt = (position: number) => {
            scrollLeft.mockReturnValue(position);
            scroller.dispatchEvent(new Event("scroll"));
            vi.advanceTimersByTime(100);
            return [ left, right ].map((button) => button.classList.contains("disabled"));
        };
        expect(disabledAt(0)).toEqual([ true, false ]);
        expect(disabledAt(150)).toEqual([ false, false ]);
        expect(disabledAt(300)).toEqual([ false, true ]);
    });

    function setRowWidth(width: number) {
        widget.$widget.width = (() => width) as unknown as typeof widget.$widget.width;
    }

    function scrollButtonsShown() {
        const displays = widget.$widget.find(".tab-scroll-button-left, .tab-scroll-button-right")
            .toArray().map((button) => button.style.display);
        expect(new Set(displays).size).toBe(1);
        return displays[0] === "flex";
    }
});

describe("dragging a tab", () => {
    /** Tabs of 100 px with margins of 5 px, in a visible area from x = 0 to x = 420. */
    beforeEach(() => {
        for (const ntxId of [ "one", "two", "three", "four" ]) open(ntxId, null);
        const [ container ] = widget.$widget.find(".tab-row-widget-container");
        vi.spyOn(container, "offsetWidth", "get").mockReturnValue(415);
        const [ scroller ] = widget.$widget.find(".tab-row-widget-scrolling-container");
        vi.spyOn(scroller, "getBoundingClientRect")
            .mockReturnValue({ left: 0, right: 420 } as DOMRect);
        for (const ntxId of ids()) {
            vi.spyOn(tab(ntxId), "offsetWidth", "get").mockReturnValue(100);
        }
    });

    function emit(ntxId: string, name: string, ...args: unknown[]) {
        const handler = drag.FakeDraggabilly.live.get(tab(ntxId))?.handlers.get(name);
        if (!handler) throw new Error(`The tab ${ntxId} does not handle ${name}.`);
        handler({}, ...args);
    }

    const start = (ntxId: string) => emit(ntxId, "dragStart", { clientX: 0, clientY: 0 });
    const move = (ntxId: string, x: number, y = 0, pageX = 200) =>
        emit(ntxId, "dragMove", { pageX, screenX: 0, screenY: 0 }, { x, y });

    it("moves it to the closest position, and reports the new order", () => {
        const triggerEvent = vi.spyOn(widget, "triggerEvent").mockReturnValue(undefined);
        start("one");
        expect(tab("one").classList.contains("note-tab-is-dragging")).toBe(true);
        move("one", 40);
        expect(triggerEvent).not.toHaveBeenCalled();
        expect(tab("one").style.transform).toBe("translate3d(40px, 0, 0)");

        move("one", 60);
        expect(triggerEvent).toHaveBeenLastCalledWith("tabReorder",
            { ntxIdsInOrder: [ "two", "one", "three", "four" ] });
        // The tab cannot leave the row.
        move("one", 2000);
        expect(tab("one").style.transform).toBe("translate3d(315px, 0, 0)");
        expect(ids()).toEqual([ "two", "three", "four", "one" ]);
        move("one", -2000);
        expect(tab("one").style.transform).toBe("translate3d(0px, 0, 0)");
        expect(triggerEvent).toHaveBeenLastCalledWith("tabReorder",
            { ntxIdsInOrder: [ "one", "two", "three", "four" ] });
    });

    it("keeps pinned tabs before the others", () => {
        tab("one").setAttribute("pinned", "");
        tab("two").setAttribute("pinned", "");
        start("one");
        move("one", 2000);
        expect(ids()).toEqual([ "two", "one", "three", "four" ]);
        start("four");
        move("four", -2000);
        expect(ids()).toEqual([ "two", "one", "four", "three" ]);
    });

    it("scrolls the row at its edges", () => {
        const [ scroller ] = widget.$widget.find(".tab-row-widget-scrolling-container");
        const scrollBy = vi.spyOn(scroller, "scrollBy").mockReturnValue(undefined);
        start("one");
        move("one", 10, 0, 200);
        expect(scrollBy).not.toHaveBeenCalled();
        move("one", 10, 0, 430);
        move("one", 10, 0, -5);
        expect(scrollBy.mock.calls.map(([ options ]) => (options as ScrollToOptions).left))
            .toEqual([ 105, -105 ]);
    });

    it("tears off a tab that is not pinned into a window under the pointer", () => {
        const triggerCommand = vi.spyOn(widget, "triggerCommand").mockReturnValue(undefined);
        vi.stubGlobal("outerWidth", 1016);
        vi.stubGlobal("innerWidth", 1000);
        vi.stubGlobal("outerHeight", 838);
        vi.stubGlobal("innerHeight", 800);
        const [ container ] = widget.$widget.find(".tab-row-widget-container");
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue({ left: 50 } as DOMRect);
        vi.spyOn(tab("two"), "getBoundingClientRect")
            .mockReturnValue({ left: 155, top: 4 } as DOMRect);
        try {
            tab("one").setAttribute("pinned", "");
            start("one");
            move("one", 0, 101);
            // Grabbed 20 px from its left edge and 10 px from its top.
            emit("two", "dragStart", { clientX: 175, clientY: 14 });
            move("two", 0, 100);
            expect(triggerCommand).not.toHaveBeenCalled();
            emit("two", "dragMove", { pageX: 200, screenX: 600, screenY: 500 }, { x: 0, y: 101 });
            // The window frame is 8 px wide at the left and 30 px high at the top.
            expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("moveTabToNewWindow", {
                ntxId: "two",
                windowPosition: { x: 600 - 8 - 50 - 20, y: 500 - 30 - 4 - 10 }
            });
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("turns the tooltips off, and settles the tab once it is dropped", () => {
        const frames: FrameRequestCallback[] = [];
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
            frames.push(callback));
        const tooltip = getTooltipInstance(
            tab("two").querySelector(".note-tab-drag-handle") as HTMLElement);
        if (!tooltip) throw new Error("The tab has no tooltip.");
        const [ enable, disable ] = [ vi.spyOn(tooltip, "enable"), vi.spyOn(tooltip, "disable") ];
        const isSorting = () => widget.$widget.hasClass("tab-row-widget-is-sorting");

        start("one");
        expect(disable).toHaveBeenCalledOnce();
        expect(enable).not.toHaveBeenCalled();
        expect(isSorting()).toBe(true);

        const el = tab("one");
        el.style.left = "500px";
        emit("one", "dragEnd");
        expect(enable).toHaveBeenCalledOnce();
        frames.shift()?.(0);
        expect([ el.style.left, el.style.transform ]).toEqual([ "0", "translate3d(315px, 0, 0)" ]
            .map((value, i) => (i === 0 ? expect.stringMatching(/^0(px)?$/) : value)));
        frames.shift()?.(0);
        expect(isSorting()).toBe(false);
        expect(el.classList.contains("note-tab-is-dragging")).toBe(false);
        frames.shift()?.(0);
        expect(el.style.transform).toBe("");
        expect(frames).toHaveLength(0);
    });

    it("ends the drag when the tabs change under it", () => {
        start("one");
        const dragged = drag.FakeDraggabilly.live.get(tab("one"));
        close("three");
        expect(dragged?.dragEnd).toHaveBeenCalledOnce();
        expect(tab("one").classList.contains("note-tab-is-dragging")).toBe(false);
        expect(widget.$widget.hasClass("tab-row-widget-is-sorting")).toBe(false);
        // The tab can be dragged again.
        expect(drag.FakeDraggabilly.live.get(tab("one"))).not.toBe(dragged);
        expect(drag.FakeDraggabilly.live.has(tab("one"))).toBe(true);
    });
});

/** Adds a pane to the tab manager, without telling the row. */
function addContext(
    ntxId: string, noteDef: Parameters<typeof buildNote>[0] | null,
    options: Partial<FakeContext> = {}
) {
    const note = noteDef && buildNote(noteDef);
    const context = {
        ntxId, mainNtxId: null, note, hoistedNoteId: "root", pinned: false,
        get noteId() { return this.note?.noteId; },
        isEmpty() { return !this.note; },
        async getNavigationTitle() { return this.note?.title ?? null; },
        getMainContext() { return contexts.find((ctx) => ctx.ntxId === this.mainNtxId) ?? this; },
        getSubContexts() {
            return contexts.filter((ctx) => ctx === this || ctx.mainNtxId === this.ntxId);
        },
        ...options
    } as FakeContext;
    contexts.push(context);
    return context;
}

/** Opens a pane as the tab manager does. */
function open(...args: Parameters<typeof addContext>) {
    widget.newNoteContextCreatedEvent({
        noteContext: addContext(...args) as unknown as NoteContext
    });
}

function close(id: string) {
    contexts = contexts.filter(({ ntxId }) => ntxId !== id);
    widget.noteContextRemovedEvent({ ntxIds: [ id ] });
}

function contextOf(id: string) {
    const context = contexts.find(({ ntxId }) => ntxId === id);
    if (!context) throw new Error(`No pane ${id}.`);
    return context;
}

function tab(ntxId: string): HTMLElement {
    const [ el ] = widget.getTabById(ntxId);
    if (!el) throw new Error(`No tab ${ntxId}.`);
    return el;
}

function ids(): string[] {
    return widget.getNtxIdsInOrder();
}

function titleOf(ntxId: string) {
    return tab(ntxId).querySelector(".note-tab-title")?.textContent;
}

function focusedTitleOf(ntxId: string) {
    return tab(ntxId).querySelector(".note-tab-segment-active")?.textContent;
}

function iconOf(ntxId: string) {
    const icon = tab(ntxId).querySelector(".note-tab-icon");
    if (!icon) throw new Error(`The tab ${ntxId} has no icon.`);
    return icon;
}
