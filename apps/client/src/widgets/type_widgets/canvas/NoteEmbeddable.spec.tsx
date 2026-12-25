import { deferred } from "@triliumnext/commons/src/lib/utils.js";
import $ from "jquery";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import content_renderer from "../../../services/content_renderer";
import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import NoteEmbeddable from "./NoteEmbeddable";

vi.mock("../../../services/content_renderer", () => ({
    default: { getRenderedContent: vi.fn(), disposeInteractiveContent: vi.fn() }
}));

type Rendered = Awaited<ReturnType<typeof content_renderer.getRenderedContent>>;

describe("NoteEmbeddable", () => {
    const getRenderedContent = vi.mocked(content_renderer.getRenderedContent);
    const dispose = vi.mocked(content_renderer.disposeInteractiveContent);
    let host: HTMLDivElement;

    beforeEach(() => {
        vi.clearAllMocks();
        host = document.createElement("div");
        getRenderedContent.mockImplementation(async (note) => contentOf(note.title));
    });

    afterEach(() => act(() => render(null, host)));

    async function show(noteId: string, isReadOnly?: boolean) {
        await act(async () => {
            render(<NoteEmbeddable noteId={noteId} isReadOnly={isReadOnly} />, host);
        });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve));
        });
    }

    it("shows the live content of the note, and frees it once another replaces it", async () => {
        const [ first, second ] = [ "First", "Second" ].map((title) => buildNote({ title }));
        await show(first.noteId, true);
        expect(getRenderedContent).toHaveBeenCalledExactlyOnceWith(first, {
            interactive: true, mediaEnvironment: "embedded", isCollectionReadOnly: true
        });
        expect(host.textContent).toBe("First");
        expect(dispose).not.toHaveBeenCalled();

        await show(second.noteId);
        expect(host.textContent).toBe("Second");
        expect(dispose.mock.calls.map(([ $content ]) => $content.text())).toEqual([ "First" ]);
        act(() => render(null, host));
        expect(dispose.mock.calls.map(([ $content ]) => $content.text()))
            .toEqual([ "First", "Second" ]);
    });

    it("frees content that finishes rendering after the embed is gone", async () => {
        const slow = deferred<Rendered>();
        getRenderedContent.mockReturnValueOnce(slow);
        await show(buildNote({ title: "Slow" }).noteId);
        await show(buildNote({ title: "Next" }).noteId);
        await act(async () => slow.resolve(contentOf("Slow")));
        expect(host.textContent).toBe("Next");
        expect(dispose.mock.calls.map(([ $content ]) => $content.text())).toEqual([ "Slow" ]);
    });

    it("stays empty for a note that does not exist", async () => {
        const getNote = vi.spyOn(froca, "getNote").mockResolvedValue(null);
        await show("missing");
        expect(getNote).toHaveBeenCalledWith("missing");
        expect(getRenderedContent).not.toHaveBeenCalled();
        expect(host.textContent).toBe("");
        getNote.mockRestore();
    });
});

function contentOf(text: string) {
    return { $renderedContent: $("<p>").text(text) } as unknown as Rendered;
}
