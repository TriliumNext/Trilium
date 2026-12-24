import { t } from "i18next";

import { ValidationError } from "../../errors.js";
import type { Request } from "../../http_interface";
import * as cls from "../../services/context.js";
import events from "../../services/events.js";
import passwordEncryptionService from "../../services/encryption/password_encryption.js";
import protectedSession from "../../services/protected_session.js";
import { getLog } from "../../services/log.js";
import userService from "../../services/user_service.js";
import ws from "../../services/ws.js";

/** The users who entered the password of the running protected session and have not left it. */
const enteredUserIds = new Set<string>();

/** Answers a wrong password with 400, since the login rate limiter counts no status below that. */
async function loginToProtectedSession(req: Request) {
    const password = req.body.password;

    if (!(await passwordEncryptionService.verifyPassword(password))) {
        getLog().warn(`Wrong password for the protected session from ${describeActor()}.`);
        throw new ValidationError(t("password.incorrect"));
    }

    const decryptedDataKey = await passwordEncryptionService.getDataKey(password);
    if (!decryptedDataKey) {
        // A reset would empty the data key on every device, so the message says the password
        // is right.
        return {
            success: false,
            message: t("password.session-data-key-unreadable"),
            code: "data-key-unreadable"
        };
    }

    if (!protectedSession.isProtectedSessionAvailable()) {
        enteredUserIds.clear();
    }
    enteredUserIds.add(getActorId());
    protectedSession.setDataKey(decryptedDataKey);

    events.emit(events.ENTER_PROTECTED_SESSION);

    ws.sendMessageToAllClients({ type: "protectedSessionLogin" });

    return {
        success: true
    };
}

/**
 * Ends the protected session of the instance, which all its users share: the apps of everyone
 * reload, and lose access to the protected notes. When a member leaves, it goes on until the others
 * who entered the password have left too.
 */
function logoutFromProtectedSession() {
    if (!protectedSession.isProtectedSessionAvailable()) {
        ws.sendMessageToUser(cls.getUserId(), { type: "protectedSessionLogout" });
        return;
    }
    if (!leaveAsLast()) {
        throw new ValidationError(t("password.protected-session-shared"));
    }

    protectedSession.resetDataKey();

    events.emit(events.LEAVE_PROTECTED_SESSION);

    ws.sendMessageToAllClients({ type: "protectedSessionLogout" });
}

function touchProtectedSession() {
    protectedSession.touchProtectedSession();
}

export default {
    loginToProtectedSession,
    logoutFromProtectedSession,
    touchProtectedSession
};

/** Counts the current user as gone, and returns whether that ends the session, as an admin always does. */
function leaveAsLast() {
    const wasIn = enteredUserIds.delete(getActorId());
    return userService.hasAdminAccess() || (wasIn && !enteredUserIds.size);
}

function getActorId() {
    return cls.getUserId() ?? userService.getAdminUserId();
}

function describeActor() {
    const userId = cls.getUserId();
    return userId ? `user ${userId}` : "the instance";
}
