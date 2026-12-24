import { describe, expect, it, vi } from "vitest";

import { ForbiddenError } from "../errors.js";
import * as cls from "./context.js";
import scrypt from "./encryption/scrypt.js";
import { getSql } from "./sql/index.js";
import userService, { PrimaryAdminDemotionError, type SetupLink } from "./user_service.js";

const isBrowserRuntime = typeof window !== "undefined";
if (isBrowserRuntime) {
    vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });
}

describe("ensureActingUserExists", () => {
    it("refuses a deleted user, also once no other member is left, and lets the others and the instance through", () => {
        const memberId = cls.initAsSystem(() => userService.createUser("outlived", null, false));
        const check = () => userService.ensureActingUserExists();
        expect(() => cls.initAsUser(memberId, check)).not.toThrow();
        cls.initAsSystem(() => userService.deleteUser(memberId));
        expect(() => cls.initAsUser(memberId, check)).toThrow(ForbiddenError);
        expect(() => cls.initAsSystem(check)).not.toThrow();
    });
});

describe("getCurrentUser", () => {
    it("looks up the user in CLS once per context, follows a change of user and refuses a missing one", () => {
        const adminId = cls.init(() => userService.getAdminUserId());
        const memberId = cls.init(() => userService.createUser("current-user-spec", null, false));

        cls.init(() => {
            expect(() => userService.getCurrentUser()).toThrow(ForbiddenError);

            cls.set("userId", memberId);
            const member = userService.getCurrentUser();
            expect(member).toMatchObject({ userId: memberId, username: "current-user-spec", isAdmin: 0 });
            expect(userService.getCurrentUser()).toBe(member);

            cls.set("userId", adminId);
            expect(userService.getCurrentUser()).toMatchObject({ userId: adminId, isAdmin: 1 });

            const deletedId = userService.createUser("current-user-deleted-spec", null, false);
            userService.deleteUser(deletedId);
            cls.set("userId", deletedId);
            expect(() => userService.getCurrentUser()).toThrow(ForbiddenError);
        });

        expect(() => cls.init(() => userService.getCurrentUser())).toThrow(ForbiddenError);
    });
});

describe("getSignedInUser", () => {
    it("describes the signed-in user once someone other than the admin can sign in", async () => {
        const adminId = cls.init(() => userService.getAdminUserId());
        getSql().execute("UPDATE users SET passwordHash = NULL, passwordSalt = NULL WHERE userId != ?", [ adminId ]);

        // A single-user instance has nobody to tell apart.
        expect(cls.init(() => userService.getSignedInUser(adminId))).toBeUndefined();

        const memberId = cls.init(() => userService.createUser("signed-in-spec", null, false));
        const link = cls.init(() => userService.createSetupLink(memberId));
        expect(await cls.init(() => userService.completeSetup(link.token, "hunter22"))).toBe(true);

        const admin = cls.init(() => userService.getSignedInUser(adminId));
        const member = cls.init(() => userService.getSignedInUser(memberId));
        expect(admin).toMatchObject({ userId: adminId, isAdmin: true, isPrimaryAdmin: true });
        expect(member).toMatchObject({ userId: memberId, username: "signed-in-spec", isAdmin: false, isPrimaryAdmin: false });
        expect(member?.avatarHue).toBeGreaterThanOrEqual(0);
        expect(member?.avatarHue).not.toBe(admin?.avatarHue);

        expect(cls.init(() => userService.getSignedInUser(undefined))).toBeUndefined();
        expect(cls.init(() => userService.getSignedInUser("no-such-user"))).toBeUndefined();
    });
});

describe("updateUser", () => {
    it("updates a member, ignores an unknown user and keeps the primary admin an admin", () => {
        cls.init(() => {
            const adminId = userService.getAdminUserId();
            const memberId = userService.createUser("update-user-spec", "a@example.com", false);

            userService.updateUser(memberId, { isAdmin: true, email: null });
            expect(userService.getUserById(memberId)).toMatchObject({ username: "update-user-spec", email: null, isAdmin: 1 });
            userService.updateUser(memberId, { username: "update-user-renamed-spec", isAdmin: false });
            expect(userService.getUserById(memberId)).toMatchObject({ username: "update-user-renamed-spec", isAdmin: 0 });

            expect(() => userService.updateUser("no-such-user", { username: "ghost" })).not.toThrow();
            expect(userService.getUserById("no-such-user")).toBeNull();

            expect(() => userService.updateUser(adminId, { isAdmin: false })).toThrow(PrimaryAdminDemotionError);
            expect(userService.isUserAdmin(adminId)).toBe(true);
        });
    });
});

describe("deleteUser", () => {
    it("leaves no credentials, access or group membership of the user behind", async () => {
        const sql = getSql();
        const userId = cls.init(() => userService.createUser("delete-user-spec", null, false));
        const link = cls.init(() => userService.createSetupLink(userId));
        await cls.init(() => userService.completeSetup(link.token, "hunter22"));
        cls.init(() => {
            userService.createSetupLink(userId);
            sql.execute("INSERT INTO user_groups (groupId, name, dateCreated, utcDateModified) VALUES ('deleteSpecGroup', 'delete-spec', '', '')");
            sql.execute("INSERT INTO user_group_members (userId, groupId, dateCreated) VALUES (?, 'deleteSpecGroup', '')", [ userId ]);
            sql.execute("INSERT INTO note_permissions (permissionId, noteId, userId, dateCreated, utcDateModified) VALUES ('deleteSpecPerm', 'root', ?, '', '')", [ userId ]);

            userService.deleteUser(userId);
        });

        expect(sql.getRow("SELECT passwordHash, passwordSalt, setupTokenHash, setupTokenExpiresAt FROM users WHERE userId = ?", [ userId ]))
            .toEqual({ passwordHash: null, passwordSalt: null, setupTokenHash: null, setupTokenExpiresAt: null });
        expect(sql.getValue("SELECT COUNT(*) FROM user_group_members WHERE userId = ?", [ userId ])).toBe(0);
        expect(sql.getValue("SELECT COUNT(*) FROM note_permissions WHERE userId = ?", [ userId ])).toBe(0);
        cls.init(() => sql.execute("DELETE FROM user_groups WHERE groupId = 'deleteSpecGroup'"));
    });
});

// Standalone has no users, so every scope there acts for the instance.
describe.skipIf(typeof self !== "undefined")("ensurePrimaryAdminAccess", () => {
    it("lets only the primary admin and the instance itself pass", () => {
        const adminId = cls.init(() => userService.getAdminUserId());
        const otherAdminId = cls.init(() => userService.createUser("other-admin-spec", null, true));

        expect(() => cls.initAsUser(adminId, () => userService.ensurePrimaryAdminAccess())).not.toThrow();
        expect(() => cls.initAsSystem(() => userService.ensurePrimaryAdminAccess())).not.toThrow();
        expect(() => cls.initAsUser(otherAdminId, () => userService.ensurePrimaryAdminAccess())).toThrow(ForbiddenError);
        cls.init(() => userService.deleteUser(otherAdminId));
    });
});

describe("isOwnedByActingUser", () => {
    it("tells the notes of the user from those of others, and leaves unclaimed ones to the primary admin", () => {
        const adminId = cls.init(() => userService.getAdminUserId());
        const memberId = cls.init(() => userService.createUser("owned-by-spec", null, false));
        const formerId = cls.init(() => userService.createUser("owned-by-former-spec", null, false));
        cls.init(() => userService.deleteUser(formerId));
        const ownedBy = (userId: string) => cls.initAsUser(userId, () =>
            [ memberId, adminId, formerId, "from-another-instance", undefined ].map(userService.isOwnedByActingUser));

        expect(ownedBy(memberId)).toEqual([ true, false, false, false, false ]);
        expect(ownedBy(adminId)).toEqual([ false, true, false, true, true ]);
        expect(cls.initAsSystem(() => userService.isOwnedByActingUser(adminId))).toBe(true);
        cls.init(() => userService.deleteUser(memberId));
    });
});

describe("setup links and passwords", () => {
    it("refuses an empty or spent link and accepts only a member's own password", async () => {
        const memberId = cls.init(() => userService.createUser("verify-password-spec", null, false));
        const link = cls.init(() => userService.createSetupLink(memberId));

        expect(cls.init(() => userService.getUserBySetupToken(""))).toBeNull();
        expect(await cls.init(() => userService.completeSetup("", "hunter22"))).toBe(false);
        expect(await cls.init(() => userService.completeSetup(link.token, "hunter22"))).toBe(true);
        expect(await cls.init(() => userService.completeSetup(link.token, "again"))).toBe(false);

        expect(await cls.init(() => userService.verifyUserPassword("verify-password-spec", "hunter22")))
            .toMatchObject({ userId: memberId, username: "verify-password-spec" });
        expect(await cls.init(() => userService.verifyUserPassword("verify-password-spec", "wrong"))).toBeNull();
        expect(await cls.init(() => userService.verifyUserPassword("no-such-username-spec", "hunter22"))).toBeNull();
    });

    it("stops the old password once a reset link is issued, while the login screen still asks for a username", async () => {
        const userId = cls.init(() => userService.createUser("reset-link-spec", null, false));
        const first = cls.init(() => userService.createSetupLink(userId));
        await cls.init(() => userService.completeSetup(first.token, "hunter22"));

        const reset = cls.init(() => userService.createSetupLink(userId));

        expect(await cls.init(() => userService.verifyUserPassword("reset-link-spec", "hunter22"))).toBeNull();
        expect(await cls.init(() => userService.changeOwnPassword(userId, "hunter22", "hunter33"))).toBe(false);
        expect(userService.getUserById(userId)?.hasPassword).toBe(0);
        expect(userService.hasUsersWithOwnPassword()).toBe(true);
        expect(await cls.init(() => userService.completeSetup(reset.token, "hunter44"))).toBe(true);
        cls.init(() => userService.deleteUser(userId));
    });

    it("refuses a sign-in and a password change that a reset overtakes", async () => {
        const userId = cls.init(() => userService.createUser("overtaken-spec", null, false));
        const attempts: (() => Promise<unknown>)[] = [
            () => userService.verifyUserPassword("overtaken-spec", "hunter22"),
            () => userService.changeOwnPassword(userId, "hunter22", "hunter33")
        ];
        for (const attempt of attempts) {
            const first = cls.init(() => userService.createSetupLink(userId));
            await cls.init(() => userService.completeSetup(first.token, "hunter22"));

            const pending = cls.init(attempt);
            const reset = cls.init(() => userService.createSetupLink(userId));
            expect(await pending).toBeFalsy();
            expect(userService.getUserBySetupToken(reset.token)?.userId).toBe(userId);
        }
        cls.init(() => userService.deleteUser(userId));
    });

    it("refuses a password change that a reset overtakes while the new password is hashed", async () => {
        const userId = cls.init(() => userService.createUser("overtaken-hash-spec", null, false));
        const first = cls.init(() => userService.createSetupLink(userId));
        await cls.init(() => userService.completeSetup(first.token, "hunter22"));

        const getScryptHash = scrypt.getScryptHash;
        let reset: SetupLink | undefined;
        const spy = vi.spyOn(scrypt, "getScryptHash").mockImplementation(async (password, salt) => {
            if (password === "hunter33") {
                reset = cls.init(() => userService.createSetupLink(userId));
            }
            return getScryptHash(password, salt);
        });
        try {
            expect(await cls.init(() => userService.changeOwnPassword(userId, "hunter22", "hunter33"))).toBe(false);
        } finally {
            spy.mockRestore();
        }
        expect(userService.getUserBySetupToken(reset?.token ?? "")?.userId).toBe(userId);
        cls.init(() => userService.deleteUser(userId));
    });
});
