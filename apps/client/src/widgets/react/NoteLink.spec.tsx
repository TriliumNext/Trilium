import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type { EntityChange } from "../../server_types";
import LoadResults from "../../services/load_results";
import { parseNavigationStateFromUrl } from "../../services/navigation_state";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import NoteLink, { NewNoteLink } from "./NoteLink";
import { ParentComponent } from "./react_utils";

describe("NoteLink", () => {
    it("follows the title of its note, unless it was given its own", async () => {
        buildNote({ id: "root", title: "root", children: [ { id: "visit", title: "Dentist" } ] });
        const host = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={host}>
                <NoteLink notePath="root/visit" /><NoteLink notePath="root/visit" title="Own" />
            </ParentComponent.Provider>
        );
        const texts = () => [ ...container.querySelectorAll("a") ].map((a) => a.textContent);
        await vi.waitFor(() => expect(texts()).toEqual([ "Dentist", "Own" ]));

        buildNote({ id: "root", title: "root", children: [ { id: "visit", title: "Doctor" } ] });
        const loadResults = new LoadResults([ {
            entityName: "notes", entityId: "visit", entity: { noteId: "visit", title: "Doctor" }
        } as unknown as EntityChange ]);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
        await vi.waitFor(() => expect(texts()).toEqual([ "Doctor", "Own" ]));
    });

    it("draws the link as it is told to, and reports a right click on it", async () => {
        buildNote({ id: "root", title: "root", children: [ { id: "visit", title: "Dentist" } ] });
        const onContextMenu = vi.fn();
        const container = renderInto(<>
            <NoteLink notePath={[ "root", "visit" ]} />
            <NoteLink
                notePath="root/visit" className="own" noPreview noTnLink noContextMenu
                onContextMenu={onContextMenu}
            />
        </>);
        await vi.waitFor(() => expect(container.querySelectorAll("a")).toHaveLength(2));
        const [ plain, dressed ] = container.querySelectorAll("a");
        expect(plain.classList.contains("tn-link")).toBe(true);
        expect([ ...dressed.classList ].sort()).toEqual(
            expect.arrayContaining([ "no-tooltip-preview", "own" ]));
        expect(dressed.classList.contains("tn-link")).toBe(false);
        expect(dressed.dataset.noContextMenu).toBe("true");

        const rightClick = () => new MouseEvent("contextmenu", { bubbles: true });
        await act(async () => void plain.dispatchEvent(rightClick()));
        expect(onContextMenu).not.toHaveBeenCalled();
        await act(async () => void dressed.dispatchEvent(rightClick()));
        expect(onContextMenu).toHaveBeenCalledOnce();
    });
});

describe("NewNoteLink", () => {
    it("links to the note with its title, and to quick edit with openInPopup", async () => {
        const note = buildNote({ title: "Dentist" });
        const notePath = `root/${note.noteId}`;
        const plain = renderInto(<NewNoteLink notePath={notePath} />).querySelector("a");
        expect(plain?.getAttribute("href")).toBe(`#${notePath}`);
        await vi.waitFor(() => expect(plain?.textContent).toBe("Dentist"));

        const popup = renderInto(<NewNoteLink notePath={notePath} openInPopup />)
            .querySelector("a");
        expect(popup?.getAttribute("href")).toBe(`#${notePath}?popup`);
        expect(parseNavigationStateFromUrl(popup?.getAttribute("href") ?? undefined))
            .toMatchObject({ noteId: note.noteId, openInPopup: true });
    });
});
