/**
 * @module
 *
 * The notification routes. The body of a refusal is its code alone. Every route refuses on a
 * database that has not opened: during a first sync the middleware lets every request pass.
 */
import {
    NOTIFICATION_SCRIPT_HEADER, type NotificationErrorBody, type NotificationErrorCode
} from "@triliumnext/commons";
import { isNoteId } from "@triliumnext/commons/src/lib/notification_rules.js";

import { ForbiddenError } from "../../errors.js";
import type { Request, Response } from "../../http_interface";
import { getLog } from "../../services/log.js";
import { getNotificationService } from "../../services/notifications/index.js";
import { NotificationError } from "../../services/notifications/model.js";
import { runAsPrimaryAdmin } from "../../services/notifications/recipients.js";
import {
    isScriptNoteId, type NotificationProducer
} from "../../services/notifications/service.js";
import {
    readCustomSound, resetCustomSound, saveCustomSound
} from "../../services/notifications/sound.js";
import sqlInit from "../../services/sql_init.js";
import { getStackFrames } from "../../services/utils/index.js";
import { serveContentWithRanges } from "../partial_content.js";

/** The status of each refusal. Every other code is a malformed request, with status 400. */
const STATUS_OF_CODE: Partial<Record<NotificationErrorCode, number>> = {
    "not-found": 404,
    "stale-revision": 409,
    "budget": 409,
    "daily-budget": 409,
    "full": 409,
    "category-off": 409,
    "not-initialized": 409,
    "transient-limit": 409,
    "not-owner": 409,
    "rate-limit": 409,
    "not-forwarding": 409,
    "password-not-set": 409,
    "type-unavailable": 409,
    "safe-mode": 409,
    "not-runnable": 409
};

/** `?after=<notificationId>`: one page of the view. */
function getNotifications(req: Request<Record<string, string>, { after?: string }>) {
    return answer(() => getNotificationService().getPage(req.query.after));
}

function createNotification(req: Request) {
    return answer(() => {
        const { outcome, notification } = getNotificationService()
            .create(req.body, getClientProducer(req));
        return outcome === "categoryOff" ? refuse("category-off") : { notification };
    });
}

/** `{ patch, expected? }`. */
function updateNotification(req: Request<{ id: string }>) {
    return answer(() => ({
        notification: getNotificationService()
            .update(req.params.id, req.body?.patch, getClientProducer(req), req.body?.expected)
    }));
}

/** `{ refs, state }`. */
function setNotificationState(req: Request) {
    return answer(() => {
        getNotificationService().setState(req.body?.refs, req.body?.state);
        return undefined;
    });
}

/** `{ refs, reason }`. */
function dismissNotifications(req: Request) {
    return answer(() => getNotificationService().dismiss(req.body?.refs, req.body?.reason));
}

/** `{ notification, token? }`: creates, replaces or keeps alive a transient notification. */
function putTransientNotification(req: Request<{ id: string }>) {
    return answer(() => ({
        token: getNotificationService().putTransient(req.params.id, req.body?.notification,
            getClientProducer(req), req.body?.token)
    }));
}

/** `{ token }`: ends a transient notification. */
function dismissTransientNotification(req: Request<{ id: string }>) {
    return answer(() => {
        getNotificationService().dismissTransient(req.params.id, req.body?.token);
        return undefined;
    });
}

/**
 * A multipart upload of the custom sound, in the field `upload`. It answers for itself: an upload
 * route needs `route()`, whose result handler drops the status of a refusal in standalone.
 */
function uploadSound(req: Request, res: Response) {
    const refusal = answer(() => {
        if (!req.file?.buffer) {
            return refuse("invalid-input");
        }
        saveCustomSound(req.file.buffer);
        return null;
    });
    return refusal ? sendRefusal(res, refusal) : res.sendStatus(204);
}

function resetSound() {
    return answer(() => {
        resetCustomSound();
        return undefined;
    });
}

/**
 * Serves the custom sound in the byte ranges that a media element asks for, with the MIME type
 * that its bytes name and `nosniff`. Without a sound that plays it answers 404, and the client
 * plays the default sound.
 */
function getSound(req: Request, res: Response) {
    const sound = sqlInit.isDbInitialized() ? readCustomSound() : null;
    if (!sound) {
        return sendRefusal(res, [ 404, { code: "not-found" } ]);
    }

    res.setHeader("X-Content-Type-Options", "nosniff");
    return serveContentWithRanges(req, res, {
        content: sound.content,
        fileName: sound.fileName,
        mimeType: sound.mime,
        etag: sound.blobId
    });
}

/**
 * The producer of a request: its session, which has a budget of its own, and the note of the
 * frontend script that sends it, named by a header. A raise records that note as its producer,
 * or `client` for a note ID too long for `script:<noteId>`.
 *
 * @throws NotificationError `invalid-input` for a header that names no note.
 */
function getClientProducer(req: Request): NotificationProducer {
    const scriptNoteId = req.headers[NOTIFICATION_SCRIPT_HEADER];
    if (scriptNoteId === undefined) {
        return { kind: "client", sessionId: req.sessionID };
    }
    if (!isNoteId(scriptNoteId)) {
        throw new NotificationError("invalid-input");
    }
    if (!isScriptNoteId(scriptNoteId)) {
        return { kind: "client", sessionId: req.sessionID };
    }
    return { kind: "client", sessionId: req.sessionID, scriptNoteId };
}

/**
 * Runs a route on an opened database, for the primary admin where the request has no user although
 * there are several, as one of the desktop app's window. Another error than a refusal is logged by
 * its stack frames and thrown again without its message, so that the transaction of the route
 * rolls back.
 */
export function answer<T>(run: () => T): T | [ number, NotificationErrorBody ] {
    if (!sqlInit.isDbInitialized()) {
        return refuse("not-initialized");
    }

    try {
        return runAsPrimaryAdmin(run);
    } catch (e) {
        return toRefusal(e);
    }
}

/** `answer()` of an async route, which opens its own transactions. */
export async function answerAsync<T>(
    run: () => Promise<T>
): Promise<T | [ number, NotificationErrorBody ]> {
    if (!sqlInit.isDbInitialized()) {
        return refuse("not-initialized");
    }

    try {
        return await runAsPrimaryAdmin(run);
    } catch (e) {
        return toRefusal(e);
    }
}

function toRefusal(e: unknown): [ number, NotificationErrorBody ] {
    if (e instanceof NotificationError && e.code !== "internal") {
        return refuse(e.code);
    }
    if (e instanceof ForbiddenError) {
        throw e;
    }
    logRouteFailure(e);
    throw new Error("internal");
}

/** Logs a failure of a notification route by the stack frames of its error, not its message. */
export function logRouteFailure(error: unknown) {
    getLog().error(`A notification route failed: internal.${getStackFrames(error)}`);
}

export function refuse(code: NotificationErrorCode): [ number, NotificationErrorBody ] {
    return [ STATUS_OF_CODE[code] ?? 400, { code } ];
}

/** Writes a refusal, for a route that writes its own response. */
function sendRefusal(res: Response, [ status, body ]: [ number, NotificationErrorBody ]) {
    return res.setHeader("Content-Type", "application/json; charset=utf-8").status(status)
        .send(JSON.stringify(body));
}

export default {
    getNotifications,
    createNotification,
    updateNotification,
    setNotificationState,
    dismissNotifications,
    putTransientNotification,
    dismissTransientNotification,
    uploadSound,
    resetSound,
    getSound
};
