/**
 * @module
 *
 * The routes of reminders (design 6.4, 7.5): the client's adapters over the answers of
 * `answers.ts`, and over the methods of `api.ts` that frontend scripts call. The body of a refusal
 * is its code alone, as for the notification routes. Every route that answers a card refuses on a
 * database that has not opened, and on one set read-only, where an answer would look done and be
 * lost at the next start.
 */
import type {
    ReminderApiErrorBody,
    ReminderApiErrorCode,
    ReminderErrorBody,
    ReminderErrorCode,
    ReminderInfo,
    ReminderListPage,
    ReminderMarkResponse,
    ReminderNoteAnswer,
    ReminderPromptInfo,
    ReminderRemoveResponse,
    ReminderStatuses
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { getReminderClass } from "@triliumnext/commons/src/lib/reminders/classes.js";

import type { Request } from "../../http_interface";
import config from "../../services/config.js";
import { formatUtcDateTime } from "../../services/notifications/model.js";
import {
    createReminder,
    findReminders,
    listReminders,
    removeReminder,
    ReminderApiError
} from "../../services/reminders/api.js";
import {
    type CardRef,
    dismissCard,
    isReminderCardId,
    markCard,
    readCardPrompt,
    readNoteAnswers,
    readReminderStatuses,
    ReminderAnswerError,
    snoozeCard,
    toCardRef,
    undoMark
} from "../../services/reminders/answers.js";
import { getReminderService } from "../../services/reminders/index.js";
import { queryReminderList } from "../../services/reminders/list.js";
import sqlInit from "../../services/sql_init.js";
import { logRouteFailure } from "./notifications.js";

/** The status of each refusal. Every other code is a malformed request, with status 400. */
const STATUS_OF_CODE: Partial<Record<ReminderErrorCode, number>> = {
    "not-initialized": 409,
    "read-only": 409,
    "stale": 409,
    "no-reschedule": 409,
    "budget": 429
};

/** The status of each refusal of a method. Every other code is a status 400. */
const STATUS_OF_API_CODE: Partial<Record<ReminderApiErrorCode, number>> = {
    "note-not-found": 404,
    "not-initialized": 409,
    "read-only": 409,
    "shared-labels": 409,
    "calendar-labels": 409
};

/**
 * What the prompts of a card need, from the view of the card that the bell shows. `mark` only
 * with the `raisedAt` of the pressed generation in the query.
 */
function getPrompt(req: Request<{ id: string }, { raisedAt?: string }>) {
    return answer((): ReminderPromptInfo => {
        const { id } = req.params;
        if (!isReminderCardId(id)) {
            throw new ReminderAnswerError("invalid-input");
        }
        const { raisedAt } = req.query;
        const raisedAtMs = raisedAt === undefined ? undefined : toCardRef(id, raisedAt).raisedAtMs;
        return readCardPrompt(id, { raisedAtMs });
    });
}

/**
 * `{ id, raisedAt, duration }`. A card whose occurrence counts no more takes no snooze, since it
 * would not return, and is `stale`.
 */
function snooze(req: Request) {
    return answer(() => {
        const ref = readCardRef(req.body);
        const { duration } = req.body as { duration?: unknown };
        if (typeof duration !== "string") {
            throw new ReminderAnswerError("invalid-input");
        }
        const outcome = snoozeCard(ref, { duration }, { source: "user" });
        if (outcome.outcome === "not-waiting" && outcome.isRetired) {
            throw new ReminderAnswerError("stale");
        }
        return undefined;
    });
}

/**
 * `{ id, raisedAt, start?, end? }`. With `start`, a card that no longer waits is `stale`: its
 * reminder keeps its dates.
 */
function dismiss(req: Request) {
    return answer(() => {
        const ref = readCardRef(req.body);
        const { start, end } = req.body as { start?: unknown; end?: unknown };
        if (!(start === undefined || typeof start === "string")
            || !(end === undefined || typeof end === "string")) {
            throw new ReminderAnswerError("invalid-input");
        }
        const { outcome } = dismissCard(ref, { start, end }, { source: "user" });
        if (start !== undefined && outcome !== "answered") {
            throw new ReminderAnswerError("stale");
        }
        return undefined;
    });
}

/** `ReminderMarkRequest`: a state of the task from the card of its own due date. */
function mark(req: Request) {
    return answer((): ReminderMarkResponse => markCard(req.body));
}

/** `ReminderMarkUndoRequest`: the `undo` of the answer of `mark()`. */
function undo(req: Request) {
    return answer(() => undoMark(req.body));
}

/**
 * Sends the summary of the reminders that wait unannounced to every window, which a window asks
 * for once its list has loaded and after a reconnect. Answers nothing, also where no service runs.
 */
function summary() {
    getReminderService()?.requestSummary();
    return undefined;
}

/** `{ noteId, reminder }`: `createReminder()` of a frontend script. */
function create(req: Request) {
    return runMethod((): ReminderInfo => {
        const { noteId, reminder } = (req.body ?? {}) as { noteId?: unknown; reminder?: unknown };
        return createReminder(noteId, reminder);
    });
}

/** `{ range, params }`: `searchForReminders()` of a frontend script. */
function search(req: Request) {
    return runMethod((): ReminderInfo[] => {
        const { range, params } = (req.body ?? {}) as { range?: unknown; params?: unknown };
        return findReminders(range, params);
    });
}

/** `getReminders()` of a frontend script. */
function getNoteReminders(req: Request<{ noteId: string }>) {
    return runMethod((): ReminderInfo[] => listReminders(req.params.noteId));
}

/** The answers that count now for the notifications of the note's reminders. */
function getNoteAnswers(req: Request<{ noteId: string }>) {
    return runMethod((): ReminderNoteAnswer[] => readNoteAnswers(req.params.noteId));
}

/**
 * `ReminderRemoveRequest`: `removeReminder()` of a frontend script, and the deletion of a reminder
 * in the reminders dialog and the list, which pass `isUnscheduledIncluded`, and the list its
 * `expectedLabels`.
 */
function remove(req: Request) {
    return runMethod((): ReminderRemoveResponse => {
        const { definition, isUnscheduledIncluded, expectedLabels } = (req.body ?? {}) as {
            definition?: unknown; isUnscheduledIncluded?: unknown; expectedLabels?: unknown;
        };
        return { isRemoved: removeReminder(definition, isUnscheduledIncluded, expectedLabels) };
    });
}

/** `ReminderListRequest`: a page of the list of reminders. It only reads. */
function list(req: Request) {
    return runAsyncMethod((): Promise<ReminderListPage> => queryReminderList(req.body));
}

/** `{ noteIds }`: the status of each note's reminders, for the reminder icon of the tree. */
function getStatuses(req: Request) {
    return runMethod((): ReminderStatuses => {
        const { noteIds } = (req.body ?? {}) as { noteIds?: unknown };
        if (!Array.isArray(noteIds) || !noteIds.every((noteId) => typeof noteId === "string")) {
            throw new ReminderApiError("invalid-input");
        }
        const statuses: ReminderStatuses = {};
        for (const [ noteId, reminder ] of readReminderStatuses(noteIds)) {
            const { reminderClass, status, timeMs, untilMs } = reminder;
            statuses[noteId] = {
                ...(getReminderClass(reminderClass).isDefault ? {} : { class: reminderClass }),
                status,
                time: formatUtcDateTime(timeMs),
                ...(untilMs === null ? {} : { until: formatUtcDateTime(untilMs) })
            };
        }
        return statuses;
    });
}

/**
 * Runs a method on an opened database. The methods that write refuse a read-only database
 * themselves. `internal`, and another error than a refusal, is logged and thrown again without
 * its message, so that the transaction of the route rolls back.
 */
function runMethod<T>(run: () => T): T | [ number, ReminderApiErrorBody ] {
    if (!sqlInit.isDbInitialized()) {
        return [ 409, { code: "not-initialized" } ];
    }

    try {
        return run();
    } catch (e) {
        if (e instanceof ReminderApiError && e.code !== "internal") {
            return [ STATUS_OF_API_CODE[e.code] ?? 400, { code: e.code } ];
        }
        logRouteFailure(e);
        throw new Error("internal");
    }
}

/**
 * `runMethod()` for a method that waits: the refusal of its promise maps to its code, and another
 * error is logged by its stack frames and thrown again without its message.
 */
async function runAsyncMethod<T>(
    run: () => Promise<T>
): Promise<T | [ number, ReminderApiErrorBody ]> {
    if (!sqlInit.isDbInitialized()) {
        return [ 409, { code: "not-initialized" } ];
    }

    try {
        return await run();
    } catch (e) {
        if (e instanceof ReminderApiError && e.code !== "internal") {
            return [ STATUS_OF_API_CODE[e.code] ?? 400, { code: e.code } ];
        }
        logRouteFailure(e);
        throw new Error("internal");
    }
}

/** The generation that a body names; `invalid-input` for a body of another form. */
function readCardRef(body: unknown): CardRef {
    const { id, raisedAt } = (body ?? {}) as { id?: unknown; raisedAt?: unknown };
    if (typeof id !== "string" || !isReminderCardId(id) || typeof raisedAt !== "string") {
        throw new ReminderAnswerError("invalid-input");
    }
    return toCardRef(id, raisedAt);
}

/**
 * Runs a route on an opened database that can be written. Another error than a refusal is logged
 * by its stack frames and thrown again without its message, so that the transaction of the route
 * rolls back.
 */
function answer<T>(run: () => T): T | [ number, ReminderErrorBody ] {
    if (!sqlInit.isDbInitialized()) {
        return refuse("not-initialized");
    }
    if (config.General.readOnly) {
        return refuse("read-only");
    }

    try {
        return run();
    } catch (e) {
        if (e instanceof ReminderAnswerError) {
            return refuse(e.code);
        }
        logRouteFailure(e);
        throw new Error("internal");
    }
}

function refuse(code: ReminderErrorCode): [ number, ReminderErrorBody ] {
    return [ STATUS_OF_CODE[code] ?? 400, { code } ];
}

export default {
    getPrompt,
    snooze,
    dismiss,
    mark,
    undoMark: undo,
    summary,
    create,
    search,
    getNoteReminders,
    getNoteAnswers,
    remove,
    list,
    getStatuses
};
