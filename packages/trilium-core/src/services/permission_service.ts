import { PERSONAL_SHORTCUT_CONTAINER_GLOBS } from "@triliumnext/commons";

import { getSql } from "./sql/index.js";
import { getLog } from "./log.js";
import { newEntityId } from "./utils/index.js";
import dateUtils from "./utils/date.js";
import { getNoteVisibilityVersion, invalidateNoteVisibility, isScript } from "../becca/note_visibility.js";
import type BNote from "../becca/entities/bnote.js";
import userService from "./user_service.js";
import ws from "./ws.js";

export interface PermissionRow {
    permissionId: string;
    noteId: string;
    userId: string | null;
    groupId: string | null;
    canRead: number;
    canWrite: number;
    dateCreated: string;
    utcDateModified: string;
}

interface EffectivePermission {
    canRead: boolean;
    canWrite: boolean;
}

const PERMISSION_COLS = "permissionId, noteId, userId, groupId, canRead, canWrite, dateCreated, utcDateModified";

// In-memory cache: noteId + "\0" + userId -> EffectivePermission | null (null = no access)
const permCache = new Map<string, EffectivePermission | null>();
let permCacheVersion = -1;

function cacheKey(noteId: string, userId: string) {
    return `${noteId}\0${userId}`;
}

// The note and all its ancestors across every branch (handles clones), bound to the note's ID. The
// parents that match `isPersonalShortcutContainer()` give no access to what is below them.
const ANCESTORS_CTE = `WITH RECURSIVE ancestors(noteId) AS (
             SELECT ?
             UNION
             SELECT b.parentNoteId
               FROM branches b
               JOIN ancestors a ON b.noteId = a.noteId
              WHERE b.isDeleted = 0 AND b.parentNoteId != 'none'
                ${PERSONAL_SHORTCUT_CONTAINER_GLOBS.map((glob) => `AND b.parentNoteId NOT GLOB '${glob}'`).join(" ")}
         )`;

function isOwnedByUserOrBelowOwned(noteId: string, userId: string): boolean {
    return !!getSql().getValue<number>(
        `${ANCESTORS_CTE}
         SELECT 1 FROM notes WHERE noteId IN ancestors AND isDeleted = 0 AND ownerId = ? LIMIT 1`,
        [noteId, userId]
    );
}

function collectAncestorPermissions(noteId: string, userId: string): PermissionRow[] {
    return getSql().getRows<PermissionRow>(
        `${ANCESTORS_CTE}
         SELECT ${PERMISSION_COLS}
           FROM note_permissions
          WHERE noteId IN ancestors
            AND (userId = ? OR groupId IN (SELECT groupId FROM user_group_members WHERE userId = ?))`,
        [noteId, userId, userId]
    );
}

function getEffectivePermission(noteId: string, userId: string): EffectivePermission | null {
    if (userService.isUserAdmin(userId)) {
        return { canRead: true, canWrite: true };
    }

    const note = getSql().getRowOrNull<{ ownerId: string | null }>(
        "SELECT ownerId FROM notes WHERE noteId = ? AND isDeleted = 0",
        [noteId]
    );

    if (!note) return null;

    if (note.ownerId === userId) {
        return { canRead: true, canWrite: true };
    }

    // A move changes the inherited access as a grant does.
    if (permCacheVersion !== getNoteVisibilityVersion()) {
        permCache.clear();
        permCacheVersion = getNoteVisibilityVersion();
    }

    const key = cacheKey(noteId, userId);
    if (permCache.has(key)) {
        return permCache.get(key)!;
    }

    if (isOwnedByUserOrBelowOwned(noteId, userId)) {
        const result = { canRead: true, canWrite: true };
        permCache.set(key, result);
        return result;
    }

    const rows = collectAncestorPermissions(noteId, userId);

    if (rows.length === 0) {
        permCache.set(key, null);
        return null;
    }

    // Merge: highest privilege wins across all matching rows.
    let canRead = false;
    let canWrite = false;
    for (const row of rows) {
        if (row.canRead) canRead = true;
        if (row.canWrite) canWrite = true;
        if (canRead && canWrite) break;
    }

    // Write implies read; normalize so callers never see canWrite without canRead.
    const result: EffectivePermission = { canRead: canRead || canWrite, canWrite };
    permCache.set(key, result);
    return result;
}

function canUserAccessNote(noteId: string, userId: string): boolean {
    return getEffectivePermission(noteId, userId)?.canRead ?? false;
}

function canUserWriteNote(noteId: string, userId: string): boolean {
    return !!getEffectivePermission(noteId, userId)?.canWrite
        && (!isScriptNote(noteId) || userService.isUserAdmin(userId)
            || getSql().getValue("SELECT ownerId FROM notes WHERE noteId = ?", [noteId]) === userId);
}

function isScriptNote(noteId: string) {
    const note = getSql().getRowOrNull<Pick<BNote, "type" | "mime">>("SELECT type, mime FROM notes WHERE noteId = ?", [noteId]);
    return !!note && isScript(note);
}

/**
 * The users besides the admins who can write the note, deleted users included: the owners of the note
 * and of the notes above it, and those with a write grant on any of them. Of a script, only the owner.
 */
function getNonAdminEditorIds(noteId: string): string[] {
    if (isScriptNote(noteId)) {
        return getSql().getColumn<string>(
            `SELECT userId FROM users
              WHERE (isDeleted = 1 OR isAdmin = 0) AND userId = (SELECT ownerId FROM notes WHERE noteId = ?)`,
            [noteId]
        );
    }

    return getSql().getColumn<string>(
        `${ANCESTORS_CTE}
         SELECT userId FROM users
          WHERE (isDeleted = 1 OR isAdmin = 0)
            AND (userId IN (SELECT ownerId FROM notes WHERE noteId IN ancestors)
              OR userId IN (SELECT userId FROM note_permissions WHERE canWrite = 1 AND noteId IN ancestors)
              OR userId IN (SELECT m.userId
                              FROM user_group_members m
                              JOIN note_permissions p ON p.groupId = m.groupId
                             WHERE p.canWrite = 1 AND p.noteId IN ancestors))`,
        [noteId]
    );
}

/**
 * Whether `getNonAdminEditorIds()` cannot name everyone who can write the note, since the note has no
 * known owner or, unless it is a script, a note above it that is not a system note has none.
 */
function hasUnknownOwner(noteId: string): boolean {
    return !!getSql().getValue<number>(
        `${isScriptNote(noteId) ? "WITH ancestors(noteId) AS (SELECT ?)" : ANCESTORS_CTE}
         SELECT 1 FROM notes
          WHERE noteId IN ancestors AND noteId != 'root' AND SUBSTR(noteId, 1, 1) != '_'
            AND (ownerId IS NULL OR ownerId NOT IN (SELECT userId FROM users)) LIMIT 1`,
        [noteId]
    );
}

function refreshAffectedUsers(userId: string | null, groupId: string | null): void {
    if (userId) {
        refreshUser(userId);
    }
    if (groupId) {
        const members = getSql().getColumn<string>(
            "SELECT userId FROM user_group_members WHERE groupId = ?", [groupId]
        );
        for (const memberId of members) {
            refreshUser(memberId);
        }
    }
}

/** Has the user's open clients reload the notes they can now see. */
function refreshUser(userId: string): void {
    ws.reloadFrocaForUser(userId, "access changed");
}

function grantPermission(
    noteId: string,
    userId: string | null,
    groupId: string | null,
    canWrite: boolean
): string {
    if (!userId && !groupId) {
        throw new Error("permission_service.grantPermission: userId or groupId is required");
    }

    const permissionId = newEntityId();
    const now = dateUtils.utcNowDateTime();

    getSql().execute(
        `INSERT INTO note_permissions (permissionId, noteId, userId, groupId, canRead, canWrite, dateCreated, utcDateModified)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
        [permissionId, noteId, userId, groupId, canWrite ? 1 : 0, now, now]
    );

    // Permission changes affect the whole inheritance chain; clear everything.
    clearPermissionCache();
    refreshAffectedUsers(userId, groupId);
    return permissionId;
}

function revokePermission(permissionId: string): void {
    const row = getSql().getRowOrNull<{ noteId: string; userId: string | null; groupId: string | null }>(
        "SELECT noteId, userId, groupId FROM note_permissions WHERE permissionId = ?",
        [permissionId]
    );

    if (!row) {
        getLog().warn(`permission_service.revokePermission: permissionId not found: ${permissionId}`);
        return;
    }

    getSql().execute("DELETE FROM note_permissions WHERE permissionId = ?", [permissionId]);
    // Permission changes affect the whole inheritance chain; clear everything.
    clearPermissionCache();
    refreshAffectedUsers(row.userId, row.groupId);
}

/** Gives the user read access to the note, plus write access when `canWrite`, replacing their earlier grants on it. */
function setUserAccess(noteId: string, userId: string, canWrite: boolean): void {
    getSql().transactional(() => {
        getSql().execute("DELETE FROM note_permissions WHERE noteId = ? AND userId = ?", [noteId, userId]);
        grantPermission(noteId, userId, null, canWrite);
    });
}

/** Removes the user's grants on the note itself; access inherited from an ancestor stays. */
function revokeUserAccess(noteId: string, userId: string): void {
    getSql().execute("DELETE FROM note_permissions WHERE noteId = ? AND userId = ?", [noteId, userId]);
    clearPermissionCache();
    refreshUser(userId);
}

/** The usernames of the users with a grant on each note, for every note that has one. */
function getAccessUsernamesByNote(): Map<string, string[]> {
    const rows = getSql().getRows<{ noteId: string; username: string }>(
        `SELECT DISTINCT p.noteId, u.username
           FROM note_permissions p
           JOIN users u ON u.userId = p.userId AND u.isDeleted = 0
          ORDER BY u.username`
    );

    const byNote = new Map<string, string[]>();
    for (const { noteId, username } of rows) {
        const usernames = byNote.get(noteId) ?? [];
        usernames.push(username);
        byNote.set(noteId, usernames);
    }
    return byNote;
}

function getPermissionsForNote(noteId: string): PermissionRow[] {
    return getSql().getRows<PermissionRow>(
        `SELECT ${PERMISSION_COLS}
           FROM note_permissions WHERE noteId = ?`,
        [noteId]
    );
}

function clearPermissionCache(): void {
    permCache.clear();
    invalidateNoteVisibility();
}

export default {
    canUserAccessNote,
    canUserWriteNote,
    getEffectivePermission,
    getNonAdminEditorIds, hasUnknownOwner,
    grantPermission,
    revokePermission,
    setUserAccess,
    revokeUserAccess,
    getAccessUsernamesByNote,
    getPermissionsForNote,
    clearPermissionCache
};
