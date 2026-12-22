import { createRef } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import FAttribute from "../../entities/fattribute";
import attributes from "../../services/attributes";
import froca from "../../services/froca";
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
 * other graph methods called, in order, and the setter of the size the map is measured at.
 */
const { graphDataCalls, graphCalls, sizeControl } = vi.hoisted(() => ({
    graphDataCalls: [] as unknown[][],
    graphCalls: [] as string[],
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
                    return () => {
                        graphCalls.push(String(key));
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
vi.mock("./rendering", () => ({ setupRendering: vi.fn(() => ({ teardown: vi.fn(), frame: vi.fn() })) }));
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
        const container = await renderMap({ id: "showOnce", title: "Map", type: "noteMap" });

        await act(async () => findButton(container, "note_map.show-anyway")?.click());
        await settle();
        expect(container.querySelector(".note-map-too-many-notes")).toBeNull();
        expect(setupRendering).toHaveBeenCalledTimes(1);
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

    it("offers a user who is not an admin no lasting choice on the global note map", async () => {
        window.glob.currentUser = { userId: "u", username: "u", isAdmin: false, avatarHue: 0 };
        try {
            const container = await renderMap({ id: "_globalNoteMap", title: "Map", type: "noteMap" });
            expect(findButton(container, "note_map.show-anyway")).toBeDefined();
            expect(findButton(container, "note_map.always-show")).toBeUndefined();
        } finally {
            window.glob.currentUser = undefined;
        }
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
});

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
    depthFixed = false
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
                    depthFixed={depthFixed} />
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
