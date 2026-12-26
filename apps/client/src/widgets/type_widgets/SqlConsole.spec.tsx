import type { SqlExecuteResponse } from "@triliumnext/commons";
import type { ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./helpers/SplitEditor", () => ({
    default: (props: { editorBefore: ComponentChildren, previewContent: ComponentChildren }) => (
        <div>{props.editorBefore}{props.previewContent}</div>
    )
}));
const tables = vi.hoisted(() => [] as { columns: Record<string, unknown>[], data: object[] }[]);
vi.mock("../collections/table/tabulator", () => ({
    default: (props: typeof tables[number]) => {
        tables.push(props);
        return <div className="fake-table" />;
    }
}));

import Component from "../../components/component";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import SqlConsole from "./SqlConsole";
import type { TypeWidgetProps } from "./type_widget";

const SCHEMA = [
    { name: "notes", columns: [ { name: "noteId", type: "TEXT" } ] },
    { name: "blobs", columns: [ { name: "blobId", type: "TEXT" } ] }
];

beforeEach(() => {
    tables.length = 0;
    vi.spyOn(server, "get").mockResolvedValue(SCHEMA);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("SqlConsole results", () => {
    it("offers to run the query until the results of its own split arrive", async () => {
        const { container, parent, showResults } = await mount();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
        expect(container.querySelector(".no-items .bx-data")).not.toBeNull();
        act(() => container.querySelector<HTMLElement>(".no-items button")?.click());
        expect(triggerCommand.mock.calls[0]?.[0]).toBe("runActiveNote");

        const response: SqlExecuteResponse = { success: true, results: [ [ { a: 1 } ] ] };
        showResults(response, "other");
        expect(container.querySelector(".fake-table")).toBeNull();
        showResults(response);
        expect(container.querySelector(".fake-table")).not.toBeNull();
        expect(container.querySelector(".no-items")).toBeNull();
    });

    it("tells a failed query from one without rows", async () => {
        const { container, showResults } = await mount();

        showResults({ success: false, error: "no such table: nope", results: [] });
        expect(container.querySelector(".sql-error-message")?.textContent)
            .toBe("no such table: nope");

        showResults({ success: true, results: [ [] ] });
        expect(container.querySelector(".sql-error-message")).toBeNull();
        expect(container.querySelector(".no-items .bx-rectangle")).not.toBeNull();
        expect(tables).toHaveLength(0);
    });

    it("shows each statement in order: a table per select, the outcome of the others", async () => {
        const { container, showResults } = await mount();
        const rows = [ { noteId: "a", title: "A" }, { noteId: "b", title: "B" } ];
        showResults({ success: true, results: [ rows, { changes: 3 }, [] ] });

        const blocks = [ ...container.querySelectorAll(".sql-console-result-container > *") ];
        expect(blocks.map((block) => block.classList[0])).toEqual([ "fake-table", "no-items" ]);
        expect(JSON.parse(blocks[1].querySelector("pre")?.textContent ?? ""))
            .toEqual({ changes: 3 });

        expect(tables).toHaveLength(1);
        expect(tables[0].data).toEqual(rows);
        expect(tables[0].columns.map(({ field, formatter }) => field ?? formatter))
            .toEqual([ "rownum", "noteId", "title" ]);
    });
});

describe("SqlConsole table schemas", () => {
    it("lists the tables only for a console of Trilium's own database", async () => {
        const trilium = await mount("text/x-sqlite;schema=trilium");
        const names = [ ...trilium.container.querySelectorAll(".sql-table-schemas button") ]
            .map((button) => button.textContent?.trim());
        expect(names).toEqual([ "notes", "blobs" ]);
        expect(trilium.container.querySelector(".sql-table-schemas-widget.hidden-ext")).toBeNull();

        const plain = await mount("text/x-sql");
        expect(plain.container.querySelector(".sql-table-schemas-widget.hidden-ext"))
            .not.toBeNull();
        expect(plain.container.querySelector(".sql-table-schemas")).toBeNull();
    });
});

async function mount(mime = "text/x-sqlite;schema=trilium") {
    const parent = new Component();
    const note = buildNote({ title: "Query", type: "code", mime });
    const props = { note, ntxId: "pane" } as unknown as TypeWidgetProps;
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <SqlConsole {...props} />
            </ParentComponent.Provider>
        );
    });
    const showResults = (response: SqlExecuteResponse, ntxId = "pane") => act(() => {
        void parent.handleEvent("sqlQueryResults", { ntxId, response });
    });
    return { container, parent, showResults };
}
