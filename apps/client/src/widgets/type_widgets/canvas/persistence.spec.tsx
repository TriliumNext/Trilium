/**
 * Regression tests for https://github.com/TriliumNext/Trilium/issues/10279
 * ("Canvas view empty (history view works)").
 *
 * Excalidraw's async mount initialization resets the scene when it completes, and it hands
 * out its imperative API *before* that reset lands. Content loaded via `updateScene` in that
 * window is wiped — and the wipe then looks like a user edit (scene version change) and gets
 * saved over the note, corrupting it. The first content must therefore be routed through the
 * `initialData` promise (applied *by* the init reset), and `onChange` must never treat the
 * still-empty initializing scene as a change worth saving. Only subsequent loads (note
 * switches on an already-initialized instance) may use `updateScene`.
 */
import { exportToSvg, restoreElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import type { HostHistoryStep } from "@triliumnext/codemirror";
import { type RefObject, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import Component from "../../../components/component";
import type FAttachment from "../../../entities/fattachment";
import type FNote from "../../../entities/fnote";
import type { ContentEditor } from "../../../services/content_renderer";
import LoadResults from "../../../services/load_results";
import server from "../../../services/server";
import toast from "../../../services/toast";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { ParentComponent } from "../../react/react_utils";
import type { SavedData } from "../../react/hooks/editor";
import type { EmbedHostHistory } from "../text/embed_history";
import { applyDrawingView, type DrawingView } from "./drawing_view";
import { CANVAS_EXPORT_TITLE } from "./image_attachments";
import useCanvasPersistence, {
    renderSavedCanvasExport, roundStroke, saveDrawingFrame, saveDrawingPicture,
    useCanvasDrawingPersistence
} from "./persistence";

interface FakeElement {
    id: string;
    type: string;
    version: number;
    text?: string;
    isDeleted?: boolean;
}

interface PlacedElement {
    x: number;
    y: number;
    width: number;
    height: number;
    isDeleted?: boolean;
}

/** The items that the library files add to the library of the editor. */
const fileItems = vi.hoisted((): object[] => []);
vi.mock("./LibraryFiles", () => ({
    showNoteLibrary: (api: ExcalidrawImperativeAPI, ownItems: object[]) =>
        api.updateLibrary({ libraryItems: [ ...ownItems, ...fileItems ] as never }),
    refreshNoteLibrary: (
        api: ExcalidrawImperativeAPI, getItems: (ownItems: object[]) => object[] | null
    ) => api.updateLibrary({ libraryItems: ((items: object[]) => {
        const ownItems = getItems(items.filter((item) => !fileItems.includes(item)));
        return ownItems ? [ ...ownItems, ...fileItems ] : items;
    }) as never }),
    getOwnItems: (_api: unknown, items: object[]) =>
        items.filter((item) => !fileItems.includes(item))
}));
vi.mock("@excalidraw/excalidraw", () => ({
    // An older version saved no `locked`.
    restoreLibraryItems: (items: { elements: object[] }[]) => items.map((item) => ({
        ...item, elements: item.elements.map((element) => ({ ...element, locked: true }))
    })),
    // Mirrors the real behavior closely enough for change tracking: the version of a scene
    // is derived from its elements, and an empty scene is always version 0.
    getSceneVersion: (elements: FakeElement[]) => elements.reduce((sum, el) => sum + (el.version ?? 0), 0),
    // As Excalidraw restores a loaded scene: it deletes a text element without text, which bumps
    // its version.
    restoreElements: (elements: FakeElement[]) => elements.map((element) =>
        element.type === "text" && !element.text && !element.isDeleted
            ? { ...element, isDeleted: true, version: element.version + 1 }
            : element),
    exportToSvg: vi.fn(async () => document.createElementNS("http://www.w3.org/2000/svg", "svg")),
    getCommonBounds: (elements: PlacedElement[]) => [
        Math.min(...elements.map(({ x }) => x)),
        Math.min(...elements.map(({ y }) => y)),
        Math.max(...elements.map(({ x, width }) => x + width)),
        Math.max(...elements.map(({ y, height }) => y + height))
    ],
    CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY", NEVER: "NEVER", EVENTUALLY: "EVENTUALLY" },
    newElementWith: (element: FakeElement, updates: object) =>
        ({ ...element, ...updates, version: element.version + 1 })
}));

vi.stubGlobal("logError", vi.fn());
vi.stubGlobal("logInfo", vi.fn());

/** A pen stroke as Excalidraw keeps it, at the precision of the pointer events of the pen. */
const PEN_STROKE = {
    id: "s1", type: "freedraw", version: 7, versionNonce: 11,
    x: 197.3699951171875, y: 33.61000061035156,
    width: 1.3700103759765625, height: 41.64099884033203,
    points: [
        [ 0, 0 ], [ 0.031005859375, 2.4990005493164062 ], [ 1.3700103759765625, 41.64099884033203 ]
    ],
    pressures: [ 0.4892578125, 0.51171875, 0.3017578125 ],
    lastCommittedPoint: [ 1.3700103759765625, 41.64099884033203 ]
};
/** `PEN_STROKE` as a save keeps it. */
const SAVED_PEN_STROKE = {
    ...PEN_STROKE,
    x: 197.37, y: 33.61, width: 1.37, height: 41.641,
    points: [ [ 0, 0 ], [ 0.031, 2.499 ], [ 1.37, 41.641 ] ],
    pressures: [ 0.489, 0.512, 0.302 ],
    lastCommittedPoint: null
};

type PersistenceProps = ReturnType<typeof useCanvasPersistence>;

let props: PersistenceProps | undefined;

function Probe({ note, apiRef, isReadOnly = false }: {
    note: FNote;
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    isReadOnly?: boolean;
}) {
    props = useCanvasPersistence(note, null, apiRef, "light", isReadOnly);
    return null;
}

function buildCanvasNote(elementIds: string[], appState: Record<string, unknown> = {}) {
    const elements = elementIds.map((id, i) => ({ id, type: "rectangle", version: 10 + i }));
    const note = buildNote({
        title: "Canvas",
        type: "canvas",
        content: JSON.stringify({ type: "excalidraw", version: 2, elements, files: {}, appState })
    });
    note.getAttachmentsByRole = async () => [];
    return { note, elements };
}

function buildApi(sceneElements: () => FakeElement[]) {
    const updateScene = vi.fn();
    const api = {
        updateScene,
        addFiles: vi.fn(),
        history: { clear: vi.fn() },
        getSceneElements: vi.fn(sceneElements),
        getAppState: vi.fn(() => ({})),
        getFiles: vi.fn(() => ({})),
        updateLibrary: vi.fn(async () => [])
    } as unknown as ExcalidrawImperativeAPI;
    return { api, updateScene };
}

async function resolvedInitialData() {
    return await (props?.initialData as Promise<ExcalidrawInitialDataState | null>);
}

function loadedElementIds(updateScene: ReturnType<typeof vi.fn>, callIndex = 0) {
    const { elements } = updateScene.mock.calls[callIndex][0] as { elements: FakeElement[] };
    return elements.map((el) => el.id);
}

describe("useCanvasPersistence content loading (#10279)", () => {
    let container: HTMLElement;
    let puts: { url: string; content: string }[];

    beforeEach(() => {
        vi.useFakeTimers();
        props = undefined;
        puts = [];
        server.put = vi.fn(async (url: string, data: { content: string }) => {
            puts.push({ url, content: data.content });
            return {};
        }) as typeof server.put;
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.useRealTimers();
    });

    async function mount(note: FNote, apiRef: RefObject<ExcalidrawImperativeAPI | null>) {
        await act(async () => {
            render(<Probe note={note} apiRef={apiRef} />, container);
        });
        // The blob resolves on a microtask after the first effect flush; a second act
        // cycle lets useNoteBlob's state update land and deliver the content.
        await act(async () => {});
    }

    it("routes the first content through initialData, never through updateScene", async () => {
        const { note } = buildCanvasNote([ "a1", "a2" ]);
        const { api, updateScene } = buildApi(() => []);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;

        await mount(note, apiRef);

        const initialData = await resolvedInitialData();
        expect(initialData?.elements?.map((el) => el.id)).toEqual([ "a1", "a2" ]);
        // Loading via updateScene in the pre-initialization window is what got wiped.
        expect(updateScene).not.toHaveBeenCalled();
    });

    it("does not save the still-empty scene before the initial content is applied (the corruption path)", async () => {
        const { note, elements } = buildCanvasNote([ "a1", "a2" ]);
        let sceneElements: FakeElement[] = [];
        const { api } = buildApi(() => sceneElements);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;

        await mount(note, apiRef);
        await resolvedInitialData();

        // Excalidraw fires onChange during initialization while the scene is still empty
        // (this is the 25 -> 0 wipe observed in the field). It must not schedule a save.
        props?.onChange?.([], {} as never, {} as never);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(puts).toEqual([]);

        // Initialization completes: the initial content lands in the scene. Still no save —
        // this is a load, not a user edit.
        sceneElements = elements;
        props?.onChange?.([], {} as never, {} as never);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(puts).toEqual([]);

        // A real user edit afterwards is saved normally, with the full scene.
        sceneElements = [ { ...elements[0], version: 99 }, elements[1] ];
        props?.onChange?.([], {} as never, {} as never);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(puts).toHaveLength(1);
        expect(puts[0].url).toBe(`notes/${note.noteId}/data`);
        const saved = JSON.parse(puts[0].content) as { elements: FakeElement[] };
        expect(saved.elements.map((el) => el.id)).toEqual([ "a1", "a2" ]);
    });

    it("saves nothing for the content as Excalidraw restores it", async () => {
        const note = buildNote({
            title: "Canvas",
            type: "canvas",
            content: JSON.stringify({
                type: "excalidraw", version: 2, files: {}, appState: {},
                elements: [
                    { id: "a1", type: "rectangle", version: 10 },
                    { id: "t1", type: "text", version: 2, text: "" }
                ]
            })
        });
        note.getAttachmentsByRole = async () => [];
        let sceneElements: FakeElement[] = [];
        const { api } = buildApi(() => sceneElements);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;

        await mount(note, apiRef);
        const initialData = await resolvedInitialData();
        // Excalidraw restores what `initialData` holds once more as it shows it.
        sceneElements =
            restoreElements(initialData?.elements ?? [], null) as unknown as FakeElement[];
        props?.onChange?.([], {} as never, {} as never);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(puts).toEqual([]);
    });

    it("loads a subsequent note via updateScene once initialData is consumed", async () => {
        const { note: noteA } = buildCanvasNote([ "a1" ]);
        const { note: noteB } = buildCanvasNote([ "b1" ]);
        const { api, updateScene } = buildApi(() => []);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;

        await mount(noteA, apiRef);
        await resolvedInitialData();

        await mount(noteB, apiRef);

        expect(updateScene).toHaveBeenCalledTimes(1);
        expect(loadedElementIds(updateScene)).toEqual([ "b1" ]);
        // A note-switch load is scene initialization: it must never enter the undo store,
        // or undoing the first stroke would restore the previous note's scene (#7148).
        expect(updateScene.mock.calls[0][0]).toMatchObject({ captureUpdate: "NEVER" });
    });

    it("starts with the note switched to while the attachments of the first one load", async () => {
        const { note: noteA } = buildCanvasNote([ "a1" ]);
        const { note: noteB, elements } = buildCanvasNote([ "b1", "b2" ]);
        let finishLoad = () => {};
        const load = new Promise<FAttachment[]>((resolve) => {
            finishLoad = () => resolve([]);
        });
        noteA.getAttachmentsByRole = () => load;
        let sceneElements: FakeElement[] = [];
        const { api } = buildApi(() => sceneElements);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;

        await mount(noteA, apiRef);
        await mount(noteB, apiRef);
        const initialData = await resolvedInitialData();
        expect(initialData?.elements?.map(({ id }) => id)).toEqual([ "b1", "b2" ]);
        sceneElements = elements;
        props?.onChange?.([], {} as never, {} as never);
        await act(async () => {
            finishLoad();
            await vi.advanceTimersByTimeAsync(10);
        });

        // The late answer does not make the scene of the shown note look like a change.
        props?.onChange?.([], {} as never, {} as never);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(puts).toEqual([]);
    });

    it("starts empty for a note whose content has no elements yet", async () => {
        const note = buildNote({ title: "Canvas", type: "canvas", content: "{}" });
        note.getAttachmentsByRole = async () => [];
        const { api } = buildApi(() => []);
        await mount(note, { current: api });
        expect(await resolvedInitialData()).toMatchObject({ elements: [], files: {} });
        expect(await renderSavedCanvasExport(note)).toBeUndefined();
    });

    it("shows the note through a canvas saved without a background, keeping a saved one", async () => {
        const { note: blank } = buildCanvasNote([ "a1" ]);
        const { note: white } = buildCanvasNote([ "b1" ], { viewBackgroundColor: "#ffffff" });
        const { api, updateScene } = buildApi(() => []);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;

        await mount(blank, apiRef);
        expect((await resolvedInitialData())?.appState?.viewBackgroundColor).toBe("transparent");

        // A note shown after another in the same editor replaces its background too.
        await mount(white, apiRef);
        expect(updateScene.mock.lastCall?.[0].appState.viewBackgroundColor).toBe("#ffffff");
        await mount(blank, apiRef);
        expect(updateScene.mock.lastCall?.[0].appState.viewBackgroundColor).toBe("transparent");
    });

    it("stashes a subsequent note's content while the API is unavailable and replays it on arrival", async () => {
        const { note: noteA } = buildCanvasNote([ "a1" ]);
        const { note: noteB } = buildCanvasNote([ "b1" ]);
        const { api, updateScene } = buildApi(() => []);
        const apiRef = { current: null } as RefObject<ExcalidrawImperativeAPI | null>;

        await mount(noteA, apiRef);
        await resolvedInitialData();

        // The user switches notes at a moment the imperative API is (still) unavailable.
        await mount(noteB, apiRef);
        expect(updateScene).not.toHaveBeenCalled();

        await act(async () => {
            props?.excalidrawAPI?.(api);
        });

        expect(updateScene).toHaveBeenCalledTimes(1);
        expect(loadedElementIds(updateScene)).toEqual([ "b1" ]);
    });
});

describe("canvas export", () => {
    const downloadPicture = vi.fn(async (_title: string, getSvg: () => Promise<string | undefined>) => {
        await getSvg();
    });

    beforeEach(() => {
        vi.mocked(exportToSvg).mockClear();
        vi.doMock("../../../menus/export_menu_items", () => ({ downloadPicture }));
    });

    afterEach(() => {
        vi.doUnmock("../../../menus/export_menu_items");
        downloadPicture.mockClear();
    });

    /** The background and the theme of each picture Excalidraw was asked for. */
    const exportedLooks = () => vi.mocked(exportToSvg).mock.calls.map(([ { elements, appState } ]) =>
        [ elements?.map(({ id }) => id), appState?.exportBackground, appState?.exportWithDarkMode ]);

    it("draws a saved canvas on its background in the light theme, and none for an empty one", async () => {
        const { note } = buildCanvasNote([ "a1" ]);
        expect(await renderSavedCanvasExport(note)).toBe("<svg></svg>");
        expect(exportedLooks()).toEqual([ [ [ "a1" ], true, false ] ]);

        expect(await renderSavedCanvasExport(buildCanvasNote([]).note)).toBeUndefined();
    });

    it("draws a saved canvas with the images that the note keeps as attachments", async () => {
        const note = buildNote({
            title: "Canvas", type: "canvas", content: JSON.stringify({
                elements: [ { id: "i1", type: "image", version: 1, fileId: "f1" } ], files: {}
            })
        });
        note.getAttachmentsByRole = (async () => [
            { attachmentId: "img1", title: "f1" }, { attachmentId: "img2", title: "unused" }
        ]) as never;
        vi.stubGlobal("fetch", vi.fn(async () =>
            new Response(new Blob([ "ABC" ], { type: "image/png" }))));
        await renderSavedCanvasExport(note);
        vi.unstubAllGlobals();
        expect(vi.mocked(exportToSvg).mock.lastCall?.[0].files).toEqual({
            f1: expect.objectContaining({ dataURL: "data:image/png;base64,QUJD" })
        });
    });

    it("exports the open canvas as its scene stands, for the tab that shows it only", async () => {
        const { note } = buildCanvasNote([ "a1" ]);
        const { api } = buildApi(() => [ { id: "unsaved", type: "rectangle", version: 1 } ]);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;
        const parent = new Component();
        const container = document.createElement("div");
        function ExportProbe() {
            useCanvasPersistence(note, { ntxId: "tab1", setContextData: vi.fn() } as never, apiRef, "light", false);
            return null;
        }
        await act(async () => {
            render(<ParentComponent.Provider value={parent}><ExportProbe /></ParentComponent.Provider>, container);
        });

        await act(async () => { await parent.handleEvent("exportPng", { ntxId: "tab2" }); });
        expect(downloadPicture).not.toHaveBeenCalled();

        await act(async () => { await parent.handleEvent("exportPng", { ntxId: "tab1" }); });
        await vi.waitFor(() => expect(downloadPicture).toHaveBeenCalledWith("Canvas", expect.any(Function), "png"));
        expect(exportedLooks()).toEqual([ [ [ "unsaved" ], true, false ] ]);

        await act(async () => { await parent.handleEvent("exportSvg", { ntxId: "tab1" }); });
        await vi.waitFor(() => expect(downloadPicture.mock.lastCall)
            .toEqual([ "Canvas", expect.any(Function), "svg" ]));
        act(() => render(null, container));
    });
});

describe("useCanvasPersistence saves", () => {
    const PICTURE_TIME = "2026-10-27 10:00:00.000Z";
    let container: HTMLElement;
    let puts: { url: string; data: SavedData }[];
    let post: ReturnType<typeof vi.spyOn>;
    let sceneElements: FakeElement[];

    beforeEach(() => {
        vi.useFakeTimers();
        props = undefined;
        puts = [];
        sceneElements = [];
        server.put = vi.fn(async (url: string, data: SavedData) => {
            puts.push({ url, data });
            return {};
        }) as typeof server.put;
        post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        vi.mocked(exportToSvg).mockClear();
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        post.mockRestore();
        vi.useRealTimers();
    });

    /** A canvas note modified at `modified`, whose picture was saved at `pictureTime`, if any. */
    function buildNoteWithPicture(modified: string, pictureTime?: string) {
        const { note, elements } = buildCanvasNote([ "a1" ]);
        note.getMetadata = (async () => ({ utcDateModified: modified })) as never;
        note.getAttachmentsByRole = (async (role: string) => role === "image" && pictureTime
            ? [ { title: CANVAS_EXPORT_TITLE, utcDateModified: pictureTime } ]
            : []) as never;
        return { note, elements };
    }

    async function mount(note: FNote, isReadOnly = false) {
        const { api } = buildApi(() => sceneElements);
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;
        await act(async () => {
            render(<Probe note={note} apiRef={apiRef} isReadOnly={isReadOnly} />, container);
        });
        await act(async () => {});
        await resolvedInitialData();
    }

    async function waitFor(ms: number) {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(ms);
        });
    }

    function change(appState: object = {}) {
        props?.onChange?.([], appState as never, {} as never);
    }

    it("saves the scene alone, and its picture once the saves pause", async () => {
        const { note, elements } = buildNoteWithPicture(PICTURE_TIME, PICTURE_TIME);
        vi.mocked(exportToSvg).mockResolvedValueOnce(pictureWithImages());
        await mount(note);
        sceneElements = elements;
        change();

        sceneElements = [ { ...elements[0], version: 99 } ];
        change();
        await waitFor(1500);
        expect(puts).toHaveLength(1);
        expect(puts[0].data.attachments).toEqual([]);
        expect(exportToSvg).not.toHaveBeenCalled();

        await waitFor(5000);
        expect(vi.mocked(exportToSvg).mock.calls.map(([ { elements, appState } ]) =>
            [ elements, appState?.exportBackground ])).toEqual([ [ sceneElements, false ] ]);
        expect(post).toHaveBeenCalledExactlyOnceWith(
            `notes/${note.noteId}/attachments?matchBy=title`, {
                role: "image", mime: "image/svg+xml", title: CANVAS_EXPORT_TITLE,
                content: expect.stringMatching(/^<svg id="picture" class="trilium-drawing-picture">/)
            }
        );
        // Dark while its page is dark, with the bitmaps in their own colors.
        const content = (post.mock.calls[0]?.[1] as { content: string }).content;
        expect(content).toContain("@media (prefers-color-scheme: dark)");
        expect(content).toContain(`<use href="#image-f1" class="trilium-drawing-bitmap"`);
    });

    it("saves an empty picture once the canvas is emptied", async () => {
        const { note, elements } = buildNoteWithPicture(PICTURE_TIME, PICTURE_TIME);
        await mount(note);
        sceneElements = elements;
        change();
        sceneElements = [];
        change();
        await waitFor(6500);
        expect(puts).toHaveLength(1);
        expect(exportToSvg).not.toHaveBeenCalled();
        expect(post).toHaveBeenCalledExactlyOnceWith(
            expect.any(String), expect.objectContaining({
                content: `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>`
            }));
    });

    it("saves no picture of a note that is no longer a canvas", async () => {
        const { note, elements } = buildNoteWithPicture(PICTURE_TIME, PICTURE_TIME);
        await mount(note);
        sceneElements = elements;
        change();
        sceneElements = [ { ...elements[0], version: 99 } ];
        change();
        await waitFor(1500);
        expect(puts).toHaveLength(1);

        // The note is converted to a handwriting note while the picture waits.
        note.type = "code";
        await waitFor(5000);
        expect(exportToSvg).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
    });

    it("saves a pen stroke to 3 decimals", async () => {
        const { note, elements } = buildNoteWithPicture(PICTURE_TIME, PICTURE_TIME);
        await mount(note);
        sceneElements = elements;
        change();

        sceneElements = [ ...elements, PEN_STROKE ];
        change();
        await waitFor(1500);
        expect(JSON.parse(puts[0]?.data.content ?? "null")?.elements)
            .toEqual([ ...elements, SAVED_PEN_STROKE ]);
    });

    it("holds the save while the pointer is down, also a save that waits", async () => {
        const { note, elements } = buildNoteWithPicture(PICTURE_TIME, PICTURE_TIME);
        await mount(note);
        sceneElements = elements;
        change();

        // A change that waits for its save, then a drag.
        sceneElements = [ { ...elements[0], version: 99 } ];
        change();
        await waitFor(500);
        for (const version of [ 100, 101, 102, 103, 104, 105 ]) {
            sceneElements = [ { ...elements[0], version } ];
            change({ cursorButton: "down" });
            await waitFor(300);
        }
        expect(puts).toEqual([]);

        change({ cursorButton: "up" });
        await waitFor(1500);
        expect(puts).toHaveLength(1);
        expect(JSON.parse(puts[0].data.content).elements).toMatchObject([ { version: 105 } ]);

        // A drag that pauses for longer than a save waits, with no change before it.
        sceneElements = [ { ...elements[0], version: 106 } ];
        change({ cursorButton: "down" });
        await waitFor(3000);
        expect(puts).toHaveLength(1);
        change({ cursorButton: "up" });
        await waitFor(1500);
        expect(puts).toHaveLength(2);
    });

    it("keeps the picture of a save made while it checks the loaded picture", async () => {
        const { note, elements } = buildNoteWithPicture(PICTURE_TIME, PICTURE_TIME);
        let finishCheck = () => {};
        const metadata = new Promise((resolve) => {
            finishCheck = () => resolve({ utcDateModified: "2026-10-27 11:00:00.000Z" });
        });
        note.getMetadata = (() => metadata) as never;
        await mount(note);
        sceneElements = elements;
        change();

        sceneElements = [ { ...elements[0], version: 99 } ];
        change();
        await waitFor(1500);
        finishCheck();
        await waitFor(5000);
        expect(vi.mocked(exportToSvg).mock.calls.map(([ { elements } ]) => elements))
            .toEqual([ sceneElements ]);
    });

    it("draws a missing or older picture once the note loads, unless read-only", async () => {
        const postedNoteIds = () => post.mock.calls.map(([ url ]) => String(url).split("/")[1]);
        const stale = buildNoteWithPicture("2026-10-27 11:00:00.000Z", PICTURE_TIME).note;
        await mount(stale);
        await waitFor(5000);
        expect(postedNoteIds()).toEqual([ stale.noteId ]);
        expect(vi.mocked(exportToSvg).mock.calls[0]?.[0].elements)
            .toMatchObject([ { id: "a1" } ]);

        // The notes that the canvas loads next.
        await mount(buildNoteWithPicture(PICTURE_TIME, PICTURE_TIME).note);
        await mount(buildNoteWithPicture("2026-10-27 11:00:00.000Z", PICTURE_TIME).note, true);
        await waitFor(5000);
        expect(postedNoteIds()).toEqual([ stale.noteId ]);

        const unpictured = buildNoteWithPicture(PICTURE_TIME).note;
        await mount(unpictured);
        await waitFor(5000);
        expect(postedNoteIds()).toEqual([ stale.noteId, unpictured.noteId ]);
    });
});

describe("useCanvasPersistence attachments", () => {
    interface LibraryEntry { id: string; name?: string; elements: object[] }
    interface StoredAttachment {
        attachmentId: string; role: string; title: string; blobId: string;
    }
    let container: HTMLElement;
    let puts: SavedData[];
    /** The library items that the server has, in attachments of the notes. */
    let stored: Map<string, StoredAttachment[]>;
    let library: LibraryEntry[];
    let parent: Component;
    let files: Record<string, { id: string, dataURL: string, mimeType: string }>;
    let api: ExcalidrawImperativeAPI;
    let sceneElements: (FakeElement & { fileId?: string })[];

    beforeEach(() => {
        vi.useFakeTimers();
        puts = [];
        parent = new Component();
        stored = new Map();
        library = [];
        files = {};
        sceneElements = [];
        server.put = vi.fn(async (url: string, data: SavedData) => {
            puts.push(data);
            const rows = stored.get(url.split("/")[1]) ?? [];
            const attachments: StoredAttachment[] = [];
            for (const { attachmentId, role, title, blobId, isDeleted } of data.attachments ?? []) {
                const index = rows.findIndex((row) => attachmentId
                    ? row.attachmentId === attachmentId : row.title === title);
                if (rows[index] && rows[index].blobId !== blobId) throw new Error("Refused");
                // As the server, saves nothing under the ID of an attachment that was deleted.
                if (index < 0 && (attachmentId || isDeleted)) continue;

                const id = rows[index]?.attachmentId ?? `new-${title}-${puts.length}`;
                const row = { attachmentId: id, role, title, blobId: `b${puts.length}` };
                rows.splice(index < 0 ? rows.length : index, 1, ...(isDeleted ? [] : [ row ]));
                if (!isDeleted) attachments.push(row);
            }
            return { blobId: "saved", attachments };
        }) as typeof server.put;
        vi.stubGlobal("fetch", vi.fn(async () =>
            new Response(new Blob([ "x" ], { type: "image/png" }))));
        api = {
            ...buildApi(() => sceneElements).api,
            getFiles: () => files,
            // As Excalidraw does, adds to its library or replaces it, and answers with the result.
            updateLibrary: vi.fn(async ({ libraryItems, merge }: {
                libraryItems: LibraryEntry[] | ((items: LibraryEntry[]) => LibraryEntry[]);
                merge?: boolean;
            }) => {
                const items = typeof libraryItems === "function"
                    ? libraryItems(library) : libraryItems;
                library = merge ? [ ...items, ...library ] : items;
                return library;
            })
        } as unknown as ExcalidrawImperativeAPI;
        container = document.createElement("div");
    });

    afterEach(() => {
        act(() => render(null, container));
        vi.unstubAllGlobals();
        vi.stubGlobal("logError", vi.fn());
        vi.stubGlobal("logInfo", vi.fn());
        vi.useRealTimers();
    });

    function buildItem(id: string, name?: string, width = 10): LibraryEntry {
        const element = { id: `${id}-1`, type: "rectangle", width, locked: true };
        return { id, name, elements: [ element ] };
    }

    /** A canvas note whose library and images are stored as attachments. */
    function buildNoteWith(entries: LibraryEntry[], imageIds: string[] = []) {
        const { note, elements } = buildCanvasNote([ "a1" ]);
        note.getMetadata = (async () => ({ utcDateModified: "" })) as never;
        const attachments = {
            canvasLibraryItem: entries.map((entry, index) => ({
                attachmentId: `library-${index}`, title: `${entry.id}${entry.name}`,
                role: "canvasLibraryItem", blobId: "b0", position: 10 * (index + 1),
                getBlob: async () => ({ blobId: "b0", getJsonContentSafely: () => entry })
            })),
            image: [
                { attachmentId: "export", title: CANVAS_EXPORT_TITLE, utcDateModified: "1" },
                ...imageIds.map((id) => ({ attachmentId: `att-${id}`, title: id }))
            ]
        };
        note.getAttachmentsByRole =
            (async (role: keyof typeof attachments) => attachments[role]) as never;
        // `froca` can have heard of a version that the canvas has not read.
        note.getAttachments = async () => attachments.canvasLibraryItem
            .map((attachment) => ({ ...attachment, blobId: "theirs" })) as never;
        stored.set(note.noteId, attachments.canvasLibraryItem.map(
            ({ attachmentId, role, title, blobId }) => ({ attachmentId, role, title, blobId })));
        return { note, elements };
    }

    async function mount(note: FNote, isReadOnly = false) {
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Probe note={note} apiRef={{ current: api }} isReadOnly={isReadOnly} />
                </ParentComponent.Provider>,
                container
            );
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(20);
        });
        await resolvedInitialData();
    }

    async function save() {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
    }

    /** Reports `items` as the library of the editor, as Excalidraw does after a change. */
    function changeLibrary(...items: LibraryEntry[]) {
        library = items;
        props?.onLibraryChange?.(items as never);
    }

    /** The titles of the library items that `note` has saved. */
    function getStoredTitles(note: FNote) {
        return stored.get(note.noteId)?.filter(({ role }) => role === "canvasLibraryItem")
            .map(({ title }) => title);
    }

    /** Makes the next save wait until the returned function is called. */
    function holdSave() {
        const put = vi.mocked(server.put).getMockImplementation();
        let finish = () => {};
        const hold = new Promise<void>((resolve) => {
            finish = resolve;
        });
        vi.mocked(server.put).mockImplementationOnce(async (url, data) => {
            await hold;
            return put?.(url, data);
        });
        return () => finish();
    }

    it("saves the library items as attachments, and deletes the one that is removed", async () => {
        const [ kept, dropped ] = [ buildItem("l1", "Kept"), buildItem("l2", "Dropped") ];
        const { note, elements } = buildNoteWith([ kept, dropped ]);
        await mount(note);
        expect((await resolvedInitialData())?.libraryItems).toEqual([ kept, dropped ]);

        // Excalidraw reports the library it loaded, which is no change.
        changeLibrary(kept, dropped);
        await save();
        expect(puts).toEqual([]);

        const added = buildItem("l3", "Added");
        changeLibrary(kept, added);
        await save();
        expect(getStoredTitles(note)).toEqual([ "l1Kept", "l3Added" ]);
        expect(puts).toHaveLength(1);
        // Only what changed, at the version that the canvas read.
        const row = { role: "canvasLibraryItem", mime: "application/json" };
        expect(puts[0].attachments).toEqual([
            {
                ...row, title: "l3Added", content: JSON.stringify(added), position: 20, blobId: ""
            },
            {
                ...row, title: "l2Dropped", content: "", attachmentId: "library-1", blobId: "b0",
                isDeleted: true
            }
        ]);

        // A later change of the scene alone does not send the library again.
        sceneElements = [ { ...elements[0], version: 99 } ];
        props?.onChange?.([], {} as never, {} as never);
        await save();
        expect(puts).toHaveLength(2);
        expect(puts[1].attachments).toEqual([]);

        // An item comes back in another attachment, whether the note had it when it loaded or not.
        const titleOf = ({ id, name }: LibraryEntry) => `${id}${name}`;
        for (const [ left, removed ] of [ [ kept, added ], [ added, kept ] ]) {
            changeLibrary(left);
            await save();
            expect(getStoredTitles(note)).toEqual([ titleOf(left) ]);
            changeLibrary(left, removed);
            await save();
            expect(getStoredTitles(note)).toEqual([ titleOf(left), titleOf(removed) ]);
        }
    });

    it("saves nothing when a library loads as an older version saved it", async () => {
        const item = buildItem("l1", "Old");
        const text = { id: "t1", type: "text", text: "" };
        const elements = [
            { id: "l1-1", type: "rectangle", width: 10 }, { ...text, isDeleted: true }
        ];
        const { note } = buildNoteWith([ { ...item, elements } ]);
        await mount(note);
        changeLibrary(item);
        await save();
        expect(puts).toEqual([]);
    });

    it("saves the library when only the name or the drawing of an item changes", async () => {
        const { note } = buildNoteWith([ buildItem("l1", "Old") ]);
        await mount(note);
        changeLibrary(buildItem("l1", "New"));
        await save();
        expect(puts).toHaveLength(1);
        expect(getStoredTitles(note)).toEqual([ "l1New" ]);

        const changed = buildItem("l1", "New", 20);
        changeLibrary(changed);
        await save();
        expect(puts[1].attachments).toMatchObject([ { content: JSON.stringify(changed) } ]);
    });

    it.each([ 0, 1 ])("deletes one of two items that differ in the name only (%i)",
        async (index) => {
            const items = [ buildItem("item0", undefined, 230), buildItem("item0", "Wide", 120) ];
            const { note } = buildNoteWith(items);
            await mount(note);
            changeLibrary(...items);
            await save();
            expect(puts).toEqual([]);

            const [ left ] = items.toSpliced(index, 1);
            changeLibrary(left);
            await save();
            expect(getStoredTitles(note)).toEqual([ `item0${left.name}` ]);
        });

    it("loads the items in the order of their attachments, and puts new ones first", async () => {
        const items = [ "l1", "l2", "l3" ].map((id) => buildItem(id, "Item"));
        const { note } = buildNoteWith(items);
        const attachments = await note.getAttachmentsByRole("canvasLibraryItem");
        // `froca` has the attachments that it heard of last at the end.
        const { position, ...withoutPosition } = attachments[0];
        expect(position).toBe(10);
        note.getAttachmentsByRole = (async (role: string) => role === "canvasLibraryItem"
            ? [ attachments[2], attachments[1], withoutPosition ] : []) as never;
        await mount(note);
        expect((await resolvedInitialData())?.libraryItems).toEqual(items);

        changeLibrary(buildItem("l5", "New"), buildItem("l4", "New"), ...items);
        await save();
        expect(puts[0].attachments).toMatchObject([
            { title: "l5New", position: -20 }, { title: "l4New", position: -10 }
        ]);
        expect(puts[0].attachments).toHaveLength(2);
    });

    it("keeps two attachments with one title apart", async () => {
        const twins = [ buildItem("l1", "Twin"), buildItem("l2"), buildItem("l1", "Twin", 20) ];
        const { note } = buildNoteWith(twins);
        await mount(note);
        const items = (await resolvedInitialData())?.libraryItems as unknown as LibraryEntry[];
        const [ first, other, second ] = items;
        expect([ first, other ]).toEqual(twins.slice(0, 2));
        expect(second).toEqual({ ...twins[2], id: second.id });
        expect(second.id).not.toBe(first.id);
        changeLibrary(...items);
        await save();
        expect(puts).toEqual([]);

        // Another version of the second one gets a title of its own.
        const changed = { ...second, elements: buildItem("l1", "", 30).elements };
        changeLibrary(first, other, changed);
        await save();
        expect(puts[0].attachments).toMatchObject([
            { title: `${second.id}Twin`, position: 30 },
            { title: "l1Twin", attachmentId: "library-2", isDeleted: true }
        ]);
        changeLibrary(other, changed);
        await save();
        expect(getStoredTitles(note)).toEqual([ "l2undefined", `${second.id}Twin` ]);
    });

    it("saves the library again after a save whose answer got lost", async () => {
        const item = buildItem("l1", "Kept");
        const { note } = buildNoteWith([ item ]);
        await mount(note);
        const put = vi.mocked(server.put).getMockImplementation();
        vi.mocked(server.put).mockImplementationOnce(async (url, data) => {
            await put?.(url, data);
            throw new Error("offline");
        });
        note.getAttachments = async () => [];
        changeLibrary();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1001);
        });
        expect(server.put).toHaveBeenCalledOnce();
        expect(getStoredTitles(note)).toEqual([]);

        // The library is again as it was when the note loaded, but the attachment is gone.
        changeLibrary(item);
        await save();
        expect(getStoredTitles(note)).toEqual([ "l1Kept" ]);
    });

    it("saves a change that is undone while its save is on its way", async () => {
        const { note } = buildNoteWith([]);
        await mount(note);
        const finish = holdSave();
        changeLibrary(buildItem("l1", "Added"));
        await save();
        changeLibrary();
        finish();
        await save();
        await save();
        expect(getStoredTitles(note)).toEqual([]);
    });

    /** Another page saves `entries` as the library of `note`, or `componentId` does. */
    async function saveElsewhere(note: FNote, entries: LibraryEntry[], componentId = "other") {
        const { note: saved } = buildNoteWith(entries);
        note.getAttachmentsByRole = saved.getAttachmentsByRole;
        stored.set(note.noteId, stored.get(saved.noteId) ?? []);
        await reportChange(note, componentId);
    }

    async function reportChange(note: FNote, componentId = "other", role = "canvasLibraryItem") {
        const loadResults = new LoadResults([]);
        loadResults.addAttachmentRow({ ownerId: note.noteId, role } as never, componentId);
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults });
            await vi.advanceTimersByTimeAsync(1);
        });
    }

    /** Counts how often `note` reads its library. */
    function countReads(note: FNote) {
        const read = vi.fn(note.getAttachmentsByRole);
        note.getAttachmentsByRole = read;
        return () => read.mock.calls.filter(([ role ]) => role === "canvasLibraryItem").length;
    }

    it("shows a library that changes elsewhere, and saves nothing for that", async () => {
        const [ first, second ] = [ buildItem("l1", "First"), buildItem("l2", "Second") ];
        const fileItem = buildItem("l0", "Icon");
        fileItems.push(fileItem);
        onTestFinished(() => void fileItems.pop());
        const { note } = buildNoteWith([ first ]);
        const countNoteReads = countReads(note);
        await mount(note);

        // Excalidraw adds the first library to its own one, so nothing replaces that before.
        await saveElsewhere(note, [ second, first ]);
        expect(api.updateLibrary).not.toHaveBeenCalled();
        changeLibrary(first, fileItem);
        await vi.waitFor(() => expect(library).toEqual([ second, first, fileItem ]));
        changeLibrary(...library);
        await saveElsewhere(note, [ second ]);
        expect(library).toEqual([ second, fileItem ]);
        changeLibrary(...library);
        await save();
        expect(puts).toEqual([]);

        // The saves of this canvas, other attachments and other notes change nothing here.
        const [ reads, updates ] = [ countNoteReads(), vi.mocked(api.updateLibrary).mock.calls ];
        const updateCount = updates.length;
        await reportChange(note, parent.componentId);
        await reportChange(note, "other", "image");
        await reportChange(buildNoteWith([]).note);
        expect([ countNoteReads(), updates.length ]).toEqual([ reads, updateCount ]);

        // A change of the canvas is based on what it shows by now.
        changeLibrary(fileItem);
        await save();
        expect(puts[0].attachments).toMatchObject([ { title: "l2Second", isDeleted: true } ]);
    });

    it("saves its own changes before it shows those of another page", async () => {
        const [ item, added ] = [ buildItem("l1", "Item"), buildItem("l2", "Added") ];
        const { note } = buildNoteWith([ item ]);
        await mount(note);
        changeLibrary(item);
        const finish = holdSave();
        changeLibrary(added, item);
        await save();

        const theirs = buildItem("l3", "Theirs");
        await saveElsewhere(note, [ theirs, item ]);
        expect(library).toEqual([ added, item ]);
        expect(api.updateLibrary).not.toHaveBeenCalled();
        // The page hears of its own save some time after the answer.
        const { getAttachmentsByRole } = buildNoteWith([ added, theirs, item ]).note;
        const waitForOwnSaves = vi.spyOn(ws, "waitForMaxKnownEntityChangeId");
        waitForOwnSaves.mockImplementation(async () => {
            note.getAttachmentsByRole = getAttachmentsByRole;
        });
        finish();
        await save();
        waitForOwnSaves.mockRestore();
        expect(library).toEqual([ added, theirs, item ]);
        expect(getStoredTitles(note)).toEqual([ "l3Theirs", "l1Item", "l2Added" ]);
    });

    it("keeps a change that is made while it reads the library again", async () => {
        const [ item, added ] = [ buildItem("l1", "Item"), buildItem("l2", "Added") ];
        const { note } = buildNoteWith([ item ]);
        await mount(note);
        changeLibrary(item);
        const { note: changed } = buildNoteWith([]);
        const finish = holdLibrary(changed);
        await saveElsewhere(note, []);
        note.getAttachmentsByRole = changed.getAttachmentsByRole;
        // The first change is shown at once, and the second one while the library is read.
        changeLibrary();
        await reportChange(note);
        changeLibrary(added);
        finish();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(library).toEqual([ added ]);
        await save();
        expect(getStoredTitles(note)).toEqual([ "l2Added" ]);
    });

    it("reads the library again if it saves a change meanwhile", async () => {
        const [ item, added ] = [ buildItem("l1", "Item"), buildItem("l2", "Added") ];
        const { note } = buildNoteWith([ item ]);
        await mount(note);
        changeLibrary(item);
        const finish = holdLibrary(note);
        await reportChange(note);
        for (const items of [ [ added, item ], [ item ] ]) {
            changeLibrary(...items);
            await save();
        }
        expect(puts).toHaveLength(2);

        // This answer is that of before the saves, though the library is as it was.
        note.getAttachmentsByRole = buildNoteWith([ item ]).note.getAttachmentsByRole;
        const countNoteReads = countReads(note);
        finish();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        changeLibrary(...library);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(countNoteReads()).toBe(1);
        expect(library).toEqual([ item ]);
    });

    it("bases a save on the version that it has read since its last one", async () => {
        const { note } = buildNoteWith([ buildItem("l1", "Item") ]);
        await mount(note);
        changeLibrary(buildItem("l1", "Item", 15));
        await save();
        expect(puts).toHaveLength(1);

        const theirs = buildItem("l1", "Item", 20);
        await saveElsewhere(note, [ theirs ]);
        expect(library).toEqual([ theirs ]);
        changeLibrary(theirs);
        changeLibrary();
        await save();
        expect(getStoredTitles(note)).toEqual([]);
    });

    it("tries again at the next change if the library cannot be read", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const item = buildItem("l1", "Item");
        const { note } = buildNoteWith([ item ]);
        await mount(note);
        changeLibrary(item);
        note.getAttachmentsByRole = async () => {
            throw new Error("offline");
        };
        const countNoteReads = countReads(note);
        await reportChange(note);
        await save();
        expect(countNoteReads()).toBe(1);
        expect(library).toEqual([ item ]);

        // The canvas has reported the same library, or the user has opened it.
        note.getAttachmentsByRole = buildNoteWith([]).note.getAttachmentsByRole;
        changeLibrary(item);
        await vi.waitFor(() => expect(library).toEqual([]));
        logged.mockRestore();
    });

    /** Lets `note` list its library, without the content of the item with `id`. */
    function failToRead(note: FNote, id: string) {
        const { getAttachmentsByRole } = note;
        note.getAttachmentsByRole = async (role) =>
            (await getAttachmentsByRole(role)).map((attachment) => attachment.title.startsWith(id)
                ? { ...attachment, getBlob: async () => null } as never : attachment);
    }

    it("keeps an item whose content cannot be read again", async () => {
        const items = [ "l1", "l2", "l3" ].map((id) => buildItem(id, "Item"));
        const { note } = buildNoteWith(items.slice(0, 2));
        await mount(note);
        changeLibrary(...items.slice(0, 2));
        const all = buildNoteWith(items).note;
        note.getAttachmentsByRole = all.getAttachmentsByRole;
        failToRead(note, "l1");
        note.attachments = [];
        await reportChange(note);
        await save();
        expect(api.updateLibrary).not.toHaveBeenCalled();
        expect(puts).toEqual([]);
        // `froca` can list an attachment that the server does not have any more.
        expect(note.attachments).toBeNull();

        note.getAttachmentsByRole = all.getAttachmentsByRole;
        note.attachments = [];
        await reportChange(note);
        expect(library).toEqual(items);
        expect(note.attachments).toEqual([]);
    });

    it("reads the items that are missing in a library that has just opened", async () => {
        const items = [ "l1", "l2" ].map((id) => buildItem(id, "Item"));
        const { note } = buildNoteWith(items);
        const { getAttachmentsByRole } = note;
        failToRead(note, "l1");
        await mount(note);
        expect((await resolvedInitialData())?.libraryItems).toEqual([ items[1] ]);
        note.getAttachmentsByRole = getAttachmentsByRole;
        changeLibrary(items[1]);
        await vi.waitFor(() => expect(library).toEqual(items));

        // The same when the tab shows another note, and comes back.
        await mount(buildNoteWith([]).note);
        failToRead(note, "l2");
        await mount(note);
        await vi.waitFor(() => expect(library).toEqual([ items[0] ]));
        note.getAttachmentsByRole = getAttachmentsByRole;
        changeLibrary(items[0]);
        await vi.waitFor(() => expect(library).toEqual(items));
        await save();
        expect(puts).toEqual([]);
    });

    /** Another page changes the drawing of `note`. */
    async function drawElsewhere(note: FNote) {
        const elements = [ { id: "drawn", type: "rectangle", version: 50 } ];
        const content = JSON.stringify({ type: "excalidraw", version: 2, elements });
        note.getBlob = async () => ({ blobId: "drawn", content }) as never;
        const loadResults = new LoadResults([]);
        loadResults.addNoteContent(note.noteId, "other");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults });
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
    }

    it("keeps the library when only the drawing changes elsewhere", async () => {
        const [ item, added ] = [ buildItem("l1", "Item"), buildItem("l2", "Added") ];
        const { note } = buildNoteWith([ item ]);
        await mount(note);
        changeLibrary(item);
        changeLibrary(added, item);
        await save();
        const countNoteReads = countReads(note);
        await drawElsewhere(note);
        expect(vi.mocked(api.updateScene).mock.lastCall?.[0].elements)
            .toMatchObject([ { id: "drawn" } ]);
        expect(api.updateLibrary).not.toHaveBeenCalled();
        expect(countNoteReads()).toBe(0);

        // The canvas still knows the version that it has saved itself.
        changeLibrary(item);
        await save();
        expect(getStoredTitles(note)).toEqual([ "l1Item" ]);

        // The library that could not be read is read again.
        const { getAttachmentsByRole } = buildNoteWith([ added, item ]).note;
        note.getAttachmentsByRole = getAttachmentsByRole;
        failToRead(note, "l1");
        await reportChange(note);
        await drawElsewhere(note);
        expect(api.updateLibrary).not.toHaveBeenCalled();
        note.getAttachmentsByRole = getAttachmentsByRole;
        await drawElsewhere(note);
        expect(library).toEqual([ added, item ]);
    });

    it("drops the changes that a draft keeps when the user loads the other version", async () => {
        vi.spyOn(toast, "closePersistent").mockImplementation(() => {});
        const showQuestion = vi.spyOn(toast, "showPersistent").mockImplementation(() => {});
        const item = buildItem("l1", "Item");
        const { note } = buildNoteWith([ item ]);
        await mount(note);
        changeLibrary(item);
        const [ own, all ] = [ buildItem("l2", "Own"), buildNoteWith([ item ]).note ];
        const conflict = { reason: "version", message: "", blobId: "other", isVersioned: true };
        vi.mocked(server.put).mockRejectedValueOnce(JSON.stringify(conflict));
        server.post = vi.fn(async () => ({ isKept: true })) as typeof server.post;
        server.get = vi.fn(async () => ({ blobId: "other", content: "{}" })) as typeof server.get;
        changeLibrary(own, item);
        await save();

        // The page has not heard of an item that the canvas has saved before.
        const { getAttachmentsByRole } = buildNoteWith([ own, item ]).note;
        note.getAttachmentsByRole = all.getAttachmentsByRole;
        const waitForOwnSaves = vi.spyOn(ws, "waitForMaxKnownEntityChangeId");
        waitForOwnSaves.mockImplementation(async () => {
            note.getAttachmentsByRole = getAttachmentsByRole;
        });
        const [ , loadOther ] = showQuestion.mock.lastCall?.[0].buttons ?? [];
        await act(async () => {
            loadOther.onClick({ dismissToast: () => {} });
            await vi.advanceTimersByTimeAsync(20);
        });
        expect(library).toEqual([ item ]);
        changeLibrary(item);
        await vi.waitFor(() => expect(library).toEqual([ own, item ]));
        expect(puts).toEqual([]);
        waitForOwnSaves.mockRestore();
    });

    it("keeps the library of the next note when a save of the last one ends", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { note: last } = buildNoteWith([ buildItem("l1", "Last") ]);
        await mount(last);
        const finish = holdSave();
        changeLibrary();
        await save();
        const nextItem = buildItem("l2", "Next");
        const { note: next } = buildNoteWith([ nextItem ]);
        await mount(next);
        await vi.waitFor(() => expect(library).toEqual([ nextItem ]));
        changeLibrary(nextItem);

        // The change of the next note is still to be read when the save of the last one ends.
        next.getAttachmentsByRole = async () => {
            throw new Error("offline");
        };
        await reportChange(next);
        finish();
        await save();
        expect(library).toEqual([ nextItem ]);
        expect(puts).toHaveLength(1);
        logged.mockRestore();
    });

    it("keeps the library of the next note apart from a late save of the last one", async () => {
        const { note: last } = buildNoteWith([]);
        await mount(last);
        const finish = holdSave();
        changeLibrary(buildItem("l1", "Last"));
        await save();

        const { note: next } = buildNoteWith([ buildItem("l2", "Next") ]);
        await mount(next);
        await vi.waitFor(() => expect(library).toMatchObject([ { id: "l2" } ]));
        finish();
        await save();
        expect(getStoredTitles(last)).toEqual([ "l1Last" ]);

        changeLibrary();
        await save();
        expect(getStoredTitles(next)).toEqual([]);
        expect(getStoredTitles(last)).toEqual([ "l1Last" ]);
    });

    it("saves the items of the canvas only, without those of library files", async () => {
        const [ own, fileItem ] = [ buildItem("l1", "Own"), buildItem("l0", "Icon") ];
        fileItems.push(fileItem);
        onTestFinished(() => void fileItems.pop());
        await mount(buildNoteWith([ own ]).note);
        changeLibrary(own, fileItem);
        await save();
        expect(puts).toEqual([]);

        changeLibrary(buildItem("l2", "Added"), own, fileItem);
        await save();
        expect(puts[0].attachments?.map(({ title, position }) => [ title, position ]))
            .toEqual([ [ "l2Added", 0 ] ]);
        // Every editor of the page shows the library that was updated last, so a save updates none.
        expect(api.updateLibrary).not.toHaveBeenCalled();
    });

    /** Makes the library of `note` load only once the returned function is called. */
    function holdLibrary(note: FNote) {
        const readAttachments = note.getAttachmentsByRole.bind(note);
        let finish = () => {};
        const hold = new Promise<void>((resolve) => {
            finish = resolve;
        });
        note.getAttachmentsByRole = async (role) => {
            if (role === "canvasLibraryItem") await hold;
            return readAttachments(role);
        };
        return () => finish();
    }

    it("shows the library of the next note with the library files, once it loads", async () => {
        const [ last, nextItem ] = [ buildItem("l1", "Last"), buildItem("l2", "Next") ];
        const fileItem = buildItem("l0", "Icon");
        fileItems.push(fileItem);
        onTestFinished(() => void fileItems.pop());
        await mount(buildNoteWith([ last ]).note);

        const next = buildNoteWith([ nextItem ]).note;
        const finish = holdLibrary(next);
        await mount(next);
        // The library is opened before that of the next note has loaded.
        changeLibrary(last, fileItem);
        await save();
        expect(puts).toEqual([]);

        finish();
        await vi.waitFor(() => expect(library).toEqual([ nextItem, fileItem ]));
        // The library that the note has loaded is the one to save before Excalidraw reports it.
        sceneElements = [ { id: "a1", type: "rectangle", version: 99 } ];
        props?.onChange?.([], {} as never, {} as never);
        await save();
        expect(puts.map(({ attachments }) => attachments)).toEqual([ [] ]);
        expect(getStoredTitles(next)).toEqual([ "l2Next" ]);
        changeLibrary(nextItem, fileItem);
        await save();
        expect(puts).toHaveLength(1);
    });

    it("keeps the library when an earlier load of the same note ends late", async () => {
        const { note: first } = buildNoteWith([]);
        await mount(first);
        const { note } = buildNoteWith([ buildItem("l1", "Kept") ]);
        const { getAttachmentsByRole } = note;
        const finish = holdLibrary(note);
        await mount(note);
        await mount(first);
        note.getAttachmentsByRole = getAttachmentsByRole;
        await mount(note);
        await vi.waitFor(() => expect(library).toMatchObject([ { id: "l1" } ]));

        changeLibrary(buildItem("l2", "Added"), buildItem("l1", "Kept"));
        finish();
        await save();
        expect(library).toMatchObject([ { id: "l2" }, { id: "l1" } ]);
        expect(getStoredTitles(note)).toEqual([ "l1Kept", "l2Added" ]);
    });

    it("saves no library with a note whose own has not loaded", async () => {
        const { note } = buildNoteWith([]);
        // The saves of the first note fail, so its library still counts as changed.
        vi.mocked(server.put).mockImplementation(async (url, data) => {
            if (url.includes(note.noteId)) throw new Error("offline");
            puts.push(data as SavedData);
        });
        await mount(note);
        changeLibrary(buildItem("l1", "Last"));
        await save();
        expect(server.put).toHaveBeenCalled();

        const { note: next, elements } = buildNoteWith([ buildItem("l2", "Next") ]);
        holdLibrary(next);
        await mount(next);
        sceneElements = [ { ...elements[0], version: 99 } ];
        props?.onChange?.([], {} as never, {} as never);
        await save();
        expect(puts.map(({ attachments }) => attachments)).toEqual([ [] ]);
        expect(getStoredTitles(next)).toEqual([ "l2Next" ]);
    });

    it("leaves out an item that cannot be read, and keeps its attachment", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const item = buildItem("l1", "Kept");
        const { note } = buildNoteWith([ { id: "l0", name: "Broken" } as LibraryEntry, item ]);
        await mount(note);
        expect((await resolvedInitialData())?.libraryItems).toEqual([ item ]);
        expect(logged).toHaveBeenCalledOnce();
        changeLibrary(buildItem("l2", "Added"), item);
        await save();
        expect(getStoredTitles(note)).toEqual([ "l0Broken", "l1Kept", "l2Added" ]);
        logged.mockRestore();
    });

    it("keeps the attachments of a library that cannot be read", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        await mount(buildNoteWith([ buildItem("l0", "Last") ]).note);
        const { note } = buildNoteWith([ buildItem("l1", "Kept") ]);
        const readAttachments = note.getAttachmentsByRole.bind(note);
        note.getAttachmentsByRole = async (role) => {
            if (role === "canvasLibraryItem") throw new Error("offline");
            return readAttachments(role);
        };
        await mount(note);
        await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce());
        expect(library).toEqual([]);
        changeLibrary(buildItem("l2", "Added"));
        await save();
        expect(getStoredTitles(note)).toEqual([ "l1Kept", "l2Added" ]);
        logged.mockRestore();
    });

    it("saves neither the library nor the scene of a read-only canvas", async () => {
        const { note, elements } = buildNoteWith([]);
        await mount(note, true);
        sceneElements = [ { ...elements[0], version: 99 } ];
        props?.onChange?.([], {} as never, {} as never);
        changeLibrary(buildItem("l1", "New"));
        await save();
        expect(puts).toEqual([]);
    });

    it("loads the images from their attachments, and uploads only new ones", async () => {
        const { note, elements } = buildNoteWith([], [ "img1" ]);
        await mount(note);
        expect(Object.values((await resolvedInitialData())?.files ?? {}))
            .toMatchObject([
                { id: "img1", mimeType: "image/png", dataURL: "data:image/png;base64,eA==" }
            ]);

        files = {
            img1: { id: "img1", dataURL: "data:image/png;base64,eA==", mimeType: "image/png" },
            img2: { id: "img2", dataURL: "data:image/png;base64,eQ==", mimeType: "image/png" }
        };
        const images = [ "img1", "img2" ].map((fileId) =>
            ({ id: `e-${fileId}`, type: "image", version: 1, fileId }));
        sceneElements = [ ...elements, ...images ];
        props?.onChange?.([], {} as never, {} as never);
        await save();
        expect(puts[0].attachments?.map(({ title, role }) => [ title, role ]))
            .toEqual([ [ "img2", "image" ] ]);
        expect(JSON.parse(puts[0].content).files).toEqual({});

        sceneElements = [ ...sceneElements, { id: "a2", type: "rectangle", version: 1 } ];
        props?.onChange?.([], {} as never, {} as never);
        await save();
        expect(puts[1].attachments).toEqual([]);

        // The next note in the same editor brings its own images and library.
        const next = buildNoteWith([ buildItem("l9", "Next") ], [ "img9" ]);
        await mount(next.note);
        await vi.waitFor(() => expect(vi.mocked(api.addFiles).mock.lastCall?.[0])
            .toMatchObject([ { id: "img9" } ]));
        expect(library).toEqual([ buildItem("l9", "Next") ]);
    });

    it("leaves out the images and the library of a note left before they loaded", async () => {
        await mount(buildNoteWith([]).note);
        const left = buildNoteWith([ buildItem("l1", "Left") ], [ "img1" ]).note;
        const readAttachments = left.getAttachmentsByRole.bind(left);
        let finish = () => {};
        const hold = new Promise<void>((resolve) => {
            finish = resolve;
        });
        left.getAttachmentsByRole = async (role) => {
            await hold;
            return readAttachments(role);
        };
        await mount(left);
        const shown = [ buildItem("l2", "Shown") ];
        await mount(buildNoteWith(shown, [ "img2" ]).note);
        const addedImages = () => vi.mocked(api.addFiles).mock.calls
            .flatMap(([ added ]) => added.map(({ id }) => id));
        await vi.waitFor(() => expect(addedImages()).toEqual([ "img2" ]));
        finish();
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
        await save();
        expect(addedImages()).toEqual([ "img2" ]);
        expect(library).toEqual(shown);
    });

    it("shows an image that an old note keeps in its content, and saves it as an attachment",
        async () => {
            const { note, elements } = buildNoteWith([]);
            const image = {
                id: "old", dataURL: "data:image/png;base64,eA==", mimeType: "image/png"
            };
            const scene = [ ...elements, { id: "e1", type: "image", version: 1, fileId: "old" } ];
            const { blobId } = (await note.getBlob()) ?? {};
            note.getBlob = (async () => ({ blobId, content: JSON.stringify({
                type: "excalidraw", version: 2, elements: scene, files: { old: image }, appState: {}
            }) })) as never;
            await mount(note);
            expect((await resolvedInitialData())?.files).toEqual({ old: image });

            files = { old: image };
            sceneElements = [ { ...scene[0], version: 99 }, scene[1] ];
            props?.onChange?.([], {} as never, {} as never);
            await save();
            expect(puts[0].attachments).toMatchObject([ { title: "old", role: "image" } ]);
            expect(JSON.parse(puts[0].content).files).toEqual({});
        });

    it("starts with an empty canvas for content that is not a drawing", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { note } = buildNoteWith([]);
        const { blobId } = (await note.getBlob()) ?? {};
        note.getBlob = (async () => ({ blobId, content: "<p>text</p>" })) as never;
        await mount(note);
        const initialData = await resolvedInitialData();
        expect(initialData).toMatchObject({ elements: [], files: {}, libraryItems: [] });
        expect(logged).toHaveBeenCalledOnce();
        logged.mockRestore();
    });

    it("shows the scene even when its attachments cannot be read", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { note } = buildNoteWith([]);
        note.getAttachmentsByRole = async () => {
            throw new Error("offline");
        };
        await mount(note);
        expect((await resolvedInitialData())?.elements).toMatchObject([ { id: "a1" } ]);
        expect(logged).toHaveBeenCalled();
        changeLibrary(buildItem("l1", "Added"));
        await save();
        expect(getStoredTitles(note)).toEqual([ "l1Added" ]);
        logged.mockRestore();
    });

    it("saves a change to the grid or the background that no element shows", async () => {
        const { note, elements } = buildNoteWith([]);
        const appState = { gridModeEnabled: false };
        api.getAppState = (() => appState) as never;
        await mount(note);
        sceneElements = [ { ...elements[0], version: 99 } ];
        props?.onChange?.([], appState as never, {} as never);
        await save();
        props?.onChange?.([], appState as never, {} as never);
        await save();
        expect(puts).toHaveLength(1);

        appState.gridModeEnabled = true;
        props?.onChange?.([], appState as never, {} as never);
        await save();
        expect(puts).toHaveLength(2);
        expect(JSON.parse(puts[1].content).appState.gridModeEnabled).toBe(true);
    });
});

describe("useCanvasDrawingPersistence", () => {
    const IMAGE = { id: "f1", dataURL: "data:image/png;base64,AA==", mimeType: "image/png" };
    const UNUSED_IMAGE = { ...IMAGE, id: "f2" };
    let container: HTMLElement;
    let drawingProps: ReturnType<typeof useCanvasDrawingPersistence> | undefined;
    let sceneElements: FakeElement[];
    let sceneFiles: Record<string, unknown>;
    let appState: Record<string, unknown>;
    let updateScene: ReturnType<typeof vi.fn>;
    /** The Excalidraw API of the last mount. */
    let lastApi: ExcalidrawImperativeAPI;
    let parent: Component;
    /** The note that owns the drawings, with a picture saved after them. */
    let owner: FNote;

    function DrawingProbe({ attachment, editor, apiRef, options }: {
        attachment: FAttachment;
        editor: ContentEditor | undefined;
        apiRef: RefObject<ExcalidrawImperativeAPI | null>;
        options?: Parameters<typeof useCanvasDrawingPersistence>[4];
    }) {
        drawingProps = useCanvasDrawingPersistence(attachment, editor, apiRef, "light", options);
        return null;
    }

    beforeEach(() => {
        drawingProps = undefined;
        sceneElements = [];
        sceneFiles = { f1: IMAGE, f2: UNUSED_IMAGE };
        updateScene = vi.fn();
        parent = new Component();
        owner = buildNote({ title: "Owner" });
        owner.getAttachmentsByRole = (async () => [
            { title: "a1.svg", utcDateModified: "2026-01-02 00:00:00.000Z" }
        ]) as never;
        appState = {
            scrollX: 1, scrollY: 2, zoom: { value: 1 }, gridModeEnabled: false,
            viewBackgroundColor: "transparent", theme: "light"
        };
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    function buildAttachment(content: object) {
        const getBlob = vi.fn(async () => ({ content: JSON.stringify(content) }));
        const attachment = {
            attachmentId: "a1", ownerId: owner.noteId, utcDateModified: "2026-01-01 00:00:00.000Z",
            getBlob
        } as unknown as FAttachment;
        return { attachment, getBlob };
    }

    function buildEditor(unsavedContent?: string) {
        return {
            canEdit: () => true,
            getUnsavedContent: vi.fn(() => unsavedContent),
            scheduleSave: vi.fn(),
            postponeSave: vi.fn(),
            release: vi.fn()
        } satisfies ContentEditor;
    }

    async function mount(
        attachment: FAttachment,
        editor: ContentEditor | undefined,
        options?: Parameters<typeof useCanvasDrawingPersistence>[4],
        target = container
    ) {
        const api = {
            getSceneElements: () => sceneElements,
            getSceneElementsIncludingDeleted: () => sceneElements,
            getAppState: () => appState,
            getFiles: () => sceneFiles,
            updateScene,
            addFiles: vi.fn(),
            history: { clear: vi.fn() },
            registerAction: vi.fn()
        } as unknown as ExcalidrawImperativeAPI;
        lastApi = api;
        const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <DrawingProbe
                        attachment={attachment}
                        editor={editor}
                        apiRef={apiRef}
                        options={options}
                    />
                </ParentComponent.Provider>,
                target
            );
        });
        return await (drawingProps?.initialData as Promise<ExcalidrawInitialDataState>);
    }

    function change() {
        drawingProps?.onChange?.([], appState as never, {});
    }

    /** Reports a save of the attachment `a1` made by `componentId`, and waits until it shows. */
    async function reportSave(row: object = { attachmentId: "a1" }, componentId = "other") {
        const loadResults = new LoadResults([]);
        loadResults.addAttachmentRow(row as never, componentId);
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults });
            await new Promise((resolve) => setTimeout(resolve));
        });
    }

    /** Has the mocked Excalidraw show the elements that `updateScene()` replaces. */
    function showUpdatedElements() {
        updateScene.mockImplementation((data: { elements?: FakeElement[] }) => {
            if (data.elements) sceneElements = data.elements;
        });
    }

    it("loads the drawing with its images, over the note unless it has a background", async () => {
        const elements = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment } = buildAttachment({ elements, files: { f1: IMAGE }, appState: {} });
        expect(await mount(attachment, buildEditor())).toEqual({
            elements,
            appState: { viewBackgroundColor: "transparent", theme: "light" },
            files: { f1: IMAGE }
        });

        act(() => render(null, container));
        const colored = buildAttachment({ elements, appState: { viewBackgroundColor: "#ffc9c9" } });
        expect((await mount(colored.attachment, buildEditor())).appState)
            .toEqual({ viewBackgroundColor: "#ffc9c9", theme: "light" });

        act(() => render(null, container));
        const tool = {
            type: "custom", customType: "none", locked: false, lastActiveTool: null
        } as const;
        expect((await mount(colored.attachment, buildEditor(), { initialTool: tool })).appState)
            .toEqual({ viewBackgroundColor: "#ffc9c9", theme: "light", activeTool: tool });
    });

    it("loads the content that the note has not saved yet over the saved one", async () => {
        const { attachment, getBlob } = buildAttachment({ elements: [] });
        const unsaved = JSON.stringify({ elements: [ { id: "u1", type: "line", version: 1 } ] });

        const initialData = await mount(attachment, buildEditor(unsaved));
        expect(initialData.elements?.map((element) => element.id)).toEqual([ "u1" ]);
        expect(getBlob).not.toHaveBeenCalled();
    });

    it("saves a change to the scene or to its background, with the images it uses", async () => {
        const loaded = [
            { id: "r1", type: "rectangle", version: 3 },
            { id: "i1", type: "image", version: 1, fileId: "f1" }
        ];
        const { attachment } = buildAttachment({ elements: loaded, files: { f1: IMAGE } });
        const editor = buildEditor();
        await mount(attachment, editor);

        // Excalidraw reports its empty scene, then the loaded one, before any edit.
        change();
        sceneElements = loaded;
        change();
        expect(editor.scheduleSave).not.toHaveBeenCalled();

        sceneElements = [ { ...loaded[0], version: 4 }, loaded[1] ];
        change();
        expect(editor.scheduleSave).toHaveBeenCalledTimes(1);
        const [ getContent, onSaved ] = editor.scheduleSave.mock.calls[0];
        expect(JSON.parse(getContent())).toEqual({
            type: "excalidraw",
            version: 2,
            elements: sceneElements,
            files: { f1: IMAGE },
            appState: {
                scrollX: 1, scrollY: 2, zoom: { value: 1 }, gridModeEnabled: false,
                viewBackgroundColor: "transparent"
            }
        });

        // Once the saves pause, the drawing saves its picture, drawn with the images loaded in
        // Excalidraw.
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        vi.mocked(exportToSvg).mockClear().mockResolvedValueOnce(svgOf("picture"));
        vi.useFakeTimers();
        await act(async () => onSaved(getContent()));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(29000);
        });
        expect(exportToSvg).not.toHaveBeenCalled();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        vi.useRealTimers();
        await vi.waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith(
            `notes/${owner.noteId}/attachments?matchBy=title`,
            expect.objectContaining({ title: "a1.svg" })
        ));
        expect(vi.mocked(exportToSvg).mock.calls[0]?.[0].files).toBe(sceneFiles);
        post.mockRestore();

        appState = { ...appState, viewBackgroundColor: "#ffc9c9" };
        change();
        change();
        expect(editor.scheduleSave).toHaveBeenCalledTimes(2);

        act(() => render(null, container));
        expect(editor.release).toHaveBeenCalledOnce();
    });

    it("saves a pen stroke to 3 decimals", async () => {
        const { attachment } = buildAttachment({ elements: [] });
        const editor = buildEditor();
        await mount(attachment, editor);
        change();

        sceneElements = [ PEN_STROKE ];
        change();
        const [ getContent ] = editor.scheduleSave.mock.calls[0] ?? [];
        expect(JSON.parse(getContent?.() ?? "null")?.elements).toEqual([ SAVED_PEN_STROKE ]);
    });

    it("postpones the save at each change and holds it while the pointer is down", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment } = buildAttachment({ elements: loaded });
        const editor = buildEditor();
        await mount(attachment, editor);
        change();
        sceneElements = loaded;
        change();
        expect(editor.postponeSave).not.toHaveBeenCalled();

        appState = { ...appState, cursorButton: "down" };
        sceneElements = [ { ...loaded[0], version: 4 } ];
        change();
        sceneElements = [ { ...loaded[0], version: 5 } ];
        change();
        expect(editor.postponeSave).toHaveBeenCalledTimes(2);
        expect(editor.scheduleSave).not.toHaveBeenCalled();

        appState = { ...appState, cursorButton: "up" };
        change();
        change();
        expect(editor.postponeSave).toHaveBeenCalledTimes(3);
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        // The save is due a whole interval after the change that schedules it.
        expect(editor.postponeSave.mock.invocationCallOrder[2])
            .toBeLessThan(editor.scheduleSave.mock.invocationCallOrder[0]);
    });

    it("loads the saves of other components only, not those of its own editor", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        await mount(attachment, { ...buildEditor(), componentId: "textNote" });
        change();
        sceneElements = loaded;
        change();
        getBlob.mockClear();

        await reportSave({ attachmentId: "a1" }, "textNote");
        expect(getBlob).not.toHaveBeenCalled();
        await reportSave();
        expect(getBlob).toHaveBeenCalledOnce();
    });

    it("loads the saves of its own editor while another embed shows the drawing", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        const host: EmbedHostHistory = {
            push: () => ({ isLatest: () => true }),
            undo: vi.fn(),
            redo: vi.fn(),
            isEnabled: () => false,
            subscribe: () => () => {}
        };
        const editor = {
            ...buildEditor(), componentId: "textNote", history: { host, write: vi.fn() }
        };
        const show = async (target?: HTMLElement) => {
            sceneElements = [];
            await mount(attachment, editor, undefined, target);
            change();
            sceneElements = loaded;
            change();
            getBlob.mockClear();
        };
        await show();
        await reportSave({ attachmentId: "a1" }, "textNote");
        expect(getBlob).not.toHaveBeenCalled();

        // Another embed of the drawing in the same text note.
        const other = document.createElement("div");
        await show(other);
        await reportSave({ attachmentId: "a1" }, "textNote");
        expect(getBlob).toHaveBeenCalledTimes(2);
        act(() => render(null, other));
    });

    it.each([
        [ "the scene", { elements: [ { id: "r1", type: "rectangle", version: 4 } ] } ],
        [ "the background alone", { appState: { viewBackgroundColor: "#ffc9c9" } } ]
    ])("keeps the picture of a save of %s made while it checks the loaded picture", async (
        _,
        edit: { elements?: FakeElement[]; appState?: object }
    ) => {
        vi.useFakeTimers();
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        vi.mocked(exportToSvg).mockClear();
        let finishCheck = () => {};
        const pictures = new Promise((resolve) => {
            finishCheck = () => resolve([
                { title: "a1.svg", utcDateModified: "2025-12-31 00:00:00.000Z" }
            ]);
        });
        owner.getAttachmentsByRole = (() => pictures) as never;
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment } = buildAttachment({ elements: loaded });
        const editor = buildEditor();
        await mount(attachment, editor);
        change();
        sceneElements = loaded;
        change();

        sceneElements = edit.elements ?? sceneElements;
        appState = { ...appState, ...edit.appState };
        change();
        const [ getContent, onSaved ] = editor.scheduleSave.mock.calls[0];
        const saved = getContent();
        vi.mocked(exportToSvg).mockResolvedValueOnce(svgOf("picture"));
        await act(async () => {
            onSaved(saved);
            finishCheck();
            await vi.advanceTimersByTimeAsync(30000);
        });
        expect(vi.mocked(exportToSvg).mock.calls.map(([ { elements, appState } ]) =>
            ({ elements, background: appState?.viewBackgroundColor })))
            .toEqual([ { elements: sceneElements, background: appState.viewBackgroundColor } ]);
        expect(post).toHaveBeenCalledOnce();
        post.mockRestore();
    });

    it("draws a picture older than the drawing once it loads, if it can save one", async () => {
        vi.useFakeTimers();
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const loaded = { elements: [ { id: "r1", type: "rectangle", version: 3 } ] };
        async function load(content: object, editor: ContentEditor | undefined) {
            act(() => render(null, container));
            await mount(buildAttachment(content).attachment, editor);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30000);
            });
        }

        // None for a current picture. For an older one, none without an editor, for an empty
        // drawing, or while the editor has changes to save.
        await load(loaded, buildEditor());
        owner.getAttachmentsByRole = (async () => [
            { title: "a1.svg", utcDateModified: "2025-12-31 00:00:00.000Z" }
        ]) as never;
        await load(loaded, undefined);
        await load({ elements: [] }, buildEditor());
        await load(loaded, buildEditor(JSON.stringify(loaded)));
        expect(post).not.toHaveBeenCalled();

        vi.mocked(exportToSvg).mockResolvedValueOnce(svgOf("picture"));
        await load(loaded, buildEditor());
        expect(post).toHaveBeenCalledExactlyOnceWith(
            `notes/${owner.noteId}/attachments?matchBy=title`,
            expect.objectContaining({ title: "a1.svg" })
        );
        post.mockRestore();
    });

    it("saves nothing for the content as Excalidraw restores it, only the edits", async () => {
        // A text element placed with nothing typed into it yet, as another view saved it.
        const saved = [
            { id: "r1", type: "rectangle", version: 3 },
            { id: "t1", type: "text", version: 2, text: "" }
        ];
        const { attachment } = buildAttachment({ elements: saved });
        const editor = buildEditor();
        const initialData = await mount(attachment, editor);

        // Excalidraw restores what `initialData` holds once more as it shows it.
        change();
        sceneElements =
            restoreElements(initialData.elements ?? [], null) as unknown as FakeElement[];
        change();
        expect(editor.scheduleSave).not.toHaveBeenCalled();
        expect(initialData.elements).toMatchObject([ { id: "r1" }, { id: "t1", isDeleted: true } ]);

        sceneElements = [ { ...saved[0], version: 4 }, sceneElements[1] ];
        change();
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
    });

    it("keeps its changes on the undo stack of the note, also once Excalidraw is gone", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3, x: 0 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        const steps: HostHistoryStep[] = [];
        const host: EmbedHostHistory = {
            push: (step) => {
                steps.push(step);
                return { isLatest: () => true };
            },
            undo: vi.fn(),
            redo: vi.fn(),
            isEnabled: () => false,
            subscribe: () => () => {}
        };
        const editor = { ...buildEditor(), history: { host, write: vi.fn() } };
        const root = document.createElement("div");
        await mount(attachment, editor, { rootRef: { current: root } });

        change();
        sceneElements = loaded;
        change();
        root.dispatchEvent(new Event("pointerdown"));
        const moved = { ...loaded[0], x: 10, version: 4 };
        sceneElements = [ moved ];
        change();
        expect(steps).toHaveLength(1);

        act(() => render(null, container));
        editor.scheduleSave.mockClear();
        // Saved elsewhere since Excalidraw went away, with a frame.
        const added = { id: "e1", type: "ellipse", version: 1 };
        const frame = { x: 1, y: 2, width: 300, height: 150, scale: 2 };
        getBlob.mockResolvedValue({
            content: JSON.stringify({ elements: [ moved, added ], frame })
        });
        expect(steps[0].undo()).toBe(true);
        await vi.waitFor(() => expect(editor.scheduleSave).toHaveBeenCalledOnce());
        const [ getContent ] = editor.scheduleSave.mock.calls[0];
        expect(JSON.parse(getContent())).toEqual(expect.objectContaining({
            elements: [
                expect.objectContaining({ id: "r1", x: 0 }), expect.objectContaining({ id: "e1" })
            ],
            frame
        }));
    });

    it("shows a save made elsewhere in place, which it neither saves nor undoes", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        const steps: HostHistoryStep[] = [];
        const host: EmbedHostHistory = {
            push: (step) => {
                steps.push(step);
                return { isLatest: () => true };
            },
            undo: vi.fn(),
            redo: vi.fn(),
            isEnabled: () => false,
            subscribe: () => () => {}
        };
        const editor = { ...buildEditor(), history: { host, write: vi.fn() } };
        showUpdatedElements();
        await mount(attachment, editor, { rootRef: { current: document.createElement("div") } });
        change();
        sceneElements = loaded;
        change();

        const saved = [
            { ...loaded[0], version: 4, versionNonce: 2 },
            { id: "e1", type: "ellipse", version: 1, versionNonce: 3 }
        ];
        getBlob.mockResolvedValue({ content: JSON.stringify({
            elements: saved, appState: { viewBackgroundColor: "#ffc9c9", zoom: { value: 3 } }
        }) });
        await reportSave();
        expect(updateScene).toHaveBeenCalledExactlyOnceWith({
            elements: saved,
            appState: { viewBackgroundColor: "#ffc9c9", gridModeEnabled: false },
            captureUpdate: "NEVER"
        });
        appState = { ...appState, viewBackgroundColor: "#ffc9c9" };
        change();
        expect(editor.scheduleSave).not.toHaveBeenCalled();
        expect(steps).toEqual([]);

        // The scene that shows already stays, through a deletion too, and so do the changes that
        // wait for a save here.
        updateScene.mockClear();
        await reportSave();
        getBlob.mockResolvedValue({ content: JSON.stringify({ elements: [] }) });
        await reportSave({ attachmentId: "a1", isDeleted: true });
        editor.getUnsavedContent.mockReturnValue(JSON.stringify({ elements: loaded }));
        await reportSave();
        expect(updateScene).not.toHaveBeenCalled();
    });

    it("shows a save made elsewhere once the user picks it over the waiting changes", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        const listeners = new Set<() => void>();
        const editor = {
            ...buildEditor(),
            subscribeVersionLoaded: (listener: () => void) => {
                listeners.add(listener);
                return () => listeners.delete(listener);
            }
        };
        showUpdatedElements();
        await mount(attachment, editor, { rootRef: { current: document.createElement("div") } });
        change();
        sceneElements = loaded;
        change();

        const saved = [ { ...loaded[0], version: 4, versionNonce: 2 } ];
        getBlob.mockResolvedValue({ content: JSON.stringify({ elements: saved }) });
        editor.getUnsavedContent.mockReturnValue(JSON.stringify({ elements: loaded }));
        await reportSave();
        expect(updateScene).not.toHaveBeenCalled();

        editor.getUnsavedContent.mockReturnValue(undefined);
        expect(listeners.size).toBe(1);
        await act(async () => {
            for (const listener of listeners) listener();
            await new Promise((resolve) => setTimeout(resolve));
        });
        expect(updateScene).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ elements: saved }));
    });

    it("shows a save made elsewhere once it shows, as in a tab in the background", async () => {
        const resizeCallbacks: (() => void)[] = [];
        const { ResizeObserver } = globalThis;
        globalThis.ResizeObserver = class {
            constructor(callback: () => void) {
                resizeCallbacks.push(callback);
            }
            observe() {}
            disconnect() {}
        } as unknown as typeof ResizeObserver;
        try {
            const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
            const { attachment, getBlob } = buildAttachment({ elements: loaded });
            const root = container.appendChild(document.createElement("div"));
            showUpdatedElements();
            await mount(attachment, buildEditor(), { rootRef: { current: root } });
            change();
            sceneElements = loaded;
            change();

            container.style.display = "none";
            const saved = [ { ...loaded[0], version: 4, versionNonce: 2 } ];
            getBlob.mockResolvedValue({ content: JSON.stringify({ elements: saved }) });
            await reportSave();
            expect(getBlob).toHaveBeenCalledTimes(2);
            expect(updateScene).not.toHaveBeenCalled();

            container.style.display = "";
            await act(async () => {
                for (const callback of resizeCallbacks) callback();
                await new Promise((resolve) => setTimeout(resolve));
            });
            expect(updateScene).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                elements: saved
            }));
        } finally {
            globalThis.ResizeObserver = ResizeObserver;
        }
    });

    it("keeps the text that the user types, and shows a save made meanwhile after", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        showUpdatedElements();
        await mount(attachment, buildEditor());
        change();
        sceneElements = loaded;
        change();

        // Its own save of a text element with nothing typed into it yet.
        const text = { id: "t1", type: "text", version: 1, versionNonce: 5, text: "" };
        sceneElements = [ ...loaded, text ];
        getBlob.mockResolvedValue({ content: JSON.stringify({ elements: sceneElements }) });
        await reportSave();
        expect(updateScene).not.toHaveBeenCalled();

        appState = { ...appState, editingTextElement: text };
        const saved = [ { ...loaded[0], version: 4, versionNonce: 2 } ];
        getBlob.mockResolvedValue({ content: JSON.stringify({ elements: saved }) });
        await reportSave();
        expect(updateScene).not.toHaveBeenCalled();

        appState = { ...appState, editingTextElement: null };
        await act(async () => {
            change();
            await new Promise((resolve) => setTimeout(resolve));
        });
        expect(updateScene).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            elements: saved
        }));
    });

    it("waits for an action that the user starts while the images of a save load", async () => {
        const owner = buildNote({ title: "Owner" });
        owner.getAttachmentsByRole = vi.fn(async () => [
            { attachmentId: "img9", title: "f9.png" }
        ]) as never;
        let loadImage = () => {};
        const isImageLoaded = new Promise<void>((resolve) => {
            loadImage = resolve;
        });
        vi.stubGlobal("fetch", vi.fn(async () => {
            await isImageLoaded;
            return { ok: true, blob: async () => new Blob([ "ABC" ], { type: "image/png" }) };
        }));
        const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        const drawing = { ...attachment, ownerId: owner.noteId } as unknown as FAttachment;
        sceneFiles = {};
        showUpdatedElements();
        await mount(drawing, buildEditor());
        change();
        sceneElements = loaded;
        change();

        const image = { id: "i9", type: "image", version: 1, versionNonce: 2, fileId: "f9.png" };
        const saved = [ loaded[0], image ];
        getBlob.mockResolvedValue({ content: JSON.stringify({ elements: saved }) });
        await reportSave();
        appState = { ...appState, editingTextElement: { id: "t1" } };
        await act(async () => {
            loadImage();
            // `FileReader` reads the image over several turns.
            for (let turn = 0; turn < 5; turn++) {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
        });
        expect(updateScene).not.toHaveBeenCalled();

        appState = { ...appState, editingTextElement: null };
        await act(async () => {
            change();
        });
        await vi.waitFor(() => expect(updateScene).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ elements: saved })));
    });

    it("shows a save that lands while the drawing loads once Excalidraw shows it", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
        const { attachment, getBlob } = buildAttachment({ elements: loaded });
        showUpdatedElements();
        await mount(attachment, undefined);

        const saved = [ { ...loaded[0], version: 4, versionNonce: 2 } ];
        getBlob.mockResolvedValue({ content: JSON.stringify({ elements: saved }) });
        await reportSave();
        expect(updateScene).not.toHaveBeenCalled();

        sceneElements = loaded;
        await act(async () => {
            change();
            await new Promise((resolve) => setTimeout(resolve));
        });
        expect(updateScene).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            elements: saved
        }));
    });

    it("loads the images it refers to from its note and saves them by reference", async () => {
        const owner = buildNote({ title: "Owner" });
        const getAttachmentsByRole = vi.fn(async () => [
            { attachmentId: "img1", title: "f9.png" },
            { attachmentId: "img2", title: "other.png" },
            { attachmentId: "pic1", title: "a1.svg", utcDateModified: "2026-01-02 00:00:00.000Z" }
        ]);
        owner.getAttachmentsByRole = getAttachmentsByRole as never;
        const fetchImage = vi.fn(async () => ({
            ok: true,
            blob: async () => new Blob([ "ABC" ], { type: "image/png" })
        }));
        vi.stubGlobal("fetch", fetchImage);
        const loaded = [
            { id: "i1", type: "image", version: 1, fileId: "f1" },
            { id: "i9", type: "image", version: 1, fileId: "f9.png" }
        ];
        const { attachment } = buildAttachment({ elements: loaded, files: { f1: IMAGE } });
        const drawing = { ...attachment, ownerId: owner.noteId } as unknown as FAttachment;
        const editor = buildEditor();

        const initialData = await mount(drawing, editor);
        expect(getAttachmentsByRole).toHaveBeenCalledWith("image");
        expect(fetchImage).toHaveBeenCalledExactlyOnceWith("api/attachments/img1/image/f9.png");
        expect(initialData.files).toEqual({
            f1: IMAGE,
            "f9.png": {
                id: "f9.png", dataURL: "data:image/png;base64,QUJD", mimeType: "image/png",
                created: expect.any(Number)
            }
        });

        sceneElements = loaded;
        change();
        sceneElements = [ { ...loaded[0], version: 2 }, loaded[1] ];
        sceneFiles = initialData.files ?? {};
        change();
        const [ getContent ] = editor.scheduleSave.mock.calls[0];
        expect(JSON.parse(getContent()).files).toEqual({ f1: IMAGE });
    });

    it("fits a drawing without a saved view in the size that Excalidraw reports", async () => {
        const TALL = { x: -400, y: -400, width: 800, height: 800 };
        const LATER = { x: 150, y: 60, width: 10, height: 10 };
        async function getFits(loaded: PlacedElement[], savedAppState: object = {}) {
            act(() => render(null, container));
            updateScene.mockClear();
            const { attachment } = buildAttachment({ elements: loaded, appState: savedAppState });
            await mount(attachment, undefined);
            // The empty scene, then the loaded one before the drawing is laid out, then more.
            for (const [ elements, width, height ] of [
                [ [], 1000, 400 ], [ loaded, 0, 0 ], [ [ ...loaded, LATER ], 1000, 400 ],
                [ [ ...loaded, LATER ], 1000, 400 ]
            ] as const) {
                drawingProps?.onChange?.(
                    elements as never, { ...appState, width, height } as never, {});
            }
            return updateScene.mock.calls.map(([ { appState } ]) => appState);
        }

        expect(await getFits([ TALL ]))
            .toEqual([ { zoom: { value: 0.5 }, scrollX: 1000, scrollY: 400 } ]);
        expect(await getFits([ { x: 100, y: 50, width: 800, height: 200 } ]))
            .toEqual([ { zoom: { value: 1.25 }, scrollX: -100, scrollY: 10 } ]);
        expect((await getFits([ { x: 0, y: 0, width: 100_000, height: 100 } ]))[0]?.zoom)
            .toEqual({ value: 0.1 });

        expect(await getFits([ TALL ], { zoom: { value: 2 }, scrollX: 5, scrollY: 6 })).toEqual([]);
        expect(await getFits([])).toEqual([]);
        expect(await getFits([ { ...TALL, isDeleted: true } ])).toEqual([]);
    });

    it("keeps the view of a drawing over a locked image inside the image", async () => {
        const image = {
            id: "i1", type: "image", version: 1, locked: true, x: 0, y: 0, width: 1000, height: 1000
        };
        const saved = { elements: [ image ], appState: { zoom: { value: 1 } } };
        const { attachment } = buildAttachment(saved);
        await mount(attachment, undefined);

        const view = { width: 1000, height: 500, zoom: { value: 0.25 }, scrollX: 0, scrollY: 0 };
        drawingProps?.onChange?.([ image ] as never, view as never, {});
        expect(updateScene).toHaveBeenCalledExactlyOnceWith({
            appState: { zoom: { value: 0.5 }, scrollX: 500, scrollY: 0 }, captureUpdate: "NEVER"
        });
    });

    it("opens at the view it is given, which needs no fit, and tells once it shows", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const placed = [ { ...loaded[0], x: 0, y: 0, width: 100, height: 100 } ];
        const view = { zoom: { value: 2 }, scrollX: 5, scrollY: 6 };
        const onSceneShown = vi.fn();
        const { attachment } = buildAttachment({ elements: placed, appState: { zoom: 1 } });

        const initialData = await mount(attachment, buildEditor(), {
            initialView: view as never,
            onSceneShown
        });
        expect(initialData.appState).toEqual(expect.objectContaining(view));

        // Excalidraw reports its empty scene, then the loaded one, twice.
        change();
        expect(onSceneShown).not.toHaveBeenCalled();
        sceneElements = loaded;
        const sized = { ...appState, width: 1000, height: 500 };
        drawingProps?.onChange?.(placed as never, sized as never, {});
        change();
        expect(onSceneShown).toHaveBeenCalledOnce();
        expect(updateScene).not.toHaveBeenCalled();

        act(() => render(null, container));
        sceneElements = [];
        const empty = vi.fn();
        const { attachment: emptyDrawing } = buildAttachment({ elements: [] });
        await mount(emptyDrawing, undefined, { onSceneShown: empty });
        change();
        expect(empty).toHaveBeenCalledOnce();
    });

    it("saves the box as the frame when the user moves the view, not for other moves", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment } = buildAttachment({ elements: loaded });
        const editor = buildEditor();
        const root = document.createElement("div");
        const screen = document.createElement("div");
        screen.append(root);
        document.body.append(screen);
        onTestFinished(() => {
            screen.remove();
            Reflect.deleteProperty(document, "fullscreenElement");
        });
        const views: DrawingView[] = [];
        await mount(attachment, editor, {
            rootRef: { current: root },
            onViewChange: (view) => views.push(view)
        });
        const show = (view: object, cursorButton = "up") => {
            appState = { ...appState, width: 1000, height: 500, cursorButton, ...view };
            change();
        };
        const saved = () => JSON.parse(editor.scheduleSave.mock.lastCall?.[0]());
        // Excalidraw reports its empty scene, then the loaded one at the view of the box.
        change();
        sceneElements = loaded;
        show({});
        expect(views).toEqual([ { zoom: { value: 1 }, scrollX: 1, scrollY: 2 } ]);
        expect(editor.scheduleSave).not.toHaveBeenCalled();

        // A move by the user saves once the pointer is up: the box in scene units at its scale.
        show({ zoom: { value: 2 }, scrollX: 5, scrollY: 6 }, "down");
        expect(editor.scheduleSave).not.toHaveBeenCalled();
        show({ zoom: { value: 2 }, scrollX: 5, scrollY: 6 });
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        expect(saved()).toEqual(expect.objectContaining({
            frame: { x: -5, y: -6, width: 500, height: 250, scale: 2 },
            appState: expect.objectContaining({ zoom: { value: 2 }, scrollX: 5, scrollY: 6 })
        }));
        expect(views).toHaveLength(2);

        // A move of Trilium's own, such as a pan to a search result, is not saved.
        const applied = { zoom: { value: 1 }, scrollX: 0, scrollY: 0 } as DrawingView;
        applyDrawingView(lastApi, applied);
        show(applied);
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        expect(views).toHaveLength(3);

        // The view in fullscreen is fullscreen's own: a stroke saves the frame the user moved to.
        Object.defineProperty(document, "fullscreenElement", { value: screen, configurable: true });
        const onScreen = {
            zoom: { value: 3 }, scrollX: -7, scrollY: -8, width: 1920, height: 1080
        };
        show(onScreen);
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        sceneElements = [ { ...loaded[0], version: 4 } ];
        show(onScreen);
        expect(editor.scheduleSave).toHaveBeenCalledTimes(2);
        expect(saved()).toEqual(expect.objectContaining({
            elements: sceneElements,
            frame: { x: -5, y: -6, width: 500, height: 250, scale: 2 },
            appState: expect.objectContaining({ zoom: { value: 2 }, scrollX: 5, scrollY: 6 })
        }));
        expect(views).toHaveLength(3);
    });

    it("fills its frame box with the frame at its width, and saves a move there", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const frame = { x: 10, y: 20, width: 500, height: 250, scale: 2 };
        const { attachment } = buildAttachment({ elements: loaded, frame });
        const editor = buildEditor();
        const frames: unknown[] = [];
        const ready = vi.fn();
        const initialData = await mount(attachment, editor, {
            isFrameBox: true, onFrameChange: (changed) => frames.push(changed), onViewReady: ready
        });
        expect(initialData.appState)
            .toEqual(expect.objectContaining({ zoom: { value: 2 }, scrollX: -10, scrollY: -20 }));
        const show = (view: object, width: number, height: number, cursorButton = "up") => {
            appState = { ...appState, zoom: { value: 2 }, scrollX: -10, scrollY: -20, ...view,
                width, height, cursorButton };
            change();
        };
        change();
        sceneElements = loaded;
        // Laid out at the natural width of the frame: the view stays.
        show({}, 0, 0);
        expect(ready).not.toHaveBeenCalled();
        show({}, 1000, 500);
        expect(updateScene).not.toHaveBeenCalled();
        expect(ready).toHaveBeenCalledOnce();
        expect(frames).toEqual([ frame ]);

        // The box narrows: the frame fills it at a smaller zoom, which is no move of the user.
        show({}, 800, 400);
        expect(updateScene).toHaveBeenCalledExactlyOnceWith({
            appState: { zoom: { value: 1.6 }, scrollX: -10, scrollY: -20 }, captureUpdate: "NEVER"
        });
        show({ zoom: { value: 1.6 } }, 800, 400);
        expect(updateScene).toHaveBeenCalledOnce();
        expect(editor.scheduleSave).not.toHaveBeenCalled();

        // The user zooms in at that width: the frame is what the box shows now.
        show({ zoom: { value: 2 }, scrollX: -30, scrollY: -40 }, 800, 400);
        expect(updateScene).toHaveBeenCalledOnce();
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        const moved = { x: 30, y: 40, width: 400, height: 200, scale: 2 };
        expect(JSON.parse(editor.scheduleSave.mock.lastCall?.[0]()).frame).toEqual(moved);
        expect(frames).toEqual([ frame, moved ]);
        expect(ready).toHaveBeenCalledOnce();
    });

    it("shows the frame that another view of the drawing saved, and keeps it", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
        const frame = { x: 10, y: 20, width: 500, height: 250, scale: 2 };
        const { attachment, getBlob } = buildAttachment({ elements: loaded, frame });
        const editor = buildEditor();
        const frames: unknown[] = [];
        const views: unknown[] = [];
        await mount(attachment, editor, {
            isFrameBox: true,
            rootRef: { current: document.createElement("div") },
            onFrameChange: (changed) => frames.push(changed),
            onViewChange: (view) => views.push(view)
        });
        const show = (view: object, width: number, height: number) => {
            appState = { ...appState, zoom: { value: 2 }, scrollX: -10, scrollY: -20, ...view,
                width, height, cursorButton: "up" };
            change();
        };
        change();
        sceneElements = loaded;
        show({}, 800, 400);
        show({ zoom: { value: 1.6 } }, 800, 400);
        updateScene.mockClear();
        frames.length = 0;

        // Another view saves a move of the same shapes: the box shows the saved frame at its
        // width, which is no move of the user.
        const saved = { x: 60, y: 80, width: 400, height: 200, scale: 2 };
        getBlob.mockResolvedValue({ content: JSON.stringify({
            elements: loaded, appState: { zoom: { value: 2 }, scrollX: -60, scrollY: -80 },
            frame: saved
        }) });
        await reportSave();
        expect(frames).toEqual([ saved ]);
        expect(updateScene).toHaveBeenCalledExactlyOnceWith({
            appState: { zoom: { value: 2 }, scrollX: -60, scrollY: -80 }, captureUpdate: "NEVER"
        });
        show({ zoom: { value: 2 }, scrollX: -60, scrollY: -80 }, 800, 400);
        expect(views.at(-1)).toEqual({ zoom: { value: 2 }, scrollX: -60, scrollY: -80 });
        expect(editor.scheduleSave).not.toHaveBeenCalled();
        expect(frames).toEqual([ saved ]);

        // The same save again changes nothing, and the next save here carries the frame.
        updateScene.mockClear();
        await reportSave();
        expect(updateScene).not.toHaveBeenCalled();
        sceneElements = [ { ...loaded[0], version: 4 } ];
        show({ zoom: { value: 2 }, scrollX: -60, scrollY: -80 }, 800, 400);
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        expect(JSON.parse(editor.scheduleSave.mock.lastCall?.[0]()).frame).toEqual(saved);
    });

    it("keeps a frame saved elsewhere outside a frame box, without moving its view", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3, versionNonce: 1 } ];
        const frame = { x: 10, y: 20, width: 500, height: 250, scale: 2 };
        const { attachment, getBlob } = buildAttachment({ elements: loaded, frame });
        const editor = buildEditor();
        await mount(attachment, editor, { rootRef: { current: document.createElement("div") } });
        appState = { ...appState, width: 1200, height: 600, cursorButton: "up" };
        change();
        sceneElements = loaded;
        change();
        updateScene.mockClear();

        const saved = { x: 60, y: 80, width: 400, height: 200, scale: 2 };
        getBlob.mockResolvedValue({ content: JSON.stringify({ elements: loaded, frame: saved }) });
        await reportSave();
        expect(updateScene).not.toHaveBeenCalled();
        sceneElements = [ { ...loaded[0], version: 4 } ];
        change();
        expect(JSON.parse(editor.scheduleSave.mock.lastCall?.[0]()).frame).toEqual(saved);
    });

    it("holds the view while the box is resized, and saves no move while cropped", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const frame = { x: 10, y: 20, width: 500, height: 250, scale: 2 };
        const { attachment } = buildAttachment({ elements: loaded, frame });
        const editor = buildEditor();
        const views: unknown[] = [];
        const probe = { isResizing: false, canReframe: true };
        await mount(attachment, editor, {
            isFrameBox: true,
            isResizing: () => probe.isResizing,
            canReframe: () => probe.canReframe,
            onViewChange: (view) => views.push(view)
        });
        const show = (view: object, width: number, height: number) => {
            appState = { ...appState, zoom: { value: 2 }, scrollX: -10, scrollY: -20, ...view,
                width, height, cursorButton: "up" };
            change();
        };
        change();
        sceneElements = loaded;
        show({}, 1000, 500);

        // A drag of the resize handle shows more or less of the drawing at the same zoom.
        probe.isResizing = true;
        show({}, 1200, 500);
        expect(updateScene).not.toHaveBeenCalled();
        probe.isResizing = false;

        // Cropped, a move is only for reading: the view follows, the frame stays.
        probe.canReframe = false;
        show({ scrollX: -60 }, 1200, 500);
        expect(views).toHaveLength(2);
        expect(editor.scheduleSave).not.toHaveBeenCalled();
    });

    it("takes a provisional frame from the view and the first size, unsaved", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment } = buildAttachment({
            elements: loaded, appState: { zoom: { value: 1 }, scrollX: 5, scrollY: 6 }
        });
        const editor = buildEditor();
        const frames: unknown[] = [];
        await mount(attachment, editor, {
            isFrameBox: true, onFrameChange: (changed) => frames.push(changed)
        });
        change();
        sceneElements = loaded;
        appState = { ...appState, scrollX: 5, scrollY: 6, width: 1000, height: 500 };
        change();
        expect(frames).toEqual([ { x: -5, y: -6, width: 1000, height: 500, scale: 1 } ]);
        expect(editor.scheduleSave).not.toHaveBeenCalled();
        expect(updateScene).not.toHaveBeenCalled();

        // A stroke saves it; a frame given from outside replaces it.
        sceneElements = [ { ...loaded[0], version: 4 } ];
        change();
        expect(JSON.parse(editor.scheduleSave.mock.lastCall?.[0]()).frame)
            .toEqual({ x: -5, y: -6, width: 1000, height: 500, scale: 1 });
    });

    it("opens at its frame, not its camera, unless the frame is malformed", async () => {
        const placed = [
            { id: "r1", type: "rectangle", version: 3, x: 0, y: 0, width: 100, height: 100 }
        ];
        const camera = { zoom: { value: 1 }, scrollX: 1, scrollY: 1 };
        const frame = { x: 10, y: 20, width: 500, height: 250, scale: 2 };
        const { attachment } = buildAttachment({ elements: placed, appState: camera, frame });
        const initialData = await mount(attachment, buildEditor());
        expect(initialData.appState)
            .toEqual(expect.objectContaining({ zoom: { value: 2 }, scrollX: -10, scrollY: -20 }));

        act(() => render(null, container));
        const { attachment: malformed } = buildAttachment({
            elements: placed, appState: camera, frame: { x: 10 }
        });
        expect((await mount(malformed, buildEditor())).appState)
            .toEqual(expect.objectContaining(camera));
    });

    it("saves nothing without an editor", async () => {
        const loaded = [ { id: "r1", type: "rectangle", version: 3 } ];
        const { attachment } = buildAttachment({ elements: loaded });
        const initialData = await mount(attachment, undefined);
        expect(initialData.elements).toEqual(loaded);

        sceneElements = [ { ...loaded[0], version: 9 } ];
        expect(() => change()).not.toThrow();
    });
});

describe("saveDrawingFrame", () => {
    it("saves the frame with the content waiting for a save, and schedules the picture", async () => {
        const frame = { x: 1, y: 2, width: 300, height: 150, scale: 2 };
        const file = { id: "f1", dataURL: "data:image/png;base64,AA==", mimeType: "image/png" };
        const unsaved = JSON.stringify({
            elements: [ { id: "r1", type: "rectangle", version: 4 } ],
            files: { f1: file },
            appState: { viewBackgroundColor: "#ffc9c9", gridModeEnabled: true },
            frame: { x: 9, y: 9, width: 9, height: 9, scale: 9 }
        });
        const getBlob = vi.fn(async () => ({ content: "{}" }));
        const attachment = {
            attachmentId: "a1", ownerId: "owner", getBlob
        } as unknown as FAttachment;
        const scheduleSave = vi.fn();
        const editor = {
            canEdit: () => true, getUnsavedContent: () => unsaved, scheduleSave, release: vi.fn()
        } as unknown as ContentEditor;

        await saveDrawingFrame(attachment, editor, frame);
        expect(getBlob).not.toHaveBeenCalled();
        const [ getContent ] = scheduleSave.mock.calls[0];
        expect(JSON.parse(getContent())).toEqual({
            type: "excalidraw",
            version: 2,
            elements: [ { id: "r1", type: "rectangle", version: 4 } ],
            files: { f1: file },
            appState: {
                scrollX: -1, scrollY: -2, zoom: { value: 2 }, gridModeEnabled: true,
                viewBackgroundColor: "#ffc9c9"
            },
            frame
        });
    });

    it("keeps a change scheduled while it reads the saved drawing", async () => {
        const frame = { x: 1, y: 2, width: 300, height: 150, scale: 2 };
        let unsaved: string | undefined;
        let resolveBlob: (blob: { content: string }) => void = () => {};
        const getBlob = vi.fn(() => new Promise((resolve) => (resolveBlob = resolve)));
        const attachment = {
            attachmentId: "a1", ownerId: "owner", getBlob
        } as unknown as FAttachment;
        const scheduleSave = vi.fn();
        const editor = {
            canEdit: () => true, getUnsavedContent: () => unsaved, scheduleSave, release: vi.fn()
        } as unknown as ContentEditor;

        const saving = saveDrawingFrame(attachment, editor, frame);
        unsaved = JSON.stringify({ elements: [ { id: "r2", type: "rectangle", version: 1 } ] });
        resolveBlob({
            content: JSON.stringify({ elements: [ { id: "r1", type: "rectangle", version: 1 } ] })
        });
        await saving;

        expect(getBlob).toHaveBeenCalledOnce();
        const [ getContent ] = scheduleSave.mock.calls[0];
        expect(JSON.parse(getContent())).toMatchObject({
            elements: [ { id: "r2", type: "rectangle", version: 1 } ],
            frame
        });
    });
});

describe("saveDrawingPicture", () => {
    const drawing = { attachmentId: "d1", ownerId: "n1" };
    const IMAGE = { id: "f1", dataURL: "data:image/png;base64,AA==", mimeType: "image/png" };
    const image = { id: "i1", type: "image", fileId: "f1" };

    /** The saved pictures that `post` sent, with their whitespace collapsed. */
    function getSavedPictures(post: { mock: { calls: unknown[][] } }) {
        return post.mock.calls.map(([ , data ]) =>
            (data as { content: string }).content.replace(/\s+/g, " "));
    }

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.mocked(exportToSvg).mockReset();
    });

    it("crops the picture to the frame of the drawing, at its size on screen", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        // The export of a shape from (0, 0) to (400, 200), with the padding of 5 around it.
        const exported = svgOf("picture");
        exported.setAttribute("viewBox", "0 0 410 210");
        exported.setAttribute("width", "410");
        exported.setAttribute("height", "210");
        vi.mocked(exportToSvg).mockResolvedValueOnce(exported);

        await saveDrawingPicture(drawing, JSON.stringify({
            elements: [ { id: "r1", type: "rectangle", x: 0, y: 0, width: 400, height: 200 } ],
            frame: { x: 100, y: 50, width: 200, height: 100, scale: 1.5 }
        }));
        expect(exported.getAttribute("viewBox")).toBe("105 55 200 100");
        expect(exported.getAttribute("width")).toBe("300");
        expect(exported.getAttribute("height")).toBe("150");
        expect(post).toHaveBeenCalledOnce();
    });

    it("saves the picture of a drawing, titled after it, in the colors of its page", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const exported = pictureWithImages();
        vi.mocked(exportToSvg).mockResolvedValueOnce(exported);
        const files = { f1: IMAGE };
        const content = JSON.stringify({
            elements: [ image, { id: "gone", type: "line", isDeleted: true } ],
            appState: { viewBackgroundColor: "#ffc9c9" }
        });

        await saveDrawingPicture(drawing, content, files as never);
        expect(exportToSvg).toHaveBeenCalledExactlyOnceWith({
            elements: [ image ],
            appState: {
                viewBackgroundColor: "#ffc9c9", exportBackground: false, exportWithDarkMode: false
            },
            files,
            exportPadding: 5
        });
        expect(post).toHaveBeenCalledExactlyOnceWith("notes/n1/attachments?matchBy=title", {
            role: "image", mime: "image/svg+xml", title: "d1.svg", content: expect.any(String)
        });
        // Dark while its page is dark, as Excalidraw's dark export: bitmaps in it keep their colors.
        const [ picture ] = getSavedPictures(post);
        expect(picture).toMatch(/^<svg id="picture" class="trilium-drawing-picture"><style>/);
        expect(picture).toContain("@media (prefers-color-scheme: dark) { "
            + "svg.trilium-drawing-picture { filter: invert(93%) hue-rotate(180deg); } "
            + "svg.trilium-drawing-picture use.trilium-drawing-bitmap { "
            + "filter: invert(100%) hue-rotate(180deg) saturate(1.25); } }</style>");
        expect([ ...exported.querySelectorAll("use") ].map((use) => use.getAttribute("class")))
            .toEqual([ "trilium-drawing-bitmap", null, "trilium-drawing-bitmap" ]);

        // An empty drawing shows nothing.
        await saveDrawingPicture(drawing, JSON.stringify({ elements: [] }));
        expect(post.mock.calls[1]?.[1]).toEqual(expect.objectContaining({
            content: `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>`
        }));
    });

    it("saves only the picture of the latest content, and none of a malformed one", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        let drawFirst: (svg: SVGSVGElement) => void = () => {};
        vi.mocked(exportToSvg)
            .mockImplementationOnce(() => new Promise((resolve) => { drawFirst = resolve; }))
            .mockResolvedValueOnce(svgOf("second"));

        const first = saveDrawingPicture(drawing, JSON.stringify({ elements: [ image ] }), {
            f1: IMAGE
        } as never);
        const second = JSON.stringify({ elements: [ image, { ...image, id: "i2" } ] });
        await saveDrawingPicture(drawing, second, { f1: IMAGE } as never);
        drawFirst(svgOf("first"));
        await first;
        expect(getSavedPictures(post)).toEqual([ expect.stringMatching(/^<svg id="second"/) ]);

        await saveDrawingPicture(drawing, "{");
        expect(post).toHaveBeenCalledOnce();
        expect(error).toHaveBeenCalledOnce();
    });

    it("writes the pictures of a drawing in order, skipping one replaced as it waits", async () => {
        let finishFirst: () => void = () => {};
        const post = vi.spyOn(server, "post")
            .mockImplementationOnce(() => new Promise((resolve) => {
                finishFirst = () => resolve(undefined);
            }))
            .mockResolvedValue(undefined);
        vi.mocked(exportToSvg)
            .mockResolvedValueOnce(svgOf("first"))
            .mockResolvedValueOnce(svgOf("second"))
            .mockResolvedValueOnce(svgOf("third"));
        const save = (count: number) => saveDrawingPicture(drawing, JSON.stringify({
            elements: Array.from({ length: count }, (_, index) => ({ ...image, id: `i${index}` }))
        }), { f1: IMAGE } as never);

        const first = save(1);
        await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
        const second = save(2);
        await vi.waitFor(() => expect(exportToSvg).toHaveBeenCalledTimes(2));
        await new Promise((resolve) => setTimeout(resolve));
        expect(post).toHaveBeenCalledOnce();

        const third = save(3);
        finishFirst();
        await Promise.all([ first, second, third ]);
        expect(getSavedPictures(post)).toEqual([
            expect.stringMatching(/^<svg id="first"/), expect.stringMatching(/^<svg id="third"/)
        ]);
    });

    it("loads from the note the images that are not loaded yet", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        vi.mocked(exportToSvg).mockResolvedValueOnce(svgOf("picture"));
        const owner = buildNote({ title: "Owner" });
        owner.getAttachmentsByRole = (async () => [
            { attachmentId: "img1", title: "f1" }
        ]) as never;
        vi.stubGlobal("fetch", vi.fn(async () => ({
            ok: true,
            blob: async () => new Blob([ "ABC" ], { type: "image/png" })
        })));

        await saveDrawingPicture(
            { attachmentId: "d1", ownerId: owner.noteId },
            JSON.stringify({ elements: [ image ] })
        );
        expect(vi.mocked(exportToSvg).mock.calls[0]?.[0].files).toEqual({
            f1: expect.objectContaining({ dataURL: "data:image/png;base64,QUJD" })
        });
        expect(post).toHaveBeenCalledOnce();
    });
});

describe("roundStroke", () => {
    it("rounds a pen stroke to 3 decimals once for each version, and keeps other elements", () => {
        const stroke = { ...PEN_STROKE } as unknown as ExcalidrawElement;
        const saved = roundStroke(stroke);
        expect(saved).toEqual(SAVED_PEN_STROKE);
        expect(roundStroke(stroke)).toBe(saved);

        // Excalidraw changes an element in place, with a new version.
        Object.assign(stroke, { version: 8, versionNonce: 12, x: 10.12345 });
        expect(roundStroke(stroke)).toEqual({
            ...SAVED_PEN_STROKE, version: 8, versionNonce: 12, x: 10.123
        });

        const rectangle = { id: "r1", type: "rectangle", x: 1.23456 } as ExcalidrawElement;
        expect(roundStroke(rectangle)).toBe(rectangle);
    });
});

/** An empty SVG element for `exportToSvg()` to draw. */
function svgOf(id: string) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.id = id;
    return svg;
}

/**
 * A picture as `exportToSvg()` draws images: each in a `<symbol>`, placed by `<use>`. The first
 * image is a bitmap, used twice, and the second an SVG image.
 */
function pictureWithImages() {
    const svg = svgOf("picture");
    const create = (name: string, attributes: Record<string, string>) => {
        const element = document.createElementNS("http://www.w3.org/2000/svg", name);
        for (const [ key, value ] of Object.entries(attributes)) {
            element.setAttribute(key, value);
        }
        return element;
    };
    const symbols = [
        [ "image-f1", "data:image/png;base64,AA==" ],
        [ "image-f2", "data:image/svg+xml;base64,AA==" ]
    ];
    for (const [ id, href ] of symbols) {
        const symbol = create("symbol", { id });
        symbol.append(create("image", { href }));
        svg.append(symbol);
    }
    for (const id of [ "image-f1", "image-f2", "image-f1" ]) {
        svg.append(create("use", { href: `#${id}` }));
    }
    return svg;
}
