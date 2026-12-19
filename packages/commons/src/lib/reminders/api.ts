/**
 * @module
 *
 * The routes of reminders (design 6.4): their bodies, their answers and the codes of their
 * refusals. The body of a refusal is its code alone, as for the notification routes. Also the
 * reminder object of scripts and ETAPI, and the definition that names the labels of a reminder.
 */

import { getReminderMode, type ReminderPriority } from "./shorthand.js";

const DEFINITION_PREFIX = "reminder:";

/** What a notification of a reminder is about: the start or the end of its event. */
export type ReminderEdge = "start" | "end";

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
        /** The start of the reminder: `YYYY-MM-DD [HH:mm]`. */
        start: string;
        /**
         * The end of the reminder as a shorthand writes it after its arrow: `YYYY-MM-DD`, `HH:mm`
         * or both. Left out for a reminder without an end.
         */
        end?: string;
        isEntryDate: boolean;
    };
}

/** `POST /api/reminders/reschedule`. */
export interface ReminderRescheduleRequest {
    reference: ReminderReference;
    /** The new start, in the form of the start of a shorthand: `YYYY-MM-DD [HH:mm]`. */
    start: string;
    /**
     * The new end, in the form of `end` in the offer. Without it, the end moves as far as the
     * start.
     */
    end?: string;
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
    /** What the card is about, left out while this instance lacks the reminder. */
    notifyBefore?: ReminderEdge;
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

/**
 * The fields of a reminder as `createReminder()` takes them: dates and times as text, and
 * durations as whole numbers of minutes.
 */
export interface ReminderFields {
    /** `YYYY-MM-DD`; for a repeating reminder, its first date. */
    startDate: string;
    /** `HH:mm`. */
    startTime?: string;
    endDate?: string;
    endTime?: string;
    /** One rule line with its `RRULE:` prefix. */
    recurrence?: string;
    description?: string;
    /** Minutes before the start: `0` at the start, the default, and `false` for no notification. */
    notifyBeforeStartMinutes?: number | false;
    /** Minutes before the end: `0` at the end, and `false`, the default, for no notification. */
    notifyBeforeEndMinutes?: number | false;
    /** The attention level of the notifications, `medium` by default. */
    priority?: ReminderPriority;
    snoozeMinutes?: number;
    askForReschedule?: boolean;
    trackOngoingProgress?: boolean;
}

/** The occurrence of a reminder that a query found. */
export interface ReminderOccurrenceInfo {
    /** The start date, `YYYY-MM-DD`, or with a signed year of six digits outside 0000 to 9999. */
    date: string;
    /** The start time, `HH:mm`; absent for a reminder without a time. */
    time?: string;
    /**
     * The date at which the notification is calculated to come: the start, or the end for a
     * notification about the end, minus the lead time, on the wall clock.
     */
    notifyDate: string;
    notifyTime: string;
    /** Whether the last answer of the reminder covers the occurrence. */
    isDismissed: boolean;
}

/**
 * One notification of a reminder of a note, about the start or the end. The fields are those of
 * its label as written, without an option that the reminder ignores; a field at its default is
 * absent.
 */
export interface ReminderInfo extends ReminderFields {
    noteId: string;
    /** What the notification is about. Read only: `createReminder()` ignores it. */
    notifyBefore: ReminderEdge;
    /** The labels that define the reminder: see `formatReminderDefinition()`. */
    definition: string;
    /** What a query found; absent in every other result. */
    occurrence?: ReminderOccurrenceInfo;
}

/** The parameters of a query of reminders. A name that is not listed here is ignored. */
export interface ReminderSearchParams {
    includeDismissed?: boolean;
    includeAdvanceNotification?: boolean;
    ancestorNoteId?: string;
    ancestorDepth?: string;
    ignoreHoistedNote?: boolean;
    orderBy?: string;
    orderDirection?: string;
    limit?: number | null;
    /** Only an occurrence that starts after the last minute of this side of a range counts. */
    startsAfter?: string;
}

/** `POST /api/reminders/create`. */
export interface ReminderCreateRequest {
    noteId: string;
    reminder: ReminderFields;
}

/** `POST /api/reminders/search`. */
export interface ReminderSearchRequest {
    range: string;
    params?: ReminderSearchParams;
}

/** `POST /api/reminders/status`. */
export interface ReminderStatusRequest {
    noteIds: string[];
}

/**
 * The status of a reminder: `scheduled` for a notification ahead, `due` for one that came and
 * waits for an answer, `snoozed` until its snooze ends, `dismissed` with nothing ahead.
 */
export type ReminderStatus = "scheduled" | "due" | "snoozed" | "dismissed";

/** The status of a note's reminders, as the reminder icon of the note tree shows it. */
export interface ReminderStatusInfo {
    status: ReminderStatus;
    /** When the notification of the status is due, in UTC to the millisecond. */
    time: string;
    /** When its snooze ends, in UTC to the millisecond. Only for `snoozed`. */
    until?: string;
}

/**
 * The answer of `POST /api/reminders/status`: the status of each note's reminders. A note without
 * a status is left out: it has no reminder, or none of them notified or ever notifies.
 */
export type ReminderStatuses = Record<string, ReminderStatusInfo>;

/**
 * `GET /api/reminders/note/:noteId/answers`: a notification of a reminder of the note whose
 * answer counts now. A dismissal counts until a later occurrence comes, a snooze until it ends.
 */
export interface ReminderNoteAnswer {
    /** The `#reminder` label of a shorthand reminder, or `null` for the longhand. */
    attributeId: string | null;
    notifyBefore: ReminderEdge;
    answer: "dismissed" | "snoozed";
    /** The answered occurrence in the reminder zone: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    occurrence: string;
    /** When the snooze ends, in UTC to the millisecond. */
    until?: string;
}

/** `POST /api/reminders/remove`. */
export interface ReminderRemoveRequest {
    definition: string;
}

/** The answer of `POST /api/reminders/remove`. */
export interface ReminderRemoveResponse {
    isRemoved: boolean;
}

/**
 * Why a method of reminders refused. `note-*` are the reasons why a note takes no reminders,
 * `shared-labels` a write of a label that reaches another note, `calendar-labels` a write that
 * moves the dates of a calendar entry, `no-end` a notification about the end of an event without
 * one, `no-notification` a reminder whose two notifications are off, and `internal` a defect. The
 * codes from `date-passed` to `reminder-changed` come only from the checks of programs and of
 * `createEventReminder()`.
 */
export const REMINDER_API_ERROR_CODES = [
    "invalid-input", "invalid-date", "invalid-time", "end-before-start", "invalid-duration",
    "unsupported-rule", "too-long", "note-not-found", "note-archived", "note-template",
    "note-hidden", "note-unreadable", "already-defined", "reminder-limit", "shared-labels",
    "calendar-labels", "invalid-range", "internal", "read-only", "not-initialized",
    "date-passed", "no-start-date", "reminder-off", "event-unreadable", "other-reminders-off",
    "reminder-exists", "reminder-changed", "no-end", "no-notification"
] as const;

export type ReminderApiErrorCode = typeof REMINDER_API_ERROR_CODES[number];

/** The body of every refusal of the routes of the methods of reminders. */
export interface ReminderApiErrorBody {
    code: ReminderApiErrorCode;
}

/** What a definition names: the longhand of a note, or its shorthand labels of one value. */
export interface ReminderDefinitionRef {
    noteId: string;
    /** The value of the shorthand labels, `null` for the longhand. */
    value: string | null;
}

/**
 * The definition of a reminder: `reminder:<noteId>` for the longhand of a note, and
 * `reminder:<noteId>@<value>` for the `#reminder` labels of the note with that value.
 */
export function formatReminderDefinition(noteId: string, value: string | null): string {
    return value === null
        ? `${DEFINITION_PREFIX}${noteId}`
        : `${DEFINITION_PREFIX}${noteId}@${value}`;
}

/**
 * Reads a definition. The note ID ends at the first `@`, and the value is the rest, as it is.
 * Returns `null` without the prefix, for an empty note ID, and for a value that is no shorthand.
 */
export function parseReminderDefinition(text: string): ReminderDefinitionRef | null {
    if (!text.startsWith(DEFINITION_PREFIX)) {
        return null;
    }
    const rest = text.substring(DEFINITION_PREFIX.length);
    const at = rest.indexOf("@");
    const noteId = at < 0 ? rest : rest.substring(0, at);
    const value = at < 0 ? null : rest.substring(at + 1);
    if (noteId === "" || (value !== null && getReminderMode(value) !== "shorthand")) {
        return null;
    }
    return { noteId, value };
}
