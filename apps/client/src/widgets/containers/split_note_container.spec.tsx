import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext, { type EventData } from "../../components/app_context";
import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import type TabManager from "../../components/tab_manager";
import LoadResults from "../../services/load_results";
import { dragGutter, placeAt } from "../../test/drag_gutter";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type NoteSplitPane from "../note_wrapper";
import type { NoteSplitPart } from "../note_wrapper";
import { useNoteContext } from "../react/hooks/note_context";
import BasicWidget from "../basic_widget";
import { ParentComponent } from "../react/react_utils";
import NoteSplitPanes from "./NoteSplitPanes";
import SplitNoteContainer from "./split_note_container";

describe("SplitNoteContainer", () => {
    let noteContexts: NoteContext[];
    let removeNoteContext: ReturnType<typeof vi.fn>;

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.className = "";
    });

    beforeEach(() => {
        noteContexts = [];
        removeNoteContext = vi.fn();

        // Only the lookups the container makes while opening, closing and moving splits.
        appContext.tabManager = {
            activeNtxId: null,
            noteContexts,
            getActiveMainContext: () => noteContexts[0],
            getMainNoteContexts: () => noteContexts.filter((c) => c.isMainContext()),
            getNoteContextById: (ntxId: string) => noteContexts.find((c) => c.ntxId === ntxId),
            activateNoteContext: () => {},
            removeNoteContext
        } as unknown as TabManager;
    });

    /** Renders the panes, and returns the container that handles their events. */
    function renderContainer(createParts: () => NoteSplitPart[] = () => []) {
        const parent = new Component();
        act(() => { renderInto((
            <ParentComponent.Provider value={parent}>
                <NoteSplitPanes createParts={createParts} />
            </ParentComponent.Provider>
        )); });
        const [ container ] = parent.children;
        if (!(container instanceof SplitNoteContainer)) throw new Error("The container is not a child of its parent.");
        return container;
    }

    /** Opens one tab: the first id becomes its main context, the rest its splits. */
    async function openSplits(ntxIds: string[], createParts?: () => NoteSplitPart[]) {
        const container = renderContainer(createParts);

        for (const [ index, ntxId ] of ntxIds.entries()) {
            const noteContext = new NoteContext(ntxId, "root", index === 0 ? null : ntxIds[0]);
            noteContexts.push(noteContext);
            await container.newNoteContextCreatedEvent({ noteContext });
        }

        return container;
    }

    it("keeps its splits between the caret stops at both of its ends", async () => {
        const container = await openSplits([ "split-a", "split-b" ]);

        const children = [ ...container.$widget[0].children ];
        expect(children.map((child) => child.getAttribute("data-ntx-id") ?? child.className))
            .toEqual([ "caret-stop", "split-a", "split-b", "caret-stop" ]);
    });

    it("stops delivering events to a split once its tab is closed", async () => {
        const container = await openSplits([ "split-a", "split-b" ]);
        const [ staysOpen, getsClosed ] = container.children;

        // Stands in for what useTriliumEvent registers on a widget: the board's entitiesReloaded
        // subscription is one of these, and it is what redraws a board nobody can see.
        const openHandler = vi.fn();
        const closedHandler = vi.fn();
        staysOpen.registerHandler("entitiesReloaded", openHandler);
        getsClosed.registerHandler("entitiesReloaded", closedHandler);

        container.noteContextRemovedEvent({ ntxIds: [ "split-b" ] });
        await container.handleEvent("entitiesReloaded", { loadResults: new LoadResults([]) });

        expect(openHandler).toHaveBeenCalledOnce();
        expect(closedHandler).not.toHaveBeenCalled();
        expect(container.children).toHaveLength(1);
    });

    it("unmounts the React widgets of a split once its tab is closed", async () => {
        let isMounted = false;

        function Probe() {
            // A layout effect rather than useEffect: it runs during the commit, so the probe is
            // mounted by the time render() returns, with no scheduled work to flush first.
            useLayoutEffect(() => {
                isMounted = true;
                return () => { isMounted = false; };
            }, []);

            return <div className="probe" />;
        }

        const container = await openSplits(
            [ "split-a" ],
            () => [ <Probe /> ]);
        expect(isMounted).toBe(true);

        container.noteContextRemovedEvent({ ntxIds: [ "split-a" ] });

        // Detaching the widget stops the events; only unmounting releases the Preact tree and the
        // DOM it still points at.
        expect(isMounted).toBe(false);
    });

    it("keeps the note of a background tab from its panes until the tab is shown", async () => {
        function Probe() {
            const { note } = useNoteContext();
            return <div className="probe">{note?.noteId ?? ""}</div>;
        }

        const container = renderContainer(() => [ <Probe /> ]);

        // A shown tab, then a background tab of two splits, each opened on a note as loadTabs() does:
        // openEmptyTab() creates the pane, then setNote() switches it to the note.
        const panes = [
            new NoteContext("shown"),
            new NoteContext("background"),
            new NoteContext("background-split", "root", "background")
        ];
        await act(async () => {
            for (const noteContext of panes) {
                noteContext.setEmpty();
                noteContexts.push(noteContext);
                await container.newNoteContextCreatedEvent({ noteContext });

                const { noteId } = buildNote({ id: `${noteContext.ntxId}-note`, title: "Note" });
                noteContext.notePath = noteId;
                noteContext.noteId = noteId;
                await container.handleEvent("noteSwitched", { noteContext, notePath: noteId });
            }
        });

        const findPane = (ntxId: string) => container.$widget.find(`[data-ntx-id="${ntxId}"]`);
        const readProbe = (ntxId: string) => {
            const $probe = findPane(ntxId).find(".probe");
            expect($probe).toHaveLength(1);
            return $probe.text();
        };
        expect(readProbe("shown")).toBe("shown-note");
        expect(readProbe("background")).toBe("");
        expect(readProbe("background-split")).toBe("");
        // Stylesheets select the panes of a tab by this class, also before the tab is shown.
        expect(findPane("background").hasClass("note-split")).toBe(true);
        expect(findPane("background-split").hasClass("note-split")).toBe(true);

        // Focusing either split shows the whole tab.
        appContext.tabManager.getActiveMainContext = () => panes[1];
        await act(async () => {
            await container.handleEvent("activeContextChanged", { noteContext: panes[2] });
        });

        expect(readProbe("background")).toBe("background-note");
        expect(readProbe("background-split")).toBe("background-split-note");
    });

    it("renders the tabs next to the active one on mobile, a while after it is shown", async () => {
        function Probe() {
            const { note } = useNoteContext();
            return <div className="probe">{note?.noteId ?? ""}</div>;
        }

        // The container imports it on mobile; loaded here, the fake timers alone pace the rendering.
        await import("../mobile_widgets/tab_swipe.js");
        const { device } = window.glob;
        window.glob.device = "mobile";
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        try {
            const container = renderContainer(() => [ <Probe /> ]);
            // The first tab is active: the second is next to it, and the last is not, around the end.
            const tabs = [ "first", "second", "third", "fourth" ].map((ntxId) => new NoteContext(ntxId));
            await act(async () => {
                for (const noteContext of tabs) {
                    noteContext.setEmpty();
                    noteContexts.push(noteContext);
                    await container.newNoteContextCreatedEvent({ noteContext });

                    const { noteId } = buildNote({ id: `${noteContext.ntxId}-note`, title: "Note" });
                    noteContext.notePath = noteId;
                    noteContext.noteId = noteId;
                    await container.handleEvent("noteSwitched", { noteContext, notePath: noteId });
                }
                await container.handleEvent("activeContextChanged", { noteContext: tabs[0] });
            });

            const readProbes = () => tabs.map(({ ntxId }) => container.$widget.find(`[data-ntx-id="${ntxId}"] .probe`).text());
            expect(readProbes()).toEqual([ "first-note", "", "", "" ]);

            // Another activation starts the wait again.
            await act(async () => {
                await vi.advanceTimersByTimeAsync(900);
                await container.handleEvent("activeContextChanged", { noteContext: tabs[0] });
                await vi.advanceTimersByTimeAsync(900);
            });
            expect(readProbes()).toEqual([ "first-note", "", "", "" ]);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(100);
            });
            expect(readProbes()).toEqual([ "first-note", "second-note", "", "" ]);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
            // Still hidden: only the active tab is shown.
            expect(container.$widget.find("[data-ntx-id=second]").hasClass("hidden-ext")).toBe(true);

            await act(async () => {
                await vi.advanceTimersByTimeAsync(5000);
            });
            expect(readProbes()).toEqual([ "first-note", "second-note", "", "" ]);
        } finally {
            vi.useRealTimers();
            window.glob.device = device;
        }
    });

    it("hands each pane its note once, however often its tab is shown", async () => {
        const container = await openSplits([ "split-a", "split-b" ]);
        const background = new NoteContext("background");
        noteContexts.push(background);
        await container.newNoteContextCreatedEvent({ noteContext: background });
        const panes = container.children as NoteSplitPane[];
        const received = panes.map((pane) => vi.spyOn(pane, "handleEvent"));
        const events = () => received.map((spy) => spy.mock.calls.map(([ name ]) => name));

        // The panes of the active tab got theirs as they were created.
        for (const noteContext of [ noteContexts[1], background, background ]) {
            await container.handleEvent("activeContextChanged", { noteContext });
        }
        expect(events()).toEqual([
            [ "activeContextChanged" ], [ "activeContextChanged" ],
            [ "setNoteContext", "activeContextChanged" ]
        ]);
    });

    it("leaves the background tabs alone on desktop", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        try {
            const container = await openSplits([ "shown" ]);
            const background = new NoteContext("background");
            noteContexts.push(background);
            await container.newNoteContextCreatedEvent({ noteContext: background });
            await container.handleEvent("activeContextChanged", { noteContext: noteContexts[0] });

            await vi.advanceTimersByTimeAsync(5000);
            expect(container.$widget.find("[data-ntx-id=background]").hasClass("empty-note")).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    describe("opening a split", () => {
        const activateNoteContext = vi.fn();
        const openEmptyTab = vi.fn();
        let container: SplitNoteContainer;

        beforeEach(async () => {
            vi.clearAllMocks();
            container = await openSplits([ "split-a", "split-b" ]);
            openEmptyTab.mockImplementation(async (
                _ntxId: null, hoistedNoteId: string, mainNtxId: string
            ) => {
                const noteContext = new NoteContext("created", hoistedNoteId, mainNtxId);
                vi.spyOn(noteContext, "setNote").mockResolvedValue(undefined);
                noteContexts.push(noteContext);
                await container.newNoteContextCreatedEvent({ noteContext });
                return noteContext;
            });
            Object.assign(appContext.tabManager, {
                activateNoteContext, openEmptyTab, children: noteContexts,
                getActiveContext: () => ({ hoistedNoteId: "activeHoist" })
            });
        });

        const paneIds = () => container.$widget.children("[data-ntx-id]").toArray()
            .map((pane) => pane.getAttribute("data-ntx-id"));

        it("places it after the pane that asks for it, with the note in it", async () => {
            const triggerCommand = vi.spyOn(container, "triggerCommand");
            const viewScope = { viewMode: "source" } as const;
            await container.openNewNoteSplitEvent({
                ntxId: "split-a", notePath: "root/note", viewScope
            });

            expect(openEmptyTab).toHaveBeenCalledExactlyOnceWith(null, "activeHoist", "split-a");
            expect(paneIds()).toEqual([ "split-a", "created", "split-b" ]);
            expect(triggerCommand).toHaveBeenCalledWith("noteContextReorder",
                { ntxIdsInOrder: [ "split-a", "created", "split-b" ] });
            expect(activateNoteContext).toHaveBeenCalledExactlyOnceWith("created");
            expect(noteContexts[2].setNote)
                .toHaveBeenCalledExactlyOnceWith("root/note", { viewScope });
        });

        it("opens an empty one without a note, in the hoisting it is given", async () => {
            await container.openNewNoteSplitEvent({
                ntxId: "split-b", notePath: null, hoistedNoteId: "ownHoist"
            } as unknown as EventData<"openNewNoteSplit">);
            expect(openEmptyTab).toHaveBeenCalledWith(null, "ownHoist", "split-a");
            expect(paneIds()).toEqual([ "split-a", "split-b", "created" ]);
            expect(noteContexts[2].setNote).not.toHaveBeenCalled();
            expect(noteContexts[2].isEmpty()).toBe(true);
        });

        it("reuses the other split on mobile, which has room for two", async () => {
            const { device } = window.glob;
            window.glob.device = "mobile";
            try {
                const setNote = vi.spyOn(noteContexts[1], "setNote").mockResolvedValue(undefined);
                await container.openNewNoteSplitEvent({ ntxId: "split-a", notePath: "root/note" });
                expect(openEmptyTab).not.toHaveBeenCalled();
                expect(activateNoteContext).toHaveBeenCalledExactlyOnceWith("split-b");
                expect(setNote).toHaveBeenCalledOnce();

                // A tab with a single pane gets its second one.
                container.noteContextRemovedEvent({ ntxIds: [ "split-b" ] });
                noteContexts.length = 1;
                await container.openNewNoteSplitEvent({ ntxId: "split-a", notePath: "root/note" });
                expect(openEmptyTab).toHaveBeenCalledOnce();
            } finally {
                window.glob.device = device;
            }
        });

        it("opens nothing without an active tab", async () => {
            vi.spyOn(console, "warn").mockReturnValue(undefined);
            noteContexts.length = 0;
            await container.openNewNoteSplitEvent({ ntxId: "split-a", notePath: "root/note" });
            expect(openEmptyTab).not.toHaveBeenCalled();
            expect(activateNoteContext).not.toHaveBeenCalled();
        });
    });

    it("activates a pane on a click in it", async () => {
        const container = await openSplits([ "split-a", "split-b" ]);
        const activate = vi.spyOn(appContext.tabManager, "activateNoteContext")
            .mockResolvedValue(undefined);
        container.$widget.find("[data-ntx-id=split-b]").trigger("click");
        expect(activate).toHaveBeenCalledExactlyOnceWith("split-b");
    });

    it("puts reopened panes back where they were", async () => {
        const container = await openSplits([ "split-a", "split-b", "split-c" ]);
        const paneIds = () => container.$widget.children("[data-ntx-id]").toArray()
            .map((pane) => pane.getAttribute("data-ntx-id"));

        container.contextsReopenedEvent({
            ntxId: "split-c", mainNtxId: "split-a", tabPosition: 0, afterNtxId: "split-a"
        });
        expect(paneIds()).toEqual([ "split-a", "split-c", "split-b" ]);

        // A whole tab goes before the pane that follows it in the tab manager.
        noteContexts.unshift(...noteContexts.splice(2, 1));
        container.contextsReopenedEvent({ mainNtxId: "split-c", tabPosition: 0 });
        expect(paneIds()).toEqual([ "split-c", "split-a", "split-b" ]);

        // The last one stays at the end.
        container.contextsReopenedEvent({ mainNtxId: "split-b", tabPosition: 2 });
        expect(paneIds()).toEqual([ "split-c", "split-a", "split-b" ]);
    });

    it("hands the tab over to the next split when its main one is closed", async () => {
        const container = await openSplits([ "split-a", "split-b", "split-c" ]);
        const triggerCommand = vi.spyOn(container, "triggerCommand");
        await container.closeThisNoteSplitCommand({ ntxId: "split-a" });
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("noteContextReorder", {
            ntxIdsInOrder: [ "split-a", "split-b", "split-c" ],
            oldMainNtxId: "split-a", newMainNtxId: "split-b"
        });
        expect(removeNoteContext).toHaveBeenCalledExactlyOnceWith("split-a");

        // The pane of a pinned tab stays, and keeps its place as the main one.
        noteContexts[0].pinned = true;
        await container.closeThisNoteSplitCommand({ ntxId: "split-a" });
        await container.closeThisNoteSplitCommand({ ntxId: "gone" });
        expect(triggerCommand).toHaveBeenCalledOnce();
        expect(removeNoteContext).toHaveBeenCalledOnce();
    });

    it("shows the splits of the active tab, and marks its active, last and translucent ones", async () => {
        const container = await openSplits([ "split-a", "split-b" ]);
        const background = new NoteContext("background");
        noteContexts.push(background);
        await container.newNoteContextCreatedEvent({ noteContext: background });
        const classesOf = (ntxId: string) => [ "visible", "hidden-ext", "active", "last-visible", "bgfx" ]
            .filter((cls) => container.$widget.find(`[data-ntx-id="${ntxId}"]`).hasClass(cls));
        const bodyMarks = () => [ "first-split-bgfx", "last-split-bgfx" ]
            .filter((cls) => document.body.classList.contains(cls));

        appContext.tabManager.activeNtxId = "split-a";
        const photo = buildNote({ title: "Photo", type: "image" });
        const text = buildNote({ title: "Plain", type: "text" });
        vi.spyOn(noteContexts[0], "note", "get").mockReturnValue(photo);
        vi.spyOn(noteContexts[1], "note", "get").mockReturnValue(text);
        await container.handleEvent("noteSwitched", { noteContext: noteContexts[0], notePath: photo.noteId });
        await container.handleEvent("noteSwitched", { noteContext: noteContexts[1], notePath: text.noteId });
        expect(classesOf("split-a")).toEqual([ "visible", "active", "bgfx" ]);
        expect(classesOf("split-b")).toEqual([ "visible", "last-visible" ]);
        expect(classesOf("background")).toEqual([ "hidden-ext", "bgfx" ]);
        expect(container.$widget.hasClass("multiple-splits")).toBe(true);
        expect(bodyMarks()).toEqual([ "first-split-bgfx" ]);

        appContext.tabManager.getActiveMainContext = () => background;
        appContext.tabManager.activeNtxId = "background";
        await container.handleEvent("activeContextChanged", { noteContext: background });
        expect(classesOf("split-a")).toEqual([ "hidden-ext", "bgfx" ]);
        expect(classesOf("split-b")).toEqual([ "hidden-ext" ]);
        expect(classesOf("background")).toEqual([ "visible", "active", "last-visible", "bgfx" ]);
        expect(container.$widget.hasClass("multiple-splits")).toBe(false);
        expect(bodyMarks()).toEqual([ "first-split-bgfx", "last-split-bgfx" ]);
    });

    it("writes no class of a pane while its classes stay the same", async () => {
        const container = await openSplits([ "split-a", "split-b" ]);
        container.refresh();
        const observer = new MutationObserver(() => {});
        observer.observe(container.$widget[0], { attributes: true, subtree: true });
        await container.handleEvent("activeContextChanged", { noteContext: noteContexts[0] });
        const unchanged = observer.takeRecords();
        appContext.tabManager.activeNtxId = "split-b";
        container.refresh();
        const changed = observer.takeRecords();
        observer.disconnect();

        expect(unchanged).toEqual([]);
        // `preact/compat` writes a class twice, as `class` and as `className`.
        expect(new Set(changed.map(({ target }) => (target as HTMLElement).dataset.ntxId))).toEqual(new Set([ "split-b" ]));
    });

    it("has a pane on the page, in its container, by the time its parts hear of it", async () => {
        const heard: [ string, boolean ][] = [];
        class Part extends BasicWidget {
            doRender() {
                this.$widget = $("<div>");
            }
            async handleEventInChildren(name: string) {
                heard.push([ name, !!this.$widget[0].closest("body .note-split[data-ntx-id=split-a]") ]);
            }
        }
        await openSplits([ "split-a" ], () => [ new Part() ]);
        expect(heard).toEqual([ [ "initialRenderComplete", true ], [ "setNoteContext", true ] ]);
    });

    it("leaves every other pane and its gutter in place when it moves one", async () => {
        const container = await openSplits([ "split-a", "split-b", "split-c" ]);
        for (const [ ntxId, mainNtxId ] of [ [ "other", null ], [ "other-split", "other" ] ] as const) {
            const noteContext = new NoteContext(ntxId, "root", mainNtxId);
            noteContexts.push(noteContext);
            await container.newNoteContextCreatedEvent({ noteContext });
        }
        container.refresh();
        const observer = new MutationObserver(() => {});
        observer.observe(container.$widget[0], { childList: true });
        // As when a closed split is opened again: it comes last, then goes back to its place.
        const reopened = new NoteContext("reopened", "root", "split-a");
        noteContexts.push(reopened);
        await container.newNoteContextCreatedEvent({ noteContext: reopened });
        container.contextsReopenedEvent({
            ntxId: "reopened", mainNtxId: "split-a", tabPosition: 0, afterNtxId: "split-a"
        });
        const removed = observer.takeRecords().flatMap((record) => [ ...record.removedNodes ]);
        observer.disconnect();

        expect(removed.map((node) => (node as HTMLElement).dataset.ntxId)).toEqual([ "reopened" ]);
        const order = container.$widget.children(":not(.caret-stop)").toArray()
            .map((child) => child.dataset.ntxId ?? "|");
        expect(order).toEqual([ "split-a", "|", "reopened", "|", "split-b", "|", "split-c", "other", "other-split" ]);
    });

    it("tells the side panes how many splits are shown", async () => {
        const hosts = [ "left-pane-host", "right-pane-host" ].map((id) => {
            const host = document.body.appendChild(document.createElement("div"));
            host.id = id;
            return host;
        });
        const counts = () => hosts.map((host) => host.style.getPropertyValue("--shown-splits"));
        try {
            const container = await openSplits([ "split-a", "split-b" ]);
            container.refresh();
            expect(counts()).toEqual([ "2", "2" ]);
            container.noteContextRemovedEvent({ ntxIds: [ "split-b" ] });
            expect(counts()).toEqual([ "1", "1" ]);
        } finally {
            for (const host of hosts) host.remove();
        }
    });

    it("separates the shown panes by gutters, which share the width between their two panes", async () => {
        const container = await openSplits([ "split-a", "split-b", "split-c" ]);
        const order = () => container.$widget.children(":not(.caret-stop)").toArray()
            .map((child) => child.dataset.ntxId ?? "|");
        container.refresh();
        expect(order()).toEqual([ "split-a", "|", "split-b", "|", "split-c" ]);

        const pane = (ntxId: string) => container.$widget.find(`[data-ntx-id=${ntxId}]`)[0];
        const weights = () => container.$widget.children(".visible").toArray()
            .map((el) => Number(el.style.getPropertyValue("--split-weight")));
        const [ first, second ] = container.$widget.children(".gutter").toArray();
        placeAt(pane("split-a"), 0, 400);
        placeAt(first, 400, 5);
        placeAt(pane("split-b"), 405, 400);
        placeAt(second, 805, 5);
        placeAt(pane("split-c"), 810, 400);
        dragGutter(second, 100);
        expect(weights()).toEqual([ 1, 1.25, 0.75 ]);
        // A pane keeps at least 150 px.
        dragGutter(first, -390);
        expect(weights()).toEqual([ 0.375, 1.625, 1 ]);

        // The others keep their proportions when a pane closes, and its gutter goes with it. Their
        // average is 1 again, which is the weight of a pane opened later.
        container.noteContextRemovedEvent({ ntxIds: [ "split-b" ] });
        expect(order()).toEqual([ "split-a", "|", "split-c" ]);
        expect(weights()).toEqual([ 0.5455, 1.4545 ]);
        container.noteContextRemovedEvent({ ntxIds: [ "split-c" ] });
        expect(weights()).toEqual([ 1 ]);

        appContext.tabManager.getActiveMainContext = () => null;
        container.refresh();
        expect(order()).toEqual([ "split-a" ]);
    });

    it("keeps the elements and the widgets of a split whose tab changes its main one", async () => {
        const mounts = vi.fn();
        function Probe() {
            useLayoutEffect(mounts, []);
            return <div className="probe" />;
        }
        const container = await openSplits([ "split-a", "split-b" ], () => [ <Probe /> ]);
        const [ kept ] = container.$widget.find("[data-ntx-id=split-b]").toArray();
        const probe = kept.querySelector(".probe");
        expect(mounts).toHaveBeenCalledTimes(2);

        // What `noteContextReorder` and the removal of the main context do.
        noteContexts.shift();
        noteContexts[0].mainNtxId = null;
        container.noteContextRemovedEvent({ ntxIds: [ "split-a" ] });

        expect(container.$widget.children("[data-ntx-id]").toArray()).toEqual([ kept ]);
        expect(kept.classList.contains("visible")).toBe(true);
        expect(kept.querySelector(".probe")).toBe(probe);
        expect(mounts).toHaveBeenCalledTimes(2);
    });

    it("places the parts of a split between a caret stop at each of its ends", async () => {
        const container = await openSplits([ "split-a" ], () => [ <p />, <hr /> ]);
        const [ pane ] = container.$widget.find("[data-ntx-id=split-a]").toArray();
        expect([ ...pane.children ].map((child) => child.className.split(" ").includes("caret-stop") || child.tagName))
            .toEqual([ true, "P", "HR", true ]);
        for (const stop of pane.querySelectorAll(".caret-stop")) {
            expect(stop.getAttribute("aria-hidden")).toBe("true");
            expect(stop.textContent).toBe("\u200B");
        }
        // How `appContext.getComponentByEl()` and `triggerLegacyCommand()` find the component.
        expect($(pane).prop("component")).toBe(container.children[0]);
        expect(pane.dataset.componentId).toBe(container.children[0].componentId);
    });

    it("keeps the rest of a split when one of its parts fails to render", async () => {
        const logRenderingError = vi.spyOn(BasicWidget.prototype, "logRenderingError").mockReturnValue(undefined);
        class Broken extends BasicWidget {
            render(): JQuery<HTMLElement> {
                throw new Error("broken");
            }
        }
        const container = await openSplits([ "split-a" ], () => [ new Broken(), <p /> ]);
        expect(container.$widget.find("[data-ntx-id=split-a] > p")).toHaveLength(1);
        expect(logRenderingError).toHaveBeenCalledExactlyOnceWith(new Error("broken"));
        logRenderingError.mockRestore();
    });

    it("releases the focus and the selection inside a split it hides, and no others", async () => {
        const container = await openSplits([ "split-a" ], () => [ <p><input />Inside</p> ]);
        container.refresh();
        const inside = container.$widget.find("input")[0];
        const insideText = inside.nextSibling as Text;
        const outside = document.createElement("input");
        const outsideText = document.createTextNode("Outside");
        document.body.append(outside, outsideText);
        const selection = document.getSelection();
        const activeMainContext = vi.spyOn(appContext.tabManager, "getActiveMainContext");
        const show = (isShown: boolean) => {
            activeMainContext.mockReturnValue(isShown ? noteContexts[0] : null);
            container.refresh();
        };

        outside.focus();
        selection?.collapse(outsideText, 1);
        show(false);
        expect(document.activeElement).toBe(outside);
        expect(selection?.anchorNode).toBe(outsideText);

        show(true);
        inside.focus();
        selection?.collapse(insideText, 1);
        expect(document.activeElement).toBe(inside);
        show(false);
        expect(document.activeElement).toBe(document.body);
        expect(selection?.rangeCount).toBe(0);
        outside.remove();
        outsideText.remove();
    });

    describe("keyboard actions", () => {
        it("closes the active split, leaving a tab that has no split alone", async () => {
            const container = await openSplits([ "split-a", "split-b" ]);
            // a second tab, whose single pane is not a split
            noteContexts.push(new NoteContext("other-tab"));

            await container.closeActiveNoteSplitEvent({ ntxId: "split-b" });
            expect(removeNoteContext).toHaveBeenCalledWith("split-b");

            removeNoteContext.mockClear();
            await container.closeActiveNoteSplitEvent({ ntxId: "other-tab" });
            expect(removeNoteContext).not.toHaveBeenCalled();
        });

        it("moves the active split within its tab, but not past either end of it", async () => {
            const container = await openSplits([ "split-a", "split-b" ]);
            noteContexts.push(new NoteContext("other-tab"));
            // two empty splits swap to nothing, so give every pane a note
            for (const noteContext of noteContexts) {
                noteContext.noteId = "note";
            }

            const triggerCommand = vi.spyOn(container, "triggerCommand");

            await container.moveActiveNoteSplitLeftEvent({ ntxId: "split-b" });
            expect(triggerCommand).toHaveBeenCalledWith("noteContextReorder",
                expect.objectContaining({ ntxIdsInOrder: [ "split-b", "split-a", "other-tab" ] }));

            triggerCommand.mockClear();
            // split-b is the last pane of its tab -- moving it right would drag it into the next tab
            await container.moveActiveNoteSplitRightEvent({ ntxId: "split-b" });
            // and split-a is the first pane of the window
            await container.moveActiveNoteSplitLeftEvent({ ntxId: "split-a" });
            // other-tab is the last pane of all, so there is no neighbour to read, let alone swap
            await container.moveActiveNoteSplitRightEvent({ ntxId: "other-tab" });
            expect(triggerCommand).not.toHaveBeenCalled();
        });

        it("activates the moved split, and names the panes only of a new main one", async () => {
            const container = await openSplits([ "split-a", "split-b", "split-c" ]);
            const activate = vi.spyOn(appContext.tabManager, "activateNoteContext")
                .mockResolvedValue(undefined);
            const triggerCommand = vi.spyOn(container, "triggerCommand");
            const paneIds = () => container.$widget.children("[data-ntx-id]").toArray()
                .map((pane) => pane.getAttribute("data-ntx-id"));

            // Two empty splits look the same in either order.
            await container.moveActiveNoteSplitRightEvent({ ntxId: "split-b" });
            expect(triggerCommand).not.toHaveBeenCalled();

            noteContexts[1].noteId = "note";
            await container.moveActiveNoteSplitRightEvent({ ntxId: "split-b" });
            expect(triggerCommand).toHaveBeenLastCalledWith("noteContextReorder", {
                ntxIdsInOrder: [ "split-a", "split-c", "split-b" ],
                oldMainNtxId: null, newMainNtxId: null
            });
            expect(paneIds()).toEqual([ "split-a", "split-c", "split-b" ]);
            expect(activate).toHaveBeenLastCalledWith("split-b");

            // The model is unchanged here, as nothing answers the reorder.
            await container.moveActiveNoteSplitLeftEvent({ ntxId: "split-b" });
            expect(triggerCommand).toHaveBeenLastCalledWith("noteContextReorder", {
                ntxIdsInOrder: [ "split-b", "split-a", "split-c" ],
                oldMainNtxId: "split-a", newMainNtxId: "split-b"
            });
            expect(activate).toHaveBeenLastCalledWith("split-b");
        });

        it("reports a move aimed at a pane that is not open", async () => {
            const container = await openSplits([ "split-a", "split-b" ]);
            const logError = vi.fn();
            vi.stubGlobal("logError", logError);
            const triggerCommand = vi.spyOn(container, "triggerCommand");

            // the pane can close between the keypress and the handler
            await container.moveActiveNoteSplitLeftEvent({ ntxId: "already-gone" });

            expect(logError).toHaveBeenCalled();
            expect(triggerCommand).not.toHaveBeenCalled();
        });
    });
});
