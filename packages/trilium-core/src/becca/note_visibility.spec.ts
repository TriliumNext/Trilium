import { getPersonalLaunchBarNoteId, USERS_NOTE_ID } from "@triliumnext/commons";
import { beforeAll, describe, expect, it } from "vitest";

import { ForbiddenError, NotFoundError } from "../errors.js";
import cloningService from "../services/cloning.js";
import branchService from "../services/branches.js";
import * as cls from "../services/context.js";
import hiddenSubtreeService from "../services/hidden_subtree.js";
import noteService from "../services/notes.js";
import permissionService from "../services/permission_service.js";
import NoteFlatTextExp from "../services/search/expressions/note_flat_text.js";
import NoteSet from "../services/search/note_set.js";
import searchService from "../services/search/services/search.js";
import { getSql } from "../services/sql/index.js";
import TaskContext from "../services/task_context.js";
import { createTaskStateNote, getTaskStates } from "../services/task_states.js";
import userHomes, { getHomeNoteId } from "../services/user_homes.js";
import userService from "../services/user_service.js";
import dateUtils from "../services/utils/date.js";
import becca from "./becca.js";
import { load } from "./becca_loader.js";
import type BBranch from "./entities/bbranch.js";
import BNote from "./entities/bnote.js";
import { canPlaceNote } from "./note_visibility.js";

/** Standalone has no users, so every scope there acts for the instance and nothing is filtered. */
const isBrowserRuntime = typeof self !== "undefined";

const SHARED_WITH_ME_NOTE_ID = "_sharedWithMe";

/**
 * Bob's home holds a project he shares with Alice, a secret he does not, and a note cloned into
 * both. Dave reaches a document through his group. The admin keeps a note of their own under
 * `root`, and Carol is an admin besides the primary one.
 */
interface Fixture {
    aliceId: string;
    bobId: string;
    carolId: string;
    daveId: string;
    aliceHome: BNote;
    bobHome: BNote;
    project: BNote;
    spec: BNote;
    secret: BNote;
    clone: BNote;
    template: BNote;
    teamDoc: BNote;
    adminNote: BNote;
}

let f: Fixture;

describe.skipIf(isBrowserRuntime)("note visibility", () => {
    beforeAll(() => {
        f = cls.initAsSystem(() => {
            const suffix = Date.now();
            const aliceId = userService.createUser(`vis-alice-${suffix}`, null, false);
            const bobId = userService.createUser(`vis-bob-${suffix}`, null, false);
            const carolId = userService.createUser(`vis-carol-${suffix}`, null, true);
            const daveId = userService.createUser(`vis-dave-${suffix}`, null, false);
            const aliceHome = userHomes.ensureUserHome(aliceId, `vis-alice-${suffix}`);
            const bobHome = userHomes.ensureUserHome(bobId, `vis-bob-${suffix}`);
            userHomes.ensureUserHome(daveId, `vis-dave-${suffix}`);

            bobHome.addAttribute("label", "visInherited", "fromBobHome", true);
            const template = createNote(bobHome.noteId, bobId, "vis template");
            template.addLabel("visTemplateLabel", "fromTemplate");

            const project = createNote(bobHome.noteId, bobId, "vis shared project");
            project.addRelation("template", template.noteId);
            const spec = createNote(project.noteId, bobId, "vis shared spec");
            const secret = createNote(bobHome.noteId, bobId, "vis bob secret");
            secret.addRelation("visPointsAt", project.noteId);
            project.addRelation("visSeeAlso", secret.noteId);
            const clone = createNote(secret.noteId, bobId, "vis cloned note");
            cloningService.cloneNoteToParentNote(clone.noteId, project.noteId);
            const teamDoc = createNote(bobHome.noteId, bobId, "vis team doc");
            const adminNote = createNote("root", userService.getAdminUserId(), "vis admin note");

            permissionService.setUserAccess(project.noteId, aliceId, false);
            const groupId = `visTeam${suffix}`;
            const now = dateUtils.utcNowDateTime();
            getSql().execute("INSERT INTO user_groups (groupId, name, dateCreated, utcDateModified) VALUES (?, ?, ?, ?)",
                [ groupId, groupId, now, now ]);
            getSql().execute("INSERT INTO user_group_members (userId, groupId, dateCreated) VALUES (?, ?, ?)",
                [ daveId, groupId, now ]);
            permissionService.grantPermission(teamDoc.noteId, null, groupId, false);

            return {
                aliceId, bobId, carolId, daveId, aliceHome, bobHome, project, spec, secret, clone, template,
                teamDoc, adminNote
            };
        });
    });

    it("shows a member their own notes, what is shared with them, root and the system notes, and nothing else", () => {
        asUser(f.aliceId, () => {
            for (const note of [ f.aliceHome, f.project, f.spec, f.clone ]) {
                expect(becca.getNote(note.noteId), note.title).toBe(note);
                expect(note.noteId in becca.notes).toBe(true);
            }
            expect(becca.getNote("root")).not.toBeNull();
            expect(becca.getNote("_hidden")).not.toBeNull();

            const hidden = [ f.bobHome, f.secret, f.template, f.teamDoc, f.adminNote ];
            for (const note of hidden) {
                expect(becca.getNote(note.noteId), note.title).toBeNull();
                expect(becca.notes[note.noteId]).toBeUndefined();
                expect(note.noteId in becca.notes).toBe(false);
                expect(() => becca.getNoteOrThrow(note.noteId)).toThrow(NotFoundError);
            }
            expect(becca.getNote(USERS_NOTE_ID)).toBeNull();
            expect(becca.getNote(getHomeNoteId(f.bobId))).toBeNull();

            const listed = new Set(Object.keys(becca.notes));
            expect(listed.has(f.project.noteId)).toBe(true);
            expect(hidden.some((note) => listed.has(note.noteId))).toBe(false);
            expect(becca.getNotes([ f.project.noteId, f.secret.noteId ], true).map((note) => note.noteId))
                .toEqual([ f.project.noteId ]);
        });
    });

    it("hides the SQL consoles, the backend log and its launchers from members, and from nobody else", () => {
        const { folder, launcherId } = cls.initAsSystem(() => {
            userHomes.ensureUserNotes(f.aliceId, "vis-alice-tools");
            // A folder left from when Alice was an admin.
            const folder = createNote("_sqlConsole", f.aliceId, "vis consoles of alice");
            return { folder, launcherId: getPersonalLaunchBarNoteId("_lbBackendLog", f.aliceId) };
        });
        const hiddenIds = [ "_sqlConsole", "_backendLog", launcherId ];
        const seenIds = () => hiddenIds.filter((noteId) => becca.getNote(noteId));

        expect(asUser(f.aliceId, seenIds)).toEqual([]);
        expect(asUser(f.carolId, seenIds)).toEqual(hiddenIds);
        expect(cls.initAsSystem(seenIds)).toEqual(hiddenIds);

        asUser(f.aliceId, () => {
            expect(becca.getNote(SHARED_WITH_ME_NOTE_ID)?.getChildNotes() ?? []).not.toContain(folder);
            expect(() => createNote("_sqlConsole", f.aliceId, "vis console")).toThrow();
            // The check of the launch bar finds the launcher that Alice cannot see.
            expect(() => hiddenSubtreeService.checkUserLaunchBar(f.aliceId)).not.toThrow();
        });
        cls.initAsSystem(() => folder.deleteNote());
    });

    it("shows admins and system scopes every note", () => {
        for (const view of [ () => asUser(f.carolId, visibleOf), () => cls.initAsSystem(visibleOf) ]) {
            expect(view()).toEqual([ true, true, true, true ]);
        }

        function visibleOf() {
            return [ f.secret, f.adminNote, f.teamDoc, f.project ].map((note) => becca.getNote(note.noteId) === note);
        }
    });

    it("refuses a read in a scope that acts for no user", () => {
        expect(() => cls.init(() => becca.getNote(f.secret.noteId))).toThrow("acts for no user");
    });

    it("reaches a note shared with a group through its members only", () => {
        expect(asUser(f.daveId, () => becca.getNote(f.teamDoc.noteId))).toBe(f.teamDoc);
        expect(asUser(f.aliceId, () => becca.getNote(f.teamDoc.noteId))).toBeNull();
        expect(asUser(f.daveId, () => becca.getNote(f.project.noteId))).toBeNull();
    });

    it("shows the owner of a note what others add below it", () => {
        const { added, addedChild } = cls.initAsSystem(() => {
            const added = createNote(f.teamDoc.noteId, f.daveId, "vis added by dave");
            return { added, addedChild: createNote(added.noteId, f.daveId, "vis added below by dave") };
        });

        asUser(f.bobId, () => {
            expect(becca.getNote(added.noteId)).toBe(added);
            expect(becca.getNote(addedChild.noteId)).toBe(addedChild);
            expect(f.teamDoc.getChildNotes().map((note) => note.noteId)).toContain(added.noteId);
        });
        expect(asUser(f.aliceId, () => becca.getNote(added.noteId))).toBeNull();
    });

    it("hides the branches and attributes of notes a member cannot see", () => {
        asUser(f.aliceId, () => {
            const secretBranch = becca.getBranchFromChildAndParent(f.secret.noteId, f.bobHome.noteId);
            const projectBranch = becca.getBranchFromChildAndParent(f.project.noteId, f.bobHome.noteId);
            const specBranch = becca.getBranchFromChildAndParent(f.spec.noteId, f.project.noteId);
            expect(secretBranch).toBeFalsy();
            expect(projectBranch).toBeFalsy();
            expect(specBranch).toBeTruthy();

            const branchNoteIds = new Set(Object.values(becca.branches).map((branch) => branch.noteId));
            expect(branchNoteIds.has(f.spec.noteId)).toBe(true);
            expect(branchNoteIds.has(f.secret.noteId)).toBe(false);

            const secretRelation = f.secret.getOwnedRelation("visPointsAt");
            expect(secretRelation).toBeTruthy();
            expect(becca.getAttribute(secretRelation?.attributeId ?? "")).toBeNull();
            expect(Object.values(becca.attributes).some((attr) => attr.noteId === f.secret.noteId)).toBe(false);
            expect(becca.findAttributes("relation", "visPointsAt")).toEqual([]);
            expect(becca.findAttributes("relation", "visSeeAlso").map((attr) => attr.noteId)).toEqual([ f.project.noteId ]);
        });
    });

    it("leaves out the parents, children and relations a member cannot see", () => {
        asUser(f.aliceId, () => {
            expect(f.project.getParentNotes().map((note) => note.noteId)).toEqual([ SHARED_WITH_ME_NOTE_ID ]);
            expect(f.clone.getParentNotes().map((note) => note.noteId)).toEqual([ f.project.noteId ]);
            expect(f.clone.getParentBranches().map((branch) => branch.parentNoteId)).toEqual([ f.project.noteId ]);
            expect(f.clone.parents.map((note) => note.noteId)).toEqual([ f.project.noteId ]);
            expect(f.project.getChildNotes().map((note) => note.noteId).sort())
                .toEqual([ f.spec.noteId, f.clone.noteId ].sort());

            const rootChildren = becca.getNoteOrThrow("root").getChildNotes().map((note) => note.noteId);
            expect(rootChildren).toContain(f.aliceHome.noteId);
            expect(rootChildren).not.toContain(f.adminNote.noteId);
            expect(rootChildren).not.toContain(USERS_NOTE_ID);

            expect(f.project.getTargetRelations().map((attr) => attr.noteId)).not.toContain(f.secret.noteId);
            // The relation is the project's own, so it stays; its target is out of reach.
            const seeAlso = f.project.getOwnedRelation("visSeeAlso");
            expect(seeAlso).toBeTruthy();
            expect(seeAlso?.targetNote).toBeFalsy();
        });
    });

    it("still applies what a shared note inherits from notes the member cannot see", () => {
        asUser(f.aliceId, () => {
            expect(f.project.getLabelValue("visInherited")).toBe("fromBobHome");
            expect(f.spec.getLabelValue("visInherited")).toBe("fromBobHome");
            expect(f.project.getLabelValue("visTemplateLabel")).toBe("fromTemplate");
        });
    });

    it("puts a member's home at the top of their tree, and an admin's view under the Users note", () => {
        asUser(f.aliceId, () => {
            expect(f.aliceHome.getParentNotes().map((note) => note.noteId)).toEqual([ "root" ]);
            expect(becca.getBranchFromChildAndParent(f.aliceHome.noteId, "root")?.isVirtual).toBe(true);
        });
        asUser(f.carolId, () => {
            expect(f.aliceHome.getParentNotes().map((note) => note.noteId)).toEqual([ USERS_NOTE_ID ]);
            expect(becca.getNote(SHARED_WITH_ME_NOTE_ID)).toBeNull();
        });
    });

    it("lists under Shared with me what a member can see but not reach, and nothing once they can", () => {
        asUser(f.aliceId, () => {
            const sharedWithMe = becca.getNote(SHARED_WITH_ME_NOTE_ID);
            expect(sharedWithMe?.isVirtual).toBe(true);
            expect(sharedWithMe?.getParentNotes().map((note) => note.noteId)).toEqual([ "root" ]);
            expect(sharedWithMe?.getChildNotes().map((note) => note.noteId)).toEqual([ f.project.noteId ]);

            // The tree route reaches the note and its icon through the branch and the attribute
            // maps; neither may add it to the Becca every user reads.
            const rootBranch = becca.getBranchFromChildAndParent(SHARED_WITH_ME_NOTE_ID, "root");
            expect(rootBranch?.childNote).toBe(sharedWithMe);
            const icon = sharedWithMe?.getOwnedLabel("iconClass");
            expect(icon?.value).toBe("bx bx-group");
            expect(becca.getAttribute(icon?.attributeId ?? "")).toBe(icon);
        });
        expect(SHARED_WITH_ME_NOTE_ID in becca.allNotes).toBe(false);
        // Nothing is shared with Bob, so he has no list.
        expect(asUser(f.bobId, () => becca.getNote(SHARED_WITH_ME_NOTE_ID))).toBeNull();
    });

    it("finds Shared with me in a search, which lists the children of root", () => {
        // The query of `FNote.getChildNoteIdsWithArchiveFiltering()`.
        const findRootChildren = (userId: string) => asUser(userId, () =>
            searchService.searchNotes('note.parents.noteId="root" #!archived').map((note) => note.noteId));

        const found = findRootChildren(f.aliceId);
        expect(found).toContain(f.aliceHome.noteId);
        expect(found).toContain(SHARED_WITH_ME_NOTE_ID);
        expect(asUser(f.aliceId, () => becca.getNoteOrThrow(SHARED_WITH_ME_NOTE_ID).getParentNotes()))
            .toHaveLength(1);

        for (const userId of [ f.bobId, f.carolId ]) {
            expect(findRootChildren(userId)).not.toContain(SHARED_WITH_ME_NOTE_ID);
        }
    });

    it("matches only the notes of the member's set, even one as large as the whole index", () => {
        asUser(f.aliceId, () => {
            const { notes: indexNotes } = becca.getFlatTextIndex();
            const noteSet = new NoteSet([ ...becca.getAllNoteSet().notes ]);
            while (noteSet.notes.length < indexNotes.length) {
                noteSet.add(new BNote().update([
                    `filler${noteSet.notes.length}`, "Filler", "text", "text/html", false, null, "", "", "", "", null
                ]));
            }

            const token = f.secret.title.toLowerCase();
            const candidates = new NoteFlatTextExp([ token ]).getCandidateNotes(noteSet);
            expect(indexNotes).toContain(f.secret);
            expect(candidates).not.toContain(f.secret);
        });
    });

    it("keeps a note under Shared with me when its owner bookmarks it or shares it publicly", () => {
        cls.initAsSystem(() => userHomes.ensureUserNotes(f.bobId, "vis-bob"));
        for (const parentNoteId of [ getPersonalLaunchBarNoteId("_lbBookmarks", f.bobId), "_share" ]) {
            asUser(f.bobId, () => {
                expect(cloningService.cloneNoteToParentNote(f.project.noteId, parentNoteId).success).toBe(true);
            });
            asUser(f.aliceId, () => {
                expect(becca.getNote(SHARED_WITH_ME_NOTE_ID)?.getChildNotes().map((note) => note.noteId), parentNoteId)
                    .toEqual([ f.project.noteId ]);
            });
            asUser(f.bobId, () => becca.getBranchFromChildAndParent(f.project.noteId, parentNoteId)?.markAsDeleted());
        }
    });

    it("lets a member place a shared note in their launch bar without making it theirs", () => {
        cls.initAsSystem(() => userHomes.ensureUserNotes(f.aliceId, "vis-alice"));
        const bookmarksId = `lbBookmarks_${f.aliceId}`;
        const visibleId = `lbVisibleLaunchers_${f.aliceId}`;
        const expectAccess = (canWrite: boolean) => {
            asUser(f.aliceId, () => {
                for (const { noteId } of [ f.project, f.spec ]) {
                    expect(becca.getView()?.canWriteNote(noteId)).toBe(canWrite);
                    expect(permissionService.getEffectivePermission(noteId, f.aliceId)).toEqual({ canRead: true, canWrite });
                }
                // The launch bar is no place in the tree, so the note stays where they find it.
                expect(becca.getNote(SHARED_WITH_ME_NOTE_ID)?.getChildNotes().map((note) => note.noteId)).toEqual([ f.project.noteId ]);
            });
        };
        const isInLaunchBar = (parentNoteId: string) => asUser(f.aliceId, () =>
            becca.getNoteOrThrow(parentNoteId).getChildNotes().some((note) => note.noteId === f.project.noteId));

        try {
            // A note they can only read can be bookmarked.
            asUser(f.aliceId, () => {
                expect(cloningService.toggleNoteInParent(true, f.project.noteId, bookmarksId)).toMatchObject({ success: true });
                expect(becca.getBranchFromChildAndParent(f.project.noteId, bookmarksId)?.isWeak).toBe(true);
                expect(cloningService.toggleNoteInParent(true, f.secret.noteId, bookmarksId)).toMatchObject({ success: false });
            });
            expect(isInLaunchBar(bookmarksId)).toBe(true);
            expectAccess(false);

            cls.initAsSystem(() => permissionService.setUserAccess(f.project.noteId, f.aliceId, true));
            asUser(f.aliceId, () => {
                expect(cloningService.cloneNoteToParentNote(f.project.noteId, visibleId).success).toBe(true);
            });
            expect(isInLaunchBar(visibleId)).toBe(true);
            expectAccess(true);

            cls.initAsSystem(() => permissionService.revokeUserAccess(f.project.noteId, f.aliceId));
            asUser(f.aliceId, () => {
                expect(becca.getNote(f.project.noteId)).toBeNull();
                expect(permissionService.canUserAccessNote(f.project.noteId, f.aliceId)).toBe(false);
            });
            expect(isInLaunchBar(bookmarksId)).toBe(false);
            expect(isInLaunchBar(visibleId)).toBe(false);
        } finally {
            cls.initAsSystem(() => {
                permissionService.setUserAccess(f.project.noteId, f.aliceId, false);
                for (const parentNoteId of [ bookmarksId, visibleId ]) {
                    becca.getBranchFromChildAndParent(f.project.noteId, parentNoteId)?.markAsDeleted();
                }
            });
        }
    });

    it("follows changes to notes and grants at once", () => {
        const later = cls.initAsSystem(() => createNote(f.project.noteId, f.bobId, "vis added later"));
        expect(asUser(f.aliceId, () => f.project.getChildNotes().map((note) => note.noteId))).toContain(later.noteId);

        cls.initAsSystem(() => permissionService.setUserAccess(f.secret.noteId, f.aliceId, false));
        expect(asUser(f.aliceId, () => becca.getNote(f.secret.noteId))).toBe(f.secret);

        cls.initAsSystem(() => permissionService.revokeUserAccess(f.secret.noteId, f.aliceId));
        expect(asUser(f.aliceId, () => becca.getNote(f.secret.noteId))).toBeNull();
    });

    it("shows a member the attachments of revisions of notes they can see", () => {
        const { visible, hidden } = cls.initAsSystem(() => ({
            visible: revisionAttachmentIdOf(f.project),
            hidden: revisionAttachmentIdOf(f.secret)
        }));
        const orphan = `visOrphan${Date.now()}`;
        cls.initAsSystem(() => getSql().execute(
            `INSERT INTO attachments (attachmentId, ownerId, role, mime, title, position, blobId, dateModified, utcDateModified, isDeleted)
             VALUES (?, 'visNoSuchOwner', 'file', 'text/plain', 'orphan', 0, NULL, ?, ?, 0)`,
            [ orphan, dateUtils.localNowDateTime(), dateUtils.utcNowDateTime() ]));

        expect(asUser(f.aliceId, () => becca.getAttachments([ visible, hidden, orphan ]).map((attachment) => attachment.attachmentId)))
            .toEqual([ visible ]);
        expect(cls.initAsSystem(() => becca.getAttachments([ visible, hidden, orphan ])).length).toBe(3);
    });

    it("reads string keys only, and writes through to the whole Becca", () => {
        asUser(f.bobId, () => {
            expect(becca.canSeeNote(SHARED_WITH_ME_NOTE_ID)).toBe(false);
            expect(Symbol.iterator in becca.notes).toBe(false);
        });
        asUser(f.aliceId, () => {
            const key = `visWritten${Date.now()}`;
            becca.notes[key] = f.secret;
            expect(becca.allNotes[key]).toBe(f.secret);
            expect(key in becca.notes).toBe(false);
            delete becca.notes[key];
            expect(key in becca.allNotes).toBe(false);
        });
    });

    it("finds only what a member can see", () => {
        const found = asUser(f.aliceId, () => searchService.searchNotes("vis").map((note) => note.noteId));
        expect(found).toContain(f.project.noteId);
        expect(found).not.toContain(f.secret.noteId);
        expect(found).not.toContain(f.adminNote.noteId);
        expect(found).not.toContain(f.template.noteId);
    });
});

/**
 * Bob shares one project with Alice to read and another to write. A note of Alice's is the target of a
 * relation in a note of Bob's that she cannot see.
 */
interface WriteFixture {
    aliceId: string;
    bobId: string;
    aliceHome: BNote;
    aliceNote: BNote;
    relationTarget: BNote;
    readProject: BNote;
    readSpec: BNote;
    writeProject: BNote;
    writeSpec: BNote;
    bobSecret: BNote;
}

describe.skipIf(isBrowserRuntime)("note write access", () => {
    let w: WriteFixture;

    beforeAll(() => {
        w = cls.initAsSystem(() => {
            const suffix = Date.now();
            const aliceId = userService.createUser(`write-alice-${suffix}`, null, false);
            const bobId = userService.createUser(`write-bob-${suffix}`, null, false);
            const aliceHome = userHomes.ensureUserHome(aliceId, `write-alice-${suffix}`);
            const bobHome = userHomes.ensureUserHome(bobId, `write-bob-${suffix}`);
            const aliceNote = createNote(aliceHome.noteId, aliceId, "write alice note");
            const readProject = createNote(bobHome.noteId, bobId, "write read project");
            const readSpec = createNote(readProject.noteId, bobId, "write read spec");
            const writeProject = createNote(bobHome.noteId, bobId, "write write project");
            const writeSpec = createNote(writeProject.noteId, bobId, "write write spec");
            const bobSecret = createNote(bobHome.noteId, bobId, "write bob secret");
            const relationTarget = createNote(aliceHome.noteId, aliceId, "write relation target");
            bobSecret.addRelation("writePointsAt", relationTarget.noteId);
            permissionService.setUserAccess(readProject.noteId, aliceId, false);
            permissionService.setUserAccess(writeProject.noteId, aliceId, true);
            return { aliceId, bobId, aliceHome, aliceNote, relationTarget, readProject, readSpec, writeProject, writeSpec, bobSecret };
        });
    });

    it("refuses a member every change to a note they can only read, and keeps it as it was", () => {
        const { readProject, readSpec } = w;
        const writes: [ string, () => unknown ][] = [
            [ "title", () => { readSpec.title = "renamed"; readSpec.save(); } ],
            [ "content", () => readSpec.setContent("<p>changed</p>") ],
            [ "label", () => readSpec.addLabel("writeLabel") ],
            [ "attachment", () => readSpec.saveAttachment({ role: "file", mime: "text/plain", title: "a", content: "x" }) ],
            [ "revision", () => readSpec.saveRevision() ],
            [ "child", () => noteService.createNewNote({ parentNoteId: readProject.noteId, title: "child", content: "", type: "text" }) ],
            [ "clone", () => cloningService.cloneNoteToParentNote(w.aliceNote.noteId, readProject.noteId) ],
            [ "delete", () => becca.getBranchFromChildAndParent(readSpec.noteId, readProject.noteId)?.deleteBranch() ]
        ];

        const allowed = writes.filter(([ , write ]) => {
            try {
                asUser(w.aliceId, () => getSql().transactional(write));
                return true;
            } catch (e: unknown) {
                return !(e instanceof ForbiddenError);
            }
        }).map(([ name ]) => name);
        expect(allowed).toEqual([]);

        // A rollback that recorded entity changes reloads the Becca, as `core_init.ts` does.
        cls.initAsSystem(() => load());
        expect(cls.initAsSystem(() => getSql().getRow(
            "SELECT title, isDeleted, (SELECT COUNT(*) FROM attributes WHERE noteId = notes.noteId AND isDeleted = 0) AS attributes FROM notes WHERE noteId = ?",
            [ readSpec.noteId ]
        ))).toEqual({ title: "write read spec", isDeleted: 0, attributes: 0 });
        expect(cls.initAsSystem(() => becca.getNoteOrThrow(readProject.noteId).getChildNotes().map((note) => note.noteId)))
            .toEqual([ readSpec.noteId ]);
    });

    it("lets a member change a note they may write and their own notes", () => {
        const { writeProject, writeSpec, aliceNote } = w;
        asUser(w.aliceId, () => getSql().transactional(() => {
            writeSpec.title = "write write spec, edited";
            writeSpec.save();
            writeSpec.setContent("<p>edited</p>");
            writeSpec.addLabel("writeLabel");
            const { note: child } = noteService.createNewNote({ parentNoteId: writeProject.noteId, title: "write child", content: "", type: "text" });
            child.addLabel("writeChildLabel");
            aliceNote.setContent("<p>mine</p>");
            expect(becca.getBranchFromChildAndParent(child.noteId, writeProject.noteId)?.deleteBranch()).toBe(true);
        }));

        expect(cls.initAsSystem(() => writeSpec.getContent())).toBe("<p>edited</p>");
        expect(cls.initAsSystem(() => writeSpec.hasLabel("writeLabel"))).toBe(true);
    });

    it("refuses a member every change to the system notes", () => {
        const noteMap = becca.allNotes["_globalNoteMap"];
        const writes: [ string, () => unknown ][] = [
            [ "title", () => { noteMap.title = "renamed"; noteMap.save(); } ],
            [ "content", () => becca.allNotes["_customDictionary"].setContent("word") ],
            [ "label", () => noteMap.addLabel("writeLabel") ],
            [ "label of a container", () => becca.allNotes["_share"].addLabel("shareCss", "", true) ],
            [ "child", () => noteService.createNewNote({ parentNoteId: "_taskStates", title: "state", content: "", type: "doc" }) ],
            [ "clone", () => cloningService.cloneNoteToParentNote(w.aliceNote.noteId, "_taskStates") ],
            [ "duplicate", () => noteService.duplicateSubtree("_taskStateDone", "_taskStates") ],
            [ "delete", () => becca.getBranchFromChildAndParent("_taskStateDone", "_taskStates")?.deleteBranch() ]
        ];

        for (const [ name, write ] of writes) {
            expect(() => asUser(w.aliceId, () => getSql().transactional(write)), name).toThrow(ForbiddenError);
            cls.initAsSystem(() => load());
        }
        expect(cls.initAsSystem(() => becca.getNoteOrThrow("_globalNoteMap").title)).not.toBe("renamed");
        expect(() => cls.initAsSystem(() => becca.getNoteOrThrow("_globalNoteMap").addLabel("writeLabel"))).not.toThrow();
    });

    it("keeps a member's view when a note is saved, unless its owner changes", () => {
        const viewOf = (userId: string) => asUser(userId, () => becca.getView());
        const note = becca.allNotes[w.aliceNote.noteId];
        const save = (change: () => void) => cls.initAsSystem(() => {
            change();
            note.save();
        });
        const { title } = note;
        const view = viewOf(w.aliceId);
        save(() => { note.title = "Renamed"; });
        expect(viewOf(w.aliceId)).toBe(view);

        save(() => { note.ownerId = userService.getAdminUserId(); });
        const viewOfOthersNote = viewOf(w.aliceId);
        save(() => {
            note.ownerId = w.aliceId;
            note.title = title;
        });
        expect(viewOfOthersNote).not.toBe(view);
        expect(viewOf(w.aliceId)).not.toBe(viewOfOthersNote);
    });

    it("shows a member the task states that an admin adds, but refuses every change to them", () => {
        const stateId = cls.initAsSystem(() => {
            const state = createTaskStateNote({
                name: "visBlocked", title: "Blocked", markdownSymbol: "%", isCompleted: true, icon: "bx bx-block"
            });
            state.ownerId = userService.getAdminUserId();
            state.save();
            return state.noteId;
        });
        expect(stateId.startsWith("_")).toBe(false);

        asUser(w.aliceId, () => {
            expect(getTaskStates()).toContainEqual(expect.objectContaining({ name: "visBlocked", isCompleted: true }));
            expect(becca.getNote("_sharedWithMe")?.getChildNotes().map((note) => note.noteId) ?? []).not.toContain(stateId);
        });
        expect(() => asUser(w.aliceId, () => getSql().transactional(() => {
            becca.getNoteOrThrow(stateId).addLabel("color", "red");
        }))).toThrow(ForbiddenError);
        cls.initAsSystem(() => load());

        cls.initAsSystem(() => becca.getNoteOrThrow(stateId).deleteNote());
        asUser(w.aliceId, () => expect(getTaskStates().some((state) => state.name === "visBlocked")).toBe(false));
    });

    it("lets a member publish and unpublish their own notes, and keep notes under User Hidden", () => {
        const publish = (noteId: string) => cloningService.cloneNoteToParentNote(noteId, "_share").success;
        const unpublish = (noteId: string) => becca.getBranchFromChildAndParent(noteId, "_share")?.markAsDeleted();
        const isPublished = (noteId: string) => cls.initAsSystem(() => !!becca.getBranchFromChildAndParent(noteId, "_share"));
        const ownId = w.aliceNote.noteId;
        const readId = w.readProject.noteId;

        expect(asUser(w.aliceId, () => publish(ownId))).toBe(true);
        expect(isPublished(ownId)).toBe(true);
        asUser(w.aliceId, () => unpublish(ownId));
        expect(isPublished(ownId)).toBe(false);

        expect(() => asUser(w.aliceId, () => getSql().transactional(() => publish(readId)))).toThrow(ForbiddenError);
        cls.initAsSystem(() => load());
        expect(asUser(w.bobId, () => publish(readId))).toBe(true);
        expect(() => asUser(w.aliceId, () => unpublish(readId))).toThrow(ForbiddenError);
        expect(isPublished(readId)).toBe(true);

        asUser(w.aliceId, () => {
            const { note, branch } = noteService.createNewNote({ parentNoteId: "_userHidden", title: "script data", content: "", type: "text" });
            note.setContent("data");
            expect(branch.deleteBranch()).toBe(true);
        });
    });

    it("lets only the owner of a note and admins share it publicly or stop sharing it", () => {
        const { aliceId, bobId, writeProject } = w;
        const { bobNote, bobFolder, publicPage, below, inside } = cls.initAsSystem(() => {
            const bobFolder = createNote(writeProject.noteId, bobId, "share private folder");
            const publicPage = createNote(writeProject.noteId, bobId, "share public page");
            cloningService.cloneNoteToParentNote(publicPage.noteId, "_share");
            return {
                bobFolder, publicPage,
                bobNote: createNote(writeProject.noteId, bobId, "share note of bob"),
                below: createNote(publicPage.noteId, bobId, "share below the page"),
                inside: createNote(publicPage.noteId, bobId, "share folder below the page")
            };
        });
        const run = (userId: string, cb: () => unknown) => asUser(userId, () => getSql().transactional(cb));
        const publish = (noteId: string) => cloningService.cloneNoteToParentNote(noteId, "_share");
        const unpublish = (noteId: string) => becca.getBranchFromChildAndParent(noteId, "_share")?.markAsDeleted();
        const move = (note: BNote, from: BNote, to: BNote) => branchService.moveBranchToNote(
            becca.getBranchFromChildAndParent(note.noteId, from.noteId) as BBranch, to.noteId);
        const isPublic = (note: BNote) => cls.initAsSystem(() => becca.getNoteOrThrow(note.noteId).hasAncestor("_share"));
        const refusal = (note: BNote) => expect.objectContaining({ refusal: { reason: "owner-only-sharing", noteId: note.noteId } });

        // Alice can edit every one of these notes.
        expect.soft(() => run(aliceId, () => publish(bobNote.noteId))).toThrow(refusal(bobNote));
        expect.soft(() => run(aliceId, () => cloningService.cloneNoteToParentNote(bobNote.noteId, publicPage.noteId))).toThrow(refusal(bobNote));
        expect.soft(() => run(aliceId, () => move(bobNote, writeProject, publicPage))).toThrow(refusal(bobNote));
        expect.soft(isPublic(bobNote)).toBe(false);
        expect.soft(() => run(aliceId, () => unpublish(publicPage.noteId))).toThrow(refusal(publicPage));
        expect.soft(isPublic(publicPage)).toBe(true);

        // The refusal does not name a note that she cannot see.
        const hidden = cls.initAsSystem(() => createNote(getHomeNoteId(bobId), bobId, "share hidden note"));
        expect.soft(() => run(aliceId, () => becca.ensureCanShareNote(hidden.noteId)))
            .toThrow(expect.objectContaining({ refusal: { reason: "owner-only-sharing", noteId: undefined } }));

        // Rearranging what is public already, and placing a note where it stays private, shares nothing new.
        expect(run(aliceId, () => move(below, publicPage, inside))).toMatchObject({ success: true });
        expect(run(aliceId, () => cloningService.cloneNoteToParentNote(bobNote.noteId, bobFolder.noteId))).toMatchObject({ success: true });
        // A note that Alice adds below the public page is hers.
        const added = run(aliceId, () => noteService.createNewNote({
            parentNoteId: publicPage.noteId, title: "share by alice", content: "", type: "text"
        }).note) as BNote;
        expect(isPublic(added)).toBe(true);

        for (const userId of [ bobId, cls.initAsSystem(() => userService.getAdminUserId()) ]) {
            expect(run(userId, () => publish(bobNote.noteId))).toMatchObject({ success: true });
            expect(isPublic(bobNote)).toBe(true);
            run(userId, () => unpublish(bobNote.noteId));
            expect(isPublic(bobNote)).toBe(false);
        }

        // Deleting a public note takes write access alone.
        run(aliceId, () => becca.getBranchFromChildAndParent(publicPage.noteId, writeProject.noteId)?.deleteBranch());
        expect(cls.initAsSystem(() => becca.getNote(publicPage.noteId))).toBeNull();
    });

    it("finds the owners above a note that is reached twice, and none for a note that is gone", () => {
        const { aliceId, bobId, writeProject } = w;
        const { left, both } = cls.initAsSystem(() => {
            const left = createNote(writeProject.noteId, bobId, "place left");
            const right = createNote(writeProject.noteId, bobId, "place right");
            const both = createNote(left.noteId, bobId, "place both");
            cloningService.cloneNoteToParentNote(both.noteId, right.noteId);
            return { left, both };
        });
        cls.initAsSystem(() => {
            userHomes.ensureUserNotes(aliceId, "write-alice-placing");
            cloningService.cloneNoteToParentNote(left.noteId, getPersonalLaunchBarNoteId("_lbBookmarks", aliceId));
        });
        expect(canPlaceNote(becca, aliceId, both.noteId, left.noteId)).toBe(true);
        // The bookmark of Alice does not make her an owner, so she cannot take the note home.
        expect(canPlaceNote(becca, aliceId, left.noteId, getHomeNoteId(aliceId))).toBe(false);
        expect(canPlaceNote(becca, aliceId, "goneNote", both.noteId)).toBe(false);
        expect(canPlaceNote(becca, aliceId, both.noteId, "goneNote")).toBe(true);
    });

    it("lets a member delete a note that another user has bookmarked", () => {
        const { bookmarked, bookmarksId } = cls.initAsSystem(() => {
            userHomes.ensureUserNotes(w.aliceId, "write-alice-bookmarks");
            return {
                bookmarked: createNote(w.readProject.noteId, w.bobId, "write bookmarked"),
                bookmarksId: getPersonalLaunchBarNoteId("_lbBookmarks", w.aliceId)
            };
        });
        asUser(w.aliceId, () => expect(cloningService.cloneNoteToParentNote(bookmarked.noteId, bookmarksId).success).toBe(true));

        asUser(w.bobId, () => expect(
            becca.getBranchFromChildAndParent(bookmarked.noteId, w.readProject.noteId)?.deleteBranch()).toBe(true));
        expect(cls.initAsSystem(() => becca.getNote(bookmarked.noteId))).toBeNull();
    });

    it("refuses a member a clone of a note they can only read, even into a note they own", () => {
        const { aliceId, aliceHome, readSpec } = w;
        for (const target of [ aliceHome.noteId, w.writeProject.noteId ]) {
            expect(() => asUser(aliceId, () => getSql().transactional(() =>
                cloningService.cloneNoteToParentNote(readSpec.noteId, target))), target).toThrow(ForbiddenError);
            expect(cls.initAsSystem(() => becca.getBranchFromChildAndParent(readSpec.noteId, target)), target).toBeFalsy();
            expect(asUser(aliceId, () => becca.getNoteOrThrow(readSpec.noteId).getParentNotes().map((note) => note.noteId)), target)
                .toEqual([ w.readProject.noteId ]);
        }
    });

    it("refuses a member to place another user's note where someone else would own it through the parent", () => {
        const { aliceId, bobId, aliceHome, aliceNote, writeProject } = w;
        const { moved, target, aliceFolder, aliceInside, bobFolder } = cls.initAsSystem(() => ({
            moved: createNote(writeProject.noteId, bobId, "write placed note"),
            target: createNote(writeProject.noteId, bobId, "write placed target"),
            aliceFolder: createNote(writeProject.noteId, aliceId, "write alice folder in project"),
            aliceInside: createNote(writeProject.noteId, aliceId, "write alice note in project"),
            bobFolder: createNote(w.bobSecret.noteId, bobId, "write bob folder")
        }));
        const parentsOf = (note: BNote) => cls.initAsSystem(() =>
            becca.getNoteOrThrow(note.noteId).getParentNotes().map((parent) => parent.noteId).sort());
        const place = (userId: string, note: BNote, parent: BNote, action: "clone" | "move") => asUser(userId, () =>
            getSql().transactional(() => {
                if (action === "clone") {
                    return cloningService.cloneNoteToParentNote(note.noteId, parent.noteId);
                }
                return branchService.moveBranchToNote(becca.getNoteOrThrow(note.noteId).getParentBranches()[0], parent.noteId);
            }));

        // Alice's home, and a folder of hers inside Bob's project, would each make Bob's note hers.
        for (const parent of [ aliceHome, aliceNote, aliceFolder ]) {
            for (const action of [ "clone", "move" ] as const) {
                expect.soft(() => place(aliceId, moved, parent, action), `${action} into ${parent.title}`)
                    .toThrow(expect.objectContaining({ refusal: { reason: "foreign-note-placement", noteId: moved.noteId } }));
                expect.soft(parentsOf(moved), `${action} into ${parent.title}`).toEqual([ writeProject.noteId ]);
            }
        }

        // Among Bob's own notes, Alice rearranges his note, and he does the same with hers.
        expect(place(aliceId, moved, target, "clone")).toMatchObject({ success: true });
        expect(parentsOf(moved)).toEqual([ writeProject.noteId, target.noteId ].sort());
        expect(place(bobId, aliceInside, bobFolder, "move")).toMatchObject({ success: true });
        expect(parentsOf(aliceInside)).toEqual([ bobFolder.noteId ]);

        // An owner places their note anywhere they can write.
        expect(place(aliceId, aliceNote, writeProject, "clone")).toMatchObject({ success: true });
        expect(asUser(bobId, () => becca.getNote(aliceNote.noteId))).toBeTruthy();
    });

    it("places a note into a collapsed folder whose own branch the member cannot save", () => {
        const { aliceId, bobId, aliceHome, writeProject, readProject } = w;
        const { writable, folder } = cls.initAsSystem(() => {
            const writable = createNote(readProject.noteId, bobId, "write folder in read project");
            permissionService.setUserAccess(writable.noteId, aliceId, true);
            return { writable, folder: createNote(writeProject.noteId, bobId, "write collapsed folder") };
        });

        // The branches of the first two exist only in Alice's view.
        for (const [ target, isExpandedAfter ] of [ [ writeProject, false ], [ aliceHome, false ], [ writable, false ], [ folder, true ] ] as const) {
            for (const action of [ "move", "clone" ] as const) {
                const name = `${action} into ${target.title}`;
                const note = cls.initAsSystem(() => createNote(w.aliceNote.noteId, aliceId, name));
                asUser(aliceId, () => {
                    const targetBranch = target.getParentBranches()[0];
                    targetBranch.isExpanded = false;
                    const place = () => action === "move"
                        ? branchService.moveBranchToBranch(note.getParentBranches()[0], targetBranch, "")
                        : cloningService.cloneNoteToBranch(note.noteId, targetBranch.branchId ?? "");
                    let result: unknown;
                    expect.soft(() => { result = getSql().transactional(place); }, name).not.toThrow();
                    expect.soft(result, name).toMatchObject({ success: true });
                    expect.soft(becca.getBranchFromChildAndParent(note.noteId, target.noteId), name).toBeTruthy();
                    expect.soft(targetBranch.isExpanded, name).toBe(isExpandedAfter);
                });
            }
        }
    });

    it("takes a note away from an editor for good once their access is revoked", () => {
        const { aliceId, bobId, aliceHome } = w;
        const shared = cls.initAsSystem(() => {
            const note = createNote(w.bobSecret.noteId, bobId, "write revoked note");
            permissionService.setUserAccess(note.noteId, aliceId, true);
            return note;
        });
        expect(() => asUser(aliceId, () => cloningService.cloneNoteToParentNote(shared.noteId, aliceHome.noteId)))
            .toThrow(ForbiddenError);

        cls.initAsSystem(() => permissionService.revokeUserAccess(shared.noteId, aliceId));
        expect(asUser(aliceId, () => becca.getNote(shared.noteId))).toBeNull();
        expect(cls.initAsSystem(() => permissionService.canUserWriteNote(shared.noteId, aliceId))).toBe(false);
    });

    it("keeps nothing of a refused change in the Becca, in a transaction or not", () => {
        const { aliceId, readSpec } = w;
        const changeType = () => {
            const note = becca.getNoteOrThrow(readSpec.noteId);
            note.type = "code";
            note.mime = "text/plain";
            note.save();
        };

        for (const [ name, run ] of [ [ "transaction", () => getSql().transactional(changeType) ], [ "no transaction", changeType ] ] as const) {
            expect(() => asUser(aliceId, run), name).toThrow(ForbiddenError);
            expect(cls.initAsSystem(() => becca.getNoteOrThrow(readSpec.noteId).type), name).toBe("text");
        }
    });

    it("removes and restores the relations others hold to a note a member deletes, though the member cannot write them", () => {
        const relation = cls.initAsSystem(() => w.bobSecret.getRelation("writePointsAt"));
        expect(relation).toBeTruthy();
        const isRelationDeleted = () => cls.initAsSystem(() => getSql().getValue<number>(
            "SELECT isDeleted FROM attributes WHERE attributeId = ?", [ relation?.attributeId ]
        ));

        const deleted = asUser(w.aliceId, () => getSql().transactional(() =>
            becca.getBranchFromChildAndParent(w.relationTarget.noteId, w.aliceHome.noteId)?.deleteBranch()));
        expect(deleted).toBe(true);
        expect(isRelationDeleted()).toBe(1);

        const restored = asUser(w.aliceId, () => getSql().transactional(() =>
            noteService.undeleteNote(w.relationTarget.noteId, new TaskContext("write-undelete", "undeleteNotes", null))));
        expect(restored).toMatchObject({ undeleted: true });
        expect(isRelationDeleted()).toBe(0);
    });

    it("lets a member delete a template that a note they cannot see uses, and records it there", () => {
        const template = cls.initAsSystem(() => {
            const note = createNote(w.aliceHome.noteId, w.aliceId, "write archiving template");
            note.addLabel("archived", "", true);
            becca.getNoteOrThrow(w.bobSecret.noteId).addRelation("template", note.noteId);
            return note;
        });

        const deleted = asUser(w.aliceId, () => getSql().transactional(() =>
            becca.getBranchFromChildAndParent(template.noteId, w.aliceHome.noteId)?.deleteBranch()));
        expect(deleted).toBe(true);
        expect(cls.initAsSystem(() => becca.getNoteOrThrow(w.bobSecret.noteId)
            .getOwnedLabels("reminder:activated").length)).toBeGreaterThan(0);
    });

    it("restores a member's own orphaned note into a note they write, and no one else's", () => {
        const { aliceId, bobId, aliceHome } = w;
        const [ ownParent, ownChild, bobParent, bobChild ] = cls.initAsSystem(() => {
            const ownParent = createNote(aliceHome.noteId, aliceId, "write orphan parent");
            const bobParent = createNote(w.writeProject.noteId, bobId, "write bob orphan parent");
            return [ ownParent, createNote(ownParent.noteId, aliceId, "write orphan child"),
                bobParent, createNote(bobParent.noteId, bobId, "write bob orphan child") ];
        });
        for (const parent of [ ownParent, bobParent ]) {
            cls.initAsSystem(() => getSql().transactional(() =>
                becca.getBranchFromChildAndParent(parent.noteId, parent.getParentNotes()[0].noteId)?.deleteBranch()));
        }

        const restore = (noteId: string) => asUser(aliceId, () => getSql().transactional(() =>
            noteService.undeleteNote(noteId, new TaskContext("write-orphan", "undeleteNotes", null),
                { fallbackParentNoteId: aliceHome.noteId })));

        expect(restore(ownChild.noteId)).toEqual({ undeleted: true, restoredToFallbackParent: true });
        expect(asUser(aliceId, () => becca.getNoteOrThrow(ownChild.noteId).getParentNotes().map((note) => note.noteId)))
            .toEqual([ aliceHome.noteId ]);

        expect(restore(bobChild.noteId)).toEqual({ undeleted: false, restoredToFallbackParent: false });
        expect(cls.initAsSystem(() => getSql().getValue("SELECT isDeleted FROM notes WHERE noteId = ?", [ bobChild.noteId ])))
            .toBe(1);
    });

    it("duplicates a note a member can read into a note they write, as theirs, and nowhere else", () => {
        const { aliceId, aliceHome, readProject, readSpec, writeProject, writeSpec } = w;
        const duplicate = (noteId: string, parentNoteId: string) => asUser(aliceId, () => getSql().transactional(() =>
            noteService.duplicateSubtree(noteId, parentNoteId).note.noteId));

        for (const [ source, target ] of [ [ writeSpec, writeProject ], [ readSpec, aliceHome ] ]) {
            const copyId = duplicate(source.noteId, target.noteId);
            expect(cls.initAsSystem(() => becca.getNoteOrThrow(copyId).ownerId), source.title).toBe(aliceId);
            expect(asUser(aliceId, () => becca.getNoteOrThrow(copyId).getParentNotes().map((note) => note.noteId)), source.title)
                .toEqual([ target.noteId ]);
        }

        const childCount = () => cls.initAsSystem(() => becca.getNoteOrThrow(readProject.noteId).getChildNotes().length);
        const before = childCount();
        expect(() => duplicate(readSpec.noteId, readProject.noteId)).toThrow(ForbiddenError);
        expect(childCount()).toBe(before);
    });
});

/** Saves a revision of `note` with one attachment and returns the ID of the revision's copy of it. */
function revisionAttachmentIdOf(note: BNote) {
    note.saveAttachment({ role: "file", mime: "text/plain", title: "vis attachment", content: "x" });
    const attachmentId = note.saveRevision().getAttachments()[0]?.attachmentId;
    if (!attachmentId) {
        throw new Error(`The revision of '${note.noteId}' has no attachment.`);
    }
    return attachmentId;
}

function createNote(parentNoteId: string, ownerId: string, title: string) {
    return noteService.createNewNote({ parentNoteId, ownerId, title, content: "", type: "text" }).note;
}

/** Runs `fn` as a request by the user would: with their `userId` in CLS. */
function asUser<T>(userId: string, fn: () => T): T {
    return cls.init(() => {
        cls.set("userId", userId);
        return fn();
    });
}
