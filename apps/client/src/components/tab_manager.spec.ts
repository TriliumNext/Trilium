import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import FBranch from "../entities/fbranch.js";
import froca from "../services/froca.js";
import LoadResults from "../services/load_results.js";
import options from "../services/options.js";
import server from "../services/server.js";
import { buildNote } from "../test/easy-froca.js";
import appContext from "./app_context.js";
import NoteContext from "./note_context.js";
import TabManager, {
    buildNoteContextStatesFromUrl, type NoteContextState
} from "./tab_manager.js";

describe("TabManager tab placement", () => {
    it("opens a blank tab at the end of the row, regardless of which tab is active", async () => {
        const tm = new TabManager();
        const [a, b, c] = await openEmptyTabs(tm, 3);
        tm.activeNtxId = b.ntxId; // active tab sits in the middle

        const blank = await tm.openEmptyTab();

        expect(ntxOrder(tm)).toEqual([a.ntxId, b.ntxId, c.ntxId, blank.ntxId]);
    });

    it("opens a tab spawned from a link right after the active tab", async () => {
        const tm = new TabManager();
        const [a, b, c] = await openEmptyTabs(tm, 3);
        tm.activeNtxId = b.ntxId; // active tab sits in the middle

        // A link / middle-click open goes through openContextWithNote. A null notePath keeps the
        // test focused on placement — the position is decided before any note loads.
        const fromLink = await tm.openContextWithNote(null, { placement: "afterCurrent" });

        expect(ntxOrder(tm)).toEqual([a.ntxId, b.ntxId, fromLink.ntxId, c.ntxId]);
    });

    it("inserts the new tab after the active tab and all of its splits", async () => {
        const tm = new TabManager();
        const [a] = await openEmptyTabs(tm, 1);
        // tab "a" gets two extra splits, then a plain tab "b" follows it
        const aSplit1 = await tm.openEmptyTab(null, "root", a.ntxId);
        const aSplit2 = await tm.openEmptyTab(null, "root", a.ntxId);
        const b = await tm.openEmptyTab();
        tm.activeNtxId = a.ntxId; // the split tab is active

        const fromLink = await tm.openContextWithNote(null, { placement: "afterCurrent" });

        // the new tab lands after the whole "a" group (main + both splits), before "b"
        expect(tm.children.map((nc) => nc.ntxId)).toEqual([
            a.ntxId, aSplit1.ntxId, aSplit2.ntxId, fromLink.ntxId, b.ntxId
        ]);
    });

    it("opens a tab after the pinned ones, or at the end without an active tab", async () => {
        const tm = new TabManager();
        const p1 = await tm.openEmptyTab(null, "root", null, true);
        const p2 = await tm.openEmptyTab(null, "root", null, true);
        tm.activeNtxId = p1.ntxId;
        const first = await tm.openContextWithNote(null, { placement: "afterCurrent" });
        expect(ntxOrder(tm)).toEqual([ p1.ntxId, p2.ntxId, first.ntxId ]);

        tm.activeNtxId = null;
        const last = await tm.openContextWithNote(null, { placement: "afterCurrent" });
        expect(ntxOrder(tm)).toEqual([ p1.ntxId, p2.ntxId, first.ntxId, last.ntxId ]);
    });

    it("never inserts an unpinned tab inside the pinned group", async () => {
        const tm = new TabManager();
        const p1 = await tm.openEmptyTab(null, "root", null, true); // pinned
        const p2 = await tm.openEmptyTab(null, "root", null, true); // pinned
        const a = await tm.openEmptyTab();
        tm.activeNtxId = p1.ntxId; // the first pinned tab is active

        const fromLink = await tm.openContextWithNote(null, { placement: "afterCurrent" });

        // inserting right after p1 would split the pinned group, so it clamps past the group
        expect(ntxOrder(tm)).toEqual([p1.ntxId, p2.ntxId, fromLink.ntxId, a.ntxId]);
    });

    it("places a tab from openInNewTab() after the active tab only when asked to", async () => {
        const tm = new TabManager();
        const [a, b, c] = await openEmptyTabs(tm, 3);
        tm.activeNtxId = b.ntxId;

        // `order()` maps an unknown tab identifier to "new".
        const known = [a.ntxId, b.ntxId, c.ntxId];
        const order = () =>
            ntxOrder(tm).map((ntxId) => (known.includes(ntxId) ? ntxId : "new"));

        // An empty note ID makes setNote() return early, so only the placement is exercised.
        await tm.openInNewTab("", null, false, "afterCurrent");
        expect(order()).toEqual([a.ntxId, b.ntxId, "new", c.ntxId]);

        await tm.openInNewTab("", null);
        expect(order()).toEqual([a.ntxId, b.ntxId, "new", c.ntxId, "new"]);
    });

    it("keeps the mobile screen for a tab opened in the background, and leaves it for an activated one", async () => {
        const tm = new TabManager();
        const setNote = vi.spyOn(NoteContext.prototype, "setNote").mockResolvedValue(new NoteContext());

        await tm.openContextWithNote("root/background");
        await tm.openContextWithNote("root/activated", { activate: true });

        expect(setNote.mock.calls.map(([ notePath, opts ]) => [ notePath, opts?.keepScreen ])).toEqual([
            [ "root/background", true ],
            [ "root/activated", false ]
        ]);
        setNote.mockRestore();
    });
});

describe("recent notes", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("adds the note of an activated tab, and of a background tab only once switched to", async () => {
        vi.useFakeTimers();
        buildNote({
            id: "root", title: "root", children: [
                { id: "background", title: "Background" }, { id: "activated", title: "Activated" }
            ]
        });
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const tm = new TabManager();
        appContext.tabManager = tm;

        const recentNotes = () => post.mock.calls
            .filter(([ url ]) => url === "recent-notes").map(([ , data ]) => data);

        const background = await tm.openContextWithNote("root/background");
        await tm.openContextWithNote("root/activated", { activate: true });
        await vi.advanceTimersByTimeAsync(5000);
        expect(recentNotes()).toEqual([ { noteId: "activated", notePath: "root/activated" } ]);

        await tm.activateNoteContext(background.ntxId);
        await vi.advanceTimersByTimeAsync(5000);
        expect(recentNotes()).toEqual([
            { noteId: "activated", notePath: "root/activated" },
            { noteId: "background", notePath: "root/background" }
        ]);
    });
});

describe("activateOrOpenNote", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("activates the tab that shows the note, and opens a new tab for a note no tab shows", async () => {
        buildNote({
            id: "root", title: "root", children: [
                { id: "parent", title: "Parent", children: [
                    { id: "shown", title: "Shown" }, { id: "other", title: "Other" }, { id: "third", title: "Third" }
                ] },
                { id: "parentB", title: "Parent B" }
            ]
        });
        cloneNote("shown", "parentB");
        vi.spyOn(server, "post").mockResolvedValue(undefined);
        const tm = new TabManager();
        appContext.tabManager = tm;
        const shown = await tm.openContextWithNote("root/parent/shown");
        const active = await tm.openContextWithNote("root", { activate: true });
        expect(tm.activeNtxId).toBe(active.ntxId);

        // By ID and by any note path that ends with the note, the tab that shows it is reused.
        for (const notePath of [ "shown", "parent/shown", "root/parent/shown" ]) {
            await tm.activateNoteContext(active.ntxId);
            await tm.activateOrOpenNote(notePath);
            expect(tm.activeNtxId, notePath).toBe(shown.ntxId);
        }
        expect(tm.mainNoteContexts).toHaveLength(2);

        await tm.activateOrOpenNote("parent/other");
        expect(tm.mainNoteContexts).toHaveLength(3);
        expect(tm.getActiveContext()?.notePath).toBe("root/parent/other");

        // A view scope reaches the tab that shows the note, and a new tab.
        await tm.activateNoteContext(active.ntxId);
        await tm.activateOrOpenNote("shown", { viewMode: "default", block: "s1:e1" });
        expect(tm.activeNtxId).toBe(shown.ntxId);
        expect(shown.viewScope?.block).toBe("s1:e1");
        expect(tm.mainNoteContexts).toHaveLength(3);

        await tm.activateOrOpenNote("third", { viewMode: "default", block: "b1" });
        expect(tm.getActiveContext()?.noteId).toBe("third");
        expect(tm.getActiveContext()?.viewScope?.block).toBe("b1");

        // A path through another parent of a cloned note moves the tab that shows it there.
        await tm.activateOrOpenNote("root/parentB/shown");
        expect(tm.activeNtxId).toBe(shown.ntxId);
        expect(shown.notePath).toBe("root/parentB/shown");
        expect(tm.mainNoteContexts).toHaveLength(4);
    });
});

describe("moving a tab with splits into a window of its own", () => {
    it("captures every pane of the tab, in order, and which one is focused", async () => {
        const tm = new TabManager();
        const [main, other] = await openEmptyTabs(tm, 2);
        const split1 = await tm.openEmptyTab(null, "root", main.ntxId);
        const split2 = await tm.openEmptyTab(null, "root", main.ntxId);

        main.notePath = "root/aaaaaaaaaaaa";
        split1.notePath = "root/bbbbbbbbbbbb";
        split1.viewScope = { viewMode: "source" };
        split2.notePath = "root/cccccccccccc";
        split2.hoistedNoteId = "h1";
        other.notePath = "root/dddddddddddd"; // a neighbouring tab must not come along
        main.lastActiveNtxId = split2.ntxId; // the last of the three panes had the focus

        expect(tm.captureTabAsWindowTarget(main.ntxId ?? "")).toEqual({
            notePath: "root/aaaaaaaaaaaa",
            hoistedNoteId: "root",
            viewScope: {},
            splits: [
                { notePath: "root/bbbbbbbbbbbb", hoistedNoteId: "root", viewScope: { viewMode: "source" } },
                { notePath: "root/cccccccccccc", hoistedNoteId: "h1", viewScope: {} }
            ],
            activeSplit: 2
        });
    });

    it("falls back to the main pane, and gives up once the tab is gone", async () => {
        const tm = new TabManager();
        const [main] = await openEmptyTabs(tm, 1);
        await tm.openEmptyTab(null, "root", main.ntxId);
        main.lastActiveNtxId = "vanished"; // remembered pane was closed since

        expect(tm.captureTabAsWindowTarget(main.ntxId ?? "")).toMatchObject({ activeSplit: 0 });

        // the tear-off fires from dragMove, so a second call for an already-removed tab is expected
        expect(tm.captureTabAsWindowTarget("gone")).toBeNull();
    });
});

describe("handing a tab over to a window of its own", () => {
    it("moves the tab, having described it before the close takes its panes down", async () => {
        const tm = new TabManager();
        // closing a pane asks the app which manager owns it, which only booting normally answers
        appContext.tabManager = tm;
        const [main, other] = await openEmptyTabs(tm, 2);
        const split = await tm.openEmptyTab(null, "root", main.ntxId);
        main.notePath = "root/aaaaaaaaaaaa";
        split.notePath = "root/bbbbbbbbbbbb";
        const triggerCommand = vi.spyOn(tm, "triggerCommand").mockReturnValue(undefined);

        await tm.moveTabToNewWindowCommand({ ntxId: main.ntxId ?? "", windowPosition: { x: 40, y: 60 } });

        expect(triggerCommand).toHaveBeenCalledWith("openInWindow", expect.objectContaining({
            notePath: "root/aaaaaaaaaaaa",
            windowPosition: { x: 40, y: 60 },
            splits: [ expect.objectContaining({ notePath: "root/bbbbbbbbbbbb" }) ]
        }));
        // the tab left with its split, leaving the neighbouring tab behind
        expect(ntxOrder(tm)).toEqual([other.ntxId]);
    });

    it("copies the tab without closing it, and asks for nothing once the tab is gone", async () => {
        const tm = new TabManager();
        const [main] = await openEmptyTabs(tm, 2);
        main.notePath = "root/aaaaaaaaaaaa";
        const triggerCommand = vi.spyOn(tm, "triggerCommand").mockReturnValue(undefined);

        await tm.copyTabToNewWindowCommand({ ntxId: main.ntxId ?? "" });

        expect(triggerCommand).toHaveBeenCalledWith("openInWindow", expect.objectContaining({
            notePath: "root/aaaaaaaaaaaa"
        }));
        expect(tm.noteContexts).toContain(main);

        // the tear-off drag fires repeatedly, so a call for an already-removed tab is expected
        triggerCommand.mockClear();
        await tm.copyTabToNewWindowCommand({ ntxId: "gone" });
        expect(triggerCommand).not.toHaveBeenCalled();
    });
});

describe("TabManager after froca is rebuilt", () => {
    it("unpins and empties a tab whose note the rebuild no longer holds", async () => {
        vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined as any);
        const tm = new TabManager();
        appContext.tabManager = tm;
        const kept = buildNote({ title: "Kept" });
        const gone = await tm.openEmptyTab(null, "root", null, true);
        const stays = await tm.openEmptyTab(null, "root", null, true);
        gone.noteId = "goneAfterRebuild";
        gone.notePath = "root/goneAfterRebuild";
        stays.noteId = kept.noteId;
        stays.notePath = `root/${kept.noteId}`;

        await tm.handleEvent("frocaReloaded", {});

        expect(gone.pinned).toBe(false);
        expect(gone.noteId).toBeNull();
        expect(stays.pinned).toBe(true);
        expect(stays.noteId).toBe(kept.noteId);
    });
});

describe("buildNoteContextStatesFromUrl", () => {
    it("rebuilds the panes as one tab, with the focused one active", () => {
        const states = buildNoteContextStatesFromUrl({
            notePath: "root/aaaaaaaaaaaa",
            splits: [
                { notePath: "root/bbbbbbbbbbbb", viewScope: { viewMode: "source" } },
                { notePath: null, hoistedNoteId: "h1" }
            ],
            activeSplit: 1
        }, "main1");

        expect(states).toMatchObject([
            { notePath: "root/aaaaaaaaaaaa", ntxId: "main1", mainNtxId: null, active: false },
            {
                notePath: "root/bbbbbbbbbbbb",
                mainNtxId: "main1",
                active: true,
                hoistedNoteId: "root",
                viewScope: { viewMode: "source" }
            },
            // a pane torn off empty stays empty rather than falling back to root
            { notePath: null, mainNtxId: "main1", active: false, hoistedNoteId: "h1" }
        ]);
        // the splits get ids of their own, and the tab remembers which of them held the focus
        expect(new Set(states.map((s) => s.ntxId)).size).toBe(3);
        expect(states[0].lastActiveNtxId).toBe(states[1].ntxId);
    });

    it("opens root for a bare address, and ignores an active index pointing nowhere", () => {
        expect(buildNoteContextStatesFromUrl({}, "main1")).toMatchObject([
            { notePath: "root", ntxId: "main1", mainNtxId: null, active: true }
        ]);

        // activeSplit arrives from the address bar, so it may be out of range in either direction
        const states = buildNoteContextStatesFromUrl(
            { notePath: "root/aaaaaaaaaaaa", splits: [{ notePath: "root/bbbb" }], activeSplit: 9 },
            "main1"
        );
        expect(states.map((s) => s.active)).toEqual([false, true]);
        expect(buildNoteContextStatesFromUrl({ activeSplit: -3 }, "main1")[0].active).toBe(true);
    });

    it("focuses a pane with a note, since an empty one would leave the window with none", () => {
        const states = buildNoteContextStatesFromUrl(
            { notePath: null, splits: [{ notePath: "root/bbbbbbbbbbbb" }], activeSplit: 0 },
            "main1"
        );

        expect(states.map((s) => s.active)).toEqual([false, true]);
    });
});

describe("moving the focus between splits", () => {
    it("steps one pane at a time and stops at both ends of the tab", async () => {
        const tm = new TabManager();
        // a pane resolves its siblings by asking the app which contexts are open
        appContext.tabManager = tm;
        const [ main ] = await openEmptyTabs(tm, 1);
        const split = await tm.openEmptyTab(null, "root", main.ntxId);
        const otherTab = await tm.openEmptyTab();
        expect(tm.children.map((nc) => nc.ntxId)).toEqual([ main.ntxId, split.ntxId, otherTab.ntxId ]);

        await tm.activateNoteContext(main.ntxId);
        const triggerEvent = vi.spyOn(tm, "triggerEvent").mockReturnValue(undefined);

        await tm.focusNoteSplitRightCommand();
        expect(tm.activeNtxId).toBe(split.ntxId);
        // activating the pane moves the tree; the caret follows on its own event
        expect(triggerEvent).toHaveBeenCalledWith("focusOnDetail", { ntxId: split.ntxId });

        // the tab next door is not the next pane
        await tm.focusNoteSplitRightCommand();
        expect(tm.activeNtxId).toBe(split.ntxId);

        await tm.focusNoteSplitLeftCommand();
        expect(tm.activeNtxId).toBe(main.ntxId);

        // and nothing sits to the left of the first pane
        await tm.focusNoteSplitLeftCommand();
        expect(tm.activeNtxId).toBe(main.ntxId);

        // a pane closed between the keypress and the handler leaves the id behind; resolving it is
        // what getActiveMainContext() would throw over
        tm.activeNtxId = "already-gone";
        await tm.focusNoteSplitRightCommand();
        expect(tm.activeNtxId).toBe("already-gone");
    });
});

describe("moving the active tab", () => {
    it("moves the tab one place with its splits, and stops at both ends of the row", async () => {
        const tm = new TabManager();
        // a tab resolves its splits by asking the app which contexts are open
        appContext.tabManager = tm;
        const [ a, b ] = await openEmptyTabs(tm, 2);
        const bSplit = await tm.openEmptyTab(null, "root", b.ntxId);
        const c = await tm.openEmptyTab();
        const triggerEvent = vi.spyOn(tm, "triggerEvent").mockReturnValue(undefined);

        // the focused split stands for its whole tab
        tm.activeNtxId = bSplit.ntxId;
        await tm.moveActiveTabLeftCommand();
        expect(tm.children.map((nc) => nc.ntxId)).toEqual([ b.ntxId, bSplit.ntxId, a.ntxId, c.ntxId ]);
        expect(triggerEvent).toHaveBeenCalledWith("tabsReordered", {});

        triggerEvent.mockClear();
        await tm.moveActiveTabLeftCommand();
        expect(ntxOrder(tm)).toEqual([ b.ntxId, a.ntxId, c.ntxId ]);
        expect(triggerEvent).not.toHaveBeenCalled();

        await tm.moveActiveTabRightCommand();
        await tm.moveActiveTabRightCommand();
        expect(tm.children.map((nc) => nc.ntxId)).toEqual([ a.ntxId, c.ntxId, b.ntxId, bSplit.ntxId ]);

        await tm.moveActiveTabRightCommand();
        expect(ntxOrder(tm)).toEqual([ a.ntxId, c.ntxId, b.ntxId ]);

        // a tab closed between the keypress and the handler leaves a stale id behind
        tm.activeNtxId = "already-gone";
        await tm.moveActiveTabLeftCommand();
        expect(ntxOrder(tm)).toEqual([ a.ntxId, c.ntxId, b.ntxId ]);
    });

    it("keeps a tab on its own side of the pinned group", async () => {
        const tm = new TabManager();
        appContext.tabManager = tm;
        const p1 = await tm.openEmptyTab(null, "root", null, true);
        const p2 = await tm.openEmptyTab(null, "root", null, true);
        const a = await tm.openEmptyTab();
        vi.spyOn(tm, "triggerEvent").mockReturnValue(undefined);

        tm.activeNtxId = a.ntxId;
        await tm.moveActiveTabLeftCommand();
        expect(ntxOrder(tm)).toEqual([ p1.ntxId, p2.ntxId, a.ntxId ]);

        tm.activeNtxId = p2.ntxId;
        await tm.moveActiveTabRightCommand();
        expect(ntxOrder(tm)).toEqual([ p1.ntxId, p2.ntxId, a.ntxId ]);

        await tm.moveActiveTabLeftCommand();
        expect(ntxOrder(tm)).toEqual([ p2.ntxId, p1.ntxId, a.ntxId ]);
    });
});

function openEmptyTabs(tm: TabManager, count: number) {
    return Promise.all(Array.from({ length: count }, () => tm.openEmptyTab()));
}

function ntxOrder(tm: TabManager) {
    return tm.mainNoteContexts.map((nc) => nc.ntxId);
}

describe("note contexts outside the tab row", () => {
    it("resolves a registered context by its id without listing it among the tabs", async () => {
        const tm = new TabManager();
        await openEmptyTabs(tm, 1);
        const popupContext = new NoteContext("_popup-editor");

        tm.registerDetachedContext(popupContext);
        expect(tm.getNoteContextById("_popup-editor")).toBe(popupContext);
        expect(tm.getNoteContexts()).not.toContain(popupContext);

        // `getCommandContext()` returns the context with the given `ntxId`, or the active one without it.
        const [ tab ] = tm.getNoteContexts();
        tm.activeNtxId = tab.ntxId;
        expect(tm.getCommandContext("_popup-editor")).toBe(popupContext);
        expect(tm.getCommandContext(undefined)).toBe(tab);
    });

    it("forgets a context once unregistered, and resolves an unknown one to nothing", async () => {
        const tm = new TabManager();
        await openEmptyTabs(tm, 1);
        const replaced = new NoteContext("_tree-popup");
        const current = new NoteContext("_tree-popup");

        tm.registerDetachedContext(replaced);
        tm.registerDetachedContext(current);
        // Unregistering the context a host replaced leaves the one it replaced it with.
        tm.unregisterDetachedContext(replaced);
        expect(tm.getCommandContext("_tree-popup")).toBe(current);

        tm.unregisterDetachedContext(current);
        expect(tm.getCommandContext("_tree-popup")).toBeNull();
        expect(tm.getCommandContext("_nowhere")).toBeNull();
    });
});

describe("going to an entry of the navigation history", () => {
    let tm: TabManager;

    // Unlike browsers, happy-dom fires `hashchange` for `pushState()` and `replaceState()`.
    const stopHashChange = (e: Event) => e.stopImmediatePropagation();
    beforeAll(() => window.addEventListener("hashchange", stopHashChange, true));
    afterAll(() => window.removeEventListener("hashchange", stopHashChange, true));

    beforeEach(() => {
        // `appContext.triggerEvent` passes on the note switch, and an earlier test mocks it.
        vi.restoreAllMocks();
        buildNote({
            id: "root",
            title: "root",
            children: [
                { id: "historyA", title: "A" },
                { id: "historyB", title: "B" },
                { id: "historyC", title: "C" }
            ]
        });
        tm = new TabManager();
        // A note context reports a note switch through the app, which passes it to its children.
        appContext.tabManager = tm;
        appContext.child(tm);
    });

    afterEach(() => {
        appContext.removeChild(tm);
        vi.restoreAllMocks();
        window.history.replaceState(null, "", "/");
    });

    it("rewrites the entry of another tab instead of pushing over the entries ahead", async () => {
        const first = await tm.openEmptyTab();
        const second = await tm.openEmptyTab();
        await tm.activateNoteContext(first.ntxId);
        await first.setNote("root/historyA");
        await first.setNote("root/historyB");
        await tm.activateNoteContext(second.ntxId);
        await second.setNote("root/historyC");

        // The browser is back on the entry of A, which the first tab has since left for B.
        const entry = `#root/historyA?ntxId=${first.ntxId}`;
        window.history.replaceState(null, "", entry);
        const pushState = vi.spyOn(window.history, "pushState");

        await tm.switchToHistoryEntry(first.ntxId, "root/historyA", { viewMode: "default" });
        expect(pushState).not.toHaveBeenCalled();
        expect(tm.activeNtxId).toBe(first.ntxId);
        expect(first.notePath).toBe("root/historyA");
        expect(window.location.hash).toBe(entry);

        // A note opened afterwards is a new entry again.
        await first.setNote("root/historyC");
        expect(pushState).toHaveBeenCalledOnce();
        expect(window.location.hash).toBe(`#root/historyC?ntxId=${first.ntxId}`);
    });

    it("rewrites the entry of a closed tab with the tab that reopens it", async () => {
        const tab = await tm.openEmptyTab();
        await tm.activateNoteContext(tab.ntxId);
        window.history.replaceState(null, "", "#root/historyA?ntxId=closedTab");
        const pushState = vi.spyOn(window.history, "pushState");

        await tm.switchToHistoryEntry("closedTab", "root/historyA", { viewMode: "default" });

        expect(pushState).not.toHaveBeenCalled();
        const reopened = tm.getActiveContext();
        expect(reopened).not.toBe(tab);
        expect(reopened?.notePath).toBe("root/historyA");
        expect(window.location.hash).toBe(`#root/historyA?ntxId=${reopened?.ntxId}`);
    });

    it("rewrites the entry of a pinned tab with the tab it opens instead", async () => {
        const pinnedTab = await tm.openEmptyTab();
        await tm.activateNoteContext(pinnedTab.ntxId);
        await pinnedTab.setNote("root/historyA");
        await pinnedTab.setNote("root/historyB");
        pinnedTab.pinned = true;

        window.history.replaceState(null, "", `#root/historyA?ntxId=${pinnedTab.ntxId}`);
        const pushState = vi.spyOn(window.history, "pushState");

        await tm.switchToHistoryEntry(pinnedTab.ntxId, "root/historyA", { viewMode: "default" });

        expect(pushState).not.toHaveBeenCalled();
        const opened = tm.getActiveContext();
        expect(opened).not.toBe(pinnedTab);
        expect(pinnedTab.notePath).toBe("root/historyB");
        expect(window.location.hash).toBe(`#root/historyA?ntxId=${opened?.ntxId}`);
    });

    it("pushes a note a pinned tab opens while the entry is still loading", async () => {
        const pinnedTab = await tm.openEmptyTab();
        await tm.activateNoteContext(pinnedTab.ntxId);
        await pinnedTab.setNote("root/historyA");
        await pinnedTab.setNote("root/historyB");
        pinnedTab.pinned = true;

        window.history.replaceState(null, "", `#root/historyA?ntxId=${pinnedTab.ntxId}`);
        let showA: (notePath: string) => void = () => {};
        const resolvePath = vi.spyOn(pinnedTab, "getResolvedNotePath")
            .mockReturnValueOnce(new Promise((resolve) => { showA = resolve; }));
        const pushState = vi.spyOn(window.history, "pushState");
        const replaceState = vi.spyOn(window.history, "replaceState");

        const restoring = tm.switchToHistoryEntry(
            pinnedTab.ntxId, "root/historyA", { viewMode: "default" }
        );
        await vi.waitFor(() => expect(resolvePath).toHaveBeenCalledOnce());
        // A click in the tree while the entry loads.
        const clicked = await pinnedTab.setNote("root/historyC");
        showA("root/historyA");
        await restoring;

        expect(replaceState).not.toHaveBeenCalled();
        expect(pushState).toHaveBeenCalledTimes(2);
        expect(pushState).toHaveBeenNthCalledWith(
            1, null, "", `#root/historyC?ntxId=${clicked?.ntxId}`
        );
    });

    it("pushes a tab switch made while the entry is still loading", async () => {
        const first = await tm.openEmptyTab();
        const second = await tm.openEmptyTab();
        await second.setNote("root/historyC");
        await tm.activateNoteContext(first.ntxId);
        await first.setNote("root/historyA");
        await first.setNote("root/historyB");

        window.history.replaceState(null, "", `#root/historyA?ntxId=${first.ntxId}`);
        let showA: (notePath: string) => void = () => {};
        vi.spyOn(first, "getResolvedNotePath")
            .mockReturnValueOnce(new Promise((resolve) => { showA = resolve; }));
        const pushState = vi.spyOn(window.history, "pushState");
        const replaceState = vi.spyOn(window.history, "replaceState");

        const restoring = tm.switchToHistoryEntry(
            first.ntxId, "root/historyA", { viewMode: "default" }
        );
        await tm.activateNoteContext(second.ntxId);
        showA("root/historyA");
        await restoring;

        expect(replaceState).not.toHaveBeenCalled();
        expect(pushState).toHaveBeenCalledOnce();
        expect(window.location.hash).toBe(`#root/historyC?ntxId=${second.ntxId}`);
        expect(first.notePath).toBe("root/historyA");
    });

    it("keeps rewriting entries when two of them load at once", async () => {
        const tab = await tm.openEmptyTab();
        await tm.activateNoteContext(tab.ntxId);
        await tab.setNote("root/historyA");
        await tab.setNote("root/historyB");
        await tab.setNote("root/historyC");

        let showB: (notePath: string) => void = () => {};
        let showA: (notePath: string) => void = () => {};
        vi.spyOn(tab, "getResolvedNotePath")
            .mockReturnValueOnce(new Promise((resolve) => { showB = resolve; }))
            .mockReturnValueOnce(new Promise((resolve) => { showA = resolve; }));
        const pushState = vi.spyOn(window.history, "pushState");

        // Back twice: the entry of A is reached before B has loaded.
        const toB = tm.switchToHistoryEntry(tab.ntxId, "root/historyB", { viewMode: "default" });
        const toA = tm.switchToHistoryEntry(tab.ntxId, "root/historyA", { viewMode: "default" });
        showB("root/historyB");
        await toB;
        expect(window.location.hash).toBe(`#root/historyB?ntxId=${tab.ntxId}`);
        showA("root/historyA");
        await toA;

        expect(pushState).not.toHaveBeenCalled();
        expect(window.location.hash).toBe(`#root/historyA?ntxId=${tab.ntxId}`);
    });
});

describe("commands on the tab row", () => {
    let tm: TabManager;

    // Unlike browsers, happy-dom fires `hashchange` for `pushState()` and `replaceState()`.
    const stopHashChange = (e: Event) => e.stopImmediatePropagation();
    beforeAll(() => window.addEventListener("hashchange", stopHashChange, true));
    afterAll(() => window.removeEventListener("hashchange", stopHashChange, true));

    beforeEach(() => {
        vi.restoreAllMocks();
        // Holds the timers of the tab state and of the recent notes.
        vi.useFakeTimers();
        vi.stubGlobal("logError", vi.fn());
        options.load({ openNoteContexts: "[]", databaseReadonly: "false" });
        buildNote({
            id: "root", title: "root", children: [
                { id: "noteA", title: "A" },
                { id: "noteB", title: "B", type: "code", mime: "text/css" },
                { id: "noteC", title: "C" },
                { id: "workspace", title: "Workspace", children: [ { id: "inside", title: "In" } ] }
            ]
        });
        vi.spyOn(server, "put").mockResolvedValue(undefined);
        vi.spyOn(server, "post").mockResolvedValue({ notes: [], branches: [], attributes: [] });
        useNewTabManager();
        appContext.isMainWindow = true;
    });

    afterEach(() => {
        appContext.removeChild(tm);
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.useRealTimers();
        window.history.replaceState(null, "", "/");
    });

    function useNewTabManager() {
        if (tm) appContext.removeChild(tm);
        tm = new TabManager();
        appContext.tabManager = tm;
        appContext.child(tm);
    }

    describe("restoring the tabs of the last session", () => {
        it("drops tabs of missing notes; restores splits, pins and hoisting", async () => {
            loadSavedTabs([
                savedTab("t1", "root/noteA", { pinned: true }),
                savedTab("t2", "root/vanished", { active: true }),
                savedTab("t3", "root/noteB", { hoistedNoteId: "gone", lastActiveNtxId: "t4" }),
                savedTab("t4", "root/noteC", { mainNtxId: "t3", viewScope: { viewMode: "source" } })
            ]);
            // The tab row reads the flag while it answers the event.
            const tabsRestored = vi.fn(() => tm.tabsRestored);
            appContext.registerHandler("tabsRestored", tabsRestored);

            await tm.loadTabs();
            appContext.removeHandler("tabsRestored", tabsRestored);

            expect(tm.children.map((nc) => [
                nc.ntxId, nc.mainNtxId, nc.noteId, nc.hoistedNoteId, nc.pinned,
                nc.viewScope?.viewMode
            ])).toEqual([
                [ "t1", null, "noteA", "root", true, "default" ],
                [ "t3", null, "noteB", "root", false, "default" ],
                [ "t4", "t3", "noteC", "root", false, "source" ]
            ]);
            // The tab that was active is gone, so the first one takes over.
            expect(tm.activeNtxId).toBe("t1");
            expect(tm.getNoteContextById("t3").lastActiveNtxId).toBe("t4");
            expect(tabsRestored.mock.results).toEqual([ { type: "return", value: true } ]);
        });

        it("loads the notes that the tabs show and are hoisted at", async () => {
            loadSavedTabs([
                savedTab("t1", "root/workspace/inside", { hoistedNoteId: "workspace" })
            ]);
            const getNotes = vi.spyOn(froca, "getNotes");
            await tm.loadTabs();
            expect(getNotes.mock.calls[0]).toEqual([ [ "inside", "workspace" ], true ]);
        });

        it("opens the note of the address, next to the saved tabs or instead of them", async () => {
            window.history.replaceState(null, "", "#root/noteC?ntxId=url1");
            await tm.loadTabs();
            expect(shownNotes(tm)).toEqual([ "noteC" ]);
            expect(tm.activeNtxId).toBe("url1");

            useNewTabManager();
            loadSavedTabs([ savedTab("t1", "root/noteA", { active: true }) ]);
            window.history.replaceState(
                null, "", "#root/workspace/inside?ntxId=url2&hoistedNoteId=workspace");
            await tm.loadTabs();
            expect(shownNotes(tm)).toEqual([ "noteA", "inside" ]);
            expect(tm.getActiveContext()?.noteId).toBe("inside");
            expect(tm.getActiveContext()?.hoistedNoteId).toBe("workspace");
        });

        it("ignores the saved tabs in an extra window; runs a search address", async () => {
            appContext.isMainWindow = false;
            loadSavedTabs([ savedTab("t1", "root/noteA", { active: true }) ]);
            const triggerCommand = vi.spyOn(appContext, "triggerCommand")
                .mockReturnValue(undefined);
            window.history.replaceState(null, "", "#?searchString=needle");

            await tm.loadTabs();

            expect(shownNotes(tm)).toEqual([ "root" ]);
            expect(triggerCommand)
                .toHaveBeenCalledWith("openLinkSearch", { searchString: "needle" });
        });

        it("recovers from a failure with an empty tab", async () => {
            loadSavedTabs([ savedTab("t1", "root/noteA", { active: true }) ]);
            vi.spyOn(froca, "getNotes").mockRejectedValueOnce(new Error("offline"))
                .mockRejectedValueOnce("refused");

            await tm.loadTabs();
            expect(shownNotes(tm)).toEqual([ null ]);
            expect(tm.tabsRestored).toBe(true);
            expect(logError).toHaveBeenLastCalledWith(expect.stringContaining("offline"));

            await tm.loadTabs();
            expect(logError).toHaveBeenLastCalledWith(expect.stringContaining("refused"));
        });
    });

    it("saves the open tabs, but not of an extra window nor in a read-only database", async () => {
        const [ a, b ] = await openNotes(tm, "noteA", "noteB");
        await vi.advanceTimersByTimeAsync(2000);
        const lastSave = vi.mocked(server.put).mock.calls.at(-1);
        expect(lastSave?.[0]).toBe("options");
        const { openNoteContexts } = lastSave?.[1] as { openNoteContexts: string };
        expect(JSON.parse(openNoteContexts)).toEqual([
            expect.objectContaining({ ntxId: a.ntxId, notePath: "root/noteA", active: false }),
            expect.objectContaining({ ntxId: b.ntxId, notePath: "root/noteB", active: true })
        ]);

        vi.mocked(server.put).mockClear();
        appContext.isMainWindow = false;
        tm.hoistedNoteChangedEvent();
        await vi.advanceTimersByTimeAsync(2000);
        appContext.isMainWindow = true;
        options.load({ databaseReadonly: "true" });
        tm.hoistedNoteChangedEvent();
        await vi.advanceTimersByTimeAsync(2000);
        expect(server.put).not.toHaveBeenCalled();

        // Closing the window saves at once.
        options.load({ databaseReadonly: "false" });
        tm.hoistedNoteChangedEvent();
        expect(tm.beforeUnloadEvent()).toBe(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(server.put).toHaveBeenCalledOnce();
    });

    it("describes the active note, and answers null while no tab is active", async () => {
        const describeActive = () => [
            tm.getActiveContextNotePath(), tm.getActiveContextNoteId(),
            tm.getActiveContextNoteType(), tm.getActiveContextNoteMime(),
            tm.getActiveMainContext()?.ntxId ?? null, tm.calculateHash()
        ];
        expect(describeActive()).toEqual([ null, null, null, null, null, "" ]);

        const [ main ] = await openNotes(tm, "noteA");
        const split = await openSplit(tm, main, "noteB");
        await tm.activateNoteContext(split.ntxId);
        expect(describeActive()).toEqual([
            "root/noteB", "noteB", "code", "text/css", main.ntxId,
            `#root/noteB?ntxId=${split.ntxId}`
        ]);
        expect(tm.getMainNoteContexts()).toEqual([ main ]);
        await vi.waitFor(() => expect(document.title).toBe("B - Trilium Notes"));
        expect(() => tm.getNoteContextById("nowhere")).toThrow("nowhere");
    });

    it("opens a note in a new tab or in the active one, keeping its hoisting", async () => {
        await tm.openInSameTab("noteA");
        expect(tm.children).toHaveLength(0);

        const [ a ] = await openNotes(tm, "noteA");
        await tm.openInNewTab("noteB");
        expect(shownNotes(tm)).toEqual([ "noteA", "noteB" ]);
        expect(tm.activeNtxId).toBe(a.ntxId);

        const activated = vi.fn();
        appContext.registerHandler("noteSwitchedAndActivated", activated);
        await tm.openInNewTab("inside", "workspace", true);
        appContext.removeHandler("noteSwitchedAndActivated", activated);
        const inside = tm.getActiveContext();
        expect([ inside?.noteId, inside?.hoistedNoteId ]).toEqual([ "inside", "workspace" ]);
        expect(activated).toHaveBeenCalledExactlyOnceWith(
            { noteContext: inside, notePath: "root/workspace/inside" });

        // Without a note to hoist, the tab keeps its own hoisting.
        await tm.openInSameTab("workspace");
        expect([ inside?.noteId, inside?.hoistedNoteId ]).toEqual([ "workspace", "workspace" ]);
        await tm.openInSameTab("noteC", "root");
        expect([ inside?.noteId, inside?.hoistedNoteId ]).toEqual([ "noteC", "root" ]);
        expect(tm.children).toHaveLength(3);
    });

    it("keeps the hoisting of the active tab only for a note inside it", async () => {
        const first = await tm.openTabWithNoteWithHoisting("root/workspace", { activate: true });
        expect(first.hoistedNoteId).toBe("root");
        await first.setHoistedNoteId("workspace");

        const inside = await tm.openTabWithNoteWithHoisting("root/workspace/inside");
        expect([ inside.noteId, inside.hoistedNoteId ]).toEqual([ "inside", "workspace" ]);
        const outside = await tm.openTabWithNoteWithHoisting("root/noteA");
        expect([ outside.noteId, outside.hoistedNoteId ]).toEqual([ "noteA", "root" ]);

        // The options open beside the workspace without leaving it.
        buildNote({ id: "_hidden", title: "Hidden", children: [ { id: "_opts", title: "O" } ] });
        cloneNote("_hidden", "root");
        const hidden = await tm.openTabWithNoteWithHoisting("root/_hidden/_opts");
        expect([ hidden.noteId, hidden.hoistedNoteId ]).toEqual([ "_opts", "workspace" ]);
    });

    it("reuses the tab with the same ID, with the requested hoisting", async () => {
        const [ a ] = await openNotes(tm, "workspace");
        expect(await tm.openEmptyTab(a.ntxId, "workspace")).toBe(a);
        expect(a.hoistedNoteId).toBe("workspace");
        expect(tm.children).toEqual([ a ]);
    });

    describe("closing tabs", () => {
        it("activates the next tab, or the previous one after the last", async () => {
            const [ a, b, c ] = await openNotes(tm, "noteA", "noteB", "noteC");
            const tooltip = document.body.appendChild(document.createElement("div"));
            tooltip.className = "tooltip";

            await tm.closeActiveTabCommand();
            expect(tm.children).toEqual([ a, b ]);
            expect(tm.activeNtxId).toBe(b.ntxId);
            expect(tooltip.isConnected).toBe(false);

            await tm.activateNoteContext(a.ntxId);
            await tm.closeTabCommand({ ntxId: a.ntxId ?? "" });
            expect(tm.children).toEqual([ b ]);
            expect(tm.activeNtxId).toBe(b.ntxId);

            // Between two others, the next tab wins over the previous one.
            const [ middle, last ] = await openNotes(tm, "noteA", "noteC");
            await tm.activateNoteContext(middle.ntxId);
            await tm.closeActiveTabCommand();
            expect(tm.activeNtxId).toBe(last.ntxId);
            await tm.closeActiveTabCommand();
            expect(tm.activeNtxId).toBe(b.ntxId);

            // A tab in the background closes without moving the user.
            const background = await tm.openContextWithNote("root/noteC");
            await tm.closeTabCommand({ ntxId: background.ntxId ?? "" });
            expect(tm.children).toEqual([ b ]);
            expect(tm.activeNtxId).toBe(b.ntxId);
            expect(tm.children).not.toContain(c);
        });

        it("leaves an empty tab in place of the last one, which cannot be closed", async () => {
            const [ a ] = await openNotes(tm, "noteA");
            expect(await tm.removeNoteContext(a.ntxId)).toBe(true);

            const [ empty ] = tm.children;
            expect(shownNotes(tm)).toEqual([ null ]);
            expect(tm.activeNtxId).toBe(empty.ntxId);
            expect(await tm.removeNoteContext(empty.ntxId)).toBe(false);
            expect(await tm.removeNoteContext("already-gone")).toBe(false);
            expect(tm.children).toEqual([ empty ]);
        });

        it("closes a tab with its splits, and a split alone for its neighbour", async () => {
            const [ a, b ] = await openNotes(tm, "noteA", "noteB");
            const split1 = await openSplit(tm, b, "noteC");
            const split2 = await openSplit(tm, b, "noteA");
            const removed = vi.fn();
            appContext.registerHandler("noteContextRemoved", removed);
            // The editors save on this event, so it names every pane that closes.
            const beforeRemove = vi.fn();
            appContext.registerHandler("beforeNoteContextRemove", beforeRemove);

            await tm.removeNoteContext(split1.ntxId);
            expect(tm.activeNtxId).toBe(split2.ntxId);
            await tm.removeNoteContext(split2.ntxId);
            expect(tm.activeNtxId).toBe(b.ntxId);

            const split3 = await openSplit(tm, b, "noteC");
            await tm.removeNoteContext(b.ntxId);
            appContext.removeHandler("noteContextRemoved", removed);
            appContext.removeHandler("beforeNoteContextRemove", beforeRemove);
            expect(tm.children).toEqual([ a ]);
            for (const event of [ beforeRemove, removed ]) {
                expect(event.mock.calls.map(([ { ntxIds } ]) => ntxIds)).toEqual([
                    [ split1.ntxId ], [ split2.ntxId ], [ b.ntxId, split3.ntxId ]
                ]);
            }
        });

        it("closes the tabs beside or right of one, but never a pinned tab", async () => {
            const [ a, b ] = await openNotes(tm, "noteA", "noteB", "noteC", "workspace");
            await tm.pinTabCommand({ ntxId: a.ntxId ?? "" });

            await tm.closeRightTabsCommand({ ntxId: "nowhere" });
            expect(shownNotes(tm)).toEqual([ "noteA", "noteB", "noteC", "workspace" ]);
            await tm.closeRightTabsCommand({ ntxId: b.ntxId ?? "" });
            expect(shownNotes(tm)).toEqual([ "noteA", "noteB" ]);

            await tm.openInNewTab("noteC");
            await tm.closeOtherTabsCommand({ ntxId: b.ntxId ?? "" });
            expect(shownNotes(tm)).toEqual([ "noteA", "noteB" ]);
            await tm.closeAllTabsCommand();
            expect(shownNotes(tm)).toEqual([ "noteA" ]);

            await tm.unpinTabCommand({ ntxId: a.ntxId ?? "" });
            await tm.closeAllTabsCommand();
            expect(shownNotes(tm)).toEqual([ null ]);
        });
    });

    describe("reopening a closed tab", () => {
        it("puts the tab back with its splits where it was; does nothing without one", async () => {
            const [ a, b, c ] = await openNotes(tm, "noteA", "noteB", "noteC");
            await tm.reopenLastTabCommand();
            expect(tm.children).toEqual([ a, b, c ]);

            const split = await openSplit(tm, b, "workspace");
            await tm.removeNoteContext(b.ntxId);
            expect(tm.children).toEqual([ a, c ]);

            const reopened = vi.fn();
            appContext.registerHandler("contextsReopened", reopened);
            await tm.reopenLastTabCommand();
            appContext.removeHandler("contextsReopened", reopened);
            expect(tm.children).toEqual([ a, b, split, c ]);
            expect(tm.activeNtxId).toBe(b.ntxId);
            expect(split.mainNtxId).toBe(b.ntxId);
            expect(reopened)
                .toHaveBeenCalledExactlyOnceWith({ mainNtxId: b.ntxId, tabPosition: 1 });
        });

        it("replaces the empty tab that closing the last one left behind", async () => {
            const [ a ] = await openNotes(tm, "noteA");
            await tm.removeNoteContext(a.ntxId);
            await tm.reopenLastTabCommand();
            expect(tm.children).toEqual([ a ]);
            expect(tm.activeNtxId).toBe(a.ntxId);
            // The empty tab is not kept for reopening.
            expect(tm.recentlyClosedTabs).toEqual([]);
        });

        it("counts tabs, not panes, for its place, and shows its main pane", async () => {
            const [ a, b, c ] = await openNotes(tm, "noteA", "noteB", "noteC");
            const splitOfA = await openSplit(tm, a, "workspace");
            const splitOfB = await openSplit(tm, b, "workspace");
            await tm.removeNoteContext(b.ntxId);

            const reopened = vi.fn();
            const switched = vi.fn();
            appContext.registerHandler("contextsReopened", reopened);
            appContext.registerHandler("noteSwitched", switched);
            await tm.reopenLastTabCommand();
            appContext.removeHandler("contextsReopened", reopened);
            appContext.removeHandler("noteSwitched", switched);

            expect(tm.children).toEqual([ a, splitOfA, b, splitOfB, c ]);
            expect(reopened)
                .toHaveBeenCalledExactlyOnceWith({ mainNtxId: b.ntxId, tabPosition: 1 });
            expect(switched)
                .toHaveBeenCalledExactlyOnceWith({ noteContext: b, notePath: "root/noteB" });
        });

        it("goes back through the closed tabs, from the latest", async () => {
            const [ a, b, c ] = await openNotes(tm, "noteA", "noteB", "noteC");
            await tm.removeNoteContext(a.ntxId);
            await tm.removeNoteContext(c.ntxId);
            await tm.reopenLastTabCommand();
            expect(tm.children).toEqual([ b, c ]);
            await tm.reopenLastTabCommand();
            expect(tm.children).toEqual([ a, b, c ]);
        });

        it("puts a split back after its main pane, and a main pane back in front", async () => {
            const [ a, b ] = await openNotes(tm, "noteA", "noteB");
            const split = await openSplit(tm, a, "noteC");
            await tm.removeNoteContext(split.ntxId);
            const reopened = vi.fn();
            appContext.registerHandler("contextsReopened", reopened);
            await tm.reopenLastTabCommand();
            expect(tm.children).toEqual([ a, split, b ]);
            expect(reopened)
                .toHaveBeenLastCalledWith({ mainNtxId: split.ntxId, tabPosition: 0 });

            // What closing the main pane alone does first: its split takes the tab over.
            appContext.triggerCommand("noteContextReorder", {
                ntxIdsInOrder: ntxIdsOf(a, split, b),
                oldMainNtxId: a.ntxId ?? undefined,
                newMainNtxId: split.ntxId ?? undefined
            });
            expect([ a.mainNtxId, split.mainNtxId ]).toEqual([ split.ntxId, null ]);
            await tm.removeNoteContext(a.ntxId);
            expect(tm.children).toEqual([ split, b ]);

            await tm.reopenLastTabCommand();
            appContext.removeHandler("contextsReopened", reopened);
            expect(tm.children).toEqual([ a, split, b ]);
            expect([ a.mainNtxId, split.mainNtxId ]).toEqual([ null, a.ntxId ]);
            expect(reopened).toHaveBeenLastCalledWith({ mainNtxId: a.ntxId, tabPosition: 0 });
        });
    });

    it("follows the order of the tab row and of the panes", async () => {
        const [ a, b, c ] = await openNotes(tm, "noteA", "noteB", "noteC");
        const split = await openSplit(tm, a, "workspace");

        tm.tabReorderEvent({ ntxIdsInOrder: ntxIdsOf(c, a, b) });
        expect(tm.children).toEqual([ c, a, split, b ]);

        tm.noteContextReorderEvent({ ntxIdsInOrder: ntxIdsOf(c, split, a, b) });
        expect(tm.children).toEqual([ c, split, a, b ]);
        expect(split.mainNtxId).toBe(a.ntxId);

        // A pane that becomes the main one takes over the other panes of the tab with it.
        const other = await openSplit(tm, a, "noteC");
        tm.noteContextReorderEvent({
            ntxIdsInOrder: ntxIdsOf(c, split, a, other, b),
            oldMainNtxId: a.ntxId ?? undefined, newMainNtxId: split.ntxId ?? undefined
        });
        expect([ split, a, other, b ].map((nc) => nc.mainNtxId))
            .toEqual([ null, split.ntxId, split.ntxId, null ]);
    });

    it("steps through the tabs around the ends, to the pane last used in each", async () => {
        await tm.activateNextTabCommand();
        await tm.activatePreviousTabCommand();
        expect(tm.activeNtxId).toBeNull();

        const [ a, b, c ] = await openNotes(tm, "noteA", "noteB", "noteC");
        const split = await openSplit(tm, a, "workspace");
        await tm.activateNoteContext(split.ntxId);

        await tm.activatePreviousTabCommand();
        expect(tm.activeNtxId).toBe(c.ntxId);
        await tm.activatePreviousTabCommand();
        expect(tm.activeNtxId).toBe(b.ntxId);
        await tm.activateNextTabCommand();
        await tm.activateNextTabCommand();
        expect(tm.activeNtxId).toBe(split.ntxId);

        // The remembered pane is closed, and then the whole tab.
        await tm.removeNoteContext(split.ntxId);
        await tm.activateNoteContext(b.ntxId);
        a.lastActiveNtxId = split.ntxId;
        await tm.activateTabContext(a.ntxId);
        expect(tm.activeNtxId).toBe(a.ntxId);
        await tm.activateTabContext("already-gone");
        await tm.activateTabContext(null);
        await tm.activateNoteContext(null);
        expect(tm.activeNtxId).toBe(a.ntxId);
        expect(logError).toHaveBeenCalledOnce();
    });

    it("titles the window after the active note, also once froca is rebuilt", async () => {
        const [ a, b ] = await openNotes(tm, "noteA", "noteB");
        document.title = "untouched";
        const loadResults = new LoadResults([]);
        loadResults.addNote("noteA", "server");
        await tm.entitiesReloadedEvent({ loadResults });
        expect(document.title).toBe("untouched");

        // The rebuild after an unlock brings the titles of the protected notes.
        if (a.note && b.note) [ a.note.title, b.note.title ] = [ "New A", "New B" ];
        await tm.frocaReloadedEvent();
        expect(document.title).toBe("New B - Trilium Notes");
    });

    it("opens no window for an empty last tab, which stays where it is", async () => {
        const openInWindow = vi.spyOn(tm, "triggerCommand").mockReturnValue(undefined);
        const empty = await tm.openEmptyTab();
        await tm.moveTabToNewWindowCommand({ ntxId: empty.ntxId ?? "" });
        expect(openInWindow).not.toHaveBeenCalled();
        expect(tm.children).toEqual([ empty ]);
    });

    it("opens an empty tab for the new tab command", async () => {
        const [ a ] = await openNotes(tm, "noteA");
        tm.openNewTabCommand();
        await vi.waitFor(() => expect(tm.activeNtxId).not.toBe(a.ntxId));
        expect(shownNotes(tm)).toEqual([ "noteA", null ]);
        expect(tm.getActiveContext()?.isEmpty()).toBe(true);
    });

    describe("pinning", () => {
        it("moves a pinned tab to the front with its splits; refuses an empty one", async () => {
            const [ a, b ] = await openNotes(tm, "noteA", "noteB");
            const split = await openSplit(tm, b, "noteC");
            const empty = await tm.openEmptyTab();
            const pinStateChanged = vi.fn();
            appContext.registerHandler("tabPinStateChanged", pinStateChanged);

            // The command of a split pins its whole tab.
            await tm.pinTabCommand({ ntxId: split.ntxId ?? "" });
            expect(tm.children).toEqual([ b, split, a, empty ]);
            expect([ b.pinned, split.pinned ]).toEqual([ true, false ]);

            await tm.pinTabCommand({ ntxId: b.ntxId ?? "" });
            await tm.pinTabCommand({ ntxId: empty.ntxId ?? "" });
            await tm.pinTabCommand({ ntxId: "already-gone" });
            appContext.removeHandler("tabPinStateChanged", pinStateChanged);
            expect(empty.pinned).toBe(false);
            expect(pinStateChanged)
                .toHaveBeenCalledExactlyOnceWith({ ntxId: b.ntxId, pinned: true });
        });

        it("unpins a tab whose note is deleted, and follows the active note's title", async () => {
            const [ a, b ] = await openNotes(tm, "noteA", "noteB");
            for (const { ntxId } of [ a, b ]) await tm.pinTabCommand({ ntxId: ntxId ?? "" });
            const loadResults = new LoadResults([
                { entityName: "notes", entityId: "noteA", entity: { isDeleted: true } },
                { entityName: "notes", entityId: "noteB", entity: { isDeleted: false } }
            ] as unknown as ConstructorParameters<typeof LoadResults>[0]);
            loadResults.addNote("noteA", "server");
            loadResults.addNote("noteB", "server");
            if (b.note) b.note.title = "Renamed";

            await tm.handleEvent("entitiesReloaded", { loadResults });

            expect([ a.pinned, a.noteId ]).toEqual([ false, null ]);
            expect([ b.pinned, b.noteId ]).toEqual([ true, "noteB" ]);
            expect(document.title).toBe("Renamed - Trilium Notes");
        });
    });
});

/** Opens each note in a tab of its own and leaves the last one active. */
async function openNotes(tm: TabManager, ...noteIds: string[]) {
    const contexts: NoteContext[] = [];
    for (const noteId of noteIds) {
        contexts.push(await tm.openContextWithNote(`root/${noteId}`, { activate: true }));
    }
    return contexts;
}

/** Opens a note in a split of the tab `main`, after its last pane. */
async function openSplit(tm: TabManager, main: NoteContext, noteId: string) {
    const split = await tm.openContextWithNote(`root/${noteId}`, { mainNtxId: main.ntxId });
    tm.reorderPinnedFirst();
    return split;
}

function shownNotes(tm: TabManager) {
    return tm.children.map((nc) => nc.noteId);
}

function ntxIdsOf(...contexts: NoteContext[]) {
    return contexts.map((nc) => nc.ntxId ?? "");
}

function savedTab(
    ntxId: string, notePath: string, state: Partial<NoteContextState> = {}
): NoteContextState {
    return {
        ntxId, notePath, mainNtxId: null, hoistedNoteId: "root", active: false, viewScope: {},
        ...state
    };
}

function loadSavedTabs(tabs: NoteContextState[]) {
    options.load({ openNoteContexts: JSON.stringify(tabs) });
}

/** Places a note of `froca` under a second parent. */
function cloneNote(noteId: string, parentNoteId: string) {
    const branchId = `${parentNoteId}_${noteId}`;
    froca.branches[branchId] = new FBranch(froca, {
        branchId, noteId, parentNoteId, notePosition: 0, fromSearchNote: false
    });
    froca.getNoteFromCache(parentNoteId)?.addChild(noteId, branchId, false);
    froca.getNoteFromCache(noteId)?.addParent(parentNoteId, branchId, false);
}
