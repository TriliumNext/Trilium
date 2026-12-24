import type BNote from "../becca/entities/bnote.js";
import { ForbiddenError } from "../errors.js";
import * as cls from "./context.js";
import { getLog } from "./log.js";
import permissionService from "./permission_service.js";
import { getSql } from "./sql/index.js";
import userService from "./user_service.js";

/**
 * Code runs only where everyone who can edit it already has the rights it gets. A script can be edited
 * by its owner and by admins (`isScript()`). A backend script has the rights of the server, so an
 * admin has to own it. A frontend script has those of the user whose browser runs it, so that user or
 * an admin has to. A note that a bundle includes is checked like the script itself. A template of
 * shared pages runs on the server, so it counts as a backend script.
 *
 * @throws ForbiddenError when the script must not run.
 */
export function ensureScriptTrusted(note: Pick<BNote, "noteId">, scriptEnv: string | null) {
    if (!hasNonAdmins()) {
        return;
    }

    const runnerId = scriptEnv === "frontend" && !cls.isSystem() ? cls.getUserId() : undefined;
    if (isEditableOnlyBy(note.noteId, runnerId)) {
        return;
    }

    const message = `Script note '${note.noteId}' did not run, because a user who is not an admin can edit it.`;
    getLog().info(message);
    throw new ForbiddenError(message, {
        reason: "untrusted-script",
        noteId: note.noteId
    });
}

/** Whether nobody but admins can edit the note. What a deleted user wrote counts as theirs. */
export function canOnlyAdminsEdit(noteId: string) {
    return !hasNonAdmins() || isEditableOnlyBy(noteId, undefined);
}

/**
 * Whether only the current user and admins can edit the note, so that what it holds can take effect
 * in the user's client: a style sheet, a theme, an icon pack or a bulk action.
 */
export function isTrustedByCurrentUser(noteId: string) {
    return !hasNonAdmins() || isEditableOnlyBy(noteId, cls.isSystem() ? undefined : cls.getUserId());
}

/**
 * Whether the label that starts the script, such as `#run`, is on the script itself or comes from a
 * note that only the current user and admins can edit, or in a system scope only admins.
 */
export function isStartLabelTrusted(note: BNote, name: string, value?: string) {
    return !hasNonAdmins() || note.getLabels(name)
        .filter((label) => value === undefined || label.value.toLowerCase() === value.toLowerCase())
        .some((label) => label.noteId === note.noteId || isTrustedByCurrentUser(label.noteId));
}

/**
 * The user to tell about a run of the script: whoever runs it, or its owner when nobody does or when
 * they cannot see the script, as with an event script that runs for whoever changed a note.
 */
export function getScriptUserId(note: BNote) {
    const userId = cls.getUserId();
    return userId && permissionService.canUserAccessNote(note.noteId, userId) ? userId : note.ownerId;
}

/** Whether the current scope can run backend code of its own, which members cannot. */
export function canRunBackendCode() {
    return !hasNonAdmins() || userService.hasAdminAccess();
}

/** @throws ForbiddenError unless the current scope can run backend code of its own. */
export function ensureCanRunBackendCode() {
    if (hasNonAdmins()) {
        userService.ensureAdminAccess();
    }
}

/** Whether nobody but `userId` and admins can edit the note. */
function isEditableOnlyBy(noteId: string, userId: string | undefined) {
    return permissionService.getNonAdminEditorIds(noteId).every((editorId) => editorId === userId)
        && !permissionService.hasUnknownOwner(noteId);
}

/**
 * Whether the instance has or had a user who is not an admin. What a deleted user wrote stays
 * untrusted. A database from before migration 250 has no `users` table, and so no such user.
 */
function hasNonAdmins() {
    try {
        return !!getSql().getValue<number>("SELECT 1 FROM users WHERE isDeleted = 1 OR isAdmin = 0 LIMIT 1");
    } catch (e) {
        if (e instanceof Error && e.message.includes("no such table: users")) {
            return false;
        }
        throw e;
    }
}
