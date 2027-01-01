/**
 * @module
 *
 * The reminders of a note as the reminder dialog shows them: the longhand of each class and the
 * note's own shorthand labels, the draft that the form edits, and the label writes that save or
 * delete a reminder.
 */

import {
    formatReminderDefinition, type ReminderDismissRequest, type ReminderNoteAnswer,
    type ReminderRemoveRequest, type ReminderRemoveResponse, type SeenReminderLabel
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    DEFAULT_REMINDER_CLASS, findReminderClass, getReminderClass, REMINDER_CLASSES,
    type ReminderClass, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import type { ReminderNotice } from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
    type EventDates,
    moveEventDates,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    formatLocalDate,
    formatLocalDateTime,
    MINUTES_PER_DAY,
    parseLocalDateTime,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    getOccurrenceAfter,
    withExceptions
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import {
    formatReminderEnd,
    formatReminderShorthand,
    getReminderMode,
    parseReminderRule,
    parseReminderShorthand,
    SHORTHAND_MAX_LENGTH,
    type ShorthandReminder
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { REMINDER_CLASS_CAPTIONS } from "../../../services/reminder_classes";
import server from "../../../services/server";
import toast from "../../../services/toast";
import ws from "../../../services/ws";
import { formatTime } from "../../../utils/date_text";
import { writeEventDates, writeEventRecurrence } from "../../collections/calendar/api";
import {
    getEventLabelReaders,
    readEndLeadLimit,
    readRecurrenceExceptions
} from "../../collections/calendar/utils";
import {
    AT_THE_TIME,
    type EdgeDraft,
    type EventReminder,
    fitEndLeadTime,
    getEndLeadLimit,
    isLonghandOn,
    planDescriptionWrites,
    planReminderWrites,
    readEventReminder,
    readLonghandDescription,
    readReminderLabels,
    type ReminderDraft,
    toReminderDraft,
    writeReminderLabels
} from "../../collections/reminder_model";

/** What the form edits. Dates are `YYYY-MM-DD` and times `HH:mm`, empty where not set. */
export interface ReminderFormDraft extends ReminderDraft {
    description: string;
    startDate: string;
    endDate: string;
    startTime: string;
    endTime: string;
    /** One rule line with its `RRULE:` prefix, `null` for none. */
    recurrence: string | null;
}

/** The dates and the rule of a draft, which a reminder of the list also gives. */
export type DraftDates =
    Pick<ReminderFormDraft, "startDate" | "startTime" | "endDate" | "endTime" | "recurrence">;

/** The parts of a shorthand that the form does not edit, written back as they were. */
export type KeptParts = Pick<ShorthandReminder, "snooze" | "anchorId">;

/** A reminder of the note, as the list shows it and the form edits it. */
export interface ReminderItem {
    /** The one of `getLonghandId()`, or the attribute ID of the label of a shorthand. */
    id: string;
    reminderClass: ReminderClassName;
    isLonghand: boolean;
    /** `null` for a shorthand whose value does not read, or whose rule is not supported. */
    draft: ReminderFormDraft | null;
    /** The value of the label of a shorthand. */
    value: string;
    kept: KeptParts;
    /** The edges of the longhand, with what locks them. */
    edges: Pick<EventReminder, "start" | "end"> | null;
    /** The skipped dates of the longhand's event. */
    exceptions: string[];
}

/** Why the form can't save a draft. */
export type DraftFault =
    "invalid-date" | "invalid-time" | "end-before-start" | "unsupported-rule" | "too-long";

/** When a reminder occurs, as the list shows it. Times are local, in minutes. */
export interface OccurrenceFacts {
    /** The next start of a repeating reminder; `null` for none. */
    next: number | null;
    /** Whether the last occurrence has ended. */
    isExpired: boolean;
}

/**
 * How the notifications of a reminder were answered, as its badge shows it, or `suppressed` for a
 * reminder that its closed task keeps back.
 */
export type ItemAnswer =
    | { kind: "dismissed" | "suppressed" }
    | { kind: "snoozed"; untilMs: number };

/** The new dates of a Dismiss: always a start, and an end where it is given. */
export type RescheduleDates = Required<Pick<ReminderDismissRequest, "start">>
    & Pick<ReminderDismissRequest, "end">;

const NO_KEPT_PARTS: KeptParts = { snooze: null, anchorId: null };

/** The ID of the longhand of a class among the reminders of a note. */
export function getLonghandId(reminderClass: ReminderClassName = DEFAULT_REMINDER_CLASS.name) {
    return getReminderClass(reminderClass).isDefault ? "longhand" : `longhand:${reminderClass}`;
}

/**
 * The reminders of `note`: the longhand of each class first, then the note's own shorthand labels
 * of every class in their order.
 */
export function readReminderItems(note: FNote): ReminderItem[] {
    const items: ReminderItem[] = REMINDER_CLASSES.flatMap((reminderClass) =>
        readLonghandItem(note, reminderClass) ?? []);
    for (const { attributeId, name, value } of note.getOwnedLabels()) {
        const reminderClass = findReminderClass(name);
        if (reminderClass && getReminderMode(value) === "shorthand") {
            items.push(readShorthandItem(attributeId, value, reminderClass));
        }
    }
    return items;
}

/**
 * The draft of a new reminder, notifying at the start: today at the next full hour, or tomorrow
 * without a time for a class whose reminders are about a day.
 */
export function createNewDraft(
    now: number, reminderClass: ReminderClassName = DEFAULT_REMINDER_CLASS.name
): ReminderFormDraft {
    const isAllDay = REMINDER_CLASS_CAPTIONS[reminderClass].isNewAllDay;
    const step = isAllDay ? MINUTES_PER_DAY : 60;
    const start = (Math.floor(now / step) + 1) * step;
    const startDay = Math.floor(start / MINUTES_PER_DAY);
    return {
        description: "",
        startDate: formatLocalDate(startDay),
        endDate: "",
        startTime: isAllDay ? "" : formatTime(start - startDay * MINUTES_PER_DAY),
        endTime: "",
        recurrence: null,
        start: { isOn: true, leadTime: AT_THE_TIME },
        end: { isOn: false, leadTime: AT_THE_TIME },
        priority: "medium",
        tracksOngoingProgress: false,
        asksForReschedule: false
    };
}

/** A draft of a new reminder, with the start that `createNewDraft()` gave it. */
export interface NewDraft {
    draft: ReminderFormDraft;
    newStart: string;
}

/**
 * A new reminder as one of another class: a start that nobody changed becomes that of a new
 * draft of the class, and the parts that the class lacks go, since the form does not show them.
 */
export function switchDraftClass(
    { draft, newStart }: NewDraft, reminderClass: ReminderClassName, now: number
): NewDraft {
    const { dates, labels } = getReminderClass(reminderClass);
    const created = createNewDraft(now, reminderClass);
    const start = getDraftStart(draft) === newStart ? created : draft;
    return {
        draft: {
            ...draft,
            startDate: start.startDate,
            startTime: start.startTime,
            ...(dates.endDate === null ? { endDate: "", endTime: "" } : {}),
            end: labels.notifyBeforeEnd ? draft.end : created.end,
            tracksOngoingProgress: !!labels.trackOngoingProgress && draft.tracksOngoingProgress
        },
        newStart: getDraftStart(created)
    };
}

/**
 * The dates of a draft as labels write them: an empty part left out, no end time for a whole day,
 * and no end date that only repeats the start date.
 */
export function toEventDates(draft: Omit<DraftDates, "recurrence">): EventDates {
    const startTime = draft.startTime || null;
    const endTime = startTime ? draft.endTime || null : null;
    const isSameDay = draft.endDate === draft.startDate;
    const isEndDateKept = !!draft.endDate && !(isSameDay && (endTime !== null || !startTime));
    return {
        startDate: draft.startDate,
        endDate: isEndDateKept ? draft.endDate : null,
        startTime,
        endTime
    };
}

/** The start of a draft as a `DateInput` value, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
export function getDraftStart({ startDate, startTime }: ReminderFormDraft) {
    return startTime ? `${startDate}T${startTime}` : startDate;
}

/**
 * The end of a draft as a `DateInput` value, empty without an end. An end time without an end
 * date is on the day of the start, and a timed end before the start is on the next day, as
 * reminders read it. The end of a whole day has no time.
 */
export function getDraftEnd({ startDate, startTime, endDate, endTime }: ReminderFormDraft) {
    if (!startTime || !endTime) {
        return endDate;
    }
    const end = `${endDate || startDate}T${endTime}`;
    const endAt = parseLocalDateTime(end);
    const startAt = parseLocalDateTime(`${startDate}T${startTime}`);
    if (endAt === null || startAt === null || endAt >= startAt) {
        return end;
    }
    return formatLocalDateTime(endAt + MINUTES_PER_DAY, true);
}

/**
 * The draft of a reschedule: the start of `offered` and an empty end, so that the reminder keeps
 * its length. The fields that the form does not show have the values of a new reminder.
 */
export function createRescheduleDraft(offered: EventDates): ReminderFormDraft {
    return {
        ...createNewDraft(0),
        startDate: offered.startDate,
        startTime: offered.startTime ?? ""
    };
}

/**
 * The end of a reschedule with an empty end field, as a `DateInput` value: the end of `offered`
 * moved as far as the start of `draft`, as the server moves it. Empty without an end.
 */
export function getMovedEnd(offered: EventDates, draft: ReminderFormDraft) {
    const startTime = draft.startTime || null;
    const moved = moveEventDates(offered, { startDate: draft.startDate, startTime });
    if (!moved) {
        return "";
    }
    return getDraftEnd({ ...draft, endDate: moved.endDate ?? "", endTime: moved.endTime ?? "" });
}

/**
 * The dates that a reschedule sends for `draft`: the start, and the end that the end field has.
 * Without one, the end moves as far as the start.
 */
export function toRescheduleDates(draft: ReminderFormDraft): RescheduleDates {
    const dates = toEventDates(draft);
    const start = [ dates.startDate, dates.startTime ].filter((part) => part).join(" ");
    if (!draft.endDate && !draft.endTime) {
        return { start };
    }
    // `toEventDates()` writes an end on the date of a whole-day start as no end: one day.
    return { start, end: formatReminderEnd(dates) || draft.endDate };
}

/** `draft` with the start of `value`, a `DateInput` value, and its end moved as far. */
export function moveDraftStart(draft: ReminderFormDraft, value: string): ReminderFormDraft {
    const [ startDate, startTime = "" ] = value.split("T");
    const [ endDate, endTime = "" ] = moveEnd(draft, value).split("T");
    return { ...draft, startDate, startTime, endDate, endTime };
}

/** Whether the dates of a draft give an end, which a notification about the end needs. */
export function hasEnd(draft: ReminderFormDraft) {
    return getEndLeadLimit(toEventDates(draft)) !== null;
}

/**
 * `draft` with the lead time of its end cut to the length of its event. A lead time that `item`
 * locks stays.
 */
export function fitDraftEnd(
    draft: ReminderFormDraft, item: ReminderItem | null
): ReminderFormDraft {
    const endLeadLimit = getEndLeadLimit(toEventDates(draft));
    if (endLeadLimit === null) {
        return draft;
    }
    const end = fitEndLeadTime(draft.end, endLeadLimit, !!item?.edges?.end.lock);
    return end === draft.end ? draft : { ...draft, end };
}

/**
 * Why the form can't save `draft` as `item`, a new shorthand of the class for `null`, or `null`
 * when it can. A shorthand also needs a rule that reminders support and a value within the length
 * limit.
 */
export function getDraftFault(
    draft: ReminderFormDraft, item: ReminderItem | null, reminderClass: ReminderClassName
): DraftFault | null {
    const checked = checkEventDates(toEventDates(draft));
    if ("fault" in checked) {
        return checked.fault;
    }
    if (item?.isLonghand) {
        return null;
    }
    if (draft.recurrence && !parseReminderRule(draft.recurrence)) {
        return "unsupported-rule";
    }
    const value = buildShorthandValue(draft, item?.kept ?? NO_KEPT_PARTS, reminderClass);
    return value.length > SHORTHAND_MAX_LENGTH ? "too-long" : null;
}

/** The value of the label of a shorthand of a class with the values of `draft`. */
export function buildShorthandValue(
    draft: ReminderFormDraft, kept: KeptParts, reminderClass: ReminderClassName
): string {
    return formatReminderShorthand({
        dates: toEventDates(draft),
        recurrence: draft.recurrence,
        notifyBeforeStart: draft.start.isOn ? draft.start.leadTime : "off",
        notifyBeforeEnd: draft.end.isOn && hasEnd(draft) ? draft.end.leadTime : "off",
        priority: draft.priority,
        snooze: kept.snooze,
        anchorId: kept.anchorId,
        asksForReschedule: draft.asksForReschedule,
        tracksOngoingProgress: draft.tracksOngoingProgress,
        description: draft.description.trim() || null
    }, getReminderClass(reminderClass));
}

/**
 * When a draft's reminder of a class occurs, read at the local time `now`; `null` for dates that
 * do not read.
 */
export function readOccurrenceFacts(
    dates: DraftDates, exceptions: string[], now: number, reminderClass: ReminderClassName
): OccurrenceFacts | null {
    const occurrences = readOccurrences(dates, exceptions, reminderClass);
    if (!occurrences) {
        return null;
    }
    const { start, length, series, lastStart } = occurrences;
    const isExpired = lastStart + length <= now;
    if (!series) {
        return { next: null, isExpired };
    }
    const after = getOccurrenceAfter(series, start, now);
    return { next: after <= lastStart ? after : null, isExpired };
}

/**
 * The end of the last occurrence of a draft's reminder, a local time in minutes: `Infinity` for a
 * series without an end, and for a rule that reminders do not support, which never notifies;
 * `-Infinity` for a series without an occurrence; `null` for dates that do not read. A rule with
 * `COUNT` is stepped through, so a caller keeps the answer while the dates and the rule stay.
 */
export function readLastOccurrenceEnd(
    dates: DraftDates, exceptions: string[], reminderClass: ReminderClassName
): number | null {
    const occurrences = readOccurrences(dates, exceptions, reminderClass);
    return occurrences && occurrences.lastStart + occurrences.length;
}

/**
 * The start, the length and the series of a draft's reminder, with the start of its last
 * occurrence; `null` for dates that do not read.
 */
function readOccurrences(
    { recurrence, ...dates }: DraftDates, exceptions: string[], reminderClass: ReminderClassName
) {
    const checked = checkEventDates(toEventDates(dates));
    if ("fault" in checked) {
        return null;
    }
    const { start, end } = checked.times;
    const length = end === null ? 0 : end - start;
    if (!recurrence) {
        return { start, length, series: null, lastStart: start };
    }
    const rule = parseReminderRule(recurrence, getReminderClass(reminderClass));
    if (!rule) {
        return { start, length, series: null, lastStart: Infinity };
    }
    const series = withExceptions(rule, exceptions);
    return { start, length, series, lastStart: getLastOccurrence(series, start) };
}

/** Whether two drafts have the same values. */
export function isSameDraft(a: ReminderFormDraft, b: ReminderFormDraft) {
    return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether both notifications of a draft are off, which keeps the reminder without notifying. */
export function isDraftOff(draft: ReminderFormDraft) {
    return !draft.start.isOn && !(draft.end.isOn && hasEnd(draft));
}

/** The answer that the badge of an item shows: a snooze before a Dismiss. */
export function findItemAnswer(
    item: ReminderItem, answers: ReminderNoteAnswer[]
): ItemAnswer | null {
    const own = answers.filter(({ attributeId, class: reminderClass }) =>
        (attributeId ?? getLonghandId(reminderClass)) === item.id);
    if (own.some(({ answer }) => answer === "suppressed")) {
        return { kind: "suppressed" };
    }
    const untils = own.flatMap(({ until }) =>
        until ? [ Date.parse(until.replace(" ", "T")) ] : []);
    if (untils.length > 0) {
        return { kind: "snoozed", untilMs: Math.min(...untils) };
    }
    return own.some(({ answer }) => answer === "dismissed") ? { kind: "dismissed" } : null;
}

/** Saves `draft` as the shorthand of `item`, or as a new label of the class without one. */
export async function saveShorthand(
    note: FNote, item: ReminderItem | null, draft: ReminderFormDraft,
    reminderClass: ReminderClassName
) {
    const label = {
        name: reminderClass,
        value: buildShorthandValue(draft, item?.kept ?? NO_KEPT_PARTS, reminderClass)
    };
    await writeReminderLabels(note, [
        item ? { kind: "update", attributeId: item.id, ...label } : { kind: "add", ...label }
    ], false);
}

/**
 * Saves `draft` as the longhand `item` of `note`: the dates and the rule of its class where they
 * changed, then the reminder labels, planned over the new dates. Both notifications off keep the
 * longhand.
 */
export async function saveLonghand(note: FNote, item: ReminderItem, draft: ReminderFormDraft) {
    const reminderClass = getReminderClass(item.reminderClass);
    const dates = toEventDates(draft);
    if (item.draft && !isSameDates(dates, toEventDates(item.draft))) {
        await writeEventDates(note, dates, undefined, { skipsUnchanged: true, reminderClass });
    }
    if (draft.recurrence !== item.draft?.recurrence) {
        await writeEventRecurrence(note, draft.recurrence, undefined, reminderClass);
    }
    await ws.waitForMaxKnownEntityChangeId();

    const labels = readReminderLabels(note, reminderClass);
    const isWithEnd = readEndLeadLimit(note, reminderClass) !== null;
    await writeReminderLabels(note, [
        ...planDescriptionWrites(labels, draft.description, reminderClass),
        ...planReminderWrites(labels, draft, isWithEnd, true, reminderClass)
    ], false);
}

/**
 * Deletes a reminder: the label of a shorthand, or the longhand through the route that removes
 * it, which leaves the dates of the note. Returns whether the reminder went.
 */
export async function deleteReminder(note: FNote, item: ReminderItem): Promise<boolean> {
    if (!item.isLonghand) {
        await writeReminderLabels(note, [ { kind: "remove", attributeId: item.id } ], false);
        return true;
    }
    return await removeDefinedReminder(
        formatReminderDefinition(item.reminderClass, note.noteId, null), true);
}

/**
 * Removes what a definition names through the route of `removeReminder()`, and returns whether
 * the note changed. Nothing removed, as after a change of the reminder, and a refusal each show a
 * toast. With `isUnscheduledIncluded`, a longhand that gives no reminder goes too. With
 * `expectedLabels`, a longhand whose reminder labels differ from them stays.
 */
export async function removeDefinedReminder(
    definition: string, isUnscheduledIncluded = false, expectedLabels?: SeenReminderLabel[]
) {
    let isRemoved: boolean;
    try {
        const request: ReminderRemoveRequest = { definition, isUnscheduledIncluded };
        if (expectedLabels) {
            request.expectedLabels = expectedLabels;
        }
        ({ isRemoved } = await server.postWithSilentErrors<ReminderRemoveResponse>(
            "reminders/remove", request));
    } catch {
        toast.showError(t("reminders.delete_failed"));
        return false;
    }
    if (!isRemoved) {
        toast.showError(t("reminders.delete_changed"));
        return false;
    }
    await ws.waitForMaxKnownEntityChangeId();
    return true;
}

/**
 * The longhand of a class on `note`, while an empty flag reaches it and it has the start date of
 * the class.
 */
function readLonghandItem(note: FNote, reminderClass: ReminderClass): ReminderItem | null {
    const labels = readReminderLabels(note, reminderClass);
    const event = readEventLabels(getEventLabelReaders(note).read, reminderClass);
    if (!isLonghandOn(labels) || !event.startDate) {
        return null;
    }

    const reminder = readEventReminder(labels, getEndLeadLimit(event) !== null, reminderClass);
    const shown = toReminderDraft(reminder, null);
    return {
        id: getLonghandId(reminderClass.name),
        reminderClass: reminderClass.name,
        isLonghand: true,
        value: "",
        kept: NO_KEPT_PARTS,
        edges: { start: reminder.start, end: reminder.end },
        exceptions: readRecurrenceExceptions(note, reminderClass),
        draft: {
            description: readLonghandDescription(labels),
            startDate: event.startDate,
            endDate: event.endDate ?? "",
            startTime: padTime(event.startTime),
            endTime: padTime(event.endTime),
            recurrence: event.recurrence,
            ...shown
        }
    };
}

/** A shorthand label. A value that does not read, or whose rule is not supported, has no draft. */
function readShorthandItem(
    attributeId: string, value: string, reminderClass: ReminderClass
): ReminderItem {
    const item: ReminderItem = {
        id: attributeId,
        reminderClass: reminderClass.name,
        isLonghand: false,
        draft: null,
        value,
        kept: NO_KEPT_PARTS,
        edges: null,
        exceptions: []
    };
    const result = parseReminderShorthand(value, reminderClass);
    if ("fault" in result) {
        return item;
    }

    const { reminder } = result;
    const { dates, notifyBeforeStart, notifyBeforeEnd } = reminder;
    return {
        ...item,
        kept: { snooze: reminder.snooze, anchorId: reminder.anchorId },
        draft: {
            description: reminder.description ?? "",
            startDate: dates.startDate,
            endDate: dates.endDate ?? "",
            startTime: padTime(dates.startTime),
            endTime: padTime(dates.endTime),
            recurrence: reminder.recurrence,
            start: toEdgeDraft(notifyBeforeStart),
            end: toEdgeDraft(notifyBeforeEnd),
            priority: reminder.priority,
            tracksOngoingProgress: reminder.tracksOngoingProgress,
            asksForReschedule: reminder.asksForReschedule
        }
    };
}

/** A notification of a shorthand as the form edits it. */
function toEdgeDraft(notice: ReminderNotice): EdgeDraft {
    return notice === "off"
        ? { isOn: false, leadTime: AT_THE_TIME }
        : { isOn: true, leadTime: notice };
}

function isSameDates(a: EventDates, b: EventDates) {
    return a.startDate === b.startDate && a.endDate === b.endDate
        && a.startTime === b.startTime && a.endTime === b.endTime;
}

/**
 * The end of `draft` as a `DateInput` value, moved as far as the start moves to `value`: by the
 * same minutes for an end with a time, else by the same days. When the start or the end does not
 * read, the end stays as it is.
 */
function moveEnd(draft: ReminderFormDraft, value: string) {
    const end = getDraftEnd(draft);
    const endAt = parseLocalDateTime(end);
    const from = parseLocalDateTime(getDraftStart(draft));
    const to = parseLocalDateTime(value);
    if (endAt === null || from === null || to === null) {
        return end;
    }
    const isTimed = value.includes("T") && end.includes("T");
    const days = Math.floor(to / MINUTES_PER_DAY) - Math.floor(from / MINUTES_PER_DAY);
    return formatLocalDateTime(endAt + (isTimed ? to - from : days * MINUTES_PER_DAY), isTimed);
}

/** A time as the time input takes it, `HH:mm`; empty for none, as written when it does not read. */
function padTime(time: string | null) {
    if (!time) {
        return "";
    }
    const minutes = parseLocalTime(time);
    return minutes === null ? time : formatTime(minutes);
}
