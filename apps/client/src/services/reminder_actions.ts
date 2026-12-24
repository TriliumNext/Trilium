/**
 * @module
 *
 * The actions of reminder cards (design 6.4). Snooze offers delays in an item picker, beside the
 * button of a card in the notification panel or else in the dialog, and any other in the snooze
 * dialog. Dismiss of a reminder that wants new dates opens the reschedule dialog, whose Save sends
 * the Dismiss. Each answer goes to a reminder route, and the backend demotes the card.
 * `app_startup.ts` loads this module at the first press.
 */
import type { NotificationActionContext } from "@triliumnext/commons";
import type {
    ReminderCardRef, ReminderErrorCode, ReminderPromptInfo
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { DEFAULT_REMINDER_CLASS } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { readRefusalCode } from "@triliumnext/commons/src/lib/utils.js";

import appContext from "../components/app_context.js";
import type { PickerItem } from "../widgets/dialogs/item_picker.js";
import type { RescheduleDates } from "../widgets/dialogs/reminders/reminder_items.js";
import { t } from "./i18n.js";
import { pickItemForAction } from "./notification_presses.js";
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

/** The key of the snooze picker's item that asks for a delay of the user's own. */
const CUSTOM_KEY = "custom";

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
export async function handleReminderAction({
    action, notification, actionButton
}: NotificationActionContext) {
    if (action === null || notification.type === "transient") {
        return;
    }
    if (action.id === "snooze" || action.id === "dismiss") {
        const card = { id: notification.id, raisedAt: notification.raisedAt };
        await answerReminderCard(card, action.id, actionButton);
    }
}

/**
 * Answers a reminder card as its buttons do. Snooze offers its delays in an item picker below
 * `anchor`, when `hostItemPickers()` registered it, or else in the dialog. A refusal becomes a
 * toast.
 */
export async function answerReminderCard(
    card: ReminderCardRef, answer: "snooze" | "dismiss", anchor?: HTMLElement
) {
    try {
        if (answer === "snooze") {
            await snooze(card, anchor);
        } else {
            await dismiss(card);
        }
    } catch (e) {
        if (!(e instanceof ReminderRequestError)) {
            throw e;
        }
        if (!e.isReported) {
            // The text of `stale` is about a new date, which a snooze has none of.
            const message = answer === "snooze" && e.code === "stale"
                ? "reminders.snooze_refused"
                : REFUSAL_MESSAGES[e.code];
            toast.showError(t(message));
        }
    }
}

/** Asks for a delay in an item picker for the pressed button, and snoozes the card for it. */
async function snooze(card: ReminderCardRef, actionButton: HTMLElement | undefined) {
    const choice = await pickItemForAction(actionButton, {
        title: t("reminders.snooze_title"),
        items: getSnoozeChoices(),
        isSearchable: false
    });
    if (!choice) {
        return;
    }

    const duration = choice.key === CUSTOM_KEY ? await askForDelay(card.id) : choice.key;
    if (duration !== null) {
        await post("reminders/snooze", { ...card, duration });
    }
}

/**
 * Asks for any delay in the snooze dialog, which starts from the reminder's own. Returns `null`
 * when the dialog is closed.
 */
async function askForDelay(id: string) {
    const { snooze } = await getPromptInfo(id);
    return new Promise<string | null>((resolve) => appContext.triggerCommand(
        "showSnoozeReminderDialog", { duration: snooze, callback: resolve }));
}

/** The delays of the snooze picker, each keyed by the duration that it sends, then Custom. */
function getSnoozeChoices(): PickerItem[] {
    const clock = "bx bx-time";
    const calendar = "bx bx-calendar";
    return [
        { key: "5m", caption: t("time_interval.minutes", { count: 5 }), icon: clock },
        { key: "10m", caption: t("time_interval.minutes", { count: 10 }), icon: clock },
        { key: "15m", caption: t("time_interval.minutes", { count: 15 }), icon: clock },
        { key: "30m", caption: t("time_interval.minutes", { count: 30 }), icon: clock },
        { key: "1h", caption: t("time_interval.hours", { count: 1 }), icon: clock },
        { key: "2h", caption: t("time_interval.hours", { count: 2 }), icon: clock },
        { key: "4h", caption: t("time_interval.hours", { count: 4 }), icon: clock },
        // `getSnoozeEnd()` adds days on the wall clock, so these end at the same time of day.
        { key: "1d", caption: t("reminders.snooze_tomorrow"), icon: calendar },
        { key: "7d", caption: t("reminders.snooze_next_week"), icon: calendar },
        { key: CUSTOM_KEY, caption: t("reminders.custom"), icon: "bx bx-customize" }
    ];
}

/**
 * Dismisses the card. For a reminder that wants new dates, the reschedule dialog sends the Dismiss
 * at Save, and closing the dialog leaves the card unanswered.
 */
async function dismiss(card: ReminderCardRef) {
    const {
        class: reminderClass, asksForReschedule, start, end, isEntryDate
    } = await getPromptInfo(card.id);
    if (!asksForReschedule || start === undefined) {
        await post("reminders/dismiss", card);
        return;
    }

    await new Promise<void>((resolve) => appContext.triggerCommand("showRescheduleReminderDialog", {
        reminderClass: reminderClass ?? DEFAULT_REMINDER_CLASS.name,
        start,
        end,
        isEntryDate,
        onSave: (dates) => sendDismiss(card, dates),
        onClosed: resolve
    }));
}

/**
 * Dismisses the card, with new dates for its reminder unless they are `null`, and returns whether
 * the dialog can close: not after dates that have passed or that the reminder cannot take. Shows a
 * toast for a refusal.
 */
async function sendDismiss(card: ReminderCardRef, dates: RescheduleDates | null) {
    try {
        await server.postWithSilentErrors("reminders/dismiss", { ...card, ...dates });
        return true;
    } catch (e) {
        const code = getErrorCode(e);
        toast.showError(t(REFUSAL_MESSAGES[code]));
        return code !== "date-passed" && code !== "date-unwritable";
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
