import type { CreateUserResponse, SetupLinkResponse, UserListItem } from "@triliumnext/commons";
import { date_utils, getSql, notifications, permission_service, PrimaryAdminDeletionError, PrimaryAdminDemotionError, user_homes, user_service, ws } from "@triliumnext/core";
import type { Request } from "express";
import { t } from "i18next";

import etapiTokens from "../../services/etapi_tokens.js";
import { markLoggedIn } from "../../services/login_session.js";
import { revokeUserSessions } from "../session_parser.js";
import { MIN_PASSWORD_LENGTH } from "./setup_account.js";

function getUsers() {
    const caller = user_service.getCurrentUser();
    if (!caller.isAdmin) return [403, { message: "Admin access required." }];

    const adminUserId = user_service.getAdminUserId();
    return user_service.listUsers().map((user): UserListItem => ({
        userId: user.userId,
        username: user.username,
        email: user.email,
        isAdmin: !!user.isAdmin,
        isPrimaryAdmin: user.userId === adminUserId,
        isCurrentUser: user.userId === caller.userId,
        hasPassword: !!user.hasPassword,
        setupLinkExpiresAt: isSetupLinkValid(user.setupTokenExpiresAt) ? user.setupTokenExpiresAt : null,
        dateCreated: user.dateCreated
    }));
}

function createUser(req: Request) {
    const caller = user_service.getCurrentUser();
    if (!caller.isAdmin) return [403, { message: "Admin access required." }];

    const input = parseUserInput(req.body, true);
    if ("error" in input) return [400, { message: input.error }];
    const { username, email, isAdmin } = input;

    if (isUsernameTaken(username)) {
        return [409, { message: "A user with that username already exists." }];
    }

    const userId = user_service.createUser(username, email ?? null, isAdmin === true);
    user_homes.ensureUserNotes(userId, username);
    const setupLink = user_service.createSetupLink(userId);
    return { userId, setupLink } satisfies CreateUserResponse;
}

/**
 * Issues a new setup link for a user, replacing any earlier one. For a user with a password it is a
 * reset, asked for because they forgot it or because someone else knows it, so all access they have
 * ends at once and not only when they use the link.
 */
function createSetupLink(req: Request<{ userId: string }>) {
    const caller = user_service.getCurrentUser();
    if (!caller.isAdmin) return [403, { message: "Admin access required." }];

    const { userId } = req.params;
    if (!user_service.getUserById(userId)) return [404, { message: "User not found." }];

    // The primary admin signs in with the instance password, which has its own way of being changed.
    if (userId === user_service.getAdminUserId()) {
        return [400, { message: "The primary admin signs in with the instance password." }];
    }
    // The page would reload over the link, which is shown only once.
    if (userId === caller.userId) {
        return [400, { message: "Change your own password instead of resetting it." }];
    }

    const link = user_service.createSetupLink(userId) satisfies SetupLinkResponse;
    revokeUserSessions(userId, "Password reset");
    etapiTokens.deleteTokensOfUser(userId);
    return link;
}

/** Deletes the ETAPI tokens of a user, for an admin who cannot see them in their own list. */
function revokeTokens(req: Request<{ userId: string }>) {
    const caller = user_service.getCurrentUser();
    if (!caller.isAdmin) return [403, { message: "Admin access required." }];

    const { userId } = req.params;
    if (!user_service.getUserById(userId)) return [404, { message: "User not found." }];
    if (userId === user_service.getAdminUserId() && userId !== caller.userId) {
        return [400, { message: "Only the primary admin can revoke their own tokens." }];
    }

    etapiTokens.deleteTokensOfUser(userId);
}

/**
 * Changes the password of the user who asks, signs them out everywhere and revokes their ETAPI tokens.
 * The browser that asks gets a new session, so that a copy of its cookie is of no use either.
 */
async function changeOwnPassword(req: Request) {
    const { userId } = user_service.getCurrentUser();
    if (userId === user_service.getAdminUserId()) {
        return [400, { message: "The primary admin signs in with the instance password." }];
    }

    const { currentPassword, newPassword } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof currentPassword !== "string" || typeof newPassword !== "string") {
        return [400, { message: "currentPassword and newPassword are required." }];
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
        return [400, { message: t("password.too-short", { length: MIN_PASSWORD_LENGTH }) }];
    }
    if (!(await user_service.changeOwnPassword(userId, currentPassword, newPassword))) {
        return [400, { message: t("password.incorrect") }];
    }

    revokeUserSessions(userId, "Password changed", req.sessionID);
    etapiTokens.deleteTokensOfUser(userId);
    await signInAgain(req, userId);
}

function updateUser(req: Request<{ userId: string }>) {
    const caller = user_service.getCurrentUser();
    if (!caller.isAdmin) return [403, { message: "Admin access required." }];

    const { userId } = req.params;
    const target = user_service.getUserById(userId);
    if (!target) return [404, { message: "User not found." }];

    const input = parseUserInput(req.body, false);
    if ("error" in input) return [400, { message: input.error }];

    if (input.username !== undefined && isUsernameTaken(input.username, userId)) {
        return [409, { message: "A user with that username already exists." }];
    }

    if (input.isAdmin === false && target.isAdmin) {
        if (userId === caller.userId) {
            return [400, { message: "Cannot remove your own admin rights." }];
        }
        /* v8 ignore next 3 -- the caller is a second active admin, so the count is at least 2 */
        if (countActiveAdmins() <= 1) {
            return [400, { message: "Cannot remove admin rights from the last admin account." }];
        }
    }

    try {
        user_service.updateUser(userId, input);
        if (input.isAdmin !== undefined && input.isAdmin !== !!target.isAdmin) {
            const reason = "The role of the user changed";
            ws.reloadFrocaForUser(userId, reason);
            ws.sendMessageToUser(userId, { type: "reload-frontend", reason });
        }
        if (input.username !== undefined) {
            user_homes.renameUserNotes(userId, input.username);
        }
    } catch (e: unknown) {
        if (e instanceof PrimaryAdminDemotionError) {
            return [400, { message: e.message }];
        }
        throw e;
    }
}

function deleteUser(req: Request<{ userId: string }>) {
    const caller = user_service.getCurrentUser();
    if (!caller.isAdmin) return [403, { message: "Admin access required." }];

    const { userId } = req.params;
    if (userId === caller.userId) {
        return [400, { message: "Cannot delete your own account." }];
    }

    const target = user_service.getUserById(userId);
    if (!target) return [404, { message: "User not found." }];

    /* v8 ignore next 3 -- the caller is a second active admin, so the count is at least 2 */
    if (target.isAdmin && countActiveAdmins() <= 1) {
        return [400, { message: "Cannot delete the last admin account." }];
    }

    try {
        user_service.deleteUser(userId);
        permission_service.clearPermissionCache();
        etapiTokens.deleteTokensOfUser(userId);
        notifications.eraseNotificationsOfUser(userId);
    } catch (e: unknown) {
        if (e instanceof PrimaryAdminDeletionError) {
            return [400, { message: e.message }];
        }
        throw e;
    }

    revokeUserSessions(userId, "User deleted");
}

export default { getUsers, createUser, createSetupLink, revokeTokens, changeOwnPassword, updateUser, deleteUser };

/** Moves the browser to a new session of the user, which keeps how long the old one lasts. */
async function signInAgain(req: Request, userId: string) {
    const { lastAuthState, cookie } = req.session;
    await new Promise<void>((resolve, reject) => {
        req.session.regenerate((err) => (err ? reject(err) : resolve()));
    });

    if (!cookie.expires) {
        // As in `login()`: without "Remember me" the cookie lasts until the browser closes.
        req.session.cookie.maxAge = undefined;
    }
    req.session.lastAuthState = lastAuthState;
    markLoggedIn(req.session, "interactive", userId);
}

interface ParsedUserInput {
    username?: string;
    email?: string | null;
    isAdmin?: boolean;
}

/**
 * Validates a create (every field may be given, `username` must be) or an update (only the fields
 * being changed). A blank email is stored as none.
 */
function parseUserInput(body: unknown, requireUsername: true): (ParsedUserInput & { username: string }) | { error: string };
function parseUserInput(body: unknown, requireUsername: false): ParsedUserInput | { error: string };
function parseUserInput(body: unknown, requireUsername: boolean): ParsedUserInput | { error: string } {
    const { username, email, isAdmin } = (body ?? {}) as Record<string, unknown>;
    const result: ParsedUserInput = {};

    if (username !== undefined || requireUsername) {
        if (typeof username !== "string" || username.trim() === "") {
            return { error: "username is required." };
        }
        result.username = username.trim();
    }

    if (email !== undefined) {
        if (email !== null && typeof email !== "string") {
            return { error: "email must be a string." };
        }
        result.email = typeof email === "string" && email.trim() !== "" ? email.trim() : null;
    }

    if (isAdmin !== undefined) {
        if (typeof isAdmin !== "boolean") {
            return { error: "isAdmin must be a boolean." };
        }
        result.isAdmin = isAdmin;
    }

    return result;
}

function isUsernameTaken(username: string, exceptUserId?: string) {
    return !!getSql().getValue<number>(
        "SELECT COUNT(*) FROM users WHERE username = ? AND isDeleted = 0 AND userId != ?",
        [username, exceptUserId ?? ""]
    );
}

function isSetupLinkValid(expiresAt: string | null) {
    return !!expiresAt && expiresAt > date_utils.utcNowDateTime();
}

function countActiveAdmins() {
    return getSql().getValue<number>("SELECT COUNT(*) FROM users WHERE isAdmin = 1 AND isDeleted = 0");
}
