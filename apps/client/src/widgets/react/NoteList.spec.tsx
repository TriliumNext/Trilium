import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import NoteList, { NoteListWithLinks } from "./NoteList";

describe("NoteList", () => {
    it("lists the titles of notes, or of the notes that branches hold", async () => {
        const parent = buildNote({ title: "Parent", children: [
            { id: "first", title: "First" }, { id: "second", title: "Second" }
        ] });
        const byNote = renderInto(<NoteList noteIds={[ "second", "first" ]} />);
        await vi.waitFor(() => expect(itemsOf(byNote)).toEqual([ "Second", "First" ]));

        const [ branch ] = parent.getChildBranches();
        const byBranch = renderInto(<NoteList branchIds={[ branch.branchId ]} />);
        await vi.waitFor(() => expect(itemsOf(byBranch)).toEqual([ "First" ]));

        const empty = renderInto(<NoteList />);
        await act(async () => {});
        expect(itemsOf(empty)).toEqual([]);
    });

    it("links each note with its icon, without a preview", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "linked", title: "Linked", "#iconClass": "bx bx-star" }
        ] });
        const container = renderInto(<NoteListWithLinks noteIds={[ "linked" ]} />);
        const link = await vi.waitFor(() => {
            const found = container.querySelector("li a");
            if (!found) throw new Error("The list has no link yet.");
            return found;
        });
        expect(link.getAttribute("href")).toContain("linked");
        expect(link.classList.contains("no-tooltip-preview")).toBe(true);
        expect(container.querySelector("li .bx-star")).not.toBeNull();
    });

    function itemsOf(container: Element) {
        return [ ...container.querySelectorAll("li") ].map((item) => item.textContent);
    }
});
