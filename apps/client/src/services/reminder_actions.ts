/**
 * @module
 *
 * The actions of reminder cards (design 6.4). Snooze offers delays in an item picker, beside the
 * button of a card in the notification panel or else in the dialog, and any other in the snooze
 * dialog. Dismiss of a reminder that wants new dates opens the reschedule dialog, whose Save sends
 * the Dismiss. _Mark as..._, on the card of a task's own due date, offers the states of the task,
 * in `reminder_mark.ts`. Each answer goes to a reminder route, and the backend demotes the card.
 * `app_startup.ts` loads this module at the first press.
 */
import type { NotificationActionContext } from "@triliumnext/commons";
import type {
    ReminderCardRef, ReminderErrorCode, ReminderPromptInfo, ReminderWaitingCard
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { DEFAULT_REMINDER_CLASS } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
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

/** The last press on _Mark as..._, until its card is answered or its picker is closed. */
let lastPress: MarkPress | null = null;

/** The card of a task's own due date, which takes a state of the task. */
export interface TaskCard extends ReminderWaitingCard {
    /** The task. */
    noteId: string;
}

export interface MarkOptions {
    /** The button that the item picker shows below, when `hostItemPickers()` registered it. */
    anchor?: HTMLElement;
    /** Called after an _Undo_, also when it was refused. */
    onUndone?(): void;
}

/** A press on _Mark as..._, which the card takes no other one beside, except while it picks. */
export interface MarkPress {
    cardId: string;
    /** Whether its picker is open. Another press can take its place, in the dialog for one. */
    isPicking: boolean;
    /** Whether no later press took its place. */
    isLast(): boolean;
}

/** A refusal of a reminder route, and whether the server client showed it already. */
export class ReminderRequestError extends Error {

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
    const { id, raisedAt, noteId, tag } = notification;
    if (action.id === "snooze" || action.id === "dismiss") {
        await answerReminderCard({ id, raisedAt }, action.id, actionButton);
    } else if (action.id === "mark") {
        const occurrence = parseReminderTag(tag ?? "")?.occurrence;
        if (noteId && occurrence) {
            await markReminderCard({ id, raisedAt, noteId, occurrence }, { anchor: actionButton });
        }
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
    // A picker of states that is still loading does not open over this answer.
    if (answer === "snooze" || lastPress?.cardId === card.id) {
        lastPress = null;
    }
    try {
        if (answer === "snooze") {
            await snooze(card, anchor);
        } else {
            await dismiss(card);
        }
    } catch (e) {
        // The text of `stale` is about a new date, which a snooze has none of.
        showRefusal(e, answer === "snooze" ? "reminders.snooze_refused" : undefined);
    }
}

/**
 * Answers the card of a task's own due date with a state of the task, which the user chooses in an
 * item picker. The picker opens after a request, and only for the last press. A refusal becomes a
 * toast. Resolves once the card is answered, its picker is closed or it takes no state.
 */
export async function markReminderCard(card: TaskCard, options: MarkOptions = {}) {
    if (lastPress?.cardId === card.id && !lastPress.isPicking) {
        return;
    }
    const press: MarkPress = {
        cardId: card.id, isPicking: false, isLast: () => lastPress === press
    };
    lastPress = press;
    try {
        const { markTask } = await import("./reminder_mark.js");
        await markTask(card, options, press);
    } catch (e) {
        showRefusal(e);
    } finally {
        if (press.isLast()) {
            lastPress = null;
        }
    }
}

/** Shows a refusal of a reminder route as a toast, and throws any other failure again. */
export function showRefusal(error: unknown, staleMessage = REFUSAL_MESSAGES.stale) {
    if (!(error instanceof ReminderRequestError)) {
        throw error;
    }
    if (!error.isReported) {
        const message = error.code === "stale" ? staleMessage : REFUSAL_MESSAGES[error.code];
        toast.showError(t(message));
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

/**
 * What the prompts of a card need, with `mark` for the generation of a `raisedAt`.
 *
 * @param silence silences the server client for every failure, and not for the refusals alone.
 */
export async function getPromptInfo(
    id: string, raisedAt?: string, silence?: { silentAllErrors: boolean }
) {
    const query = raisedAt ? `?raisedAt=${encodeURIComponent(raisedAt)}` : "";
    try {
        return await server.get<ReminderPromptInfo>(
            `reminders/notification/${encodeURIComponent(id)}${query}`, undefined, undefined,
            { ...SILENT_REFUSALS, ...silence });
    } catch (e) {
        const code = getErrorCode(e);
        // `server.get()` shows a failure of the server, which comes as its text, but neither a lost
        // connection nor an error of the worker of standalone.
        const isAnswer = typeof e === "string" && e !== "rejected by browser";
        throw new ReminderRequestError(code, code === "internal" && isAnswer);
    }
}

export async function post<T = void>(url: string, body: object) {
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
