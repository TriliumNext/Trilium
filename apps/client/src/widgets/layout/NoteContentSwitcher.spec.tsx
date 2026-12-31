import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { noteSavedDataStore } from "../react/NoteStore";
import NoteContentSwitcher from "./NoteContentSwitcher";

describe("NoteContentSwitcher", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("offers the templates only while the note is known to be blank", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const templates = [ { name: "Flow", content: "A-->B" }, { name: "Pie", content: "pie" } ];
        let container = document.body;
        act(() => {
            container = renderInto(
                <NoteContentSwitcher text="Start from" note={note} templates={templates} />
            );
        });
        const badges = () => [ ...container.querySelectorAll<HTMLElement>(".ext-badge") ];
        const save = (content: string) => act(() => noteSavedDataStore.set(note.noteId, content));
        expect(badges()).toEqual([]);

        save(" \n");
        expect(badges().map((badge) => badge.textContent)).toEqual([ "Flow", "Pie" ]);
        await act(async () => badges()[1].click());
        expect(put).toHaveBeenCalledExactlyOnceWith(
            `notes/${note.noteId}/data`, { content: "pie" });

        save("pie");
        expect(badges()).toEqual([]);
    });
});
