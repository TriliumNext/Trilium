import { render } from "preact";
import { act } from "preact/test-utils";
import { EditModule, MoveRowsModule, type RowComponent } from "tabulator-tables";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { NoteContextContext, ParentComponent } from "../../react/react_utils";
import type { TableConfig } from "./data";
import type TableEditing from "./editing";
import type { TableData } from "./rows";
import type { TableProps } from "./tabulator";

type TabulatorProps = TableProps<TableData> & { persistence?: boolean };

/** What the grid and the editing part were last rendered with. */
const rendered = vi.hoisted(() => ({
    table: undefined as unknown,
    editing: undefined as unknown
}));

// The grid needs a real layout. It reports itself built with one frozen column of 48 pixels.
vi.mock("./tabulator", async () => {
    const { h } = await import("preact");
    const { useLayoutEffect, useRef } = await import("preact/hooks");
    return {
        default: (props: TabulatorProps) => {
            const ref = useRef<HTMLDivElement>(null);
            rendered.table = props;
            useLayoutEffect(() => {
                if (props.tabulatorRef) {
                    Object.assign(props.tabulatorRef, { current: {
                        element: ref.current,
                        getColumns: () => [ { getWidth: () => 48 } ]
                    } });
                }
                props.onReady?.();
            }, []);
            return h("div", { ref, className: "fake-table" },
                h("div", { className: "tabulator-tableholder" }));
        }
    };
});
vi.mock("./editing", () => ({
    default: (props: unknown) => {
        rendered.editing = props;
        return null;
    }
}));
vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<object>(),
    t: (key: string) => key
}));

import TableView from "./index";

describe("TableView", () => {
    beforeAll(() => preloadDropdownPopups());

    beforeEach(() => {
        rendered.table = undefined;
        rendered.editing = undefined;
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("adds and edits rows in an editable table, with a new row button under them", async () => {
        const { container, parent } = await renderTable(flatCollection());
        expect(container.querySelector(
            ".tabulator-tableholder .table-new-row-strip .table-new-row")).not.toBeNull();
        expect(container.querySelector<HTMLElement>(".table-new-row-strip")?.style
            .getPropertyValue("--row-handle-column-width")).toBe("48px");
        expect(clickAddButtons(container, parent))
            .toEqual([ "addNewRow", "addNewTableColumn", "addNewRow" ]);

        const table = tableProps();
        expect(table.modules).toEqual(expect.arrayContaining([ EditModule, MoveRowsModule ]));
        expect(table.movableRows).toBe(true);
        expect(table.data?.map((row) => row.title)).toEqual([ "One", "Two" ]);

        const cellEdited = vi.fn();
        await act(async () => editingProps().setEvents({ cellEdited, rowMoved: vi.fn() }));
        expect(tableProps().events?.cellEdited).toBe(cellEdited);
    });

    it("offers no way to change a read-only table", async () => {
        const { container, parent } = await renderTable(flatCollection(), { isReadOnly: true });

        expect(clickAddButtons(container, parent)).toEqual([]);
        expect(rendered.editing).toBeUndefined();
        const table = tableProps();
        expect(table.modules).not.toContain(EditModule);
        expect(table.modules).not.toContain(MoveRowsModule);
        expect(table.movableRows).toBe(false);
        expect(table.data).toHaveLength(2);
        // Only the menus of the rows and columns remain.
        expect(Object.keys(table.events ?? {})).not.toContain("cellEdited");
    });

    it("builds the grid again when its note becomes editable, with the modules for it", async () => {
        const { container, setReadOnly } = await renderTable(
            flatCollection(), { isReadOnly: true });
        const grid = container.querySelector(".fake-table");
        expect(grid).not.toBeNull();
        await setReadOnly(true);
        expect(container.querySelector(".fake-table")).toBe(grid);
        await setReadOnly(false);
        expect(container.querySelector(".fake-table")).not.toBeNull();
        expect(container.querySelector(".fake-table")).not.toBe(grid);
        expect(tableProps().modules).toContain(EditModule);
    });

    it("edits the results of a search without adding rows to it", async () => {
        const search = buildNote({
            title: "Search", type: "search", children: [ { title: "Hit" } ]
        });
        const { container, parent } = await renderTable(search);
        expect(clickAddButtons(container, parent)).toEqual([]);
        expect(rendered.editing).toBeDefined();
        expect(tableProps().movableRows).toBe(false);
    });

    it("shows a collection with nested notes as a tree, and a flat one as rows", async () => {
        await renderTable(flatCollection());
        expect(tableProps().dataTree).toBeUndefined();

        await renderTable(buildNote({ title: "Nested", children: [
            { title: "Parent", children: [ { title: "Child" } ] }
        ] }));
        expect(tableProps()).toMatchObject({
            dataTree: true, dataTreeStartExpanded: true, dataTreeElementColumn: "title"
        });
    });

    it("marks the rows of archived notes only", async () => {
        await renderTable(flatCollection());
        const { rowFormatter } = tableProps();
        const element = document.createElement("div");
        const format = (isArchived: boolean) => rowFormatter?.({
            getData: () => ({ isArchived }), getElement: () => element
        } as unknown as RowComponent);

        format(true);
        expect(element.classList.contains("archived")).toBe(true);
        format(false);
        expect(element.classList.contains("archived")).toBe(false);
    });

    it("reads the saved layout, and saves a changed one after a delay or when closed", async () => {
        const saveConfig = vi.fn();
        const columns = [ { title: "Title", field: "title", width: 200 } ];
        const { unmount } = await renderTable(
            flatCollection(), { viewConfig: { tableData: { columns } }, saveConfig });
        const { persistenceReaderFunc, persistenceWriterFunc } = tableProps();
        if (typeof persistenceReaderFunc !== "function"
                || typeof persistenceWriterFunc !== "function") {
            throw new Error("expected the table to persist its layout");
        }
        expect(persistenceReaderFunc("id", "columns")).toEqual(columns);

        vi.useFakeTimers();
        const resized = [ { title: "Title", field: "title", width: 320 } ];
        persistenceWriterFunc("id", "columns", resized);
        await vi.advanceTimersByTimeAsync(4_000);
        expect(saveConfig).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith({ tableData: { columns: resized } });
        expect(persistenceReaderFunc("id", "columns")).toEqual(resized);

        persistenceWriterFunc("id", "sort", []);
        unmount();
        await vi.advanceTimersByTimeAsync(0);
        expect(saveConfig).toHaveBeenCalledTimes(2);
        expect(saveConfig).toHaveBeenLastCalledWith({ tableData: { columns: resized, sort: [] } });
    });

    it("starts a layout for a table that has none saved", async () => {
        const saveConfig = vi.fn();
        const { unmount } = await renderTable(flatCollection(), { saveConfig });
        const { persistenceReaderFunc, persistenceWriterFunc } = tableProps();
        if (typeof persistenceReaderFunc !== "function"
                || typeof persistenceWriterFunc !== "function") {
            throw new Error("expected the table to persist its layout");
        }
        expect(persistenceReaderFunc("id", "sort")).toBeUndefined();
        persistenceWriterFunc("id", "sort", [ { column: "title", dir: "asc" } ]);
        unmount();
        await vi.waitFor(() => expect(saveConfig).toHaveBeenCalledExactlyOnceWith(
            { tableData: { sort: [ { column: "title", dir: "asc" } ] } }));
    });

    it("opens the properties of the table on the event for its own note context", async () => {
        const dialog = () => document.querySelector(".table-properties-dialog");
        const { parent, noteContext } = await renderTable(flatCollection());
        await act(async () => {
            await parent.handleEvent("showCollectionProperties", { ntxId: "another" });
        });
        expect(dialog()).toBeNull();
        await act(async () => {
            await parent.handleEvent("showCollectionProperties", { ntxId: noteContext.ntxId });
        });
        expect(dialog()).not.toBeNull();
    });

    it("keeps the properties of a read-only table closed", async () => {
        const { parent, noteContext } = await renderTable(flatCollection(), { isReadOnly: true });
        await act(async () => {
            await parent.handleEvent("showCollectionProperties", { ntxId: noteContext.ntxId });
        });
        expect(document.querySelector(".table-properties-dialog")).toBeNull();
    });
});

function flatCollection() {
    return buildNote({
        title: "Collection", type: "book", children: [ { title: "One" }, { title: "Two" } ]
    });
}

function tableProps() {
    if (!rendered.table) throw new Error("expected a table");
    return rendered.table as TabulatorProps;
}

function editingProps() {
    if (!rendered.editing) throw new Error("expected the table to be editable");
    return rendered.editing as Parameters<typeof TableEditing>[0];
}

/** Presses every button that adds a row or a column, and returns the commands they trigger. */
function clickAddButtons(container: HTMLElement, parent: Component) {
    const trigger = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
    const buttons = [ ...container.querySelectorAll<HTMLElement>("button") ]
        .filter((button) => button.matches(".bx-plus, .bx-carousel, :has(.bx-plus, .bx-carousel)"));
    act(() => {
        for (const button of buttons) {
            button.click();
        }
    });
    return trigger.mock.calls.map(([ name ]) => name);
}

interface RenderOptions {
    isReadOnly?: boolean;
    viewConfig?: TableConfig;
    saveConfig?: (config: TableConfig) => void;
}

async function renderTable(
    note: FNote, { isReadOnly, viewConfig, saveConfig }: RenderOptions = {}
) {
    rendered.table = undefined;
    const parent = new Component();
    const noteContext = new NoteContext("tableContext");
    const noteIds = note.getChildNoteIds();
    let container: HTMLElement | undefined;
    const tree = (readOnly = isReadOnly) => (
        <ParentComponent.Provider value={parent}>
            <NoteContextContext.Provider value={noteContext}>
                <TableView
                    note={note}
                    notePath={note.noteId}
                    noteIds={noteIds}
                    highlightedTokens={null}
                    viewConfig={viewConfig}
                    saveConfig={saveConfig ?? noop}
                    media="screen"
                    onReady={noop}
                    isReadOnly={readOnly}
                />
            </NoteContextContext.Provider>
        </ParentComponent.Provider>
    );
    await act(async () => {
        container = renderInto(tree());
    });
    await vi.waitFor(() => expect(rendered.table).toBeDefined());
    // The editing part loads on its own.
    await act(async () => {});
    if (!container) throw new Error("the table was not rendered");
    const host = container;
    return {
        container: host, parent, noteContext,
        setReadOnly: (readOnly: boolean) => act(async () => render(tree(readOnly), host)),
        unmount: () => act(() => render(null, host))
    };
}

function noop() {}
