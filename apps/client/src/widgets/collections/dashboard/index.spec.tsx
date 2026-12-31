/**
 * How the dashboard keeps gridstack, the rendered widgets and the saved layout in step. Gridstack
 * is a stub that holds nodes without laying them out.
 */
import type { GridStack, GridStackNode, GridStackOptions } from "gridstack";
import { type ComponentProps, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import contextMenu from "../../../menus/context_menu";
import linkContextMenu from "../../../menus/link_context_menu";
import branches from "../../../services/branches";
import froca from "../../../services/froca";
import toast from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import DashboardView from "./index";

const { grids, FakeGrid, contentMounted } = vi.hoisted(() => {
    class FakeGrid {
        column = 12;
        engine = { nodes: [] as GridStackNode[] };
        handlers: Record<string, () => void> = {};
        constructor(public options: GridStackOptions) {}
        on(event: string, handler: () => void) { this.handlers[event] = handler; }
        getColumn() { return this.column; }
        getCellHeight() { return 80; }
        batchUpdate = vi.fn();
        setStatic = vi.fn();
        destroy = vi.fn();
        update = vi.fn();
        makeWidget = vi.fn((el: HTMLElement, { autoPosition, ...node }: GridStackNode) => {
            // Gridstack finds a free cell itself; here it is always the same.
            this.engine.nodes.push(
                { ...node, ...(autoPosition ? { x: 8, y: 9 } : {}), el } as GridStackNode);
        });
        removeWidget = vi.fn((el: HTMLElement) => {
            this.engine.nodes = this.engine.nodes.filter((node) => node.el !== el);
        });
    }
    return { FakeGrid, grids: [] as FakeGrid[], contentMounted: vi.fn() };
});

vi.mock("gridstack", () => ({
    GridStack: {
        init: (options: GridStackOptions) => {
            const grid = new FakeGrid(options);
            grids.push(grid);
            return grid as unknown as GridStack;
        }
    }
}));
vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/i18n")>(),
    t: (key: string) => key
}));
vi.mock("../../note_bars/CollectionProperties", () => ({ default: () => null }));
vi.mock("../../react/NoteLink", () => ({
    default: ({ notePath }: { notePath: string }) => <a href={`#${notePath}`} />
}));
vi.mock("../legacy/NoteContent", async () => {
    const { useLayoutEffect } = await import("preact/hooks");
    return {
        NoteContent: ({ note }: { note: FNote }) => {
            useLayoutEffect(() => { contentMounted(note.noteId); }, []);
            return null;
        }
    };
});

const SAVED_A = { x: 1, y: 2, w: 5, h: 6 };

let resize: (width: number) => void;

beforeEach(() => {
    grids.length = 0;
    const callbacks = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class {
        constructor(private callback: () => void) {}
        observe(element: Element) {
            if (element.classList.contains("grid-stack")) callbacks.add(this.callback);
        }
        unobserve() {}
        disconnect() { callbacks.delete(this.callback); }
    });
    resize = (width) => {
        const grid = document.querySelector(".grid-stack");
        if (!grid) throw new Error("no grid");
        vi.spyOn(grid, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 500));
        act(() => { for (const callback of callbacks) callback(); });
    };
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

type DashboardProps = ComponentProps<typeof DashboardView>;

/** Opens a dashboard with its notes on the grid, on a clock that only the test moves. */
async function openDashboard(note: FNote, props: Partial<DashboardProps> = {}) {
    vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
    const saveConfig = vi.fn();
    const parent = new Component();
    let current: DashboardProps = {
        note, notePath: note.noteId, noteIds: note.getChildNoteIds(), highlightedTokens: undefined,
        viewConfig: undefined, saveConfig, media: "screen", onReady() {}, ...props
    };
    const vnode = () => (
        <ParentComponent.Provider value={parent}>
            <DashboardView {...current} />
        </ParentComponent.Provider>
    );
    let container = document.body;
    await act(async () => { container = renderInto(vnode()); });
    const grid = grids.at(-1);
    if (!grid) throw new Error("no grid");
    return {
        container, grid, saveConfig,
        async update(next: Partial<DashboardProps>) {
            current = { ...current, ...next };
            await act(async () => render(vnode(), container));
        }
    };
}

const waitForSave = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });
const itemOf = (container: HTMLElement, noteId: string) =>
    container.querySelector<HTMLElement>(`.grid-stack-item[data-note-id="${noteId}"]`);

async function dropFromTree(container: HTMLElement, noteIds: string[]) {
    const event = Object.assign(new Event("drop"), {
        clientX: 250, clientY: 170,
        dataTransfer: { getData: () => JSON.stringify(noteIds.map((noteId) => ({ noteId }))) }
    });
    await act(async () => {
        container.querySelector(".dashboard-scroll-container")?.dispatchEvent(event);
    });
}

const twoNotes = () => buildNote({
    title: "Dashboard", children: [ { id: "a", title: "A" }, { id: "b", title: "B" } ]
});

describe("the layout", () => {
    it("restores saved widgets, places new ones and forgets those of removed notes", async () => {
        const gone = { x: 0, y: 0, w: 1, h: 1 };
        const { container, grid, saveConfig } = await openDashboard(
            twoNotes(), { viewConfig: { widgets: { a: SAVED_A, gone } } });

        expect(grid.makeWidget.mock.calls).toEqual([
            [ itemOf(container, "a"), { id: "a", ...SAVED_A, autoPosition: false } ],
            [ itemOf(container, "b"), { id: "b", w: 4, h: 3, autoPosition: true } ]
        ]);
        expect(saveConfig).not.toHaveBeenCalled();
        await waitForSave();
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith(
            { widgets: { a: SAVED_A, b: { x: 8, y: 9, w: 4, h: 3 } } });
    });

    it("saves a widget the user moves, but not the column of a narrow dashboard", async () => {
        const widgets = { a: SAVED_A, b: { x: 0, y: 0, w: 1, h: 1 } };
        const { grid, saveConfig, update } = await openDashboard(
            twoNotes(), { viewConfig: { widgets } });
        const move = async (x: number) => {
            grid.engine.nodes[0].x = x;
            grid.handlers.change();
            await waitForSave();
        };

        grid.column = 1;
        await move(0);
        expect(saveConfig).not.toHaveBeenCalled();

        grid.column = 12;
        // Back where it is saved, so there is nothing to write.
        await move(SAVED_A.x);
        expect(saveConfig).not.toHaveBeenCalled();
        await move(7);
        const saved = { widgets: { ...widgets, a: { ...SAVED_A, x: 7 } } };
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith(saved);
        // The saved layout comes back as the config, which the grid already shows.
        await update({ viewConfig: saved });
        expect(grid.update).not.toHaveBeenCalled();
    });

    it("applies a layout saved elsewhere, unless a local change is still to be saved", async () => {
        const widgets = { a: SAVED_A, b: { x: 0, y: 0, w: 1, h: 1 } };
        const { container, grid, saveConfig, update } = await openDashboard(
            twoNotes(), { viewConfig: { widgets } });
        const moved = { ...SAVED_A, y: 20 };

        // The echo of what is already there.
        await update({ viewConfig: { widgets: { ...widgets } } });
        expect(grid.update).not.toHaveBeenCalled();

        await update({ viewConfig: { widgets: { a: moved } } });
        expect(grid.update).toHaveBeenCalledExactlyOnceWith(itemOf(container, "a"), moved);

        grid.update.mockClear();
        grid.engine.nodes[0].x = 3;
        grid.handlers.change();
        await update({ viewConfig: { widgets } });
        expect(grid.update).not.toHaveBeenCalled();
        await waitForSave();
        expect(saveConfig).toHaveBeenLastCalledWith(
            { widgets: expect.objectContaining({ a: { ...SAVED_A, x: 3 } }) });

        grid.column = 1;
        await update({ viewConfig: { widgets: { a: { ...moved, h: 9 } } } });
        expect(grid.update).not.toHaveBeenCalled();
    });

    it("takes a removed note off the grid, and gives the grid up with the view", async () => {
        const { container, grid, update } = await openDashboard(twoNotes());
        const removed = itemOf(container, "a");

        await update({ noteIds: [ "b" ] });
        expect(grid.removeWidget).toHaveBeenCalledExactlyOnceWith(removed, false, false);
        expect(grid.engine.nodes.map(({ id }) => id)).toEqual([ "b" ]);
        // `b` is still the widget it was.
        expect(grid.makeWidget).toHaveBeenCalledTimes(2);

        expect(grid.destroy).not.toHaveBeenCalled();
        act(() => render(null, container));
        expect(grid.destroy).toHaveBeenCalledExactlyOnceWith(false);
    });

    it("shows the notes asked for last when the earlier ones load after them", async () => {
        const note = twoNotes();
        const { container, update } = await openDashboard(note);
        let release: () => void = () => {};
        vi.spyOn(froca, "getNotes").mockImplementationOnce(async () => {
            await new Promise<void>((resolve) => release = resolve);
            return [ froca.notes.a ];
        });

        await update({ noteIds: [ "a" ] });
        await update({ noteIds: [ "b" ] });
        expect(itemOf(container, "a")).toBeNull();
        await act(async () => {
            release();
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(itemOf(container, "a")).toBeNull();
        expect(itemOf(container, "b")).not.toBeNull();
    });

    it("locks the widgets while the dashboard is narrow or read-only", async () => {
        const { container, grid } = await openDashboard(buildNote({ title: "Empty" }));
        expect(grid.options.staticGrid).toBe(false);
        resize(767);
        expect(grid.setStatic).toHaveBeenLastCalledWith(true);
        // The hint stays, without the tiles that show a grid of several columns.
        expect(container.querySelector(".dashboard-empty-hint")).not.toBeNull();
        expect(container.querySelector(".dashboard-ghost-grid")).toBeNull();
        resize(768);
        expect(grid.setStatic).toHaveBeenLastCalledWith(false);
        expect(container.querySelector(".dashboard-ghost-grid")).not.toBeNull();

        const readOnly = await openDashboard(buildNote({ title: "Locked", "#readOnly": "" }));
        expect(readOnly.grid.options.staticGrid).toBe(true);
    });
});

describe("dropping notes from the tree", () => {
    it("clones the notes that are not widgets yet, the first under the pointer", async () => {
        const clone = vi.spyOn(branches, "cloneNoteToParentNote").mockResolvedValue(undefined);
        buildNote({ id: "c", title: "C" });
        buildNote({ id: "d", title: "D" });
        const note = twoNotes();
        const { container, grid, update } = await openDashboard(note);
        resize(1200);

        await dropFromTree(container, [ "a", "c", "d" ]);
        await vi.waitFor(() =>
            expect(clone.mock.calls).toEqual([ [ "c", note.noteId ], [ "d", note.noteId ] ]));

        grid.makeWidget.mockClear();
        await update({ noteIds: [ "a", "b", "c", "d" ] });
        // 100 pixels a column and 80 a row.
        expect(grid.makeWidget.mock.calls.map(([ , options ]) => options)).toEqual([
            { id: "c", x: 2, y: 2, w: 4, h: 3, autoPosition: false },
            { id: "d", w: 4, h: 3, autoPosition: true }
        ]);

        // The cell is used up: added back later, the note goes where the layout puts it.
        await update({ noteIds: [ "a", "b", "d" ] });
        grid.makeWidget.mockClear();
        await update({ noteIds: [ "a", "b", "c", "d" ] });
        expect(grid.makeWidget.mock.calls.map(([ , options ]) => options)).toEqual([
            { id: "c", w: 4, h: 3, autoPosition: true }
        ]);
    });
});

describe("dropping an archived note", () => {
    it("says that the dashboard hides it, unless it was there already", async () => {
        vi.spyOn(branches, "cloneNoteToParentNote").mockResolvedValue(undefined);
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        buildNote({ id: "archived", title: "Archived", "#archived": "" });
        buildNote({ id: "c", title: "C" });
        const { container } = await openDashboard(twoNotes());
        await dropFromTree(container, [ "a", "c" ]);
        expect(showMessage).not.toHaveBeenCalled();
        await dropFromTree(container, [ "archived" ]);
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledExactlyOnceWith(
            "book.archived_notes_hidden", 5000, "bx bx-archive"));
    });
});

describe("the menu of a widget", () => {
    async function openMenu(note: FNote, noteId: string) {
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        vi.spyOn(linkContextMenu, "getItems").mockReturnValue([]);
        const { container } = await openDashboard(note);
        await act(async () => {
            itemOf(container, noteId)
                ?.querySelector<HTMLButtonElement>("button.note-book-item-menu")?.click();
        });
        expect(show).toHaveBeenCalledTimes(1);
        const { items } = show.mock.calls[0][0];
        return (icon: string) => {
            const item = items.find((item) => item && "uiIcon" in item && item.uiIcon === icon);
            return item && "handler" in item ? item.handler as unknown as () => void : undefined;
        };
    }

    it("removes the widget, and renders a web view again", async () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const note = buildNote({
            title: "Dashboard", children: [ { id: "web", title: "Web", type: "webView" } ]
        });
        const handlerOf = await openMenu(note, "web");

        expect(contentMounted).toHaveBeenCalledTimes(1);
        await act(async () => handlerOf("bx bx-refresh")?.());
        expect(contentMounted).toHaveBeenCalledTimes(2);

        handlerOf("bx bx-trash")?.();
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ `${note.noteId}_web` ], false, false);
    });

    it("does not open for a widget whose branch froca does not hold yet", async () => {
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        vi.spyOn(linkContextMenu, "getItems").mockReturnValue([]);
        const note = twoNotes();
        delete froca.notes.a.parentToBranch[note.noteId];
        const { container } = await openDashboard(note);
        const press = (noteId: string) => act(async () => itemOf(container, noteId)
            ?.querySelector<HTMLButtonElement>("button.note-book-item-menu")?.click());

        await press("a");
        expect(show).not.toHaveBeenCalled();
        await press("b");
        expect(show).toHaveBeenCalledTimes(1);
    });

    it("offers no refresh for a text note, and no removal on a read-only dashboard", async () => {
        const text = await openMenu(twoNotes(), "a");
        expect(text("bx bx-refresh")).toBeUndefined();
        expect(text("bx bx-trash")).toBeDefined();

        vi.restoreAllMocks();
        document.body.innerHTML = "";
        const locked = await openMenu(buildNote({
            title: "Locked", "#readOnly": "",
            children: [ { id: "web", title: "Web", type: "webView" } ]
        }), "web");
        expect(locked("bx bx-refresh")).toBeDefined();
        expect(locked("bx bx-trash")).toBeUndefined();
    });
});
