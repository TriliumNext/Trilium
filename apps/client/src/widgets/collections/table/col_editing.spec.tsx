import { render } from "preact";
import { act } from "preact/test-utils";
import type { Tabulator } from "tabulator-tables";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import type { Attribute } from "../../../services/attribute_parser";
import attributes from "../../../services/attributes";
import { executeBulkActions } from "../../../services/bulk_action";
import dialog from "../../../services/dialog";
import { buildNote } from "../../../test/easy-froca";
import type AttributeDetailWidget from "../../attribute_widgets/attribute_detail";
import { ParentComponent } from "../../react/react_utils";
import useColTableEditing from "./col_editing";

vi.mock("../../../services/bulk_action", () => ({ executeBulkActions: vi.fn() }));

describe("useColTableEditing", () => {
    let container: HTMLElement | undefined;
    /** The changes made, in order, along with where the table stopped and resumed redrawing. */
    let log: unknown[][];

    beforeEach(() => {
        log = [];
        vi.spyOn(attributes, "setLabel")
            .mockImplementation(async (...args) => { log.push([ "setLabel", ...args ]); });
        vi.spyOn(attributes, "removeOwnedLabelByName").mockImplementation(async (_note, name) => {
            log.push([ "removeLabel", name ]);
            return true;
        });
        vi.mocked(executeBulkActions).mockImplementation(async (noteIds, actions, options) => {
            log.push([ "bulk", noteIds, actions, options ]);
        });
    });

    afterEach(() => {
        const mounted = container;
        if (mounted) {
            act(() => render(null, mounted));
            mounted.remove();
            container = undefined;
        }
        vi.restoreAllMocks();
    });

    function mount({ hasTable = true } = {}) {
        const showAttributeDetail = vi.fn();
        const parent = {} as Record<string, (data?: unknown) => unknown>;
        const note = buildNote({
            title: "Collection",
            "#label:status": "promoted,single,text",
            "#relation:owner(inheritable)": "promoted,single"
        });
        const columns = [ "first", "second", "third" ].map((id) => ({ id }));
        const table = {
            getColumns: () => columns,
            blockRedraw: () => log.push([ "block" ]),
            restoreRedraw: () => log.push([ "restore" ])
        } as unknown as Tabulator;
        const newAttributePosition = { current: undefined as number | undefined };
        let reset = () => {};

        function Probe() {
            reset = useColTableEditing(
                { current: hasTable ? table : null },
                { showAttributeDetail } as unknown as AttributeDetailWidget,
                note,
                newAttributePosition
            ).resetNewAttributePosition;
            return null;
        }

        const host = document.createElement("div");
        container = host;
        document.body.appendChild(host);
        act(() => render(
            <ParentComponent.Provider value={parent as unknown as Component}>
                <Probe />
            </ParentComponent.Provider>,
            host
        ));
        return {
            parent, showAttributeDetail, note, columns, newAttributePosition, reset: () => reset(),
            /** Saves `attribute` from the attribute editor, opened on `field` if it exists. */
            async save(attribute: Attribute, field?: string) {
                parent.addNewTableColumnCommand(
                    field ? { columnToEdit: { getField: () => field } } : {});
                await parent.updateAttributeListCommand({ attributes: [ attribute ] });
                await parent.saveAttributesCommand();
            }
        };
    }

    it("offers the multiple values toggle when adding or editing a column", () => {
        const { parent, showAttributeDetail } = mount();
        const column = { getField: () => "labels.status" };

        parent.addNewTableColumnCommand({});
        parent.addNewTableColumnCommand({ columnToEdit: column });

        expect(showAttributeDetail).toHaveBeenCalledTimes(2);
        for (const [ opts ] of showAttributeDetail.mock.calls) {
            expect(opts.hideMultiplicity).toBeFalsy();
        }
        expect(showAttributeDetail.mock.calls[1][0].attribute.name).toBe("label:status");
    });

    it("starts a new column as an inheritable definition of the kind asked for", () => {
        const { parent, showAttributeDetail } = mount();
        parent.addNewTableColumnCommand({});
        parent.addNewTableColumnCommand({ type: "relation" });
        // The column of a definition that is gone starts a new one too.
        parent.addNewTableColumnCommand({ columnToEdit: { getField: () => "labels.gone" } });

        const names = showAttributeDetail.mock.calls.map(([ opts ]) => opts.attribute.name);
        expect(names).toEqual([ "label:myLabel", "relation:myLabel", "label:myLabel" ]);
        expect(showAttributeDetail.mock.calls[0][0].attribute).toMatchObject({
            type: "label", value: "promoted,single,text", isInheritable: true
        });
    });

    it("puts a new column before or after the one it is added from, until it is reset", () => {
        const { parent, columns, newAttributePosition, reset } = mount();
        parent.addNewTableColumnCommand({ referenceColumn: columns[1], direction: "before" });
        expect(newAttributePosition.current).toBe(1);
        // "Add column to the left" names no direction.
        parent.addNewTableColumnCommand({ referenceColumn: columns[2] });
        expect(newAttributePosition.current).toBe(2);
        parent.addNewTableColumnCommand({ referenceColumn: columns[1], direction: "after" });
        expect(newAttributePosition.current).toBe(2);
        parent.addNewTableColumnCommand({ referenceColumn: columns[0], direction: "after" });
        expect(newAttributePosition.current).toBe(1);
        parent.addNewTableColumnCommand({});
        expect(newAttributePosition.current).toBeUndefined();

        parent.addNewTableColumnCommand({ referenceColumn: columns[2], direction: "after" });
        reset();
        expect(newAttributePosition.current).toBeUndefined();
    });

    it("saves a new column as a definition on the collection", async () => {
        const { save, note } = mount();
        await save({
            type: "label", name: "label:priority", value: "promoted,single,number",
            isInheritable: true
        });
        expect(log).toEqual([
            [ "block" ],
            [ "setLabel", note.noteId, "label:priority", "promoted,single,number", true ],
            [ "restore" ]
        ]);
    });

    it("renames the values of every note below before it replaces the definition", async () => {
        const label = mount();
        await label.save({
            type: "label", name: "label:state", value: "promoted,single,text", isInheritable: false
        }, "labels.status");
        expect(log).toEqual([
            [ "block" ],
            [ "bulk", [ label.note.noteId ],
                [ { name: "renameLabel", oldLabelName: "status", newLabelName: "state" } ],
                { includeDescendants: true } ],
            [ "removeLabel", "label:status" ],
            [ "setLabel", label.note.noteId, "label:state", "promoted,single,text", false ],
            [ "restore" ]
        ]);
    });

    it("notices a rename typed into the attribute it handed to the editor", async () => {
        const { parent, showAttributeDetail, save, note } = mount();
        parent.addNewTableColumnCommand({ columnToEdit: { getField: () => "labels.status" } });
        const { attribute } = showAttributeDetail.mock.calls[0][0] as { attribute: Attribute };
        attribute.name = "label:state";
        await parent.updateAttributeListCommand({ attributes: [ attribute ] });
        await parent.saveAttributesCommand();
        expect(log.map(([ name ]) => name))
            .toEqual([ "block", "bulk", "removeLabel", "setLabel", "restore" ]);

        // A column added next is not taken for the edited one under another name.
        log.length = 0;
        await save({ type: "label", name: "label:other", value: "", isInheritable: true });
        expect(log).toEqual([
            [ "block" ], [ "setLabel", note.noteId, "label:other", "", true ], [ "restore" ]
        ]);
    });

    it("renames a relation column as a relation", async () => {
        const { save, note } = mount();
        await save({
            type: "label", name: "relation:author", value: "promoted,single", isInheritable: true
        }, "relations.owner");
        expect(log[1]).toEqual([ "bulk", [ note.noteId ],
            [ { name: "renameRelation", oldRelationName: "owner", newRelationName: "author" } ],
            { includeDescendants: true } ]);
        expect(log[2]).toEqual([ "removeLabel", "relation:owner" ]);
    });

    it("replaces the definition when its inheritance changes, but not its value", async () => {
        const { save } = mount();
        const definition: Attribute = {
            type: "label", name: "label:status", value: "promoted,multi,text", isInheritable: false
        };
        await save(definition, "labels.status");
        expect(log.map(([ name ]) => name)).toEqual([ "block", "setLabel", "restore" ]);

        log.length = 0;
        await save({ ...definition, isInheritable: true }, "labels.status");
        expect(log.map(([ name ]) => name))
            .toEqual([ "block", "removeLabel", "setLabel", "restore" ]);
    });

    it("redraws the table again when a rename fails, and keeps the old definition", async () => {
        const { save } = mount();
        vi.mocked(executeBulkActions).mockRejectedValueOnce(new Error("offline"));
        await expect(save({
            type: "label", name: "label:state", value: "", isInheritable: false
        }, "labels.status")).rejects.toThrow("offline");
        expect(log).toEqual([ [ "block" ], [ "restore" ] ]);
    });

    it("saves nothing without a changed attribute, nor once the column is reset", async () => {
        const { parent, reset } = mount();
        await parent.saveAttributesCommand();
        await parent.updateAttributeListCommand({
            attributes: [ { type: "label", name: "label:x", value: "" } ]
        });
        reset();
        await parent.saveAttributesCommand();
        expect(log).toEqual([]);
    });

    it("deletes a column with its values from every note below, once confirmed", async () => {
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
        const { parent, note } = mount();
        const columnToDelete = { getField: () => "labels.status" };
        await parent.deleteTableColumnCommand({ columnToDelete });
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(log).toEqual([]);

        confirm.mockResolvedValue(true);
        await parent.deleteTableColumnCommand({ columnToDelete });
        expect(log).toEqual([
            [ "block" ],
            [ "bulk", [ note.noteId ], [ { name: "deleteLabel", labelName: "status" } ],
                { includeDescendants: true } ],
            [ "removeLabel", "label:status" ],
            [ "restore" ]
        ]);

        log.length = 0;
        await parent.deleteTableColumnCommand({
            columnToDelete: { getField: () => "relations.owner" }
        });
        expect(log[1][2]).toEqual([ { name: "deleteRelation", relationName: "owner" } ]);
        expect(log[2]).toEqual([ "removeLabel", "relation:owner" ]);

        // A column that stands for no definition has nothing to delete.
        log.length = 0;
        await parent.deleteTableColumnCommand({ columnToDelete: { getField: () => "title" } });
        expect(log).toEqual([]);
    });
});
