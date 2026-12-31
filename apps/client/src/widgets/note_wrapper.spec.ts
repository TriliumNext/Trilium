import type { AttachmentRow } from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

import type NoteContext from "../components/note_context";
import type FAttachment from "../entities/fattachment";
import type FNote from "../entities/fnote";
import froca from "../services/froca";
import LoadResults from "../services/load_results";
import { loadPlugins } from "../plugins/plugins";
import server from "../services/server";
import { buildNote } from "../test/easy-froca";
import NoteWrapperWidget, {
    hasBackgroundEffects, isAlwaysFullWidthByType, isFullWidthNote, markVisibleSplits
} from "./note_wrapper";

describe("NoteWrapperWidget", () => {
    it("preserves the classes owned by SplitNoteContainer in refresh()", () => {
        const widget = new NoteWrapperWidget();
        widget.render();
        widget.$widget.addClass("active last-visible");
        widget.toggleExt(false);

        widget.refresh();

        expect(widget.$widget.hasClass("active")).toBe(true);
        expect(widget.$widget.hasClass("last-visible")).toBe(true);
        expect(widget.$widget.hasClass("hidden-ext")).toBe(true);
        // Without a note context, the split renders as empty — the note-derived classes still apply.
        expect(widget.$widget.hasClass("note-split")).toBe(true);
        expect(widget.$widget.hasClass("empty-note")).toBe(true);
    });

    it("changes no class when a refresh produces the same classes", () => {
        const widget = new NoteWrapperWidget();
        widget.render();
        showNote(widget, buildNote({ title: "Styled", type: "text", "#cssClass": "first second" }));
        widget.$widget.addClass("active");

        const observer = new MutationObserver(() => {});
        observer.observe(widget.$widget[0], { attributes: true, attributeFilter: [ "class" ] });
        widget.refresh();
        const records = observer.takeRecords();
        observer.disconnect();

        expect(records).toHaveLength(0);
        for (const cls of [ "active", "visible", "note-split", "type-text", "first", "second" ]) {
            expect(widget.$widget.hasClass(cls)).toBe(true);
        }
    });

    it("drops the classes of the previous note and keeps those of SplitNoteContainer", () => {
        const widget = new NoteWrapperWidget();
        widget.render();
        showNote(widget, buildNote({ title: "Styled", type: "text", "#cssClass": "first second" }));
        widget.$widget.addClass("active last-visible");

        showNote(widget, buildNote({ title: "Plain", type: "code" }));

        expect(widget.$widget.hasClass("first")).toBe(false);
        expect(widget.$widget.hasClass("type-text")).toBe(false);
        expect(widget.$widget.hasClass("type-code")).toBe(true);
        expect(widget.$widget.hasClass("active")).toBe(true);
        expect(widget.$widget.hasClass("last-visible")).toBe(true);
    });

    it("adds the classes of a note split at any whitespace", () => {
        // A browser refuses a class with whitespace in `classList.add()`; happy-dom accepts it.
        const add = vi.spyOn(Object.getPrototypeOf(document.body.classList) as DOMTokenList, "add");
        const widget = new NoteWrapperWidget();
        widget.render();
        showNote(widget, buildNote({ title: "Styled", type: "text", "#cssClass": "a\tb\nc\r\nd" }));
        const added = add.mock.calls.flat();
        add.mockRestore();

        expect(added).toEqual(expect.arrayContaining([ "a", "b", "c", "d", "type-text" ]));
        expect(added.filter((cls) => /\s/.test(cls))).toEqual([]);
    });

    it("marks the split as translucent (bgfx) for the note types that render on a bare background", () => {
        expect(hasBackgroundEffects(buildNote({ title: "Photo", type: "image" }))).toBe(true);

        const pdf = buildNote({ title: "PDF", type: "file" });
        pdf.mime = "application/pdf";
        expect(hasBackgroundEffects(pdf)).toBe(true);

        const audio = buildNote({ title: "Audio", type: "file" });
        audio.mime = "audio/mpeg";
        expect(hasBackgroundEffects(audio)).toBe(true);

        expect(hasBackgroundEffects(buildNote({ title: "Grid", type: "book", "#viewType": "grid" }))).toBe(true);
        // The board lays its columns on a bare surface, the way the grid lays its cards.
        expect(hasBackgroundEffects(
            buildNote({ title: "Board", type: "book", "#viewType": "board" }))).toBe(true);

        // Notes whose content paints its own background stay opaque.
        expect(hasBackgroundEffects(buildNote({ title: "Plain", type: "text" }))).toBe(false);
        expect(hasBackgroundEffects(buildNote({ title: "Calendar", type: "book", "#viewType": "calendar" }))).toBe(false);

        const doc = buildNote({ title: "Doc", type: "file" });
        doc.mime = "application/msword";
        expect(hasBackgroundEffects(doc)).toBe(false);
    });

    it("marks the settings, protected notes and notes written from right to left", () => {
        const widget = new NoteWrapperWidget();
        widget.render();
        const marks = (note: FNote) => {
            showNote(widget, note);
            return [ "options", "protected", "rtl", "bgfx", "full-content-width" ]
                .filter((cls) => widget.$widget.hasClass(cls));
        };

        expect(marks(buildNote({ title: "Plain", type: "text" }))).toEqual([]);
        expect(marks(buildNote({ title: "Arabic", type: "text", "#language": "ar" })))
            .toEqual([ "rtl" ]);
        const secret = buildNote({ title: "Secret", type: "text" });
        secret.isProtected = true;
        expect(marks(secret)).toEqual([ "protected" ]);
        expect(marks(buildNote({ id: "_optionsLook", title: "Look", type: "contentWidget" })))
            .toEqual([ "options", "bgfx" ]);
    });

    it("follows the labels that style its note, and no others", async () => {
        const note = buildNote({ title: "Styled", type: "text" });
        const widget = new NoteWrapperWidget();
        widget.render();
        showNote(widget, note);
        const refresh = vi.spyOn(widget, "refresh");
        const reload = async (
            name: string, noteId: string, type: "label" | "relation" = "label"
        ) => {
            const loadResults = new LoadResults([]);
            const row = {
                attributeId: `${noteId}-${name}`, noteId, type, name, value: "x",
                isInheritable: false, componentId: "other"
            };
            vi.spyOn(loadResults, "getAttributeRows").mockReturnValue([ row ]);
            await widget.entitiesReloadedEvent({ loadResults });
        };

        await reload("archived", note.noteId);
        await reload("color", note.noteId, "relation");
        await reload("color", buildNote({ title: "Other" }).noteId);
        expect(refresh).not.toHaveBeenCalled();
        const styling = [ "color", "cssClass", "language", "viewType", "fullContentWidth" ];
        for (const name of styling) {
            await reload(name, note.noteId);
        }
        expect(refresh).toHaveBeenCalledTimes(styling.length);

        refresh.mockClear();
        const changes = [ [ "theme", 0 ], [ "defaultContentLanguage", 1 ] ] as const;
        for (const [ name, calls ] of changes) {
            const loadResults = new LoadResults([]);
            loadResults.addOption(name);
            await widget.entitiesReloadedEvent({ loadResults });
            expect(refresh, name).toHaveBeenCalledTimes(calls);
        }
    });

    it("places a caret stop at both ends of the split", () => {
        const widget = new NoteWrapperWidget();
        widget.render();

        const split = widget.$widget[0];
        for (const stop of [ split.firstElementChild, split.lastElementChild ]) {
            expect(stop?.classList.contains("caret-stop")).toBe(true);
            expect(stop?.getAttribute("aria-hidden")).toBe("true");
            expect(stop?.textContent).toBe("\u200B");
        }
    });

    it("releases the focus and the selection inside the split it hides, and no others", () => {
        const widget = new NoteWrapperWidget();
        widget.render();
        const inside = document.createElement("input");
        const insideText = document.createTextNode("Inside");
        widget.$widget.append(inside, insideText);
        const outside = document.createElement("input");
        const outsideText = document.createTextNode("Outside");
        document.body.append(widget.$widget[0], outside, outsideText);
        const selection = document.getSelection();

        outside.focus();
        selection?.collapse(outsideText, 1);
        widget.toggleExt(false);
        expect(document.activeElement).toBe(outside);
        expect(selection?.anchorNode).toBe(outsideText);

        widget.toggleExt(true);
        inside.focus();
        selection?.collapse(insideText, 1);
        expect(document.activeElement).toBe(inside);
        widget.toggleExt(false);
        expect(document.activeElement).toBe(document.body);
        expect(selection?.rangeCount).toBe(0);

        document.body.replaceChildren();
    });

    it("updates the body classes of the outer splits when its note changes translucency", () => {
        const container = document.createElement("div");
        const widget = new NoteWrapperWidget();
        widget.render();
        container.append(widget.$widget[0]);

        showNote(widget, buildNote({ title: "Photo", type: "image" }));
        expect(document.body.classList.contains("first-split-bgfx")).toBe(true);
        expect(document.body.classList.contains("last-split-bgfx")).toBe(true);

        showNote(widget, buildNote({ title: "Plain", type: "text" }));
        expect(document.body.classList.contains("first-split-bgfx")).toBe(false);
        expect(document.body.classList.contains("last-split-bgfx")).toBe(false);
    });
});

describe("markVisibleSplits", () => {
    afterEach(() => {
        document.body.classList.remove("first-split-bgfx", "last-split-bgfx");
    });

    function buildContainer(...splitClasses: string[]) {
        const container = document.createElement("div");
        for (const classes of splitClasses) {
            const split = document.createElement("div");
            split.className = `note-split ${classes}`;
            container.append(split);
        }
        return container;
    }

    it("marks the last visible split, multiple splits and the translucent outer splits", () => {
        const container = buildContainer("bgfx", "", "bgfx hidden-ext last-visible");
        const [ first, second, hidden ] = container.children;

        markVisibleSplits(container);
        expect(first.classList.contains("last-visible")).toBe(false);
        expect(second.classList.contains("last-visible")).toBe(true);
        expect(hidden.classList.contains("last-visible")).toBe(false);
        expect(container.classList.contains("multiple-splits")).toBe(true);
        expect(document.body.classList.contains("first-split-bgfx")).toBe(true);
        expect(document.body.classList.contains("last-split-bgfx")).toBe(false);

        second.classList.add("hidden-ext");
        markVisibleSplits(container);
        expect(first.classList.contains("last-visible")).toBe(true);
        expect(container.classList.contains("multiple-splits")).toBe(false);
        expect(document.body.classList.contains("last-split-bgfx")).toBe(true);
    });
});

describe("isAlwaysFullWidthByType", () => {
    it("is false for a regular text note regardless of the fullContentWidth label", () => {
        expect(isAlwaysFullWidthByType(buildNote({ title: "Plain", type: "text" }))).toBe(false);
        expect(isAlwaysFullWidthByType(buildNote({ title: "Wide", type: "text", "#fullContentWidth": "" }))).toBe(false);
    });

    it("is true for layout-heavy types, media/PDF files and non-list/grid searches", () => {
        expect(isAlwaysFullWidthByType(buildNote({ title: "Canvas", type: "canvas" }))).toBe(true);
        expect(isAlwaysFullWidthByType(buildNote({ title: "Relations", type: "relationMap" }))).toBe(true);

        const pdf = buildNote({ title: "PDF", type: "file" });
        pdf.mime = "application/pdf";
        expect(isAlwaysFullWidthByType(pdf)).toBe(true);

        expect(isAlwaysFullWidthByType(buildNote({ title: "Calendar", type: "search", "#viewType": "calendar" }))).toBe(true);
        expect(isAlwaysFullWidthByType(buildNote({ title: "List", type: "search", "#viewType": "list" }))).toBe(false);
    });

    it("is true for icon packs, including the file-type variant that isn't media/PDF", () => {
        const filePack = buildNote({ title: "File pack", type: "file", "#iconPack": "fp" });
        filePack.mime = "application/json";
        expect(isAlwaysFullWidthByType(filePack)).toBe(true);

        // A plain JSON file (no #iconPack) stays constrained.
        const plainJson = buildNote({ title: "Config", type: "file" });
        plainJson.mime = "application/json";
        expect(isAlwaysFullWidthByType(plainJson)).toBe(false);
    });
});

describe("isAlwaysFullWidthByType for plugin notes", () => {
    afterEach(() => vi.restoreAllMocks());

    it("is true where the manifest marks the note type full width", async () => {
        vi.spyOn(server, "get").mockResolvedValue([ {
            manifest: {
                id: "shapes", name: "Shapes", version: "1.0.0", apiVersion: 1,
                noteTypes: [
                    { mime: "application/x-wide", title: "Wide", fullWidth: true },
                    { mime: "application/x-narrow", title: "Narrow" }
                ]
            },
            entryAttachmentId: "shapes"
        } ]);
        await loadPlugins();

        expect(isAlwaysFullWidthByType(buildNote({ title: "Wide", type: "plugin", mime: "application/x-wide" }))).toBe(true);
        expect(isAlwaysFullWidthByType(buildNote({ title: "Narrow", type: "plugin", mime: "application/x-narrow" }))).toBe(false);
        expect(isAlwaysFullWidthByType(buildNote({ title: "Missing", type: "plugin", mime: "application/x-missing" }))).toBe(false);
    });
});

describe("NoteWrapperWidget attachment width", () => {
    afterEach(() => {
        delete froca.attachments.pdfAttachment;
        delete froca.attachments.zipAttachment;
        vi.restoreAllMocks();
    });

    it("widens the split for an attachment opened on its own, not for its note", async () => {
        const note = buildNote({ title: "Owner", type: "text" });
        froca.attachments.pdfAttachment = { attachmentId: "pdfAttachment", role: "file", mime: "application/pdf" } as FAttachment;
        froca.attachments.zipAttachment = { attachmentId: "zipAttachment", role: "file", mime: "application/zip" } as FAttachment;
        const widget = new NoteWrapperWidget();
        widget.render();

        // The first attachment opened waits for `attachment_roles.js`, which loads on demand.
        showAttachment(widget, note, "pdfAttachment");
        await vi.waitFor(() => expect(widget.$widget.hasClass("full-content-width")).toBe(true));
        showAttachment(widget, note, "zipAttachment");
        expect(widget.$widget.hasClass("full-content-width")).toBe(false);
        showNote(widget, note);
        expect(widget.$widget.hasClass("full-content-width")).toBe(false);
    });

    it("widens the split for the note map of a note, not for the note", () => {
        const note = buildNote({ title: "Text", type: "text" });
        const widget = new NoteWrapperWidget();
        widget.render();

        widget.setNoteContextEvent({
            noteContext: { note, viewScope: { viewMode: "note-map" } } as unknown as NoteContext
        });
        expect(widget.$widget.hasClass("full-content-width")).toBe(true);
        showNote(widget, note);
        expect(widget.$widget.hasClass("full-content-width")).toBe(false);
    });

    it("widens the split once an attachment it does not hold yet has loaded", async () => {
        const note = buildNote({ title: "Owner", type: "text" });
        vi.spyOn(froca, "getAttachment").mockImplementation(async (attachmentId) => {
            const loaded = { attachmentId, role: "file", mime: "application/pdf" } as FAttachment;
            froca.attachments[attachmentId] = loaded;
            return loaded;
        });
        const widget = new NoteWrapperWidget();
        widget.render();

        showAttachment(widget, note, "pdfAttachment");
        expect(widget.$widget.hasClass("full-content-width")).toBe(false);
        await vi.waitFor(() => expect(widget.$widget.hasClass("full-content-width")).toBe(true));
        expect(froca.getAttachment).toHaveBeenCalledOnce();
    });

    it("leaves the split alone once an attachment arrives that it no longer shows", async () => {
        const note = buildNote({ title: "Owner", type: "text" });
        let arrive = () => {};
        const loading = new Promise<FAttachment>((resolve) => {
            arrive = () => resolve({ attachmentId: "pdfAttachment" } as FAttachment);
        });
        vi.spyOn(froca, "getAttachment").mockReturnValue(loading);
        const widget = new NoteWrapperWidget();
        widget.render();
        showAttachment(widget, note, "pdfAttachment");
        showNote(widget, note);

        const refresh = vi.spyOn(widget, "refresh");
        arrive();
        await loading;
        expect(refresh).not.toHaveBeenCalled();
    });

    it("follows the open attachment when a new file replaces it, and ignores other attachments", async () => {
        const note = buildNote({ title: "Owner", type: "text" });
        const attachment = {
            attachmentId: "zipAttachment", ownerId: note.noteId, role: "file",
            mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        } as FAttachment;
        froca.attachments.zipAttachment = attachment;
        const widget = new NoteWrapperWidget();
        widget.render();
        showAttachment(widget, note, "zipAttachment");
        await vi.waitFor(() => expect(widget.$widget.hasClass("full-content-width")).toBe(true));

        const reload = async (attachmentId: string) => {
            const loadResults = new LoadResults([]);
            loadResults.addAttachmentRow({ attachmentId, ownerId: note.noteId, role: "file", mime: attachment.mime, title: "" } as AttachmentRow);
            await widget.entitiesReloadedEvent({ loadResults });
        };

        attachment.mime = "application/zip";
        const refresh = vi.spyOn(widget, "refresh");
        await reload("otherAttachment");
        expect(refresh).not.toHaveBeenCalled();
        expect(widget.$widget.hasClass("full-content-width")).toBe(true);
        await reload("zipAttachment");
        expect(widget.$widget.hasClass("full-content-width")).toBe(false);
    });
});

describe("isFullWidthNote", () => {
    it("opts a regular text note into full width via the fullContentWidth label", () => {
        expect(isFullWidthNote(buildNote({ title: "Plain", type: "text" }))).toBe(false);
        expect(isFullWidthNote(buildNote({ title: "Wide", type: "text", "#fullContentWidth": "" }))).toBe(true);
        // An explicit "false" value disables it again.
        expect(isFullWidthNote(buildNote({ title: "Narrow", type: "text", "#fullContentWidth": "false" }))).toBe(false);
    });

    it("treats layout-heavy note types as full width regardless of the label", () => {
        for (const type of ["code", "image", "mermaid", "book", "render", "canvas", "webView", "noteMap", "mindMap", "spreadsheet"] as const) {
            expect(isFullWidthNote(buildNote({ title: type, type }))).toBe(true);
        }
    });

    it("treats media and PDF files as full width but leaves other files constrained", () => {
        const pdf = buildNote({ title: "PDF", type: "file" });
        pdf.mime = "application/pdf";
        expect(isFullWidthNote(pdf)).toBe(true);

        const video = buildNote({ title: "Video", type: "file" });
        video.mime = "video/mp4";
        expect(isFullWidthNote(video)).toBe(true);

        const audio = buildNote({ title: "Audio", type: "file" });
        audio.mime = "audio/mpeg";
        expect(isFullWidthNote(audio)).toBe(true);

        const doc = buildNote({ title: "Doc", type: "file" });
        doc.mime = "application/msword";
        expect(isFullWidthNote(doc)).toBe(false);
    });

    it("only constrains list/grid search views", () => {
        expect(isFullWidthNote(buildNote({ title: "List", type: "search", "#viewType": "list" }))).toBe(false);
        expect(isFullWidthNote(buildNote({ title: "Grid", type: "search", "#viewType": "grid" }))).toBe(false);
        // Default (no viewType) behaves like a list and stays constrained.
        expect(isFullWidthNote(buildNote({ title: "Default", type: "search" }))).toBe(false);
        // Any other view (e.g. calendar) goes full width.
        expect(isFullWidthNote(buildNote({ title: "Calendar", type: "search", "#viewType": "calendar" }))).toBe(true);
    });
});

function showAttachment(widget: NoteWrapperWidget, note: FNote, attachmentId: string) {
    const noteContext = { note, viewScope: { viewMode: "attachments", attachmentId } } as unknown as NoteContext;
    widget.setNoteContextEvent({ noteContext });
}

function showNote(widget: NoteWrapperWidget, note: FNote) {
    const noteContext = { note, viewScope: { viewMode: "default" } } as unknown as NoteContext;
    widget.setNoteContextEvent({ noteContext });
}
