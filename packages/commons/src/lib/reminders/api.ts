/**
 * @module
 *
 * The routes of reminders (design 6.4): their bodies, their answers and the codes of their
 * refusals. The body of a refusal is its code alone, as for the notification routes.
 */

/** `GET /api/reminders/notification/:id`: what the prompts of a card need. */
export interface ReminderPromptInfo {
    /** The delay that the Snooze prompt offers: the reminder's own, else the option's. */
    snooze: string;
    /** Whether Dismiss asks for a new date: the reminder asks for one and does not repeat. */
    asksForReschedule: boolean;
    /** Whether the date is the calendar entry's, which every longhand reminder of the note uses. */
    isEntryDate: boolean;
}

/** The generation of a card that an answer is about, as the notification API names it. */
export interface ReminderCardRef {
    /** The ID of the notification, without a time. */
    id: string;
    /** The `raisedAt` of the generation, to the millisecond. */
    raisedAt: string;
}

/** `POST /api/reminders/snooze`. */
export interface ReminderSnoozeRequest extends ReminderCardRef {
    /** A duration such as `10m`, `1h30m` or `1d`. */
    duration: string;
}

/** `POST /api/reminders/dismiss`. */
export type ReminderDismissRequest = ReminderCardRef;

/**
 * What a reschedule continues: the dismissed generation, the note of its reminder and the revision
 * of its definition.
 */
export interface ReminderReference extends ReminderCardRef {
    noteId: string;
    revision: string;
}

/** The answer of `POST /api/reminders/dismiss`. */
export interface ReminderDismissResponse {
    /** Present when the reminder asks for a new date and does not repeat. */
    reschedule?: {
        reference: ReminderReference;
        /** The start of the reminder as the prompt shows it: `YYYY-MM-DD [HH:mm]`. */
        start: string;
        isEntryDate: boolean;
    };
}

/** `POST /api/reminders/reschedule`. */
export interface ReminderRescheduleRequest {
    reference: ReminderReference;
    /** The new start, in the form of the start of a shorthand: `YYYY-MM-DD [HH:mm]`. */
    start: string;
}

/**
 * `GET /etapi/notifications/{id}/reminder`: the reminder of the generation of a card that the list
 * shows, as an answer needs it.
 */
export interface ReminderCardInfo {
    id: string;
    /** The generation that an answer names. */
    raisedAt: string;
    noteId: string;
    /** The occurrence of the card in the reminder zone: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    occurrence: string;
    /** Whether a program can answer the generation: it is a card that no stored answer covers. */
    isWaiting: boolean;
    /** How the occurrence was answered, while `isWaiting` is false. */
    answer?: "snoozed" | "dismissed";
    /** When the snooze of `answer` ends. */
    until?: string;
    /** Whether this instance holds the card from alerts and channel sends. */
    isHeld: boolean;
    /** The duration of a Snooze without one: the reminder's own, else the option's. */
    snooze: string;
    /** Whether a Dismiss takes a new date. */
    asksForReschedule: boolean;
    /** Whether the date is the calendar entry's, which every longhand reminder of the note uses. */
    isEntryDate: boolean;
    /** The start, `YYYY-MM-DD [HH:mm]`, left out while this instance lacks the reminder. */
    start?: string;
    /** The reminder zone, in which `occurrence` and `start` are written. */
    zone: string;
}

/** What an answer of a program did. */
export interface ReminderAnswerResult {
    answer: "snoozed" | "dismissed";
    /** The occurrence that was answered. */
    occurrence: string;
    /** When the snooze ends. */
    until?: string;
    /** The new start, `YYYY-MM-DD [HH:mm]`, when the reminder moved. */
    start?: string;
}

/**
 * Why a reminder route refused: a field of the request has the wrong type or form
 * (`invalid-input`), the database has not opened yet (`not-initialized`) or is read-only
 * (`read-only`), another device answered or changed the reminder since it was dismissed
 * (`stale`), the new start has passed (`date-passed`), the reminder cannot take the new start
 * (`date-unwritable`), it takes no new start (`no-reschedule`), the programs answered too often
 * (`budget`), or another error, such as a failed write (`internal`).
 */
export type ReminderErrorCode =
    "invalid-input" | "not-initialized" | "read-only" | "stale" | "date-passed"
    | "date-unwritable" | "no-reschedule" | "budget" | "internal";

/** The body of every refusal of a reminder route. */
export interface ReminderErrorBody {
    code: ReminderErrorCode;
}
