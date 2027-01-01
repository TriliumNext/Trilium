/**
 * @module
 *
 * The routes of reminders (design 6.4): their bodies, their answers and the codes of their
 * refusals. The body of a refusal is its code alone, as for the notification routes. Also the
 * reminder object of scripts and ETAPI, and the definition that names the labels of a reminder.
 */

import type { TaskStateMeaning } from "../task_states.js";
import { normalize } from "../utils.js";
import { findReminderClass, type ReminderClassName } from "./classes.js";
import { getReminderMode, type ReminderPriority } from "./shorthand.js";

/** The longest search of the list of reminders, in characters, after trimming. */
export const REMINDER_SEARCH_MAX_LENGTH = 1000;
/** The most distinct words of a search of the list of reminders. */
export const REMINDER_SEARCH_MAX_WORDS = 10;

/** What a notification of a reminder is about: the start or the end of its event. */
export type ReminderEdge = "start" | "end";

/** `GET /api/reminders/notification/:id`: what the prompts of a card need. */
export interface ReminderPromptInfo {
    /** The class of the reminder, `null` while this instance lacks it: a card tells no class. */
    class: ReminderClassName | null;
    /** The delay that _Custom_ of the Snooze picker starts from: the reminder's own, else 10m. */
    snooze: string;
    /** Whether Dismiss asks for a new date: the reminder asks for one and does not repeat. */
    asksForReschedule: boolean;
    /** Whether the date is the calendar entry's, which every longhand reminder of the note uses. */
    isEntryDate: boolean;
    /** The start of the reminder, `YYYY-MM-DD [HH:mm]`, left out while this instance lacks it. */
    start?: string;
    /**
     * The end of the reminder as a shorthand writes it after its arrow: `YYYY-MM-DD`, `HH:mm` or
     * both. Left out for a reminder without an end.
     */
    end?: string;
    /**
     * Only for a request with the `raisedAt` of the generation that the view shows. Left out for a
     * card that takes no state, which `POST /api/reminders/mark` refuses.
     */
    mark?: ReminderMarkInfo;
}

/** What a choice of a state needs from the card of a task's own due date. */
export interface ReminderMarkInfo {
    /** The current day of the reminder zone on the backend's clock, `YYYY-MM-DD`. */
    day: string;
    /** The other cards of the task's own due date that wait, about this date or another one. */
    otherCards: ReminderWaitingCard[];
    /**
     * When the same date notifies again if the task stays open: at a later notification time, or
     * at the end of a snooze. In UTC to the millisecond, and left out for never.
     */
    nextAt?: string;
}

/** The generation of a card that an answer is about, as the notification API names it. */
export interface ReminderCardRef {
    /** The ID of the notification, without a time. */
    id: string;
    /** The `raisedAt` of the generation, to the millisecond. */
    raisedAt: string;
}

/** A card that waits for an answer. */
export interface ReminderWaitingCard extends ReminderCardRef {
    /** The occurrence of the card in the reminder zone: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    occurrence: string;
}

/** `POST /api/reminders/snooze`. */
export interface ReminderSnoozeRequest extends ReminderCardRef {
    /** A duration such as `10m`, `1h30m` or `1d`. */
    duration: string;
}

/** `POST /api/reminders/dismiss`. */
export interface ReminderDismissRequest extends ReminderCardRef {
    /**
     * The new start of a reminder that asks for one, in the form of the start of a shorthand:
     * `YYYY-MM-DD [HH:mm]`.
     */
    start?: string;
    /**
     * The new end, only with `start`, in the form of `end` in `ReminderPromptInfo`. Without it,
     * the end moves as far as the start.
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
    /** The class of the reminder, `null` while this instance lacks it: a card tells no class. */
    class: ReminderClassName | null;
    /** The occurrence of the card in the reminder zone: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    occurrence: string;
    /**
     * Whether a program can answer the generation: it is a card that no stored answer covers, and
     * its occurrence still counts. It does not once its task is closed or moves on, or its series
     * lost it.
     */
    isWaiting: boolean;
    /** How the occurrence was answered, while `isWaiting` is false. */
    answer?: "snoozed" | "dismissed";
    /** When the snooze of `answer` ends. */
    until?: string;
    /** Whether this instance holds the card from alerts and channel sends. */
    isHeld: boolean;
    /** The duration of a Snooze without one: the reminder's own, else 10 minutes. */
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

/**
 * The labels that setting the state of a task writes, in the order of the writes: the due date with
 * its rule, the label that keeps the series of a due date that moved, the reminder of the task, the
 * time at which it was completed, and the state.
 */
export const TASK_STATE_LABELS = [
    "dueDate", "taskRecurrence", "taskSeries", "reminder", "taskCompletedDate", "taskState"
] as const;

/**
 * The labels that the state of a task is planned from: those that it writes, the time of the due
 * date, and the flag of the notifications about that date.
 */
export const TASK_PLAN_LABELS = [ ...TASK_STATE_LABELS, "dueTime", "due" ] as const;

export type TaskStateLabelName = typeof TASK_STATE_LABELS[number];
export type TaskPlanLabelName = typeof TASK_PLAN_LABELS[number];

/** A label that a plan was made from, with every field that a write can change. */
export interface TaskPlanLabel {
    attributeId: string;
    name: TaskPlanLabelName;
    value: string;
    position: number;
    isInheritable: boolean;
    /** Whether the task owns the label, and does not take it from a parent or a template. */
    isOwned: boolean;
}

/** One change of a plan. */
export interface TaskPlanChange {
    name: TaskStateLabelName;
    /** The new value, or `null` to remove the labels of the name that the task owns. */
    value: string | null;
    /** The label to write, for the reminder of a task, which can have several of them. */
    attributeId?: string;
}

/**
 * `POST /api/reminders/mark`: sets the state of a task from the card of its own due date. The
 * request has what the choice was made from, and is `stale` where any of it has changed.
 */
export interface ReminderMarkRequest extends ReminderCardRef {
    /** The state that the task has. */
    from: TaskStateMeaning;
    /** The chosen state. */
    to: TaskStateMeaning;
    /** The other cards that waited, as `ReminderMarkInfo` gave them. */
    otherCards: ReminderCardRef[];
    /**
     * Only with a state that leaves the task open: `nextAt` of `ReminderMarkInfo`, or `null`
     * where it had none.
     */
    nextAt?: string | null;
    /** Every label that the plan was made from, in the order of the walk. */
    labels: TaskPlanLabel[];
    /** The changes of the plan in the order of their writes, each label once. Can be empty. */
    changes: TaskPlanChange[];
    /** Only with a change of the due date: `day` of `ReminderMarkInfo`, from which it counts. */
    day?: string;
}

/** The answer of `POST /api/reminders/mark`. */
export interface ReminderMarkResponse {
    /** The body of the request that takes the labels back. */
    undo: ReminderMarkUndoRequest;
}

/**
 * `POST /api/reminders/mark/undo`: gives a task the labels back that it had before
 * `POST /api/reminders/mark`. The answer of the notification stays. `stale` where the labels of
 * the task have changed since.
 */
export interface ReminderMarkUndoRequest {
    noteId: string;
    /** The labels of the task that a state is planned from, after the writes. */
    labels: TaskPlanLabel[];
    /** The labels that the writes changed or removed, as they were before. */
    restore: TaskPlanLabel[];
    /** The IDs of the labels that the writes added. */
    added: string[];
}

/** What an answer with a state does to the due date of the task. */
export interface AnsweredDueDate {
    /** The occurrence that the pressed card is about. */
    occurrence: string;
    /** Whether the state closes a task, as `isClosingState()` tells it. */
    isClosing: boolean;
    /** The new due date, `YYYY-MM-DD`, where the state moves the task instead of closing it. */
    nextDate?: string | null;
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
 * (`read-only`), the card or its task is not as the request takes it to be (`stale`): the card of a
 * Dismiss with a new start or of a state no longer waits, that of a snooze counts no more, or the
 * task changed since a state or its undo was planned. The new start has passed (`date-passed`), the
 * reminder cannot take it (`date-unwritable`) or takes none (`no-reschedule`), the programs
 * answered too often (`budget`), or another error, such as a failed write (`internal`).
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
 * durations as whole numbers of minutes. A due date takes no end, no notification before one and
 * no `trackOngoingProgress`.
 */
export interface ReminderFields {
    /**
     * `reminder`, the default, or `due` for the due date of a task. A result leaves the default
     * out.
     */
    class?: ReminderClassName;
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
    /**
     * Set while the note is a task that is done or cancelled, and no date of the reminder is left
     * that notifies until the task is reopened. Read only.
     */
    isSuppressed?: true;
    /** What a query found; absent in every other result. */
    occurrence?: ReminderOccurrenceInfo;
}

/** The parameters of a query of reminders. A name that is not listed here is ignored. */
export interface ReminderSearchParams {
    /** Only the reminders of this class; those of every class without it. */
    class?: ReminderClassName;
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

/**
 * The filter of a reminder in the list: `upcoming` for a notification ahead, `overdue` for one
 * that came and has no answer, `dismissed` for an answer with nothing ahead, and `off` for a
 * reminder whose two notifications are off.
 */
export type ReminderListStatus = "upcoming" | "overdue" | "dismissed" | "off";

/** A place in the order of the list: the time and the ID of an entry. */
export interface ReminderListCursor {
    /** In UTC to the millisecond, as `time` of an entry. */
    time: string;
    id: string;
}

/** `POST /api/reminders/list`. Every field is optional. */
export interface ReminderListRequest {
    /** The statuses that the page lists; all four without it. */
    statuses?: ReminderListStatus[];
    /** At most 10 words that each occur in the note's title or in the reminder's description. */
    search?: string;
    /** The subtree that the list reads; the hoisted note without it. */
    ancestorNoteId?: string;
    /** Without `ancestorNoteId`, the list reads the whole tree, whatever note is hoisted. */
    ignoreHoistedNote?: boolean;
    /** `forward`, the default, lists later entries; `backward` lists earlier ones. */
    direction?: "forward" | "backward";
    /** The page begins after or before this place. */
    cursor?: ReminderListCursor;
    /**
     * Where a page without a cursor begins: a time in UTC, or the start of a period as `period`
     * writes one; the clock of the page without it.
     */
    anchor?: string;
    /**
     * An entry ID that makes the anchor a place in the order: `forward` takes the entries at or
     * after (`anchor`, `anchorId`), `backward` those before it. Only with an `anchor` in UTC.
     */
    anchorId?: string;
    /**
     * A day, a month or a year on the clock of the reminder zone: `YYYY-MM-DD`, `YYYY-MM` or
     * `YYYY`. The list then has only the entries whose time is in it, and counts only those.
     */
    period?: string;
    /** The most entries of the page: 1 to 500, 100 without it. */
    limit?: number;
}

/** The entry about the other end of the same reminder. */
export interface ReminderListOtherEdge {
    id: string;
    /** In UTC to the millisecond. */
    time: string;
    status: ReminderListStatus;
}

/** One reminder of the list: one notification about the start or the end of its event. */
export interface ReminderListEntry {
    /** The notification ID of the reminder, as its cards have it, or `off:` and its definition. */
    id: string;
    noteId: string;
    status: ReminderListStatus;
    /** When the notification comes or came, in UTC to the millisecond. */
    time: string;
    /** The occurrence that it is about, on the wall clock of the reminder zone. */
    occurrence: string;
    /** The end of a snooze that is the time of the entry. Absent when the next occurrence wins. */
    snoozedUntil?: string;
    /** The card that waits, as the view shows it and the answer routes find it. Only `overdue`. */
    card?: ReminderCardRef;
    /** The label of a shorthand reminder; absent for the longhand of its class. */
    attributeId?: string;
    /** The `#notificationGroup` of the reminder. */
    group?: string;
    /** Whether the source of the reminder notifies about the start and about the end. */
    hasBothNotifications: boolean;
    /**
     * The entry about the other end of the same reminder, whatever its occurrence. Absent when the
     * reminder does not notify about both ends, or when that end has no entry with a status.
     */
    otherEdge?: ReminderListOtherEdge;
    /** The reminder, as the methods of scripts read it. */
    reminder: ReminderInfo;
}

/** The answer of `POST /api/reminders/list`. */
export interface ReminderListPage {
    /** The entries of the page, from the earliest. */
    entries: ReminderListEntry[];
    /** Whether more entries follow the page in its direction. */
    hasMore: boolean;
    /** The request's anchor, or the clock of the page; a page in the other direction takes it. */
    anchor: string;
    /**
     * The entries of the subtree, the search and the period in each status, whatever `statuses`
     * selects.
     */
    counts: Record<ReminderListStatus, number>;
    /** Changes with each change of the index, and at every event that can change an answer. */
    revision: string;
    /** When the clock alone can change the answer, also without entries; absent for never. */
    validUntil?: string;
    /** The backend's clock at which the page was read, in UTC; `validUntil` lies after it. */
    evaluatedAt: string;
    /** The reminder zone; absent while none is set, and then the list is empty. */
    zone?: string;
    /** Whether the category Reminders is off: the list still shows its reminders. */
    isCategoryOff: boolean;
}

/** The status of a note's reminders, as the reminder icon of the note tree shows it. */
export interface ReminderStatusInfo {
    /** The class of the reminder that has the status, left out for `reminder`. */
    class?: ReminderClassName;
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
 * answer counts now, or that its closed task keeps back. A dismissal counts until a later
 * occurrence comes, a snooze until it ends.
 */
export interface ReminderNoteAnswer {
    /** The class of the reminder, left out for `reminder`. */
    class?: ReminderClassName;
    /** The label of a shorthand reminder, or `null` for the longhand of its class. */
    attributeId: string | null;
    notifyBefore: ReminderEdge;
    /** `suppressed` for a reminder with `isSuppressed`, whatever its last answer. */
    answer: "dismissed" | "snoozed" | "suppressed";
    /**
     * The answered occurrence in the reminder zone: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. Left out
     * for `suppressed`.
     */
    occurrence?: string;
    /** When the snooze ends, in UTC to the millisecond. */
    until?: string;
}

/** `POST /api/reminders/remove`. */
export interface ReminderRemoveRequest {
    definition: string;
    /**
     * Whether a longhand goes whenever the reminders dialog lists it, also one that gives no
     * reminder. Off by default, as for `removeReminder()` of a script.
     */
    isUnscheduledIncluded?: boolean;
    /**
     * For a longhand: the labels that define the reminders of its class (`grantLabels`) and
     * `#notificationGroup` that reach the note, in the order of the walk, as the client saw them.
     * A longhand whose labels differ is not removed.
     */
    expectedLabels?: SeenReminderLabel[];
}

/** A reminder label that reaches a note, as a client saw it. */
export interface SeenReminderLabel {
    attributeId: string;
    name: string;
    value: string;
    isInheritable: boolean;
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

/**
 * Whether an answer with a state also answers another card of the task's own due date, one about
 * `occurrence`: a state that leaves the task open answers the cards of the same date, a state that
 * moves the task those of every date before the next one, and a state that closes it every card.
 */
export function isCoveredByAnswer(
    occurrence: string, { occurrence: answered, isClosing, nextDate = null }: AnsweredDueDate
): boolean {
    if (!isClosing) {
        return occurrence === answered;
    }
    // An occurrence starts with its date, so it sorts before a later date and not before its own.
    return nextDate === null || occurrence < nextDate;
}

/** What a definition names: the longhand of a class, or its shorthand labels of one value. */
export interface ReminderDefinitionRef {
    reminderClass: ReminderClassName;
    noteId: string;
    /** The value of the shorthand labels, `null` for the longhand of the class. */
    value: string | null;
}

/**
 * The definition of a reminder: `reminder:<noteId>` for the longhand of a note, and
 * `reminder:<noteId>@<value>` for the `#reminder` labels of the note with that value. The prefix
 * is the name of the class.
 */
export function formatReminderDefinition(
    reminderClass: ReminderClassName, noteId: string, value: string | null
): string {
    return value === null ? `${reminderClass}:${noteId}` : `${reminderClass}:${noteId}@${value}`;
}

/**
 * The words of a search of the list of reminders: the trimmed text without diacritics, in lower
 * case, split at white space, each word once. `null` for a text over 1,000 characters or with
 * more than 10 distinct words.
 */
export function readReminderSearch(text: string): string[] | null {
    const trimmed = text.trim();
    if (trimmed.length > REMINDER_SEARCH_MAX_LENGTH) {
        return null;
    }
    const words = new Set(normalize(trimmed).split(/\s+/u).filter((word) => word !== ""));
    return words.size > REMINDER_SEARCH_MAX_WORDS ? null : [ ...words ];
}

/**
 * Reads a definition. The note ID ends at the first `@`, and the value is the rest, as it is.
 * Returns `null` without the prefix of a class, for an empty note ID, and for a value that is no
 * shorthand.
 */
export function parseReminderDefinition(text: string): ReminderDefinitionRef | null {
    const colon = text.indexOf(":");
    const reminderClass = colon < 0 ? null : findReminderClass(text.substring(0, colon));
    const rest = text.substring(colon + 1);
    const at = rest.indexOf("@");
    const noteId = at < 0 ? rest : rest.substring(0, at);
    const value = at < 0 ? null : rest.substring(at + 1);
    if (!reminderClass || noteId === ""
        || (value !== null && getReminderMode(value) !== "shorthand")) {
        return null;
    }
    return { reminderClass: reminderClass.name, noteId, value };
}
