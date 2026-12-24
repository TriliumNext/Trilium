import { getAvatarHues, isPersonalLaunchBarNoteId, type NoteAccessGrant, type NoteAccessResponse, type NoteAccessUser } from "@triliumnext/commons";
import { becca, getSql, permission_service, user_homes, type UserRecord, user_service } from "@triliumnext/core";
import type { Request } from "express";

function callerIsAdmin(): boolean {
    return !!user_service.getCurrentUser().isAdmin;
}

function listPermissions(req: Request<{ noteId: string }>) {
    if (!callerIsAdmin()) return [403, { message: "Admin access required." }];
    const { noteId } = req.params;
    return permission_service.getPermissionsForNote(noteId);
}

function createPermission(req: Request) {
    if (!callerIsAdmin()) return [403, { message: "Admin access required." }];

    const { noteId, userId, groupId, canWrite } = req.body as {
        noteId?: unknown;
        userId?: unknown;
        groupId?: unknown;
        canWrite?: unknown;
    };

    if (typeof noteId !== "string" || noteId.trim() === "") {
        return [400, { message: "noteId is required." }];
    }
    if (!userId && !groupId) {
        return [400, { message: "userId or groupId is required." }];
    }
    if (userId !== undefined && userId !== null && (typeof userId !== "string" || userId.trim() === "")) {
        return [400, { message: "userId must be a non-empty string." }];
    }
    if (groupId !== undefined && groupId !== null && (typeof groupId !== "string" || groupId.trim() === "")) {
        return [400, { message: "groupId must be a non-empty string." }];
    }
    const note = findManageableNote(noteId.trim());
    if (note.error) return note.error;
    if (typeof userId === "string" && !user_service.getUserById(userId.trim())) {
        return [404, { message: "User not found." }];
    }
    if (typeof groupId === "string" && !getSql().getValue("SELECT 1 FROM user_groups WHERE groupId = ?", [groupId.trim()])) {
        return [404, { message: "Group not found." }];
    }

    const permissionId = permission_service.grantPermission(
        noteId.trim(),
        typeof userId === "string" ? userId.trim() : null,
        typeof groupId === "string" ? groupId.trim() : null,
        canWrite === true || canWrite === "true"
    );

    return { permissionId };
}

function deletePermission(req: Request<{ permissionId: string }>) {
    if (!callerIsAdmin()) return [403, { message: "Admin access required." }];

    const { permissionId } = req.params;
    permission_service.revokePermission(permissionId);
}

function getNoteAccess(req: Request<{ noteId: string }>) {
    const check = checkCanManageAccess(req);
    if (check.error) return check.error;

    const users = user_service.listUsers();
    const hues = getAvatarHues(users);
    /* v8 ignore start -- `hues` is built from the same `users`, so every user has a hue */
    const toAccessUser = (user: UserRecord): NoteAccessUser => ({
        userId: user.userId, username: user.username, avatarHue: hues.get(user.userId) ?? 0
    });
    /* v8 ignore stop */
    const usersById = new Map(users.map((user) => [ user.userId, user ]));

    const grants: NoteAccessGrant[] = [];
    for (const row of permission_service.getPermissionsForNote(check.noteId)) {
        const user = row.userId ? usersById.get(row.userId) : undefined;
        if (user) {
            grants.push({ ...toAccessUser(user), canWrite: !!row.canWrite });
        }
    }

    const owner = check.ownerId ? usersById.get(check.ownerId) : undefined;
    return {
        owner: owner ? toAccessUser(owner) : null,
        grants,
        users: users.filter((user) => !user.isAdmin && user.userId !== check.ownerId).map(toAccessUser)
    } satisfies NoteAccessResponse;
}

function setNoteAccess(req: Request<{ noteId: string; userId: string }>) {
    const check = checkCanManageAccess(req);
    if (check.error) return check.error;

    const { canWrite } = req.body as { canWrite?: unknown };
    if (typeof canWrite !== "boolean") {
        return [400, { message: "canWrite must be a boolean." }];
    }

    const target = user_service.getUserById(req.params.userId);
    if (!target) return [404, { message: "User not found." }];
    if (target.isAdmin || target.userId === check.ownerId) {
        return [400, { message: "Admins and the note's owner already have full access." }];
    }

    permission_service.setUserAccess(check.noteId, target.userId, canWrite);
}

function removeNoteAccess(req: Request<{ noteId: string; userId: string }>) {
    const check = checkCanManageAccess(req);
    if (check.error) return check.error;

    permission_service.revokeUserAccess(check.noteId, req.params.userId);
}

export default {
    listPermissions, createPermission, deletePermission,
    getNoteAccess, setNoteAccess, removeNoteAccess
};

type ManageableNote =
    | { error: [number, { message: string }]; noteId?: undefined; ownerId?: undefined }
    | { error?: undefined; noteId: string; ownerId: string | null };

/**
 * Access to a note is managed by its owner and by admins. Someone who cannot see the note gets the
 * answer of a missing one.
 */
function checkCanManageAccess(req: Request<{ noteId: string }>): ManageableNote {
    const caller = user_service.getCurrentUser();
    const note = findManageableNote(req.params.noteId);

    if (!note.error && note.ownerId !== caller.userId && !caller.isAdmin) {
        return becca.canSeeNote(note.noteId)
            ? { error: [403, { message: "Only the note's owner or an admin can manage access to it." }] }
            : { error: NOTE_NOT_FOUND };
    }

    return note;
}

const NOTE_NOT_FOUND: [number, { message: string }] = [404, { message: "Note not found." }];

/**
 * The note, unless there is none or it has no access to manage: `root`, system notes, homes, users'
 * hidden notes, launch bars and the Users note.
 */
function findManageableNote(noteId: string): ManageableNote {
    if (noteId === "root" || noteId.startsWith("_") || isPersonalLaunchBarNoteId(noteId) || user_homes.isUserOrUsersNote(noteId)) {
        return { error: [400, { message: "Access to this note cannot be changed." }] };
    }

    const note = getSql().getRowOrNull<{ ownerId: string | null }>(
        "SELECT ownerId FROM notes WHERE noteId = ? AND isDeleted = 0", [noteId]
    );

    return note ? { noteId, ownerId: note.ownerId } : { error: NOTE_NOT_FOUND };
}
