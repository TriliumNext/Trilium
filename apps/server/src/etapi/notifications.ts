/**
 * @module
 *
 * The notifications of the bell, the answers to reminders and the transient notifications through
 * ETAPI, as an adapter over core: a route checks the token and its flag, names the token as the
 * producer, calls core and maps its answer. The routes that read, wait, mark and dismiss act
 * through the port of the core channel `trilium:etapi`; the routes that raise and change text are
 * calls of a producer. The rules of notifications and of reminders stay in core.
 */
import {
    isBuiltInNotificationProducer, type NotificationErrorCode, type NotificationMarkState,
    type NotificationReach, type TriliumNotification
} from "@triliumnext/commons";
import {
    type FieldCheck, isReservedName, matchesNotificationFilter, TRANSIENT_NOTIFICATION_CHECKS
} from "@triliumnext/commons/src/lib/notification_rules.js";
import type { ReminderErrorCode } from "@triliumnext/commons/src/lib/reminders/api.js";
import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { parseReminderStart } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { becca, notifications, sql_init as sqlInit } from "@triliumnext/core";
import { logRouteFailure, refuse } from "@triliumnext/core/src/routes/api/notifications.js";
import type {
    BackendNotificationPort
} from "@triliumnext/core/src/services/notifications/core_channels.js";
import {
    checkFilter, getLinkNoteId, NOTIFICATION_FILTER_CHECKS, NOTIFICATION_INPUT_CHECKS,
    NOTIFICATION_PATCH_CHECKS, NotificationError
} from "@triliumnext/core/src/services/notifications/model.js";
import {
    canReadNotification, getReader, runAsPrimaryAdmin
} from "@triliumnext/core/src/services/notifications/recipients.js";
import {
    getProducerName, isEtapiTokenId, type NotificationProducer
} from "@triliumnext/core/src/services/notifications/service.js";
import {
    type AnswerOutcome, dismissCard, isReminderCardId, readCard, ReminderAnswerError, snoozeCard,
    toCardRef
} from "@triliumnext/core/src/services/reminders/answers.js";
import { createHmac, randomBytes } from "crypto";
import type { Request, Response, Router } from "express";
import type { ParamsDictionary } from "express-serve-static-core";

import config from "../services/config.js";
import type { EtapiPermission, ValidatorFunc, ValidatorMap } from "./etapi-interface.js";
import eu from "./etapi_utils.js";
import mappers from "./mappers.js";
import NotificationWaits, {
    getListVersion, sendList, sendUnchanged, toListEntry
} from "./notification_waits.js";
import v from "./validators.js";

interface NotificationRouteOptions {
    permission: EtapiPermission;
    /** Whether the route writes stored notifications, which a read-only database refuses. */
    isStoredWrite?: boolean;
}

type NotificationHandler<P extends ParamsDictionary> =
    (req: Request<P>, res: Response, nowMs: number) => void;

/** The producer of an ETAPI request. */
type EtapiProducer = Extract<NotificationProducer, { kind: "etapi" }>;

const READ: NotificationRouteOptions = { permission: "notifications:read" };
const WRITE: NotificationRouteOptions = { permission: "notifications:write", isStoredWrite: true };
const TRANSIENT_WRITE: NotificationRouteOptions = { permission: "notifications:write" };

/** The text of a validator that refuses a value. It never quotes the value. */
const WRONG_VALUE = "has a wrong type, value or length";
const UNKNOWN_NOTE = "does not name a note of this instance";

/** The properties of a raise: the fields of `NotificationInput` without the private text. */
const CREATE_PROPERTIES = [
    "id", "title", "description", "icon", "noteId", "link", "tag", "category", "type",
    "attentionLevel", "progress", "progressLabel", "actions", "handler", "raisedAt"
] as const;
/** The properties of an update: the fields of `NotificationPatch` without the private text. */
const UPDATE_PROPERTIES = [
    "title", "description", "icon", "progress", "progressLabel", "actions"
] as const;
/** The parameters that select from the view: the fields of `NotificationFilter`. */
const FILTER_PARAMETERS = [ "tag", "category", "state" ] as const;
/** The properties of a transient notification, without the private text. */
const TRANSIENT_PROPERTIES = [
    "title", "description", "icon", "noteId", "progress", "progressLabel", "actions", "handler"
] as const;
/** The length of the owner token of a transient notification, which the service checks. */
const OWNER_TOKEN_LENGTH = 32;

const CREATE_VALIDATORS = toValidatorMap(NOTIFICATION_INPUT_CHECKS, CREATE_PROPERTIES, {
    noteId: checkNoteExists,
    link: checkLinkNoteExists
});
const PATCH_VALIDATORS = toValidatorMap(NOTIFICATION_PATCH_CHECKS, UPDATE_PROPERTIES, {
    state: checkMarkState
});
const LIST_VALIDATORS = toValidatorMap(NOTIFICATION_FILTER_CHECKS, FILTER_PARAMETERS, {
    version: checkVersion,
    wait: checkWait
});
const SELECTION_VALIDATORS = toValidatorMap(NOTIFICATION_FILTER_CHECKS, FILTER_PARAMETERS, {
    all: checkAll
});
const MARK_VALIDATORS = toValidatorMap({}, [], { state: checkMarkState });
const TRANSIENT_VALIDATORS = toValidatorMap(TRANSIENT_NOTIFICATION_CHECKS, TRANSIENT_PROPERTIES, {
    noteId: checkNoteExists
});
const SNOOZE_VALIDATORS = toValidatorMap(NOTIFICATION_INPUT_CHECKS, [ "raisedAt" ], {
    duration: checkDuration
});
const DISMISS_VALIDATORS = toValidatorMap(NOTIFICATION_INPUT_CHECKS, [ "raisedAt" ], {
    start: checkStart
});
/** The key of the owner tokens of transient notifications. Both end with the process. */
const OWNER_TOKEN_KEY = randomBytes(32);

/** The fixed ETAPI message of each refusal code of the service. */
const REFUSAL_MESSAGES: Partial<Record<NotificationErrorCode, string>> = {
    "invalid-input": "The body is not a JSON object, the notification has no title, noteId or "
        + "link, its link and noteId name two notes, or the ID in the path is not valid.",
    "reserved-name": "Names that start with 'trilium:' belong to Trilium's own notifications, "
        + "which ETAPI does not raise, change, mark or dismiss. A reminder is answered through "
        + "the snooze and dismiss routes of its notification.",
    "raised-ahead": "The raisedAt time is more than an hour ahead.",
    "too-large": "The notification is larger than its limit.",
    "not-found": "No notification has this ID.",
    "full": "The instance holds as many notifications as it can.",
    "category-off": "The category of the notification is turned off, so nothing was stored.",
    "transient-limit": "Too many transient notifications are shown.",
    "not-owner": "Another producer owns the notification with this ID.",
    "not-initialized": "The database is not initialized yet.",
    "budget": "Too many notifications were raised or changed in the last minute.",
    "daily-budget": "The token raised or changed too many notifications in the last day."
};

const REMINDER_NOT_FOUND = "No notification of a reminder that the list shows has this ID.";
const REMINDER_NOT_WAITING = "The reminder was answered already, or it changed. Read it again.";

/** The status, the ETAPI code and the fixed message of each refusal of an answer. */
const REMINDER_REFUSALS: Partial<Record<ReminderErrorCode, [ number, string, string ]>> = {
    "invalid-input": [ 400, "PROPERTY_VALIDATION_ERROR", "A property has a wrong value." ],
    "stale": [ 409, "REMINDER_NOT_WAITING", REMINDER_NOT_WAITING ],
    "no-reschedule": [ 409, "REMINDER_NO_RESCHEDULE", "The reminder takes no new date, or it "
        + "was changed a moment ago. Read it again." ],
    "date-passed": [ 400, "REMINDER_DATE_PASSED", "The new date of the reminder has passed." ],
    "date-unwritable": [ 400, "REMINDER_DATE_UNWRITABLE",
        "The reminder cannot be moved to this date." ],
    "budget": [ 429, "REMINDER_BUDGET", "Programs answered too many reminders in the last "
        + "minute." ]
};

/** The core channel of ETAPI: a program that reads, waits, marks and dismisses. */
const ETAPI_CHANNEL_ID = "trilium:etapi";

/** The port of `trilium:etapi`, from the registration of the routes on. */
let etapiPort: BackendNotificationPort | null = null;

const notificationWaits = new NotificationWaits({
    getPort,
    checkAccess: checkReadAccess
});

function register(router: Router) {
    if (!etapiPort) {
        notifications.registerCoreChannel({
            id: ETAPI_CHANNEL_ID,
            actor: "program",
            text: "public",
            connect: (port) => {
                etapiPort = port;
            }
        });
    }

    notificationRoute(router, "post", "/etapi/notifications", WRITE, raiseNotification);
    notificationRoute(router, "get", "/etapi/notifications", READ, listNotifications);
    notificationRoute(router, "patch", "/etapi/notifications", WRITE, markNotifications);
    notificationRoute(router, "delete", "/etapi/notifications", WRITE, clearNotifications);
    notificationRoute(router, "get", "/etapi/notifications/:id", READ, getNotification);
    notificationRoute(router, "patch", "/etapi/notifications/:id", WRITE, patchNotification);
    notificationRoute(router, "delete", "/etapi/notifications/:id", WRITE, dismissNotification);
    notificationRoute(router, "get", "/etapi/notifications/:id/reminder", READ, getReminder);
    notificationRoute(router, "post", "/etapi/notifications/:id/snooze", WRITE, snoozeReminder);
    notificationRoute(router, "post", "/etapi/notifications/:id/dismiss", WRITE, dismissReminder);
    notificationRoute(router, "put", "/etapi/transient-notifications/:id", TRANSIENT_WRITE,
        showTransientNotification);
    notificationRoute(router, "delete", "/etapi/transient-notifications/:id", TRANSIENT_WRITE,
        endTransientNotification);
}

/** `POST /etapi/notifications`: 201 with a new notification, 200 with the stored generation. */
function raiseNotification(req: Request, res: Response, nowMs: number) {
    const producer = getProducer(res);
    const input = checkProperties(req.body, CREATE_VALIDATORS);
    if (!canRead(res)) {
        checkRaiseOwner(input.id, producer, nowMs);
    }

    const { outcome, notification } = notifications.getNotificationService()
        .create(input, producer, { whenStored: "return", isPublicOnly: true, nowMs });
    if (outcome === "erased") {
        throw new eu.EtapiError(409, "NOTIFICATION_DISMISSED",
            "The notification, or a later one with its ID, was dismissed, so nothing was stored.");
    }
    if (outcome === "late") {
        throw new eu.EtapiError(409, "NOTIFICATION_SUPERSEDED",
            "A later notification with this ID is stored, so nothing was stored.");
    }
    if (outcome === "categoryOff") {
        throw new NotificationError("category-off");
    }
    /* v8 ignore next -- an ETAPI raise is never queued, the outcome left without a notification */
    if (!notification) {
        throw new NotificationError("internal");
    }
    sendNotification(res, outcome === "new" ? 201 : 200, notification);
}

/**
 * `GET /etapi/notifications`: the view, newest first, as the parameters select it. A request with
 * the `version` of the answer gets 204; with `wait`, it waits for another version first.
 */
function listNotifications(req: Request, res: Response, nowMs: number) {
    const { version, wait, ...parameters } = checkProperties(req.query, LIST_VALIDATORS);
    const filter = checkFilter(parameters);
    if (typeof version === "string" && typeof wait === "string") {
        notificationWaits.wait({
            res,
            filter,
            getReader: () => eu.openScope(res, getReader),
            version,
            waitMs: Number(wait) * 1000,
            tokenId: eu.getAccess(res).token?.etapiTokenId ?? null,
            authorization: req.headers.authorization
        }, nowMs);
        return;
    }

    const reader = getReader();
    const entries = getPort().getView({ nowMs })
        .filter((notification) => matchesNotificationFilter(notification, filter)
            && canReadNotification(notification.notificationId, reader))
        .map(toListEntry);
    const current = getListVersion(entries);
    if (version === current) {
        sendUnchanged(res);
    } else {
        sendList(res, entries, current);
    }
}

/** `PATCH /etapi/notifications`: marks the selection as seen or read. */
function markNotifications(req: Request, res: Response) {
    const producer = getProducer(res);
    const filter = getSelection(req);
    const { state } = checkProperties(req.body, MARK_VALIDATORS);
    if (state === undefined) {
        throw new eu.EtapiError(400, "PROPERTY_VALIDATION_ERROR",
            "Validation failed on property 'state': mandatory, but not set.");
    }

    const marked = getPort()
        .markMatching(filter, state as NotificationMarkState, getReach(res, producer));
    res.json({ marked });
}

/** `DELETE /etapi/notifications`: dismisses the standard notifications of the selection. */
function clearNotifications(req: Request, res: Response) {
    const producer = getProducer(res);
    const filter = getSelection(req);
    res.json(getPort().dismissMatching(filter, getReach(res, producer)));
}

/** `GET /etapi/notifications/:id`: the current generation of the ID. */
function getNotification(req: Request<{ id: string }>, res: Response, nowMs: number) {
    sendNotification(res, 200, getCurrent(req.params.id, nowMs));
}

/**
 * `PATCH /etapi/notifications/:id`: an update of the text, the progress or the buttons, a mark,
 * or both.
 */
function patchNotification(req: Request<{ id: string }>, res: Response, nowMs: number) {
    const producer = getProducer(res);
    const { state, ...patch } = checkProperties(req.body, PATCH_VALIDATORS);
    const isUpdate = Object.keys(patch).length > 0;
    const current = findReached(req.params.id, res, producer, { isUpdate, nowMs });
    if (!current) {
        throw new NotificationError("not-found");
    }

    let notification = isUpdate
        ? notifications.getNotificationService()
            .update(current.id, patch, producer, undefined, { isPublicOnly: true, nowMs })
        : current;
    if (state !== undefined) {
        const ref = { id: notification.id, raisedAt: notification.raisedAt };
        getPort().setState([ ref ], state as NotificationMarkState);
        notification = getCurrent(notification.id, nowMs);
    }
    sendNotification(res, 200, notification);
}

/** `DELETE /etapi/notifications/:id`: dismisses the current generation, a persistent one too. */
function dismissNotification(req: Request<{ id: string }>, res: Response, nowMs: number) {
    const producer = getProducer(res);
    const current = findReached(req.params.id, res, producer, { isUpdate: false, nowMs });
    if (current) {
        getPort().dismiss([ { id: current.id, raisedAt: current.raisedAt } ], "force");
    }
    res.sendStatus(204);
}

/** `GET /etapi/notifications/:id/reminder`: the reminder of a card, as an answer needs it. */
function getReminder(req: Request<{ id: string }>, res: Response, nowMs: number) {
    const card = isReminderCardId(req.params.id) ? readCard(req.params.id, { nowMs }) : null;
    if (!card) {
        throw new eu.EtapiError(404, "REMINDER_NOT_FOUND", REMINDER_NOT_FOUND);
    }
    res.set("Cache-Control", "no-store").json(card);
}

/** `POST /etapi/notifications/:id/snooze`: snoozes the card that `raisedAt` names. */
function snoozeReminder(req: Request<{ id: string }>, res: Response, nowMs: number) {
    const { ref, body } = readAnswerRef(req, res, SNOOZE_VALIDATORS);
    const duration = body.duration as string | undefined;
    sendAnswer(res, snoozeCard(ref, { duration }, { nowMs, source: "program" }));
}

/**
 * `POST /etapi/notifications/:id/dismiss`: dismisses the card that `raisedAt` names, and with
 * `start` moves its reminder to that date.
 */
function dismissReminder(req: Request<{ id: string }>, res: Response, nowMs: number) {
    const { ref, body } = readAnswerRef(req, res, DISMISS_VALIDATORS);
    const start = body.start as string | undefined;
    sendAnswer(res, dismissCard(ref, { start }, { nowMs, source: "program" }));
}

/** `PUT /etapi/transient-notifications/:id`: shows a transient notification, or replaces it. */
function showTransientNotification(req: Request<{ id: string }>, res: Response) {
    const producer = getProducer(res);
    const input = checkProperties(req.body, TRANSIENT_VALIDATORS);
    notifications.getNotificationService()
        .putTransient(req.params.id, input, producer, getOwnerToken(producer));
    res.sendStatus(204);
}

/** `DELETE /etapi/transient-notifications/:id`: ends a transient notification. */
function endTransientNotification(req: Request<{ id: string }>, res: Response) {
    const producer = getProducer(res);
    notifications.getNotificationService()
        .dismissTransient(req.params.id, getOwnerToken(producer));
    res.sendStatus(204);
}

/**
 * Registers a route behind its flag. The route needs an initialized database and, for a write of
 * stored notifications, one that is not read-only. The handler receives `nowMs`, the time of the
 * request, and passes it to every call of the service.
 */
function notificationRoute<P extends ParamsDictionary>(
    router: Router,
    method: "get" | "post" | "put" | "patch" | "delete",
    path: string,
    options: NotificationRouteOptions,
    handler: NotificationHandler<P>
) {
    eu.route<P>(router, method, path, (req, res) => {
        try {
            if (!sqlInit.isDbInitialized()) {
                throw new NotificationError("not-initialized");
            }
            if (options.isStoredWrite && config.General.readOnly) {
                throw new eu.EtapiError(409, "NOTIFICATION_READ_ONLY", "The database of the "
                    + "server is read-only, so notifications can be read but not changed.");
            }
            runAsPrimaryAdmin(() => handler(req, res, Date.now()));
        } catch (e) {
            throw toEtapiError(e);
        }
    }, { permission: options.permission });
}

/**
 * Converts an error of a route to the one that ETAPI returns. A refusal of the service gets the
 * status of `refuse()`, 429 for a budget, and a fixed message. Any other error is logged by its
 * stack frames and becomes an error with the message `internal`.
 */
function toEtapiError(e: unknown): Error {
    if (e instanceof eu.EtapiError) {
        return e;
    }
    const refusal = e instanceof ReminderAnswerError ? REMINDER_REFUSALS[e.code] : undefined;
    if (refusal) {
        return new eu.EtapiError(...refusal);
    }
    if (e instanceof NotificationError) {
        const message = REFUSAL_MESSAGES[e.code];
        if (message !== undefined) {
            const status = e.code === "budget" || e.code === "daily-budget"
                ? 429
                : refuse(e.code)[0];
            const code = `NOTIFICATION_${e.code.toUpperCase().replace(/-/g, "_")}`;
            return new eu.EtapiError(status, code, message);
        }
    }
    logRouteFailure(e);
    return new Error("internal");
}

/**
 * The producer of a write: the token of the request, or `etapi` for a request without a token.
 *
 * @throws EtapiError `PERMISSION_DENIED` for a token whose ID cannot name a producer.
 */
function getProducer(res: Response): EtapiProducer {
    const { token } = eu.getAccess(res);
    if (!token) {
        return { kind: "etapi" };
    }
    if (!isEtapiTokenId(token.etapiTokenId)) {
        throw eu.createPermissionError();
    }
    return { kind: "etapi", tokenId: token.etapiTokenId };
}

/**
 * The owner token of the transient notifications of a producer: an HMAC of its token ID, which a
 * page cannot compute. The requests without a token share one.
 */
function getOwnerToken(producer: EtapiProducer) {
    return createHmac("sha256", OWNER_TOKEN_KEY).update(producer.tokenId ?? "").digest("hex")
        .substring(0, OWNER_TOKEN_LENGTH);
}

/**
 * The current generation of an ID that a write reaches. A notification of Trilium itself is never
 * reached. A token without the read flag reaches only what it raised, and an update of the text
 * reaches only what the token raised.
 *
 * @returns `null` for an ID without a notification that the token reaches.
 * @throws NotificationError `reserved-name` for a notification of Trilium itself, and `not-owner`
 *         for an update of another producer's notification.
 */
function findReached(
    id: string,
    res: Response,
    producer: NotificationProducer,
    { isUpdate, nowMs }: { isUpdate: boolean; nowMs: number }
): TriliumNotification | null {
    if (isReservedName(id)) {
        throw new NotificationError("reserved-name");
    }
    const notification = readNotification(id, nowMs);
    if (!notification) {
        return null;
    }
    if (isBuiltInNotificationProducer(notification.producer)) {
        throw new NotificationError("reserved-name");
    }

    const isOwn = notification.producer === getProducerName(producer);
    if (!isOwn && !canRead(res)) {
        return null;
    }
    if (!isOwn && isUpdate) {
        throw new NotificationError("not-owner");
    }
    return notification;
}

/**
 * The generation that an answer names, and the checked body. A token without the read flag
 * reaches no card, since a card is never a token's own.
 *
 * @throws EtapiError `REMINDER_NOT_FOUND` for an ID that is no card's or that the token does not
 *         reach, before anything is read, and a validation error for the body.
 */
function readAnswerRef(req: Request<{ id: string }>, res: Response, validators: ValidatorMap) {
    if (!canRead(res) || !isReminderCardId(req.params.id)) {
        throw new eu.EtapiError(404, "REMINDER_NOT_FOUND", REMINDER_NOT_FOUND);
    }
    const body = checkProperties(req.body, validators);
    if (typeof body.raisedAt !== "string") {
        throw new eu.EtapiError(400, "PROPERTY_VALIDATION_ERROR",
            "Validation failed on property 'raisedAt': mandatory, but not set.");
    }
    return { ref: toCardRef(req.params.id, body.raisedAt), body };
}

/** Sends the result of an answer; refuses `not-found` and `not-waiting` with their codes. */
function sendAnswer(res: Response, outcome: AnswerOutcome) {
    if (outcome.outcome === "not-found") {
        throw new eu.EtapiError(404, "REMINDER_NOT_FOUND", REMINDER_NOT_FOUND);
    }
    if (outcome.outcome === "not-waiting") {
        throw new eu.EtapiError(409, "REMINDER_NOT_WAITING", REMINDER_NOT_WAITING);
    }
    res.set("Cache-Control", "no-store").status(200).json(outcome.result);
}

/**
 * Refuses a raise by a token without the read flag when another producer raised the current
 * generation of the ID: a raise replaces that generation.
 */
function checkRaiseOwner(id: unknown, producer: NotificationProducer, nowMs: number) {
    // `create()` makes an ID where none is given, and refuses a reserved one.
    if (typeof id !== "string" || isReservedName(id)) {
        return;
    }
    const current = readNotification(id, nowMs);
    if (current && current.producer !== getProducerName(producer)) {
        throw new NotificationError("not-owner");
    }
}

/**
 * The filter of a request for many. A request names at least one field, or `all=true`, so that a
 * `DELETE` to a path whose ID is missing clears nothing.
 *
 * @throws EtapiError `NOTIFICATION_SELECTION_REQUIRED` for a request that selects nothing.
 */
function getSelection(req: Request) {
    const { all, ...filter } = checkProperties(req.query, SELECTION_VALIDATORS);
    if (Object.keys(filter).length === 0 && all !== "true") {
        throw new eu.EtapiError(400, "NOTIFICATION_SELECTION_REQUIRED", "The request selects no "
            + "notifications: give tag, category or state, or all=true.");
    }
    return filter;
}

/**
 * What a request for many reaches: never a notification of Trilium itself, and for a token without
 * the read flag only what the token raised.
 */
function getReach(res: Response, producer: NotificationProducer): NotificationReach {
    return canRead(res)
        ? { isBuiltInKept: true }
        : { isBuiltInKept: true, producer: getProducerName(producer) };
}

/** The current generation of an ID. @throws NotificationError `not-found` for none. */
function getCurrent(id: string, nowMs: number) {
    const notification = readNotification(id, nowMs);
    if (!notification) {
        throw new NotificationError("not-found");
    }
    return notification;
}

/** The current generation of an ID at the moment of the request, without its private text. */
function readNotification(id: string, nowMs: number) {
    return getPort().find(id, { nowMs });
}

/** The port of `trilium:etapi`, which `register()` connects before any route can run. */
function getPort(): BackendNotificationPort {
    /* v8 ignore next -- the routes exist only after register() connected the channel */
    if (!etapiPort) {
        throw new Error("The ETAPI notification channel is not connected.");
    }
    return etapiPort;
}

/** Whether the token of the request has the read flag. */
function canRead(res: Response) {
    return eu.getAccess(res).permissions.has("notifications:read");
}

/** Answers with a notification, or with the status alone to a token without the read flag. */
function sendNotification(res: Response, status: number, notification: TriliumNotification) {
    res.set("Cache-Control", "no-store").status(status);
    if (canRead(res)) {
        res.json(mappers.mapNotificationToPojo(notification));
    } else {
        res.end();
    }
}

/**
 * The refusal of a waiting request whose token was deleted or lost the read flag, or `null` while
 * it can read the list.
 */
function checkReadAccess(authorization: string | undefined) {
    const access = eu.resolveAccess(authorization);
    if (!access) {
        return new eu.EtapiError(401, "NOT_AUTHENTICATED", "Not authenticated");
    }
    return access.permissions.has(READ.permission) ? null : eu.createPermissionError();
}

/**
 * The properties of a JSON body or of a query, each checked by its validators.
 *
 * @throws NotificationError `invalid-input` for a body that is no JSON object.
 */
function checkProperties(source: unknown, validators: ValidatorMap): Record<string, unknown> {
    if (typeof source !== "object" || source === null || Array.isArray(source)) {
        throw new NotificationError("invalid-input");
    }
    const checked: Record<string, unknown> = {};
    eu.validateAndPatch(checked, source, validators);
    return checked;
}

/**
 * The validators of the properties that a route takes: `v.notNull` and the check of the field in
 * core, then the validator of the module where one is given. The map has no prototype, so that
 * `validateAndPatch()` finds the listed names alone.
 */
function toValidatorMap<T extends string>(
    checks: Record<T, FieldCheck>,
    names: readonly T[],
    moduleValidators: Record<string, ValidatorFunc>
): ValidatorMap {
    const map: ValidatorMap = Object.create(null);
    for (const name of names) {
        const check = checks[name];
        map[name] = [ v.notNull, (value) => (check(value) ? undefined : WRONG_VALUE) ];
    }
    for (const [ name, validator ] of Object.entries(moduleValidators)) {
        map[name] = [ ...(map[name] ?? [ v.notNull ]), validator ];
    }
    return map;
}

/** Validates `noteId`: the note must exist on this instance. */
function checkNoteExists(noteId: unknown) {
    return typeof noteId === "string" && becca.getNote(noteId) ? undefined : UNKNOWN_NOTE;
}

/** Validates `link`: the note of the link must exist on this instance. */
function checkLinkNoteExists(link: unknown) {
    const noteId = getLinkNoteId(String(link));
    return noteId !== null && becca.getNote(noteId) ? undefined : UNKNOWN_NOTE;
}

/** `state` of an update: a mark, which is never taken back. */
function checkMarkState(state: unknown) {
    return state === "seen" || state === "read" ? undefined : "is neither seen nor read";
}

/** `all` of a request for many: `true` selects every notification. */
function checkAll(all: unknown) {
    return all === "true" || all === "false" ? undefined : "is neither true nor false";
}

/** `version` of the list: the version of an earlier answer, or an empty text for none. */
function checkVersion(version: unknown) {
    return typeof version === "string" ? undefined : WRONG_VALUE;
}

/** `duration` of a Snooze: the grammar of `#reminder:snooze`, from 1 minute to 366 days. */
function checkDuration(duration: unknown) {
    return typeof duration === "string" && parseReminderDuration(duration, "snooze")
        ? undefined
        : "is not a duration from 1m to 366d, such as 10m, 1h30m or 2d";
}

/** `start` of a Dismiss: a date with an optional time, as the start of a shorthand. */
function checkStart(start: unknown) {
    return typeof start === "string" && parseReminderStart(start)
        ? undefined
        : "is not a date, YYYY-MM-DD, with an optional time, HH:mm";
}

/** `wait` of the list: whole seconds, from 1 to 60. */
function checkWait(wait: unknown) {
    const isSeconds = typeof wait === "string" && /^\d+$/.test(wait)
        && Number(wait) >= 1 && Number(wait) <= 60;
    return isSeconds ? undefined : "is not a whole number of seconds from 1 to 60";
}

export default {
    register
};
