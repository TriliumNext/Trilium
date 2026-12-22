import type VanillaCodeMirror from "@triliumnext/codemirror";
import { beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../../components/app_context.js";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca.js";
import { t } from "../../../services/i18n.js";
import linkService, { getTocUrl, rememberHeadingTitles } from "../../../services/link.js";
import server from "../../../services/server.js";
import toast from "../../../services/toast.js";
import type { EditLinkOpts } from "../../dialogs/edit_link.js";
import {
    getPastedWikilinks, insertText, type OwnLinkTargetReader, registerOwnLinkTargets, replaceSelection,
    resolveWikilinkChip, showEditLinkDialog, toWikilink, uploadImageAndInsert
} from "./editor_utils.js";

// A minimal CodeMirror view stand-in: the helpers only read the cursor head and
// call dispatch(), so we capture the dispatched transaction to assert against it.
function makeView(head = 0) {
    return {
        state: { selection: { main: { head } } },
        dispatch: vi.fn()
    } as unknown as VanillaCodeMirror;
}

const note = { noteId: "note123" } as FNote;
const file = new File([ "x" ], "picture.png", { type: "image/png" });

const uploadMock = vi.fn();
const showErrorMock = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    server.upload = uploadMock as typeof server.upload;
    toast.showError = showErrorMock as typeof toast.showError;
});

describe("insertText", () => {
    it("inserts at an explicit position and moves the cursor to the end of the inserted text", () => {
        const view = makeView();
        insertText(view, "hello", 3);
        expect(view.dispatch).toHaveBeenCalledWith({
            changes: { from: 3, insert: "hello" },
            selection: { anchor: 8 }
        });
    });

    it("falls back to the current cursor head when no position is given", () => {
        const view = makeView(10);
        insertText(view, "ab");
        expect(view.dispatch).toHaveBeenCalledWith({
            changes: { from: 10, insert: "ab" },
            selection: { anchor: 12 }
        });
    });
});

describe("replaceSelection", () => {
    it("replaces the range with text and moves the cursor to the end", () => {
        const view = makeView();
        replaceSelection(view, "new", 4, 9);
        expect(view.dispatch).toHaveBeenCalledWith({
            changes: { from: 4, to: 9, insert: "new" },
            selection: { anchor: 7 }
        });
    });
});

describe("toWikilink", () => {
    it("links the note of a path, with the heading or anchor its parameters point at", () => {
        expect(toWikilink("root/projects/abc123")).toBe("[[abc123]]");
        expect(toWikilink("root/abc123?block=h1%2Fa:h2")).toBe("[[abc123?block=h1%2Fa:h2]]");
        expect(toWikilink("abc123?bookmark=Set%20up")).toBe("[[abc123?bookmark=Set%20up]]");
    });
});

describe("getPastedWikilinks", () => {
    const page = (hash: string) => new URL(hash, document.baseURI).href;

    it("turns copied links to notes into Wikilinks, keeping the note path and the place in the note", () => {
        // A note copied in the tree: reference links separated by commas, the titles as text.
        expect(getPastedWikilinks({
            html: `<span><a class="reference-link" href="trilium://notes/root/parent1/abc123">A</a></span>, `
                + `<span><a class="reference-link" href="${page("#root/def456")}">B</a></span>`,
            text: "A, B"
        })).toBe("[[root/parent1/abc123]], [[root/def456]]");
        // A copied reference, its query kept and the state of the pane dropped.
        expect(getPastedWikilinks({
            html: `<a href="trilium-dev://notes/root/abc123?block=s1:e1">Note - Start</a>`, text: ""
        })).toBe("[[root/abc123?block=s1:e1]]");
        expect(getPastedWikilinks({ html: `<a href="#root/abc123?ntxId=x1&bookmark=Set%20up">A</a>`, text: "" }))
            .toBe("[[root/abc123?bookmark=Set%20up]]");
        // An address another application gave as text.
        expect(getPastedWikilinks({ html: "", text: " trilium://notes/root/abc123?heading=h1 \n" }))
            .toBe("[[root/abc123?heading=h1]]");
        expect(getPastedWikilinks({ html: "<p>x</p>", text: page("#root/parent1/abc123") })).toBe("[[root/parent1/abc123]]");
    });

    it("leaves anything else to the usual paste", () => {
        for (const clipboard of [
            { html: `<p>See <a href="trilium://notes/abc123">A</a> here</p>`, text: "See A here" },
            { html: `<a href="trilium://notes/abc123">A</a> <a href="https://example.com">B</a>`, text: "" },
            { html: "", text: "#root/abc123" },
            { html: "", text: "https://example.com/#root/abc123" },
            { html: "", text: "trilium://notes/abc123 and more" },
            { html: "", text: "trilium://search/abc123" },
            { html: "", text: "plain text" }
        ]) {
            expect(getPastedWikilinks(clipboard), JSON.stringify(clipboard)).toBeNull();
        }
    });
});

describe("resolveWikilinkChip", () => {
    function buildNoteOf(noteId: string, title: string, icon: string) {
        return { noteId, blobId: `blob-${noteId}`, title, getIcon: () => icon } as FNote;
    }

    it("draws a link as a reference link of a text note is, starting from the title it knows", async () => {
        const guide = buildNoteOf("abc123", "Guide", "bx bx-book");
        const card = buildNoteOf("card0001", "Fix the bug", "bx bx-task");
        const notes: Record<string, FNote> = { abc123: guide, card0001: card };
        const getNoteFromCache = vi.spyOn(froca, "getNoteFromCache").mockImplementation((id) => notes[id]);
        rememberHeadingTitles(getTocUrl("notes", guide.noteId), guide.blobId, [ { id: "h9", title: "Methods" } ]);
        const render = vi.spyOn(linkService, "loadReferenceLinkTitle").mockResolvedValue(undefined);

        const chip = resolveWikilinkChip("abc123", undefined, "host0001");
        expect(chip).toMatchObject({ title: "Guide", icon: "bx bx-book" });
        // The title of a place in the note that is known already, and of a board column.
        expect(resolveWikilinkChip("abc123", "page=3&heading=h9")).toMatchObject({ title: "Guide - Methods" });
        expect(resolveWikilinkChip("abc123", "column=c1&columnTitle=To%20Do")).toMatchObject({ title: "Guide: To Do" });
        // A card is drawn as the card, not as the board in the path.
        expect(resolveWikilinkChip("abc123", "card=card0001")).toMatchObject({ title: "Fix the bug", icon: "bx bx-task" });

        // The chip is then filled by the renderer of the reference links of text notes.
        const element = document.createElement("span");
        if (!chip || chip instanceof Promise) throw new Error("expected a chip drawn at once");
        chip.render?.(element);
        expect(element.classList.contains("reference-link")).toBe(true);
        expect(render).toHaveBeenCalledOnce();
        expect(render.mock.calls[0]?.[0][0]).toBe(element);
        expect(render.mock.calls[0]?.slice(1)).toEqual([ "#root/abc123", "host0001" ]);

        // A note that is not loaded yet is waited for, and a missing one leaves the ID as text.
        getNoteFromCache.mockReturnValue(undefined);
        vi.spyOn(froca, "getNote").mockResolvedValueOnce(guide).mockResolvedValueOnce(null);
        await expect(resolveWikilinkChip("abc123", "block=h1")).resolves.toMatchObject({ icon: "bx bx-book" });
        await expect(resolveWikilinkChip("gone0001")).resolves.toBeNull();
    });
});

describe("showEditLinkDialog", () => {
    /**
     * Opens the dialog over `selected` in `doc`, and returns its options and the editor. With
     * `reader`, the dialog lists the targets of note `n` that it reads.
     */
    function open(doc: string, selected = "", reader?: OwnLinkTargetReader) {
        const from = doc.indexOf(selected);
        const view = {
            state: {
                selection: { main: { from, to: from + selected.length } },
                sliceDoc: (start: number, end: number) => doc.slice(start, end)
            },
            dispatch: vi.fn(),
            focus: vi.fn()
        } as unknown as VanillaCodeMirror;
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        if (reader) {
            registerOwnLinkTargets(view, reader);
        }
        showEditLinkDialog(view, reader && { noteId: "n", notePath: "root/n" });
        const opts = triggerCommand.mock.lastCall?.[1] as EditLinkOpts;
        return { opts, view };
    }

    it("puts a reference link as a Wikilink that keeps the heading or anchor it points at", async () => {
        const { opts, view } = open("See ");
        expect(opts).toMatchObject({ text: "", hasSelection: false });
        await opts.addLink("root/abc123?block=h1", null);
        expect(view.dispatch).toHaveBeenCalledWith({
            changes: { from: 0, to: 0, insert: "[[abc123?block=h1]]" },
            selection: { anchor: 19 }
        });
        expect(view.focus).toHaveBeenCalledOnce();

        // A link with a text of its own keeps the whole path, and a selection keeps its text.
        const titled = open("See Setup", "Setup");
        await titled.opts.addLink("root/abc123?bookmark=setup", "Setup guide");
        expect(titled.view.dispatch).toHaveBeenCalledWith(expect.objectContaining({
            changes: { from: 4, to: 9, insert: "[Setup](#root/abc123?bookmark=setup)" }
        }));
    });

    it("inserts nothing for a heading of the note whose pick was declined", async () => {
        const reader = {
            read: vi.fn(() => ({ headings: [], anchors: [ "top" ], getRange: () => null })),
            takePendingMarker: vi.fn(() => null)
        };
        const { opts, view } = open("See ", "", reader);
        expect(reader.read).toHaveBeenCalledWith("root/n", { from: 0, to: 0 });
        expect(opts).toMatchObject({ noteId: "n", anchors: [ "top" ] });

        await opts.addLink("root/n?block=h1", null);
        expect(reader.takePendingMarker).toHaveBeenCalledOnce();
        expect(view.dispatch).not.toHaveBeenCalled();
        expect(view.focus).not.toHaveBeenCalled();
        expect(showErrorMock).not.toHaveBeenCalled();
    });
});

describe("uploadImageAndInsert", () => {
    it("inserts a markdown image reference on a successful upload and shows no error", async () => {
        const view = makeView(5);
        uploadMock.mockResolvedValue({ uploaded: true, url: "/img/abc.png" });

        await uploadImageAndInsert(view, note, file, 5);

        expect(uploadMock).toHaveBeenCalledWith("notes/note123/attachments/upload", file, undefined, "POST");
        const markdownRef = "![picture.png](/img/abc.png)";
        expect(view.dispatch).toHaveBeenCalledWith({
            changes: { from: 5, insert: markdownRef },
            selection: { anchor: 5 + markdownRef.length }
        });
        expect(showErrorMock).not.toHaveBeenCalled();
    });

    it("surfaces the server's message (and inserts nothing) when the upload reports failure", async () => {
        const view = makeView();
        uploadMock.mockResolvedValue({ uploaded: false, message: "Disk full" });

        await uploadImageAndInsert(view, note, file);

        expect(view.dispatch).not.toHaveBeenCalled();
        expect(showErrorMock).toHaveBeenCalledTimes(1);
        // i18next is uninitialised in the test env so t() returns the key; we only
        // assert the server detail is appended to whatever base message was built.
        expect(showErrorMock).toHaveBeenCalledWith(expect.stringContaining("Disk full"));
    });

    it("falls back to a network Error's message when the upload throws", async () => {
        const view = makeView();
        uploadMock.mockRejectedValue(new Error("Network down"));

        await uploadImageAndInsert(view, note, file);

        expect(showErrorMock).toHaveBeenCalledWith(expect.stringContaining("Network down"));
    });

    it("shows the bare base message when the upload throws a non-Error value", async () => {
        const view = makeView();
        // A thrown string carries no `.message`, so no detail is appended.
        uploadMock.mockRejectedValue("just a string");

        await uploadImageAndInsert(view, note, file);

        expect(showErrorMock).toHaveBeenCalledWith(t("markdown_editor.image_upload_failed", { name: "picture.png" }));
    });

    it("shows the bare base message when no detail is available", async () => {
        const view = makeView();
        // A resolved-but-unsuccessful result carrying no message yields no detail.
        uploadMock.mockResolvedValue({ uploaded: false });

        await uploadImageAndInsert(view, note, file);

        // With no detail, the toast is exactly the base message and nothing is appended.
        expect(showErrorMock).toHaveBeenCalledWith(t("markdown_editor.image_upload_failed", { name: "picture.png" }));
        expect(showErrorMock).toHaveBeenCalledTimes(1);
    });
});
