/**
 * The state of the map view: what a click means, which note or place the map stands on, what is
 * saved. The map and the components over it are stubs that keep their props, which the tests read
 * and call.
 */
import { type ComponentChildren, type ComponentProps, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import branches from "../../../services/branches";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import note_create from "../../../services/note_create";
import server from "../../../services/server";
import * as ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { NoteContextContext, ParentComponent } from "../../react/react_utils";
import type DetailPane from "./DetailPane";
import type DrawShape from "./DrawShape";
import type DrawToolbar from "./DrawToolbar";
import type EditToolbar from "./EditToolbar";
import type { GeoSearchResult } from "./geocoding";
import type GeoMapProperties from "./GeoMapProperties";
import type GhostPin from "./GhostPin";
import type { GpxTrack } from "./GpxTrack";
import type ImageRulers from "./ImageRulers";
import GeoView from "./index";
import type GeoMap from "./map";
import type { GeoMouseEvent } from "./map";
import { MAP_LAYERS } from "./map_layer";
import type MapToolbar from "./MapToolbar";
import type Markers from "./Markers";
import type { FitToNotes } from "./Markers";
import type PlaceMarker from "./PlaceMarker";
import type PlacePanel from "./PlacePanel";
import type Pois from "./Pois";
import type ResultNavigator from "./ResultNavigator";
import { NOTE_ZOOM, type SearchResult } from "./results";
import type SearchBox from "./SearchBox";
import type { ShapeLayer } from "./ShapeLayer";
import type Tooltips from "./Tooltips";

interface Stubs {
    DetailPane: typeof DetailPane;
    DrawShape: typeof DrawShape;
    DrawToolbar: typeof DrawToolbar;
    EditToolbar: typeof EditToolbar;
    FitToNotes: typeof FitToNotes;
    GeoMapProperties: typeof GeoMapProperties;
    GhostPin: typeof GhostPin;
    GpxTrack: typeof GpxTrack;
    ImageRulers: typeof ImageRulers;
    Map: typeof GeoMap;
    MapToolbar: typeof MapToolbar;
    Markers: typeof Markers;
    PlaceMarker: typeof PlaceMarker;
    PlacePanel: typeof PlacePanel;
    Pois: typeof Pois;
    ResultNavigator: typeof ResultNavigator;
    SearchBox: typeof SearchBox;
    ShapeLayer: typeof ShapeLayer;
    Tooltips: typeof Tooltips;
}

const { rendered, stub, toast, setLabel, unproject, colorScheme } = vi.hoisted(() => {
    const rendered = new globalThis.Map<string, unknown>();
    return {
        /** The props each stub last rendered with, by its name and the note it draws, if any. */
        rendered,
        stub: (name: string) => (props: { noteId?: string }) => {
            const key = props.noteId ? `${name}:${props.noteId}` : name;
            rendered.set(key, props);
            return <div data-stub={key} />;
        },
        toast: { showPersistent: vi.fn(), closePersistent: vi.fn(), showMessage: vi.fn() },
        setLabel: vi.fn(async () => {}),
        unproject: vi.fn(([ x, y ]: [number, number]) => ({ lng: x / 10, lat: y / 10 })),
        colorScheme: { current: "light" }
    };
});

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../../services/toast", () => ({ default: toast }));
vi.mock("../../../services/attributes", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../services/attributes")>();
    return { ...actual, default: { ...actual.default, setLabel } };
});
vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/hooks/options")>(),
    useColorScheme: () => colorScheme.current
}));
vi.mock("../../note_bars/CollectionProperties", () => ({
    default: ({ optionsChildren }: { optionsChildren?: ComponentChildren }) =>
        <ul className="options">{optionsChildren}</ul>
}));

vi.mock("./map", async (importOriginal) => ({
    ...await importOriginal<typeof import("./map")>(),
    default: (props: ComponentProps<typeof GeoMap>) => {
        rendered.set("Map", props);
        if (props.apiRef) {
            props.apiRef.current = { unproject } as unknown as import("maplibre-gl").Map;
        }
        return <div data-stub="Map" ref={props.containerRef}>{props.children}</div>;
    }
}));
vi.mock("./Buildings", () => ({ default: stub("Buildings") }));
vi.mock("./ContextMenus", () => ({ default: stub("ContextMenus") }));
vi.mock("./DetailPane", () => ({ default: stub("DetailPane") }));
vi.mock("./DrawShape", () => ({ default: stub("DrawShape") }));
vi.mock("./DrawToolbar", () => ({ default: stub("DrawToolbar") }));
vi.mock("./EditToolbar", () => ({ default: stub("EditToolbar") }));
vi.mock("./GeoMapProperties", () => ({ default: stub("GeoMapProperties") }));
vi.mock("./GhostPin", () => ({ default: stub("GhostPin") }));
vi.mock("./GpxTrack", () => ({ GPX_MIME: "application/gpx+xml", GpxTrack: stub("GpxTrack") }));
vi.mock("./ImageRulers", () => ({ default: stub("ImageRulers") }));
vi.mock("./MapToolbar", () => ({ default: stub("MapToolbar") }));
vi.mock("./Markers", () => ({
    default: stub("Markers"), DEFAULT_MARKER_COLOR: "#default", FitToNotes: stub("FitToNotes")
}));
vi.mock("./PlaceMarker", () => ({ default: stub("PlaceMarker") }));
vi.mock("./PlacePanel", () => ({ default: stub("PlacePanel") }));
vi.mock("./Pois", () => ({ default: stub("Pois") }));
vi.mock("./ResultNavigator", () => ({ default: stub("ResultNavigator") }));
vi.mock("./SearchBox", () => ({ default: stub("SearchBox") }));
vi.mock("./ShapeLayer", () => ({
    ShapeLayer: stub("ShapeLayer"), ShapeNames: stub("ShapeNames")
}));
vi.mock("./Tooltips", () => ({ default: stub("Tooltips") }));

const NTX_ID = "ntx-map";
const CLICK = { latlng: { lat: 48, lng: 2 } } as GeoMouseEvent;
const PARIS: GeoSearchResult = {
    id: "1", name: "Paris", label: "Paris, France", lat: 48, lng: 2, icon: "bx bx-buildings"
};
const POINT: GeoSearchResult = {
    id: "2", name: "1, 2", label: "1, 2", lat: 1, lng: 2, unnamed: true
};

let createNote: MockInstance<typeof note_create.createNote>;

beforeEach(() => {
    rendered.clear();
    colorScheme.current = "light";
    createNote = vi.spyOn(note_create, "createNote").mockImplementation(async () => {
        const note = buildNote({ id: "created", title: "Created" });
        return { note } as Awaited<ReturnType<typeof note_create.createNote>>;
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const isDrawn = (key: string) => !!document.querySelector(`[data-stub="${key}"]`);

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** The props of a stub that is drawn now. */
function propsOf<T extends keyof Stubs>(name: T, noteId?: string) {
    const key = noteId ? `${name}:${noteId}` : name;
    if (!isDrawn(key)) throw new Error(`${key} is not drawn`);
    return rendered.get(key) as ComponentProps<Stubs[T]>;
}

type GeoViewProps = ComponentProps<typeof GeoView>;

function renderMap(note: FNote, props: Partial<GeoViewProps> = {}) {
    const parent = new Component();
    const noteContext = new NoteContext(NTX_ID);
    const saveConfig = vi.fn();
    // Memoized by the collection in the app, so it keeps its identity between renders.
    const noteIds = note.getChildNoteIds();
    const container = renderInto(
        <ParentComponent.Provider value={parent}>
            <NoteContextContext.Provider value={noteContext}>
                <GeoView
                    note={note} notePath={note.noteId} noteIds={noteIds}
                    highlightedTokens={undefined} viewConfig={{}} saveConfig={saveConfig}
                    media="screen" onReady={() => {}} {...props}
                />
            </NoteContextContext.Provider>
        </ParentComponent.Provider>
    );
    return { container, parent, saveConfig };
}

/** Renders a map and waits until it is drawn with its notes. */
async function openMap(note: FNote, props: Partial<GeoViewProps> = {}) {
    const result = renderMap(note, props);
    await act(async () => {});
    await vi.waitFor(() => {
        expect(propsOf("Markers").notes).toHaveLength(note.getChildNoteIds().length);
    });
    return result;
}

const twoNotes = () => buildNote({
    title: "Map", children: [ { id: "a", title: "A" }, { id: "b", title: "B" } ]
});

describe("the saved view", () => {
    it("opens on the saved view, and on the world when there is none", async () => {
        const view = { center: { lat: 5, lng: 6 }, zoom: 9 };
        await openMap(twoNotes(), { viewConfig: { view } });
        expect(propsOf("Map")).toMatchObject({ coordinates: { lat: 5, lng: 6 }, zoom: 9 });
        expect(propsOf("FitToNotes").enabled).toBe(false);

        document.body.innerHTML = "";
        await openMap(twoNotes());
        expect(propsOf("Map")).toMatchObject({ coordinates: [ 20, 0 ], zoom: 2 });
        expect(propsOf("FitToNotes").enabled).toBe(true);
    });

    it("saves the first view of a map that has saved nothing yet", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        const { saveConfig } = await openMap(twoNotes(), { viewConfig: undefined });
        propsOf("Map").viewportChanged({ lat: 1, lng: 2 }, 7);
        await vi.advanceTimersByTimeAsync(9000);
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith(
            { view: { center: { lat: 1, lng: 2 }, zoom: 7 } });
    });

    it("saves a moved view after a delay, keeping the view of the image map", async () => {
        const imageView = { zoom: 3 };
        // The delay counts from when the map is drawn, so the clock is held from the start.
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        const { saveConfig } = await openMap(twoNotes(), { viewConfig: { imageView } });

        propsOf("Map").viewportChanged({ lat: 1, lng: 2 }, 7);
        propsOf("Map").viewportChanged({ lat: 3, lng: 4 }, 8);
        await vi.advanceTimersByTimeAsync(4000);
        expect(saveConfig).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(5000);
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith({
            imageView, view: { center: { lat: 3, lng: 4 }, zoom: 8 }
        });
    });

    it("passes the center the map reported back as the same object", async () => {
        const view = { center: { lat: 5, lng: 6 }, zoom: 9 };
        await openMap(twoNotes(), { viewConfig: { view } });
        const center = { lat: 1, lng: 2 };
        propsOf("Map").viewportChanged(center, 7);
        act(() => propsOf("DetailPane").onSelect({ noteId: "a" }));

        // `Map` recognizes its own reports by identity, so a copy would move the camera.
        expect(propsOf("Map").coordinates).toBe(center);
        expect(propsOf("Map").zoom).toBe(7);
    });
});

describe("placing notes", () => {
    it("creates a note where the armed click lands and opens it for naming", async () => {
        const note = twoNotes();
        const { container } = await openMap(note);

        // A click on a map that is only being looked at creates nothing.
        await act(async () => propsOf("Map").onClick?.(CLICK));
        expect(createNote).not.toHaveBeenCalled();

        act(() => propsOf("EditToolbar").onTogglePlacement());
        expect(propsOf("EditToolbar").placing).toBe(true);
        expect(propsOf("GhostPin").note).toBeUndefined();
        expect(container.querySelector(".geo-view.placing-note")).not.toBeNull();
        expect(toast.showPersistent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            id: "geo-placement", title: "geo-map.create-child-note-toast-title"
        }));

        await act(async () => propsOf("Map").onClick?.(CLICK));
        expect(createNote).toHaveBeenCalledExactlyOnceWith(note.noteId, expect.objectContaining({
            attributes: [ { type: "label", name: "geolocation", value: "48,2" } ]
        }));
        expect(propsOf("EditToolbar").placing).toBe(false);
        expect(container.querySelector(".placing-note")).toBeNull();
        expect(toast.closePersistent).toHaveBeenCalledWith("geo-placement");
        // Added to the notes of the map before the collection reloads, so the pane finds it.
        expect(propsOf("Markers").notes.map((n) => n.noteId)).toEqual([ "a", "b", "created" ]);
        expect(propsOf("DetailPane").selection).toEqual({ noteId: "created", isNew: true });
        expect(propsOf("Tooltips").selectedNoteId).toBe("created");
    });

    it("is disarmed by the button and by Escape, but by no other key", async () => {
        await openMap(twoNotes());
        const press = (key: string) =>
            act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key })); });

        act(() => propsOf("EditToolbar").onTogglePlacement());
        act(() => propsOf("EditToolbar").onTogglePlacement());
        expect(propsOf("EditToolbar").placing).toBe(false);

        act(() => propsOf("EditToolbar").onTogglePlacement());
        press("a");
        expect(propsOf("EditToolbar").placing).toBe(true);
        press("Escape");
        expect(propsOf("EditToolbar").placing).toBe(false);
    });

    it("moves an existing marker with the next click", async () => {
        await openMap(twoNotes());

        act(() => propsOf("DetailPane").onRelocate("b"));
        expect(propsOf("GhostPin").note?.noteId).toBe("b");
        expect(propsOf("EditToolbar").placing).toBe(false);
        expect(propsOf("DetailPane").placing).toBe(true);
        expect(toast.showPersistent).toHaveBeenLastCalledWith(
            expect.objectContaining({ title: "geo-map.move-marker-toast-title" }));

        await act(async () => propsOf("Map").onClick?.(CLICK));
        expect(setLabel).toHaveBeenCalledExactlyOnceWith("b", "geolocation", "48,2");
        expect(createNote).not.toHaveBeenCalled();
        expect(propsOf("DetailPane").placing).toBe(false);
    });

    it("draws a shape over several clicks and creates its note when it is finished", async () => {
        const note = twoNotes();
        await openMap(note);
        const toggle = (tool: "line" | "polygon" | "rectangle" | "circle") =>
            act(() => propsOf("DrawToolbar").onToggleDrawing(tool));

        for (const tool of [ "line", "polygon", "rectangle", "circle" ] as const) {
            toggle(tool);
            expect(propsOf("DrawToolbar").drawingTool).toBe(tool);
            expect(propsOf("DrawShape").tool).toBe(tool);
            expect(toast.showPersistent).toHaveBeenLastCalledWith(
                expect.objectContaining({ title: `geo-map.draw-${tool}-toast-title` }));
        }
        toggle("circle");
        expect(isDrawn("DrawShape")).toBe(false);

        toggle("line");
        // The clicks are the points of the shape, so they neither create a note nor disarm.
        await act(async () => propsOf("Map").onClick?.(CLICK));
        expect(createNote).not.toHaveBeenCalled();
        expect(isDrawn("GhostPin")).toBe(false);

        await act(async () => propsOf("DrawShape").onFinish(
            { type: "line", coordinates: [ [ 1, 2 ], [ 3, 4 ] ] }));
        expect(createNote).toHaveBeenCalledExactlyOnceWith(note.noteId, expect.objectContaining({
            attributes: [ { type: "label", name: "geoShape", value: "line:2,1 4,3" } ]
        }));
        expect(isDrawn("DrawShape")).toBe(false);
        expect(propsOf("DetailPane").selection).toEqual({ noteId: "created", isNew: true });
    });

    it("opens nothing where no note could be created, and stops placing", async () => {
        createNote.mockResolvedValue({ note: null, branch: undefined });
        await openMap(twoNotes());
        const expectNothingAdded = (times: number) => {
            expect(createNote).toHaveBeenCalledTimes(times);
            expect(propsOf("DetailPane").selection).toBeNull();
            expect(propsOf("Markers").notes.map((n) => n.noteId)).toEqual([ "a", "b" ]);
        };

        act(() => propsOf("EditToolbar").onTogglePlacement());
        await act(async () => propsOf("Map").onClick?.(CLICK));
        expectNothingAdded(1);
        expect(propsOf("EditToolbar").placing).toBe(false);

        act(() => propsOf("DrawToolbar").onToggleDrawing("line"));
        await act(async () => propsOf("DrawShape").onFinish(
            { type: "line", coordinates: [ [ 1, 2 ], [ 3, 4 ] ] }));
        expectNothingAdded(2);
        expect(isDrawn("DrawShape")).toBe(false);

        // The place stays up, so keeping it can be tried again.
        act(() => propsOf("SearchBox").onPickResult(
            { results: [ { kind: "place", place: PARIS } ], index: 0 }));
        await act(async () => propsOf("PlacePanel").onAddMarker());
        expectNothingAdded(3);
        expect(propsOf("PlacePanel").place).toBe(PARIS);
    });

    it("draws a created note once where the map already reloaded with it", async () => {
        const note = twoNotes();
        createNote.mockResolvedValue({ note: froca.notes.b, branch: undefined });
        await openMap(note);
        const expectDrawnOnce = (times: number) => {
            expect(createNote).toHaveBeenCalledTimes(times);
            expect(propsOf("Markers").notes.map((n) => n.noteId)).toEqual([ "a", "b" ]);
            expect(propsOf("DetailPane").selection?.noteId).toBe("b");
            act(() => propsOf("DetailPane").onSelect(null));
        };

        act(() => propsOf("EditToolbar").onTogglePlacement());
        await act(async () => propsOf("Map").onClick?.(CLICK));
        expectDrawnOnce(1);

        act(() => propsOf("DrawToolbar").onToggleDrawing("line"));
        await act(async () => propsOf("DrawShape").onFinish(
            { type: "line", coordinates: [ [ 1, 2 ], [ 3, 4 ] ] }));
        expectDrawnOnce(2);
    });

    it("hands a selected note to the host that opens notes itself", async () => {
        const onOpenNote = vi.fn();
        await openMap(twoNotes(), { onOpenNote });

        act(() => propsOf("DetailPane").onSelect({ noteId: "a" }));
        expect(onOpenNote).toHaveBeenCalledExactlyOnceWith("a");
        expect(propsOf("DetailPane").selection).toBeNull();
    });
});

describe("importing a track", () => {
    /** Answers the file dialog with `file`, or cancels it. */
    function answerFileDialog(file: File | null) {
        function answer(this: HTMLInputElement) {
            expect(this.type).toBe("file");
            expect(this.accept).toContain(".gpx");
            Object.defineProperty(this, "files", { value: file ? [ file ] : [] });
            this.dispatchEvent(new Event(file ? "change" : "cancel"));
        }
        vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(answer);
    }

    it("creates a file note from the chosen file, and none for a canceled dialog", async () => {
        const note = twoNotes();
        await openMap(note);

        answerFileDialog(null);
        await act(async () => propsOf("EditToolbar").onAddGpxTrack?.());
        expect(createNote).not.toHaveBeenCalled();

        answerFileDialog(new File([ "<gpx/>" ], "Hike.gpx"));
        await act(async () => propsOf("EditToolbar").onAddGpxTrack?.());
        await vi.waitFor(() => expect(createNote).toHaveBeenCalledExactlyOnceWith(
            note.noteId, expect.objectContaining({
                title: "Hike", content: "<gpx/>", mime: "application/gpx+xml"
            })));
        // Named by its file, so the title is not offered for typing over.
        await vi.waitFor(() =>
            expect(propsOf("DetailPane").selection).toEqual({ noteId: "created" }));

        const listed = () => propsOf("Markers").notes.map((n) => n.noteId);
        const importAnswering = async (created: FNote | null) => {
            createNote.mockClear();
            createNote.mockResolvedValue({ note: created, branch: undefined });
            await act(async () => propsOf("EditToolbar").onAddGpxTrack?.());
            await vi.waitFor(() => expect(createNote).toHaveBeenCalledOnce());
            await act(async () => {});
        };
        // A note that the map holds already is selected, not listed twice.
        await importAnswering(froca.notes.b);
        await vi.waitFor(() => expect(propsOf("DetailPane").selection?.noteId).toBe("b"));
        expect(listed()).toEqual([ "a", "b", "created" ]);
        // Without a note, the map stays as it is.
        await importAnswering(null);
        expect(propsOf("DetailPane").selection?.noteId).toBe("b");
        expect(listed()).toEqual([ "a", "b", "created" ]);
    });
});

describe("searching", () => {
    const placeResult = (place: GeoSearchResult): SearchResult => ({ kind: "place", place });
    const pick = (results: SearchResult[], index = 0) =>
        act(() => propsOf("SearchBox").onPickResult({ results, index }));

    it("steps through places and notes, showing one of them at a time", async () => {
        await openMap(twoNotes());
        const results: SearchResult[] = [ placeResult(PARIS), { kind: "note", noteId: "a" } ];

        pick(results);
        expect(propsOf("PlaceMarker")).toMatchObject({ center: [ 2, 48 ], name: "Paris" });
        expect(propsOf("PlacePanel").place).toBe(PARIS);
        expect(propsOf("ResultNavigator")).toMatchObject({ results, index: 0 });

        act(() => propsOf("ResultNavigator").onStep(1));
        expect(isDrawn("PlaceMarker")).toBe(false);
        expect(propsOf("DetailPane").selection).toEqual({ noteId: "a", zoom: NOTE_ZOOM });
        expect(propsOf("ResultNavigator").index).toBe(1);

        act(() => propsOf("ResultNavigator").onStep(0));
        expect(isDrawn("PlaceMarker")).toBe(true);
        expect(propsOf("DetailPane").selection).toBeNull();

        act(() => propsOf("SearchBox").onPickResult(null));
        expect(isDrawn("ResultNavigator")).toBe(false);
        expect(isDrawn("PlaceMarker")).toBe(false);
    });

    it("fetches the boundary of a place only once the reader stays on it", async () => {
        const outline: GeoJSON.Geometry = { type: "Point", coordinates: [ 0, 0 ] };
        const passed = vi.fn(async () => outline);
        const settled = vi.fn(async (_signal?: AbortSignal) => outline);
        await openMap(twoNotes());

        vi.useFakeTimers();
        pick([ placeResult({ ...PARIS, outline: passed }) ]);
        await advance(249);
        pick([ placeResult({ ...PARIS, outline: settled }) ]);
        await advance(249);
        expect(settled).not.toHaveBeenCalled();
        expect(propsOf("PlaceMarker").outline).toBeUndefined();

        await advance(1);
        expect(passed).not.toHaveBeenCalled();
        expect(propsOf("PlaceMarker").outline).toBe(outline);
    });

    it("gives up a boundary under way when another place is picked", async () => {
        let answer: (outline: GeoJSON.Geometry) => void = () => {};
        const slow = vi.fn((_signal?: AbortSignal) =>
            new Promise<GeoJSON.Geometry>((resolve) => { answer = resolve; }));
        await openMap(twoNotes());

        vi.useFakeTimers();
        pick([ placeResult({ ...PARIS, outline: slow }) ]);
        await advance(250);
        const signal = slow.mock.calls[0][0];
        expect(signal?.aborted).toBe(false);

        pick([ placeResult(POINT) ]);
        expect(signal?.aborted).toBe(true);
        await act(async () => answer({ type: "Point", coordinates: [ 0, 0 ] }));
        expect(propsOf("PlaceMarker")).toMatchObject({ name: POINT.name, outline: undefined });
    });

    it("fetches no boundary for a map that is closed", async () => {
        const waiting = vi.fn(async () => null);
        const underWay = vi.fn((_signal?: AbortSignal) => new Promise<null>(() => {}));
        const first = await openMap(twoNotes());

        vi.useFakeTimers();
        pick([ placeResult({ ...PARIS, outline: waiting }) ]);
        act(() => render(null, first.container));
        await advance(250);
        expect(waiting).not.toHaveBeenCalled();

        vi.useRealTimers();
        const second = await openMap(twoNotes());
        vi.useFakeTimers();
        pick([ placeResult({ ...PARIS, outline: underWay }) ]);
        await advance(250);
        const signal = underWay.mock.calls[0][0];
        expect(signal?.aborted).toBe(false);
        act(() => render(null, second.container));
        expect(signal?.aborted).toBe(true);
    });

    it("logs a boundary that cannot be fetched and keeps the place", async () => {
        const logError = vi.spyOn(ws, "logError");
        await openMap(twoNotes());

        vi.useFakeTimers();
        const outline = () => Promise.reject(new Error("offline"));
        pick([ placeResult({ ...PARIS, outline }) ]);
        await advance(250);
        expect(logError).toHaveBeenCalledExactlyOnceWith(
            expect.stringMatching(/"Paris, France".*offline/));
        expect(propsOf("PlacePanel").place.name).toBe("Paris");
    });

    it("keeps a place as a note, selecting the title only when unnamed", async () => {
        const note = twoNotes();
        await openMap(note);

        pick([ placeResult(PARIS) ]);
        await act(async () => propsOf("PlacePanel").onAddMarker());
        expect(createNote).toHaveBeenLastCalledWith(note.noteId, expect.objectContaining({
            title: "Paris",
            attributes: [
                { type: "label", name: "geolocation", value: "48,2" },
                { type: "label", name: "iconClass", value: "bx bx-buildings" }
            ]
        }));
        expect(isDrawn("PlacePanel")).toBe(false);
        expect(propsOf("DetailPane").selection?.noteId).toBe("created");
        expect(propsOf("DetailPane").selection?.isNew).toBeFalsy();

        pick([ placeResult(POINT) ]);
        await act(async () => propsOf("PlacePanel").onAddMarker());
        expect(createNote).toHaveBeenLastCalledWith(
            note.noteId, expect.objectContaining({ title: undefined }));
        expect(propsOf("DetailPane").selection?.isNew).toBe(true);
        // The same note, returned twice, is on the map once.
        expect(propsOf("Markers").notes.map((n) => n.noteId)).toEqual([ "a", "b", "created" ]);
    });

    it("shows the position of the device as a place, unless a click is armed", async () => {
        await openMap(twoNotes());
        const locate = () => act(() =>
            propsOf("MapToolbar").onLocationClick?.({ lat: 48.123456789, lng: 2.987654321 }));

        act(() => propsOf("EditToolbar").onTogglePlacement());
        locate();
        expect(isDrawn("PlacePanel")).toBe(false);

        act(() => propsOf("EditToolbar").onTogglePlacement());
        locate();
        expect(propsOf("PlacePanel").place).toMatchObject(
            { lat: 48.123457, lng: 2.987654, unnamed: true });

        act(() => propsOf("PlacePanel").onClose());
        expect(isDrawn("PlacePanel")).toBe(false);
    });
});

describe("dropping notes from the tree", () => {
    async function drop(noteId: string) {
        const target = document.querySelector<HTMLElement>("[data-stub='Map']");
        if (!target) throw new Error("no map");
        vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 500, 500));
        const event = Object.assign(new Event("drop"), {
            clientX: 120, clientY: 80,
            dataTransfer: { getData: () => JSON.stringify([ { noteId } ]) }
        });
        await act(async () => { target.dispatchEvent(event); });
    }

    it("clones and places a new note, but only moves one that is on the map", async () => {
        const clone = vi.spyOn(branches, "cloneNoteToParentNote").mockResolvedValue(undefined);
        const note = twoNotes();
        buildNote({ id: "outside", title: "Outside" });
        await openMap(note);

        await drop("a");
        await vi.waitFor(() =>
            expect(setLabel).toHaveBeenCalledExactlyOnceWith("a", "geolocation", "3,2"));
        expect(clone).not.toHaveBeenCalled();

        await drop("outside");
        await vi.waitFor(() =>
            expect(setLabel).toHaveBeenLastCalledWith("outside", "geolocation", "3,2"));
        expect(clone).toHaveBeenCalledExactlyOnceWith("outside", note.noteId);
    });

    it("refuses a drop on a read-only map", async () => {
        const clone = vi.spyOn(branches, "cloneNoteToParentNote").mockResolvedValue(undefined);
        await openMap(twoNotes(), { isReadOnly: true });

        await drop("a");
        expect(propsOf("EditToolbar").isReadOnly).toBe(true);
        expect(setLabel).not.toHaveBeenCalled();
        expect(clone).not.toHaveBeenCalled();
    });
});

describe("tracks and shapes", () => {
    it("draws the track of a GPX note, from its content or from the file", async () => {
        const map = buildNote({
            title: "Map",
            "#map:hideLabels": "",
            children: [
                {
                    id: "inline", title: "Inline", type: "file", mime: "application/gpx+xml",
                    content: "<gpx>inline</gpx>", "#color": "red"
                },
                { id: "bytes", title: "Bytes", type: "file", mime: "application/gpx+xml" },
                { id: "text", title: "Text", type: "file", mime: "application/gpx+xml" },
                { id: "plain", title: "Plain", content: "<gpx/>" }
            ]
        });
        const get = vi.spyOn(server, "get").mockImplementation(async (url) =>
            url.includes("bytes") ? new TextEncoder().encode("<gpx>é</gpx>") : "<gpx>text</gpx>");
        await openMap(map);

        await vi.waitFor(() => {
            expect(propsOf("GpxTrack", "inline")).toMatchObject({
                gpxXmlString: "<gpx>inline</gpx>", title: "Inline", color: "red", hideLabels: true
            });
            expect(propsOf("GpxTrack", "bytes")).toMatchObject({
                gpxXmlString: "<gpx>é</gpx>", color: "#default"
            });
            expect(propsOf("GpxTrack", "text").gpxXmlString).toBe("<gpx>text</gpx>");
        });
        expect(get.mock.calls.map(([ url ]) => url).sort())
            .toEqual([ "notes/bytes/open", "notes/text/open" ]);
        expect(isDrawn("GpxTrack:plain")).toBe(false);
    });

    it("draws the shape of a note, and nothing for a label that spells none", async () => {
        await openMap(buildNote({
            title: "Map",
            children: [
                { id: "line", title: "Line", "#geoShape": "line:2,1 4,3", "#color": "blue" },
                { id: "broken", title: "Broken", "#geoShape": "line:nonsense" }
            ]
        }));

        expect(propsOf("ShapeLayer", "line")).toMatchObject({
            shape: { type: "line", coordinates: [ [ 1, 2 ], [ 3, 4 ] ] }, color: "blue"
        });
        expect(isDrawn("ShapeLayer:broken")).toBe(false);
    });
});

describe("the map style", () => {
    async function layerOf(labels: Record<`#${string}`, string>) {
        document.body.innerHTML = "";
        await openMap(buildNote({ title: "Map", ...labels }));
        return propsOf("Map").layerData;
    }

    it("follows the labels, falling back to the default style", async () => {
        const osm = MAP_LAYERS["openstreetmap"];
        expect(await layerOf({ "#map:style": "openstreetmap" })).toBe(osm);
        expect(await layerOf({ "#map:style": "openstreetmap", "#map:darkStyle": "" }))
            .toEqual({ ...osm, isDarkTheme: true });

        const url = "https://tiles.example.com/{z}/{x}/{y}.png";
        expect(await layerOf({ "#map:style": url })).toMatchObject(
            { type: "raster", url, isDarkTheme: false });
        expect(await layerOf({ "#map:style": url, "#map:darkStyle": "" })).toMatchObject(
            { url, isDarkTheme: true });

        const fallback = await layerOf({});
        expect(await layerOf({ "#map:style": "no-such-style" })).toEqual(fallback);
    });

    it("switches the default style with the color scheme", async () => {
        const { style, styleDark } = MAP_LAYERS["versatile-colorful-eclipse"] as
            { style: string; styleDark: string };
        expect(style).not.toBe(styleDark);

        expect(await layerOf({})).toMatchObject({ style, isDarkTheme: false });
        colorScheme.current = "dark";
        expect(await layerOf({})).toMatchObject({ style: styleDark, isDarkTheme: true });
    });
});

describe("a map over an image", () => {
    /** Has every image load at `size`, or fail to load. Returns the URLs asked for. */
    function stubImages(size: { width: number; height: number } | null) {
        const urls: string[] = [];
        vi.stubGlobal("Image", class {
            naturalWidth = size?.width ?? 0;
            naturalHeight = size?.height ?? 0;
            onload?: () => void;
            onerror?: () => void;
            set src(url: string) {
                urls.push(url);
                queueMicrotask(() => (size ? this.onload : this.onerror)?.());
            }
        });
        return urls;
    }

    function imageMap(labels: Record<`#${string}`, string> = {}, mime = "image/png") {
        buildNote({ id: "plan", title: "Floor plan", type: "image", mime });
        return buildNote({
            title: "Map", "~map:image": "plan", ...labels,
            children: [ { id: "a", title: "A" } ]
        });
    }

    it("is limited to the image, without what only the world map has", async () => {
        const urls = stubImages({ width: 1000, height: 500 });
        const note = imageMap({ "#map:scale": "", "#map:imageBounds": "0,10 20,0" });
        const { saveConfig } = await openMap(note, { viewConfig: { view: { zoom: 9 } } });

        const { layerData, limits, coordinates, scale } = propsOf("Map");
        expect(urls).toHaveLength(1);
        expect(urls[0]).toMatch(/^http.*\/api\/images\/plan\/Floor%20plan\?v=0$/);
        expect(layerData).toMatchObject({ type: "image", url: urls[0] });
        const { space } = propsOf("ImageRulers");
        expect(space.extent).toEqual({ topLeft: [ 0, 10 ], bottomRight: [ 20, 0 ] });
        expect(limits).toEqual({ minZoom: 0, maxZoom: space.maxZoom, maxBounds: space.maxBounds });
        const [ [ west, south ], [ east, north ] ] = space.bounds;
        expect(coordinates).toEqual([ (south + north) / 2, (west + east) / 2 ]);
        expect(propsOf("FitToNotes")).toMatchObject({ enabled: true, bounds: space.bounds });
        // The meters of the scale say nothing about an image.
        expect(scale).toBe(false);
        for (const name of [ "Pois", "Buildings" ]) {
            expect(isDrawn(name)).toBe(false);
        }
        expect(propsOf("EditToolbar").onAddGpxTrack).toBeUndefined();
        expect(propsOf("MapToolbar").onLocationClick).toBeUndefined();

        // A marker is placed in the coordinates of the image.
        act(() => propsOf("EditToolbar").onTogglePlacement());
        const [ lng, lat ] = space.toLngLat([ 5, 5 ]);
        await act(async () =>
            propsOf("Map").onClick?.({ latlng: { lat, lng } } as GeoMouseEvent));
        expect(createNote).toHaveBeenCalledWith(note.noteId, expect.objectContaining({
            attributes: [ { type: "label", name: "mapPosition", value: "5,5" } ]
        }));

        vi.useFakeTimers();
        propsOf("Map").viewportChanged({ lat: 1, lng: 2 }, 3);
        await vi.advanceTimersByTimeAsync(5000);
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith({
            view: { zoom: 9 }, imageView: { center: { lat: 1, lng: 2 }, zoom: 3 }
        });
    });

    it("shows the results of a search, and drops them when the image changes", async () => {
        stubImages({ width: 1000, height: 500 });
        const { parent } = await openMap(imageMap({ "#map:scale": "" }));
        const results: SearchResult[] = [
            { kind: "note", noteId: "a", center: [ 1, 2 ] }, { kind: "note", noteId: "b", center: [ 3, 4 ] }
        ];

        act(() => propsOf("SearchBox").onPickResult({ results, index: 0 }));
        expect(propsOf("ResultNavigator")).toMatchObject({ results, index: 0 });
        const { space } = propsOf("ImageRulers");
        expect(propsOf("DetailPane").selection).toEqual({ noteId: "a", zoom: space.noteZoom });

        // The positions of the results belong to the image they were found on.
        const loadResults = new LoadResults([]);
        loadResults.addNoteContent("plan", "other-component");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });
        await vi.waitFor(() => expect(isDrawn("Map")).toBe(true));
        expect(isDrawn("SearchBox")).toBe(true);
        expect(isDrawn("ResultNavigator")).toBe(false);
    });

    it("loads the image again only when its own content changes", async () => {
        const urls = stubImages({ width: 100, height: 100 });
        const { parent } = await openMap(imageMap());
        const reload = async (noteId: string) => {
            const loadResults = new LoadResults([]);
            loadResults.addNoteContent(noteId, "other-component");
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
        };

        await reload("a");
        expect(urls).toHaveLength(1);
        await reload("plan");
        await vi.waitFor(() => expect(urls).toHaveLength(2));
        expect(urls[1]).toMatch(/v=1$/);
    });

    it("keeps the image it is told to draw last, however late the others load", async () => {
        const loads: { url: string; load: () => void; fail: () => void }[] = [];
        vi.stubGlobal("Image", class {
            naturalWidth = 100;
            naturalHeight = 50;
            onload?: () => void;
            onerror?: () => void;
            set src(url: string) {
                loads.push({ url, load: () => this.onload?.(), fail: () => this.onerror?.() });
            }
        });
        const { container, parent } = renderMap(imageMap());
        await vi.waitFor(() => expect(loads).toHaveLength(1));
        // Nothing is drawn, nor reported as failed, while the image is on its way.
        expect(isDrawn("Map")).toBe(false);
        expect(container.querySelector(".no-items")).toBeNull();

        const loadResults = new LoadResults([]);
        loadResults.addNoteContent("plan", "other-component");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });
        await vi.waitFor(() => expect(loads).toHaveLength(2));
        await act(async () => loads[0].load());
        expect(isDrawn("Map")).toBe(false);
        await act(async () => loads[1].load());
        expect(propsOf("Map").layerData).toMatchObject({ url: loads[1].url });

        // Nor does the failure of a replaced load take the map away.
        loadResults.addNoteContent("plan", "another-component");
        for (const count of [ 3, 4 ]) {
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
            await vi.waitFor(() => expect(loads).toHaveLength(count));
        }
        await act(async () => loads[3].load());
        await act(async () => loads[2].fail());
        expect(propsOf("Map").layerData).toMatchObject({ url: loads[3].url });
        expect(container.querySelector(".no-items")).toBeNull();
    });

    it("says why there is no map when the image cannot be drawn", async () => {
        const logError = vi.spyOn(ws, "logError");
        const messageOf = async (note: FNote) => {
            document.body.innerHTML = "";
            const { container } = renderMap(note);
            await vi.waitFor(() => expect(container.querySelector(".no-items")).not.toBeNull());
            expect(isDrawn("Map")).toBe(false);
            return container.querySelector(".no-items")?.textContent;
        };

        stubImages({ width: 100, height: 100 });
        expect(await messageOf(imageMap({}, "image/svg+xml")))
            .toContain("geo-map.image-svg-unsupported");
        expect(logError).not.toHaveBeenCalled();

        stubImages(null);
        const note = imageMap();
        expect(await messageOf(note)).toContain("geo-map.image-unavailable");
        expect(logError).toHaveBeenCalledExactlyOnceWith(
            `The image plan of map ${note.noteId} could not be loaded.`);

        // An image that loads without a size has nothing to be measured by.
        stubImages({ width: 100, height: 0 });
        expect(await messageOf(imageMap())).toContain("geo-map.image-unavailable");

        vi.spyOn(froca, "getNote").mockRejectedValue(new Error("offline"));
        expect(await messageOf(imageMap())).toContain("geo-map.image-unavailable");
        expect(logError).toHaveBeenLastCalledWith(expect.stringContaining("offline"));
    });
});

describe("the properties dialog", () => {
    it("opens from the options menu and from the note menu of its own tab", async () => {
        const { container, parent } = await openMap(twoNotes());
        const show = (ntxId: string) => act(async () => {
            await parent.handleEvent("showCollectionProperties", { ntxId });
        });

        await show(NTX_ID);
        await vi.waitFor(() =>
            expect(propsOf("GeoMapProperties").image).toEqual({ status: "geo" }));
        act(() => propsOf("GeoMapProperties").onClose());
        expect(isDrawn("GeoMapProperties")).toBe(false);

        // The dialog has loaded by now, so nothing but the other tab keeps it closed.
        await show("other-tab");
        expect(isDrawn("GeoMapProperties")).toBe(false);

        await act(async () => container.querySelector<HTMLElement>(".options li")?.click());
        expect(isDrawn("GeoMapProperties")).toBe(true);
    });

    it("is given the size of the image a map is drawn over", async () => {
        vi.stubGlobal("Image", class {
            naturalWidth = 1000;
            naturalHeight = 500;
            onload?: () => void;
            set src(_url: string) { queueMicrotask(() => this.onload?.()); }
        });
        buildNote({ id: "plan", title: "Floor plan", type: "image", mime: "image/png" });
        const { parent } = await openMap(buildNote({ title: "Map", "~map:image": "plan" }));
        await act(async () => {
            await parent.handleEvent("showCollectionProperties", { ntxId: NTX_ID });
        });
        await vi.waitFor(() => expect(propsOf("GeoMapProperties").image).toEqual(
            { status: "image", size: { width: 1000, height: 500 } }));
    });

    it("is not offered on a read-only map", async () => {
        const { container, parent } = await openMap(
            buildNote({ title: "Map", "#readOnly": "" }));

        await act(async () => {
            await parent.handleEvent("showCollectionProperties", { ntxId: NTX_ID });
        });
        expect(container.querySelector(".options")).not.toBeNull();
        expect(container.querySelector(".options li")).toBeNull();
        expect(isDrawn("GeoMapProperties")).toBe(false);
    });
});
