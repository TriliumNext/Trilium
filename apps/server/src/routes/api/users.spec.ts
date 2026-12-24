import type { CreateUserResponse, UserListItem } from "@triliumnext/commons";
import { cls, becca, ForbiddenError, getSql, permission_service, user_homes, user_service, ws } from "@triliumnext/core";
import type { Request } from "express";
import type { SessionData } from "express-session";
import { beforeAll, describe, expect, it, vi } from "vitest";

import etapiTokens from "../../services/etapi_tokens.js";
import sqlInit from "../../services/sql_init.js";
import { sessionStore } from "../session_parser.js";
import usersRoute from "./users.js";

/** Builds the request and, as `internalRoute` does, puts the session's user in CLS. Call it inside `cls.init()`. */
function req(body: Record<string, unknown> = {}, params: Record<string, string> = {}, session: Record<string, unknown> = {}) {
    cls.set("userId", session.userId);
    return { body, params, session } as unknown as Request<{ userId: string }>;
}

function getUsers(session: Record<string, unknown> = {}) {
    return cls.init(() => {
        req({}, {}, session);
        return usersRoute.getUsers();
    });
}

function adminSession(): Record<string, unknown> {
    const adminUserId = getSql().getValue<string>("SELECT value FROM options WHERE name = 'adminUserId'");
    return { userId: adminUserId };
}

/** Signs the user in and gives them an ETAPI token; `isLeft()` tells whether each still works. */
function openAccess(userId: string) {
    const sessionId = `access-of-${userId}`;
    sessionStore.set(sessionId, { cookie: {}, loggedIn: true, sessionKind: "interactive", userId } as unknown as SessionData);
    const { authToken } = cls.initAsUser(userId, () => etapiTokens.createToken("spec"));
    return {
        isLeft: () => ({
            session: sessionStore.getSessionExpiry(sessionId) !== null,
            token: etapiTokens.isValidAuthHeader(authToken)
        })
    };
}

describe("Users API", () => {
    beforeAll(async () => {
        sqlInit.initializeDb();
        await sqlInit.dbReady;
    });

    describe("getUsers", () => {
        it("refuses a request without a user", () => {
            expect(() => getUsers()).toThrow(ForbiddenError);
        });

        it("returns 403 when session userId is not an admin", () => {
            const nonAdminId = cls.init(() => user_service.createUser("non-admin-spec", null, false));
            const result = getUsers({ userId: nonAdminId });
            expect(Array.isArray(result) ? result[0] : null).toBe(403);
            cls.init(() => user_service.deleteUser(nonAdminId));
        });

        it("returns the user list for an admin session", () => {
            const result = getUsers(adminSession());
            expect(Array.isArray(result)).toBe(true);
            expect(typeof (result as unknown[])[0]).not.toBe("number");
        });

        it("marks the primary admin and the caller, with booleans rather than SQLite integers", () => {
            const sess = adminSession();
            const result = getUsers(sess) as UserListItem[];
            const self = result.find((user) => user.userId === sess.userId);
            expect(self).toMatchObject({ isAdmin: true, isPrimaryAdmin: true, isCurrentUser: true });
            expect(result.filter((user) => user.isCurrentUser)).toHaveLength(1);
        });
    });

    describe("updateUser", () => {
        function update(userId: string, body: Record<string, unknown>, sess = adminSession()) {
            return cls.init(() => usersRoute.updateUser(req(body, { userId }, sess)));
        }

        const statusOf = (result: unknown) => (Array.isArray(result) ? result[0] : undefined);

        it("rejects non-admins, unknown users and invalid input", () => {
            const memberId = cls.init(() => user_service.createUser("update-member-spec", null, false));

            expect(statusOf(update(memberId, { username: "x" }, { userId: memberId }))).toBe(403);
            expect(statusOf(update("does-not-exist", { username: "x" }))).toBe(404);
            expect(statusOf(update(memberId, { username: "  " }))).toBe(400);
            expect(statusOf(update(memberId, { isAdmin: "yes" }))).toBe(400);
            expect(statusOf(update(memberId, { username: "admin" }))).toBe(409);

            cls.init(() => user_service.deleteUser(memberId));
        });

        it("refuses to demote the primary admin or the caller", () => {
            const sess = adminSession();
            expect(statusOf(update(sess.userId as string, { isAdmin: false }))).toBe(400);

            const otherAdminId = cls.init(() => user_service.createUser("update-other-admin-spec", null, true));
            expect(statusOf(update(otherAdminId, { isAdmin: false }, { userId: otherAdminId }))).toBe(400);
            expect(cls.init(() => user_service.isUserAdmin(otherAdminId))).toBe(true);

            getSql().execute("UPDATE users SET isDeleted = 1 WHERE userId = ?", [otherAdminId]);
        });

        it("refuses another admin demoting the primary admin, and rethrows unexpected errors", () => {
            const otherAdminId = cls.init(() => user_service.createUser("demote-primary-spec", null, true));
            const primaryId = adminSession().userId as string;

            expect(statusOf(update(primaryId, { isAdmin: false }, { userId: otherAdminId }))).toBe(400);
            expect(cls.init(() => user_service.isUserAdmin(primaryId))).toBe(true);

            const failure = new Error("disk full");
            vi.spyOn(user_service, "updateUser").mockImplementation(() => { throw failure; });
            try {
                expect(() => update(otherAdminId, { email: "x@example.com" })).toThrow(failure);
            } finally {
                vi.restoreAllMocks();
            }

            getSql().execute("UPDATE users SET isDeleted = 1 WHERE userId = ?", [otherAdminId]);
        });

        it("renames, changes the email and promotes or demotes a user", () => {
            const memberId = cls.initAsSystem(() => user_service.createUser("update-target-spec", "old@example.com", false));
            cls.initAsSystem(() => user_homes.ensureUserHome(memberId, "update-target-spec"));

            expect(update(memberId, { username: " renamed-spec ", email: "", isAdmin: true })).toBeUndefined();
            expect(cls.init(() => user_service.getUserById(memberId))).toMatchObject({
                username: "renamed-spec", email: null, isAdmin: 1
            });
            expect(cls.initAsSystem(() => becca.getNote(`home_${memberId}`)?.title)).toBe("renamed-spec");

            // Keeping one's own username is not a clash with oneself.
            expect(update(memberId, { username: "renamed-spec", isAdmin: false })).toBeUndefined();
            expect(cls.init(() => user_service.isUserAdmin(memberId))).toBe(false);

            // A change that leaves the username out leaves the home's title alone.
            expect(update(memberId, { email: "new@example.com" })).toBeUndefined();
            expect(cls.initAsSystem(() => becca.getNote(`home_${memberId}`)?.title)).toBe("renamed-spec");

            cls.init(() => user_service.deleteUser(memberId));
        });

        it("reloads the apps of a user whose role changed, and only then", () => {
            const memberId = cls.initAsSystem(() => user_service.createUser("update-role-spec", null, true));
            const reloadFroca = vi.spyOn(ws, "reloadFrocaForUser").mockImplementation(() => {});
            const sendMessage = vi.spyOn(ws, "sendMessageToUser").mockImplementation(() => {});
            try {
                update(memberId, { email: "role@example.com", isAdmin: true });
                expect(sendMessage).not.toHaveBeenCalled();

                update(memberId, { isAdmin: false });
                // Checks the documents they edit together, which a page reload alone does not end.
                expect(reloadFroca).toHaveBeenCalledWith(memberId, expect.any(String));
                expect(sendMessage).toHaveBeenCalledWith(memberId, expect.objectContaining({ type: "reload-frontend" }));
            } finally {
                vi.restoreAllMocks();
                cls.init(() => user_service.deleteUser(memberId));
            }
        });
    });

    describe("createUser", () => {
        it("refuses a request without a user", () => {
            expect(() => cls.init(() => usersRoute.createUser(req({ username: "test" })))).toThrow(ForbiddenError);
        });

        it("refuses non-admins and rejects a missing body or a non-string email", () => {
            const memberId = cls.init(() => user_service.createUser("create-member-spec", null, false));
            const statusFor = (body: unknown, session: Record<string, unknown>) => cls.init(() => {
                cls.set("userId", session.userId);
                const result = usersRoute.createUser({ body, params: {}, session } as unknown as Request);
                return Array.isArray(result) ? result[0] : undefined;
            });

            expect(statusFor({ username: "x" }, { userId: memberId })).toBe(403);
            expect(statusFor(null, adminSession())).toBe(400);
            expect(statusFor({ username: "email-spec", email: 5 }, adminSession())).toBe(400);

            cls.init(() => user_service.deleteUser(memberId));
        });

        it("returns 400 when username is missing or blank", () => {
            const sess = adminSession();
            const missing = cls.init(() => usersRoute.createUser(req({}, {}, sess)));
            expect(Array.isArray(missing) && missing[0]).toBe(400);

            const blank = cls.init(() => usersRoute.createUser(req({ username: "  " }, {}, sess)));
            expect(Array.isArray(blank) && blank[0]).toBe(400);
        });

        it("returns 409 on duplicate username", () => {
            const sess = adminSession();
            cls.init(() => usersRoute.createUser(req({ username: "dup-spec-user" }, {}, sess)));
            const result = cls.init(() => usersRoute.createUser(req({ username: "dup-spec-user" }, {}, sess)));
            expect(Array.isArray(result) && result[0]).toBe(409);
        });

        it("creates a user with a setup link, which the list then reports as pending", () => {
            const sess = adminSession();
            const result = cls.init(() => usersRoute.createUser(req({ username: "new-spec-user", email: "spec@example.com", isAdmin: false }, {}, sess)));
            expect(result).toMatchObject({ setupLink: { token: expect.any(String), expiresAt: expect.any(String) } });

            const { userId, setupLink } = result as CreateUserResponse;
            const listed = (getUsers(sess) as UserListItem[])
                .find((user) => user.userId === userId);
            expect(listed).toMatchObject({ hasPassword: false, setupLinkExpiresAt: setupLink.expiresAt });
            for (const noteId of [ `home_${userId}`, `hidden_${userId}` ]) {
                expect(cls.initAsSystem(() => becca.getNote(noteId)), noteId).toMatchObject({ title: "new-spec-user", ownerId: userId });
            }
        });
    });

    describe("createSetupLink", () => {
        const statusOf = (result: unknown) => (Array.isArray(result) ? result[0] : undefined);

        it("issues a new link for a user, but not for the primary admin, nor for non-admins", () => {
            const sess = adminSession();
            const memberId = cls.init(() => user_service.createUser("setup-link-spec", null, false));

            expect(cls.init(() => usersRoute.createSetupLink(req({}, { userId: memberId }, sess)))).toHaveProperty("token");
            expect(statusOf(cls.init(() => usersRoute.createSetupLink(req({}, { userId: sess.userId as string }, sess))))).toBe(400);
            expect(statusOf(cls.init(() => usersRoute.createSetupLink(req({}, { userId: "does-not-exist" }, sess))))).toBe(404);
            expect(statusOf(cls.init(() => usersRoute.createSetupLink(req({}, { userId: memberId }, { userId: memberId }))))).toBe(403);

            cls.init(() => user_service.deleteUser(memberId));
        });

        it("ends the access of the user, and is refused for one's own account, whose page would reload over it", () => {
            const memberId = cls.init(() => user_service.createUser("reset-access-spec", null, false));
            const adminId = cls.init(() => user_service.createUser("reset-own-spec", null, true));
            const access = openAccess(memberId);
            expect(access.isLeft()).toEqual({ session: true, token: true });

            cls.init(() => usersRoute.createSetupLink(req({}, { userId: memberId }, adminSession())));

            expect(access.isLeft()).toEqual({ session: false, token: false });
            expect(statusOf(cls.init(() => usersRoute.createSetupLink(req({}, { userId: adminId }, { userId: adminId }))))).toBe(400);
            cls.init(() => {
                user_service.deleteUser(memberId);
                user_service.deleteUser(adminId);
            });
        });
    });

    describe("revokeTokens", () => {
        it("lets admins revoke the tokens of a user, but those of the primary admin only themselves", () => {
            const memberId = cls.init(() => user_service.createUser("revoke-tokens-spec", null, false));
            const otherAdminId = cls.init(() => user_service.createUser("revoke-tokens-admin", null, true));
            const primaryId = adminSession().userId as string;
            const [ member, primary ] = [ memberId, primaryId ].map(openAccess);
            const revoke = (userId: string, sess: Record<string, unknown>) => {
                const result: unknown = cls.init(() => usersRoute.revokeTokens(req({}, { userId }, sess)));
                return Array.isArray(result) ? result[0] : result;
            };

            expect(revoke(memberId, { userId: memberId })).toBe(403);
            expect(revoke("does-not-exist", adminSession())).toBe(404);
            expect(revoke(primaryId, { userId: otherAdminId })).toBe(400);
            expect([ member.isLeft().token, primary.isLeft().token ]).toEqual([ true, true ]);

            expect(revoke(memberId, { userId: otherAdminId })).toBeUndefined();
            expect(member.isLeft()).toEqual({ session: true, token: false });
            expect(revoke(primaryId, adminSession())).toBeUndefined();
            expect(primary.isLeft()).toEqual({ session: true, token: false });

            cls.init(() => {
                user_service.deleteUser(memberId);
                user_service.deleteUser(otherAdminId);
            });
        });
    });

    describe("deleteUser", () => {
        it("refuses a request without a user", () => {
            expect(() => cls.init(() => usersRoute.deleteUser(req({}, { userId: "x" })))).toThrow(ForbiddenError);
        });

        it("returns 400 when trying to delete self", () => {
            const sess = adminSession();
            const result = cls.init(() => usersRoute.deleteUser(req({}, { userId: sess.userId as string }, sess)));
            expect(Array.isArray(result) && result[0]).toBe(400);
        });

        it("returns 400 when trying to delete the last admin", () => {
            const secondAdminId = cls.init(() => user_service.createUser("second-admin-spec", null, true));
            const sess = { userId: secondAdminId };

            const adminId = getSql().getValue<string>("SELECT value FROM options WHERE name = 'adminUserId'");
            const result = cls.init(() => usersRoute.deleteUser(req({}, { userId: adminId }, sess)));
            expect(Array.isArray(result) && result[0]).toBe(400);

            // Cleanup
            getSql().execute("UPDATE users SET isDeleted = 1 WHERE userId = ?", [secondAdminId]);
        });

        it("refuses non-admins and rethrows unexpected errors", () => {
            const memberId = cls.init(() => user_service.createUser("delete-member-spec", null, false));
            const result = cls.init(() => usersRoute.deleteUser(req({}, { userId: memberId }, { userId: memberId })));
            expect(Array.isArray(result) && result[0]).toBe(403);

            const failure = new Error("disk full");
            vi.spyOn(user_service, "deleteUser").mockImplementation(() => { throw failure; });
            try {
                expect(() => cls.init(() => usersRoute.deleteUser(req({}, { userId: memberId }, adminSession())))).toThrow(failure);
            } finally {
                vi.restoreAllMocks();
            }

            cls.init(() => user_service.deleteUser(memberId));
        });

        it("returns 404 for a non-existent userId", () => {
            const sess = adminSession();
            const result = cls.init(() => usersRoute.deleteUser(req({}, { userId: "does-not-exist" }, sess)));
            expect(Array.isArray(result) && result[0]).toBe(404);
        });

        it("soft-deletes a non-admin user", () => {
            const sess = adminSession();
            const created = cls.init(() => usersRoute.createUser(req({ username: "to-delete-spec" }, {}, sess)));
            expect(created).toHaveProperty("userId");
            const { userId } = created as { userId: string };
            const access = openAccess(userId);
            const clearPermissionCache = vi.spyOn(permission_service, "clearPermissionCache");

            cls.init(() => usersRoute.deleteUser(req({}, { userId }, sess)));

            expect(clearPermissionCache).toHaveBeenCalled();
            clearPermissionCache.mockRestore();
            expect(access.isLeft().session).toBe(false);
            expect(cls.initAsSystem(() => becca.getEtapiTokens().some((token) => token.userId === userId))).toBe(false);

            const user = cls.init(() => user_service.getUserById(userId));
            expect(user).toBeNull();
        });
    });
});
