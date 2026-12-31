import { render } from "preact";
import { act } from "preact/test-utils";
import type { Module, Tabulator as VanillaTabulator } from "tabulator-tables";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import { ParentComponent } from "../../react/react_utils";
import Tabulator from "./tabulator";

const calls: string[] = [];
const eventHandlers = new Map<string, Function[]>();
const registered: unknown[] = [];
let tableOptions: { footerElement?: HTMLElement } = {};

vi.mock("tabulator-tables", () => ({
    Tabulator: class {
        static registerModule(module: unknown) { registered.push(module); }
        constructor(_element: HTMLElement, options: typeof tableOptions) { tableOptions = options; }
        on(event: string, callback: Function) {
            const handlers = eventHandlers.get(event) ?? [];
            handlers.push(callback);
            eventHandlers.set(event, handlers);
            if (event === "tableBuilt") callback();
        }
        off(event: string, callback: Function) {
            const handlers = eventHandlers.get(event);
            if (handlers) {
                const idx = handlers.indexOf(callback);
                if (idx !== -1) handlers.splice(idx, 1);
            }
        }
        destroy() { calls.push("destroy"); }
        setColumns() { calls.push("setColumns"); }
        replaceData() { calls.push("replaceData"); }
    }
}));

describe("Tabulator", () => {
    const container = document.createElement("div");

    afterEach(() => {
        render(null, container);
        calls.length = 0;
        registered.length = 0;
        eventHandlers.clear();
    });

    it("hands the built table over with its modules and footer, and destroys it", async () => {
        class SortModule {}
        const tabulatorRef = { current: null as VanillaTabulator | null };
        const onReady = vi.fn(() => expect(tabulatorRef.current).not.toBeNull());
        await act(async () => render(
            <ParentComponent.Provider value={new Component()}>
                <Tabulator
                    tabulatorRef={tabulatorRef} onReady={onReady} columns={[]} data={[]}
                    modules={[ SortModule as unknown as new () => Module ]}
                    footerElement={<b>Footer</b>}
                />
            </ParentComponent.Provider>, container));

        expect(registered).toEqual([ SortModule ]);
        expect(onReady).toHaveBeenCalledTimes(1);
        expect(tableOptions.footerElement?.textContent).toBe("Footer");

        expect(calls).not.toContain("destroy");
        act(() => render(null, container));
        expect(calls).toContain("destroy");
    });

    it("listens with the events it is given last", async () => {
        const first = vi.fn();
        const second = vi.fn();
        const show = (events?: { cellEdited: () => void }) => act(async () =>
            render(<Tabulator columns={[]} data={[]} events={events} />, container));

        await show({ cellEdited: first });
        expect(eventHandlers.get("cellEdited")).toEqual([ first ]);
        await show({ cellEdited: second });
        expect(eventHandlers.get("cellEdited")).toEqual([ second ]);
        await show();
        expect(eventHandlers.get("cellEdited")).toEqual([]);
    });

    it("sets new columns before new data, so the rows render after the scroll resets", async () => {
        await act(async () => render(<Tabulator columns={[ { title: "A", field: "a" } ]} data={[ { a: 1 } ]} />, container));
        calls.length = 0;

        // `setColumns()` scrolls to the top at once, while `replaceData()` renders in position a
        // microtask later: the other way round, it renders rows for a scroll offset since reset.
        await act(async () => render(<Tabulator columns={[ { title: "B", field: "b" } ]} data={[ { b: 1 } ]} />, container));

        expect(calls).toEqual([ "setColumns", "replaceData" ]);
    });

    it("updates column definition width when a resizable column is resized", async () => {
        const columnDef = { title: "Number", field: "attributes.number" } as any;
        await act(async () => render(<Tabulator columns={[ columnDef ]} data={[]} />, container));

        const resizedColumn = {
            getDefinition: () => columnDef,
            getWidth: () => 218
        };

        const handlers = eventHandlers.get("columnResized") ?? [];
        for (const handler of handlers) {
            handler(resizedColumn);
        }

        expect(columnDef.width).toBe(218);
    });

    it("does not update column definition width when column is not resizable", async () => {
        const columnDef = { title: "#", resizable: false, width: 40 } as any;
        await act(async () => render(<Tabulator columns={[ columnDef ]} data={[]} />, container));

        const resizedColumn = {
            getDefinition: () => columnDef,
            getWidth: () => 100
        };

        const handlers = eventHandlers.get("columnResized") ?? [];
        for (const handler of handlers) {
            handler(resizedColumn);
        }

        expect(columnDef.width).toBe(40);
    });
});
