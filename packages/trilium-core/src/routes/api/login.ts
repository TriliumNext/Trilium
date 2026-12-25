import { t } from "i18next";

import { ValidationError } from "../../errors.js";
import type { Request } from "../../http_interface";
import events from "../../services/events.js";
import passwordEncryptionService from "../../services/encryption/password_encryption.js";
import protectedSession from "../../services/protected_session.js";
import { getLog } from "../../services/log.js";
import ws from "../../services/ws.js";

/**
 * Answers a wrong password with 400, since the login rate limiter counts no status below that. A
 * lock during the unlock is a 400 too: the client shows its message, and reads `success: false` as
 * a data key that cannot be read.
 */
async function loginToProtectedSession(req: Request) {
    const password = req.body.password;
    const lockGeneration = protectedSession.getLockGeneration();

    if (!(await passwordEncryptionService.verifyPassword(password))) {
        getLog().warn("Wrong password for the protected session.");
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

    if (protectedSession.getLockGeneration() !== lockGeneration) {
        throw new ValidationError(t("protected_session.locked-while-unlocking"));
    }

    protectedSession.setDataKey(decryptedDataKey);

    events.emit(events.ENTER_PROTECTED_SESSION);

    ws.sendMessageToAllClients({ type: "protectedSessionLogin" });

    return {
        success: true
    };
}

function logoutFromProtectedSession() {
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
