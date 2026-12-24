import { type CurrentUser, getAvatarHues } from "@triliumnext/commons";

import { invalidateNoteVisibility } from "../becca/note_visibility.js";
import { ForbiddenError } from "../errors.js";
import * as cls from "./context.js";
import { getSql } from "./sql/index.js";
import dateUtils from "./utils/date.js";
import { newEntityId, randomSecureToken } from "./utils/index.js";
import { decodeBase64, encodeBase64 } from "./utils/binary.js";
import optionService from "./options.js";
import { getCrypto } from "./encryption/crypto.js";
import scrypt from "./encryption/scrypt.js";

/** Salt for the scrypt round spent on an unknown username, which only has to cost the same. */
const UNKNOWN_USER_SALT = "unknown-user";

/** How long a setup link stays usable after it is created. */
const SETUP_LINK_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export class PrimaryAdminDeletionError extends Error {
    readonly code = "PRIMARY_ADMIN_DELETION" as const;
    constructor() {
        super("Cannot delete the primary admin user.");
        this.name = "PrimaryAdminDeletionError";
    }
}

export class PrimaryAdminDemotionError extends Error {
    readonly code = "PRIMARY_ADMIN_DEMOTION" as const;
    constructor() {
        super("Cannot remove admin rights from the primary admin user.");
        this.name = "PrimaryAdminDemotionError";
    }
}

export interface User {
    userId: string;
    username: string;
    email: string | null;
    isAdmin: number;
    isDeleted: number;
    dateCreated: string;
    utcDateModified: string;
    /** Whether the user has chosen a password that works, which a reset link issued later ends. */
    hasPassword: number;
    /** When the user's current setup link stops working, or null when there is none. */
    setupTokenExpiresAt: string | null;
}

/** A setup link as handed to the admin: the token is shown once and only its hash is stored. */
export interface SetupLink {
    token: string;
    expiresAt: string;
}

export interface UserChanges {
    username?: string;
    email?: string | null;
    isAdmin?: boolean;
}

const USER_COLUMNS = "userId, username, email, isAdmin, isDeleted, dateCreated, utcDateModified, "
    + "COALESCE(passwordHash, '') != '' AS hasPassword, setupTokenExpiresAt";

function getAdminUserId(): string {
    return optionService.getOption("adminUserId");
}

/**
 * The acting user when their preferences and visited notes are kept apart from the instance's, or
 * null for the primary admin, who uses those of the instance, and for a system scope.
 */
function getSeparateUserId(): string | null {
    const userId = cls.isSystem() ? undefined : cls.getUserId();
    return userId && userId !== getAdminUserId() ? userId : null;
}

function getUserById(userId: string): User | null {
    return getSql().getRow<User>(
        `SELECT ${USER_COLUMNS}
           FROM users WHERE userId = ? AND isDeleted = 0`,
        [userId]
    ) ?? null;
}

function isDeletedUser(userId: string): boolean {
    return !!getSql().getValue("SELECT 1 FROM users WHERE userId = ? AND isDeleted = 1", [userId]);
}

/**
 * Whether a note with this `ownerId` belongs to the acting user, who is the primary admin where a
 * scope has no user. Notes without an owner that this instance knows, such as those synchronized from
 * another one, are the primary admin's.
 */
function isOwnedByActingUser(ownerId: string | null | undefined): boolean {
    const adminUserId = getAdminUserId();
    const userId = cls.getUserId() ?? adminUserId;
    if (ownerId === userId) {
        return true;
    }

    return userId === adminUserId && (!ownerId || (!getUserById(ownerId) && !isDeletedUser(ownerId)));
}

/**
 * Checks that the user the scope acts for was not deleted, for work that can outlive them, such as an
 * AI answer. The Becca refuses a deleted user only while there are other members.
 *
 * @throws ForbiddenError for a deleted user.
 */
function ensureActingUserExists() {
    const userId = cls.getUserId();
    if (userId && isDeletedUser(userId)) {
        throw new ForbiddenError("The user this works for no longer exists.");
    }
}

/**
 * The user whose `userId` is in CLS, looked up once per context and kept there. Throws a
 * `ForbiddenError` without a user in CLS (ETAPI, the desktop app without sign-in, a timer started at
 * boot) and for a deleted user.
 */
function getCurrentUser(): User {
    const userId = cls.getUserId();
    if (!userId) {
        throw new ForbiddenError("No user is signed in.");
    }

    const cached = cls.get<User>("currentUser");
    if (cached?.userId === userId) {
        return cached;
    }

    const user = getUserById(userId);
    if (!user) {
        throw new ForbiddenError(`User '${userId}' does not exist.`);
    }

    cls.set("currentUser", user);
    return user;
}

function isUserAdmin(userId: string): boolean {
    return !!getSql().getValue<number>(
        "SELECT isAdmin FROM users WHERE userId = ? AND isDeleted = 0", [userId]
    );
}

/** Refuses a request of a member. Admins and the work of the instance itself pass. */
function ensureAdminAccess() {
    if (!hasAdminAccess()) {
        throw new ForbiddenError("Admin access required.", { reason: "admin-only" });
    }
}

/**
 * Refuses everyone but the primary admin, whose sign-in the instance password is, and the work of
 * the instance itself.
 */
function ensurePrimaryAdminAccess() {
    if (!cls.isSystem() && getCurrentUser().userId !== getAdminUserId()) {
        throw new ForbiddenError("Only the primary admin can do this.");
    }
}

/** Whether the scope acts for an admin or for the instance, as on an installation without users. */
function hasAdminAccess(): boolean {
    return cls.isSystem() || !!getCurrentUser().isAdmin;
}

function listUsers(): User[] {
    return getSql().getRows<User>(
        `SELECT ${USER_COLUMNS}
           FROM users WHERE isDeleted = 0 ORDER BY dateCreated`
    );
}

function hasSeveralUsers(): boolean {
    return !!getSql().getValue<number>("SELECT COUNT(*) > 1 FROM users WHERE isDeleted = 0");
}

function createUser(username: string, email: string | null, isAdmin: boolean): string {
    const userId = newEntityId();
    const now = dateUtils.utcNowDateTime();
    getSql().execute(
        `INSERT INTO users (userId, username, email, isAdmin, isDeleted, dateCreated, utcDateModified)
         VALUES (?, ?, ?, ?, 0, ?, ?)`,
        [userId, username, email, isAdmin ? 1 : 0, now, now]
    );
    invalidateNoteVisibility();
    return userId;
}

function updateUser(userId: string, changes: UserChanges): void {
    // The instance password and SSO sign in as the seeded admin, so it must stay an admin.
    if (changes.isAdmin === false && userId === getAdminUserId()) {
        throw new PrimaryAdminDemotionError();
    }

    const user = getUserById(userId);
    if (!user) {
        return;
    }

    getSql().execute(
        `UPDATE users SET username = ?, email = ?, isAdmin = ?, utcDateModified = ? WHERE userId = ?`,
        [
            changes.username ?? user.username,
            changes.email !== undefined ? changes.email : user.email,
            changes.isAdmin !== undefined ? (changes.isAdmin ? 1 : 0) : user.isAdmin,
            dateUtils.utcNowDateTime(),
            userId
        ]
    );
    // A change of role changes which notes the user sees.
    invalidateNoteVisibility();
}

/**
 * Issues a new setup link for the user, replacing any earlier one. Following it lets them choose a
 * password. For a user who already has one, it serves as a reset, and the old password stops working:
 * the empty hash matches no password, while `hasUsersWithOwnPassword()` still counts the user.
 */
function createSetupLink(userId: string): SetupLink {
    const token = toHex(getCrypto().randomBytes(32));
    const expiresAt = dateUtils.utcDateTimeStr(new Date(Date.now() + SETUP_LINK_LIFETIME_MS));

    getSql().execute(
        `UPDATE users
            SET passwordHash = CASE WHEN passwordHash IS NULL THEN NULL ELSE '' END, passwordSalt = NULL,
                setupTokenHash = ?, setupTokenExpiresAt = ?, utcDateModified = ?
          WHERE userId = ?`,
        [hashSetupToken(token), expiresAt, dateUtils.utcNowDateTime(), userId]
    );

    return { token, expiresAt };
}

/** The user a setup token belongs to, provided the link has not expired nor been used. */
function getUserBySetupToken(token: string): User | null {
    if (!token) {
        return null;
    }

    return getSql().getRow<User>(
        `SELECT ${USER_COLUMNS}
           FROM users
          WHERE setupTokenHash = ? AND isDeleted = 0 AND setupTokenExpiresAt > ?`,
        [hashSetupToken(token), dateUtils.utcNowDateTime()]
    ) ?? null;
}

/**
 * Sets the password of the user the setup token belongs to and spends the token.
 * @returns false when the link is invalid, expired or was already used.
 */
async function completeSetup(token: string, password: string): Promise<boolean> {
    const user = getUserBySetupToken(token);
    if (!user) {
        return false;
    }

    const { passwordHash, salt } = await hashPassword(password);

    // Matching on the token hash again keeps a link that was used or replaced while the hash was
    // being computed from being spent twice.
    const { changes } = getSql().execute(
        `UPDATE users
            SET passwordHash = ?, passwordSalt = ?, setupTokenHash = NULL, setupTokenExpiresAt = NULL, utcDateModified = ?
          WHERE userId = ? AND setupTokenHash = ?`,
        [passwordHash, salt, dateUtils.utcNowDateTime(), user.userId, hashSetupToken(token)]
    );

    return changes > 0;
}

/**
 * Replaces the password of a user who signs in with their own, and cancels their setup link.
 * @returns false when `currentPassword` is not their password.
 */
async function changeOwnPassword(userId: string, currentPassword: string, newPassword: string): Promise<boolean> {
    const username = getUserById(userId)?.username;
    const currentHash = getSql().getValue<string | null>("SELECT passwordHash FROM users WHERE userId = ?", [userId]);
    if (!username || !(await verifyUserPassword(username, currentPassword))) {
        return false;
    }

    const { passwordHash, salt } = await hashPassword(newPassword);

    // An admin can reset the password while the hashes are computed, which must win.
    const { changes } = getSql().execute(
        `UPDATE users
            SET passwordHash = ?, passwordSalt = ?, setupTokenHash = NULL, setupTokenExpiresAt = NULL, utcDateModified = ?
          WHERE userId = ? AND passwordHash = ?`,
        [passwordHash, salt, dateUtils.utcNowDateTime(), userId, currentHash]
    );
    return changes > 0;
}

async function hashPassword(password: string) {
    const salt = randomSecureToken(32);
    return { salt, passwordHash: encodeBase64(await scrypt.getScryptHash(password, salt)) };
}

/**
 * Checks the password of a user who signs in with their own (one set through a setup link), never
 * the primary admin, who signs in with the instance password.
 *
 * An unknown username costs the same scrypt round as a known one, so the time taken does not tell
 * which usernames exist.
 *
 * @returns the user on a match, `null` otherwise.
 */
async function verifyUserPassword(username: string, password: string): Promise<User | null> {
    const row = getSql().getRowOrNull<{ userId: string; passwordHash: string; passwordSalt: string }>(
        `SELECT userId, passwordHash, passwordSalt
           FROM users
          WHERE username = ? AND isDeleted = 0 AND userId != ? AND passwordHash != ''`,
        [username, getAdminUserId()]
    );

    const computed = await scrypt.getScryptHash(password, row?.passwordSalt ?? UNKNOWN_USER_SALT);
    if (!row || !getCrypto().constantTimeCompare(computed, decodeBase64(row.passwordHash))) {
        return null;
    }

    // The password can be reset while the hash is computed.
    const currentHash = getSql().getValue("SELECT passwordHash FROM users WHERE userId = ?", [row.userId]);
    return currentHash === row.passwordHash ? getUserById(row.userId) : null;
}

/**
 * Whether anyone besides the primary admin has chosen a password, which is when the login screen asks
 * who signs in. One whose password is being reset still counts.
 */
function hasUsersWithOwnPassword(): boolean {
    return !!getSql().getValue<number>(
        "SELECT COUNT(*) FROM users WHERE isDeleted = 0 AND passwordHash IS NOT NULL AND userId != ?",
        [getAdminUserId()]
    );
}

/**
 * The signed-in user as the client shows them, or `undefined` while nobody but the primary admin
 * can sign in, when there is nobody to tell apart.
 */
function getSignedInUser(userId: string | undefined): CurrentUser | undefined {
    if (!userId || !hasUsersWithOwnPassword()) {
        return undefined;
    }

    const users = listUsers();
    const user = users.find((candidate) => candidate.userId === userId);
    if (!user) {
        return undefined;
    }

    return {
        userId,
        username: user.username,
        isAdmin: !!user.isAdmin,
        isPrimaryAdmin: userId === getAdminUserId(),
        /* v8 ignore next -- `user` comes from `users`, so `getAvatarHues(users)` always has its hue. */
        avatarHue: getAvatarHues(users).get(userId) ?? 0
    };
}

function deleteUser(userId: string): void {
    // Deleting the seeded admin breaks session propagation until the next restart reseeds it.
    if (userId === getAdminUserId()) {
        throw new PrimaryAdminDeletionError();
    }
    getSql().execute(
        `UPDATE users
            SET isDeleted = 1, passwordHash = NULL, passwordSalt = NULL,
                setupTokenHash = NULL, setupTokenExpiresAt = NULL, utcDateModified = ?
          WHERE userId = ?`,
        [dateUtils.utcNowDateTime(), userId]
    );
    getSql().execute("DELETE FROM note_permissions WHERE userId = ?", [userId]);
    for (const table of [ "user_group_members", "user_options", "user_recent_notes" ]) {
        getSql().execute(`DELETE FROM ${table} WHERE userId = ?`, [userId]);
    }
    invalidateNoteVisibility();
}

export default {
    getAdminUserId, getSeparateUserId, getUserById, isDeletedUser, isOwnedByActingUser, getCurrentUser, ensureActingUserExists, isUserAdmin, ensureAdminAccess, ensurePrimaryAdminAccess, hasAdminAccess, listUsers, hasSeveralUsers, createUser, updateUser, deleteUser,
    createSetupLink, getUserBySetupToken, completeSetup, verifyUserPassword, changeOwnPassword, hasUsersWithOwnPassword,
    getSignedInUser
};

function hashSetupToken(token: string) {
    return encodeBase64(getCrypto().createHash("sha512", token));
}

function toHex(bytes: Uint8Array) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
