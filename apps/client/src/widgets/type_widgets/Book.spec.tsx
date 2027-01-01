import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

vi.mock("../note_bars/CollectionProperties", () => ({
    default: () => <div className="properties-stub" />
}));

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import Book from "./Book";

describe("Book", () => {
    it("explains an empty collection only for the views that show nothing themselves", () => {
        const hasHint = (note: FNote) => !!mount(note).container.querySelector(".no-items");
        const empty = (viewType: string) => buildNote({
            title: "Empty", type: "book", "#viewType": viewType
        });

        expect(hasHint(buildNote({ title: "Default", type: "book" }))).toBe(true);
        expect(hasHint(empty("list"))).toBe(true);
        expect(hasHint(empty("grid"))).toBe(true);
        expect(hasHint(empty("calendar"))).toBe(false);
        expect(hasHint(buildNote({
            title: "Filled", type: "book", children: [ { title: "Child" } ]
        }))).toBe(false);
    });

    it("drops the hint once the collection itself gets a child", () => {
        const note = buildNote({ title: "Empty", type: "book" });
        const { container, parent } = mount(note);
        const hasHint = () => !!container.querySelector(".no-items");
        expect(hasHint()).toBe(true);
        note.addChild("child", "branch", false);

        act(() => void parent.handleEvent("entitiesReloaded", {
            loadResults: branchChange("elsewhere")
        }));
        expect(hasHint()).toBe(true);

        act(() => void parent.handleEvent("entitiesReloaded", {
            loadResults: branchChange(note.noteId)
        }));
        expect(hasHint()).toBe(false);
    });
});

function mount(note: FNote) {
    const parent = new Component();
    let container = document.createElement("div");
    act(() => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <Book
                    note={note} viewScope={undefined} ntxId="pane"
                    parentComponent={parent} noteContext={undefined}
                />
            </ParentComponent.Provider>
        );
    });
    return { container, parent };
}

function branchChange(parentNoteId: string) {
    const loadResults = new LoadResults([ {
        entityName: "branches",
        entityId: "branch",
        entity: { branchId: "branch", noteId: "child", parentNoteId }
    } as unknown as ConstructorParameters<typeof LoadResults>[0][number] ]);
    loadResults.addBranch("branch", "other");
    return loadResults;
}
