import { describe, expect, it, vi } from "vitest";

import { parseNavigationStateFromUrl } from "../../services/navigation_state";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { NewNoteLink } from "./NoteLink";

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
