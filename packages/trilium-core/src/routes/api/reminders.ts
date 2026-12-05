/**
 * @module
 *
 * The routes of reminders (design 6.4, 7.5). The body of a refusal is its code alone, as for the
 * notification routes. Every route that answers a card refuses on a database that has not opened,
 * and on one set read-only, where an answer would look done and be lost at the next start.
 */
import type {
    ReminderErrorBody,
    ReminderErrorCode
} from "@triliumnext/commons/src/lib/reminders/api.js";

import type { Request } from "../../http_interface";
import config from "../../services/config.js";
import {
    dismissCard,
    getPromptInfo,
    ReminderAnswerError,
    rescheduleReminder,
    snoozeCard
} from "../../services/reminders/answers.js";
import { getReminderService } from "../../services/reminders/index.js";
import sqlInit from "../../services/sql_init.js";
import { logRouteFailure } from "./notifications.js";

/** The status of each refusal. Every other code is a malformed request, with status 400. */
const STATUS_OF_CODE: Partial<Record<ReminderErrorCode, number>> = {
    "not-initialized": 409,
    "read-only": 409,
    "stale": 409
};

/** What the prompts of a card need. */
function getPrompt(req: Request<{ id: string }>) {
    return answer(() => getPromptInfo(req.params.id));
}

/** `{ id, raisedAt, duration }`. */
function snooze(req: Request) {
    return answer(() => {
        snoozeCard(req.body);
        return undefined;
    });
}

/** `{ id, raisedAt }`. */
function dismiss(req: Request) {
    return answer(() => dismissCard(req.body));
}

/** `{ reference, start }`. */
function reschedule(req: Request) {
    return answer(() => {
        rescheduleReminder(req.body);
        return undefined;
    });
}

/**
 * Sends the summary of the reminders that wait unannounced to every window, which a window asks
 * for once its list has loaded and after a reconnect. Answers nothing, also where no service runs.
 */
function summary() {
    getReminderService()?.requestSummary();
    return undefined;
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
    reschedule,
    summary
};
