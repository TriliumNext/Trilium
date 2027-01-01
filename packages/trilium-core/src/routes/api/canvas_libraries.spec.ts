import {
    CANVAS_LIBRARY_MIME, CANVAS_LIBRARY_OFF_LABEL, type CanvasLibraryFile, type NoteType
} from "@triliumnext/commons";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import { getContext } from "../../services/context.js";
import noteService from "../../services/notes.js";
import protectedSessionService from "../../services/protected_session.js";
import { CoreApiTester } from "../../test/api_tester.js";

const LIBRARY = JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [] });
const UNKNOWN_MIME = "application/octet-stream";

describe("Canvas libraries API (core)", () => {
    let api: CoreApiTester;
    let folder: BNote;
    let contentCount = 0;

    beforeAll(() => {
        api = CoreApiTester.build();
        folder = createNote("Libraries", { parentNoteId: "root", type: "book" });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        protectedSessionService.resetDataKey();
    });

    function run<T>(fn: () => T) {
        return getContext().init(fn);
    }

    /** Another content for each file, as notes with the same content share a blob. */
    function buildContent() {
        return `${LIBRARY}${" ".repeat(++contentCount)}`;
    }

    function createNote(
        title: string,
        row: { parentNoteId?: string; type?: NoteType; mime?: string; isProtected?: boolean } = {}
    ) {
        return run(() => noteService.createNewNote({
            parentNoteId: folder?.noteId, type: "file", mime: UNKNOWN_MIME, title,
            content: buildContent(), ...row
        }).note);
    }

    async function list() {
        const res = await api.get<CanvasLibraryFile[]>("/api/canvas-libraries");
        expect(res.status).toBe(200);
        return res.body;
    }

    it("lists the library files among the notes, however they are recognized", async () => {
        const byTitle = createNote("Shapes.ExcalidrawLib");
        createNote("Architecture", { mime: CANVAS_LIBRARY_MIME });
        const byFileName = createNote("My icons");
        run(() => byFileName.setLabel("originalFileName", "icons.excalidrawlib"));
        // Neither another file, nor a note that is no file.
        createNote("Drawing.excalidraw");
        createNote("About a.excalidrawlib", { type: "code", mime: "text/plain" });

        const files = await list();
        expect(files.map(({ title }) => title))
            .toEqual([ "Architecture", "My icons", "Shapes.ExcalidrawLib" ]);
        const { noteId, title, blobId } = byTitle;
        expect(files[2]).toEqual({ entityName: "notes", entityId: noteId, title, blobId });

        // The address that the client reads a file at, which answers with that blob only.
        const url = `/api/notes/${noteId}/open?blobId=`;
        expect((await api.get(`${url}${blobId}`)).status).toBe(200);
        expect((await api.get(`${url}another`)).status).toBe(409);
    });

    it("lists attached library files, without the copies that revisions keep", async () => {
        const owner = createNote("Notes on icons", { type: "code", mime: "text/plain" });
        const attach = (title: string, role: string, mime: string) =>
            run(() => owner.saveAttachment({ role, mime, title, content: buildContent() }));
        const named = attach("attached.excalidrawlib", "file", UNKNOWN_MIME);
        attach("attached by type", "file", CANVAS_LIBRARY_MIME);
        attach("no library.json", "file", "application/json");
        attach("item.excalidrawlib", "canvasLibraryItem", "application/json");
        run(() => owner.saveRevision());

        const listed = async () =>
            (await list()).filter(({ entityName }) => entityName === "attachments");
        const files = await listed();
        expect(files.map(({ title }) => title))
            .toEqual([ "attached by type", "attached.excalidrawlib" ]);
        expect(files[1]).toMatchObject({ entityId: named.attachmentId, blobId: named.blobId });

        run(() => owner.setLabel("archived"));
        expect(await listed()).toEqual([]);
    });

    it("leaves out files turned off, archived, deleted or unreadable, and a copy", async () => {
        const names = [ "archived", "deleted", "kept", "locked", "off" ];
        const [ archived, deleted, kept, locked, off ] =
            names.map((name) => createNote(`${name}.excalidrawlib`));
        const content = kept.getContent();
        const copy = createNote("kept.excalidrawlib");
        run(() => copy.setContent(content));

        const listed = async () => (await list())
            .map(({ title }) => title.replace(".excalidrawlib", ""))
            .filter((name) => names.includes(name));
        expect(await listed()).toEqual(names);

        run(() => archived.setLabel("archived"));
        run(() => off.setLabel(CANVAS_LIBRARY_OFF_LABEL));
        run(() => deleted.deleteNote());
        vi.spyOn(becca.getNoteOrThrow(locked.noteId), "isContentAvailable").mockReturnValue(false);
        expect(await listed()).toEqual([ "kept" ]);
    });

    it("lists protected files in a protected session, also those found by their name", async () => {
        protectedSessionService.setDataKey(new Uint8Array(16).fill(7));
        // The database has the titles of all three encrypted.
        const owner = createNote("Secrets", { type: "code", isProtected: true });
        const attach = (title: string) => run(() => owner.saveAttachment({
            role: "file", mime: UNKNOWN_MIME, title, content: buildContent()
        }));
        const attachment = attach("secret a.excalidrawlib");
        attach("secret b.txt");
        const note = createNote("secret c.excalidrawlib", { isProtected: true });
        const ids = [ attachment.attachmentId, note.noteId ];

        const listed = async () => (await list())
            .filter(({ title, entityId }) => title.startsWith("secret") || ids.includes(entityId))
            .map(({ entityId }) => entityId);
        expect(await listed()).toEqual(ids);

        protectedSessionService.resetDataKey();
        expect(await listed()).toEqual([]);
    });

    it("leaves out a file that is deleted before another note is created", async () => {
        const title = "created last.excalidrawlib";
        const listed = async () => (await list()).some((file) => file.title === title);
        const note = createNote(title);
        expect(await listed()).toBe(true);
        run(() => note.deleteNote());
        expect(await listed()).toBe(false);
    });
});
