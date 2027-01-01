import type { AttachmentRow } from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

import NoteContext from "../components/note_context";
import type FAttachment from "../entities/fattachment";
import type FNote from "../entities/fnote";
import froca from "../services/froca";
import LoadResults from "../services/load_results";
import { loadPlugins } from "../plugins/plugins";
import server from "../services/server";
import { buildNote } from "../test/easy-froca";
import NoteSplitPane, {
    hasBackgroundEffects, isAlwaysFullWidthByType, isFullWidthNote
} from "./note_wrapper";

describe("NoteSplitPane", () => {
    it("takes the classes of its note, in place of those of the previous one", () => {
        const pane = createPane();
        showNote(pane, buildNote({ title: "Styled", type: "text", "#cssClass": "first second" }));

        showNote(pane, buildNote({ title: "Plain", type: "code" }));

        expect(pane.noteClasses.has("first")).toBe(false);
        expect(pane.noteClasses.has("type-text")).toBe(false);
        expect(pane.noteClasses.has("type-code")).toBe(true);
    });

    it("adds the classes of a note split at any whitespace", () => {
        const pane = createPane();
        showNote(pane, buildNote({ title: "Styled", type: "text", "#cssClass": "a\tb\nc\r\nd" }));
        expect([ ...pane.noteClasses ]).toEqual(expect.arrayContaining([ "a", "b", "c", "d", "type-text" ]));
        expect([ ...pane.noteClasses ].filter((cls) => /\s/.test(cls))).toEqual([]);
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
        const pane = createPane();
        const marks = (note: FNote) => {
            showNote(pane, note);
            return [ "options", "protected", "rtl", "bgfx", "full-content-width" ]
                .filter((cls) => pane.noteClasses.has(cls));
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
        const pane = createPane();
        showNote(pane, note);
        const refresh = vi.spyOn(pane, "refresh");
        const reload = async (
            name: string, noteId: string, type: "label" | "relation" = "label"
        ) => {
            const loadResults = new LoadResults([]);
            const row = {
                attributeId: `${noteId}-${name}`, noteId, type, name, value: "x",
                isInheritable: false, componentId: "other"
            };
            vi.spyOn(loadResults, "getAttributeRows").mockReturnValue([ row ]);
            await pane.entitiesReloadedEvent({ loadResults });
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
            await pane.entitiesReloadedEvent({ loadResults });
            expect(refresh, name).toHaveBeenCalledTimes(calls);
        }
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

describe("NoteSplitPane attachment width", () => {
    afterEach(() => {
        delete froca.attachments.pdfAttachment;
        delete froca.attachments.zipAttachment;
        vi.restoreAllMocks();
    });

    it("widens the split for an attachment opened on its own, not for its note", async () => {
        const note = buildNote({ title: "Owner", type: "text" });
        froca.attachments.pdfAttachment = { attachmentId: "pdfAttachment", role: "file", mime: "application/pdf" } as FAttachment;
        froca.attachments.zipAttachment = { attachmentId: "zipAttachment", role: "file", mime: "application/zip" } as FAttachment;
        const pane = createPane();

        // The first attachment opened waits for `attachment_roles.js`, which loads on demand.
        showAttachment(pane, note, "pdfAttachment");
        await vi.waitFor(() => expect(pane.noteClasses.has("full-content-width")).toBe(true));
        showAttachment(pane, note, "zipAttachment");
        expect(pane.noteClasses.has("full-content-width")).toBe(false);
        showNote(pane, note);
        expect(pane.noteClasses.has("full-content-width")).toBe(false);
    });

    it("widens the split for the note map of a note, not for the note", () => {
        const note = buildNote({ title: "Text", type: "text" });
        const pane = createPane();

        pane.setNoteContextEvent({
            noteContext: { note, viewScope: { viewMode: "note-map" } } as unknown as NoteContext
        });
        expect(pane.noteClasses.has("full-content-width")).toBe(true);
        showNote(pane, note);
        expect(pane.noteClasses.has("full-content-width")).toBe(false);
    });

    it("widens the split once an attachment it does not hold yet has loaded", async () => {
        const note = buildNote({ title: "Owner", type: "text" });
        vi.spyOn(froca, "getAttachment").mockImplementation(async (attachmentId) => {
            const loaded = { attachmentId, role: "file", mime: "application/pdf" } as FAttachment;
            froca.attachments[attachmentId] = loaded;
            return loaded;
        });
        const pane = createPane();

        showAttachment(pane, note, "pdfAttachment");
        expect(pane.noteClasses.has("full-content-width")).toBe(false);
        await vi.waitFor(() => expect(pane.noteClasses.has("full-content-width")).toBe(true));
        expect(froca.getAttachment).toHaveBeenCalledOnce();
    });

    it("leaves the split alone once an attachment arrives that it no longer shows", async () => {
        const note = buildNote({ title: "Owner", type: "text" });
        let arrive = () => {};
        const loading = new Promise<FAttachment>((resolve) => {
            arrive = () => resolve({ attachmentId: "pdfAttachment" } as FAttachment);
        });
        vi.spyOn(froca, "getAttachment").mockReturnValue(loading);
        const pane = createPane();
        showAttachment(pane, note, "pdfAttachment");
        showNote(pane, note);

        const refresh = vi.spyOn(pane, "refresh");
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
        const pane = createPane();
        showAttachment(pane, note, "zipAttachment");
        await vi.waitFor(() => expect(pane.noteClasses.has("full-content-width")).toBe(true));

        const reload = async (attachmentId: string) => {
            const loadResults = new LoadResults([]);
            loadResults.addAttachmentRow({ attachmentId, ownerId: note.noteId, role: "file", mime: attachment.mime, title: "" } as AttachmentRow);
            await pane.entitiesReloadedEvent({ loadResults });
        };

        attachment.mime = "application/zip";
        const refresh = vi.spyOn(pane, "refresh");
        await reload("otherAttachment");
        expect(refresh).not.toHaveBeenCalled();
        expect(pane.noteClasses.has("full-content-width")).toBe(true);
        await reload("zipAttachment");
        expect(pane.noteClasses.has("full-content-width")).toBe(false);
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

function createPane() {
    return new NoteSplitPane(new NoteContext("pane"), []);
}

function showAttachment(pane: NoteSplitPane, note: FNote, attachmentId: string) {
    const noteContext = { note, viewScope: { viewMode: "attachments", attachmentId } } as unknown as NoteContext;
    pane.setNoteContextEvent({ noteContext });
}

function showNote(pane: NoteSplitPane, note: FNote) {
    const noteContext = { note, viewScope: { viewMode: "default" } } as unknown as NoteContext;
    pane.setNoteContextEvent({ noteContext });
}
