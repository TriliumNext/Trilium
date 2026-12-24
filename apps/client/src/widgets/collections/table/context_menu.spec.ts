import type { ColumnComponent, RowComponent, Tabulator } from "tabulator-tables";
import { beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type Component from "../../../components/component";
import contextMenu, { type MenuCommandItem, type MenuItem } from "../../../menus/context_menu";
import NoteColorPicker from "../../../menus/custom-items/NoteColorPicker";
import link_context_menu from "../../../menus/link_context_menu";
import branches from "../../../services/branches";
import { buildNote } from "../../../test/easy-froca";
import { useContextMenu } from "./context_menu";

vi.mock("../../../components/app_context", () => ({ default: {} }));
vi.mock("../../../menus/custom-items/NoteColorPicker", () => ({ default: vi.fn(() => null) }));
vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: { title?: string }) => (options?.title === undefined ? key : `${key} ${options.title}`),
    translationsInitializedPromise: Promise.resolve()
}));

describe("context menus of the table", () => {
    const triggerCommand = vi.fn();
    const parentComponent = { triggerCommand } as unknown as Component;
    const parentNote = buildNote({ id: "collection", title: "Collection", children: [ { id: "row1", title: "Row" } ] });
    const [ branch ] = parentNote.getChildBranches();
    let show: MockInstance<typeof contextMenu.show>;
    let handleLink: ReturnType<typeof vi.spyOn>;
    let sorters: { field: string; dir: string }[];
    let columns: ColumnComponent[];
    let tabulator: Tabulator;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        vi.spyOn(link_context_menu, "getItems").mockReturnValue([ { title: "open", command: "openNoteInNewTab" } ]);
        handleLink = vi.spyOn(link_context_menu, "handleLinkContextMenuItem").mockReturnValue(true);
        sorters = [];
        columns = [ column("Title", "title"), column("<b>Due", "labels.due", false) ];
        const element = document.createElement("div");
        element.innerHTML = `<div class="tabulator-header-contents"></div>`;
        tabulator = {
            element,
            options: { dataTree: false },
            getSorters: () => sorters,
            getColumns: () => columns,
            setSort: vi.fn(),
            clearSort: vi.fn()
        } as unknown as Tabulator;
    });

    function column(title: string, field: string | undefined, visible = true, frozen = false) {
        return {
            getDefinition: () => ({ title, field, frozen }),
            isVisible: () => visible,
            hide: vi.fn(),
            toggle: vi.fn()
        } as unknown as ColumnComponent;
    }

    function row(treeParentId?: string) {
        const data = { noteId: "row1", branchId: branch.branchId };
        return {
            getData: () => data,
            getTreeParent: () => (treeParentId ? { getData: () => ({ noteId: treeParentId }) } : false)
        } as unknown as RowComponent;
    }

    function events(isReadOnly = false) {
        return useContextMenu(parentNote, parentComponent, { current: tabulator }, isReadOnly);
    }

    function openColumnMenu(target: ColumnComponent, isReadOnly = false) {
        const e = new MouseEvent("contextmenu", { cancelable: true });
        events(isReadOnly).headerContext?.(e, target);
        expect(e.defaultPrevented).toBe(true);
    }

    function openRowMenu(target: RowComponent, isReadOnly = false) {
        const e = new MouseEvent("contextmenu", { cancelable: true });
        events(isReadOnly).rowContext?.(e, target);
        expect(e.defaultPrevented).toBe(true);
        return e;
    }

    const flatten = (items: MenuItem<unknown>[]): MenuCommandItem<unknown>[] => items.flatMap((item) =>
        ("title" in item && !("kind" in item) ? [ item, ...flatten(item.items ?? []) ] : []));
    const shownItems = () => (show.mock.lastCall?.[0].items ?? []) as MenuItem<unknown>[];
    const titles = () => flatten(shownItems()).map((item) => item.title);

    function item(title: string, index = 0) {
        const found = flatten(shownItems()).filter((candidate) => candidate.title === title)[index];
        if (!found) throw new Error(`no menu item ${title}`);
        return found;
    }

    function press(title: string, index = 0) {
        const pressed = item(title, index);
        return pressed.handler?.(pressed, {} as never);
    }

    it("has no menus without a table or a parent component", () => {
        expect(useContextMenu(parentNote, null, { current: tabulator })).toEqual({});
        expect(useContextMenu(parentNote, parentComponent, { current: null }).rowContext?.({} as UIEvent, row()))
            .toBeNull();
        expect(show).not.toHaveBeenCalled();
    });

    it("sorts by the column, marks its direction and clears the sorting", () => {
        openColumnMenu(columns[0]);
        expect(item("table_view.sort-column-by Title").enabled).toBe(true);
        expect(item("table_view.sort-column-clear").enabled).toBe(false);
        press("table_view.sort-column-ascending");
        expect(tabulator.setSort).toHaveBeenLastCalledWith([ { column: "title", dir: "asc" } ]);
        press("table_view.sort-column-descending");
        expect(tabulator.setSort).toHaveBeenLastCalledWith([ { column: "title", dir: "desc" } ]);

        sorters = [ { field: "title", dir: "desc" } ];
        openColumnMenu(columns[0]);
        expect(item("table_view.sort-column-ascending").checked).toBe(false);
        expect(item("table_view.sort-column-descending").checked).toBe(true);
        expect(item("table_view.sort-column-clear").enabled).toBe(true);
        press("table_view.sort-column-clear");
        expect(tabulator.clearSort).toHaveBeenCalledOnce();

        openColumnMenu(column("#", undefined));
        expect(item("table_view.sort-column-by #").enabled).toBe(false);
    });

    it("hides a column and toggles any of them, with their titles escaped", () => {
        openColumnMenu(columns[1]);
        press("table_view.hide-column &lt;b&gt;Due");
        expect(columns[1].hide).toHaveBeenCalledOnce();

        expect(item("Title").checked).toBe(true);
        expect(item("&lt;b&gt;Due").checked).toBe(false);
        press("Title");
        expect(columns[0].toggle).toHaveBeenCalledOnce();
        expect(columns[1].toggle).not.toHaveBeenCalled();
    });

    it("adds columns next to the clicked one, and edits or deletes only those of the user", () => {
        const [ title, due ] = columns;
        openColumnMenu(title);
        expect(item("table_view.edit-column").enabled).toBe(false);
        expect(item("table_view.delete-column").enabled).toBe(false);

        openColumnMenu(due);
        expect(item("table_view.edit-column").enabled).toBe(true);
        expect(item("table_view.delete-column").enabled).toBe(true);
        press("table_view.add-column-to-the-left");
        press("table_view.new-column-label");
        press("table_view.add-column-to-the-right");
        press("table_view.new-column-relation", 1);
        press("table_view.edit-column");
        press("table_view.delete-column");
        expect(triggerCommand.mock.calls).toEqual([
            [ "addNewTableColumn", { referenceColumn: due } ],
            [ "addNewTableColumn", { referenceColumn: due, type: "label", direction: "before" } ],
            [ "addNewTableColumn", { referenceColumn: due, direction: "after" } ],
            [ "addNewTableColumn", { referenceColumn: due, type: "relation", direction: "after" } ],
            [ "addNewTableColumn", { referenceColumn: due, columnToEdit: due } ],
            [ "deleteTableColumn", { columnToDelete: due } ]
        ]);

        openColumnMenu(column("Number", "relations.next", true, true));
        expect(item("table_view.add-column-to-the-left").enabled).toBe(false);
        expect(item("table_view.edit-column").enabled).toBe(true);
    });

    it("toggles and adds columns from the empty part of the header", () => {
        const openHeaderMenu = (isReadOnly: boolean) => {
            tabulator.element.innerHTML = `<div class="tabulator-header-contents"></div>`;
            events(isReadOnly).renderComplete?.();
            const e = new MouseEvent("contextmenu", { cancelable: true });
            tabulator.element.querySelector(".tabulator-header-contents")?.dispatchEvent(e);
            expect(e.defaultPrevented).toBe(true);
        };

        openHeaderMenu(false);
        expect(titles()).toEqual([
            "table_view.show-hide-columns", "Title", "&lt;b&gt;Due",
            "table_view.new-column", "table_view.new-column-label", "table_view.new-column-relation"
        ]);
        press("table_view.new-column-label");
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "addNewTableColumn", { referenceColumn: undefined, type: "label", direction: undefined });

        openHeaderMenu(true);
        expect(titles()).toEqual([ "table_view.show-hide-columns", "Title", "&lt;b&gt;Due" ]);
    });

    it("inserts rows around the clicked one, unless the table is sorted", async () => {
        openRowMenu(row());
        press("table_view.row-insert-above");
        press("table_view.row-insert-below");
        await press("table_view.row-insert-child");
        const insertion = (parentNotePath: string, target: string) =>
            [ "addNewRow", { parentNotePath, customOpts: { target, targetBranchId: branch.branchId } } ];
        expect(triggerCommand.mock.calls).toEqual([
            insertion("collection", "before"), insertion("collection", "after"), insertion("row1", "after")
        ]);

        sorters = [ { field: "title", dir: "asc" } ];
        openRowMenu(row());
        expect(item("table_view.row-insert-above").enabled).toBe(false);
        expect(item("table_view.row-insert-below").enabled).toBe(false);
    });

    it("inserts beside a nested row under the note of its parent row", () => {
        tabulator.options.dataTree = true;
        for (const [ treeParentId, expected ] of [ [ "nestedIn", "nestedIn" ], [ undefined, "collection" ] ]) {
            openRowMenu(row(treeParentId));
            press("table_view.row-insert-above");
            expect(triggerCommand).toHaveBeenLastCalledWith(
                "addNewRow", expect.objectContaining({ parentNotePath: expected }));
        }
    });

    it("opens, colors and deletes the note of the row", () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const e = openRowMenu(row());
        press("table_context_menu.delete_row");
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ branch.branchId ], false, false);

        for (const menuItem of shownItems()) {
            if ("kind" in menuItem && menuItem.kind === "custom") menuItem.componentFn();
        }
        expect(NoteColorPicker).toHaveBeenCalledExactlyOnceWith({ note: "row1" });

        show.mock.lastCall?.[0].selectMenuItemHandler({ title: "open", command: "openNoteInNewTab" }, {} as never);
        expect(handleLink).toHaveBeenCalledExactlyOnceWith("openNoteInNewTab", e, "row1");
    });

    it("offers nothing that changes a read-only table", () => {
        openRowMenu(row(), true);
        expect(titles()).toEqual([ "open" ]);

        openColumnMenu(columns[1], true);
        expect(titles()).toContain("table_view.show-hide-columns");
        for (const title of titles()) {
            expect(title).not.toMatch(/add-column|new-column|edit-column|delete-column/);
        }
    });
});
