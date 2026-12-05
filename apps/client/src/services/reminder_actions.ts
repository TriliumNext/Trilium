/**
 * @module
 *
 * The actions of reminder cards (design 6.4). Snooze asks for a delay, and Dismiss asks for a new
 * date when the reminder wants one. Each answer goes to a reminder route, and the backend demotes
 * the card. `app_startup.ts` loads this module at the first press.
 */
import type { NotificationActionContext } from "@triliumnext/commons";
import type {
    ReminderCardRef, ReminderDismissResponse, ReminderErrorCode, ReminderPromptInfo,
    ReminderReference
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { parseReminderStart } from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import dialog from "./dialog.js";
import { t } from "./i18n.js";
import { openNotification } from "./notification_display.js";
import server from "./server.js";
import toast from "./toast.js";

const SILENT_REFUSALS = { silentBadRequest: true, silentNotFound: true, silentConflict: true };

/** The message of each refusal of a reminder route. */
const REFUSAL_MESSAGES: Record<ReminderErrorCode, string> = {
    "invalid-input": "reminders.answer_failed",
    "not-initialized": "reminders.not_ready",
    "read-only": "reminders.read_only",
    stale: "reminders.changed_elsewhere",
    "date-passed": "reminders.date_passed",
    "date-unwritable": "reminders.date_unwritable",
    "no-reschedule": "reminders.answer_failed",
    budget: "reminders.answer_failed",
    internal: "reminders.answer_failed"
};

/** A refusal of a reminder route, and whether the server client showed it already. */
class ReminderRequestError extends Error {

    constructor(readonly code: ReminderErrorCode, readonly isReported = false) {
        super(code);
        this.name = "ReminderRequestError";
    }

}

/**
 * Runs a press on a reminder card. A click on the card opens its note and marks it read, and
 * answers nothing (R22).
 */
export async function handleReminderAction({ action, notification }: NotificationActionContext) {
    if (action === null) {
        await openNotification(notification);
        return;
    }
    if (notification.type === "transient") {
        return;
    }

    const card = { id: notification.id, raisedAt: notification.raisedAt };
    try {
        if (action.id === "snooze") {
            await snooze(card);
        } else if (action.id === "dismiss") {
            await dismiss(card);
        }
    } catch (e) {
        if (!(e instanceof ReminderRequestError)) {
            throw e;
        }
        if (!e.isReported) {
            toast.showError(t(REFUSAL_MESSAGES[e.code]));
        }
    }
}

/** Asks for a delay, the reminder's own first, and snoozes the card for it. */
async function snooze(card: ReminderCardRef) {
    let duration = (await getPromptInfo(card.id)).snooze;
    for (;;) {
        const answer = await dialog.prompt({
            title: t("reminders.snooze_title"),
            message: t("reminders.snooze_message"),
            defaultValue: duration
        });
        if (answer === null) {
            return;
        }
        if (parseReminderDuration(answer, "snooze")) {
            await post("reminders/snooze", { ...card, duration: answer.trim() });
            return;
        }
        toast.showError(t("notification_settings.reminder_default_snooze_invalid"));
        duration = answer;
    }
}

/**
 * Dismisses the card, then asks for a new date when the reminder wants one. Closing the prompt
 * leaves the reminder dismissed.
 */
async function dismiss(card: ReminderCardRef) {
    const response = await post<ReminderDismissResponse | undefined>("reminders/dismiss", card);
    const reschedule = response?.reschedule;
    if (!reschedule) {
        return;
    }

    let start = reschedule.start;
    for (;;) {
        const answer = await dialog.prompt({
            title: t("reminders.reschedule_title"),
            message: t(reschedule.isEntryDate
                ? "reminders.reschedule_entry_message"
                : "reminders.reschedule_message"),
            defaultValue: start
        });
        if (answer === null) {
            return;
        }
        if (!parseReminderStart(answer)) {
            toast.showError(t("reminders.start_invalid"));
        } else if (await sendStart(reschedule.reference, answer.trim())) {
            return;
        }
        start = answer;
    }
}

/**
 * Sends a new start. Returns `false` for a start that has passed or that the reminder cannot take,
 * after saying so.
 */
async function sendStart(reference: ReminderReference, start: string) {
    try {
        await post("reminders/reschedule", { reference, start });
        return true;
    } catch (e) {
        if (!(e instanceof ReminderRequestError
            && (e.code === "date-passed" || e.code === "date-unwritable"))) {
            throw e;
        }
        toast.showError(t(REFUSAL_MESSAGES[e.code]));
        return false;
    }
}

async function getPromptInfo(id: string) {
    try {
        return await server.get<ReminderPromptInfo>(
            `reminders/notification/${encodeURIComponent(id)}`, undefined, undefined,
            SILENT_REFUSALS);
    } catch (e) {
        const code = getErrorCode(e);
        // `server.get()` shows an answer that is no refusal, such as a failure of the server.
        throw new ReminderRequestError(code, code === "internal");
    }
}

async function post<T = void>(url: string, body: object) {
    try {
        return await server.postWithSilentErrors<T>(url, body);
    } catch (e) {
        throw new ReminderRequestError(getErrorCode(e));
    }
}

/** The code of a refusal, from the body that a request rejected with. */
function getErrorCode(error: unknown): ReminderErrorCode {
    let body: unknown = error;
    if (typeof error === "string") {
        try {
            body = JSON.parse(error);
        } catch {
            return "internal";
        }
    }

    const code = (body as { code?: unknown } | null | undefined)?.code;
    return typeof code === "string" && Object.hasOwn(REFUSAL_MESSAGES, code)
        ? code as ReminderErrorCode
        : "internal";
}
