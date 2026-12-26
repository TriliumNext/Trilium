import { act } from "preact/test-utils";
import type { ColumnDefinition } from "tabulator-tables";
import { afterEach, expect, it, vi } from "vitest";

import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import TablePrintView from "./TablePrintView";

interface TableOptions { columns: ColumnDefinition[]; data: { title: string }[] }

const { tables } = vi.hoisted(() => ({
    tables: [] as { options: TableOptions; destroyed: boolean; build(): void }[]
}));
vi.mock("tabulator-tables", () => ({
    ExportModule: class {},
    FormatModule: class {},
    Tabulator: class {
        static registerModule() {}
        destroyed = false;
        build = () => {};
        constructor(_element: HTMLElement, public options: TableOptions) { tables.push(this); }
        on(event: string, callback: () => void) {
            if (event === "tableBuilt") this.build = callback;
        }
        off() {}
        setColumns() {}
        replaceData() {}
        destroy() { this.destroyed = true; }
        getHtml() {
            const rows = this.options.data.map(({ title }) => `<tr><td>${title}</td></tr>`);
            return `<table>${rows.join("")}</table>`;
        }
    }
}));

afterEach(() => { tables.length = 0; });

it("prints the table as plain HTML, and is ready once it stands on the page", async () => {
    const note = buildNote({
        title: "Books", "#label:year(inheritable)": "promoted,single,number",
        children: [ { title: "One" }, { title: "Two" } ]
    });
    const onReady = vi.fn();
    const container = renderInto(
        <TablePrintView
            note={note} notePath={note.noteId} noteIds={note.getChildNoteIds()}
            highlightedTokens={null} viewConfig={undefined} saveConfig={() => {}}
            media="print" onReady={onReady}
        />
    );
    await vi.waitFor(() => expect(tables).toHaveLength(1));
    const [ table ] = tables;
    expect(table.options.columns.map(({ field }) => field)).toContain("labels.year");
    expect(table.options.columns.some(({ editor }) => editor)).toBe(false);
    expect(onReady).not.toHaveBeenCalled();

    await act(async () => table.build());
    expect(container.querySelector("h1")?.textContent).toBe("Books");
    expect([ ...container.querySelectorAll("td") ].map((cell) => cell.textContent))
        .toEqual([ "One", "Two" ]);
    expect(table.destroyed).toBe(true);
    expect(onReady).toHaveBeenCalledExactlyOnceWith({ type: "collection", ignoredNoteIds: [] });
});
