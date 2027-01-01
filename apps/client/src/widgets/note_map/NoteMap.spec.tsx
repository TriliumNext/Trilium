import { type ComponentProps, createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import FAttribute from "../../entities/fattribute";
import linkContextMenu from "../../menus/link_context_menu";
import attributes from "../../services/attributes";
import froca from "../../services/froca";
import hoistedNote from "../../services/hoisted_note";
import LoadResults from "../../services/load_results";
import noteAttributeCache from "../../services/note_attribute_cache";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { preloadDropdownPopups } from "../react/Dropdown";
import { ParentComponent } from "../react/react_utils";
import { loadNotesAndRelations } from "./data";
import { computeLayout } from "./layout";
import NoteMap, { getMapFigures } from "./NoteMap";
import { setupRendering } from "./rendering";
import type { NoteMapWidgetMode } from "./utils";

/**
 * The data each graph built so far was given, in the order the graphs were built, the names of the
 * other graph methods called, in order, with the last arguments of each, and the setter of the size
 * the map is measured at.
 */
const { graphDataCalls, graphCalls, graphArgs, sizeControl } = vi.hoisted(() => ({
    graphDataCalls: [] as unknown[][],
    graphCalls: [] as string[],
    graphArgs: new Map<string, unknown[]>(),
    sizeControl: { set: undefined as ((size: DOMRect) => void) | undefined }
}));

vi.mock("force-graph", () => ({
    // Every setter of the graph returns the graph, so a proxy that answers each with itself stands
    // in for the whole chainable API. `graphData()` records what the graph is given to draw, and
    // every other method its name.
    default: class {
        constructor() {
            const received: unknown[] = [];
            graphDataCalls.push(received);
            const graph: object = new Proxy(this, {
                get: (target, key) => {
                    if (key === "graphData") {
                        return (data: unknown) => {
                            received.push(data);
                            return graph;
                        };
                    }
                    if (key in target) return Reflect.get(target, key);
                    return (...args: unknown[]) => {
                        graphCalls.push(String(key));
                        graphArgs.set(String(key), args);
                        return graph;
                    };
                }
            });
            return graph;
        }
    }
}));
vi.mock("./data", () => ({ loadNotesAndRelations: vi.fn() }));
vi.mock("../react/hooks/dom", async (importOriginal) => {
    const { useState } = await import("preact/hooks");
    return {
        ...await importOriginal<object>(),
        useElementSize: () => {
            const [ size, setSize ] = useState<DOMRect | undefined>(undefined);
            sizeControl.set = setSize;
            return size;
        }
    };
});
// i18next is never initialized for these tests, so each string is its key and its parameters.
vi.mock("../../services/i18n", () => ({
    t: (key: string, params?: Record<string, unknown>) =>
        (params ? `${key} ${JSON.stringify(params)}` : key)
}));
vi.mock("./rendering", () => ({
    setupRendering: vi.fn(() => ({
        teardown: vi.fn(),
        frame: vi.fn(),
        zoomBy: vi.fn(),
        fitToView: vi.fn(),
        getStats: () => ({
            notes: 10, relations: 3, zoom: 1, drawTime: undefined, width: 800, height: 600, dpr: 1
        })
    }))
}));
vi.mock("./layout", async (importOriginal) => ({
    ...await importOriginal<object>(),
    computeLayout: vi.fn(async () => true)
}));
vi.mock("../../services/icon_glyphs", () => ({
    warmIconFonts: vi.fn(async () => {}),
    resolveIconGlyphs: vi.fn(() => new Map())
}));

beforeAll(() => preloadDropdownPopups());

describe("getMapFigures", () => {
    it("gives the lines and the size of the canvas, with the drawing time only if the map was drawn", () => {
        const stats = { notes: 4010, relations: 9223, zoom: 0.2345, drawTime: undefined as number | undefined, width: 800, height: 600, dpr: 2 };

        expect(getMapFigures(undefined)).toBeUndefined();
        expect(getMapFigures(stats)).toEqual({
            width: 800, height: 600, dpr: 2,
            lines: [
                false, "note_map.technical_info_notes {\"count\":4010}",
                "note_map.technical_info_relations {\"count\":9223}", "note_map.technical_info_zoom {\"zoom\":\"0.23\"}"
            ]
        });
        stats.drawTime = 2.26;
        expect(getMapFigures(stats)?.lines[0]).toBe("note_map.technical_info_drawing {\"time\":\"2.3\"}");
    });
});

describe("NoteMap", () => {
    beforeEach(() => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(4_001));
    });

    afterEach(() => {
        vi.mocked(setupRendering).mockClear();
        graphDataCalls.length = 0;
        graphCalls.length = 0;
        graphArgs.clear();
        vi.restoreAllMocks();
    });

    it("keeps the controls over a map with too many notes, and can always show it", async () => {
        const container = await renderMap({ id: "tooMany", title: "Map", type: "noteMap" });

        expect(container.querySelector(".note-map-type-controls")).not.toBeNull();
        expect(container.querySelector(".note-map-layout-controls")).not.toBeNull();
        const warning = container.querySelector(".note-map-too-many-notes");
        expect(warning?.textContent).toContain("\"count\":4001");
        expect(setupRendering).not.toHaveBeenCalled();

        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance").mockResolvedValue();
        const alwaysShow = findButton(container, "note_map.always-show");
        expect(alwaysShow).toBeDefined();
        await act(async () => alwaysShow?.click());
        expect(setBoolean).toHaveBeenCalledWith(
            expect.objectContaining({ noteId: "tooMany" }), "mapShowAllNotes", true);
    });

    it("draws a map with too many notes for this time only on Show map", async () => {
        const container = await renderMap({
            id: "showOnce", title: "Map", type: "noteMap", "#readOnly": ""
        });

        await act(async () => findButton(container, "note_map.show-anyway")?.click());
        await settle();
        expect(container.querySelector(".note-map-too-many-notes")).toBeNull();
        expect(setupRendering).toHaveBeenCalledTimes(1);

        // It was asked for the link map alone.
        await act(async () => container.querySelector<HTMLButtonElement>(
            "button[aria-label^='note-map.button-hierarchy ']")?.click());
        await settle();
        expect(container.querySelector(".note-map-too-many-notes")).not.toBeNull();
    });

    it("draws a map with too many notes straight away for #mapShowAllNotes", async () => {
        const container = await renderMap({
            id: "showAll", title: "Map", type: "noteMap", "#mapShowAllNotes": ""
        });

        expect(container.querySelector(".note-map-too-many-notes")).toBeNull();
        expect(setupRendering).toHaveBeenCalledTimes(1);
    });

    it("lays a large map out before the graph is given it, and shows the progress meanwhile", async () => {
        let finish: (finished: boolean) => void = () => {};
        vi.mocked(computeLayout).mockImplementationOnce((_data, options) => {
            options?.onProgress?.(0.42);
            return new Promise((resolve) => finish = resolve);
        });
        const container = await renderMap({
            id: "largeMap", title: "Map", type: "noteMap", "#mapShowAllNotes": ""
        });

        const progress = container.querySelector(".note-map-layout-progress");
        expect(progress?.textContent).toContain("\"percent\":40");
        expect(graphDataCalls.at(-1)).toEqual([]);

        await act(async () => finish(true));
        await settle();
        expect(container.querySelector(".note-map-layout-progress")).toBeNull();
        expect(graphDataCalls.at(-1)).toHaveLength(1);
        expect(vi.mocked(setupRendering).mock.results[0].value.frame).toHaveBeenCalledTimes(1);

        // The layout stops with the view.
        const signal = vi.mocked(computeLayout).mock.lastCall?.[1]?.signal;
        expect(signal?.aborted).toBe(false);
        act(() => render(null, container));
        expect(signal?.aborted).toBe(true);

        // A map under 500 notes is left to the graph to lay out.
        vi.mocked(computeLayout).mockClear();
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(499));
        await renderMap({ id: "smallMap", title: "Map", type: "noteMap" });
        expect(computeLayout).not.toHaveBeenCalled();
        expect(graphDataCalls.at(-1)).toHaveLength(1);
    });

    it("offers no lasting choice on a read-only note", async () => {
        const container = await renderMap({
            id: "readOnlyMap", title: "Map", type: "noteMap", "#readOnly": ""
        });

        expect(container.querySelector(".note-map-too-many-notes")).not.toBeNull();
        expect(findButton(container, "note_map.show-anyway")).toBeDefined();
        expect(findButton(container, "note_map.always-show")).toBeUndefined();
    });

    it("turns the note limit off and back on from the menu", async () => {
        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance").mockResolvedValue();
        const limited = await renderMap({ id: "limitedMap", title: "Map", type: "noteMap" });
        const limitToggle = await openNoteLimitToggle(limited);
        expect(limitToggle?.querySelector<HTMLInputElement>("input")?.checked).toBe(true);
        await act(async () => limitToggle?.click());
        expect(setBoolean).toHaveBeenLastCalledWith(
            expect.objectContaining({ noteId: "limitedMap" }), "mapShowAllNotes", true);

        const unlimited = await renderMap({
            id: "unlimitedMap", title: "Map", type: "noteMap", "#mapShowAllNotes": ""
        });
        const unlimitedToggle = await openNoteLimitToggle(unlimited);
        expect(unlimitedToggle?.querySelector<HTMLInputElement>("input")?.checked).toBe(false);
        await act(async () => unlimitedToggle?.click());
        expect(setBoolean).toHaveBeenLastCalledWith(
            expect.objectContaining({ noteId: "unlimitedMap" }), "mapShowAllNotes", false);
    });

    it("turns the limit back on after Show map, and over #mapShowAllNotes on a read-only note", async () => {
        vi.spyOn(attributes, "setBooleanWithInheritance").mockResolvedValue();
        const shownOnce = await renderMap({ id: "shownOnceMap", title: "Map", type: "noteMap" });
        await act(async () => findButton(shownOnce, "note_map.show-anyway")?.click());
        await settle();
        expect(shownOnce.querySelector(".note-map-too-many-notes")).toBeNull();
        const shownOnceToggle = await openNoteLimitToggle(shownOnce);
        expect(shownOnceToggle?.querySelector<HTMLInputElement>("input")?.checked).toBe(false);
        await act(async () => shownOnceToggle?.click());
        await settle();
        expect(shownOnce.querySelector(".note-map-too-many-notes")).not.toBeNull();

        const readOnly = await renderMap({
            id: "readOnlyAllMap", title: "Map", type: "noteMap", "#readOnly": "", "#mapShowAllNotes": ""
        });
        expect(readOnly.querySelector(".note-map-too-many-notes")).toBeNull();
        const readOnlyToggle = await openNoteLimitToggle(readOnly);
        expect(readOnlyToggle?.querySelector<HTMLInputElement>("input")?.checked).toBe(false);
        await act(async () => readOnlyToggle?.click());
        await settle();
        expect(readOnly.querySelector(".note-map-too-many-notes")).not.toBeNull();
    });

    it("lays the map out at the slider's link distance, also when it is moved while the map loads", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        await renderMap({ id: "smallDistanceMap", title: "Map", type: "noteMap" });
        expect(graphCalls).toContain("distance");

        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(4_001));
        vi.mocked(computeLayout).mockClear();
        let finish: (finished: boolean) => void = () => {};
        vi.mocked(computeLayout).mockImplementationOnce(() => new Promise((resolve) => finish = resolve));
        const container = await renderMap({
            id: "loadingDistanceMap", title: "Map", type: "noteMap", "#mapShowAllNotes": ""
        });
        expect(vi.mocked(computeLayout).mock.calls[0]?.[1]?.linkDistance).toBe(40);

        moveSlider(container, 70);
        await act(async () => finish(true));
        await settle();
        expect(vi.mocked(computeLayout).mock.calls.at(-1)?.[1]?.linkDistance).toBe(70);
    });

    it("stops laying the map out for the slider once the map is built again", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(4_001));
        const parent = new Component();
        const container = await renderMap({
            id: "relaidMap", title: "Map", type: "noteMap", "#mapShowAllNotes": ""
        }, parent);
        let signal: AbortSignal | undefined;
        vi.mocked(computeLayout).mockImplementationOnce((_data, options) => {
            signal = options?.signal;
            return new Promise(() => {});
        });
        moveSlider(container, 70);
        await settle();
        expect(signal?.aborted).toBe(false);

        await setLabel(parent, "relaidMap", "mapType", "tree");
        expect(signal?.aborted).toBe(true);
    });

    it("opens a note map note on its subtree links, with the two views", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        const parent = new Component();
        const container = await renderMap({ id: "sectionMap", title: "Map", type: "noteMap" }, parent);
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[2]).toBe("link");
        for (const view of [ "links", "hierarchy" ]) {
            expect(container.querySelector(`button[aria-label^='note-map.button-${view} ']`)).not.toBeNull();
        }
        expect(await openNoteLimitToggle(container)).toBeDefined();
        expect(findMenuItem("note_map.scope-linked")).toBeDefined();

        // Subtree links have no depth, so a `mapDepth` label does not load them again.
        const loads = vi.mocked(loadNotesAndRelations).mock.calls.length;
        await setLabel(parent, "sectionMap", "mapDepth", "1");
        expect(vi.mocked(loadNotesAndRelations).mock.calls.length).toBe(loads);
    });

    it("draws the link map of the root of a note map note, at the depth saved on that note", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue();
        const container = await renderMap({
            id: "rootLinksMap", title: "Map", type: "noteMap", "#mapType": "rootLinks", "#mapDepth": "3"
        });
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.slice(0, 3))
            .toEqual([ "root", { excludeRelations: [], includeRelations: [], depth: 3 }, "rootLinks" ]);
        await openNoteLimitToggle(container);
        expect(findMenuItem("note_map.scope-linked")).toBeDefined();

        expect(container.querySelector("button[aria-label^='note-map.button-links ']")?.getAttribute("aria-label"))
            .toBe('note-map.button-links {"title":"root"}');
        await act(async () => findMenuItem("note_map.scope-subtree")?.click());
        expect(setLabel).toHaveBeenCalledWith("rootLinksMap", "mapType", "link");
    });

    it("offers no depth where it is fixed", async () => {
        const container = await renderMap(
            { id: "fixedDepthMap", title: "Map", type: "noteMap", "#mapType": "rootLinks" }, undefined, "type", true);
        expect(await openNoteLimitToggle(container)).toBeDefined();
        expect(findMenuItem("note_map.scope-linked")).toBeUndefined();
    });

    it("opens the expanded map on the link map of the note, and switches to its tree map for the view only", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue();
        const container = await renderMap({ id: "expandedMap", title: "Note" }, undefined, "expanded");
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.slice(0, 3))
            .toEqual([ "expandedMap", { excludeRelations: [], includeRelations: [], depth: 2 }, "rootLinks" ]);
        await openNoteLimitToggle(container);
        expect(findMenuItem("note_map.scope-linked")).toBeDefined();

        const treeButton = container.querySelector<HTMLButtonElement>("button[aria-label^='note-map.button-hierarchy ']");
        expect(treeButton?.getAttribute("aria-label")).toBe('note-map.button-hierarchy {"title":"Note"}');
        await act(async () => treeButton?.click());
        await settle();
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[2]).toBe("tree");
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[0]).toBe("expandedMap");
        expect(setLabel).not.toHaveBeenCalled();
        await openNoteLimitToggle(container);
        expect(findMenuItem("note_map.scope-linked")).toBeUndefined();

        const linksButton = container.querySelector<HTMLButtonElement>("button[aria-label^='note-map.button-links ']");
        await act(async () => linksButton?.click());
        await settle();
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.slice(0, 3))
            .toEqual([ "expandedMap", { excludeRelations: [], includeRelations: [], depth: 2 }, "rootLinks" ]);
    });

    it("draws a note map note again from its new parent once it is moved, and from the note its label names", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        buildNote({ id: "root", title: "root", children: [
            { id: "parentA", title: "A", children: [ { id: "movedMap", title: "Map", type: "noteMap" } ] },
            { id: "parentB", title: "B" },
            { id: "parentC", title: "C" },
            { id: "namedRoot", title: "Named" }
        ] });
        const note = froca.getNoteFromCache("movedMap");
        if (!note) throw new Error("the map note was not built");
        const noteContext = new NoteContext("movedMapContext");
        noteContext.notePath = "root/parentA/movedMap";
        noteContext.noteId = "movedMap";
        noteContext.parentNoteId = "parentA";
        const parent = new Component();
        act(() => {
            renderInto(
                <ParentComponent.Provider value={parent}>
                    <NoteMap note={note} widgetMode="type" parentRef={createRef()} noteContext={noteContext} />
                </ParentComponent.Provider>
            );
        });
        await settle();
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[0]).toBe("parentA");

        // Another pane that shows the same note elsewhere leaves this one alone.
        note.parents = [ "parentA", "parentB" ];
        const otherContext = new NoteContext("otherContext");
        otherContext.parentNoteId = "parentB";
        await act(async () => {
            await parent.handleEvent("noteSwitched", {
                noteContext: otherContext, notePath: "root/parentB/movedMap"
            });
        });
        await settle();
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[0]).toBe("parentA");

        note.parents = [ "parentB" ];
        noteContext.notePath = "root/parentB/movedMap";
        noteContext.parentNoteId = "parentB";
        await act(async () => {
            await parent.handleEvent("noteSwitched", { noteContext, notePath: noteContext.notePath });
        });
        await settle();
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[0]).toBe("parentB");

        // A drag in the tree moves the note without switching its note context to the new path.
        note.parents = [ "parentC" ];
        const branchRow = {
            branchId: "parentC_movedMap", noteId: "movedMap", parentNoteId: "parentC", notePosition: 10,
            prefix: null, isExpanded: false, isDeleted: false
        };
        const loadResults = new LoadResults([ {
            entityName: "branches", entityId: branchRow.branchId, entity: branchRow,
            hash: "", isSynced: true, isErased: false
        } ]);
        loadResults.addBranch(branchRow.branchId, "someOtherComponent");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults });
        });
        await settle();
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[0]).toBe("parentC");

        await setLabel(parent, "movedMap", "mapRootNoteId", "namedRoot");
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[0]).toBe("namedRoot");
    });

    it("draws the link map of the note in the sidebar, directly linked by default, without the map types", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        const container = await renderMap({ id: "sidebarMap", title: "Note" }, undefined, "sidebar");
        expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.slice(0, 3))
            .toEqual([ "sidebarMap", { excludeRelations: [], includeRelations: [], depth: 1 }, "rootLinks" ]);
        expect(container.querySelector("button[aria-label^='note-map.button-hierarchy ']")).toBeNull();
        expect(container.querySelector("button[aria-label^='note-map.button-links ']")).toBeNull();
    });

    it("draws its messages small in the sidebar, where there are only a few lines for them",
        async () => {
        const sizeOf = async (id: string, widgetMode: NoteMapWidgetMode, message: string) => {
            const container = await renderMap({ id, title: "Note" }, undefined, widgetMode);
            const element = container.querySelector(message);
            expect(element).not.toBeNull();
            return element?.classList.contains("no-items-small");
        };
        expect(await sizeOf("sideWarning", "sidebar", ".note-map-too-many-notes")).toBe(true);
        expect(await sizeOf("mainWarning", "expanded", ".note-map-too-many-notes")).toBe(false);

        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(600));
        vi.mocked(computeLayout).mockImplementation(() => new Promise(() => {}));
        try {
            expect(await sizeOf("sideLayout", "sidebar", ".note-map-layout-progress")).toBe(true);
            expect(await sizeOf("mainLayout", "expanded", ".note-map-layout-progress")).toBe(false);
        } finally {
            vi.mocked(computeLayout).mockImplementation(async () => true);
        }
    });

    it("offers the scope and, for linked notes, the depth from directly linked to five links away", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue();
        const container = await renderMap({ id: "linkedNotesMap", title: "Note" }, undefined, "expanded");
        await openNoteLimitToggle(container);

        const groups = [ ...document.body.querySelectorAll<HTMLElement>(".dropdown-header, .dropdown-item") ]
            .map((item) => item.textContent ?? "")
            .filter((text) => /^note_map\.(scope|depth)/.test(text));
        expect(groups).toEqual([
            "note_map.scope",
            'note_map.scope-linkednote_map.scope-linked-description {"title":"Note"}',
            'note_map.scope-subtreenote_map.scope-subtree-description {"title":"Note"}',
            "note_map.depth",
            "note_map.depth-direct",
            ...[ 2, 3, 4, 5 ].map((count) => `note_map.depth-up-to {"count":${count}}`)
        ]);

        await act(async () => findMenuItem("note_map.depth-direct")?.click());
        expect(setLabel).toHaveBeenCalledWith("linkedNotesMap", "mapDepth", "1");
    });

    it("offers the note limit on a tree map, without the depth", async () => {
        const container = await renderMap({
            id: "treeMap", title: "Map", type: "noteMap", "#mapType": "tree"
        });
        expect(await openNoteLimitToggle(container)).toBeDefined();
        expect(findMenuItem("note_map.scope-linked")).toBeUndefined();
    });

    it("redraws the map in the same task that resizes its canvas", async () => {
        vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        await renderMap({ id: "resizedMap", title: "Map", type: "noteMap" });
        graphCalls.length = 0;

        act(() => sizeControl.set?.(DOMRect.fromRect({ width: 500, height: 400 })));
        expect(graphCalls).toEqual([ "pauseAnimation", "width", "height", "resumeAnimation" ]);
    });

    it("draws the map once a lower depth brings it under the limit", async () => {
        vi.mocked(loadNotesAndRelations)
            .mockImplementation(async (_root, { depth }) => mapOf(depth === 1 ? 10 : 4_001));
        const parent = new Component();
        const container = await renderMap({ id: "deepMap", title: "Note" }, parent, "expanded");
        expect(container.querySelector(".note-map-too-many-notes")).not.toBeNull();

        await setLabel(parent, "deepMap", "mapDepth", "1");
        expect(container.querySelector(".note-map-too-many-notes")).toBeNull();
        expect(setupRendering).toHaveBeenCalledTimes(1);
    });

    it("draws nothing behind the warning after switching to a map of too many notes", async () => {
        vi.mocked(loadNotesAndRelations).mockImplementation(
            async (_root, _filters, mapType) => mapOf(mapType === "tree" ? 10 : 4_001));
        const container = await renderMap({
            id: "switchedMap", title: "Map", type: "noteMap", "#mapType": "tree", "#readOnly": ""
        });
        expect(graphDataCalls.at(-1)).toHaveLength(1);

        const linkMapButton = container.querySelector<HTMLButtonElement>(
            "button[aria-label^='note-map.button-links ']");
        expect(linkMapButton).not.toBeNull();
        await act(async () => linkMapButton?.click());
        await settle();
        expect(container.querySelector(".note-map-too-many-notes")).not.toBeNull();
        expect(graphDataCalls.at(-1)).toEqual([]);
    });

    describe("a drawn map", () => {
        beforeEach(() => {
            vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(10));
        });

        it("opens a clicked note in the active pane, or where its host asks it to", async () => {
            const setNote = vi.fn();
            const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockReturnValue(null);
            const originalTabManager = appContext.tabManager;
            appContext.tabManager = {
                getActiveContext: () => ({ setNote })
            } as unknown as typeof appContext.tabManager;
            try {
                await renderMap({ id: "clickedMap", title: "Map", type: "noteMap" });
                callGraph("onNodeClick", { id: "" });
                expect(setNote).not.toHaveBeenCalled();
                callGraph("onNodeClick", { id: "n1" });
                expect(setNote).toHaveBeenCalledWith("n1");
                expect(triggerEvent).toHaveBeenCalledWith("closePopupEditor", {});

                setNote.mockClear();
                const onOpenNote = vi.fn();
                await renderMap(
                    { id: "hostedMap", title: "Map", type: "noteMap" }, undefined, "type", false,
                    { onOpenNote });
                callGraph("onNodeClick", { id: "n2" });
                expect(onOpenNote).toHaveBeenCalledWith("n2");
                expect(setNote).not.toHaveBeenCalled();
            } finally {
                appContext.tabManager = originalTabManager;
            }
        });

        it("opens the menu of a right-clicked note", async () => {
            const openMenu = vi.spyOn(linkContextMenu, "openContextMenu")
                .mockResolvedValue(undefined);
            await renderMap({ id: "menuMap", title: "Map", type: "noteMap" });
            const event = new MouseEvent("contextmenu");
            callGraph("onNodeRightClick", { id: "" }, event);
            expect(openMenu).not.toHaveBeenCalled();
            callGraph("onNodeRightClick", { id: "n3" }, event);
            expect(openMenu).toHaveBeenCalledWith("n3", event);
        });

        it("keeps a dragged note where it is dropped only while notes are fixed", async () => {
            const container = await renderMap({ id: "dragMap", title: "Map", type: "noteMap" });
            const node: Record<string, unknown> = { id: "n1", x: 12, y: 34, fx: 1, fy: 2 };
            callGraph("onNodeDragEnd", node);
            expect([ node.fx, node.fy ]).toEqual([ undefined, undefined ]);

            const fixButton = container.querySelector<HTMLElement>(
                "button[aria-label='note_map.fix-nodes']");
            await act(async () => fixButton?.click());
            callGraph("onNodeDragEnd", node);
            expect([ node.fx, node.fy ]).toEqual([ 12, 34 ]);
        });

        it("zooms and fits the view, and offers no zoom step past the limits", async () => {
            const container = await renderMap({ id: "zoomedMap", title: "Map", type: "noteMap" });
            const rendering = vi.mocked(setupRendering).mock.results.at(-1)?.value;
            const buttons = () => [
                ...container.querySelectorAll<HTMLButtonElement>(".note-map-zoom-controls button")
            ];
            const zoomIn = () => buttons().find((button) => button.matches(".bx-plus-circle"));
            const zoomOut = () => buttons().find((button) => button.matches(".bx-minus-circle"));

            await act(async () => zoomIn()?.click());
            const [ factorIn ] = rendering.zoomBy.mock.lastCall;
            expect(factorIn).toBeGreaterThan(1);
            await act(async () => zoomOut()?.click());
            expect(rendering.zoomBy).toHaveBeenLastCalledWith(1 / factorIn);
            await act(async () => buttons().find((button) => button.matches(".bx-scan"))?.click());
            expect(rendering.fitToView).toHaveBeenCalledTimes(1);

            const [ graph, { onZoom } ] = vi.mocked(setupRendering).mock.calls.at(-1) ?? [ {}, {} ];
            Object.assign(graph, { maxZoom: () => 7, minZoom: () => 0.01 });
            act(() => onZoom?.(7));
            expect([ zoomIn()?.disabled, zoomOut()?.disabled ]).toEqual([ true, false ]);
            act(() => onZoom?.(0.01));
            expect([ zoomIn()?.disabled, zoomOut()?.disabled ]).toEqual([ false, true ]);
        });

        it("sizes a new graph to its host rather than to the window", async () => {
            const host = document.createElement("div");
            vi.spyOn(host, "getBoundingClientRect")
                .mockReturnValue(DOMRect.fromRect({ width: 320, height: 240 }));
            await renderMap({ id: "sizedMap", title: "Map", type: "noteMap" }, undefined, "type",
                false, { parentRef: { current: host } });
            expect(graphArgs.get("width")).toEqual([ 320 ]);
            expect(graphArgs.get("height")).toEqual([ 240 ]);
        });

        it("redraws a large map while it is laid out again, and then rests", async () => {
            vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(600));
            const container = await renderMap({ id: "relaidOnce", title: "Map", type: "noteMap" });
            let finish: (finished: boolean) => void = () => {};
            vi.mocked(computeLayout)
                .mockImplementationOnce(() => new Promise((resolve) => finish = resolve));
            moveSlider(container, 55);
            await settle();
            expect(graphArgs.get("distance")).toEqual([ 55 ]);
            expect(graphArgs.get("autoPauseRedraw")).toEqual([ false ]);
            // Given up for a later layout, which still moves the notes.
            await act(async () => finish(false));
            expect(graphArgs.get("autoPauseRedraw")).toEqual([ false ]);

            moveSlider(container, 60);
            await settle();
            expect(graphArgs.get("distance")).toEqual([ 60 ]);
            expect(graphArgs.get("autoPauseRedraw")).toEqual([ true ]);
        });

        it("gives a small map to the graph again at the slider's distance", async () => {
            const container = await renderMap({ id: "smallSlider", title: "Map", type: "noteMap" });
            const received = graphDataCalls.at(-1);
            expect(received).toHaveLength(1);
            vi.mocked(computeLayout).mockClear();

            moveSlider(container, 55);
            await settle();
            expect(graphArgs.get("distance")).toEqual([ 55 ]);
            expect(received).toHaveLength(2);
            expect(computeLayout).not.toHaveBeenCalled();
        });

        it("shows nothing of a layout that did not finish", async () => {
            vi.mocked(loadNotesAndRelations).mockResolvedValue(mapOf(600));
            vi.mocked(computeLayout).mockResolvedValueOnce(false);
            await renderMap({ id: "unfinished", title: "Map", type: "noteMap" });
            expect(graphDataCalls.at(-1)).toEqual([]);
            await renderMap({ id: "finished", title: "Map", type: "noteMap" });
            expect(graphDataCalls.at(-1)).toHaveLength(1);
        });

        it("shows the figures of the map once they are asked for in the menu", async () => {
            const frames: FrameRequestCallback[] = [];
            vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
                frames.push(callback);
                return frames.length;
            });
            const container = await renderMap({ id: "figuresMap", title: "Map", type: "noteMap" });
            const figures = () => {
                const later = performance.now() + 60_000;
                act(() => {
                    for (const frame of frames.splice(0)) frame(later);
                });
                return container.querySelector(".technical-info")?.textContent;
            };
            // The menu stays open between the two presses.
            const toggle = async () => {
                await act(async () => findMenuItem("technical_info.title")?.click());
                await settle();
            };

            expect(figures()).toBeUndefined();
            await openNoteLimitToggle(container);
            await toggle();
            expect(figures()).toContain("\"width\":800");
            await toggle();
            expect(figures()).toBeUndefined();
        });

        it("draws the hoisted note for a map rooted at it", async () => {
            vi.spyOn(hoistedNote, "getHoistedNoteId").mockReturnValue("hoistedRoot");
            buildNote({ id: "hoistedRoot", title: "Hoisted" });
            await renderMap({
                id: "hoistedMap", title: "Map", type: "noteMap", "#mapRootNoteId": "hoisted"
            });
            expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[0]).toBe("hoistedRoot");
        });

        it("ignores the data of a map that is replaced while it loads", async () => {
            let land: (data: ReturnType<typeof mapOf>) => void = () => {};
            vi.mocked(loadNotesAndRelations)
                .mockImplementationOnce(() => new Promise((resolve) => land = resolve));
            const parent = new Component();
            await renderMap({ id: "replacedMap", title: "Map", type: "noteMap" }, parent);
            await setLabel(parent, "replacedMap", "mapType", "tree");
            expect(setupRendering).toHaveBeenCalledTimes(1);

            await act(async () => land(mapOf(5)));
            expect(setupRendering).toHaveBeenCalledTimes(1);
        });

        it("passes the relations of the labels, and ignores data after it is closed", async () => {
            let land: (data: ReturnType<typeof mapOf>) => void = () => {};
            vi.mocked(loadNotesAndRelations)
                .mockImplementationOnce(() => new Promise((resolve) => land = resolve));
            const container = await renderMap({
                id: "filteredMap", title: "Map", type: "noteMap",
                "#mapExcludeRelation": "template", "#mapIncludeRelation": "author"
            });
            expect(vi.mocked(loadNotesAndRelations).mock.calls.at(-1)?.[1]).toMatchObject({
                excludeRelations: [ "template" ], includeRelations: [ "author" ]
            });

            act(() => render(null, container));
            await act(async () => land(mapOf(10)));
            expect(setupRendering).not.toHaveBeenCalled();
            expect(graphDataCalls.at(-1)).toEqual([]);
        });
    });
});

/** Calls the handler the graph was given last through its method `name`. */
function callGraph(name: string, ...args: unknown[]) {
    const handler = graphArgs.get(name)?.[0] as ((...args: unknown[]) => void) | undefined;
    expect(handler).toBeDefined();
    act(() => handler?.(...args));
}

function mapOf(count: number) {
    return {
        nodes: Array.from({ length: count }, (_, index) => ({
            id: `n${index}`, name: `Note ${index}`, type: "text", color: null, icon: "bx bx-file"
        })),
        links: [],
        noteIdToSizeMap: {}
    };
}

async function renderMap(
    noteDefinition: Parameters<typeof buildNote>[0], parent = new Component(), widgetMode: NoteMapWidgetMode = "type",
    depthFixed = false, props: Partial<ComponentProps<typeof NoteMap>> = {}
) {
    buildNote({ id: "root", title: "root", children: [ noteDefinition ] });
    const note = froca.getNoteFromCache(noteDefinition.id ?? "");
    if (!note) throw new Error("the map note was not built");
    const parentRef = createRef<HTMLElement>();
    let container: HTMLDivElement | undefined;
    act(() => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NoteMap
                    note={note} widgetMode={widgetMode} parentRef={parentRef} defaultRootNoteId="root"
                    depthFixed={depthFixed} {...props} />
            </ParentComponent.Provider>
        );
    });
    await settle();
    if (!container) throw new Error("the map was not rendered");
    return container;
}

/** Gives the note a label in froca and announces it as a websocket message reaches the widgets. */
async function setLabel(parent: Component, noteId: string, name: string, value: string) {
    const attributeId = `${noteId}-${name}`;
    const row = {
        attributeId, noteId, type: "label" as const, name, value, position: 10, isInheritable: false
    };
    const attribute = new FAttribute(froca, row);
    froca.attributes[attributeId] = attribute;
    froca.notes[noteId]?.attributes.push(attributeId);
    (noteAttributeCache.attributes[noteId] ??= []).push(attribute);

    const loadResults = new LoadResults([ {
        entityName: "attributes", entityId: attributeId, entity: { ...row, isDeleted: false },
        hash: "", isSynced: true, isErased: false
    } ]);
    loadResults.addAttribute(attributeId, "someOtherComponent");
    await act(async () => {
        await parent.handleEvent("entitiesReloaded", { loadResults });
    });
    await settle();
}

/** Opens the map's [...] menu and returns its note limit row, if it has one. */
async function openNoteLimitToggle(container: HTMLElement) {
    const menuButton = container.querySelector<HTMLButtonElement>(
        "button[aria-label='common.more_actions']");
    expect(menuButton).not.toBeNull();
    await act(async () => menuButton?.click());
    await settle();
    return findMenuItem("note_map.note-limit");
}

/** A row of the menu opened last, which is portaled onto the body, by the text it wears. */
function findMenuItem(text: string) {
    return [ ...document.body.querySelectorAll<HTMLElement>(".dropdown-item") ]
        .findLast((item) => item.textContent?.includes(text));
}

function moveSlider(container: HTMLElement, value: number) {
    const slider = container.querySelector<HTMLInputElement>(".note-map-link-distance input");
    expect(slider).not.toBeNull();
    if (!slider) return;
    slider.value = String(value);
    act(() => {
        slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

function findButton(container: HTMLElement, text: string) {
    return [ ...container.querySelectorAll("button") ]
        .find((button) => button.textContent?.trim() === text);
}

/** The map's data and the icon fonts resolve, then the state they set commits. */
async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(async () => {});
    }
}
