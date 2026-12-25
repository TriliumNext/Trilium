import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ getRenderedContent: vi.fn() }));

vi.mock("../../../services/content_renderer", () => ({
    default: { getRenderedContent: h.getRenderedContent }
}));
// DOMPurify drops the first element under happy-dom, which a browser keeps.
vi.mock("../../../services/sanitize_content", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/sanitize_content")>(),
    sanitizeNoteContentHtml: (html: string) => html
}));

import Component from "../../../components/component";
import froca from "../../../services/froca";
import { trackPendingRender } from "../../../services/pending_renders";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ListPrintView } from "./ListPrintView";

afterEach(() => {
    h.getRenderedContent.mockReset();
});

describe("ListPrintView", () => {
    it("mounts a render note's output and waits for its script before reporting ready", async () => {
        buildNote({ id: "root", title: "root", children: [ {
            id: "list-print", title: "Collection", type: "book",
            children: [ { id: "list-print-render", title: "Dashboard", type: "render" } ]
        } ] });
        const collection = froca.getNoteFromCache("list-print");
        if (!collection) throw new Error("expected the collection note");

        let finishScript: () => void = () => {};
        h.getRenderedContent.mockImplementation(async () => {
            const contentEl = document.createElement("div");
            trackPendingRender(contentEl, new Promise<void>((resolve) => {
                finishScript = () => {
                    contentEl.insertAdjacentHTML("beforeend", "<p class='late'>Script output</p>");
                    resolve();
                };
            }));
            return { $renderedContent: [ contentEl ] };
        });

        const onReady = vi.fn();
        const container = renderInto(
            <ListPrintView
                note={collection} notePath="root/list-print" noteIds={[ "list-print-render" ]}
                highlightedTokens={null} viewConfig={undefined} saveConfig={() => {}}
                media="print" onReady={onReady}
            />
        );

        await vi.waitFor(() => expect(h.getRenderedContent).toHaveBeenCalledOnce());
        expect(h.getRenderedContent.mock.calls[0]?.[1]?.parentComponent).toBeInstanceOf(Component);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(onReady).not.toHaveBeenCalled();

        finishScript();
        await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
        expect(container.querySelector("#note-list-print-render .late")?.textContent).toBe("Script output");
    });

    it("prints the notes a saved search matched, without what hangs under them", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "search-print", title: "Search", type: "search" },
            { id: "search-hit", title: "Hit", children: [ { id: "search-hit-child", title: "Child" } ] },
            { id: "search-hit-2", title: "Hit 2" }
        ] });
        const search = froca.getNoteFromCache("search-print");
        if (!search) throw new Error("expected the search note");

        h.getRenderedContent.mockImplementation(async () => ({ $renderedContent: [ document.createElement("div") ] }));

        const onReady = vi.fn();
        const container = renderInto(
            <ListPrintView
                note={search} notePath="root/search-print" noteIds={[ "search-hit", "search-hit-2" ]}
                highlightedTokens={null} viewConfig={undefined} saveConfig={() => {}}
                media="print" onReady={onReady}
            />
        );

        await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
        expect(h.getRenderedContent).toHaveBeenCalledTimes(2);
        expect(container.querySelector("#note-search-hit")).not.toBeNull();
        expect(container.querySelector("#note-search-hit-2")).not.toBeNull();
        expect(container.querySelector("#note-search-hit-child")).toBeNull();
    });

    it("turns the notes into sections of one document, and reports those it left out", async () => {
        buildNote({ id: "root", title: "root", children: [ {
            id: "doc-print", title: "Document", type: "book", children: [
                {
                    id: "doc-chapter", title: "Chapter",
                    children: [ { id: "doc-section", title: "Section" } ]
                },
                { id: "doc-file", title: "File", type: "file" },
                { id: "doc-locked", title: "Locked" }
            ]
        } ] });
        // Protected, with no session to read it in.
        froca.notes["doc-locked"].isProtected = true;
        const collection = froca.getNoteFromCache("doc-print");
        if (!collection) throw new Error("expected the collection note");
        vi.spyOn(collection, "getSubtreeNoteIds")
            .mockResolvedValue([ "doc-print", "doc-chapter", "doc-section", "doc-file" ]);
        const contents: Record<string, string> = {
            "doc-chapter": "<h2>Intro <b>one</b></h2><h6>Small</h6>"
                + "<a href='#root/doc-print/doc-chapter/doc-section'>Printed</a>"
                + "<a href='#root/other'>Left <i>out</i></a>"
                + "<a href='https://example.com/'>Web</a>",
            "doc-section": "<h2>Deeper</h2>"
        };
        h.getRenderedContent.mockImplementation(async ({ noteId }: { noteId: string }) => {
            const contentEl = document.createElement("div");
            contentEl.innerHTML = contents[noteId];
            return { $renderedContent: [ contentEl ] };
        });

        const onReady = vi.fn();
        const onProgressChanged = vi.fn();
        const container = renderInto(
            <ListPrintView
                note={collection} notePath="root/doc-print"
                noteIds={[ "doc-chapter", "doc-file", "doc-locked" ]}
                highlightedTokens={null} viewConfig={undefined} saveConfig={() => {}}
                media="print" onReady={onReady} onProgressChanged={onProgressChanged}
            />
        );
        await vi.waitFor(() => expect(onReady).toHaveBeenCalledExactlyOnceWith(
            { type: "collection", ignoredNoteIds: [ "doc-file", "doc-locked" ] }));

        const headings = (noteId: string) =>
            [ ...container.querySelectorAll(`#note-${noteId} :is(h1, h2, h3, h4, h5, h6)`) ]
                .map((heading) => `${heading.tagName} ${heading.innerHTML}`);
        // Each level of the tree pushes the headings one level down.
        expect(headings("doc-chapter")).toEqual(
            [ "H2 Chapter", "H3 Intro <b>one</b>", "H6 Small" ]);
        expect(headings("doc-section")).toEqual([ "H3 Section", "H4 Deeper" ]);

        const chapter = container.querySelector("#note-doc-chapter");
        const links = [ ...chapter?.querySelectorAll("a") ?? [] ];
        expect(links.map((link) => [ link.textContent, link.getAttribute("href") ])).toEqual(
            [ [ "Printed", "#note-doc-section" ], [ "Web", "https://example.com/" ] ]);
        // A link to a note that is not printed keeps only its text.
        expect(chapter?.querySelector("span")?.innerHTML).toBe("Left <i>out</i>");

        expect(onProgressChanged.mock.calls.map(([ progress ]) => progress))
            .toEqual([ 0.25, 0.5, 0.5, 0.5 ]);
    });
});
