/** `RelationMap` as a whole, on stand-ins for the zoom library and the note pane. */
import type { RelationMapPostResponse } from "@triliumnext/commons";
import type { ComponentChildren } from "preact";
import { forwardRef } from "preact/compat";
import { useImperativeHandle } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import type TabManager from "../../../components/tab_manager";
import contextMenu from "../../../menus/context_menu";
import froca from "../../../services/froca";
import note_create from "../../../services/note_create";
import server from "../../../services/server";
import toast from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type { useEditorSpacedUpdate } from "../../react/hooks/editor";
import { ParentComponent } from "../../react/react_utils";
import type NotePane from "./NotePane";
import { noteIdToId } from "./utils";

type SpacedUpdateOptions = Parameters<typeof useEditorSpacedUpdate>[0];

const mocks = vi.hoisted(() => ({
    spacedUpdateOptions: undefined as SpacedUpdateOptions | undefined,
    scheduleUpdate: vi.fn(),
    pane: undefined as Parameters<typeof NotePane>[0] | undefined,
    closePane: vi.fn(),
    pasteNotes: vi.fn(),
    goToLinkExt: vi.fn()
}));

vi.mock("../../../services/note_paste", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/note_paste")>(),
    pasteNotes: mocks.pasteNotes
}));
vi.mock("../../../services/link", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/link")>(),
    goToLinkExt: mocks.goToLinkExt
}));
vi.mock("../../react/hooks/editor", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/hooks/editor")>(),
    useEditorSpacedUpdate: (options: SpacedUpdateOptions) => {
        mocks.spacedUpdateOptions = options;
        return { scheduleUpdate: mocks.scheduleUpdate };
    }
}));
vi.mock("./NotePane", () => ({
    default: (props: Parameters<typeof NotePane>[0]) => {
        mocks.pane = props;
        useImperativeHandle(props.paneRef, () => ({ close: mocks.closePane }), []);
        return null;
    }
}));
// Applies a transform at once and reports it, as the library does when an animation ends.
vi.mock("react-zoom-pan-pinch", () => ({
    TransformWrapper: forwardRef((props: {
        children?: ComponentChildren;
        onTransform?(ref: unknown, state: object): void;
    }, ref) => {
        useImperativeHandle(ref, () => {
            const api = {
                instance: { state: { positionX: 0, positionY: 0, scale: 1 } },
                setTransform(positionX: number, positionY: number, scale: number) {
                    api.instance.state = { positionX, positionY, scale };
                    props.onTransform?.(api, api.instance.state);
                }
            };
            return api;
        }, []);
        return <>{props.children}</>;
    }),
    TransformComponent: (props: { children?: ComponentChildren }) => (
        <div className="content">{props.children}</div>
    )
}));

const { default: RelationMap } = await import("./RelationMap");

const TRANSFORM = { x: 0, y: 0, scale: 1 };
const originalTabManager = appContext.tabManager;

beforeEach(() => {
    vi.clearAllMocks();
    appContext.tabManager = { getActiveContext: () => null } as unknown as TabManager;
    mocks.pane = undefined;
    for (const id of [ "mapA", "mapB", "mapC" ]) buildNote({ id, title: `Title ${id}` });
    // The boxes need a size for the relations between them to be drawn.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(160);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(40);
    vi.spyOn(froca, "getRelationMap").mockImplementation(async (_mapId, noteIds) => relationMap({
        noteIds
    }));
});

afterEach(() => {
    appContext.tabManager = originalTabManager;
    vi.restoreAllMocks();
});

describe("RelationMap content", () => {
    it("shows the notes where they were saved, and saves the content back unchanged", async () => {
        const content = JSON.stringify({
            notes: [ { noteId: "mapA", x: 10, y: 20 }, { noteId: "mapB", x: 300, y: 20 } ],
            transform: TRANSFORM
        });
        const { container, box } = await mount(content);
        expect(container.querySelectorAll(".note-box")).toHaveLength(2);
        expect([ box("mapA").style.left, box("mapA").style.top ]).toEqual([ "10px", "20px" ]);
        expect(box("mapB").querySelector(".note-box-title")?.textContent).toBe("Title mapB");
        expect(mocks.spacedUpdateOptions?.getData()).toEqual({ content });
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
    });

    it("opens a map of another type or without content empty, without saving it", async () => {
        const log = vi.spyOn(console, "log").mockImplementation(() => {});
        for (const content of [ "", "<p>Text</p>", `{"notes": []}` ]) {
            const { container } = await mount(content);
            expect(container.querySelector(".note-box"), content).toBeNull();
            expect(savedData(), content).toEqual({ notes: [], transform: TRANSFORM });
        }
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledOnce();
    });

    it("takes a note that no longer exists off the map", async () => {
        vi.mocked(froca.getRelationMap).mockResolvedValue(relationMap({ noteIds: [ "mapB" ] }));
        const { container } = await mount(notes("mapA", "mapB"));
        expect(savedNoteIds()).toEqual([ "mapB" ]);
        expect(container.querySelectorAll(".note-box")).toHaveLength(1);
        expect(mocks.scheduleUpdate).toHaveBeenCalled();
    });

    it("draws a relation and its inverse between two notes once", async () => {
        const relation = (
            attributeId: string, name: string, sourceNoteId: string, targetNoteId: string
        ) => ({ attributeId, name, sourceNoteId, targetNoteId });
        vi.mocked(froca.getRelationMap).mockResolvedValue(relationMap({
            noteIds: [ "mapA", "mapB", "mapC" ],
            relations: [
                relation("r1", "parentOf", "mapA", "mapB"),
                relation("r2", "childOf", "mapB", "mapA"),
                relation("r3", "siblingOf", "mapB", "mapC"),
                relation("r4", "siblingOf", "mapC", "mapB"),
                relation("r5", "childOf", "mapC", "mapA"),
                relation("r6", "childOf", "mapA", "mapC")
            ],
            inverseRelations: { parentOf: "childOf", childOf: "parentOf", siblingOf: "siblingOf" }
        }));
        const { container } = await mount(notes("mapA", "mapB", "mapC"));
        const connections = [ ...container.querySelectorAll<SVGElement>("[data-connection-id]") ];
        expect(connections.map((element) => [
            element.dataset.connectionId, element.querySelectorAll(".relation-map-arrow").length
        ])).toEqual([ [ "r1", 2 ], [ "r3", 2 ], [ "r5", 1 ], [ "r6", 1 ] ]);
        const labels = [ ...container.querySelectorAll(".connection-label") ]
            .map((label) => label.textContent);
        expect(labels).toHaveLength(5);
        expect(labels.filter((label) => label === "siblingOf")).toHaveLength(1);
    });

    it("ignores the relations of a map that another one replaced while they loaded", async () => {
        let answerFirst: (response: RelationMapPostResponse) => void = () => {};
        vi.mocked(froca.getRelationMap)
            .mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }));
        const { load } = await mount(notes("mapA"));
        await load(notes("mapB"));
        // Without any note left, the first map would clean itself up and replace this one.
        await act(async () => answerFirst(relationMap({ noteIds: [] })));
        expect(savedNoteIds()).toEqual([ "mapB" ]);
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
    });
});

describe("RelationMap boxes", () => {
    it("opens the clicked note in the pane, or where the host shows notes", async () => {
        const { box, canvas } = await mount(notes("mapA", "mapB"));
        click(box("mapA"));
        expect(mocks.pane?.selection).toEqual({ noteId: "mapA" });
        expect(mocks.pane?.noteIdsOnMap).toEqual([ "mapA", "mapB" ]);
        expect(box("mapA").classList.contains("selected")).toBe(true);
        expect(box("mapB").classList.contains("selected")).toBe(false);
        click(canvas());
        expect(mocks.closePane).toHaveBeenCalledOnce();

        const onOpenNote = vi.fn();
        const hosted = await mount(notes("mapA", "mapB"), { onOpenNote });
        click(hosted.box("mapB"));
        click(hosted.box("mapA"), { ctrlKey: true });
        expect(onOpenNote.mock.calls).toEqual([ [ "mapB" ], [ "mapA" ] ]);
        expect(mocks.pane?.selection).toBeNull();
    });

    it("opens a Ctrl-clicked note as a link to it", async () => {
        const { box } = await mount(notes("mapA"));
        const event = click(box("mapA"), { ctrlKey: true });
        expect(mocks.goToLinkExt).toHaveBeenCalledOnce();
        const [ passedEvent, href ] = mocks.goToLinkExt.mock.calls[0];
        expect(passedEvent).toBe(event);
        expect(href).toMatch(/^#(.*\/)?mapA$/);
        click(box("mapA"), { shiftKey: true });
        click(box("mapA"), { metaKey: true });
        expect(mocks.goToLinkExt).toHaveBeenCalledTimes(3);
        expect(mocks.pane?.selection).toBeNull();
    });

    it("saves where a box is dropped, except on a read-only map", async () => {
        const { box } = await mount(notes("mapA"));
        drag(box("mapA"), 50, 30);
        expect(savedData().notes).toEqual([ { noteId: "mapA", x: 50, y: 30 } ]);
        expect(mocks.scheduleUpdate).toHaveBeenCalledOnce();

        mocks.scheduleUpdate.mockClear();
        const readOnly = await mount(notes("mapA"), { isReadOnly: true });
        drag(readOnly.box("mapA"), 50, 30);
        expect(savedData().notes).toEqual([ { noteId: "mapA", x: 0, y: 0 } ]);
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
    });

    it("asks for the name of a relation drawn to another box, then creates it", async () => {
        const { box } = await mount(notes("mapA", "mapB"));
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const endpoint = box("mapA").querySelector<HTMLElement>(".endpoint");
        if (!endpoint) throw new Error("no endpoint");
        document.elementFromPoint = () => box("mapB");
        try {
            await act(async () => drag(endpoint, 50, 30));
        } finally {
            Reflect.deleteProperty(document, "elementFromPoint");
        }
        const input = document.querySelector<HTMLInputElement>(".relation-name-popover input");
        if (!input) throw new Error("the name was not asked for");
        expect(put).not.toHaveBeenCalled();
        act(() => {
            input.value = "knows";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        await vi.waitFor(() => expect(put)
            .toHaveBeenCalledExactlyOnceWith("notes/mapA/relations/knows/to/mapB"));
        expect(document.querySelector(".relation-name-popover")).toBeNull();
    });

    it("renames a relation from its menu, starting from its name", async () => {
        const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
        vi.mocked(froca.getRelationMap).mockResolvedValue(relationMap({
            noteIds: [ "mapA", "mapB" ],
            relations: [
                { attributeId: "r1", name: "knows", sourceNoteId: "mapA", targetNoteId: "mapB" }
            ]
        }));
        const { container } = await mount(notes("mapA", "mapB"));
        act(() => {
            container.querySelector(".connection-label")?.dispatchEvent(mouse("contextmenu"));
        });
        const input = () =>
            document.querySelector<HTMLInputElement>(".relation-name-popover input");
        expect(input()).toBeNull();
        const { selectMenuItemHandler } = show.mock.calls[0][0];
        act(() => {
            void selectMenuItemHandler({ title: "", command: "rename" }, mouse("click"));
        });
        expect(input()?.value).toBe("knows");
    });

    it("lights the relations of the box under the pointer until the pointer leaves", async () => {
        vi.mocked(froca.getRelationMap).mockResolvedValue(relationMap({
            noteIds: [ "mapA", "mapB", "mapC" ],
            relations: [
                { attributeId: "r1", name: "knows", sourceNoteId: "mapA", targetNoteId: "mapB" },
                { attributeId: "r2", name: "knows", sourceNoteId: "mapB", targetNoteId: "mapC" }
            ]
        }));
        const { box, container } = await mount(notes("mapA", "mapB", "mapC"));
        const classesOf = () => [ "r1", "r2" ].map((id) => {
            const { classList } = container.querySelector(`[data-connection-id="${id}"]`) ?? {};
            return [ "lit", "faded" ].filter((name) => classList?.contains(name));
        });
        expect(classesOf()).toEqual([ [], [] ]);

        const title = box("mapA").querySelector(".note-box-title");
        act(() => { title?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
        expect(classesOf()).toEqual([ [ "lit" ], [ "faded" ] ]);

        const map = container.querySelector(".relation-map-container");
        act(() => { map?.dispatchEvent(new MouseEvent("mouseleave")); });
        expect(classesOf()).toEqual([ [], [] ]);
    });

    it("highlights the two boxes of the relation under the pointer", async () => {
        vi.mocked(froca.getRelationMap).mockResolvedValue(relationMap({
            noteIds: [ "mapA", "mapB", "mapC" ],
            relations: [
                { attributeId: "r1", name: "knows", sourceNoteId: "mapA", targetNoteId: "mapB" },
                { attributeId: "r2", name: "knows", sourceNoteId: "mapB", targetNoteId: "mapC" }
            ]
        }));
        const { container } = await mount(notes("mapA", "mapB", "mapC"));
        const line = (id: string) => container.querySelector(`[data-connection-id="${id}"]`);
        const highlighted = () => [ ...container.querySelectorAll(".note-box.highlighted") ]
            .map(({ id }) => id);

        act(() => { line("r1")?.dispatchEvent(new MouseEvent("mouseenter")); });
        expect(highlighted()).toEqual([ noteIdToId("mapA"), noteIdToId("mapB") ]);
        expect(line("r1")?.classList.contains("hovered")).toBe(true);
        expect(line("r2")?.classList.contains("hovered")).toBe(false);

        act(() => { line("r1")?.dispatchEvent(new MouseEvent("mouseleave")); });
        expect(highlighted()).toEqual([]);
        expect(line("r1")?.classList.contains("hovered")).toBe(false);
    });
});

describe("RelationMap additions", () => {
    it("lays out the notes dropped on it in rows, leaving out the ones it has", async () => {
        const { container } = await mount(notes("mapA"));
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        const dropped = [ "mapA", "n1", "n2", "n3", "n4" ]
            .map((noteId) => ({ noteId, title: noteId }));
        for (const { noteId, title } of dropped.slice(1)) buildNote({ id: noteId, title });
        await act(async () => { drop(container, JSON.stringify(dropped), 600, 50); });

        expect(savedData().notes.slice(1)).toMatchObject([
            { noteId: "n1", x: 800, y: 50 }, { noteId: "n2", x: 1000, y: 50 },
            { noteId: "n3", x: 1200, y: 50 }, { noteId: "n4", x: 0, y: 150 }
        ]);
        expect(showError).toHaveBeenCalledOnce();
        expect(savedNoteIds()).toHaveLength(5);
    });

    it("takes a drag over it, and ignores a drop that carries no notes", async () => {
        const { container } = await mount(notes("mapA"));
        const wrapper = container.querySelector(".relation-map-wrapper");
        const dragOver = new Event("dragover", { bubbles: true, cancelable: true });
        wrapper?.dispatchEvent(dragOver);
        expect(dragOver.defaultPrevented).toBe(true);

        drop(container, "", 0, 0);
        expect(savedNoteIds()).toEqual([ "mapA" ]);
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
    });

    it("places a new note where the armed map is clicked, and opens it", async () => {
        const { container, canvas, addButton, note } = await mount(notes("mapA"));
        const showPersistent = vi.spyOn(toast, "showPersistent").mockImplementation(() => {});
        const closePersistent = vi.spyOn(toast, "closePersistent").mockImplementation(() => {});
        const created = buildNote({ id: "created", title: "New" });
        const createNote = vi.spyOn(note_create, "createNote")
            .mockResolvedValue({ note: created, branch: undefined });
        const wrapper = container.querySelector(".relation-map-wrapper");

        act(() => addButton().click());
        expect(mocks.closePane).toHaveBeenCalledOnce();
        expect(wrapper?.classList.contains("placing-note")).toBe(true);
        expect(document.activeElement).toBe(container.querySelector(".relation-map-viewport"));
        await vi.waitFor(() => expect(showPersistent).toHaveBeenCalledOnce());

        // The ghost of the note follows the pointer, and hides over the toolbar.
        const ghost = container.querySelector<HTMLElement>(".relation-map-ghost-note");
        act(() => { canvas().dispatchEvent(mouse("mousemove", { clientX: 280, clientY: 115 })); });
        expect([ ghost?.style.left, ghost?.style.top ]).toEqual([ "200px", "100px" ]);
        expect(ghost?.classList.contains("visible")).toBe(true);
        act(() => { addButton().dispatchEvent(mouse("mousemove")); });
        expect(ghost?.classList.contains("visible")).toBe(false);

        await act(async () => { click(canvas(), { clientX: 280, clientY: 115 }); });
        expect(createNote).toHaveBeenCalledExactlyOnceWith(note.noteId, {
            content: "", type: "text", activate: false, isProtected: false
        });
        expect(savedData().notes.at(-1)).toEqual({ noteId: "created", x: 200, y: 100 });
        expect(mocks.pane?.selection).toEqual({ noteId: "created", isNew: true });
        expect(wrapper?.classList.contains("placing-note")).toBe(false);
        expect(closePersistent).toHaveBeenCalledExactlyOnceWith(showPersistent.mock.calls[0][0].id);
    });

    it("adds notes where the pointer is on a zoomed map, protected like the map itself", async () => {
        const { container, canvas, addButton, note } = await mount(JSON.stringify({
            notes: [], transform: { x: 0, y: 0, scale: 2 }
        }));
        buildNote({ id: "dropped", title: "Dropped" });
        await act(async () => {
            drop(container, JSON.stringify([ { noteId: "dropped", title: "Dropped" } ]), 400, 100);
        });
        expect(savedData().notes).toMatchObject([ { noteId: "dropped", x: 200, y: 50 } ]);

        note.isProtected = true;
        vi.spyOn(toast, "showPersistent").mockImplementation(() => {});
        const createNote = vi.spyOn(note_create, "createNote").mockResolvedValue({
            note: buildNote({ id: "secret", title: "New" }), branch: undefined
        });
        act(() => addButton().click());
        await act(async () => { click(canvas(), { clientX: 560, clientY: 230 }); });
        expect(createNote).toHaveBeenCalledExactlyOnceWith(note.noteId,
            expect.objectContaining({ isProtected: true }));
        expect(savedData().notes.at(-1)).toMatchObject({ noteId: "secret", x: 200, y: 100 });
    });

    it("leaves placement mode on Escape or a second press of the button", async () => {
        const { container, addButton } = await mount(notes("mapA"));
        vi.spyOn(toast, "showPersistent").mockImplementation(() => {});
        const isPlacing = () => !!container.querySelector(".placing-note");

        act(() => addButton().click());
        expect(isPlacing()).toBe(true);
        act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); });
        expect(isPlacing()).toBe(true);
        act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
        expect(isPlacing()).toBe(false);

        act(() => addButton().click());
        act(() => addButton().click());
        expect(isPlacing()).toBe(false);
    });

    it("pastes or adds a note from the menu of empty canvas on an editable map", async () => {
        const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
        const { canvas, box, note } = await mount(notes("mapA"));
        const openMenu = (target: Element) => {
            const event = mouse("contextmenu", { clientX: 380, clientY: 215 });
            act(() => { target.dispatchEvent(event); });
            return event;
        };
        openMenu(canvas());
        expect(show).toHaveBeenCalledOnce();
        const handlers = show.mock.calls[0][0].items
            .flatMap((item) => ("handler" in item && item.handler ? [ item.handler ] : []));
        expect(handlers).toHaveLength(2);
        const run = async (handler: (...args: never[]) => unknown) => {
            await act(async () => { await (handler as () => unknown)(); });
        };

        mocks.pasteNotes.mockResolvedValue([ "mapB" ]);
        await run(handlers[0]);
        expect(mocks.pasteNotes.mock.calls[0][0]).toBe(note);
        expect(savedData().notes.at(-1)).toMatchObject({ noteId: "mapB", x: 300, y: 200 });

        vi.spyOn(note_create, "createNote")
            .mockResolvedValue({ note: buildNote({ id: "added", title: "A" }), branch: undefined });
        await run(handlers[1]);
        expect(savedData().notes.at(-1)).toEqual({ noteId: "added", x: 300, y: 200 });

        // A box has a menu of its own, and a read-only map none for the canvas.
        openMenu(box("mapA"));
        expect(show).toHaveBeenCalledTimes(2);
        show.mockClear();
        const readOnly = await mount(notes("mapA"), { isReadOnly: true });
        expect(openMenu(readOnly.canvas()).defaultPrevented).toBe(false);
        expect(show).not.toHaveBeenCalled();
    });
});

/** Renders a new map with `content` loaded. */
async function mount(content: string, { isReadOnly = false, onOpenNote }: {
    isReadOnly?: boolean;
    onOpenNote?: (noteId: string) => void;
} = {}) {
    const note = buildNote({
        title: "Map", type: "relationMap", ...(isReadOnly ? { "#readOnly": "true" } : {})
    });
    const component = new Component();
    let container = document.createElement("div");
    act(() => {
        container = renderInto(
            <ParentComponent.Provider value={component}>
                <RelationMap
                    note={note} ntxId="map" noteContext={undefined} viewScope={undefined}
                    parentComponent={component} onOpenNote={onOpenNote}
                />
            </ParentComponent.Provider>
        );
    });
    const load = async (newContent: string) => {
        await act(async () => mocks.spacedUpdateOptions?.onContentChange(newContent));
        // The boxes and the relations load on their own.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
    };
    await load(content);

    const find = (selector: string) => {
        const element = container.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`${selector} was not rendered`);
        return element;
    };
    return {
        note, container, load,
        box: (noteId: string) => find(`#${noteIdToId(noteId)}`),
        canvas: () => find(".content"),
        addButton: () => find(".relation-map-add-note-button")
    };
}

function notes(...noteIds: string[]) {
    return JSON.stringify({
        notes: noteIds.map((noteId, index) => ({ noteId, x: index * 300, y: 0 })),
        transform: TRANSFORM
    });
}

function relationMap({ noteIds, relations = [], inverseRelations = {} }: {
    noteIds: string[];
    relations?: RelationMapPostResponse["relations"];
    inverseRelations?: RelationMapPostResponse["inverseRelations"];
}): RelationMapPostResponse {
    return {
        noteTitles: Object.fromEntries(noteIds.map((noteId) => [ noteId, noteId ])),
        relations, inverseRelations
    };
}

/** The content that the map would save now. */
function savedData() {
    const data = mocks.spacedUpdateOptions?.getData();
    if (!data || !("content" in data)) throw new Error("the map saves nothing");
    return JSON.parse(data.content) as {
        notes: { noteId: string; x: number; y: number }[];
        transform: object;
    };
}

function savedNoteIds() {
    return savedData().notes.map(({ noteId }) => noteId);
}

function mouse(type: string, init: MouseEventInit = {}) {
    return new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
}

function click(target: Element, init: MouseEventInit = {}) {
    const event = mouse("click", init);
    act(() => {
        target.dispatchEvent(new PointerEvent("pointerdown", {
            bubbles: true, clientX: init.clientX ?? 0, clientY: init.clientY ?? 0
        }));
        window.dispatchEvent(new PointerEvent("pointerup"));
        target.dispatchEvent(event);
    });
    return event;
}

function drag(target: Element, dx: number, dy: number) {
    const pointer = (type: string, clientX: number, clientY: number) => new PointerEvent(type, {
        bubbles: true, isPrimary: true, pointerId: 1, clientX, clientY
    });
    act(() => { target.dispatchEvent(pointer("pointerdown", 0, 0)); });
    act(() => { window.dispatchEvent(pointer("pointermove", dx, dy)); });
    act(() => { window.dispatchEvent(pointer("pointerup", dx, dy)); });
}

function drop(container: Element, text: string, clientX: number, clientY: number) {
    const event = mouse("drop", { clientX, clientY });
    Object.defineProperty(event, "dataTransfer", { value: { getData: () => text } });
    container.querySelector(".relation-map-wrapper")?.dispatchEvent(event);
}
