import { DefinitionObject } from "@triliumnext/commons";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `NoteAutocomplete` has a spec of its own and reaches the server for its suggestions; a plain
// input in its place keeps the cell around it assertable.
vi.mock("./react/NoteAutocomplete", () => ({
    default: ({ id, noteId, tabIndex }: { id?: string; noteId?: string; tabIndex?: number }) =>
        <input id={id} tabIndex={tabIndex} className="note-autocomplete-stub" value={noteId} />
}));

// The chip fields have specs of their own; here they hand over their props, which is where the
// grid's behaviour lives — what the field is given, and what committing through it does.
const multiInput = vi.hoisted(() => ({
    current: null as Record<string, unknown> | null,
    /** The latest props of each field, by its `inputId`. */
    fields: new Map<unknown, Record<string, unknown>>()
}));
vi.mock("./attribute_widgets/multi_value_input", () => ({
    default: (props: Record<string, unknown>) => {
        multiInput.current = props;
        multiInput.fields.set(props.inputId, props);
        return null;
    },
    BOOLEAN_OPTIONS: [ "true", "false" ]
}));
const relationInput = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock("./attribute_widgets/relation_values_input", () => ({
    default: (props: Record<string, unknown>) => {
        relationInput.current = props;
        return null;
    },
    RelationValueChips: () => null
}));

// The grid follows the note the tab shows; the tests hand it one directly. The context object is
// held stable: the grid rebuilds its cells when the context changes, told apart by identity.
const shownNote = vi.hoisted(() => ({ current: null as FNote | null }));
const noteContext = vi.hoisted(() => ({ viewScope: { viewMode: "default" } }));
vi.mock("./react/hooks/note_context", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./react/hooks/note_context")>()),
    useNoteContext: () => ({
        note: shownNote.current,
        componentId: "cid",
        noteContext
    })
}));

import type Component from "../components/component";
import FAttribute from "../entities/fattribute";
import type FNote from "../entities/fnote";
import froca from "../services/froca";
import type LoadResults from "../services/load_results";
import noteAttributeCache from "../services/note_attribute_cache";
import options from "../services/options";
import server from "../services/server";
import { randomString } from "../services/utils";
import ws from "../services/ws";
import { buildNote } from "../test/easy-froca";
import { renderInto } from "../test/render";
import { ParentComponent } from "./react/react_utils";
import { buildPromotedCells, usePromotedAttributeData } from "./promoted_attribute_cells";
import PromotedAttributes, { PromotedAttributesContent } from "./PromotedAttributes";

// The fields reach the server through these three; every suite stands them down, and the ones
// asserting on what was written reach for these same handles.
const serverGetMock = vi.fn(async () => [] as string[]);
const serverPutMock = vi.fn(async () => ({ attributeId: "newAttributeId" }));
const serverRemoveMock = vi.fn(async () => undefined);
server.get = serverGetMock as unknown as typeof server.get;
server.put = serverPutMock as unknown as typeof server.put;
server.remove = serverRemoveMock as unknown as typeof server.remove;
// The global websocket mock in setup.ts has no logError, which the unknown-attribute-type branch
// reports through.
const logErrorMock = vi.fn();
ws.logError = logErrorMock;

describe("buildPromotedCells", () => {
    it("gathers a label allowing several values into one field, leaving a single-valued one its own", () => {
        const note = buildNote({
            title: "Task",
            "#label:tags": "promoted,multi,text",
            "#label:status": "promoted,single,text",
            "#tags": "alpha",
            "#status": "open"
        });
        hold(note, "label", "tags", "beta");

        const cells = buildPromotedCells(note);

        // One field per definition, in the order the definitions are declared.
        expect(cells.map((cell) => cell.valueName)).toEqual([ "tags", "status" ]);
        // The set as it will be shown: chips in the one field, not a field apiece.
        expect(cells[0].values).toEqual([ "alpha", "beta" ]);
        // A single value is still edited through the very attribute holding it, so that typing into
        // the field updates that attribute rather than rewriting everything under the name.
        expect(cells[1].values).toBeUndefined();
        expect(cells[1].valueAttr.value).toBe("open");
    });

    it("shows the value a single-valued field inherits from a parent, without touching the inherited attribute", () => {
        const parent = buildNote({
            title: "Parent",
            "#label:done(inheritable)": "promoted,single,boolean",
            "#done(inheritable)": "true",
            children: [ { title: "Child" } ]
        });
        const child = froca.notes[parent.children[0]];

        const [ cell ] = buildPromotedCells(child);

        expect(cell.valueName).toBe("done");
        expect(cell.valueAttr.value).toBe("true");
        // Edited on the child, it is written as a new attribute of its own...
        expect(cell.valueAttr.attributeId).toBe("");
        // ...and the parent's attribute keeps its id.
        expect(parent.getOwnedAttributes("label", "done")[0].attributeId).not.toBe("");
    });

    it("shows one field for a definition without a multiplicity, however many values the note inherits", () => {
        buildNote({ id: "doneTemplate", title: "Template", "#done": "false" });
        const parent = buildNote({
            title: "Parent",
            "#label:done(inheritable)": "promoted,boolean",
            "#done(inheritable)": "true",
            children: [ { title: "Child", "~template": "doneTemplate" } ]
        });
        const child = froca.notes[parent.children[0]];
        // `buildNote()` fills the cache without following templates; froca resolves them once it is empty.
        noteAttributeCache.invalidate();
        expect(child.getAttributes("label", "done")).toHaveLength(2);

        const cells = buildPromotedCells(child);

        expect(cells).toHaveLength(1);
        expect(cells[0].valueAttr.value).toBe("true");
    });

    it("shows the values in the order the note holds them, whichever order they were loaded in", () => {
        const note = buildNote({ title: "Task", "#label:tags": "promoted,multi,text" });
        hold(note, "label", "tags", "second", 20);
        hold(note, "label", "tags", "first", 10);

        expect(buildPromotedCells(note)[0].values).toEqual([ "first", "second" ]);
    });

    it("offers an empty field where the note holds nothing under the name", () => {
        const note = buildNote({ title: "Task", "#label:tags": "promoted,multi,text" });

        const [ cell ] = buildPromotedCells(note);

        // A blank value among the chips would be a chip standing for nothing, whose remove button
        // would remove nothing; the field simply opens with none.
        expect(cell.values).toEqual([]);
        expect(cell.valueAttr).toMatchObject({ attributeId: "", type: "label", name: "tags" });
    });

    it("leaves a value stored empty out of the chips", () => {
        // A definition retyped from single to multi can leave one behind, as can an attribute created
        // and never filled in.
        const note = buildNote({ title: "Task", "#label:tags": "promoted,multi,text", "#tags": "" });
        hold(note, "label", "tags", "alpha");

        expect(buildPromotedCells(note)[0].values).toEqual([ "alpha" ]);
    });

    it("gathers a relation's targets into one field, as it gathers a label's values", () => {
        const note = buildNote({
            title: "Task",
            "#relation:related": "promoted,multi",
            "~related": "aaaaaaaaaaaa"
        });
        hold(note, "relation", "related", "bbbbbbbbbbbb");

        const cells = buildPromotedCells(note);

        expect(cells).toHaveLength(1);
        // The chips carry the targets' noteIds; naming the notes they point at is the field's affair.
        expect(cells[0].values).toEqual([ "aaaaaaaaaaaa", "bbbbbbbbbbbb" ]);
        expect(cells[0].valueAttr).toMatchObject({ attributeId: "", type: "relation", name: "related" });
    });

    it("gives a single-valued definition its empty field too, and keeps it to the one value", () => {
        const empty = buildNote({ title: "Task", "#label:status": "promoted,single,text" });
        expect(buildPromotedCells(empty)).toHaveLength(1);
        expect(buildPromotedCells(empty)[0].valueAttr).toMatchObject({ attributeId: "", value: "" });

        // Holding two under a single-valued name — a definition retyped from multi — shows the first.
        const twice = buildNote({ title: "Task", "#label:status": "promoted,single,text", "#status": "open" });
        hold(twice, "label", "status", "closed");
        const cells = buildPromotedCells(twice);
        expect(cells).toHaveLength(1);
        expect(cells[0].valueAttr.value).toBe("open");
    });
});

describe("PromotedAttributesContent", () => {
    let container: HTMLElement;

    beforeEach(() => {
        vi.clearAllMocks();
        multiInput.current = null;
        multiInput.fields.clear();
        relationInput.current = null;
        serverPutMock.mockResolvedValue({ attributeId: "newAttributeId" });
        // The text fields ask for the values other notes hold under the name, to suggest them.
        serverGetMock.mockResolvedValue([]);
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    /** The grid over cells of its own, holding them as the widget's hook does. */
    function Host({ note }: { note: FNote }) {
        const [ cells, setCells ] = useState<ReturnType<typeof buildPromotedCells> | undefined>(() => buildPromotedCells(note));
        return <PromotedAttributesContent note={note} componentId="cid" cells={cells} setCells={setCells} />;
    }

    function mount(note: FNote) {
        act(() => render(<Host note={note} />, container));
    }

    it("gives a single-valued label its own field, edited through the attribute holding the value", () => {
        const note = buildNote({
            title: "Task",
            "#label:status": "promoted,single,text",
            "#status": "open"
        });
        mount(note);

        const input = container.querySelector<HTMLInputElement>(".promoted-attribute-input");
        expect(input?.value).toBe("open");
        expect(input?.dataset.attributeName).toBe("status");
    });

    it("writes a multi label's set back by name, and patches the field it shows in place", async () => {
        const note = buildNote({ title: "Task", "#label:tags": "promoted,multi,text", "#tags": "alpha" });
        mount(note);

        expect(multiInput.current).toMatchObject({ labelType: "text", values: [ "alpha" ] });

        await act(async () => (multiInput.current?.onCommit as (values: string[]) => Promise<void>)([ "alpha", "beta" ]));

        // Only what the set gained is written — the attribute already there is left as it stands.
        expect(serverPutMock).toHaveBeenCalledOnce();
        expect(serverPutMock).toHaveBeenCalledWith(
            `notes/${note.noteId}/attribute`,
            { attributeId: undefined, type: "label", name: "tags", value: "beta" },
            "cid"
        );
        // The grid ignores reloads of its own making, so the field is patched by hand.
        expect(multiInput.current?.values).toEqual([ "alpha", "beta" ]);
    });

    it("adds a select option to the definition itself, the field offering it from then on", async () => {
        const note = buildNote({ title: "Task", "#label:status": "promoted,multi,select,options=Todo;Done" });
        mount(note);

        expect(multiInput.current?.options).toEqual([ "Todo", "Done" ]);

        await act(async () => (multiInput.current?.onCreateOption as (option: string) => Promise<void>)("Blocked"));

        // Written back to the very attribute declaring the field, options and the rest of it intact.
        expect(serverPutMock).toHaveBeenCalledWith(
            `notes/${note.noteId}/attribute`,
            expect.objectContaining({ name: "label:status", value: expect.stringContaining("Blocked") }),
            "cid"
        );
        expect(multiInput.current?.options).toEqual([ "Todo", "Done", "Blocked" ]);
    });

    it("creates an option of a select that holds one value, and picks it", async () => {
        const note = buildNote({
            title: "Task", "#label:status": "promoted,single,select,options=Todo;Done",
            "#status": "Todo"
        });
        mount(note);
        const input = container.querySelector<HTMLInputElement>(".label-select-combobox");
        if (!input) throw new Error("The select has no field.");
        await act(async () => {
            input.focus();
            input.value = "Blocked";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const entry = await vi.waitFor(() => {
            const [ found, ...rest ] = document
                .querySelectorAll<HTMLElement>(".form-autocomplete-item");
            expect(found?.querySelector(".select-create-option")).toBeTruthy();
            expect(rest).toEqual([]);
            return found;
        });
        await act(async () => entry.click());
        const written = () => serverPutMock.mock.calls
            .map((call) => (call as unknown as [ string, { name: string, value: string } ])[1])
            .map(({ name, value }) => [ name, value.includes("Blocked") ]);
        await vi.waitFor(() =>
            expect(written()).toEqual([ [ "label:status", true ], [ "status", true ] ]));
    });

    it("changes only the field that was edited, beside others of its kind", async () => {
        const note = buildNote({
            title: "Task",
            "#label:tags": "promoted,multi,text", "#tags": "alpha",
            "#label:status": "promoted,multi,select,options=Todo;Done", "#status": "Todo",
            "#label:phase": "promoted,multi,select,options=First"
        });
        mount(note);
        const fieldOf = (test: (props: Record<string, unknown>) => boolean) => {
            const props = [ ...multiInput.fields.values() ].find(test);
            if (!props) throw new Error("the field did not render");
            return props;
        };
        const status = () => fieldOf(({ options }) => String(options).startsWith("Todo"));
        const phase = () => fieldOf(({ options }) => String(options).startsWith("First"));
        const tags = () => fieldOf(({ labelType }) => labelType === "text");

        await act(async () => (
            status().onCommit as (values: string[]) => Promise<void>)([ "Todo", "Done" ]));
        await act(async () => (
            phase().onCreateOption as (option: string) => Promise<void>)("Second"));
        expect([ tags().values, status().values, phase().values ])
            .toEqual([ [ "alpha" ], [ "Todo", "Done" ], [] ]);
        expect([ tags().options, status().options, phase().options ])
            .toEqual([ undefined, [ "Todo", "Done" ], [ "First", "Second" ] ]);
    });

    it("writes a multi relation's targets by name, as it writes a label's values", async () => {
        const target = buildNote({ title: "Alpha" });
        const other = buildNote({ title: "Beta" });
        const note = buildNote({ title: "Task", "#relation:crew": "promoted,multi", "~crew": target.noteId });
        mount(note);

        expect(relationInput.current?.values).toEqual([ target.noteId ]);

        await act(async () => (relationInput.current?.onCommit as (values: string[]) => Promise<void>)([ target.noteId, other.noteId ]));

        expect(serverPutMock).toHaveBeenCalledWith(
            `notes/${note.noteId}/attribute`,
            { attributeId: undefined, type: "relation", name: "crew", value: other.noteId },
            "cid"
        );
        expect(relationInput.current?.values).toEqual([ target.noteId, other.noteId ]);
    });

    it("saves a commit of each date and time kind, the empty string included", async () => {
        options.set("formattingLocale", "en");
        const note = buildNote({
            title: "Task",
            "#label:due": "promoted,single,date", "#due": "2026-12-17",
            "#label:meeting": "promoted,single,datetime",
            "#label:alarm": "promoted,single,time", "#alarm": "09:00"
        });
        mount(note);

        await typeInto(pickerFieldOf(container, "due"), "12/20/2026");
        expect(serverPutMock).not.toHaveBeenCalled();
        for (const [ name, text, value ] of [
            [ "due", "12/20/2026", "2026-12-20" ],
            [ "meeting", "12/20/2026, 7:30 AM", "2026-12-20T07:30" ],
            [ "alarm", "7:30", "07:30" ],
            [ "due", "", "" ]
        ]) {
            await commitText(pickerFieldOf(container, name), text);
            expect(serverPutMock, `${name} ${text}`).toHaveBeenLastCalledWith(
                `notes/${note.noteId}/attribute`, expect.objectContaining({ name, value }), "cid");
        }
        expect(serverPutMock).toHaveBeenCalledTimes(4);
    });

    it("shows a committed time at once, and the stored one again when the save fails", async () => {
        options.set("formattingLocale", "en");
        const note = buildNote({
            title: "Task", "#label:alarm": "promoted,single,time", "#alarm": "09:00"
        });
        mount(note);
        const alarm = pickerFieldOf(container, "alarm");

        let answer = () => {};
        serverPutMock.mockImplementationOnce(() => new Promise((resolve) => {
            answer = () => resolve({ attributeId: "newAttributeId" });
        }));
        await commitText(alarm, "7:30");
        expect(textOf(alarm)).toBe("7:30 AM");
        await act(async () => answer());
        expect(textOf(alarm)).toBe("7:30 AM");

        serverPutMock.mockRejectedValueOnce(new Error("Refused"));
        await commitText(alarm, "8:15");
        expect(serverPutMock).toHaveBeenLastCalledWith(
            `notes/${note.noteId}/attribute`, expect.objectContaining({ value: "08:15" }), "cid");
        expect(textOf(alarm)).toBe("7:30 AM");
    });
});

describe("PromotedAttributes", () => {
    let container: HTMLElement;
    /** What the widget subscribed to, for handing it a reload as the real component tree would. */
    let handlers: Map<string, (data: unknown) => void>;

    beforeEach(() => {
        vi.clearAllMocks();
        multiInput.current = null;
        serverGetMock.mockResolvedValue([]);
        handlers = new Map();
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    function mount(note: FNote, omit?: readonly string[]) {
        shownNote.current = note;
        const parent = {
            componentId: "cid",
            registerHandler: (name: string, callback: (data: unknown) => void) => handlers.set(name, callback),
            removeHandler: () => {}
        } as unknown as Component;
        act(() => render(
            <ParentComponent.Provider value={parent}>
                <PromotedAttributes omit={omit} />
            </ParentComponent.Provider>,
            container
        ));
    }

    it("builds the fields the note's definitions ask for, and rebuilds on a change made elsewhere", () => {
        const note = buildNote({ title: "Task", "#label:tags": "promoted,multi,text", "#tags": "alpha" });
        mount(note);

        expect(container.querySelectorAll(".promoted-attribute-cell")).toHaveLength(1);
        expect(multiInput.current?.values).toEqual([ "alpha" ]);

        // Another client fills a value in: the reload reaches the grid, which rereads the note.
        hold(note, "label", "tags", "beta");
        const loadResults = {
            getAttributeRows: () => [ {
                noteId: note.noteId, type: "label", name: "tags", value: "beta", isInheritable: false
            } ]
        } as unknown as LoadResults;
        act(() => handlers.get("entitiesReloaded")?.({ loadResults }));

        expect(multiInput.current?.values).toEqual([ "alpha", "beta" ]);
    });

    /** A host showing a value better than a field would says so by name — see the geo map's pane. */
    it("leaves out the definitions the host names, and keeps the rest", () => {
        const note = buildNote({
            title: "Place",
            "#label:geolocation": "promoted,single,text",
            "#geolocation": "1,2",
            "#label:visited": "promoted,single,text",
            "#visited": "yes"
        });
        mount(note, [ "geolocation" ]);

        const names = [ ...container.querySelectorAll(".promoted-attribute-cell > label") ]
            .map((label) => label.textContent);
        expect(names).toEqual([ "visited" ]);
    });

    it("keeps the grid empty for a table view, whose cells already edit the same fields", () => {
        const note = buildNote({
            title: "Grid", "#viewType": "table",
            "#label:tags": "promoted,multi,text", "#tags": "alpha"
        });
        mount(note);

        expect(container.querySelectorAll(".promoted-attribute-cell")).toHaveLength(0);
    });
});


describe("PromotedAttributesContent rendering", () => {
    let note: FNote;

    beforeEach(() => {
        vi.clearAllMocks();
        serverGetMock.mockResolvedValue([]);
        serverPutMock.mockResolvedValue({ attributeId: "newAttributeId" });
        note = buildNote({ title: "Host note" });
    });

    it("renders no container when there are no cells", async () => {
        const emptyContainer = await renderCells(note, []);
        expect(emptyContainer.querySelector(".promoted-attributes-widget")).not.toBeNull();
        expect(emptyContainer.querySelector(".promoted-attributes-container")).toBeNull();

        // `undefined` (not yet loaded) behaves the same way.
        const pendingContainer = await renderCells(note, undefined as never);
        expect(pendingContainer.querySelector(".promoted-attributes-container")).toBeNull();
    });

    it("renders one cell per entry, with a label bound to the input", async () => {
        const container = await renderCells(note, [
            buildCell(note, { name: "first", uniqueId: "a" }),
            buildCell(note, { name: "second", uniqueId: "b" })
        ]);

        const cells = container.querySelectorAll(".promoted-attribute-cell");
        expect(cells).toHaveLength(2);

        const label = container.querySelector("label");
        const input = container.querySelector<HTMLInputElement>("input.promoted-attribute-input");
        expect(label?.textContent).toBe("first");
        expect(label?.getAttribute("for")).toBe(input?.id);
        expect(input?.id).toBeTruthy();
    });

    it("prefers the promoted alias over the raw attribute name", async () => {
        const container = await renderCells(note, [
            buildCell(note, { name: "rawName", definition: { promotedAlias: "Friendly name" } })
        ]);

        expect(container.querySelector("label")?.textContent).toBe("Friendly name");
    });

    it("maps each label type onto the matching input type", async () => {
        const cases: Array<[DefinitionObject["labelType"], string]> = [
            [ "text", "text" ],
            [ "number", "number" ],
            [ "boolean", "checkbox" ],
            [ "url", "url" ]
        ];

        for (const [ labelType, expectedInputType ] of cases) {
            const container = await renderCells(note, [
                buildCell(note, { definition: { labelType }, uniqueId: `cell-${labelType}` })
            ]);
            const input = container.querySelector<HTMLInputElement>("input.promoted-attribute-input");
            expect(input?.getAttribute("type"), `labelType=${labelType}`).toBe(expectedInputType);
            expect(container.querySelector(".promoted-attribute-cell")?.className)
                .toContain(`promoted-attribute-label-${labelType}`);
        }
    });

    it("edits a date, a date with a time and a time in fields bound to their labels", async () => {
        options.set("formattingLocale", "en");
        const container = await renderCells(note, [
            buildCell(note, {
                name: "due", definition: { labelType: "date" }, value: "2026-12-17", uniqueId: "a"
            }),
            buildCell(note, {
                name: "meeting", definition: { labelType: "datetime" }, value: "2026-12-17T14:30",
                uniqueId: "b"
            }),
            buildCell(note, {
                name: "alarm", definition: { labelType: "time" }, value: "09:00", uniqueId: "c"
            })
        ]);

        for (const [ name, kind, text ] of [
            [ "due", ".date-input:not(.has-time)", "12/17/2026" ],
            [ "meeting", ".date-input.has-time", "12/17/2026, 2:30 PM" ],
            [ "alarm", ".time-input", "9:00 AM" ]
        ]) {
            const input = pickerFieldOf(container, name);
            expect(input.closest(kind), name).not.toBeNull();
            expect(container.querySelector(`label[for="${input.id}"]`)?.textContent, name)
                .toBe(name);
            expect(textOf(input), name).toBe(text);
            expect(input.getAttribute("tabindex"), name).toBe("210");
        }
        expect(container.querySelector("input[type=date], input[type=datetime-local], "
            + "input[type=time]")).toBeNull();
    });

    it("renders a textarea instead of an input for the textarea label type", async () => {
        const container = await renderCells(note, [
            buildCell(note, { definition: { labelType: "textarea" }, value: "long text" })
        ]);

        const textarea = container.querySelector<HTMLTextAreaElement>("textarea.promoted-attribute-input");
        expect(textarea).not.toBeNull();
        expect(container.querySelector("input.promoted-attribute-input")).toBeNull();
        expect(textarea?.value).toBe("long text");
    });

    it("derives the number step from the configured precision", async () => {
        const twoDecimals = await renderCells(note, [
            buildCell(note, { definition: { labelType: "number", numberPrecision: 2 } })
        ]);
        expect(twoDecimals.querySelector("input.promoted-attribute-input")?.getAttribute("step")).toBe("0.01");

        // With no precision declared the field is left to the browser's default stepping rather
        // than being pinned to a step of its own.
        const noPrecision = await renderCells(note, [
            buildCell(note, { definition: { labelType: "number" }, uniqueId: "no-precision" })
        ]);
        expect(noPrecision.querySelector("input.promoted-attribute-input")?.getAttribute("step")).toBeNull();
    });

    it("moves the label after the checkbox for boolean attributes and reflects the checked state", async () => {
        const container = await renderCells(note, [
            buildCell(note, { definition: { labelType: "boolean" }, value: "true" })
        ]);

        const checkbox = container.querySelector<HTMLInputElement>("input[type=checkbox]");
        expect(checkbox?.checked).toBe(true);
        // The boolean branch wraps the input in a `.tn-checkbox` label rather than preceding it.
        expect(container.querySelector("label.tn-checkbox")).not.toBeNull();

        const unchecked = await renderCells(note, [
            buildCell(note, { definition: { labelType: "boolean" }, value: "false", uniqueId: "unchecked" })
        ]);
        expect(unchecked.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(false);
    });

    it("renders a single colour picker for a colour attribute", async () => {
        const container = await renderCells(note, [
            buildCell(note, { definition: { labelType: "color" }, value: "#123456" })
        ]);

        const pickers = container.querySelectorAll<HTMLInputElement>("input[type=color]");
        expect(pickers).toHaveLength(1);
        expect(pickers[0]?.value).toBe("#123456");
        expect(container.querySelector(".color-picker")).toBeNull();
        // The raw input is kept but hidden, the picker drives the value.
        expect(container.querySelector("input.promoted-attribute-input")?.getAttribute("type")).toBe("hidden");
    });

    it("renders an open-link button for url attributes and opens the current value", async () => {
        const container = await renderCells(note, [
            buildCell(note, { definition: { labelType: "url" }, value: "https://example.com" })
        ]);

        const input = container.querySelector<HTMLInputElement>("input.promoted-attribute-input");
        expect(input?.getAttribute("type")).toBe("url");

        const openButton = container.querySelector<HTMLElement>(".open-external-link-button");
        expect(openButton).not.toBeNull();

        const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
        openButton?.click();
        expect(windowOpen).toHaveBeenCalledWith("https://example.com", "_blank");

        windowOpen.mockRestore();
    });

    it("does not open a blank tab for a url attribute with no value", async () => {
        const container = await renderCells(note, [
            buildCell(note, { definition: { labelType: "url" }, value: "", uniqueId: "empty-url" })
        ]);

        const windowOpen = vi.spyOn(window, "open").mockImplementation(() => null);
        container.querySelector<HTMLElement>(".open-external-link-button")?.click();
        expect(windowOpen).not.toHaveBeenCalled();
        windowOpen.mockRestore();
    });

    it("renders the note autocomplete for relation attributes", async () => {
        const container = await renderCells(note, [
            buildCell(note, { type: "relation", value: "targetNoteId" })
        ]);

        expect(container.querySelector(".promoted-attribute-cell")?.className)
            .toContain("promoted-attribute-relation");
        const input = container.querySelector<HTMLInputElement>(".note-autocomplete-stub");
        expect(input?.value).toBe("targetNoteId");
        // 200 plus the definition's position, as the label fields around it have.
        expect(input?.getAttribute("tabindex")).toBe("210");
    });

    it("logs an error for an unknown attribute type and renders no input", async () => {
        const container = await renderCells(note, [
            buildCell(note, { type: "bogus" as never })
        ]);

        expect(logErrorMock).toHaveBeenCalledOnce();
        expect(container.querySelector(".promoted-attribute-input")).toBeNull();
    });

    it("persists a changed value on blur and writes back the returned attribute id", async () => {
        const setCells = vi.fn();
        const container = await renderCells(note, [
            buildCell(note, { name: "myLabel", value: "before", attributeId: "" })
        ], setCells);

        const input = container.querySelector<HTMLInputElement>("input.promoted-attribute-input");
        expect(input).not.toBeNull();
        if (!input) return;

        await act(async () => {
            input.value = "after";
            // Preact delegates blur to focusout.
            input.dispatchEvent(new Event("focusout", { bubbles: true }));
        });

        expect(serverPutMock).toHaveBeenCalledWith(
            `notes/${note.noteId}/attribute`,
            { attributeId: "", type: "label", name: "myLabel", value: "after" },
            "test-component"
        );

        // The state updater merges the server-assigned id into the matching cell.
        const updater = setCells.mock.calls[0][0] as (prev: CellLike[]) => CellLike[];
        const updated = updater([ buildCell(note, { name: "myLabel", uniqueId: "cell-1" }) ]);
        expect(updated[0].valueAttr.attributeId).toBe("newAttributeId");
        expect(updated[0].valueAttr.value).toBe("after");
    });

    it("skips the server round-trip when the value did not change", async () => {
        const container = await renderCells(note, [
            buildCell(note, { value: "unchanged" })
        ]);

        const input = container.querySelector<HTMLInputElement>("input.promoted-attribute-input");
        if (!input) return;
        await act(async () => {
            input.dispatchEvent(new Event("focusout", { bubbles: true }));
        });

        expect(serverPutMock).not.toHaveBeenCalled();
    });

    it("sends the checkbox state rather than its value for boolean attributes", async () => {
        const container = await renderCells(note, [
            buildCell(note, { name: "flag", definition: { labelType: "boolean" }, value: "false" })
        ]);

        const checkbox = container.querySelector<HTMLInputElement>("input[type=checkbox]");
        if (!checkbox) return;
        await act(async () => {
            checkbox.checked = true;
            checkbox.dispatchEvent(new Event("focusout", { bubbles: true }));
        });

        expect(serverPutMock).toHaveBeenCalledWith(
            `notes/${note.noteId}/attribute`,
            expect.objectContaining({ name: "flag", value: "true" }),
            "test-component"
        );
    });

    it("offers the values a text label's name holds, committing a pick once the field is left", async () => {
        serverGetMock.mockResolvedValue([ "alpha", "beta" ]);
        const container = await renderCells(note, [
            buildCell(note, { name: "tags", definition: { labelType: "text" } })
        ]);

        const input = container.querySelector<HTMLInputElement>("input.promoted-attribute-input");
        expect(input).not.toBeNull();
        await act(async () => input?.focus());
        const items = await settleDropdown();
        expect(serverGetMock).toHaveBeenCalledWith("attribute-values/tags");
        expect(items.map((item) => item.textContent)).toEqual([ "alpha", "beta" ]);

        await act(async () => (items[1] as HTMLElement | undefined)?.click());
        expect(input?.value).toBe("beta");
        expect(serverPutMock).not.toHaveBeenCalled();

        await act(async () => {
            input?.dispatchEvent(new Event("focusout", { bubbles: true }));
        });
        expect(serverPutMock).toHaveBeenCalledWith(
            `notes/${note.noteId}/attribute`,
            expect.objectContaining({ name: "tags", value: "beta" }),
            "test-component"
        );
    });

    it("offers no values in a field of another type", async () => {
        serverGetMock.mockResolvedValue([ "1", "2" ]);
        const container = await renderCells(note, [
            buildCell(note, { name: "size", definition: { labelType: "number" } })
        ]);

        const input = container.querySelector<HTMLInputElement>("input.promoted-attribute-input");
        expect(input).not.toBeNull();
        await act(async () => input?.focus());
        expect(await settleDropdown()).toEqual([]);
        expect(serverGetMock).not.toHaveBeenCalled();
    });

    it("hands a multi text field the values the name holds, and the other kinds none", async () => {
        serverGetMock.mockResolvedValue([ "alpha", "beta" ]);
        const held = (definition: DefinitionObject, name: string) =>
            [ { ...buildCell(note, { name, definition, uniqueId: name }), values: [] } ];

        await renderCells(note, held({ labelType: "text" }, "tags"));
        const source = multiInput.current?.source as (query: string) => Promise<string[]>;
        // useLabelValueSuggestions requests the values on the first query, not when the grid
        // renders.
        expect(serverGetMock).not.toHaveBeenCalledWith("attribute-values/tags");
        expect(await source("al")).toEqual([ "alpha" ]);
        expect(serverGetMock).toHaveBeenCalledWith("attribute-values/tags");

        // MultiLabelInput passes the source for `text` alone; a select offers its declared
        // options instead.
        await renderCells(note, held({ labelType: "number" }, "size"));
        expect(multiInput.current?.source).toBeUndefined();
        await renderCells(note, held({ labelType: "select", selectOptions: [ "Todo" ] }, "status"));
        expect(multiInput.current?.source).toBeUndefined();
    });
});

describe("usePromotedAttributeData", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("returns no cells without a note, outside the default view mode, or for table views", async () => {
        expect(await collectCells(null)).toEqual([]);

        const note = buildNote({ title: "Plain", "#label:foo": "promoted" });
        expect(await collectCells(note, { viewScope: { viewMode: "attachments" } })).toEqual([]);

        const tableNote = buildNote({ title: "Table", "#label:foo": "promoted", "#viewType": "table" });
        expect(await collectCells(tableNote)).toEqual([]);
    });

    it("builds a cell per promoted definition, ignoring non-promoted ones", async () => {
        const note = buildNote({
            title: "Definitions",
            "#label:promotedOne": "promoted,text",
            "#label:notPromoted": "text",
            "#promotedOne": "a value"
        });

        const cells = await collectCells(note);

        expect(cells).toHaveLength(1);
        expect(cells?.[0].valueName).toBe("promotedOne");
        expect(cells?.[0].valueAttr.value).toBe("a value");
        expect(cells?.[0].definition.labelType).toBe("text");
        expect(cells?.[0].uniqueId).toBeTruthy();
    });

    it("synthesises an empty cell when a promoted definition has no value yet", async () => {
        const note = buildNote({ title: "No value", "#label:empty": "promoted,text" });

        const cells = await collectCells(note);

        expect(cells).toHaveLength(1);
        expect(cells?.[0].valueAttr.value).toBe("");
        // A blank attribute id marks it as not yet persisted.
        expect(cells?.[0].valueAttr.attributeId).toBe("");
    });

    it("keeps every value for multi multiplicity but only the first for single", async () => {
        // A multi definition is one field holding the whole set as chips, so the values land in
        // `values` rather than in a cell apiece.
        const multiNote = buildNote({ title: "Multi", "#label:tag": "promoted,multi,text", "#tag": "first" });
        hold(multiNote, "label", "tag", "second");
        const multiCells = await collectCells(multiNote);
        expect(multiCells).toHaveLength(1);
        expect(multiCells?.[0].values).toEqual([ "first", "second" ]);

        const singleNote = buildNote({ title: "Single", "#label:tag": "promoted,single,text", "#tag": "first" });
        hold(singleNote, "label", "tag", "second");
        const singleCells = await collectCells(singleNote);
        expect(singleCells?.map((cell) => cell.valueAttr.value)).toEqual([ "first" ]);
    });

    it("builds relation cells from relation definitions", async () => {
        const target = buildNote({ title: "Target" });
        const note = buildNote({
            title: "With relation",
            "#relation:link": "promoted",
            "~link": target.noteId
        });

        const cells = await collectCells(note);

        expect(cells).toHaveLength(1);
        expect(cells?.[0].valueAttr.type).toBe("relation");
        expect(cells?.[0].valueAttr.value).toBe(target.noteId);
    });

    it("returns no cells when promoted attributes are hidden", async () => {
        const note = buildNote({
            title: "Hidden",
            "#label:foo": "promoted,text",
            "#hidePromotedAttributes": "true"
        });

        expect(await collectCells(note)).toEqual([]);
    });
});

interface CellLike {
    uniqueId: string;
    definitionAttr: FAttribute;
    definition: DefinitionObject;
    valueAttr: { attributeId: string; type: string; name: string; value: string; noteId?: string };
    valueName: string;
    values?: string[];
}

/** Builds a definition attribute + matching value cell, mirroring what `usePromotedAttributeData` produces. */
function buildCell(note: FNote, {
    name = "myLabel",
    type = "label",
    value = "",
    definition = {},
    attributeId = "valueAttrId",
    uniqueId = "cell-1"
}: {
    name?: string;
    type?: "label" | "relation";
    value?: string;
    definition?: DefinitionObject;
    attributeId?: string;
    uniqueId?: string;
} = {}): CellLike {
    const definitionAttr = new FAttribute(froca, {
        noteId: note.noteId,
        attributeId: `${uniqueId}-def`,
        type: "label",
        name: `${type}:${name}`,
        value: "promoted",
        position: 10,
        isInheritable: false
    });
    // `definition` drives every render branch, so inject it directly rather than round-tripping
    // through the definition-string parser.
    definitionAttr.getDefinition = () => ({ isPromoted: true, ...definition });

    return {
        uniqueId,
        definitionAttr,
        definition: { isPromoted: true, ...definition },
        valueAttr: { attributeId, type, name, value, noteId: note.noteId },
        valueName: name
    };
}

async function renderCells(note: FNote, cells: CellLike[], setCells = vi.fn()) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <PromotedAttributesContent
                note={note}
                componentId="test-component"
                cells={cells as never}
                setCells={setCells}
            />);
        // Let the text-autocomplete server fetch settle.
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (!container) throw new Error("render produced no container");
    return container;
}

/** The text field of the date or time field that edits the label `name`. */
function pickerFieldOf(container: HTMLElement, name: string) {
    const input = container.querySelector<HTMLInputElement>(
        `.picker-input input[data-attribute-name="${name}"]`);
    if (!input) throw new Error(`No date or time field for ${name}`);
    return input;
}

async function typeInto(input: HTMLInputElement, text: string) {
    await act(async () => {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

/** Types `text` into a date or time field, then commits it with Enter. */
async function commitText(input: HTMLInputElement, text: string) {
    await typeInto(input, text);
    await act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Enter", bubbles: true, cancelable: true
        }));
    });
}

/** The text of a date or time field. US English can put a narrow no-break space before AM. */
function textOf(input: HTMLInputElement) {
    return input.value.replace(/\s/g, " ");
}

/** Lets the debounced lookup run, then returns the rows of the list portaled to the body. */
async function settleDropdown() {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
    });
    return [ ...document.querySelectorAll(".form-autocomplete-dropdown li") ];
}

/** Runs the hook against a real note and returns the cells it derived. */
async function collectCells(note: FNote | null | undefined, context: unknown = { viewScope: { viewMode: "default" } }) {
    let cells: CellLike[] | undefined;

    function Probe() {
        const [ derived ] = usePromotedAttributeData(note, "test-component", context as never);
        cells = derived as CellLike[] | undefined;
        return null;
    }

    await act(async () => {
        renderInto(<Probe />);
        await new Promise((resolve) => setTimeout(resolve, 0));
    });

    return cells;
}
/** Gives the note another attribute under a name it already carries, which one literal cannot. */
function hold(note: FNote, type: "label" | "relation", name: string, value: string, position = 100) {
    const attributeId = randomString(12);
    const attribute = new FAttribute(froca, {
        noteId: note.noteId,
        attributeId,
        type,
        name,
        value,
        position,
        isInheritable: false
    });

    froca.attributes[attributeId] = attribute;
    note.attributes.push(attributeId);
    noteAttributeCache.attributes[note.noteId]?.push(attribute);
}
