import { act } from "preact/test-utils";
import type { CellComponent, ColumnComponent, ColumnDefinition, RowComponent } from "tabulator-tables";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A relation's target is picked in an Algolia autocomplete bound to jQuery, which is not loaded
// here; the mock hands the test the props, `noteIdChanged` being what an editor's behaviour hangs off.
const autocomplete = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("../../react/NoteAutocomplete", async () => {
    const { h } = await import("preact");
    return {
        default: (props: Record<string, unknown>) => {
            autocomplete.current = props;
            return h("input", { className: "note-autocomplete-stub" });
        }
    };
});

const goToLinkExt = vi.hoisted(() => vi.fn());
vi.mock("../../../services/link", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/link")>(),
    goToLinkExt
}));

import appContext from "../../../components/app_context";
import froca from "../../../services/froca";
import options from "../../../services/options";
import { escapeHtml } from "../../../services/utils";
import { buildNote } from "../../../test/easy-froca";
import { formatLabelDate } from "../../attribute_widgets/label_value_display";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { type AttributeDefinitionInformation, buildColumnDefinitions, restoreExistingData, type ValuesEditorParams } from "./columns";

describe("restoreExistingData", () => {
    it("maintains important columns properties", () => {
        const newDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", editor: "input" },
            { field: "noteId", title: "Note ID", formatter: "color", visible: false }
        ];
        const oldDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", width: 300, visible: true },
            { field: "noteId", title: "Note ID", width: 200, visible: true }
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored[0].editor).toBe("input");
        expect(restored[1].formatter).toBe("color");
    });

    it("should restore existing column data", () => {
        const newDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", editor: "input" },
            { field: "noteId", title: "Note ID", visible: false }
        ];
        const oldDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", width: 300, visible: true },
            { field: "noteId", title: "Note ID", width: 200, visible: true }
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored[0].width).toBe(300);
        expect(restored[1].width).toBe(200);
    });

    it("restores order of columns", () => {
        const newDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", editor: "input" },
            { field: "noteId", title: "Note ID", visible: false }
        ];
        const oldDefs: ColumnDefinition[] = [
            { field: "noteId", title: "Note ID", width: 200, visible: true },
            { field: "title", title: "Title", width: 300, visible: true }
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored[0].field).toBe("noteId");
        expect(restored[1].field).toBe("title");
    });

    it("inserts new columns at given position", () => {
        const newDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", editor: "input" },
            { field: "noteId", title: "Note ID", visible: false },
            { field: "newColumn", title: "New Column", editor: "input" }
        ];
        const oldDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", width: 300, visible: true },
            { field: "noteId", title: "Note ID", width: 200, visible: true }
        ];
        const restored = restoreExistingData(newDefs, oldDefs, 0);
        expect(restored.length).toBe(3);
        expect(restored[0].field).toBe("newColumn");
        expect(restored[1].field).toBe("title");
        expect(restored[2].field).toBe("noteId");
    });

    it("inserts new columns at the end if no position is specified", () => {
        const newDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", editor: "input" },
            { field: "noteId", title: "Note ID", visible: false },
            { field: "newColumn", title: "New Column", editor: "input" }
        ];
        const oldDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", width: 300, visible: true },
            { field: "noteId", title: "Note ID", width: 200, visible: true }
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored.length).toBe(3);
        expect(restored[0].field).toBe("title");
        expect(restored[1].field).toBe("noteId");
        expect(restored[2].field).toBe("newColumn");
    });

    it("supports a rename", () => {
        const newDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", editor: "input" },
            { field: "noteId", title: "Note ID", visible: false },
            { field: "newColumn", title: "New Column", editor: "input" }
        ];
        const oldDefs: ColumnDefinition[] = [
            { field: "title", title: "Title", width: 300, visible: true },
            { field: "noteId", title: "Note ID", width: 200, visible: true },
            { field: "oldColumn", title: "New Column", editor: "input" }
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored.length).toBe(3);
    });

    it("doesn't alter the existing order", () => {
        const newDefs: ColumnDefinition[] = [
            { title: "#", headerSort: false, hozAlign: "center", resizable: false, frozen: true, rowHandle: false },
            { field: "noteId", title: "Note ID", visible: false },
            { field: "title", title: "Title", editor: "input", width: 400 }
        ];
        const oldDefs: ColumnDefinition[] = [
            { title: "#", headerSort: false, hozAlign: "center", resizable: false, rowHandle: false },
            { field: "noteId", title: "Note ID", visible: false },
            { field: "title", title: "Title", editor: "input", width: 400 }
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored).toStrictEqual(newDefs);
    });

    it("allows hiding the row number column", () => {
        const newDefs: ColumnDefinition[] = [
            { title: "#", headerSort: false, hozAlign: "center", resizable: false, frozen: true, rowHandle: false },
        ];
        const oldDefs: ColumnDefinition[] = [
            { title: "#", headerSort: false, hozAlign: "center", resizable: false, rowHandle: false, visible: false },
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored[0].visible).toStrictEqual(false);
    });

    it("enforces size for non-resizable columns", () => {
        const newDefs: ColumnDefinition[] = [
            { title: "#", resizable: false, width: "100px" },
        ];
        const oldDefs: ColumnDefinition[] = [
            { title: "#", resizable: false, width: "120px" },
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored[0].width).toStrictEqual("100px");
    });

    it("enforces size for non-resizable columns persisted by Tabulator", () => {
        // Tabulator's persistence stores only `title`, `width` and `visible`, so a stored "#"
        // column carries no `resizable` flag. Restoring its width would pin the column to the
        // digit count the table had when it was last persisted.
        const newDefs: ColumnDefinition[] = [
            { title: "#", resizable: false, width: 80 }
        ];
        const oldDefs: ColumnDefinition[] = [
            { title: "#", width: 48, visible: true }
        ];
        const restored = restoreExistingData(newDefs, oldDefs);
        expect(restored[0].width).toStrictEqual(80);
    });
});

describe("buildColumnDefinitions — typed columns", () => {
    it("sets numbers and dates in equal-width digits, so that a column of them lines up", () => {
        const columns = buildColumnDefinitions({
            info: [
                { name: "date", type: "date" },
                { name: "datetime", type: "datetime" },
                { name: "time", type: "time" },
                { name: "number", type: "number" },
                { name: "text", type: "text" }
            ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        });
        const classOf = (name: string) => columns.find((column) => column.field === `labels.${name}`)?.cssClass;

        for (const name of [ "date", "datetime", "time", "number" ]) {
            expect(classOf(name)?.split(" ")).toContain("table-numeric-cell");
        }
        expect(classOf("text")).toBeUndefined();
    });

    it("right-aligns a number column, header included, so that its digits line up by place", () => {
        const columns = buildColumnDefinitions({
            info: [ { name: "number", type: "number" }, { name: "date", type: "date" } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        });
        const columnOf = (name: string) => columns.find((column) => column.field === `labels.${name}`);

        expect(columnOf("number")).toMatchObject({ hozAlign: "right", headerHozAlign: "right" });
        expect(columnOf("number")?.cssClass?.split(" ")).toContain("table-right-aligned-column");
        expect(columnOf("date")?.hozAlign).toBeUndefined();
        expect(columnOf("date")?.cssClass?.split(" ")).not.toContain("table-right-aligned-column");
    });

    it("centers the row number column's header over its numbers", () => {
        const [ rowNumberColumn ] = buildColumnDefinitions({
            info: [],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        });

        expect(rowNumberColumn).toMatchObject({ title: "#", hozAlign: "center", headerHozAlign: "center" });
    });

    it("shows and prints every column title as text", () => {
        const markup = "<img src=x onerror=alert(1)>";
        const columns = buildColumnDefinitions({
            info: [
                { name: "aliased", type: "text", title: markup },
                { name: "unnamed", type: "text", title: "" }
            ],
            movableRows: false,
            // Tabulator reads the stored title of any column back itself.
            existingColumnData: [ { field: "title", title: markup } ],
            rowNumberHint: 1
        });

        expect(columns.length).toBeGreaterThan(5);
        for (const { field, titleFormatter } of columns) {
            expect(titleFormatter, field).toBe("plaintext");
        }
        const column = (field: string) => columns.find((candidate) => candidate.field === field);
        expect(column("labels.aliased")?.titleHtmlOutput).toBe(escapeHtml(markup));
        expect(column("labels.unnamed")?.title).toBe("unnamed");
    });

    it("hands a url column's href through the scheme guard rather than linking the value as stored", () => {
        const column = buildColumnDefinitions({
            info: [ { name: "site", type: "url" } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).find((column) => column.field === "labels.site");

        // Tabulator's link formatter assigns whatever it is given straight to the anchor's href.
        const url = (column?.formatterParams as { url?: (cell: CellComponent) => string })?.url;
        if (typeof url !== "function") throw new Error("expected the href to be built by a callback");
        expect(url({ getValue: () => "javascript:alert(1)" } as CellComponent)).toBe("about:blank");
        expect(url({ getValue: () => "https://example.com" } as CellComponent)).toBe("https://example.com");
    });

    it("shows a single flag as a checkbox, ticked only when the flag is true", () => {
        const [ column ] = buildColumnDefinitions({
            info: [ { name: "done", type: "boolean" } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).filter((candidate) => candidate.field === "labels.done");

        const formatter = column?.formatter;
        if (typeof formatter !== "function") throw new Error("expected a formatter of its own");

        // The box toggles the cell itself, so the column opens no editor.
        expect(column?.editor).toBeUndefined();

        const checkboxOf = (value: unknown, { editable = true } = {}) => {
            const setValue = vi.fn();
            const definition = { ...column, title: "Done", ...(!editable && { editable: false }) };
            const cell = {
                getValue: () => value,
                setValue,
                getColumn: () => ({ getDefinition: () => definition }),
                // Tabulator registers modules on its shared class, so a read-only table built after
                // an editable one has the edit module as well.
                getTable: () => ({ modExists: () => true })
            } as unknown as CellComponent;
            const element = formatter(cell, {}, () => {}) as HTMLElement;
            // A checkbox fires `change` only while connected, as it is inside a rendered cell.
            document.body.append(element);
            const checkbox = element.querySelector<HTMLInputElement>("label.tn-checkbox > input[type=checkbox]");
            if (!checkbox) throw new Error("expected a checkbox in a tn-checkbox label");
            expect(element.querySelector(".tn-chip")).toBeNull();
            return { checkbox, setValue };
        };

        // A stored label holds the text "true", a value set from the box a real boolean.
        for (const set of [ "true", true ]) {
            expect(checkboxOf(set).checkbox.checked).toBe(true);
        }
        // A note without the label reads as false, as the promoted checkbox shows it unticked.
        for (const unset of [ "false", false, "", undefined, null ]) {
            expect(checkboxOf(unset).checkbox.checked).toBe(false);
        }

        // A click writes the new value straight to the cell, which saves it as an edit.
        const unticked = checkboxOf(null);
        expect(unticked.checkbox.tabIndex).toBe(0);
        expect(unticked.checkbox.getAttribute("aria-label")).toBe("Done");
        act(() => unticked.checkbox.click());
        expect(unticked.setValue).toHaveBeenCalledExactlyOnceWith(true);

        const ticked = checkboxOf("true");
        act(() => ticked.checkbox.click());
        expect(ticked.setValue).toHaveBeenCalledExactlyOnceWith(false);

        // A read-only table marks its columns `editable: false`, which keeps the box as it is.
        const readOnly = checkboxOf("true", { editable: false });
        expect(readOnly.checkbox.tabIndex).toBe(-1);
        act(() => readOnly.checkbox.click());
        expect(readOnly.checkbox.checked).toBe(true);
        expect(readOnly.setValue).not.toHaveBeenCalled();
    });
});

describe("buildColumnDefinitions — plain cells", () => {
    function columnOf(field: string | undefined, movableRows = false) {
        const info: AttributeDefinitionInformation[] = [
            { name: "mail", type: "email" }, { name: "call", type: "phone" },
            { name: "mail", type: "text" }, { name: "owner", type: "relation" }
        ];
        return buildColumnDefinitions({
            info, movableRows, existingColumnData: undefined, rowNumberHint: 100
        }).filter((column) => column.field === field);
    }

    function format(column: ColumnDefinition, cell: object) {
        const { formatter } = column;
        if (typeof formatter !== "function") throw new Error("expected a formatter of its own");
        return formatter(cell as CellComponent, {}, () => {}) as HTMLElement;
    }

    it("links an e-mail address and a phone number, and shows a repeated definition once", () => {
        const linkOf = (field: string, value: string) => {
            const columns = columnOf(field);
            expect(columns).toHaveLength(1);
            const { url } = columns[0].formatterParams as {
                url: (cell: CellComponent) => string;
            };
            return url({ getValue: () => value } as CellComponent);
        };
        expect(linkOf("labels.mail", "a@b.c")).toBe("mailto:a@b.c");
        expect(linkOf("labels.mail", "mailto:a@b.c")).toBe("mailto:a@b.c");
        expect(linkOf("labels.call", "123")).toBe("tel:123");
    });

    it("keeps the number of a row up to date, with a handle only on rows that can be moved", () => {
        let move: (position: number) => void = () => {};
        const cell = {
            getRow: () => ({
                getPosition: () => 3,
                watchPosition: (callback: typeof move) => { move = callback; }
            })
        };
        const [ fixed ] = columnOf(undefined);
        const [ movable ] = columnOf(undefined, true);
        const element = format(fixed, cell);
        expect(element.textContent).toBe("3");
        expect(element.querySelector(".bx")).toBeNull();
        move(12);
        expect(element.textContent).toBe("12");

        expect(format(movable, cell).querySelector(".bx-dots-vertical-rounded")).not.toBeNull();
        expect(movable.width).toBe(Number(fixed.width) + 32);

        // A row that is not placed yet has no number until the table places it.
        const unplaced = format(fixed, { getRow: () => ({
            getPosition: () => false, watchPosition: (callback: typeof move) => { move = callback; }
        }) });
        expect(unplaced.textContent).toBe("");
        move(1);
        expect(unplaced.textContent).toBe("1");
    });

    it("shows a note ID as code, and a relation as its target once that is loaded", async () => {
        const cellOf = (value: string) => ({ getValue: () => value });
        const [ idColumn ] = columnOf("noteId");
        const [ ownerColumn ] = columnOf("relations.owner");
        let idCell: HTMLElement | undefined;
        let ownerCell: HTMLElement | undefined;
        const owner = buildNote({ title: "Jane", "#iconClass": "bx bx-user" });
        const getNoteFromCache = vi.spyOn(froca, "getNoteFromCache").mockReturnValueOnce(undefined);
        await act(async () => {
            idCell = format(idColumn, cellOf("abc123"));
            ownerCell = format(ownerColumn, cellOf(owner.noteId));
        });
        getNoteFromCache.mockRestore();

        expect(idCell?.outerHTML).toContain("<code");
        expect(idCell?.textContent).toBe("abc123");
        await vi.waitFor(() => expect(ownerCell?.textContent).toContain("Jane"));
        const link = ownerCell;
        expect(link?.dataset.href).toBe(`#root/${owner.noteId}`);
        expect(link?.querySelector(".bx-user")).not.toBeNull();

        // A row without the relation asks for no note.
        const getNote = vi.spyOn(froca, "getNote");
        await act(async () => {
            ownerCell = format(ownerColumn, { getValue: () => null });
        });
        expect(ownerCell?.textContent).toBe("");
        expect(getNote).not.toHaveBeenCalled();
        getNote.mockRestore();
    });
});

describe("buildColumnDefinitions — note dates", () => {
    it("offers the creation and modification dates as hidden, read-only date & time columns", () => {
        const columns = buildColumnDefinitions({
            info: [],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        });

        for (const field of [ "dateCreated", "dateModified" ]) {
            const column = columns.find((candidate) => candidate.field === field);
            if (!column) throw new Error(`expected a ${field} column`);
            expect(column).toMatchObject({ visible: false, sorter: "string", cssClass: "table-numeric-cell" });
            expect(column.editor).toBeUndefined();

            const formatter = column.formatter;
            if (typeof formatter !== "function") throw new Error("expected a formatter of its own");
            const value = "2026-01-05T09:30:00.000Z";
            expect(formatter({ getValue: () => value } as CellComponent, {}, () => {}))
                .toBe(formatLabelDate(value, true));
        }
    });
});

describe("buildColumnDefinitions — relation columns", () => {
    function relationColumn(isMulti: boolean) {
        return buildColumnDefinitions({
            info: [ { name: "assignee", type: "relation", isMulti } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).find((column) => column.field === "relations.assignee");
    }

    function rowTitled(title: string | undefined) {
        return { getData: () => ({ relationTitles: title === undefined ? undefined : { assignee: title } }) } as unknown as RowComponent;
    }

    it("sorts by the title the cell shows, and by nothing where a row or the column carries none", () => {
        const sorter = relationColumn(false)?.sorter;
        if (typeof sorter !== "function") throw new Error("expected a sorter of its own");
        const column = { getField: () => "relations.assignee" } as ColumnComponent;

        expect(sorter("b-id", "a-id", rowTitled("Alpha"), rowTitled("Beta"), column, "asc", {})).toBeLessThan(0);
        // A row without the relation sorts as nothing rather than by an id the user never sees.
        expect(sorter("b-id", "", rowTitled("Alpha"), rowTitled(undefined), column, "asc", {})).toBeGreaterThan(0);
        // A column that lost its field has no titles to read, which is not a reason to throw.
        expect(sorter("a", "b", rowTitled("Alpha"), rowTitled("Beta"), { getField: () => undefined } as unknown as ColumnComponent, "asc", {})).toBe(0);
    });

    it("shows a set of targets as the chips naming their notes", async () => {
        const alpha = buildNote({ title: "Alpha" });
        const beta = buildNote({ title: "Beta" });
        const formatter = relationColumn(true)?.formatter;
        if (typeof formatter !== "function") throw new Error("expected a formatter of its own");

        let element: HTMLElement | undefined;
        await act(async () => {
            element = formatter({ getValue: () => [ alpha.noteId, beta.noteId ] } as CellComponent, { type: "relation" }, () => {}) as HTMLElement;
        });

        const chips = [ ...(element?.querySelectorAll(".label-value-chips .tn-chip") ?? []) ];
        expect(chips.map((chip) => chip.textContent?.trim())).toEqual([ "Alpha", "Beta" ]);
        // Named as the links a relation cell offers for its one target, not as bare text.
        expect(chips[0]?.querySelector(".reference-link")?.getAttribute("data-href")).toBe(`#root/${alpha.noteId}`);
    });

    it("edits a set of targets through the same field the note's own promoted grid offers", async () => {
        const editor = relationColumn(true)?.editor;
        if (typeof editor !== "function") throw new Error("expected an editor of its own");

        let element: HTMLElement | false = false;
        await act(async () => {
            element = editor(
                { getValue: () => [] } as unknown as CellComponent, () => {}, vi.fn(), () => {},
                { labelType: "relation", options: [], isMulti: true } satisfies Partial<ValuesEditorParams>
            );
        });

        expect((element as unknown as HTMLElement)?.querySelector(".relation-values-input")).not.toBeNull();
    });

    it("edits a single target through the note search, standing over the cell", async () => {
        const editor = relationColumn(false)?.editor;
        if (typeof editor !== "function") throw new Error("expected an editor of its own");

        const success = vi.fn();
        let element: HTMLElement | false = false;
        await act(async () => {
            element = editor({ getValue: () => "old-id" } as CellComponent, () => {}, success, () => {}, {});
        });

        expect((element as unknown as HTMLElement)?.querySelector(".note-autocomplete-stub")).not.toBeNull();
        expect(autocomplete.current?.noteId).toBe("old-id");
        // The pick is the whole of the edit, so reporting it ends the edit too.
        (autocomplete.current?.noteIdChanged as (noteId: string) => void)("new-id");
        expect(success).toHaveBeenCalledWith("new-id");
    });
});

describe("buildColumnDefinitions — colour columns", () => {
    /** Opens a colour cell's editor, as Tabulator does, and hands back what it built. */
    async function editColorCell(value: string | undefined) {
        const [ column ] = buildColumnDefinitions({
            info: [ { name: "tint", type: "color" } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).filter((candidate) => candidate.field === "labels.tint");

        const editor = column?.editor;
        if (typeof editor !== "function") throw new Error("expected an editor of its own");

        const success = vi.fn();
        let element: HTMLElement | false = false;
        await act(async () => {
            element = editor({ getValue: () => value } as CellComponent, () => {}, success, () => {}, {});
        });
        if (!element) throw new Error("expected the editor to build a field");
        return { element: element as HTMLElement, success };
    }

    it("reports the picked colour once the pick is settled, not through the drag", async () => {
        const { element, success } = await editColorCell("#ff0000");
        const picker = element.querySelector<HTMLInputElement>("input[type=color]");
        if (!picker) throw new Error("expected a colour picker");

        picker.value = "#00ff00";
        // Reporting ends the edit, so a colour reported as the picker is dragged through would tear
        // the editor down — and with it the open picker — at the first step.
        picker.dispatchEvent(new Event("input", { bubbles: true }));
        expect(success).not.toHaveBeenCalled();

        picker.dispatchEvent(new Event("change", { bubbles: true }));
        expect(success).toHaveBeenCalledWith("#00ff00");
    });

    it("clears a colour back to the unset value a bare picker cannot express", async () => {
        const { element, success } = await editColorCell("#ff0000");

        element.querySelector<HTMLElement>(".input-group-text")?.click();
        expect(success).toHaveBeenCalledWith("");
    });

    it("shows a colour as the chip a set of colours wears, and an unset one as nothing", () => {
        const [ column ] = buildColumnDefinitions({
            info: [ { name: "tint", type: "color" } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).filter((candidate) => candidate.field === "labels.tint");

        const formatter = column?.formatter;
        if (typeof formatter !== "function") throw new Error("expected a formatter of its own");
        const chipOf = (value: unknown) => (
            formatter({ getValue: () => value } as CellComponent, {}, () => {}) as HTMLElement
        ).querySelector<HTMLElement>(".label-color-chip");

        // A chip of the colour rather than a filled cell, which would paint over the row's own
        // striping, hover and selection.
        const chip = chipOf("#ff2e88");
        expect(chip?.style.backgroundColor).toBe("#ff2e88");
        expect(chip?.title).toBe("#ff2e88");

        // A cell holds whatever the label does: text naming no colour keeps the chip, whose ground
        // the browser refuses, and says what is stored where it can be read.
        expect(chipOf("nonsense")?.title).toBe("nonsense");

        // An unset cell holds no colour at all, so it wears no chip either.
        for (const empty of [ "", undefined, null ]) {
            expect(chipOf(empty)).toBeNull();
        }
    });

    it("leaves a cell alone until a colour is picked, an opened picker being no decision", async () => {
        // A colour input has no empty value, so it shows black over an unset cell; committing that on
        // the way out would fill in a colour nobody chose.
        const { element, success } = await editColorCell("");
        expect(element.querySelector<HTMLInputElement>("input[type=hidden]")?.value).toBe("");
        expect(success).not.toHaveBeenCalled();

        // A cell never written at all holds no value, which reads the same as one emptied.
        const unset = await editColorCell(undefined);
        expect(unset.element.querySelector<HTMLInputElement>("input[type=hidden]")?.value).toBe("");
    });
});

describe("buildColumnDefinitions — date and time columns", () => {
    type DateTimeType = "date" | "datetime" | "time";
    type End = [ "success", unknown ] | [ "cancel" ];

    // A field loads its picker when it takes the focus; loaded here, no import outlives the file.
    beforeAll(async () => {
        preloadDropdownPopups();
        await Promise.all([ import("../../react/DatePicker"), import("../../react/TimePicker") ]);
    });

    /** Takes the focus from an editor. */
    let outside: HTMLInputElement;
    const tables: HTMLElement[] = [];

    beforeEach(() => {
        options.set("formattingLocale", "en");
        options.set("locale", "en");
        options.set("firstDayOfWeek", "1");
        outside = document.createElement("input");
        document.body.append(outside);
    });

    afterEach(async () => {
        // Emptied as Tabulator empties a cell, which unmounts the editor.
        await act(async () => {
            for (const table of tables) table.querySelector("div")?.replaceChildren();
        });
        for (const table of tables) table.remove();
        tables.length = 0;
        outside.remove();
    });

    function columnOf(type: DateTimeType) {
        return buildColumnDefinitions({
            info: [ { name: "when", type } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).find((column) => column.field === "labels.when");
    }

    /**
     * Opens the editor of a cell as Tabulator does: builds it, puts it in the cell and runs the
     * callback of `onRendered`. `ends` lists the calls of `success` and `cancel`, of which
     * Tabulator takes the first, and `tableKeys` the keys that reach the table, where Tabulator
     * listens.
     */
    async function editCell(type: DateTimeType, value: string | undefined) {
        const editor = columnOf(type)?.editor;
        if (typeof editor !== "function") throw new Error("expected an editor of its own");

        const table = document.createElement("div");
        const cell = document.createElement("div");
        table.append(cell);
        document.body.append(table);
        tables.push(table);
        const ends: End[] = [];
        const tableKeys: string[] = [];
        table.addEventListener("keydown", (e) => tableKeys.push(e.key));

        await act(async () => {
            let rendered = () => {};
            const element = editor(
                { getValue: () => value, getElement: () => cell } as unknown as CellComponent,
                (callback) => {
                    rendered = callback;
                },
                (newValue) => {
                    ends.push([ "success", newValue ]);
                    return true;
                },
                () => {
                    ends.push([ "cancel" ]);
                },
                {}
            );
            if (!element) throw new Error("expected the editor to build a field");
            cell.append(element);
            rendered();
        });
        const input = cell.querySelector("input");
        if (!input) throw new Error("expected a text field");
        return { table, cell, input, ends, tableKeys };
    }

    function type(input: HTMLInputElement, text: string) {
        act(() => {
            input.value = text;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }

    function press(input: HTMLInputElement, key: string) {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        act(() => {
            input.dispatchEvent(event);
        });
        return event;
    }

    /** Waits for the calendar that the focus of a date field opens, and returns a day of it. */
    async function openedDay() {
        return await vi.waitFor(() => {
            const day = document.querySelector<HTMLElement>(
                ".picker-input-dialog[id] [data-calendar-date]");
            expect(day).not.toBeNull();
            return day as HTMLElement;
        }, { timeout: 4000 });
    }

    /** The text of a field, with the narrow no-break space before AM and PM as a space. */
    const textOf = (input: HTMLInputElement) => input.value.replace(/\s/g, " ");
    const messageOf = (input: HTMLInputElement) =>
        input.closest(".picker-input")?.querySelector(".picker-input-message");

    it("edits each type in its own field, focused, standing over the cell", async () => {
        const date = await editCell("date", "2026-12-20");
        expect(date.cell.firstElementChild?.classList).toContain("table-values-editor");
        expect(date.input.closest(".date-input:not(.has-time)")).not.toBeNull();
        expect(date.input.value).toBe("12/20/2026");
        expect(document.activeElement).toBe(date.input);

        const dateTime = await editCell("datetime", "2026-12-16T18:00");
        expect(dateTime.input.closest(".date-input.has-time")).not.toBeNull();
        expect(textOf(dateTime.input)).toBe("12/16/2026, 6:00 PM");

        const time = await editCell("time", "07:30");
        expect(time.input.closest(".time-input")).not.toBeNull();
        expect(textOf(time.input)).toBe("7:30 AM");

        // A row without the label.
        const empty = await editCell("date", undefined);
        expect(empty.input.value).toBe("");
    });

    it("grows upwards over the rows above when the pane has no room below the cell", async () => {
        const { table, cell } = await editCell("date", "2026-12-20");
        const editor = cell.firstElementChild as HTMLElement;
        expect(editor.classList).not.toContain("grows-upwards");

        table.style.overflowY = "auto";
        table.getBoundingClientRect = () => ({ top: 0, bottom: 140 }) as DOMRect;
        cell.getBoundingClientRect = () => ({ top: 100, bottom: 130 }) as DOMRect;
        Object.defineProperty(editor, "offsetHeight", { value: 60, configurable: true });
        act(() => {
            table.dispatchEvent(new Event("scroll"));
        });
        expect(editor.classList).toContain("grows-upwards");
    });

    it("reports a changed value once, and ends an edit without a change on Enter", async () => {
        const changed = await editCell("date", "2026-12-20");
        type(changed.input, "12/24/2026");
        press(changed.input, "Enter");
        expect(changed.ends[0]).toEqual([ "success", "2026-12-24" ]);
        expect(changed.ends.filter(([ end ]) => end === "success")).toHaveLength(1);

        const unchanged = await editCell("date", "2026-12-20");
        await openedDay();
        press(unchanged.input, "Enter");
        expect(unchanged.ends).toEqual([ [ "cancel" ] ]);
    });

    it("ends the edit at once on Escape, and keeps the key from the table", async () => {
        const { input, ends, tableKeys } = await editCell("date", "2026-12-20");
        await openedDay();
        type(input, "01/01/2030");
        press(input, "Escape");
        expect(ends).toEqual([ [ "cancel" ] ]);
        expect(tableKeys).toEqual([]);

        // An Escape that ends the composition of a character is the input method's own.
        const composing = await editCell("date", "2026-12-20");
        act(() => {
            composing.input.dispatchEvent(new KeyboardEvent("keydown", {
                key: "Escape", isComposing: true, bubbles: true, cancelable: true
            }));
        });
        expect(composing.ends).toEqual([]);
    });

    it("keeps Up, Home and End from moving the edit or scrolling the table", async () => {
        const { input, ends, tableKeys } = await editCell("time", "07:30");
        for (const key of [ "ArrowUp", "Home", "End" ]) press(input, key);
        expect(tableKeys).toEqual([]);
        // Page Down scrolls the table, as from the editors of Tabulator.
        press(input, "PageDown");
        expect(tableKeys).toEqual([ "PageDown" ]);
        expect(ends).toEqual([]);
    });

    it("keeps invalid text on Tab, with its message, and lets a valid Tab through", async () => {
        const { input, ends, tableKeys } = await editCell("date", "2026-12-20");
        type(input, "13/45/2026");
        expect(press(input, "Tab").defaultPrevented).toBe(true);
        expect(tableKeys).toEqual([]);
        expect(messageOf(input)).not.toBeNull();
        expect(ends).toEqual([]);

        type(input, "12/24/2026");
        expect(press(input, "Tab").defaultPrevented).toBe(false);
        // Tabulator moves the edit to the next cell, and the focus leaving commits the field.
        expect(tableKeys).toEqual([ "Tab" ]);
    });

    it("ends the edit when the focus leaves it, after the field reports a change", async () => {
        const changed = await editCell("datetime", "2026-12-16T18:00");
        type(changed.input, "12/16/2026, 7:15 PM");
        act(() => outside.focus());
        expect(changed.ends[0]).toEqual([ "success", "2026-12-16T19:15" ]);

        // An emptied field leaves the label without a value, as the native field did.
        const emptied = await editCell("date", "2026-12-20");
        type(emptied.input, "");
        act(() => outside.focus());
        expect(emptied.ends[0]).toEqual([ "success", "" ]);

        const unchanged = await editCell("time", "07:30");
        act(() => outside.focus());
        expect(unchanged.ends).toEqual([ [ "cancel" ] ]);
    });

    it("keeps the edit with the focus in its dropdown, which closes with the editor", async () => {
        const { cell, input, ends } = await editCell("date", "2026-12-20");
        const day = await openedDay();
        act(() => day.focus());
        expect(ends).toEqual([]);

        // A change in the cell that leaves the editor in it keeps the editor mounted.
        await act(async () => cell.append(document.createElement("span")));
        expect(cell.contains(input)).toBe(true);

        // Tabulator empties the cell at the end of an edit, and leaves the editor mounted.
        await act(async () => cell.replaceChildren());

        await vi.waitFor(() => expect(document.querySelector(".picker-input-dialog")).toBeNull());
    });

    it("shows a time as the time field writes it, and other text as it is stored", () => {
        const formatter = columnOf("time")?.formatter;
        if (typeof formatter !== "function") throw new Error("expected a formatter of its own");
        const shown = (value: unknown) => String(formatter(
            { getValue: () => value } as CellComponent, {}, () => {})).replace(/\s/g, " ");

        expect(shown("07:30")).toBe("7:30 AM");
        expect(shown("22:45:10")).toBe("10:45 PM");
        expect(shown("after lunch")).toBe("after lunch");
        expect(shown(undefined)).toBe("");
    });

    it("shows markup in a value of each type as text, which Tabulator writes as HTML", () => {
        const value = "<img src=x onerror=alert(1)>";
        const types = [ "date", "datetime", "time" ] as const;
        const cells = types.map((type) => {
            const formatter = columnOf(type)?.formatter;
            if (typeof formatter !== "function") throw new Error("expected a formatter of its own");
            const cell = document.createElement("div");
            cell.innerHTML = String(
                formatter({ getValue: () => value } as CellComponent, {}, () => {}));
            return { type, images: cell.querySelectorAll("img").length, text: cell.textContent };
        });

        expect(cells).toEqual(types.map((type) => ({ type, images: 0, text: value })));
    });
});

describe("buildColumnDefinitions — select columns", () => {
    /** Resolves the params a column hands its editor, which Tabulator asks for as a function. */
    function editorParamsOf(column: ColumnDefinition | undefined) {
        const params = column?.editorParams;
        if (typeof params !== "function") throw new Error("expected the params to be a function");
        return params({} as CellComponent) as ValuesEditorParams;
    }

    function selectColumn(
        onCreateSelectOption?: (columnName: string, option: string) => void,
        currentSelectOptions?: (columnName: string) => string[] | undefined
    ) {
        const columns = buildColumnDefinitions({
            info: [ { name: "status", type: "select", options: [ "Todo", "Done" ] } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1,
            onCreateSelectOption,
            currentSelectOptions
        });
        return columns.find((column) => column.field === "labels.status");
    }

    it("hands the editor the column's own options, and a way to add to them", () => {
        const onCreateSelectOption = vi.fn();
        const params = editorParamsOf(selectColumn(onCreateSelectOption));

        expect(params.options).toEqual([ "Todo", "Done" ]);

        // The editor knows the option alone; the column it belongs to is bound in here.
        params.onCreateOption?.("Blocked");
        expect(onCreateSelectOption).toHaveBeenCalledWith("status", "Blocked");
    });

    it("asks for the options as a cell is opened, so one just created is already among them", () => {
        // A cell can add an option to the definition, and the table does not rebuild its columns for
        // a change of its own — so a column built before that must not answer with what it was built
        // with, or the option would go missing until something else rebuilt the table.
        const currentSelectOptions = vi.fn(() => [ "Todo", "Done", "Blocked" ]);
        const params = editorParamsOf(selectColumn(undefined, currentSelectOptions));

        expect(params.options).toEqual([ "Todo", "Done", "Blocked" ]);
        expect(currentSelectOptions).toHaveBeenCalledWith("status");

        // Asked but unanswered — a column whose definition has since gone — falls back to its own.
        expect(editorParamsOf(selectColumn(undefined, () => undefined)).options).toEqual([ "Todo", "Done" ]);
    });

    it("edits the value in a focused field, and reports the option that is picked", async () => {
        const column = selectColumn(vi.fn());
        const { editor, editorParams } = column ?? {};
        if (typeof editor !== "function") throw new Error("expected an editor of its own");
        if (typeof editorParams !== "function") throw new Error("expected params as a function");

        const success = vi.fn();
        let built: HTMLElement | undefined;
        await act(async () => {
            const element = editor({ getValue: () => "Todo" } as CellComponent, () => {}, success,
                () => {}, editorParams({} as CellComponent));
            if (!element) throw new Error("expected the editor to build a field");
            built = element;
            document.body.append(built);
        });
        const input = document.querySelector<HTMLInputElement>(".table-values-editor input");
        expect(input).not.toBeNull();
        expect(input?.value).toBe("Todo");
        await vi.waitFor(() => expect(document.activeElement).toBe(input));

        const option = await vi.waitFor(() => {
            const items = [ ...document.querySelectorAll<HTMLElement>("[role=option]") ];
            const done = items.find((item) => item.textContent?.includes("Done"));
            if (!done) throw new Error("expected the options to be listed");
            return done;
        });
        await act(async () => {
            option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
            option.click();
        });
        expect(success).toHaveBeenCalledWith("Done");
        built?.remove();
    });

    it("leaves the editor no way to create where the caller offers none", () => {
        // Without it the field stays a plain picker rather than calling something undefined.
        expect(editorParamsOf(selectColumn()).onCreateOption).toBeUndefined();
    });
});

describe("buildColumnDefinitions — multi-valued columns", () => {
    function multiColumn(type: AttributeDefinitionInformation["type"]) {
        return buildColumnDefinitions({
            info: [ { name: "tags", type, isMulti: true } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).find((column) => column.field === "labels.tags");
    }

    it("edits and shows a set as chips whatever it holds, not only a set of options", () => {
        for (const type of [ "text", "date", "url", "select", "color", "boolean" ] as const) {
            const column = multiColumn(type);
            // The type's own single-value editor would show one of the values and store back one.
            expect(typeof column?.editor).toBe("function");
            expect(typeof column?.formatter).toBe("function");
            expect(column?.formatterParams).toEqual({ type });
            // The editor is told which kind of value it is gathering, since that decides the field.
            const params = column?.editorParams;
            if (typeof params !== "function") throw new Error("expected the params to be a function");
            expect((params({} as CellComponent) as ValuesEditorParams).labelType).toBe(type);
        }
    });

    /** Opens a multi-valued cell's editor, as Tabulator does, and puts it in the document. */
    async function editMultiCell(type: AttributeDefinitionInformation["type"], values: string[]) {
        const column = multiColumn(type);
        const editor = column?.editor;
        const params = column?.editorParams;
        if (typeof editor !== "function") throw new Error("expected an editor of its own");
        if (typeof params !== "function") throw new Error("expected the params to be a function");

        const success = vi.fn();
        let element: HTMLElement | false = false;
        await act(async () => {
            element = editor(
                { getValue: () => values } as CellComponent,
                () => {}, success, () => {}, params({} as CellComponent)
            );
        });
        if (!element) throw new Error("expected the editor to build a field");

        // Focus only means anything for an element the document holds.
        const built = element as HTMLElement;
        document.body.appendChild(built);
        return { element: built, success };
    }

    it("stays open where the focus leaves the page rather than the cell", async () => {
        const { element, success } = await editMultiCell("color", [ "#ff0000" ]);
        const picker = element.querySelector<HTMLInputElement>("input[type=color]");
        if (!picker) throw new Error("expected a colour picker");
        picker.focus();

        // A native picker's dialog takes the focus with nothing in the page gaining it. Ending the
        // edit here would take the editor down, and the dialog with it, before it reported a colour.
        picker.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        expect(success).not.toHaveBeenCalled();

        // Whereas the cell being left for good: nothing in the editor holds the focus any more.
        picker.blur();
        picker.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        expect(success).toHaveBeenCalledWith([ "#ff0000" ]);

        element.remove();
    });

    it("goes on while the focus moves within the field, and ends when another cell takes it",
        async () => {
        const { element, success } = await editMultiCell("color", [ "#ff0000" ]);
        const picker = element.querySelector("input[type=color]");
        const button = element.querySelector("button");
        const otherCell = document.createElement("input");
        if (!picker || !button) throw new Error("expected a picker and a button");
        const leaveFor = (relatedTarget: Element) => picker.dispatchEvent(
            new FocusEvent("focusout", { bubbles: true, relatedTarget }));

        leaveFor(button);
        expect(success).not.toHaveBeenCalled();
        leaveFor(otherCell);
        expect(success).toHaveBeenCalledExactlyOnceWith([ "#ff0000" ]);
        element.remove();
    });

    it("shows each value as its type reads it, rather than as the text it is stored as", () => {
        const format = (type: AttributeDefinitionInformation["type"], values: string[]) => {
            const formatter = multiColumn(type)?.formatter;
            if (typeof formatter !== "function") throw new Error("expected a formatter of its own");
            return formatter(
                { getValue: () => values } as CellComponent, { type }, () => {}
            ) as HTMLElement;
        };

        // A flag reads as the mark a column of single flags shows, not as the word "true" — and its
        // chip takes a wash of the answer, telling checks from crosses across the table.
        const flags = format("boolean", [ "true", "false" ]);
        expect([ ...flags.querySelectorAll(".tn-icon") ].map((mark) => mark.getAttribute("title")))
            .toEqual([ "true", "false" ]);
        expect(flags.querySelector(".label-flag-set")?.className).toContain("bx-check");
        expect(flags.querySelector(".label-flag-unset")?.className).toContain("bx-x");
        const chips = [ ...flags.querySelectorAll(".tn-chip") ];
        expect(chips[0]?.className).toContain("label-flag-chip-set");
        expect(chips[1]?.className).toContain("label-flag-chip-unset");

        // And a colour floods the chip itself — read-only, the chip holds nothing the colour could
        // hide — with the stored text kept to the tooltip.
        expect(format("color", [ "#ff2e88" ]).querySelector(".label-color-chip")?.getAttribute("title"))
            .toBe("#ff2e88");
    });

    it("links each url of a set, without making a hostile scheme clickable", () => {
        const formatter = multiColumn("url")?.formatter;
        if (typeof formatter !== "function") throw new Error("expected a formatter of its own");
        const cell = formatter(
            { getValue: () => [ "example.com", "javascript:alert(1)" ] } as CellComponent,
            { type: "url" }, () => {}
        ) as HTMLElement;

        expect([ ...cell.querySelectorAll("a") ].map((link) => link.getAttribute("href")))
            .toEqual([ "https://example.com", "about:blank" ]);
        // The value is still readable even where it is not one we may link to.
        expect(cell.textContent).toContain("javascript:alert(1)");
    });

    it("sorts by the values a cell holds, not by the array they arrive in", () => {
        const sorter = multiColumn("text")?.sorter;
        if (typeof sorter !== "function") throw new Error("expected a sorter of its own");

        const compare = (a: unknown, b: unknown) =>
            Math.sign((sorter as (a: unknown, b: unknown, ...rest: never[]) => number)(a, b));
        expect(compare([ "alpha", "beta" ], [ "alpha", "gamma" ])).toBe(-1);
        expect(compare([ "beta" ], [ "alpha", "beta" ])).toBe(1);
        expect(compare([ "alpha" ], [ "alpha" ])).toBe(0);
    });
});

describe("buildColumnDefinitions — relation columns", () => {
    it("sorts by the target's title carried in the row, not by the noteId the cell stores", () => {
        const sorter = buildColumnDefinitions({
            info: [ { name: "assignee", type: "relation" } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).find((column) => column.field === "relations.assignee")?.sorter;
        if (typeof sorter !== "function") throw new Error("expected a sorter of its own");

        const column = { getField: () => "relations.assignee" } as ColumnComponent;
        const row = (title: string | undefined) =>
            ({ getData: () => ({ relationTitles: title === undefined ? {} : { assignee: title } }) }) as unknown as RowComponent;
        const compare = (a: string | undefined, b: string | undefined) => Math.sign(
            (sorter as (...args: unknown[]) => number)("idA", "idB", row(a), row(b), column, "asc", {})
        );

        // "Alpha" would come after "Beta" if the ids were what was compared.
        expect(compare("Alpha", "Beta")).toBe(-1);
        expect(compare("Beta", "Alpha")).toBe(1);
        expect(compare("Alpha", "Alpha")).toBe(0);
        // A cell without a target sorts as nothing rather than by its absence crashing the grid.
        expect(compare(undefined, "Alpha")).toBe(-1);
    });

    it("keeps the title sort for a column of several targets, whose cells hold noteId arrays", () => {
        const column = buildColumnDefinitions({
            info: [ { name: "crew", type: "relation", isMulti: true } ],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).find((candidate) => candidate.field === "relations.crew");

        // The set is edited and shown as chips of notes, not as the text the ids are.
        expect(typeof column?.editor).toBe("function");
        expect(typeof column?.formatter).toBe("function");
        const params = column?.editorParams;
        if (typeof params !== "function") throw new Error("expected the params to be a function");
        expect((params({} as CellComponent) as ValuesEditorParams).labelType).toBe("relation");

        const sorter = column?.sorter;
        if (typeof sorter !== "function") throw new Error("expected a sorter of its own");
        const columnComponent = { getField: () => "relations.crew" } as ColumnComponent;
        const row = (titles: string) =>
            ({ getData: () => ({ relationTitles: { crew: titles } }) }) as unknown as RowComponent;

        // Compared by the joined titles the row carries — the ids the cells hold would order
        // "Beta, Gamma" before "Alpha, Zed" whenever their ids happened to.
        expect(Math.sign((sorter as (...args: unknown[]) => number)(
            [ "id1", "id2" ], [ "id3" ], row("Alpha, Zed"), row("Beta, Gamma"), columnComponent, "asc", {}
        ))).toBe(-1);
    });
});

describe("formatLabelDate", () => {
    it("renders dates and datetimes in the configured formatting locale", () => {
        options.set("formattingLocale", "de");

        expect(formatLabelDate("2026-01-31", false)).toBe("31.01.2026");
        expect(formatLabelDate("2026-01-31T14:05", true)).toBe("31.01.2026, 14:05");
    });

    it("keeps a date-only value on its calendar day rather than shifting it by timezone", () => {
        options.set("formattingLocale", "de");

        // Parsed as UTC midnight, "2026-01-31" would roll back a day in a negative UTC offset.
        expect(formatLabelDate("2026-01-31", false)).toBe("31.01.2026");
    });

    it("echoes values that are not dates instead of throwing inside the grid render", () => {
        options.set("formattingLocale", "de");

        // Intl throws a RangeError on an invalid date, which would break the whole table.
        expect(formatLabelDate("not a date", true)).toBe("not a date");
        expect(formatLabelDate("not a date", false)).toBe("not a date");
    });

    it("renders a blank cell for missing values", () => {
        expect(formatLabelDate(undefined, false)).toBe("");
        expect(formatLabelDate(null, true)).toBe("");
        expect(formatLabelDate("", false)).toBe("");
    });
});

describe("title column", () => {
    function renderTitleCell({ editable }: { editable: boolean }) {
        const column = buildColumnDefinitions({
            info: [],
            movableRows: false,
            existingColumnData: undefined,
            rowNumberHint: 1
        }).find((candidate) => candidate.field === "title");
        const formatter = column?.formatter;
        if (typeof formatter !== "function") throw new Error("expected a formatter of its own");

        const cellElement = document.createElement("div");
        cellElement.className = editable ? "tabulator-cell tabulator-editable" : "tabulator-cell";
        const cellClick = vi.fn();
        cellElement.addEventListener("click", cellClick);
        const row = { getData: () => ({ noteId: "abc123", iconClass: "bx bx-file", colorClass: "" }) };
        act(() => {
            cellElement.append(formatter({ getValue: () => "My note", getRow: () => row } as unknown as CellComponent, {}, () => {}) as HTMLElement);
        });
        document.body.append(cellElement);

        const title = cellElement.querySelector<HTMLElement>(".reference-link");
        const openButton = cellElement.querySelector<HTMLButtonElement>(".table-open-note button");
        if (!title || !openButton) throw new Error("expected a title and an open button");
        return { cellElement, cellClick, title, openButton };
    }

    it("opens the note in quick edit from the open button, without starting to edit the cell", () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const { cellClick, openButton } = renderTitleCell({ editable: true });

        act(() => openButton.click());

        expect(triggerCommand).toHaveBeenCalledWith("openInPopup", { noteIdOrPath: "abc123" });
        expect(cellClick).not.toHaveBeenCalled();
        triggerCommand.mockRestore();
    });

    it("leaves a plain click on an editable title to the cell's editor, and opens a read-only one", () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);

        const editable = renderTitleCell({ editable: true });
        act(() => editable.title.click());
        expect(editable.cellClick).toHaveBeenCalledTimes(1);
        expect(triggerCommand).not.toHaveBeenCalled();

        const readOnly = renderTitleCell({ editable: false });
        act(() => readOnly.title.click());
        expect(triggerCommand).toHaveBeenCalledWith("openInPopup", { noteIdOrPath: "abc123" });
        triggerCommand.mockRestore();
    });

    it("follows the note link on a Ctrl, Shift or middle click instead of editing the cell", () => {
        goToLinkExt.mockClear();
        const { cellClick, title } = renderTitleCell({ editable: true });

        act(() => {
            title.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
            title.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
            title.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
            // The right button opens the menu of the row instead.
            title.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 2 }));
        });

        expect(goToLinkExt).toHaveBeenCalledTimes(3);
        expect(goToLinkExt).toHaveBeenCalledWith(expect.any(MouseEvent), "#root/abc123");
        expect(cellClick).not.toHaveBeenCalled();
    });

    // Tabulator opens the editor when the cell takes focus, which a press gives it before the click
    // arrives, so a press meant for the link must not focus the cell.
    it("keeps a Ctrl, Shift or middle press on the title from focusing the cell, but not a plain one", () => {
        const { cellElement, title } = renderTitleCell({ editable: true });
        const cellMouseDown = vi.fn();
        cellElement.addEventListener("mousedown", cellMouseDown);
        const press = (init: MouseEventInit) => {
            const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init });
            title.dispatchEvent(event);
            return event.defaultPrevented;
        };

        expect(press({ ctrlKey: true })).toBe(true);
        expect(press({ shiftKey: true })).toBe(true);
        expect(press({ button: 1 })).toBe(true);
        expect(cellMouseDown).not.toHaveBeenCalled();

        expect(press({})).toBe(false);
        expect(cellMouseDown).toHaveBeenCalledTimes(1);
    });
});
