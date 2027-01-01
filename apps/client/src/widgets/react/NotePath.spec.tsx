import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import type FNote from "../../entities/fnote";
import froca from "../../services/froca";
import tree from "../../services/tree";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { useNoteAncestorsTitle } from "./NotePath";

describe("useNoteAncestorsTitle", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    function Probe({ note, enabled }: { note: FNote, enabled?: boolean }) {
        return <span>{useNoteAncestorsTitle(note, enabled) ?? "none"}</span>;
    }

    it("names the parents of the current note, also when an earlier answer arrives late", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "first", title: "First", children: [ { id: "a", title: "A" } ] },
            { id: "second", title: "Second", children: [ { id: "b", title: "B" } ] }
        ] });
        const [ a, b, first ] = [ "a", "b", "first" ].map((noteId) => {
            const note = froca.notes[noteId];
            note.getBestNotePath = () => (
                noteId === "first" ? [ "root", "first" ]
                    : [ "root", noteId === "a" ? "first" : "second", noteId ]);
            return note;
        });
        const answers = new Map<string, (title: string) => void>();
        vi.spyOn(tree, "getNotePathTitle").mockImplementation((path) => (
            new Promise((resolve) => { answers.set(path, resolve); })));
        const answer = (path: string, title: string) =>
            act(async () => { answers.get(path)?.(title); });

        const host = renderInto(<Probe note={a} />);
        const show = (note: FNote, enabled = true) =>
            act(() => render(<Probe note={note} enabled={enabled} />, host));
        show(b);
        await answer("second", "Second");
        expect(host.textContent).toBe("Second");
        await answer("first", "First");
        expect(host.textContent).toBe("Second");

        // A note at the top has no parents to name.
        show(first);
        expect(host.textContent).toBe("none");
        show(a);
        await answer("first", "First");
        expect(host.textContent).toBe("First");
        show(a, false);
        expect(host.textContent).toBe("none");
    });
});
