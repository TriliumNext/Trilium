import type { NoteType } from "@triliumnext/commons";
import { strToU8, zipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";

import * as cls from "../services/context.js";
import zipImport from "../services/import/zip.js";
import noteService from "../services/notes.js";
import permissionService from "../services/permission_service.js";
import { canOnlyAdminsEdit, ensureScriptTrusted } from "../services/script_trust.js";
import { getSql } from "../services/sql/index.js";
import TaskContext from "../services/task_context.js";
import userHomes from "../services/user_homes.js";
import userService from "../services/user_service.js";
import becca from "./becca.js";
import type BNote from "./entities/bnote.js";

/** Standalone has no users, so nothing is filtered there. */
const isBrowserRuntime = typeof self !== "undefined";

let malloryId: string;
let malloryHome: string;
let counter = 0;

/** What Trilium can run: scripts, the markup that a script includes, share templates and SQL consoles. */
const SCRIPT_TYPES: [ NoteType, string ][] = [
    [ "code", "application/javascript;env=backend" ], [ "code", "application/javascript;env=frontend" ],
    [ "code", "text/javascript" ], [ "file", "application/x-javascript" ], [ "launcher", "application/javascript" ],
    [ "code", "text/jsx" ], [ "code", "text/html" ], [ "file", "text/html" ], [ "render", "text/html" ],
    [ "code", "application/x-ejs" ], [ "code", "text/x-sqlite;schema=trilium" ]
];

/** What a member must not be able to do to, or read from, the notes of others. */
describe.skipIf(isBrowserRuntime)("member isolation", () => {
    beforeAll(() => {
        cls.initAsSystem(() => {
            malloryId = userService.createUser(`iso-mallory-${Date.now()}`, null, false);
            malloryHome = userHomes.ensureUserNotes(malloryId, "iso-mallory").noteId;
        });
    });

    describe("script trust", () => {
        it("does not trust a script without a known owner", () => {
            const script = cls.initAsSystem(() => createScript("root"));
            expect(canOnlyAdminsEdit(script.noteId)).toBe(true);
            for (const ownerId of [ null, "nobody" ]) {
                getSql().execute("UPDATE notes SET ownerId = ? WHERE noteId = ?", [ ownerId, script.noteId ]);
                expect(canOnlyAdminsEdit(script.noteId), String(ownerId)).toBe(false);
                expect(() => cls.initAsSystem(() => ensureScriptTrusted(script, "backend"))).toThrow();
            }
        });

        it("gives an imported note an owner when its clone comes first in the archive", async () => {
            const root = asUser(malloryId, () => createNote(malloryHome, "iso import"));
            const note = {
                noteId: "isoZipNote01", title: "script", type: "code", mime: "application/javascript;env=frontend",
                format: "html", isClone: false, attributes: [], attachments: [], notePath: [ "isoZipNote01" ]
            };
            const buffer = zipSync({
                "!!!meta.json": strToU8(JSON.stringify({ formatVersion: 2, appVersion: "0.0.0", files: [
                    { ...note, noteId: "isoZipFirst1", title: "first", type: "text", mime: "text/html", dataFileName: "first.html", notePath: [ "isoZipFirst1" ] },
                    { ...note, isClone: true, dataFileName: "clone.html" },
                    { ...note, dataFileName: "script.js" }
                ] })),
                "first.html": strToU8("<p>1</p>"), "clone.html": strToU8(""), "script.js": strToU8("1")
            });
            await asUser(malloryId, () => zipImport.importZip(
                TaskContext.getInstance(`iso-${nextId()}`, "importNotes", { textImportedAsText: true } as never),
                Buffer.from(buffer), root));
            const owners = getSql().getColumn(
                "SELECT ownerId FROM notes JOIN branches USING (noteId) WHERE parentNoteId = ?", [ root.noteId ]);
            expect(owners.length).toBeGreaterThan(0);
            expect(new Set(owners)).toEqual(new Set([ malloryId ]));
        });

        it("lets only the owner and admins change a script in a shared folder", () => {
            const { folder, script, text } = cls.initAsSystem(() => {
                const folder = createNote("root", "iso shared folder");
                permissionService.setUserAccess(folder.noteId, malloryId, true);
                return { folder, script: createScript(folder.noteId), text: createNote(folder.noteId, "iso shared text") };
            });
            const setType = ({ noteId }: BNote, type: NoteType, mime: string) => {
                const note = becca.getNoteOrThrow(noteId);
                note.type = type;
                note.mime = mime;
                note.save();
            };

            asUser(malloryId, () => {
                text.setContent("evil()");
                for (const change of [
                    () => script.setContent("evil()"),
                    () => script.setLabel("run", "hourly"),
                    () => createNote(script.noteId, "iso module"),
                    () => setType(script, "text", "text/html"),
                    ...SCRIPT_TYPES.map(([ type, mime ]) => () => setType(text, type, mime))
                ]) {
                    expect(change, String(change)).toThrow(/read-only/);
                }
                setType(text, "code", "text/css");

                const own = createScript(folder.noteId);
                own.setContent("2");
                expect(permissionService.canUserWriteNote(own.noteId, malloryId)).toBe(true);
            });
            const stored = cls.initAsSystem(() => becca.getNoteOrThrow(script.noteId));
            expect([ stored.type, stored.getContent(), stored.hasLabel("run") ]).toEqual([ "code", "1", false ]);
            expect([ text, script ].map(({ noteId }) => permissionService.canUserWriteNote(noteId, malloryId))).toEqual([ true, false ]);
            // Nobody else can change the script, so the shared folder does not keep it from running.
            expect([ text, script ].map(({ noteId }) => canOnlyAdminsEdit(noteId))).toEqual([ false, true ]);
        });

        it("starts nothing in a copy of another user's script", () => {
            const { folder, note } = asUser(malloryId, () => {
                const folder = createNote(malloryHome, "iso folder to copy");
                const script = createScript(folder.noteId);
                script.addLabel("run", "hourly");
                script.addLabel("isoPlain");
                const note = createNote(folder.noteId, "iso note to copy");
                note.addRelation("runOnNoteChange", script.noteId);
                note.addLabel("webViewSrc", "https://example.com");
                return { folder, note };
            });
            const copyAs = (userId: string, parentNoteId: string) => asUser(userId, () =>
                noteService.duplicateSubtree(folder.noteId, parentNoteId).note.getChildNotes()
                    .map((child) => child.getOwnedAttributes().map(({ name }) => name).sort()));

            const active = [ [ "isoPlain", "run" ], [ "runOnNoteChange", "webViewSrc" ] ];
            expect(copyAs(malloryId, malloryHome)).toEqual(active);
            expect(copyAs(userService.getAdminUserId(), "root"))
                .toEqual([ [ "disabled:run", "isoPlain" ], [ "disabled:runOnNoteChange", "webViewSrc" ] ]);
            expect(note.hasRelation("runOnNoteChange")).toBe(true);
        });

        it("does not turn a new note into another user's script through a template", () => {
            const shared = cls.initAsSystem(() => {
                const shared = createNote("root", "iso shared for new notes");
                permissionService.setUserAccess(shared.noteId, malloryId, true);
                return shared;
            });
            asUser(malloryId, () => {
                shared.addRelation("child:template", createScript(malloryHome).noteId);
                shared.addLabel("child:run", "hourly");
            });
            const createAs = (userId: string) => asUser(userId, () => noteService.createNewNote({
                parentNoteId: shared.noteId, title: "iso new", content: "", type: "text", isTypeDefaulted: true
            }).note);

            const byAdmin = createAs(userService.getAdminUserId());
            expect([ byAdmin.type, byAdmin.getContent() ]).toEqual([ "text", "" ]);
            const byMallory = createAs(malloryId);
            expect([ byMallory.type, byMallory.getContent() ]).toEqual([ "code", "1" ]);
        });
    });
});

function asUser<T>(userId: string, fn: () => T): T {
    return cls.init(() => {
        cls.set("userId", userId);
        return fn();
    });
}

function nextId() {
    return `${Date.now()}${counter++}`;
}

function createNote(parentNoteId: string, title: string) {
    return noteService.createNewNote({ parentNoteId, title, content: "", type: "text" }).note;
}

function createScript(parentNoteId: string) {
    return noteService.createNewNote({
        parentNoteId, title: "iso script", content: "1", type: "code", mime: "application/javascript;env=backend"
    }).note;
}
