/**
 * Regression test for the dashboard (and other collection views) intermittently not refreshing
 * after a note is dragged in from the tree.
 *
 * `useNoteIds` refreshes its id list by calling `note.getChildNoteIdsWithArchiveFiltering()`, which
 * does a server round-trip (archive filtering search). Several refreshes can be in flight at once
 * (initial mount, an `entitiesReloaded` from the clone, an `includeArchived` change). Without
 * sequencing, whichever server response lands *last* wins — so a stale, pre-clone result can clobber
 * the fresh post-clone one, leaving the new widget invisible until a manual reload. The hook guards
 * against this by only committing the most recently issued refresh.
 */
import { deferred } from "@triliumnext/commons/src/lib/utils.js";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import type { EntityChange } from "../../server_types";
import content_renderer from "../../services/content_renderer";
import froca from "../../services/froca";
import LoadResults from "../../services/load_results";
import { buildNote, buildNotes } from "../../test/easy-froca";
import { ParentComponent } from "../react/react_utils";
import type { ViewTypeOptions } from "./interface";
import { CustomNoteList, isNoteContentReady, shouldRenderNoteList, useNoteIds, useViewModeConfig } from "./NoteList";

const wsHandlers = vi.hoisted(() => new Set<(message: unknown) => void>());
vi.mock("../../services/ws", () => {
    const ws = {
        subscribeToMessages: (handler: (message: unknown) => void) => wsHandlers.add(handler),
        unsubscribeToMessage: (handler: (message: unknown) => void) => wsHandlers.delete(handler)
    };
    return { default: ws, ...ws };
});

let currentNoteIds: string[] = [];

// The child ids below stand for real notes: a collection view resolves the ids it is given through
// froca.getNotes(), which round-trips to the server for anything the mock does not hold.
buildNotes([
    { id: "child-a", title: "Child A" },
    { id: "child-b", title: "Child B" },
    { id: "child-new", title: "Child New" }
]);

/** Drains the chained awaits in `refreshNoteIds` (getNoteIds → search promise → setNoteIds). */
async function flushMicrotasks() {
    await new Promise((resolve) => setTimeout(resolve));
}

/** Renders `useNoteIds` and exposes its current value through the module-level `currentNoteIds`. */
function Harness({ note, viewType = "dashboard" }: { note: FNote; viewType?: ViewTypeOptions }) {
    currentNoteIds = useNoteIds(note, viewType, "ntx-1").noteIds;
    return null;
}

function branchEntitiesReloaded(parentNoteId: string, childNoteId: string) {
    const branchId = `br-${childNoteId}`;
    const loadResults = new LoadResults([
        {
            entityName: "branches",
            entityId: branchId,
            entity: { branchId, parentNoteId, noteId: childNoteId },
            componentId: "comp-1"
        } as unknown as EntityChange
    ]);
    loadResults.addBranch(branchId, "comp-1");
    return loadResults;
}

describe("isNoteContentReady", () => {
    it("waits until the note's type widget shows it and has loaded what it loads", () => {
        const note = buildNote({ title: "Note", type: "text" });
        const loaded = { state: "loaded", retry: () => {} } as const;
        const loading = { state: "loading", retry: () => {} } as const;

        // The type is resolved, but the widget has not received the note yet.
        expect(isNoteContentReady(note, loaded, undefined)).toBe(false);
        expect(isNoteContentReady(note, loaded, { noteId: "previous" })).toBe(false);
        // The widget shows the note and is still fetching its content.
        expect(isNoteContentReady(note, loading, { noteId: note.noteId })).toBe(false);
        expect(isNoteContentReady(note, loaded, { noteId: note.noteId })).toBe(true);
        // A failed load does not hold the list back, though a widget that draws its content then
        // never reports it shown.
        expect(isNoteContentReady(note, { state: "error", retry: () => {} }, undefined)).toBe(true);
    });
});

describe("shouldRenderNoteList", () => {
    const searchNote = buildNote({ title: "Search", type: "search" });

    it("draws a saved search's results for the printer, though nothing on screen scrolled to them", () => {
        expect(shouldRenderNoteList(searchNote, "searchPreview", false, "screen")).toBe(false);
        expect(shouldRenderNoteList(searchNote, "searchPreview", false, "print")).toBe(true);
        expect(shouldRenderNoteList(searchNote, "searchPreview", true, "screen")).toBe(true);
    });

    it("draws a book and a full-height view without waiting to be scrolled to", () => {
        const book = buildNote({ title: "Book", type: "book" });
        expect(shouldRenderNoteList(book, "list", false, "screen")).toBe(true);
        expect(shouldRenderNoteList(searchNote, "calendar", false, "screen")).toBe(true);
    });
});

describe("useNoteIds refresh race", () => {
    let container: HTMLElement | undefined;

    beforeEach(() => {
        currentNoteIds = [];
    });

    afterEach(() => {
        if (container) {
            render(null, container);
            container.remove();
            container = undefined;
        }
    });

    function setup() {
        const note = buildNote({ title: "Dashboard", type: "book" });

        // Each refresh's child-id lookup hangs until the test resolves it, so resolution order is
        // fully controllable (it stands in for a slow/variable-latency server search).
        const pending: ReturnType<typeof deferred<string[]>>[] = [];
        note.getChildNoteIdsWithArchiveFiltering = vi.fn(() => {
            const d = deferred<string[]>();
            pending.push(d);
            return d;
        });

        const parent = new Component();
        container = document.createElement("div");
        document.body.appendChild(container);

        return { note, pending, parent, container };
    }

    it("commits the newest refresh even when an older one resolves last", async () => {
        const { note, pending, parent, container } = setup();

        // Mount issues the first refresh (reflecting the pre-clone child set).
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Harness note={note} />
                </ParentComponent.Provider>,
                container
            );
        });

        // The clone arrives as an entitiesReloaded with a branch under this note, issuing a second refresh.
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", {
                loadResults: branchEntitiesReloaded(note.noteId, "child-new")
            });
        });

        expect(pending).toHaveLength(2);

        // The newer refresh resolves first with the post-clone set...
        await act(async () => {
            pending[1].resolve(["child-new"]);
            await flushMicrotasks();
        });
        // ...then the stale one resolves with the pre-clone set and must NOT clobber it.
        await act(async () => {
            pending[0].resolve([]);
            await flushMicrotasks();
        });

        expect(currentNoteIds).toEqual(["child-new"]);
    });

    it("applies a single refresh's result normally", async () => {
        const { note, pending, parent, container } = setup();

        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Harness note={note} />
                </ParentComponent.Provider>,
                container
            );
        });

        expect(pending).toHaveLength(1);
        await act(async () => {
            pending[0].resolve(["child-a", "child-b"]);
            await flushMicrotasks();
        });

        expect(currentNoteIds).toEqual(["child-a", "child-b"]);
    });

    it("hands React a fresh array when froca's live children array is mutated in place", async () => {
        // The `includeArchived`/hidden/search paths of getChildNoteIdsWithArchiveFiltering return
        // froca's *live* `note.children` array, which `addChild` mutates in place on a clone. If the
        // hook re-published that same reference, React's Object.is bail-out would skip the update and
        // downstream effects (note resolution, grid reconcile) would never see the new child.
        const note = buildNote({ title: "Dashboard", type: "book" });
        const liveChildren = [ "child-a", "child-b" ];
        note.getChildNoteIdsWithArchiveFiltering = vi.fn(async () => liveChildren);

        const parent = new Component();
        const mountPoint = document.createElement("div");
        container = mountPoint;
        document.body.appendChild(mountPoint);

        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Harness note={note} />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        // Drain the mount refresh's async chain (effect → getNoteIds → setNoteIds).
        await act(async () => {
            await flushMicrotasks();
        });
        expect(currentNoteIds).toEqual([ "child-a", "child-b" ]);
        // Must be a copy, not froca's internal array.
        expect(currentNoteIds).not.toBe(liveChildren);
        const afterMount = currentNoteIds;

        // Simulate the clone: addChild pushes into the same array, then an entitiesReloaded arrives.
        liveChildren.push("child-new");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", {
                loadResults: branchEntitiesReloaded(note.noteId, "child-new")
            });
            await flushMicrotasks();
        });

        expect(currentNoteIds).toEqual([ "child-a", "child-b", "child-new" ]);
        // A new reference is what makes React/`useEffect([noteIds])` downstream actually re-run.
        expect(currentNoteIds).not.toBe(afterMount);
    });
});

describe("useNoteIds nesting depth", () => {
    async function renderNoteIds(viewType: ViewTypeOptions, labels: Record<string, string> = {}) {
        const note = buildNote({
            title: "Collection",
            type: "book",
            ...labels,
            children: [{
                id: "nested-0",
                title: "Depth 0",
                children: [{
                    id: "nested-1",
                    title: "Depth 1",
                    children: [{ id: "nested-2", title: "Depth 2" }]
                }]
            }]
        });
        const mountPoint = document.createElement("div");
        currentNoteIds = [];
        await act(async () => {
            render(
                <ParentComponent.Provider value={new Component()}>
                    <Harness note={note} viewType={viewType} />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        await act(async () => {
            await flushMicrotasks();
        });
        await act(async () => {
            render(null, mountPoint);
        });
        return currentNoteIds;
    }

    it("limits the calendar, geo map and board subtree to #maxNestingDepth", async () => {
        for (const viewType of [ "calendar", "geoMap", "board" ] as const) {
            expect(await renderNoteIds(viewType)).toEqual([ "nested-0", "nested-1", "nested-2" ]);
            expect(await renderNoteIds(viewType, { "#maxNestingDepth": "0" })).toEqual([ "nested-0" ]);
            expect(await renderNoteIds(viewType, { "#maxNestingDepth": "1" }))
                .toEqual([ "nested-0", "nested-1" ]);
        }
    });

    it("gives the tasks view only the direct children", async () => {
        expect(await renderNoteIds("tasks", { "#includeArchived": "" })).toEqual([ "nested-0" ]);
    });

    it("follows a #maxNestingDepth changed while the collection is shown", async () => {
        const note = buildNote({
            title: "Map",
            type: "book",
            "#maxNestingDepth": "0",
            children: [{
                id: "live-0",
                title: "Depth 0",
                children: [{ id: "live-1", title: "Depth 1" }]
            }]
        });
        const parent = new Component();
        const mountPoint = document.createElement("div");
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Harness note={note} viewType="geoMap" />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        await act(async () => {
            await flushMicrotasks();
        });
        expect(currentNoteIds).toEqual([ "live-0" ]);

        // The label changes as a sync or the properties dialog would change it.
        const label = note.getOwnedLabel("maxNestingDepth");
        if (!label) throw new Error("no #maxNestingDepth label");
        label.value = "1";
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: label.attributeId,
            entity: {
                attributeId: label.attributeId, noteId: note.noteId, type: "label",
                name: "maxNestingDepth", value: "1", isDeleted: false
            },
            componentId: "comp-1"
        } as unknown as EntityChange ]);
        loadResults.addAttribute(label.attributeId, "comp-1");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults });
        });
        await act(async () => {
            await flushMicrotasks();
        });
        expect(currentNoteIds).toEqual([ "live-0", "live-1" ]);

        await act(async () => {
            render(null, mountPoint);
        });
    });

    it("counts an imported subtree's depth from the collection", async () => {
        const note = buildNote({
            title: "Map",
            type: "book",
            "#maxNestingDepth": "0",
            children: [
                { id: "import-existing", title: "Existing" },
                {
                    id: "import-root",
                    title: "Imported",
                    children: [{ id: "import-child", title: "Imported child" }]
                }
            ]
        });
        // Other modules, such as `services/import.ts`, subscribe as well; only the hook's handlers run.
        const otherHandlers = new Set(wsHandlers);
        const mountPoint = document.createElement("div");
        await act(async () => {
            render(
                <ParentComponent.Provider value={new Component()}>
                    <Harness note={note} viewType="geoMap" />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        await act(async () => {
            await flushMicrotasks();
        });
        expect(currentNoteIds).toEqual([ "import-existing", "import-root" ]);

        await act(async () => {
            const hookHandlers = [ ...wsHandlers ].filter((handler) => !otherHandlers.has(handler));
            expect(hookHandlers).toHaveLength(1);
            for (const handler of hookHandlers) {
                handler({
                    type: "taskSucceeded",
                    taskType: "importNotes",
                    result: { parentNoteId: note.noteId, importedNoteId: "import-root" }
                });
            }
            await flushMicrotasks();
        });
        expect(currentNoteIds).toEqual([ "import-existing", "import-root" ]);

        await act(async () => {
            render(null, mountPoint);
        });
    });
});

describe("useNoteIds refresh triggers", () => {
    it("reads the notes again only for a change that concerns the collection", async () => {
        const note = buildNote({ title: "Search", type: "search" });
        let shown = [ "child-a" ];
        const getNoteIds = vi.fn(async () => shown);
        note.getChildNoteIdsWithArchiveFiltering = getNoteIds;
        const parent = new Component();
        const otherHandlers = new Set(wsHandlers);
        const mountPoint = document.createElement("div");
        await act(async () => render(
            <ParentComponent.Provider value={parent}>
                <Harness note={note} />
            </ParentComponent.Provider>,
            mountPoint
        ));
        await act(flushMicrotasks);
        expect(currentNoteIds).toEqual([ "child-a" ]);

        /** Makes the change, and says whether the notes were read again for it. */
        const readsAgainFor = async (change: () => unknown) => {
            getNoteIds.mockClear();
            await act(async () => {
                await change();
                await flushMicrotasks();
            });
            return getNoteIds.mock.calls.length > 0;
        };
        const reordered = (noteId: string) => {
            const loadResults = new LoadResults([]);
            loadResults.addNoteReordering(noteId, "comp-1");
            return parent.handleEvent("entitiesReloaded", { loadResults });
        };
        const imported = (message: object) => {
            for (const handler of wsHandlers) {
                if (!otherHandlers.has(handler)) {
                    handler({ taskType: "importNotes", type: "taskSucceeded", ...message });
                }
            }
        };
        const branchAdded = (parentNoteId: string) => parent.handleEvent(
            "entitiesReloaded", { loadResults: branchEntitiesReloaded(parentNoteId, "child-new") });

        shown = [ "child-a", "child-b" ];
        expect(await readsAgainFor(() => parent.handleEvent("searchRefreshed", { ntxId: "other" })))
            .toBe(false);
        expect(currentNoteIds).toEqual([ "child-a" ]);
        expect(await readsAgainFor(() => parent.handleEvent("searchRefreshed", { ntxId: "ntx-1" })))
            .toBe(true);
        expect(currentNoteIds).toEqual([ "child-a", "child-b" ]);

        expect(await readsAgainFor(() => reordered("elsewhere"))).toBe(false);
        expect(await readsAgainFor(() => reordered(note.noteId))).toBe(true);
        expect(await readsAgainFor(() => branchAdded("elsewhere"))).toBe(false);
        expect(await readsAgainFor(() => branchAdded("child-b"))).toBe(true);

        const result = { parentNoteId: "child-b", importedNoteId: "child-new" };
        expect(await readsAgainFor(() => imported({ result }))).toBe(true);
        for (const message of [
            { result: { ...result, parentNoteId: "elsewhere" } },
            { result: { parentNoteId: "child-b" } },
            { result, type: "taskProgressCount" },
            { result, taskType: "deleteNotes" }
        ]) {
            expect(await readsAgainFor(() => imported(message))).toBe(false);
        }

        await act(async () => render(null, mountPoint));
        expect([ ...wsHandlers ].every((handler) => otherHandlers.has(handler))).toBe(true);
    });
});

describe("useNoteIds unarchiving", () => {
    it("shows a direct child of a dashboard again once it is unarchived", async () => {
        const note = buildNote({
            title: "Dashboard",
            type: "book",
            children: [
                { id: "unarchive-kept", title: "Kept" },
                { id: "unarchive-back", title: "Back" }
            ]
        });
        // Stands in for the archive filtering search, with "Back" archived at first.
        let shownNoteIds = [ "unarchive-kept" ];
        note.getChildNoteIdsWithArchiveFiltering = vi.fn(async () => shownNoteIds);

        const noteIds = await unarchiveWhileShown(note, "dashboard", "unarchive-back", () => {
            shownNoteIds = [ "unarchive-kept", "unarchive-back" ];
        });
        expect(noteIds).toEqual([ "unarchive-kept", "unarchive-back" ]);

        // Only the archived label decides whether a note is listed.
        const unchanged = await unarchiveWhileShown(note, "dashboard", "unarchive-back", () => {
            shownNoteIds = [];
        }, "color");
        expect(unchanged).toEqual([ "unarchive-kept", "unarchive-back" ]);
    });

    it("shows a nested note of a calendar again once it is unarchived", async () => {
        const note = buildNote({
            title: "Calendar",
            type: "book",
            children: [{
                id: "unarchive-folder",
                title: "Folder",
                children: [{ id: "unarchive-nested", title: "Nested" }]
            }]
        });
        // Stands in for the subtree walk, with "Nested" archived at first.
        let shownNoteIds = [ "unarchive-folder" ];
        note.getSubtreeNoteIds = vi.fn(async () => shownNoteIds);

        const noteIds = await unarchiveWhileShown(note, "calendar", "unarchive-nested", () => {
            shownNoteIds = [ "unarchive-folder", "unarchive-nested" ];
        });
        expect(noteIds).toEqual([ "unarchive-folder", "unarchive-nested" ]);
    });

    /**
     * Shows the collection, unarchives `noteId` as the server reports it (the `#archived` label
     * deleted) and returns the note ids the collection shows afterwards. The label can be another.
     */
    async function unarchiveWhileShown(
        note: FNote, viewType: ViewTypeOptions, noteId: string, unarchive: () => void,
        name = "archived"
    ) {
        const parent = new Component();
        const mountPoint = document.createElement("div");
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Harness note={note} viewType={viewType} />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        await act(async () => {
            await flushMicrotasks();
        });

        unarchive();
        const attributeId = `archived-${noteId}`;
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: attributeId,
            entity: {
                attributeId, noteId, type: "label", name, value: "", isDeleted: true
            },
            componentId: "comp-1"
        } as unknown as EntityChange ]);
        loadResults.addAttribute(attributeId, "comp-1");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults });
        });
        await act(async () => {
            await flushMicrotasks();
        });

        const noteIds = currentNoteIds;
        await act(async () => {
            render(null, mountPoint);
        });
        return noteIds;
    }
});

describe("useViewModeConfig view type switch", () => {
    it("never hands a view the config of the view type it replaced", async () => {
        const note = buildNote({ title: "Collection", type: "book" });
        const stored: Record<string, object> = {
            "geoMap.json": { view: { center: [ 0, 0 ], zoom: 3 } },
            "table.json": { tableData: { columns: [] } }
        };
        note.getAttachmentsByRole = vi.fn(async () => Object.entries(stored).map(([ title, config ]) => ({
            attachmentId: title,
            title,
            getBlob: async () => ({ content: JSON.stringify(config) })
        }))) as unknown as FNote["getAttachmentsByRole"];

        const seen: { viewType: ViewTypeOptions; config: object | undefined }[] = [];
        function ConfigProbe({ viewType }: { viewType: ViewTypeOptions }) {
            seen.push({ viewType, config: useViewModeConfig<object>(note, viewType)?.config });
            return null;
        }

        const mountPoint = document.createElement("div");
        const renderProbe = async (viewType: ViewTypeOptions) => {
            await act(async () => {
                render(
                    <ParentComponent.Provider value={new Component()}>
                        <ConfigProbe viewType={viewType} />
                    </ParentComponent.Provider>,
                    mountPoint
                );
            });
            await act(async () => {
                await flushMicrotasks();
            });
        };

        await renderProbe("geoMap");
        expect(seen.at(-1)?.config).toEqual(stored["geoMap.json"]);

        await renderProbe("table");
        expect(seen.at(-1)?.config).toEqual(stored["table.json"]);
        const tableConfigs = seen.filter((entry) => entry.viewType === "table").map((entry) => entry.config);
        expect(tableConfigs.filter((config) => config !== undefined))
            .toEqual(tableConfigs.filter((config) => config !== undefined).map(() => stored["table.json"]));

        await act(async () => {
            render(null, mountPoint);
        });
    });

    it("takes a config changed elsewhere, but not the echo of its own", async () => {
        const note = buildNote({ title: "Collection", type: "book" });
        let content = JSON.stringify({ zoom: 1 });
        const getAttachments = vi.fn(async () => [ {
            attachmentId: "map", title: "geoMap.json", getBlob: async () => ({ content })
        } ]);
        note.getAttachmentsByRole = getAttachments as unknown as FNote["getAttachmentsByRole"];
        const saveAttachment = vi.spyOn(froca, "saveAttachment").mockResolvedValue(undefined);

        let current: ReturnType<typeof useViewModeConfig<object>>;
        function ConfigProbe() {
            current = useViewModeConfig<object>(note, "geoMap");
            return null;
        }
        const parent = new Component();
        const mountPoint = document.createElement("div");
        await act(async () => render(
            <ParentComponent.Provider value={parent}><ConfigProbe /></ParentComponent.Provider>,
            mountPoint
        ));
        await act(flushMicrotasks);
        expect(current?.config).toEqual({ zoom: 1 });

        const attachmentReloaded = async (title: string, ownerId = note.noteId) => {
            const loadResults = new LoadResults([]);
            loadResults.addAttachmentRow({ attachmentId: "map", ownerId, title } as never);
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
                await flushMicrotasks();
            });
        };

        content = JSON.stringify({ zoom: 2 });
        await attachmentReloaded("table.json");
        await attachmentReloaded("geoMap.json", "elsewhere");
        expect(current?.config).toEqual({ zoom: 1 });
        await attachmentReloaded("geoMap.json");
        expect(current?.config).toEqual({ zoom: 2 });

        // A view keeps the very object it saved when its own write comes back.
        const own = { zoom: 3 };
        await act(async () => {
            current?.storeFn(own);
            await flushMicrotasks();
        });
        expect(saveAttachment).toHaveBeenCalledWith(note.noteId, expect.objectContaining({
            title: "geoMap.json", content: JSON.stringify(own)
        }));
        content = JSON.stringify(own);
        await attachmentReloaded("geoMap.json");
        expect(current?.config).toBe(own);

        saveAttachment.mockRestore();
        await act(async () => render(null, mountPoint));
    });

    it("ignores a restore that resolves after the view type it was for was replaced", async () => {
        const note = buildNote({ title: "Collection", type: "book" });
        const stored: Record<string, object> = {
            "geoMap.json": { view: { center: [ 0, 0 ], zoom: 3 } },
            "table.json": { tableData: { columns: [] } }
        };
        const pending: ReturnType<typeof deferred<void>>[] = [];
        note.getAttachmentsByRole = vi.fn(async () => {
            const gate = deferred<void>();
            pending.push(gate);
            await gate;
            return Object.entries(stored).map(([ title, config ]) => ({
                attachmentId: title,
                title,
                getBlob: async () => ({ content: JSON.stringify(config) })
            }));
        }) as unknown as FNote["getAttachmentsByRole"];

        let latest: object | undefined;
        function ConfigProbe({ viewType }: { viewType: ViewTypeOptions }) {
            latest = useViewModeConfig<object>(note, viewType)?.config;
            return null;
        }

        const mountPoint = document.createElement("div");
        for (const viewType of [ "geoMap", "table" ] as const) {
            await act(async () => {
                render(
                    <ParentComponent.Provider value={new Component()}>
                        <ConfigProbe viewType={viewType} />
                    </ParentComponent.Provider>,
                    mountPoint
                );
            });
        }
        const [ geoMapRestore, tableRestore ] = pending;
        if (!geoMapRestore || !tableRestore) throw new Error("expected two pending restores");

        await act(async () => {
            tableRestore.resolve();
            await flushMicrotasks();
        });
        expect(latest).toEqual(stored["table.json"]);

        await act(async () => {
            geoMapRestore.resolve();
            await flushMicrotasks();
        });
        expect(latest).toEqual(stored["table.json"]);

        await act(async () => {
            render(null, mountPoint);
        });
    });

    it("keeps the next note's config when the view it replaced saves on its way out", async () => {
        const withConfig = (title: string, viewType: ViewTypeOptions, config: object) => {
            const note = buildNote({ title, type: "book" });
            note.getAttachmentsByRole = vi.fn(async () => [ {
                attachmentId: `${title}-${viewType}`,
                title: `${viewType}.json`,
                getBlob: async () => ({ content: JSON.stringify(config) })
            } ]) as unknown as FNote["getAttachmentsByRole"];
            return note;
        };
        const tableConfig = { tableData: { columns: [] } };
        const presentationConfig = { slide: 2 };
        const table = withConfig("Places", "table", tableConfig);
        const presentation = withConfig("Slides", "presentation", presentationConfig);
        const saveAttachment = vi.spyOn(froca, "saveAttachment").mockResolvedValue(undefined as never);

        let latest: ReturnType<typeof useViewModeConfig<object>>;
        function ConfigProbe({ note, viewType }: { note: FNote; viewType: ViewTypeOptions }) {
            latest = useViewModeConfig<object>(note, viewType);
            return null;
        }
        const mountPoint = document.createElement("div");
        const renderProbe = async (note: FNote, viewType: ViewTypeOptions) => {
            await act(async () => {
                render(
                    <ParentComponent.Provider value={new Component()}>
                        <ConfigProbe note={note} viewType={viewType} />
                    </ParentComponent.Provider>,
                    mountPoint
                );
            });
            await act(async () => {
                await flushMicrotasks();
            });
        };

        await renderProbe(table, "table");
        const saveTableConfig = latest?.storeFn;
        expect(saveTableConfig).toBeDefined();
        await renderProbe(presentation, "presentation");
        expect(latest?.config).toEqual(presentationConfig);

        await act(async () => {
            saveTableConfig?.({ tableData: { columns: [ { field: "title" } ] } });
            await flushMicrotasks();
        });
        expect(latest?.config).toEqual(presentationConfig);
        expect(saveAttachment).toHaveBeenCalledWith(table.noteId,
            expect.objectContaining({ title: "table.json" }));

        await act(async () => {
            render(null, mountPoint);
        });
        saveAttachment.mockRestore();
    });
});

/**
 * Regression test for #7901: the legacy list/grid views defer rendering until the widget scrolls
 * into view via an IntersectionObserver. The observer's first callback fires right after
 * `observe()` and reports `isIntersecting: false` while the widget is hidden (background tab) or
 * below the viewport. The observer must keep observing through such callbacks — disconnecting on
 * the first callback regardless of visibility left the cards permanently unrendered.
 */
describe("CustomNoteList visibility latch", () => {
    class MockIntersectionObserver {
        static instances: MockIntersectionObserver[] = [];
        observe = vi.fn();
        disconnect = vi.fn();

        constructor(readonly callback: IntersectionObserverCallback) {
            MockIntersectionObserver.instances.push(this);
        }

        fire(isIntersecting: boolean) {
            this.callback(
                [{ isIntersecting } as IntersectionObserverEntry],
                this as unknown as IntersectionObserver
            );
        }
    }

    let container: HTMLElement | undefined;

    let realIntersectionObserver: typeof IntersectionObserver;

    beforeEach(() => {
        MockIntersectionObserver.instances = [];
        realIntersectionObserver = window.IntersectionObserver;
        window.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
    });

    afterEach(() => {
        window.IntersectionObserver = realIntersectionObserver;
        if (container) {
            render(null, container);
            container.remove();
            container = undefined;
        }
    });

    it("keeps observing after a non-intersecting callback and renders once visible", async () => {
        const note = buildNote({ title: "Parent", type: "text" });
        // A note froca holds, since the list renders it and asks froca for it by id.
        const child = buildNote({ title: "Child", type: "text" });
        note.getChildNoteIdsWithArchiveFiltering = vi.fn(async () => [ child.noteId ]);
        note.getAttachmentsByRole = vi.fn(async () => []);

        const parent = new Component();
        const mountPoint = document.createElement("div");
        container = mountPoint;
        document.body.appendChild(mountPoint);

        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <CustomNoteList
                        note={note}
                        viewType="grid"
                        isEnabled={true}
                        notePath={`root/${note.noteId}`}
                        ntxId="ntx-1"
                        media="screen"
                    />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        // The widget observes only after a 10ms delay (Firefox race workaround).
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 25));
        });

        const observer = MockIntersectionObserver.instances.find((o) => o.observe.mock.calls.length > 0);
        if (!observer) throw new Error("expected the note list to observe its widget element");

        // First callback while hidden/below the viewport: must not give up.
        await act(async () => observer.fire(false));
        expect(observer.disconnect).not.toHaveBeenCalled();
        expect(mountPoint.querySelector(".note-list-widget-content")).toBeNull();

        // Scrolled into view: renders and stops observing.
        await act(async () => observer.fire(true));
        expect(observer.disconnect).toHaveBeenCalled();
        expect(mountPoint.querySelector(".note-list-widget-content")).not.toBeNull();
    });

    it("waits for the note content before observing, and drops the latch only for another note", async () => {
        const note = buildNote({ title: "Parent", type: "text" });
        // A note froca holds, since the list renders it and asks froca for it by id.
        const child = buildNote({ title: "Child", type: "text" });
        note.getChildNoteIdsWithArchiveFiltering = vi.fn(async () => [ child.noteId ]);
        note.getAttachmentsByRole = vi.fn(async () => []);

        const parent = new Component();
        const mountPoint = document.createElement("div");
        container = mountPoint;
        document.body.appendChild(mountPoint);

        const renderList = async (contentReady: boolean, shownNote = note) => {
            await act(async () => {
                render(
                    <ParentComponent.Provider value={parent}>
                        <CustomNoteList
                            note={shownNote}
                            viewType="grid"
                            isEnabled={true}
                            contentReady={contentReady}
                            notePath={`root/${shownNote.noteId}`}
                            ntxId="ntx-1"
                            media="screen"
                        />
                    </ParentComponent.Provider>,
                    mountPoint
                );
            });
            // Let the 10ms observe delay (Firefox race workaround) elapse.
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 25));
            });
        };

        // While the content is loading the widget still sits inside the viewport, so observing
        // now would latch it visible on effectively every note.
        await renderList(false);
        expect(MockIntersectionObserver.instances.every((o) => o.observe.mock.calls.length === 0)).toBe(true);

        // Content loaded: observe, and render once actually visible.
        await renderList(true);
        const observer = MockIntersectionObserver.instances.find((o) => o.observe.mock.calls.length > 0);
        if (!observer) throw new Error("expected the note list to observe once the content loaded");
        await act(async () => observer.fire(true));
        expect(mountPoint.querySelector(".note-list-widget-content")).not.toBeNull();

        // The editor fetching the same note's content again leaves the rendered list in place.
        await renderList(false);
        expect(mountPoint.querySelector(".note-list-widget-content")).not.toBeNull();
        await renderList(true);
        expect(mountPoint.querySelector(".note-list-widget-content")).not.toBeNull();

        // Another note resets the latch, so its list waits for its own content.
        const other = buildNote({ title: "Other", type: "text" });
        other.getChildNoteIdsWithArchiveFiltering = vi.fn(async () => [ child.noteId ]);
        other.getAttachmentsByRole = vi.fn(async () => []);
        await renderList(false, other);
        expect(mountPoint.querySelector(".note-list-widget-content")).toBeNull();

        // Coming back to the first note waits for its content again too.
        await renderList(true, other);
        await renderList(false);
        expect(mountPoint.querySelector(".note-list-widget-content")).toBeNull();
    });
});

describe("CustomNoteList printing", () => {
    it("reports a printed list ready only with the notes its archive search returns (#13203)", async () => {
        const note = buildNote({ title: "Collection", type: "book" });
        const child = buildNote({ title: "Child", type: "text" });
        const noteIdsLoad = deferred<string[]>();
        note.getChildNoteIdsWithArchiveFiltering = vi.fn(() => noteIdsLoad);
        note.getAttachmentsByRole = vi.fn(async () => []);
        const getRenderedContent = vi.spyOn(content_renderer, "getRenderedContent").mockImplementation(async () => {
            const contentEl = document.createElement("div");
            contentEl.textContent = "Child content";
            return { $renderedContent: $(contentEl), type: "text" };
        });

        // Loaded ahead, so that the lazy view mounts as soon as the list allows it.
        await import("./legacy/ListPrintView");

        const mountPoint = document.createElement("div");
        document.body.appendChild(mountPoint);
        const sectionsAtReady: number[] = [];
        const onReady = vi.fn(() => {
            sectionsAtReady.push(mountPoint.querySelectorAll("section.note").length);
        });

        try {
            await act(async () => {
                render(
                    <ParentComponent.Provider value={new Component()}>
                        <CustomNoteList
                            note={note}
                            viewType="list"
                            isEnabled={true}
                            notePath={`root/${note.noteId}`}
                            ntxId="print"
                            highlightedTokens={null}
                            media="print"
                            onReady={onReady}
                        />
                    </ParentComponent.Provider>,
                    mountPoint
                );
            });
            // The view config restores, and a view mounted now has time to come out of `Suspense`
            // and render, while the archive search is still under way.
            await vi.waitFor(() => expect(note.getAttachmentsByRole).toHaveBeenCalled());
            await settle();
            expect(onReady).not.toHaveBeenCalled();

            noteIdsLoad.resolve([ child.noteId ]);
            await settle();
            expect(onReady).toHaveBeenCalledOnce();
            expect(sectionsAtReady[0]).toBe(1);
            expect(mountPoint.querySelector(`#note-${child.noteId}`)?.textContent).toContain("Child content");
        } finally {
            getRenderedContent.mockRestore();
            await act(async () => {
                render(null, mountPoint);
            });
            mountPoint.remove();
        }
    });

    it("prints a view without a layout for paper as it shows on screen", async () => {
        const note = buildNote({ title: "Deck", type: "book", "#viewType": "presentation" });
        note.getAttachmentsByRole = vi.fn(async () => []);
        await import("./presentation");
        const mountPoint = document.createElement("div");
        document.body.appendChild(mountPoint);
        const onReady = vi.fn();
        const url = window.location.href;

        try {
            await act(async () => {
                render(
                    <ParentComponent.Provider value={new Component()}>
                        <CustomNoteList
                            note={note} viewType="presentation" isEnabled={true}
                            notePath={`root/${note.noteId}`} ntxId="print"
                            highlightedTokens={null} media="print" onReady={onReady}
                        />
                    </ParentComponent.Provider>,
                    mountPoint
                );
            });
            await vi.waitFor(() => expect(onReady).toHaveBeenCalled());
        } finally {
            await act(async () => {
                render(null, mountPoint);
            });
            mountPoint.remove();
            window.history.replaceState({}, "", url);
        }
    });

    /** Runs a few rounds of timers and renders, enough for a lazy view to mount and report. */
    async function settle() {
        for (let i = 0; i < 4; i++) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 25));
            });
        }
    }
});
