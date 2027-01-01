import { render } from "preact";
import { act } from "preact/test-utils";
import type {
    CellComponent, EventCallBackMethods, RowComponent, Tabulator
} from "tabulator-tables";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import type Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import { setAttribute, setLabel, setLabelValues, setRelationValues } from "../../../services/attributes";
import branches from "../../../services/branches";
import froca from "../../../services/froca";
import noteCreate from "../../../services/note_create";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import type AttributeDetailWidget from "../../attribute_widgets/attribute_detail";
import { ParentComponent } from "../../react/react_utils";
import useRowTableEditing from "./row_editing";

vi.mock("../../../services/attributes", () => ({
    setAttribute: vi.fn(),
    setLabel: vi.fn(),
    setLabelValues: vi.fn(),
    setRelationValues: vi.fn()
}));

describe("useRowTableEditing", () => {
    let container: HTMLElement;
    let events: Partial<EventCallBackMethods> | undefined;
    let note: FNote;
    let collection: FNote;
    let table: Tabulator | null;
    let commands: Record<string, (data: unknown) => void>;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        vi.spyOn(server, "put").mockResolvedValue(undefined);
        container = document.createElement("div");
        document.body.appendChild(container);
        note = buildNote({ title: "Task" });
        collection = buildNote({ title: "Collection" });
        table = null;
        mount();
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.useRealTimers();
    });

    function Probe() {
        events = useRowTableEditing(
            { get current() { return table; } },
            {} as AttributeDetailWidget,
            collection
        );
        return null;
    }

    function mount() {
        const parent = {
            componentId: "table-cid",
            registerHandler: () => {},
            removeHandler: () => {}
        } as unknown as Component;
        commands = parent as unknown as typeof commands;
        act(() => render(
            <ParentComponent.Provider value={parent}>
                <Probe />
            </ParentComponent.Provider>,
            container
        ));
    }

    /** Commits a cell as Tabulator does when the editor hands its value over. */
    async function editCell(field: string, value: unknown) {
        const cell = {
            getRow: () => ({ getData: () => ({ noteId: note.noteId }) }),
            getField: () => field,
            getValue: () => value
        } as unknown as CellComponent;
        await act(async () => { await events?.cellEdited?.(cell); });
    }

    // Every write carries the table's own component id, so that the reload it comes back as is
    // filtered out of useData rather than rebuilding the rows under the next cell's editor.
    it("stamps a title edit with the table's component id", async () => {
        await editCell("title", "Renamed");
        expect(server.put).toHaveBeenCalledWith(`notes/${note.noteId}/title`, { title: "Renamed" }, "table-cid");
    });

    it("stamps a label edit with the table's component id, normalising non-string values", async () => {
        await editCell("labels.status", "Done");
        expect(setLabel).toHaveBeenLastCalledWith(note.noteId, "status", "Done", false, "table-cid");

        await editCell("labels.done", true);
        expect(setLabel).toHaveBeenLastCalledWith(note.noteId, "done", "true", false, "table-cid");

        await editCell("labels.count", 3);
        expect(setLabel).toHaveBeenLastCalledWith(note.noteId, "count", "3", false, "table-cid");

        await editCell("labels.tag", [ "one", "two" ]);
        expect(setLabelValues).toHaveBeenCalledWith(note, "tag", [ "one", "two" ], "table-cid");
    });

    it("stamps a relation edit with the table's component id", async () => {
        await editCell("relations.owner", "targetNoteId");
        expect(setAttribute).toHaveBeenCalledWith(note, "relation", "owner", "targetNoteId", "table-cid");

        await editCell("relations.tags", [ "a", "b" ]);
        expect(setRelationValues).toHaveBeenCalledWith(note, "tags", [ "a", "b" ], "table-cid");
    });

    it("writes nothing for a missing note, nor for a column that is no attribute", async () => {
        vi.spyOn(froca, "getNote").mockResolvedValue(null);
        await editCell("labels.tag", [ "one" ]);
        await editCell("relations.owner", "targetNoteId");
        await editCell("dateCreated", "2026-01-01");
        const writes = [ setLabel, setLabelValues, setAttribute, setRelationValues, server.put ];
        for (const write of writes) {
            expect(write).not.toHaveBeenCalled();
        }
        await editCell("labels.done", false);
        expect(setLabel).toHaveBeenCalledExactlyOnceWith(
            note.noteId, "done", "false", false, "table-cid");
    });

    it("moves the branch of a dragged row after the one above it, or before the first", () => {
        const moveAfter = vi.spyOn(branches, "moveAfterBranch").mockResolvedValue(true);
        const moveBefore = vi.spyOn(branches, "moveBeforeBranch").mockResolvedValue(true);
        const row = (branchId: string, neighbours: { prev?: string; next?: string } = {}) => {
            const neighbour = (id?: string) => (id ? row(id) : false);
            return {
                getData: () => ({ branchId }),
                getPrevRow: () => neighbour(neighbours.prev),
                getNextRow: () => neighbour(neighbours.next)
            } as unknown as RowComponent;
        };

        events?.rowMoved?.(row("moved", { prev: "above", next: "below" }));
        expect(moveAfter).toHaveBeenCalledExactlyOnceWith([ "moved" ], "above");
        expect(moveBefore).not.toHaveBeenCalled();

        events?.rowMoved?.(row("moved", { next: "below" }));
        expect(moveBefore).toHaveBeenCalledExactlyOnceWith([ "moved" ], "below");

        events?.rowMoved?.(row("only"));
        expect(moveAfter).toHaveBeenCalledTimes(1);
        expect(moveBefore).toHaveBeenCalledTimes(1);
    });

    describe("a new row", () => {
        interface FakeRow {
            edit: Mock;
            treeExpand: Mock;
            scrollTo: Mock;
            parent?: FakeRow;
            getIndex(): string;
            getTreeChildren(): FakeRow[];
            getTreeParent(): FakeRow | false;
            getCell(field: string): { edit(): void };
        }

        /** A row of the table, whose title cell records being opened for editing. */
        function tableRow(branchId: string, children: FakeRow[] = []) {
            const row: FakeRow = {
                edit: vi.fn(),
                treeExpand: vi.fn(),
                scrollTo: vi.fn(() => Promise.resolve()),
                getIndex: () => branchId,
                getTreeChildren: () => children,
                getTreeParent: () => row.parent ?? false,
                getCell: (field: string) => ({ edit: () => row.edit(field) })
            };
            for (const child of children) {
                child.parent = row;
            }
            return row;
        }

        function showTable(rows: ReturnType<typeof tableRow>[], dataTree: boolean) {
            table = { getRows: () => rows, options: { dataTree } } as unknown as Tabulator;
        }

        /** Runs the command, which looks for the row 100 ms after the note is created. */
        async function addRow(branchId: string | undefined, data: object = {}) {
            vi.useFakeTimers();
            const createNote = vi.spyOn(noteCreate, "createNote").mockResolvedValue(
                { note: null, branch: branchId ? { branchId } : undefined } as never);
            commands.addNewRowCommand(data);
            await vi.advanceTimersByTimeAsync(100);
            return createNote;
        }

        it("is created without opening it, in the collection or where the menu asks", async () => {
            const createNote = await addRow(undefined);
            expect(createNote).toHaveBeenLastCalledWith(
                collection.noteId, { activate: false, isProtected: false });

            await addRow(undefined, {
                parentNotePath: "root/other", customOpts: { target: "after", targetBranchId: "b1" }
            });
            expect(createNote).toHaveBeenLastCalledWith("root/other", {
                activate: false, isProtected: false, target: "after", targetBranchId: "b1"
            });
        });

        it("has its title edited, in a parent that is expanded first", async () => {
            const child = tableRow("child");
            const parent = tableRow("parent", [ child ]);
            const other = tableRow("other");
            showTable([ other, parent ], true);

            await addRow("child");
            expect(parent.treeExpand).toHaveBeenCalledTimes(1);
            expect(child.edit).toHaveBeenCalledExactlyOnceWith("title");

            await addRow("other");
            expect(other.edit).toHaveBeenCalledExactlyOnceWith("title");
            expect(other.treeExpand).not.toHaveBeenCalled();
            expect(parent.edit).not.toHaveBeenCalled();
        });

        it("leaves the button, then scrolls to the row and edits its title once it is there", async () => {
            const button = document.createElement("button");
            document.body.appendChild(button);
            button.focus();
            const row = tableRow("late");
            let scrolled = () => {};
            row.scrollTo.mockReturnValue(new Promise<void>((resolve) => { scrolled = resolve; }));
            showTable([], false);

            // The row shows up a few rebuilds later, as in a long table.
            await addRow("late");
            expect(document.activeElement).not.toBe(button);
            await vi.advanceTimersByTimeAsync(400);
            expect(row.edit).not.toHaveBeenCalled();

            // Its title cell exists only once the row is scrolled to.
            showTable([ row ], false);
            await vi.advanceTimersByTimeAsync(100);
            expect(row.scrollTo).toHaveBeenCalledExactlyOnceWith("nearest", false);
            expect(row.edit).not.toHaveBeenCalled();
            scrolled();
            await vi.advanceTimersByTimeAsync(0);
            expect(row.edit).toHaveBeenCalledExactlyOnceWith("title");
            button.remove();
        });

        it("edits nothing once the table is closed before the row is looked for", async () => {
            vi.useFakeTimers();
            const row = tableRow("late");
            showTable([ row ], false);
            const openTable = table;
            vi.spyOn(noteCreate, "createNote").mockResolvedValue(
                { note: null, branch: { branchId: "late" } } as never);

            commands.addNewRowCommand({});
            table = null;
            await vi.advanceTimersByTimeAsync(100);
            expect(row.edit).not.toHaveBeenCalled();

            commands.addNewRowCommand({});
            table = openTable;
            await vi.advanceTimersByTimeAsync(100);
            expect(row.edit).toHaveBeenCalledTimes(1);
        });

        it("leaves the table alone where it shows no such row", async () => {
            const row = tableRow("shown");
            showTable([ row ], false);
            await addRow("filteredOut");
            await addRow(undefined);
            expect(row.edit).not.toHaveBeenCalled();
            await addRow("shown");
            expect(row.edit).toHaveBeenCalledTimes(1);
        });
    });
});
