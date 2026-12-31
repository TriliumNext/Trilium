import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { getRenderedContent } = vi.hoisted(() => ({
    getRenderedContent: vi.fn(async () => ({ $renderedContent: $("<div>preview</div>"), type: "file" }))
}));

vi.mock("../../../services/content_renderer", () => ({
    default: {
        getRenderedContent,
        disposeInteractiveContent: () => {}
    }
}));
vi.mock("../../note_bars/CollectionProperties", () => ({ default: () => null }));
vi.mock("./ListExpandControls", () => ({ default: () => null }));

import appContext from "../../../components/app_context";
import type FNote from "../../../entities/fnote";
import linkContextMenu from "../../../menus/link_context_menu";
import froca from "../../../services/froca";
import link from "../../../services/link";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type { ViewModeProps } from "../interface";
import {
    getNotePath, GridView, ListView, type ListViewOptions, NoteAttributes
} from "./ListOrGridView";

beforeAll(() => {
    // Read when a link resolves a note path that does not start at the root, which can happen after
    // the test that rendered the link has ended.
    appContext.tabManager = {
        getActiveContextNotePath: () => null
    } as unknown as typeof appContext.tabManager;
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("ListOrGridView", () => {
    it("previews only the corner of a workbook, in the list as in the grid", async () => {
        for (const View of [ ListView, GridView ]) {
            getRenderedContent.mockClear();
            const { collection, workbook } = buildCollection();
            renderInto(<View {...viewProps(collection)} />);

            await vi.waitFor(() => expect(getRenderedContent).toHaveBeenCalledOnce());
            expect(getRenderedContent).toHaveBeenCalledWith(workbook, expect.objectContaining({ trim: true }));
        }
    });
});

describe("ListView", () => {
    it("leaves out the notes that the content of the note already shows", async () => {
        const note = buildNote({
            title: "Collection", type: "book", "~imageLink": "pasted", "~includeNoteLink": "included",
            "~author": "person",
            children: [
                { id: "pasted", title: "Pasted", type: "image" },
                { id: "included", title: "Included" },
                { id: "person", title: "Person" }
            ]
        });
        const container = await renderList(note);
        await vi.waitFor(() => expect(titlesIn(container)).toEqual([ "Person" ]));
    });

    it("opens as many levels as #expanded asks for, and a row on its own chevron", async () => {
        const levels = async (expanded: Record<string, string>) => {
            const container = await renderList(buildTree(expanded));
            return titlesIn(container);
        };
        expect(await levels({})).toEqual([ "Top" ]);
        expect(await levels({ "#expanded": "" })).toEqual([ "Top", "Middle" ]);
        expect(await levels({ "#expanded": "2" })).toEqual([ "Top", "Middle", "Bottom" ]);
        expect(await levels({ "#expanded": "all" })).toEqual([ "Top", "Middle", "Bottom" ]);

        const container = await renderList(buildTree({}));
        const chevron = () => container.querySelector<HTMLElement>(".note-expander");
        await act(async () => chevron()?.click());
        await vi.waitFor(() => expect(titlesIn(container)).toEqual([ "Top", "Middle" ]));
        await act(async () => chevron()?.click());
        expect(titlesIn(container)).toEqual([ "Top" ]);
    });

    it("leaves archived notes out of an opened row, unless they are included", async () => {
        const children: Parameters<typeof buildNote>[0][] = [ { title: "Parent", children: [
            { title: "Kept" }, { title: "Old", "#archived": "" }
        ] } ];
        const excluding = await renderList(
            buildNote({ title: "Collection", type: "book", "#expanded": "1", children }));
        expect(titlesIn(excluding)).toEqual([ "Parent", "Kept" ]);

        const including = await renderList(buildNote({
            title: "Collection", type: "book", "#expanded": "1", "#includeArchived": "", children
        }));
        expect(titlesIn(including)).toEqual([ "Parent", "Kept", "Old" ]);
        const archived = [ ...including.querySelectorAll(".nested-note-list-item.archived") ];
        expect(archived.map((item) => item.querySelector(".note-book-title")?.textContent))
            .toEqual([ "Old" ]);
    });

    it("lets a caller supply the nested notes, the previews and what stands on a row", async () => {
        const [ group, member ] = buildFiled({ title: "Group" }, { title: "Member" });
        const collection = buildNote({ title: "Results", type: "book" });
        const container = await renderList(collection, {
            title: "Heading",
            expandDepth: 1,
            resolveChildren: (note) => (note === group ? [ member ] : []),
            showPreview: (note) => note !== group,
            renderItemActions: (note) => <i className="action">{note.title}</i>,
            renderItemMenu: () => <i className="menu" />
        }, [ group.noteId ]);

        expect(titlesIn(container)).toEqual([ "Group", "Member" ]);
        expect(container.textContent).toContain("Heading");
        expect([ ...container.querySelectorAll(".action") ].map((el) => el.textContent))
            .toEqual([ "Group", "Member" ]);
        expect(container.querySelectorAll(".menu")).toHaveLength(2);
        expect(container.querySelector(".note-book-item-menu")).toBeNull();
        // Hovering a title previews the note only where the row itself does not.
        expect([ ...container.querySelectorAll("a.note-book-title") ]
            .map((el) => el.classList.contains("no-tooltip-preview"))).toEqual([ false, true ]);
        // The member is not opened yet, but its preview makes it worth opening.
        expect(container.querySelector(".note-content-preview")).toBeNull();
        expect(container.querySelectorAll(".note-expander-empty")).toHaveLength(0);
    });

    it("cannot open a row with neither a preview nor nested notes", async () => {
        const collection = buildNote({
            title: "Collection", type: "book", children: [
                { title: "Leaf" }, { title: "Parent", children: [ { title: "Child" } ] }
            ]
        });
        const emptyExpanders = async (options: ListViewOptions) => {
            const container = await renderList(
                collection, { showPreview: () => false, ...options });
            const [ leaf ] = container.querySelectorAll<HTMLElement>(".note-expander");
            await act(async () => leaf.click());
            expect(container.querySelector(".nested-note-list-item.expanded")).toBeNull();
            return container.querySelectorAll(".note-expander-empty").length;
        };
        expect(await emptyExpanders({})).toBe(1);
        expect(await emptyExpanders({ hideSubNotes: true })).toBe(2);
    });

    it("opens the menu of a row by its path, which skips a search it was found by", async () => {
        const openMenu = vi.spyOn(linkContextMenu, "openContextMenu")
            .mockResolvedValue(undefined);
        const [ child ] = buildFiled({ title: "Found" });
        for (const type of [ "book", "search" ] as const) {
            const collection = buildNote({ title: "Collection", type });
            const container = await renderList(collection, undefined, [ child.noteId ]);
            const rowClicked = vi.fn();
            container.addEventListener("click", rowClicked);
            const button = container.querySelector<HTMLElement>(".note-book-item-menu");
            await act(async () => button?.click());

            expect(openMenu).toHaveBeenLastCalledWith(
                type === "book" ? `${collection.noteId}/${child.noteId}` : child.noteId,
                expect.anything());
            expect(getNotePath(collection, child)).toBe(openMenu.mock.lastCall?.[0]);
            // The press is the menu's alone, not a click on the row under it.
            expect(rowClicked).not.toHaveBeenCalled();
        }
        expect(openMenu).toHaveBeenCalledTimes(2);
    });
});

describe("GridView", () => {
    it("follows the link of a pressed card, with a menu except on options pages", async () => {
        const goToLink = vi.spyOn(link, "goToLink").mockReturnValue(true);
        const collection = buildNote({ title: "Collection", type: "book" });
        buildFiled(
            { id: "gridPlain", title: "Plain", "#archived": "" },
            { id: "_optionsGrid", title: "Options page" });
        const container = renderInto(<GridView
            {...viewProps(collection)} noteIds={[ "gridPlain", "_optionsGrid" ]} />);
        await vi.waitFor(() =>
            expect(container.querySelectorAll(".note-book-card")).toHaveLength(2));

        const [ plain, options ] = container.querySelectorAll<HTMLElement>(".note-book-card");
        expect(plain.dataset.href).toBe(`#${collection.noteId}/gridPlain`);
        expect(plain.querySelector(".note-book-item-menu")).not.toBeNull();
        expect(options.querySelector(".note-book-item-menu")).toBeNull();
        expect([ plain, options ].map((card) => card.classList.contains("archived")))
            .toEqual([ true, false ]);

        await act(async () => plain.click());
        expect(goToLink).toHaveBeenCalledTimes(1);
    });
});

describe("NoteAttributes", () => {
    it("shows each attribute as a badge, a relation by its target's title", async () => {
        buildNote({ id: "attrTarget", title: "Target note" });
        const note = buildNote({
            title: "Clipping",
            "#pageUrl": "https://example.com",
            "#todo": "",
            "~author": "attrTarget",
            "#clipType": "page"
        });
        const container = renderInto(<NoteAttributes note={note} />);

        await vi.waitFor(() => expect(container.querySelectorAll(".attribute-badge")).toHaveLength(3));
        const badges = [ ...container.querySelectorAll(".attribute-badge") ].map((badge) => ({
            name: badge.querySelector(".attribute-badge-name")?.textContent,
            value: badge.querySelector(".attribute-badge-value")?.textContent
        }));
        expect(badges).toEqual([
            { name: "pageUrl", value: "https://example.com" },
            { name: "todo", value: undefined },
            { name: "author", value: "Target note" }
        ]);
    });
});

describe("NoteAttributes of a replaced note", () => {
    it("drops the badges that arrive once another note is shown", async () => {
        buildNote({ id: "slowTarget", title: "Slow" });
        const slow = buildNote({ title: "First", "~author": "slowTarget" });
        const quick = buildNote({ title: "Second", "#todo": "" });
        let release: () => void = () => {};
        const target = froca.notes.slowTarget;
        const getNotes = vi.spyOn(froca, "getNotes").mockImplementation(async () => {
            await new Promise<void>((resolve) => release = resolve);
            return [ target ];
        });

        const container = renderInto(<NoteAttributes note={slow} />);
        await vi.waitFor(() => expect(getNotes).toHaveBeenCalledTimes(1));
        await act(async () => render(<NoteAttributes note={quick} />, container));
        const names = () => [ ...container.querySelectorAll(".attribute-badge-name") ]
            .map((badge) => badge.textContent);
        await vi.waitFor(() => expect(names()).toEqual([ "todo" ]));

        await act(async () => {
            release();
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(names()).toEqual([ "todo" ]);
    });
});

/** Notes with a place in the tree, which their links need, outside of any collection. */
function buildFiled(...definitions: Parameters<typeof buildNote>[0][]) {
    const folder = { id: "folder", title: "Folder", children: definitions };
    buildNote({ id: "root", title: "root", children: [ folder ] });
    return froca.notes.folder.children
        .map((noteId) => {
            const note = froca.getNoteFromCache(noteId);
            if (!note) throw new Error(`${noteId} was not built`);
            return note;
        });
}

/** A collection of a note in a note in a note. */
function buildTree(labels: Record<string, string>) {
    return buildNote({
        title: "Collection", type: "book", ...labels, children: [
            { title: "Top", children: [ { title: "Middle", children: [ { title: "Bottom" } ] } ] }
        ]
    });
}

async function renderList(
    note: FNote, listOptions?: ListViewOptions, noteIds = note.getChildNoteIds()
) {
    const container = renderInto(
        <ListView {...viewProps(note)} noteIds={noteIds} listOptions={listOptions} />);
    // Each level resolves its notes, then draws rows that resolve theirs.
    for (let level = 0; level < 5; level++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
    }
    return container;
}

function titlesIn(container: HTMLElement) {
    return [ ...container.querySelectorAll(".note-book-title") ].map((title) => title.textContent);
}

function buildCollection() {
    const collection = buildNote({
        title: "Collection",
        type: "book",
        "#expanded": "1",
        children: [
            { id: "workbook", title: "Workbook.xlsx", type: "file", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
        ]
    });
    const workbook = froca.getNoteFromCache("workbook");
    if (!workbook) throw new Error("workbook fixture missing");
    return { collection, workbook };
}

function viewProps(note: FNote) {
    return {
        note,
        notePath: note.noteId,
        noteIds: note.getChildNoteIds(),
        highlightedTokens: null,
        viewConfig: undefined,
        saveConfig: () => {},
        media: "screen",
        onReady: () => {}
    } as ViewModeProps<{}>;
}
