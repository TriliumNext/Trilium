import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import froca from "../../services/froca";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import DeleteNotesDialog from "./delete_notes";

const server = vi.hoisted(() => ({
    get: vi.fn(async () => []),
    post: vi.fn()
}));

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/i18n")>(),
    t: (key: string, opts?: { count?: number }) => (opts?.count !== undefined ? `${key}:${opts.count}` : key)
}));
vi.mock("../../services/server", () => ({ default: server }));
vi.mock("../react/NoteLink", () => ({
    default: ({ notePath }: { notePath: string }) => <span className="note-link">{notePath}</span>
}));

describe("DeleteNotesDialog", () => {
    it("lists the notes to be deleted as read-only chips", async () => {
        const noteIdsToBeDeleted = [ "n1", "n2", "n3", "n4", "n5", "n6", "n7" ];
        server.post.mockResolvedValue({ brokenRelations: [], noteIdsToBeDeleted });
        const host = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={host}>
                <DeleteNotesDialog />
            </ParentComponent.Provider>
        );

        await act(async () => {
            await host.handleEventInChildren("showDeleteNotesDialog", {
                branchIdsToDelete: [ "b1" ], callback: vi.fn(), forceDeleteAllClones: false
            });
        });
        // The preview is requested once the dialog has taken the branches.
        for (let attempt = 0; attempt < 5; attempt++) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 1));
            });
        }
        expect(server.post).toHaveBeenCalledWith("delete-notes-preview", expect.anything());

        const chips = [ ...container.querySelectorAll(".delete-notes-dialog .note-chips .tn-chip .note-link") ];
        expect(chips.map((chip) => chip.textContent)).toStrictEqual([ "n1", "n2", "n3", "n4", "n5" ]);
        expect(container.querySelector(".note-chips .note-chips-more")?.textContent).toBe("note_chips.more:2");
        expect([ ...container.querySelectorAll<HTMLButtonElement>(".note-chips .tn-chip-remove") ].every((b) => b.disabled))
            .toBe(true);
    });
});

describe("the answer of DeleteNotesDialog", () => {
    let host: Component;
    let container: HTMLElement;

    beforeEach(() => {
        server.post.mockReset().mockResolvedValue({
            brokenRelations: [], noteIdsToBeDeleted: [ "cloned" ]
        });
        host = new Component();
        container = renderInto(
            <ParentComponent.Provider value={host}>
                <DeleteNotesDialog />
            </ParentComponent.Provider>
        );
    });

    afterEach(() => {
        server.post.mockReset();
    });

    it("carries what was picked, and starts from scratch the next time", async () => {
        buildClonedNote();
        const callback = await open([ "here_cloned" ]);
        await vi.waitFor(() => expect(switches()).toHaveLength(2));
        // The other two places are what the option would delete too.
        expect(container.textContent).toContain("delete_notes.delete_clones_description:2");
        expect(previewed()).toMatchObject({ deleteAllClones: false });

        server.post.mockResolvedValue({
            brokenRelations: [], noteIdsToBeDeleted: [ "cloned", "child" ]
        });
        await flip(0);
        expect(previewed()).toEqual({
            branchIdsToDelete: [ "here_cloned" ], deleteAllClones: true
        });
        await flip(1);
        expect(callback).not.toHaveBeenCalled();
        await press("delete_notes.delete");
        expect(callback.mock.calls[0]).toEqual([ {
            proceed: true, deleteAllClones: true, eraseNotes: true, noteCountToDelete: 2
        } ]);

        const again = await open([ "here_cloned" ]);
        await vi.waitFor(() => expect(switches()).toHaveLength(2));
        expect(switches().map(({ checked }) => checked)).toEqual([ false, false ]);
        await press("delete_notes.cancel");
        // The answer waits for Bootstrap to report the dialog as hidden.
        await act(async () => {
            container.querySelector(".delete-notes-dialog")
                ?.dispatchEvent(new Event("hidden.bs.modal"));
        });
        expect(again.mock.calls).toEqual([ [ { proceed: false } ] ]);
    });

    it("cannot keep the clones or the notes when the caller deletes them for good", async () => {
        buildClonedNote();
        await open([ "here_cloned", "there_cloned", "elsewhere_cloned" ], true);
        await vi.waitFor(() => expect(previewed()).toMatchObject({ deleteAllClones: true }));
        // No place is left out, so there is nothing to ask about the clones.
        const [ erase, ...others ] = switches();
        expect(others).toEqual([]);
        expect([ erase.checked, erase.disabled ]).toEqual([ true, true ]);
    });

    it("lists the relations that lose their target, and asks nothing without a branch",
        async () => {
        server.post.mockResolvedValue({
            brokenRelations: [
                { noteId: "source", name: "author", value: "target" },
                { noteId: "source", name: "empty", value: "" }
            ],
            noteIdsToBeDeleted: []
        });
        await open([ "missing" ]);
        await vi.waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
        expect([ ...container.querySelectorAll("tbody td") ].map((cell) => cell.textContent))
            .toEqual([ "source", "author", "target" ]);
        expect(container.querySelector(".muted-text")?.textContent)
            .toBe("delete_notes.no_note_to_delete");

        server.post.mockClear();
        await open([]);
        expect(server.post).not.toHaveBeenCalled();
    });

    /** A note in three places, the first of which is `here`. */
    function buildClonedNote() {
        const places = [ "here", "there", "elsewhere" ];
        for (const id of places) {
            buildNote({ id, title: id, children: [ { id: "cloned", title: "Cloned" } ] });
        }
        // Each `buildNote()` makes the child anew, with the last parent alone.
        for (const id of places) {
            froca.notes.cloned.addParent(id, `${id}_cloned`, false);
        }
    }

    async function open(branchIdsToDelete: string[], forceDeleteAllClones = false) {
        const callback = vi.fn();
        await act(async () => {
            await host.handleEventInChildren("showDeleteNotesDialog", {
                branchIdsToDelete, callback, forceDeleteAllClones
            });
        });
        await act(async () => {});
        return callback;
    }

    function previewed() {
        return server.post.mock.lastCall?.[1];
    }

    function switches() {
        return [ ...container.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ];
    }

    async function flip(index: number) {
        await act(async () => {
            switches()[index].dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {});
    }

    async function press(text: string) {
        const button = [ ...container.querySelectorAll<HTMLElement>(".modal-footer button") ]
            .find((entry) => entry.textContent?.trim() === text);
        if (!button) throw new Error(`The dialog has no ${text}.`);
        await act(async () => button.click());
    }
});
