import { getPersonalLaunchBarNoteId, type NoteType } from "@triliumnext/commons";
import { strToU8, zipSync } from "fflate";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import attributesRoute from "../routes/api/attributes.js";
import branchesRoute from "../routes/api/branches.js";
import revisionsRoute from "../routes/api/revisions.js";
import BackendScriptApi from "../services/backend_script_api.js";
import getSharedBootstrapItems, { isNextBasedTheme } from "../services/bootstrap_utils.js";
import bulkActionService from "../services/bulk_actions.js";
import cloningService from "../services/cloning.js";
import config from "../services/config.js";
import * as cls from "../services/context.js";
import eventService from "../services/events.js";
import handlers from "../services/handlers.js";
import { getIconPacks } from "../services/icon_packs.js";
import { addImportedAttribute } from "../services/import/utils.js";
import zipImport from "../services/import/zip.js";
import { getLog } from "../services/log.js";
import noteService, { checkImageAttachments } from "../services/notes.js";
import permissionService from "../services/permission_service.js";
import { canOnlyAdminsEdit, ensureScriptTrusted } from "../services/script_trust.js";
import * as scriptingGuard from "../services/scripting_guard.js";
import searchService from "../services/search/services/search.js";
import specialNotesService from "../services/special_notes.js";
import { getSql } from "../services/sql/index.js";
import TaskContext from "../services/task_context.js";
import userHomes from "../services/user_homes.js";
import userService from "../services/user_service.js";
import { CoreApiTester } from "../test/api_tester.js";
import becca from "./becca.js";
import { recoverFromRollback } from "./becca_loader.js";
import BAttribute from "./entities/battribute.js";
import BBranch from "./entities/bbranch.js";
import BEtapiToken from "./entities/betapi_token.js";
import BNote from "./entities/bnote.js";
import { isPubliclyShared } from "./note_visibility.js";

/** Standalone has no users, so nothing is filtered there. */
const isBrowserRuntime = typeof self !== "undefined";

let malloryId: string;
let bobId: string;
let malloryHome: string;
let bobHome: string;
let bobSecret: BNote;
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
            const suffix = Date.now();
            malloryId = userService.createUser(`iso-mallory-${suffix}`, null, false);
            bobId = userService.createUser(`iso-bob-${suffix}`, null, false);
            malloryHome = userHomes.ensureUserNotes(malloryId, "iso-mallory").noteId;
            bobHome = userHomes.ensureUserNotes(bobId, "iso-bob").noteId;
            bobSecret = createNote(bobHome, "iso secret", bobId);
        });
    });

    describe("IDs chosen by the caller", () => {
        it("reserves the IDs that the system gives a meaning to", () => {
            const reserved = [
                "_isoNote", "none", "users", "lbBookmarks_x1", "lbXLaunchers_1", "lb_Launchers_x", "lbBookmarks_",
                "home_someone", "hidden_someone", "llmChat_someone", "linkSearch_someone"
            ];
            asUser(malloryId, () => {
                for (const noteId of reserved) {
                    expect(() => createForced(noteId, malloryHome), noteId).toThrow(/reserved/);
                    expect(becca.allNotes[noteId]?.title, noteId).not.toBe("forced");
                }
                expect(() => new BNote({ noteId: "home_isoDirect", title: "x", type: "text", mime: "text/html", ownerId: malloryId }).save()).toThrow(/reserved/);
                expect(createForced(`iso_free_${nextId()}`, malloryHome).ownerId).toBe(malloryId);
            });
            // The system creates such notes itself, also on behalf of a member.
            const linkSearch = asUser(malloryId, () => specialNotesService.openLinkSearchNote("iso", undefined));
            expect([ linkSearch.noteId, linkSearch.ownerId ]).toEqual([ `linkSearch_${malloryId}`, malloryId ]);
            const systemId = `_iso${nextId()}`;
            expect(cls.initAsSystem(() => createForced(systemId, "_hidden", bobId)).noteId).toBe(systemId);
        });

        it("creates a note for whoever asks, whatever the request names", async () => {
            const { body: { note } } = await CoreApiTester.build().post<{ note: { noteId: string } }>(`/api/notes/${malloryHome}/children?target=into`, {
                body: { title: "mine", type: "text", content: "", ownerId: userService.getAdminUserId(), ignoreForbiddenParents: true },
                session: { userId: malloryId }
            });
            expect(becca.allNotes[note.noteId].ownerId).toBe(malloryId);
        });

        it("does not hand over an attribute of another note", () => {
            const label = cls.initAsSystem(() => bobSecret.addAttribute("label", "isoMine", "1"));
            const own = asUser(malloryId, () => createNote(malloryHome, "iso own"));
            const steal = { attributeId: label.attributeId, type: "label", name: "stolen", value: "" };

            asUser(malloryId, () => {
                expect(() => attributesRoute.addNoteAttribute(
                    { params: { noteId: own.noteId }, body: steal } as never)).toThrow();
                expect(() => attributesRoute.setNoteAttribute(
                    { params: { noteId: own.noteId }, body: steal } as never)).toThrow();
                expect(() => noteService.createNewNote({
                    parentNoteId: malloryHome, title: "t", content: "", type: "text", attributes: [ steal ]
                } as never)).toThrow();
            });

            expect(getSql().getRow("SELECT noteId, name FROM attributes WHERE attributeId = ?", [ label.attributeId ]))
                .toEqual({ noteId: bobSecret.noteId, name: "isoMine" });
            expect(cls.initAsSystem(() => becca.allAttributes[label.attributeId].noteId)).toBe(bobSecret.noteId);
        });

        it("does not revive a deleted note of another user, but does the user's own", () => {
            const deleted = cls.initAsSystem(() => {
                const note = createNote(bobHome, "iso deleted", bobId);
                note.saveRevision();
                note.deleteNote();
                return note.noteId;
            });
            asUser(malloryId, () => {
                expect(() => createForced(deleted, malloryHome)).toThrow(/already exists/);
                expect(becca.getRevisionsFromQuery("SELECT * FROM revisions WHERE noteId = ?", [ deleted ])).toEqual([]);
            });
            expect(getSql().getRow("SELECT ownerId, isDeleted FROM notes WHERE noteId = ?", [ deleted ]))
                .toEqual({ ownerId: bobId, isDeleted: 1 });
            expect(asUser(bobId, () => createForced(deleted, bobHome)).noteId).toBe(deleted);
        });

        it("saves again what the user already has under an ID", () => {
            asUser(malloryId, () => {
                const token = new BEtapiToken({ name: "iso", tokenHash: "hash", userId: malloryId }).save();
                token.name = "iso renamed";
                expect(token.save().name).toBe("iso renamed");
                const revision = createNote(malloryHome, "iso described").saveRevision();
                revision.description = "mine";
                expect(revision.save().description).toBe("mine");
            });
        });

        it("does not overwrite a branch whose ID the parent and the note happen to form", () => {
            const { parent, child } = cls.initAsSystem(() => {
                const parent = createForced(`isoA${nextId()}`, bobHome, bobId);
                return { parent, child: createForced(`isoB_isoC${nextId()}`, parent.noteId, bobId) };
            });
            const [ , tail ] = child.noteId.split("_");
            const branchId = `${parent.noteId}_${child.noteId}`;
            asUser(malloryId, () => {
                const folder = createForced(`${parent.noteId}_isoB`, malloryHome);
                expect(() => createForced(tail, folder.noteId)).toThrow();
            });
            expect(getSql().getRow("SELECT parentNoteId, noteId FROM branches WHERE branchId = ?", [ branchId ]))
                .toEqual({ parentNoteId: parent.noteId, noteId: child.noteId });
        });

        it("keeps a draft revision from taking the attachments of the note whose ID it names", () => {
            cls.initAsSystem(() => {
                bobSecret.saveAttachment({ role: "file", mime: "text/plain", title: "passwords.txt", content: "BOB" });
            });
            const own = asUser(malloryId, () => createNote(malloryHome, "iso draft"));
            asUser(malloryId, () => {
                expect(() => revisionsRoute.saveDraftRevision({
                    params: { noteId: own.noteId },
                    body: { revisionId: bobSecret.noteId, type: "text", mime: "text/html", content: "x" }
                } as never)).toThrow();
                expect(own.getAttachments()).toEqual([]);
            });
        });
    });

    describe("bookmarks and launch bar", () => {
        it("bookmarks a visible note only in the user's own container, and only as a shortcut", () => {
            const ownBookmarks = getPersonalLaunchBarNoteId("_lbBookmarks", malloryId);
            const templateId = `isoTemplate${nextId()}`;
            asUser(malloryId, () => {
                becca.getNoteOrThrow(ownBookmarks).addAttribute("label", "isoPlanted", "1", true);
                createForced(templateId, malloryHome);
                expect(cloningService.toggleNoteInParent(true, "_templates", ownBookmarks)?.success).toBe(true);
            });
            cls.initAsSystem(() => {
                expect(becca.getNoteOrThrow("_templates").hasLabel("isoPlanted")).toBe(false);
                for (const child of becca.getNoteOrThrow("_templates").getChildNotes()) {
                    expect(child.hasLabel("isoPlanted"), child.noteId).toBe(false);
                }
                // A search by label walks from the label down, not from the note up.
                expect(searchService.searchNotes("#isoPlanted", { includeHiddenNotes: true }).map(({ noteId }) => noteId))
                    .not.toContain("_templates");
            });
        });

        it("keeps the attributes that a launcher inherits from its launch bar", () => {
            cls.initAsSystem(() => {
                const bar = becca.getNoteOrThrow(getPersonalLaunchBarNoteId("_lbVisibleLaunchers", bobId));
                bar.addAttribute("label", "isoBar", "1", true);
                const launcher = bar.getChildNotes().find((note) => note.type === "launcher");
                expect(launcher?.hasLabel("isoBar")).toBe(true);
            });
        });
    });

    it("does not count a note in the bookmarks of a public launch bar as shared", () => {
        const bookmarks = getPersonalLaunchBarNoteId("_lbBookmarks", malloryId);
        const note = cls.initAsSystem(() => {
            const bookmarked = createNote(malloryHome, "iso bookmarked", malloryId);
            new BBranch({ noteId: bookmarked.noteId, parentNoteId: bookmarks }).save();
            new BBranch({ noteId: bookmarks, parentNoteId: "_share" }).save();
            return bookmarked;
        });
        expect(isPubliclyShared(becca, note.noteId)).toBe(false);
        cls.initAsSystem(() => becca.getBranch(`_share_${bookmarks}`)?.markAsDeleted());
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

        it("lets only admins start a backend script of someone else through a relation", async () => {
            const { script, other, note } = cls.initAsSystem(() => {
                const script = createScript("root");
                const other = createScript("root");
                permissionService.setUserAccess(script.noteId, malloryId, false);
                permissionService.setUserAccess(other.noteId, malloryId, false);
                return { script, other, note: createNote(malloryHome, "iso started", malloryId) };
            });
            asUser(malloryId, () => {
                for (const name of [ "searchScript", "runOnNoteTitleChange", "runonnotechange", "child:runOnNoteCreation", "child:child:searchScript" ]) {
                    expect(() => note.addRelation(name, script.noteId), name).toThrow(/Only admins/);
                    expect(note.getOwnedRelations(name), name).toEqual([]);
                }
                expect(note.addRelation("isoPlain", script.noteId).value).toBe(script.noteId);
                expect(note.addLabel("searchScript", script.noteId).value).toBe(script.noteId);
                // A script of a member never runs on the server.
                const own = createScript(malloryHome);
                expect(note.addRelation("runOnNoteChange", own.noteId).value).toBe(own.noteId);
            });
            const { status } = await CoreApiTester.build().put(`/api/notes/${note.noteId}/attribute`, {
                session: { userId: malloryId }, body: { type: "relation", name: "searchScript", value: script.noteId }
            });
            expect(status).toBe(403);

            // What an admin set stays as it is, or goes.
            const relation = cls.initAsSystem(() => note.addRelation("searchScript", script.noteId));
            asUser(malloryId, () => {
                relation.position = 5;
                expect(relation.save().value).toBe(script.noteId);
                relation.value = other.noteId;
                expect(() => relation.save()).toThrow(/Only admins/);
                expect(relation.value).toBe(script.noteId);
                relation.isInheritable = true;
                expect(() => relation.save()).toThrow(/Only admins/);
                relation.markAsDeleted();
            });
            expect(note.hasRelation("searchScript")).toBe(false);
        });

        it("copies a relation to a script of an admin only where the admin meant it", async () => {
            const { script, folder, note } = cls.initAsSystem(() => {
                const script = createScript("root");
                permissionService.setUserAccess(script.noteId, malloryId, false);
                const folder = createNote(malloryHome, "iso script folder", malloryId);
                folder.addRelation("child:runOnNoteTitleChange", script.noteId);
                const note = createNote(malloryHome, "iso with script", malloryId);
                note.addRelation("runOnNoteTitleChange", script.noteId);
                return { script, folder, note };
            });
            const relationsOf = (note: BNote) => note.getOwnedAttributes().map(({ name, value }) => [ name, value ]);
            const active = [ [ "runOnNoteTitleChange", script.noteId ] ];
            const disabled = [ [ "disabled:runOnNoteTitleChange", script.noteId ] ];

            expect(relationsOf(asUser(malloryId, () => createNote(folder.noteId, "iso new")))).toEqual(active);
            const copy = asUser(malloryId, () => noteService.duplicateSubtree(note.noteId, malloryHome).note);
            expect(relationsOf(copy)).toEqual(disabled);
            asUser(malloryId, () => {
                const [ relation ] = copy.getOwnedRelations("disabled:runOnNoteTitleChange");
                relation.name = "runOnNoteTitleChange";
                expect(() => relation.save()).toThrow(/Only admins/);
            });

            asUser(malloryId, () => addImportedAttribute(copy, "relation", "searchScript", script.noteId, {}));
            expect(relationsOf(copy)).toContainEqual([ "disabled:searchScript", script.noteId ]);
            const root = asUser(malloryId, () => createNote(malloryHome, "iso import"));
            const buffer = zipSync({
                "!!!meta.json": strToU8(JSON.stringify({ formatVersion: 2, appVersion: "0.0.0", files: [ {
                    noteId: "isoZipStart1", title: "start", type: "text", mime: "text/html", format: "html", isClone: false,
                    notePath: [ "isoZipStart1" ], dataFileName: "start.html", attachments: [],
                    attributes: [ { type: "relation", name: "runOnNoteChange", value: "_isoStartScript", isInheritable: false, position: 10 } ]
                } ] })),
                "start.html": strToU8("<p>1</p>")
            });
            // An archive names a note outside of it only by the ID of a system note.
            cls.initAsSystem(() => {
                createForced("_isoStartScript", "_hidden");
            });
            await asUser(malloryId, () => zipImport.importZip(
                TaskContext.getInstance(`iso-${nextId()}`, "importNotes", { textImportedAsText: true } as never),
                Buffer.from(buffer), root));
            expect(relationsOf(root.allChildren[0])).toEqual([ [ "disabled:runOnNoteChange", "_isoStartScript" ] ]);

            const { deleteId } = asUser(malloryId, () => {
                const deleteId = `iso-${nextId()}`;
                note.deleteNote(deleteId);
                return { deleteId };
            });
            expect(deleteId).toBeTruthy();
            asUser(malloryId, () => noteService.undeleteNote(note.noteId, new TaskContext("no-progress-reporting", "undeleteNotes", null)));
            expect(relationsOf(becca.allNotes[note.noteId])).toEqual(active);
        });

        it("runs an event script of an admin for a member who cannot see it or what it includes", () => {
            const note = cls.initAsSystem(() => {
                const note = createNote(malloryHome, "iso event", malloryId);
                const script = noteService.createNewNote({
                    parentNoteId: "root", title: "iso event script", type: "code", mime: "application/javascript;env=backend",
                    content: `api.originEntity.setLabel("isoRan", isoLibrary.answer + "," + !!api.getNote("${bobSecret.noteId}"));`
                }).note;
                noteService.createNewNote({
                    parentNoteId: script.noteId, title: "isoLibrary", type: "code", mime: "application/javascript;env=backend",
                    content: "module.exports = { answer: 42 };"
                });
                note.addRelation("runOnNoteTitleChange", script.noteId);
                // A script of a member is not run, hidden or not.
                const foreign = noteService.createNewNote({
                    parentNoteId: bobHome, ownerId: bobId, title: "iso foreign", type: "code", mime: "application/javascript;env=backend",
                    content: `api.originEntity.setLabel("isoForeign", "1");`
                }).note;
                note.addRelation("runOnNoteTitleChange", foreign.noteId);
                return note;
            });
            vi.spyOn(scriptingGuard, "isScriptingEnabled").mockReturnValue(true);
            vi.spyOn(scriptingGuard, "assertScriptingEnabled").mockReturnValue();
            onTestFinished(() => void vi.restoreAllMocks());
            asUser(malloryId, () => {
                note.title = "iso event renamed";
                note.save();
                eventService.emit(eventService.NOTE_TITLE_CHANGED, note);
            });
            expect(note.getLabelValue("isoRan")).toBe("42,false");
            expect(note.hasLabel("isoForeign")).toBe(false);
        });

        it("runs a search script of an admin for a member who cannot see it, and drops hidden results", async () => {
            const { search, found } = cls.initAsSystem(() => {
                const found = createNote(malloryHome, "iso found", malloryId);
                const search = noteService.createNewNote({
                    parentNoteId: malloryHome, ownerId: malloryId, title: "iso search", type: "search", content: ""
                }).note;
                const script = noteService.createNewNote({
                    parentNoteId: "root", title: "iso search script", type: "code", mime: "application/javascript;env=backend",
                    content: `return [ "${found.noteId}", "${bobSecret.noteId}" ];`
                }).note;
                search.addRelation("searchScript", script.noteId);
                return { search, found };
            });
            vi.spyOn(scriptingGuard, "isScriptingEnabled").mockReturnValue(true);
            vi.spyOn(scriptingGuard, "assertScriptingEnabled").mockReturnValue();
            onTestFinished(() => void vi.restoreAllMocks());
            const { status, body } = await CoreApiTester.build().get<{ searchResultNoteIds: string[] }>(
                `/api/search-note/${search.noteId}`, { session: { userId: malloryId } });
            expect(status).toBe(200);
            expect(JSON.stringify(body)).toContain(found.noteId);
            expect(JSON.stringify(body)).not.toContain(bobSecret.noteId);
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

        it("disables in the copy also the labels that a script gets from other copied notes", () => {
            const sources: Record<string, (source: BNote, script: BNote) => void> = {
                folder: (source) => source.addAttribute("label", "run", "hourly", true),
                template: (source, script) => {
                    source.addLabel("run", "hourly");
                    script.addRelation("template", source.noteId);
                },
                inherit: (source, script) => {
                    source.addAttribute("label", "run", "hourly", true);
                    script.addRelation("inherit", source.noteId);
                }
            };
            for (const [ name, connect ] of Object.entries(sources)) {
                const { root, script } = asUser(malloryId, () => {
                    const root = createNote(malloryHome, `iso ${name} to copy`);
                    const source = createNote(root.noteId, "source");
                    const script = createScript(name === "folder" ? source.noteId : root.noteId);
                    connect(source, script);
                    return { root, script };
                });
                expect(script.getLabelValue("run"), name).toBe("hourly");
                const copyAs = (userId: string, parentNoteId: string) => asUser(userId, () => {
                    const { note } = noteService.duplicateSubtree(root.noteId, parentNoteId);
                    return note.getSubtree().notes.find(({ type }) => type === "code")?.getLabelValue("run");
                });
                expect(copyAs(malloryId, malloryHome), name).toBe("hourly");
                expect(copyAs(userService.getAdminUserId(), "root"), name).toBeNull();
            }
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

        it("runs no backend code of a member through a bulk action, whatever the type of its name", () => {
            const own = asUser(malloryId, () => createNote(malloryHome, "iso bulk"));
            const wasEnabled = config.Security.backendScriptingEnabled;
            config.Security.backendScriptingEnabled = true;
            try {
                for (const name of [ "executeScript", [ "executeScript" ], "toString" ]) {
                    asUser(malloryId, () => {
                        expect(() => bulkActionService.executeActions(
                            [ { name, script: "note.title = 'ran';" } as never ], [ own.noteId ]), String(name)).toThrow();
                    });
                }
                expect(own.title).toBe("iso bulk");
            } finally {
                config.Security.backendScriptingEnabled = wasEnabled;
            }
        });

        it("takes no bulk action that someone else can edit", () => {
            const action = (labelName: string) => JSON.stringify({ name: "addLabel", labelName });
            const planted = asUser(malloryId, () => {
                const template = createNote(malloryHome, "iso bulk template");
                template.addLabel("action", action("isoInherited"));
                permissionService.setUserAccess(template.noteId, bobId, false);
                return template;
            });
            const { bulk, target } = asUser(bobId, () => {
                const parent = createNote(bobHome, "iso bulk parent");
                parent.addAttribute("label", "action", action("isoOwnParent"), true);
                return { bulk: createNote(parent.noteId, "iso bulk note"), target: createNote(bobHome, "iso target") };
            });
            asUser(bobId, () => {
                bulk.addLabel("action", JSON.stringify({ name: "addLabel", labelName: "isoOwned" }));
                bulkActionService.executeActionsFromNote(bulk, [ target.noteId ]);
            });
            asUser(bobId, () => {
                bulk.addRelation("template", planted.noteId);
                expect(() => bulkActionService.executeActionsFromNote(bulk, [ target.noteId ])).toThrow(/not an admin can edit/);
            });
            expect([ "isoOwned", "isoOwnParent", "isoInherited" ].map((name) => target.hasLabel(name))).toEqual([ true, true, false ]);
        });

        it("runs no SQL that a member wrote", async () => {
            config.Security.sqlConsoleEnabled = true;
            onTestFinished(() => {
                config.Security.sqlConsoleEnabled = false;
            });
            const adminId = userService.getAdminUserId();
            const run = (parentNoteId: string, ownerId: string) => {
                const { note } = cls.initAsSystem(() => noteService.createNewNote({
                    parentNoteId, ownerId, title: "console", type: "code", mime: "text/x-sqlite;schema=trilium", content: "SELECT 1 AS one"
                }));
                return CoreApiTester.build().post(`/api/sql/execute/${note.noteId}`, { session: { userId: adminId } });
            };
            expect(await run(malloryHome, malloryId)).toMatchObject({ status: 403, body: { reason: "untrusted-script" } });
            expect(await run("root", adminId)).toMatchObject({ status: 200, body: { success: true } });
        });
    });

    describe("reading through references", () => {
        it("reads nothing through a relation that was refused", () => {
            const own = asUser(malloryId, () => createNote(malloryHome, "iso phantom"));
            asUser(malloryId, () => {
                expect(() => new BAttribute({
                    noteId: own.noteId, type: "relation", name: "template", value: bobSecret.noteId
                }).save()).toThrow();
                own.addLabel("isoRefresh", "1");
                expect(own.getAttributes().map((attribute) => attribute.name)).toEqual([ "isoRefresh" ]);
            });
        });

        it("copies the attachment of another note only for whoever puts the reference in", () => {
            const attachment = cls.initAsSystem(() =>
                bobSecret.saveAttachment({ role: "image", mime: "image/png", title: "scan.png", content: "BOB-BYTES" }));
            const html = `<p><img src="api/attachments/${attachment.attachmentId}/image/scan.png"></p>`;
            const own = asUser(malloryId, () => createNote(malloryHome, "iso reference"));
            asUser(malloryId, () => noteService.updateNoteData(own.noteId, html, []));
            cls.initAsSystem(() => noteService.updateNoteData(own.noteId, `${html}<p>edited</p>`, []));
            expect(own.getAttachments()).toEqual([]);

            // Bob pastes his picture into a note of his.
            const pasted = asUser(bobId, () => createNote(bobHome, "iso pasted"));
            asUser(bobId, () => noteService.updateNoteData(pasted.noteId, html, []));
            expect(pasted.getAttachments().map((copy) => copy.title)).toEqual([ "scan.png" ]);
        });

        it("leaves out the attributes that come from a note the member cannot see", () => {
            const child = cls.initAsSystem(() => {
                const parent = createNote(bobHome, "iso hidden parent", bobId);
                parent.addAttribute("label", "shareCredentials", "bob:inherited", true);
                const child = createNote(parent.noteId, "iso shared child", bobId);
                child.addLabel("isoOwn", "1");
                permissionService.setUserAccess(child.noteId, malloryId, false);
                return child;
            });
            const names = (userId: string) => asUser(userId, () => attributesRoute.getEffectiveNoteAttributes(
                { params: { noteId: child.noteId } } as never)?.map((attribute) => attribute.name));
            expect(names(malloryId)).toEqual([ "isoOwn" ]);
            expect(names(bobId)).toContain("shareCredentials");

            // Neither does a search quote them or compare with their value.
            const search = (userId: string) => asUser(userId, () => ({
                snippet: searchService.extractAttributeSnippet(child.noteId, [ "inherited" ]),
                compared: searchService.searchNotes("note.labels.shareCredentials >= 'bob:i'").map(({ noteId }) => noteId)
            }));
            expect(search(malloryId)).toEqual({ snippet: "", compared: [] });
            expect(search(bobId)).toEqual({
                snippet: expect.stringContaining("bob:inherited"), compared: expect.arrayContaining([ child.noteId ])
            });
        });

        it("takes no regular expression from a member", () => {
            const { searchContextError, results } = asUser(malloryId, () => {
                const note = createNote(malloryHome, "iso regex");
                note.addLabel("isoRegex", "aaa");
                const results = searchService.searchNotes("#isoRegex %= '^a+$'");
                return { results, searchContextError: searchService.validateSearchQuery("#isoRegex %= '^a+$'") };
            });
            expect(results).toEqual([]);
            expect(searchContextError).toBeTruthy();
            expect(cls.initAsSystem(() => searchService.searchNotes("#isoRegex %= '^a+$'"))).toHaveLength(1);

            // A backend script is an admin's, also when a member's change starts it.
            const startNote = cls.initAsSystem(() => createNote("root", "iso regex script"));
            const { searchForNotes } = new BackendScriptApi(startNote, { startNote });
            expect(asUser(malloryId, () => searchForNotes("#isoRegex %= '^a+$'", {}))).toHaveLength(1);
        });
    });

    describe("writes that are refused", () => {
        it("puts back what the write changed, without loading every note again", () => {
            const { shared, branch } = cls.initAsSystem(() => {
                const shared = createNote(bobHome, "iso read-only", bobId);
                permissionService.setUserAccess(shared.noteId, malloryId, false);
                return { shared, branch: shared.getParentBranches()[0] };
            });
            const label = cls.initAsSystem(() => shared.addAttribute("label", "isoKept", "before"));
            const reset = vi.spyOn(becca, "reset");
            asUser(malloryId, () => {
                const note = becca.getNoteOrThrow(shared.noteId);
                note.title = "changed";
                expect(() => note.save()).toThrow();
                label.value = "after";
                expect(() => label.save()).toThrow();
                branch.prefix = "changed";
                expect(() => branch.save()).toThrow();
                expect(() => note.addLabel("isoNew", "1")).toThrow();
                expect(() => new BBranch({ noteId: shared.noteId, parentNoteId: malloryHome }).save()).toThrow();
            });
            expect([ shared.title, label.value, branch.prefix ]).toEqual([ "iso read-only", "before", null ]);
            expect(cls.initAsSystem(() => shared.getOwnedAttributes().map(({ name }) => name))).toEqual([ "isoKept" ]);
            expect(shared.allParents.map(({ noteId }) => noteId)).toEqual([ bobHome ]);
            expect(reset).not.toHaveBeenCalled();
            reset.mockRestore();
        });

        it("takes out what a refused write added next to the stored notes", () => {
            const { folder, child, other } = cls.initAsSystem(() => {
                const folder = createNote(bobHome, "iso folder to read", bobId);
                const child = createNote(folder.noteId, "iso child to write", bobId);
                const other = createNote(folder.noteId, "iso other", bobId);
                permissionService.setUserAccess(folder.noteId, malloryId, false);
                permissionService.setUserAccess(child.noteId, malloryId, true);
                return { folder, child, other };
            });
            const [ stored ] = child.allParentBranches;
            const newId = `isoRefused${nextId()}`;
            asUser(malloryId, () => {
                expect(() => new BBranch({ noteId: child.noteId, parentNoteId: folder.noteId }).save()).toThrow(/read-only/);
                expect(() => new BBranch({ branchId: newId, noteId: child.noteId, parentNoteId: other.noteId }).save()).toThrow(/read-only/);
                expect(() => other.addRelation("isoLink", child.noteId)).toThrow(/read-only/);
                expect(() => new BNote({ noteId: newId, ownerId: bobId, title: "x", type: "text", mime: "text/html" }).save()).toThrow(/read-only/);
            });
            expect(child.allParentBranches).toEqual([ stored ]);
            expect(becca.allChildParentToBranch[`${child.noteId}-${folder.noteId}`]).toBe(stored);
            expect(other.allChildren).toEqual([]);
            expect(child.allTargetRelations).toEqual([]);
            expect([ newId in becca.allNotes, newId in becca.allBranches ]).toEqual([ false, false ]);
        });

        it("loads the notes again when a refused one took the place of a stored one", () => {
            const { noteId } = cls.initAsSystem(() => {
                const stored = createNote(bobHome, "iso stored", bobId);
                const copy = new BNote({ noteId: stored.noteId, title: "iso copy", type: "text", mime: "text/html" });
                Object.assign(copy, {
                    beforeSaving: () => {
                        throw new Error("refused");
                    }
                });
                expect(() => copy.save()).toThrow("refused");
                return stored;
            });
            expect(becca.allNotes[noteId]).toMatchObject({ title: "iso stored" });
            expect(becca.allNotes[noteId].allParents).toHaveLength(1);
        });

        it("restores nothing for an entity without stored notes, or while the notes are loading", () => {
            const note = cls.initAsSystem(() => createNote(bobHome, "iso untouched", bobId));
            const refuse = (entity: object) => cls.initAsSystem(() => eventService.emit(eventService.WRITE_REFUSED, { entity }));
            const parents = [ ...note.allParents ];
            refuse(new BAttribute());
            refuse(Object.assign(new BBranch(), { noteId: note.noteId, parentNoteId: "isoGone" }));
            expect(note.allParents).toEqual(parents);

            note.title = "unsaved";
            becca.loaded = false;
            refuse(note);
            becca.loaded = true;
            expect(note.title).toBe("unsaved");
            refuse(note);
            expect(note.title).toBe("iso untouched");
        });

        it("leaves a virtual note as it is", () => {
            const help = Object.values(becca.allNotes).find((note) => note.isVirtual && note.ownedAttributes.length > 0);
            const attribute = help?.ownedAttributes[0];
            expect(attribute).toBeDefined();
            const before = attribute?.value;
            asUser(malloryId, () => {
                expect(() => attributesRoute.updateNoteAttribute({
                    params: { noteId: help?.noteId },
                    body: { attributeId: attribute?.attributeId, type: attribute?.type, name: attribute?.name, value: "javascript:1" }
                } as never)).toThrow();
            });
            expect(attribute?.value).toBe(before);
        });

        it("refuses to erase, sort or reorder what the member can only read", async () => {
            const shared = cls.initAsSystem(() => {
                const shared = createNote(bobHome, "iso history", bobId);
                shared.saveRevision();
                permissionService.setUserAccess(shared.noteId, malloryId, false);
                return shared;
            });
            const branches = cls.initAsSystem(() => [ "b", "a" ].map((title) => createNote(shared.noteId, title, bobId).getParentBranches()[0]));
            const mine = cls.initAsSystem(() => createNote(malloryHome, "iso mine", malloryId).getParentBranches()[0]);
            const positions = () => branches.map(({ notePosition }) => notePosition);
            const before = positions();
            const [ revision ] = shared.getRevisions();
            asUser(malloryId, () => {
                expect(() => revisionsRoute.eraseAllRevisions({ params: { noteId: shared.noteId } } as never)).toThrow();
                expect(() => revisionsRoute.eraseRevision({ params: { revisionId: revision.revisionId } } as never)).toThrow();
            });
            expect(shared.getRevisions()).toHaveLength(1);

            const put = async (url: string) => (await CoreApiTester.build().put(url, { session: { userId: malloryId }, body: { sortBy: "title" } })).status;
            expect(await put(`/api/notes/${shared.noteId}/sort-children`)).toBe(403);
            for (const { branchId } of [ branches[1], mine ]) {
                expect(await put(`/api/branches/${branchId}/move-before/${branches[0].branchId}`)).toBe(403);
                expect(await put(`/api/branches/${branchId}/move-after/${branches[0].branchId}`)).toBe(403);
            }
            expect(positions()).toEqual(before);
        });

        it("expands only the branches that the member can see", async () => {
            const own = asUser(malloryId, () => createNote(malloryHome, "iso expanded"));
            const expand = (note: BNote) => CoreApiTester.build().put(
                `/api/branches/${note.allParentBranches[0].branchId}/expanded/1`, { session: { userId: malloryId } });
            const isExpanded = (note: BNote) => getSql().getValue(
                "SELECT isExpanded FROM branches WHERE branchId = ?", [ note.allParentBranches[0].branchId ]);
            await expand(own);
            await expand(bobSecret);
            expect([ isExpanded(own), isExpanded(bobSecret) ]).toEqual([ 1, 0 ]);
        });

        it("restores the positions of the siblings when a note cannot be placed next to them", () => {
            const { target, sibling } = cls.initAsSystem(() => {
                const folder = createNote(bobHome, "iso writable", bobId);
                permissionService.setUserAccess(folder.noteId, malloryId, true);
                const target = createNote(malloryHome, "iso own folder", malloryId);
                return { target: createNote(folder.noteId, "iso foreign", bobId).getParentBranches()[0], sibling: createNote(target.noteId, "iso sibling", malloryId).getParentBranches()[0] };
            });
            const before = sibling.notePosition;
            asUser(malloryId, () => {
                const params = { branchId: target.branchId, beforeBranchId: sibling.branchId };
                expect(() => getSql().transactional(() => branchesRoute.moveBranchBeforeNote({ params } as never))).toThrow(/another user/);
                // What the server does when a transaction rolls back.
                recoverFromRollback();
            });
            expect(becca.allBranches[sibling.branchId ?? ""].notePosition).toBe(before);
        });

        it("keeps a sorted note sorted when a member renames a note in it", async () => {
            const { folder, first } = cls.initAsSystem(() => {
                const folder = createNote(bobHome, "iso sorted", bobId);
                folder.addLabel("sorted", "title");
                const [ first ] = [ "a", "b" ].map((title) => createNote(folder.noteId, title, bobId));
                permissionService.setUserAccess(folder.noteId, malloryId, false);
                permissionService.setUserAccess(first.noteId, malloryId, true);
                return { folder, first };
            });
            await CoreApiTester.build().put(`/api/notes/${first.noteId}/title`, { session: { userId: malloryId }, body: { title: "c" } });
            const sorted = folder.getAllChildBranches().sort((a, b) => a.notePosition - b.notePosition);
            expect(sorted.map(({ noteId }) => becca.allNotes[noteId].title)).toEqual([ "b", "c" ]);
        });

        it("lets only the owner set the labels that publish a note or make it the place for something", () => {
            const shared = cls.initAsSystem(() => {
                const shared = createNote(bobHome, "iso places", bobId);
                permissionService.setUserAccess(shared.noteId, malloryId, true);
                return shared;
            });
            for (const name of [ "inbox", "calendarRoot", "searchHome", "workspaceLlmChatHome", "child:inbox", "child:child:shareRaw",
                "shareAlias", "shareCredentials", "sharecredentials", "customRequestHandler" ]) {
                asUser(malloryId, () => expect(() => shared.addLabel(name, "x"), name).toThrow());
                asUser(bobId, () => {
                    const label = shared.addAttribute("label", name, "x");
                    asUser(malloryId, () => expect(() => label.markAsDeleted(), name).toThrow());
                    label.markAsDeleted();
                });
            }
            const alias = asUser(bobId, () => shared.addAttribute("label", "shareAlias", "iso-alias"));
            asUser(malloryId, () => {
                expect(alias.save().value).toBe("iso-alias");
                alias.value = "taken";
                expect(() => alias.save()).toThrow(/Only the owner/);
            });
            expect(alias.value).toBe("iso-alias");
            for (const name of [ "isoPlain", "shareholders" ]) {
                asUser(malloryId, () => expect(shared.addAttribute("label", name, "1").name).toBe(name));
            }
        });

        it("saves the searches of a user nowhere that an editor of their note chose", () => {
            const { shared, planted } = cls.initAsSystem(() => {
                const shared = createNote(bobHome, "iso chosen", bobId);
                permissionService.setUserAccess(shared.noteId, malloryId, true);
                const planted = createNote(malloryHome, "iso planted home", malloryId);
                permissionService.setUserAccess(planted.noteId, bobId, false);
                planted.addLabel("searchHome");
                return { shared, planted };
            });
            const saveSearch = () => asUser(bobId, () => {
                const { noteId } = specialNotesService.createSearchNote("iso", "root");
                return specialNotesService.saveSearchNote(noteId).notePath;
            });
            asUser(malloryId, () => shared.addRelation("inherit", planted.noteId));
            expect(saveSearch()).not.toContain(shared.noteId);

            cls.initAsSystem(() => shared.addLabel("searchHome"));
            expect(saveSearch()).toContain(shared.noteId);
            cls.initAsSystem(() => shared.removeLabel("searchHome"));
        });
    });

    it("follows a move out of a shared folder at once", () => {
        const { note, elsewhere, folder } = cls.initAsSystem(() => {
            const folder = createNote(bobHome, "iso folder", bobId);
            const elsewhere = createNote(bobHome, "iso elsewhere", bobId);
            permissionService.setUserAccess(folder.noteId, malloryId, true);
            return { note: createNote(folder.noteId, "iso moving", bobId), elsewhere, folder };
        });
        expect(permissionService.canUserWriteNote(note.noteId, malloryId)).toBe(true);
        cls.initAsSystem(() => {
            cloningService.cloneNoteToParentNote(note.noteId, elsewhere.noteId);
            becca.getBranchFromChildAndParent(note.noteId, folder.noteId)?.markAsDeleted();
        });
        expect(permissionService.canUserAccessNote(note.noteId, malloryId)).toBe(false);
    });

    it("refuses a scope of a deleted user", () => {
        const goneId = cls.initAsSystem(() => {
            const userId = userService.createUser("iso-gone", null, false);
            userService.deleteUser(userId);
            return userId;
        });
        expect(() => asUser(goneId, () => becca.notes["root"])).toThrow(/deleted user/);
    });

    it("runs no deletion script for a deletion that is refused", () => {
        const note = cls.initAsSystem(() => {
            const shared = createNote(bobHome, "iso keep", bobId);
            permissionService.setUserAccess(shared.noteId, malloryId, false);
            return shared;
        });
        const run = vi.spyOn(handlers, "runAttachedRelations");
        expect(() => asUser(malloryId, () => note.deleteNote())).toThrow(/read-only/);
        expect(() => asUser(malloryId, () => note.allParentBranches[0].deleteBranch())).toThrow(/read-only/);
        expect(run).not.toHaveBeenCalled();
        run.mockRestore();
    });

    it("leaves nothing of a new attribute that is refused", async () => {
        const shared = cls.initAsSystem(() => {
            const shared = createNote(bobHome, "iso no trace", bobId);
            permissionService.setUserAccess(shared.noteId, malloryId, false);
            return shared;
        });
        const { status } = await CoreApiTester.build().put(`/api/notes/${shared.noteId}/attribute`, {
            session: { userId: malloryId }, body: { type: "label", name: "isoNoTrace", value: "" }
        });
        expect(status).toBe(403);
        expect(shared.ownedAttributes.map(({ name }) => name)).not.toContain("isoNoTrace");
        expect(cls.initAsSystem(() => searchService.searchNotes("#isoNoTrace"))).toEqual([]);
    });

    describe("copies of notes shared with the user", () => {
        it("leaves out the relations to notes that the user cannot see", () => {
            const shared = cls.initAsSystem(() => {
                const shared = createNote(bobHome, "iso linking", bobId);
                shared.addRelation("internalLink", bobSecret.noteId);
                shared.addLabel("isoCopied", "1");
                permissionService.setUserAccess(shared.noteId, malloryId, false);
                return shared;
            });
            const { note } = asUser(malloryId, () => noteService.duplicateSubtree(shared.noteId, malloryHome));
            expect(note.ownedAttributes.map(({ name }) => name)).toEqual([ "isoCopied" ]);
        });

        it("indexes a label that starts a script by its disabled name", () => {
            const script = cls.initAsSystem(() => {
                const script = createNote(bobHome, "iso copied script", bobId);
                script.type = "code";
                script.mime = "application/javascript;env=frontend";
                script.save();
                script.addLabel("run", "isoCopiedRun");
                permissionService.setUserAccess(script.noteId, malloryId, false);
                return script;
            });
            const { note } = asUser(malloryId, () => noteService.duplicateSubtree(script.noteId, malloryHome));
            const find = (name: string) => cls.initAsSystem(() => becca.findAttributes("label", name)).filter(({ noteId }) => noteId === note.noteId);
            expect(note.ownedAttributes.map(({ name }) => name)).toEqual([ "disabled:run" ]);
            expect([ find("run"), find("disabled:run") ]).toEqual([ [], note.ownedAttributes ]);
        });

        it("does not count a relation inside the copy as one to the original note", () => {
            asUser(malloryId, () => {
                const folder = createNote(malloryHome, "iso inner links");
                const child = createNote(folder.noteId, "iso inner child");
                folder.addRelation("isoInner", child.noteId);
                const { note } = noteService.duplicateSubtree(folder.noteId, malloryHome);
                expect(note.getRelationValue("isoInner")).toBe(note.getChildNotes()[0].noteId);
                expect(child.allTargetRelations.map(({ noteId }) => noteId)).toEqual([ folder.noteId ]);
            });
        });
    });

    it("reads the links of a stored note only from text", () => {
        const { binary, empty } = cls.initAsSystem(() => ({
            binary: noteService.createNewNote({ parentNoteId: malloryHome, ownerId: malloryId, title: "iso binary", type: "file", mime: "application/octet-stream", content: new Uint8Array([ 1, 2 ]) }).note,
            empty: new BNote({ title: "iso empty", type: "text", mime: "text/html", ownerId: malloryId }).save()
        }));
        for (const note of [ binary, empty ]) {
            expect(asUser(malloryId, () => checkImageAttachments(note, "")).content).toBe("");
        }
        cls.initAsSystem(() => empty.deleteNote());
    });

    describe("what the routes answer about hidden notes", () => {
        it("answers for a hidden note as for a missing one", async () => {
            const api = CoreApiTester.build();
            const session = { userId: malloryId };
            const missing = "isoMissing";
            const ask = async (noteId: string) => {
                const size = await api.get(`/api/stats/note-size/${noteId}`, { session });
                const label = await api.put(`/api/notes/${noteId}/set-attribute`, { session, body: { type: "label", name: "shareCredentials", value: "x" } });
                const recent = await api.get(`/api/recent-changes/${noteId}`, { session });
                const map = cls.initAsSystem(() => createNote(malloryHome, "iso map", malloryId)).noteId;
                const relations = await api.post("/api/relation-map", { session, body: { relationMapNoteId: map, noteIds: [ noteId ] } });
                return [ size.status, label.status, recent.status, relations.status ];
            };
            expect(await ask(bobSecret.noteId)).toEqual([ 404, 404, 404, 200 ]);
            expect(await ask(missing)).toEqual([ 404, 404, 404, 200 ]);
        });

        it("counts only the member's notes in the space usage", async () => {
            const { body } = await CoreApiTester.build().get<{ content: { noteCount: number }; deletedNotes: { noteCount: number } }>(
                "/api/space-usage/overview", { session: { userId: malloryId } });
            const all = getSql().getValue<number>("SELECT COUNT(*) FROM notes WHERE isDeleted = 0");
            expect(body.content.noteCount).toBeLessThan(all / 2);
            expect(body.deletedNotes).toMatchObject({ size: 0, noteCount: 0 });
            const { body: root } = await CoreApiTester.build().get<{ deletedNotes: object; unusedAttachments: object }>(
                "/api/space-usage/note/root", { session: { userId: malloryId } });
            expect(root).toMatchObject({ deletedNotes: { size: 0, noteCount: 0 }, unusedAttachments: { size: 0 } });
        });
    });

    it("leaves a note without a visible place out of the search results", () => {
        const note = cls.initAsSystem(() => {
            const note = createNote(malloryHome, "iso placeless", malloryId);
            note.addLabel("isoPlaceless");
            return note;
        });
        const search = () => asUser(malloryId, () => searchService.searchNotes("#isoPlaceless"));
        expect(search().map(({ noteId }) => noteId)).toEqual([ note.noteId ]);
        vi.spyOn(note, "getBestNotePath").mockReturnValue(undefined as never);
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        expect(search()).toEqual([]);
    });

    it("logs no error about the hidden notes when a search reads sizes", () => {
        const error = vi.spyOn(getLog(), "error");
        const found = asUser(malloryId, () => searchService.searchNotes("note.contentSize >= 0"));
        expect(found.length).toBeGreaterThan(0);
        expect(error.mock.calls.filter(([ message ]) => String(message).includes("not found in becca"))).toEqual([]);
        error.mockRestore();
    });

    describe("attributes that come from hidden notes", () => {
        it("creates a note below a parent whose child relation leads to one", () => {
            const parent = cls.initAsSystem(() => {
                const note = createNote(malloryHome, "iso child relation", malloryId);
                note.addRelation("child:reviewer", bobSecret.noteId);
                note.addLabel("child:kept");
                return note;
            });
            const child = asUser(malloryId, () => createNote(parent.noteId, "iso below"));
            expect([ child.hasOwnedRelation("reviewer"), child.hasOwnedLabel("kept") ]).toEqual([ false, true ]);
        });

        it("saves the content of a note whose template has links", () => {
            const { note, template, link } = cls.initAsSystem(() => {
                const template = createNote("root", "iso linking template");
                const link = template.addRelation("internalLink", bobSecret.noteId);
                const note = createNote(malloryHome, "iso from template", malloryId);
                note.addRelation("template", template.noteId);
                return { note, template, link };
            });
            asUser(malloryId, () => noteService.updateNoteData(note.noteId, "<p>saved</p>"));
            expect(note.getContent()).toBe("<p>saved</p>");
            expect(template.getOwnedRelations("internalLink").map(({ attributeId }) => attributeId)).toEqual([ link.attributeId ]);
        });
    });

    describe("what every client loads", () => {
        it("takes styles, themes, fonts, icon packs and shortcuts only from who could run scripts there", async () => {
            const { fromMallory, fromBob, fromAdmin, editable } = cls.initAsSystem(() => {
                const adminId = userService.getAdminUserId();
                const notes = {
                    fromMallory: createStartupNote(malloryHome, malloryId, "isom"),
                    fromBob: createStartupNote(bobHome, bobId, "isob"),
                    fromAdmin: createStartupNote("root", adminId, "isoa"),
                    editable: createStartupNote("root", adminId, "isoe")
                };
                for (const note of [ notes.fromMallory, notes.fromAdmin ]) {
                    permissionService.setUserAccess(note.noteId, bobId, false);
                }
                permissionService.setUserAccess(notes.editable.noteId, bobId, false);
                permissionService.setUserAccess(notes.editable.noteId, malloryId, true);
                return notes;
            });
            const api = CoreApiTester.build();
            const read = async (userId: string) => {
                const get = async (url: string) => (await api.get<{ noteId: string }[]>(url, { session: { userId } })).body
                    .map(({ noteId }) => noteId);
                return {
                    css: asUser(userId, () => getSharedBootstrapItems("", true).appCssNoteIds),
                    iconPacks: asUser(userId, () => getIconPacks().map(({ manifestNoteId }) => manifestNoteId)),
                    themes: await get("/api/options/user-themes"),
                    fonts: await get("/api/options/user-fonts"),
                    shortcuts: await get("/api/keyboard-shortcuts-for-notes")
                };
            };
            const all = [ fromMallory, fromBob, fromAdmin, editable ].map(({ noteId }) => noteId);
            for (const [ userId, expected ] of [
                [ bobId, [ fromBob.noteId, fromAdmin.noteId ] ], [ userService.getAdminUserId(), [ fromAdmin.noteId ] ]
            ] as const) {
                for (const [ kind, noteIds ] of Object.entries(await read(userId))) {
                    expect.soft(noteIds?.filter((id) => id && all.includes(id)).sort(), kind)
                        .toEqual([ ...expected ].sort());
                }
            }
        });

        it("uses the theme of an admin when a member gives theirs the same name", () => {
            const base = (userId: string) => asUser(userId, () => isNextBasedTheme("iso-same-name"));
            cls.initAsSystem(() => {
                createTheme(malloryHome, malloryId, "next");
            });
            expect(base(userService.getAdminUserId())).toBe(false);
            expect(base(malloryId)).toBe(true);
            cls.initAsSystem(() => {
                createTheme("root", userService.getAdminUserId(), "next-dark");
            });
            expect(base(userService.getAdminUserId())).toBe(true);
        });
    });

    it("starts a script only by a label that nobody else can edit", async () => {
        const script = cls.initAsSystem(() => {
            const folder = createNote(bobHome, "iso label source", bobId);
            permissionService.setUserAccess(folder.noteId, malloryId, false);
            const note = noteService.createNewNote({
                parentNoteId: "root", title: "iso admin script", content: "1", type: "code", mime: "application/javascript;env=frontend"
            }).note;
            note.addRelation("inherit", folder.noteId);
            folder.addAttribute("label", "run", "frontendStartup", true);
            return note;
        });
        const getStarted = async () => (await CoreApiTester.build().get<{ noteId: string }[]>("/api/script/startup",
            { session: { userId: userService.getAdminUserId() } })).body.map(({ noteId }) => noteId);
        expect(await getStarted()).not.toContain(script.noteId);
        cls.initAsSystem(() => script.addLabel("run", "frontendStartup"));
        expect(await getStarted()).toContain(script.noteId);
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

function createNote(parentNoteId: string, title: string, ownerId?: string) {
    return noteService.createNewNote({ parentNoteId, title, content: "", type: "text", ownerId }).note;
}

function createForced(noteId: string, parentNoteId: string, ownerId?: string) {
    return noteService.createNewNote({ noteId, parentNoteId, title: "forced", content: "", type: "text", ownerId, ignoreForbiddenParents: true }).note;
}

function createScript(parentNoteId: string) {
    return noteService.createNewNote({
        parentNoteId, title: "iso script", content: "1", type: "code", mime: "application/javascript;env=backend"
    }).note;
}

/** A note with every label that changes the client of whoever sees the note. */
function createStartupNote(parentNoteId: string, ownerId: string, name: string) {
    const { note } = noteService.createNewNote({
        parentNoteId, ownerId, title: name, type: "file", mime: "application/json",
        content: JSON.stringify({ icons: { box: { glyph: "\uE000", terms: [ "box" ] } } })
    });
    note.saveAttachment({ role: "file", mime: "font/woff2", title: "f.woff2", content: "x" });
    for (const [ label, value ] of Object.entries({
        appCss: "", appTheme: name, customFont: "", iconPack: name, keyboardShortcut: "ctrl+alt+9"
    })) {
        note.addLabel(label, value);
    }
    return note;
}

function createTheme(parentNoteId: string, ownerId: string, base: string) {
    const { note } = noteService.createNewNote({ parentNoteId, ownerId, title: "theme", type: "code", mime: "text/css", content: "" });
    note.addLabel("appTheme", "iso-same-name");
    note.addLabel("appThemeBase", base);
}
