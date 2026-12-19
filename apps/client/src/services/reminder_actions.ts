/**
 * @module
 *
 * The actions of reminder cards (design 6.4). Snooze asks for a delay, and Dismiss opens the
 * reschedule dialog when the reminder wants new dates. Each answer goes to a reminder route, and
 * the backend demotes the card. `app_startup.ts` loads this module at the first press.
 */
import type { NotificationActionContext } from "@triliumnext/commons";
import type {
    ReminderCardRef, ReminderDismissResponse, ReminderErrorCode, ReminderPromptInfo,
    ReminderReference
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { readRefusalCode } from "@triliumnext/commons/src/lib/utils.js";

import appContext from "../components/app_context.js";
import type { RescheduleDates } from "../widgets/dialogs/reminders/reschedule_dialog.js";
import dialog from "./dialog.js";
import { t } from "./i18n.js";
import { SILENT_REFUSALS } from "./notifications.js";
import server from "./server.js";
import toast from "./toast.js";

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
 * Runs a press on an action of a reminder card. `runPress()` opens the note of a click on the card
 * itself, which answers nothing (R22).
 */
export async function handleReminderAction({ action, notification }: NotificationActionContext) {
    if (action === null || notification.type === "transient") {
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
 * Dismisses the card, then opens the reschedule dialog when the reminder wants new dates. Closing
 * the dialog leaves the reminder dismissed.
 */
async function dismiss(card: ReminderCardRef) {
    const response = await post<ReminderDismissResponse | undefined>("reminders/dismiss", card);
    const offer = response?.reschedule;
    if (!offer) {
        return;
    }

    await new Promise<void>((resolve) => appContext.triggerCommand("showRescheduleReminderDialog", {
        start: offer.start,
        end: offer.end,
        isEntryDate: offer.isEntryDate,
        onReschedule: (dates) => sendDates(offer.reference, dates),
        onClosed: resolve
    }));
}

/**
 * Sends new dates, and returns whether the dialog can close: not after dates that have passed or
 * that the reminder cannot take. Shows a toast for a refusal.
 */
async function sendDates(reference: ReminderReference, dates: RescheduleDates) {
    try {
        await post("reminders/reschedule", { reference, ...dates });
        return true;
    } catch (e) {
        if (!(e instanceof ReminderRequestError)) {
            throw e;
        }
        toast.showError(t(REFUSAL_MESSAGES[e.code]));
        return e.code !== "date-passed" && e.code !== "date-unwritable";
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
    const codes = Object.keys(REFUSAL_MESSAGES) as ReminderErrorCode[];
    return readRefusalCode(error, codes, "internal");
}
