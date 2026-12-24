import type { NoteAccessResponse } from "@triliumnext/commons";
import { cls, ForbiddenError, getSql, note_service, permission_service, user_homes, user_service } from "@triliumnext/core";
import type { Request } from "express";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import sqlInit from "../../services/sql_init.js";
import permissionsRoute from "./permissions.js";

/** Builds the request and, as `internalRoute` does, puts the session's user in CLS. Call it inside `cls.init()`. */
function req<P extends Record<string, string>>(body: Record<string, unknown> = {}, params = {} as P, session: Record<string, unknown> = {}) {
    cls.set("userId", session.userId);
    return { body, params, session } as unknown as Request<P>;
}

function adminSession(): Record<string, unknown> {
    const adminUserId = getSql().getValue<string>("SELECT value FROM options WHERE name = 'adminUserId'");
    return { userId: adminUserId };
}

function insertNote(noteId: string, ownerId: string | null) {
    const n = new Date().toISOString();
    getSql().execute(
        `INSERT OR IGNORE INTO notes (noteId, title, type, mime, isProtected, isDeleted, dateCreated, dateModified, utcDateCreated, utcDateModified, ownerId)
         VALUES (?, 'perm-test', 'text', 'text/html', 0, 0, ?, ?, ?, ?, ?)`,
        [noteId, n, n, n, n, ownerId]
    );
}

describe("Permissions API", () => {
    let guestId: string;

    beforeAll(async () => {
        sqlInit.initializeDb();
        await sqlInit.dbReady;
    });

    beforeEach(() => {
        guestId = cls.init(() => user_service.createUser(`perm-guest-${Date.now()}`, null, false));
        cls.init(() => permission_service.clearPermissionCache());
    });

    afterEach(() => {
        cls.init(() => {
            try { user_service.deleteUser(guestId); } catch { /* may throw if guestId is somehow the primary admin */ }
            permission_service.clearPermissionCache();
        });
    });

    describe("listPermissions", () => {
        it("refuses a request without a user", () => {
            expect(() => cls.init(() => permissionsRoute.listPermissions(req({}, { noteId: "root" })))).toThrow(ForbiddenError);
        });

        it("refuses non-admins on every admin-only route", () => {
            const guest = { userId: guestId };
            const statuses = cls.init(() => [
                permissionsRoute.listPermissions(req({}, { noteId: "root" }, guest)),
                permissionsRoute.createPermission(req({ noteId: "root", userId: guestId }, {}, guest)),
                permissionsRoute.deletePermission(req({}, { permissionId: "fake" }, guest))
            ].map((result) => (Array.isArray(result) ? result[0] : undefined)));
            expect(statuses).toEqual([ 403, 403, 403 ]);
        });

        it("returns permissions for a note as admin", () => {
            const noteId = "root";
            const result = cls.init(() => permissionsRoute.listPermissions(req({}, { noteId }, adminSession())));
            expect(Array.isArray(result)).toBe(true);
        });
    });

    describe("createPermission", () => {
        it("refuses a request without a user", () => {
            expect(() => cls.init(() => permissionsRoute.createPermission(req({ noteId: "root", userId: guestId })))).toThrow(ForbiddenError);
        });

        it("returns 400 when noteId is missing", () => {
            const result = cls.init(() => permissionsRoute.createPermission(req({ userId: guestId }, {}, adminSession())));
            expect(Array.isArray(result) && result[0]).toBe(400);
        });

        it("returns 400 when neither userId nor groupId provided", () => {
            const result = cls.init(() => permissionsRoute.createPermission(req({ noteId: "root" }, {}, adminSession())));
            expect(Array.isArray(result) && result[0]).toBe(400);
        });

        it("rejects a userId or groupId that is not a non-empty string", () => {
            for (const body of [ { userId: "  " }, { userId: 5 }, { groupId: "  " }, { groupId: 5 } ]) {
                const result = cls.init(() => permissionsRoute.createPermission(req({ noteId: "note-perm-invalid", ...body }, {}, adminSession())));
                expect(Array.isArray(result) && result[0]).toBe(400);
            }
        });

        it("refuses a note that has no access to manage, and unknown or deleted notes, users and groups", () => {
            const noteId = `note-perm-exists-${Date.now()}`;
            insertNote(noteId, adminSession().userId as string);
            const deletedId = cls.init(() => user_service.createUser(`perm-deleted-${Date.now()}`, null, false));
            cls.init(() => user_service.deleteUser(deletedId));
            const grant = (body: Record<string, unknown>) => {
                const result = cls.init(() => permissionsRoute.createPermission(req(body, {}, adminSession())));
                return Array.isArray(result) ? result[0] : result;
            };

            for (const systemNoteId of [ "root", "_hidden", `lbVisibleLaunchers_${guestId}` ]) {
                expect(grant({ noteId: systemNoteId, userId: guestId }), systemNoteId).toBe(400);
            }
            expect(grant({ noteId: "no-such-note", userId: guestId })).toBe(404);
            for (const target of [ { userId: "no-such-user" }, { userId: deletedId }, { groupId: "no-such-group" } ]) {
                expect(grant({ noteId, ...target }), JSON.stringify(target)).toBe(404);
            }
            expect(cls.init(() => permission_service.getPermissionsForNote(noteId))).toEqual([]);
        });

        it("grants write access to a user or a group, with canWrite as a boolean or a string", () => {
            const noteId = `note-perm-write-${Date.now()}`;
            insertNote(noteId, adminSession().userId as string);
            const groupId = `permWriteGroup${Date.now()}`;
            const now = new Date().toISOString();
            getSql().execute(
                "INSERT INTO user_groups (groupId, name, dateCreated, utcDateModified) VALUES (?, ?, ?, ?)",
                [ groupId, groupId, now, now ]
            );

            cls.init(() => permissionsRoute.createPermission(req({ noteId, userId: guestId, canWrite: true }, {}, adminSession())));
            cls.init(() => permissionsRoute.createPermission(req({ noteId, groupId: ` ${groupId} `, canWrite: "true" }, {}, adminSession())));

            expect(cls.init(() => permission_service.getPermissionsForNote(noteId))).toEqual(expect.arrayContaining([
                expect.objectContaining({ userId: guestId, groupId: null, canWrite: 1 }),
                expect.objectContaining({ userId: null, groupId, canWrite: 1 })
            ]));
        });

        it("grants permission and returns permissionId", () => {
            const noteId = "note-perm-create-test";
            const adminUserId = getSql().getValue<string>("SELECT value FROM options WHERE name = 'adminUserId'");
            insertNote(noteId, adminUserId);

            const result = cls.init(() =>
                permissionsRoute.createPermission(
                    req({ noteId, userId: guestId, canWrite: false }, {}, adminSession())
                )
            );
            expect(typeof (result as Record<string, string>).permissionId).toBe("string");

            const perms = cls.init(() => permission_service.getPermissionsForNote(noteId));
            expect(perms.length).toBe(1);
            expect(perms[0].userId).toBe(guestId);
        });
    });

    describe("deletePermission", () => {
        it("refuses a request without a user", () => {
            expect(() => cls.init(() => permissionsRoute.deletePermission(req({}, { permissionId: "fake" })))).toThrow(ForbiddenError);
        });

        it("revokes an existing permission", () => {
            const noteId = "note-perm-delete-test";
            const adminUserId = getSql().getValue<string>("SELECT value FROM options WHERE name = 'adminUserId'");
            insertNote(noteId, adminUserId);

            const permissionId = cls.init(() =>
                permission_service.grantPermission(noteId, guestId, null, false)
            );

            cls.init(() =>
                permissionsRoute.deletePermission(req({}, { permissionId }, adminSession()))
            );

            const perms = cls.init(() => permission_service.getPermissionsForNote(noteId));
            expect(perms.length).toBe(0);
        });
    });

    describe("note access", () => {
        const statusOf = (result: unknown) => (Array.isArray(result) ? result[0] : undefined);

        function getAccess(noteId: string, session: Record<string, unknown>) {
            return cls.init(() => permissionsRoute.getNoteAccess(req({}, { noteId }, session)));
        }

        function setAccess(noteId: string, userId: string, canWrite: unknown, session: Record<string, unknown>) {
            return cls.init(() => permissionsRoute.setNoteAccess(req({ canWrite }, { noteId, userId }, session)));
        }

        function removeAccess(noteId: string, userId: string, session: Record<string, unknown>) {
            return cls.init(() => permissionsRoute.removeNoteAccess(req({}, { noteId, userId }, session)));
        }

        it("lets the owner grant, change and revoke one grant per user", () => {
            const ownerId = cls.init(() => user_service.createUser(`access-owner-${Date.now()}`, null, false));
            const noteId = `noteAccessOwned${Date.now()}`;
            insertNote(noteId, ownerId);
            const owner = { userId: ownerId };

            expect(getAccess(noteId, owner)).toMatchObject({
                owner: { userId: ownerId },
                grants: [],
                users: expect.arrayContaining([ expect.objectContaining({ userId: guestId }) ])
            });
            const candidates = (getAccess(noteId, owner) as NoteAccessResponse).users.map((user) => user.userId);
            expect(candidates).not.toContain(ownerId);
            expect(candidates).not.toContain(adminSession().userId);

            expect(setAccess(noteId, guestId, false, owner)).toBeUndefined();
            expect(setAccess(noteId, guestId, true, owner)).toBeUndefined();
            expect((getAccess(noteId, owner) as NoteAccessResponse).grants).toEqual([
                expect.objectContaining({ userId: guestId, canWrite: true, avatarHue: expect.any(Number) })
            ]);
            expect(cls.init(() => permission_service.canUserWriteNote(noteId, guestId))).toBe(true);

            expect(removeAccess(noteId, guestId, owner)).toBeUndefined();
            expect((getAccess(noteId, owner) as NoteAccessResponse).grants).toEqual([]);
            expect(cls.init(() => permission_service.canUserAccessNote(noteId, guestId))).toBe(false);
        });

        it("lets only the owner and admins manage access", () => {
            const ownerId = cls.init(() => user_service.createUser(`access-owner2-${Date.now()}`, null, false));
            const { noteId } = cls.initAsSystem(() => note_service.createNewNote({
                parentNoteId: user_homes.ensureUserNotes(ownerId, "access-owner2").noteId,
                ownerId, title: "guarded", content: "", type: "text"
            }).note);

            expect(() => getAccess(noteId, {})).toThrow(ForbiddenError);
            // A note that the user cannot see answers like one that does not exist.
            const guest = { userId: guestId };
            const answers = () => [ getAccess(noteId, guest), setAccess(noteId, guestId, false, guest), removeAccess(noteId, guestId, guest) ];
            expect(answers()).toEqual(Array(3).fill(getAccess("noSuchNoteAccess", guest)));
            expect(answers().map(statusOf)).toEqual([ 404, 404, 404 ]);
            cls.init(() => permission_service.setUserAccess(noteId, guestId, true));
            expect(answers().map(statusOf)).toEqual([ 403, 403, 403 ]);
            expect(statusOf(getAccess("noSuchNoteAccess", adminSession()))).toBe(404);
            expect(statusOf(getAccess("root", adminSession()))).toBe(400);
            expect(statusOf(getAccess("_hidden", adminSession()))).toBe(400);

            expect(getAccess(noteId, adminSession())).toHaveProperty("grants");
            expect(statusOf(setAccess(noteId, "noSuchUser", false, adminSession()))).toBe(404);
            expect(statusOf(setAccess(noteId, ownerId, false, adminSession()))).toBe(400);
            expect(statusOf(setAccess(noteId, adminSession().userId as string, false, adminSession()))).toBe(400);
            expect(statusOf(setAccess(noteId, guestId, "yes", adminSession()))).toBe(400);
        });

        it("lists only grants to users who still exist, and no owner for a note without one", () => {
            const noteId = `noteAccessUnowned${Date.now()}`;
            insertNote(noteId, null);
            const groupId = `accessGroup${Date.now()}`;
            const goneId = cls.init(() => user_service.createUser(`access-gone-${Date.now()}`, null, false));
            cls.init(() => {
                const now = new Date().toISOString();
                getSql().execute(
                    "INSERT INTO user_groups (groupId, name, dateCreated, utcDateModified) VALUES (?, ?, ?, ?)",
                    [ groupId, groupId, now, now ]
                );
                permission_service.grantPermission(noteId, null, groupId, false);
                permission_service.setUserAccess(noteId, goneId, false);
                permission_service.setUserAccess(noteId, guestId, true);
                user_service.deleteUser(goneId);
            });

            const access = getAccess(noteId, adminSession()) as NoteAccessResponse;
            expect(access.owner).toBeNull();
            expect(access.grants.map((grant) => grant.userId)).toEqual([ guestId ]);
        });

        it("refuses access to a whole home, a hidden note and the Users note, but not to a note in a home", () => {
            const memberId = cls.initAsSystem(() => user_service.createUser(`access-home-${Date.now()}`, null, false));
            const home = cls.initAsSystem(() => user_homes.ensureUserNotes(memberId, "access-home"));
            const inHome = cls.initAsSystem(() => note_service.createNewNote({
                parentNoteId: home.noteId, ownerId: memberId, title: "in home", content: "", type: "text"
            }).note);
            const member = { userId: memberId };

            expect(statusOf(getAccess(home.noteId, member))).toBe(400);
            expect(statusOf(setAccess(home.noteId, guestId, false, member))).toBe(400);
            expect(statusOf(setAccess(home.noteId, guestId, false, adminSession()))).toBe(400);
            expect(statusOf(setAccess(`hidden_${memberId}`, guestId, false, member))).toBe(400);
            expect(statusOf(setAccess(`lbVisibleLaunchers_${memberId}`, guestId, false, member))).toBe(400);
            expect(statusOf(setAccess("users", guestId, false, adminSession()))).toBe(400);
            expect(statusOf(cls.init(() => permissionsRoute.createPermission(req({ noteId: home.noteId, userId: guestId }, {}, adminSession()))))).toBe(400);
            expect(cls.init(() => permission_service.canUserAccessNote(home.noteId, guestId))).toBe(false);

            expect(setAccess(inHome.noteId, guestId, false, member)).toBeUndefined();
        });
    });
});
