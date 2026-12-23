/**
 * @module
 *
 * Whom a notification is for, and whose notifications a scope reads. A stored notification names
 * its recipient in `userId`; `null` is for the instance, which every admin sees. While there is a
 * single user, every notification is stored with `null` and every scope reads them all.
 */
import becca from "../../becca/becca.js";
import * as cls from "../context.js";
import userService from "../user_service.js";

/** The `userId` of a notification: a user, or `null` for the admins of the instance. */
export type RecipientId = string | null;

/** The user whose notifications a scope reads. */
export interface Reader {
    userId: string;
    isAdmin: boolean;
}

/**
 * The reader that the current scope acts for, or `null` for one that reads every notification: the
 * work of the instance itself, and any scope while there is a single user.
 */
export function getReader(): Reader | null {
    if (cls.isSystem() || !userService.hasSeveralUsers()) {
        return null;
    }
    const { userId, isAdmin } = userService.getCurrentUser();
    return { userId, isAdmin: !!isAdmin };
}

/** Whether a notification with this recipient is one that the reader sees. */
export function isReadableBy(reader: Reader | null, recipientId: RecipientId) {
    return !reader || recipientId === reader.userId || (recipientId === null && reader.isAdmin);
}

/** Whether the reader sees the stored notification. One that is not stored is seen by nobody. */
export function canReadNotification(notificationId: string, reader = getReader()) {
    if (!reader) {
        return true;
    }
    const notification = becca.getNotification(notificationId);
    return !!notification && isReadableBy(reader, notification.userId);
}

/** The recipient for a user: `null` for one that does not exist, or while there is one user. */
export function toRecipientId(userId: string | null | undefined): RecipientId {
    return userId && userService.hasSeveralUsers() && userService.getUserById(userId)
        ? userId
        : null;
}

/** The recipient of what the current scope raises for itself. */
export function getActingRecipientId(): RecipientId {
    return cls.isSystem() ? null : toRecipientId(cls.getUserId());
}

/** The recipient of a notification about a note, such as a reminder: the owner of the note. */
export function getNoteRecipientId(noteId: string): RecipientId {
    return toRecipientId(becca.allNotes[noteId]?.ownerId);
}

/**
 * The users whose clients get a message for the recipient. `undefined` stands for the clients
 * without a user, which count as those of the primary admin.
 */
export function getRecipientUserIds(recipientId: RecipientId): (string | undefined)[] {
    const primaryAdminId = userService.getAdminUserId();
    if (recipientId !== null) {
        return recipientId === primaryAdminId ? [ recipientId, undefined ] : [ recipientId ];
    }
    const adminIds = userService.listUsers().filter(({ isAdmin }) => isAdmin)
        .map(({ userId }) => userId);
    return [ ...adminIds, undefined ];
}

/** Whether the primary admin, for whom the core channels of the backend work, is a recipient. */
export function isForPrimaryAdmin(recipientId: RecipientId) {
    return recipientId === null || !userService.hasSeveralUsers()
        || recipientId === userService.getAdminUserId();
}

/**
 * Runs the synchronous `callback` for the primary admin where the scope acts for no user although
 * there are several, as a request of the desktop app's window does. Any other scope stays as it is.
 */
export function runAsPrimaryAdmin<T>(callback: () => T): T {
    return cls.isSystem() && userService.hasSeveralUsers()
        ? cls.runAsUser(userService.getAdminUserId(), callback)
        : callback();
}
