/**
 * @module
 *
 * The routes of reminders (design 6.4, 7.5): the client's adapters over the answers of
 * `answers.ts`. The body of a refusal is its code alone, as for the notification routes. Every
 * route that answers a card refuses on a database that has not opened, and on one set read-only,
 * where an answer would look done and be lost at the next start.
 */
import type {
    ReminderDismissResponse,
    ReminderErrorBody,
    ReminderErrorCode,
    ReminderPromptInfo
} from "@triliumnext/commons/src/lib/reminders/api.js";

import type { Request } from "../../http_interface";
import config from "../../services/config.js";
import {
    type CardRef,
    dismissCard,
    getDefaultSnooze,
    isReminderCardId,
    readCard,
    ReminderAnswerError,
    rescheduleReminder,
    snoozeCard,
    toCardRef
} from "../../services/reminders/answers.js";
import { getReminderService } from "../../services/reminders/index.js";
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

/** What the prompts of a card need, from the view of the card that the bell shows. */
function getPrompt(req: Request<{ id: string }>) {
    return answer((): ReminderPromptInfo => {
        if (!isReminderCardId(req.params.id)) {
            throw new ReminderAnswerError("invalid-input");
        }
        const card = readCard(req.params.id);
        return {
            snooze: card?.snooze ?? getDefaultSnooze(),
            asksForReschedule: card?.asksForReschedule ?? false,
            isEntryDate: card?.isEntryDate ?? false
        };
    });
}

/** `{ id, raisedAt, duration }`. */
function snooze(req: Request) {
    return answer(() => {
        const ref = readCardRef(req.body);
        const { duration } = req.body as { duration?: unknown };
        if (typeof duration !== "string") {
            throw new ReminderAnswerError("invalid-input");
        }
        snoozeCard(ref, { duration }, { source: "user" });
        return undefined;
    });
}

/** `{ id, raisedAt }`. */
function dismiss(req: Request) {
    return answer((): ReminderDismissResponse => {
        const { reschedule } = dismissCard(readCardRef(req.body), {}, { source: "user" });
        return reschedule ? { reschedule } : {};
    });
}

/** `{ reference, start }`, the reference as the Dismiss offered it. */
function reschedule(req: Request) {
    return answer(() => {
        const { reference, start } = (req.body ?? {}) as { reference?: unknown; start?: unknown };
        const ref = readCardRef(reference);
        const { noteId, revision } = reference as { noteId?: unknown; revision?: unknown };
        if (typeof noteId !== "string" || typeof revision !== "string"
            || typeof start !== "string") {
            throw new ReminderAnswerError("invalid-input");
        }
        rescheduleReminder({ ...ref, noteId, revision }, start, { source: "user" });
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
    reschedule,
    summary
};
