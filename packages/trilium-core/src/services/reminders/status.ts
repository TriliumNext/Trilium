/**
 * @module
 *
 * The readings of a reminder at a moment, from the facts of its schedule: the status that the
 * reminder icon of the tree shows (`readStatus()`), the entry of the list of reminders
 * (`readListReading()`), the reminders that are snoozed, which the service and the answers take
 * alike (`readSnoozedReminders()`), and the generation of a card that the view shows, which the
 * answers and the list do (`findShownCard()`).
 */

import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import type {
    ReminderListStatus,
    ReminderStatus
} from "@triliumnext/commons/src/lib/reminders/api.js";
import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { getOccurrenceAfter } from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import { parseReminderTag, type ReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import type { ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import { getTimeOfNotificationId, isShownRow } from "../notifications/model.js";
import * as store from "../notifications/store.js";
import {
    isCardRetired, readScheduleFacts, type ScheduleFacts, toScheduleAnswer
} from "./commit.js";
import {
    readDefinitionSettings, readNoteReminders, type ReminderDefinition
} from "./definitions.js";
import { createLabelWalkPass } from "./label_walk.js";
import {
    findNextOccurrence, getDueTime, getEndTime, getPausedThrough, isSuppressed, type SeriesContext
} from "./schedule.js";
import { isCardCovered, isSnoozeText, type ReminderAnswer, STATE_LABEL } from "./state.js";

/** The status of a note's reminders that the reminder icon of the tree shows. */
export interface NoteReminderStatus {
    /** The class of the reminder that has the status. */
    reminderClass: ReminderClassName;
    status: ReminderStatus;
    /** When the notification of the status is due: the next one, or the one that came. */
    timeMs: number;
    /** When its snooze ends; `null` for every status but `snoozed`. */
    untilMs: number | null;
}

/** A generation of a reminder's notification: the one that the view shows for its ID. */
export interface ShownCard {
    row: BNotification;
    noteId: string;
    tag: ReminderTag;
    raisedAtMs: number;
}

/** The values of a shown generation, which outlive a load of Becca, unlike its row. */
export interface ShownCardValues {
    notificationId: string;
    noteId: string;
    raisedAtMs: number;
    tag: ReminderTag;
}

/** A reminder whose answer that counts is a snooze, while no later date of it has come. */
export interface SnoozedReminder {
    definition: ReminderDefinition;
    answer: ReminderAnswer & { untilMs: number };
    /** Whether the snooze has ended, so that the reminder is due again. */
    isEnded: boolean;
}

/** An entry of the list at a moment. */
export interface ReminderListReading {
    /** `null` for a silent entry, which only its validity marks. */
    status: ReminderListStatus | null;
    /** When its notification comes or came; unused for a silent entry. */
    timeMs: number;
    /** In local minutes on the wall clock of the reminder zone. */
    occurrence: number;
    /** The end of a snooze that is the time of the entry; `null` otherwise. */
    snoozedUntilMs: number | null;
    /** The card that waits for an answer; `null` without one, and for other statuses. */
    card: { raisedAtMs: number } | null;
    /** The first moment after the read at which the clock alone changes it; `null` for never. */
    validUntilMs: number | null;
}

/** The zone, the all-day time and the moment of a reading. */
export interface ReadingContext {
    zone: ReminderZone;
    allDayTime: number;
    nowMs: number;
}

const ID = new RegExp(`^${REMINDER_PRODUCER_NAME}:[A-Za-z0-9]{20}$`, "u");
const LIVE_FORMS = new Set<ReminderTag["form"]>([ "due", "return", "back" ]);

/** Whether an ID has the form of the ID of a reminder's card. */
export function isReminderCardId(id: string) {
    return ID.test(id);
}

/** The generation of an ID that the view shows, as `getCurrent()` takes it, when a reminder's. */
export function findShownCard(id: string, nowMs: number): ShownCard | null {
    if (!ID.test(id)) {
        return null;
    }
    const context = store.getViewContext(nowMs);
    let shown: BNotification | null = null;
    for (const row of store.getGenerations(id)) {
        if (isShownRow(row, context) && (!shown || row.notificationId > shown.notificationId)) {
            shown = row;
        }
    }
    const tag = parseReminderTag(shown?.tag ?? "");
    if (!shown?.noteId || !tag || shown.producer !== REMINDER_PRODUCER_NAME) {
        return null;
    }
    return {
        row: shown,
        noteId: shown.noteId,
        tag,
        raisedAtMs: getTimeOfNotificationId(shown.notificationId)
    };
}

/** The notification ID of a reminder, as `readScheduleFacts()` takes it. */
export function toTarget(definition: ReminderDefinition) {
    return {
        noteId: definition.noteId, id: definition.notificationId, key: definition.key, definition
    };
}

/**
 * The snoozed reminders of every note. A snooze that counts no more (`isRetired()`) is left out.
 * Read from the state labels and the stored entries, since an answer can leave no entry.
 */
export function readSnoozedReminders(context: ReadingContext): SnoozedReminder[] {
    const settings = readDefinitionSettings();
    const pass = createLabelWalkPass();
    const snoozed: SnoozedReminder[] = [];
    for (const noteId of collectSnoozedNotes()) {
        for (const definition of readNoteReminders(noteId, settings, pass).reminders) {
            const { countedAnswer: answer, schedule } =
                readScheduleFacts(toTarget(definition), context);
            const untilMs = answer?.untilMs ?? null;
            const current = schedule?.current ?? null;
            if (answer && untilMs !== null && (!current || current.isSnoozeReturn)) {
                snoozed.push({ definition, answer: { ...answer, untilMs }, isEnded: !!current });
            }
        }
    }
    return snoozed;
}

/**
 * The status of a reminder from the facts of its schedule; `null` when it has none, or when its
 * task is closed and no occurrence is left that notifies.
 */
export function readStatus(
    definition: ReminderDefinition,
    { countedAnswer: answer, schedule }: ScheduleFacts,
    context: SeriesContext
): NoteReminderStatus | null {
    if (!schedule || isSuppressed(definition.schedule, context)) {
        return null;
    }
    const { reminderClass } = definition;
    const dueOf = (occurrence: number) => getDueTime(definition.schedule, occurrence, context);
    if (schedule.current) {
        const timeMs = dueOf(schedule.current.occurrence);
        return { reminderClass, status: "due", timeMs, untilMs: null };
    }
    // Without a current occurrence, the snooze of the answer has not ended.
    const answered = answer ? parseLocalDateTime(answer.occurrence) : null;
    if (answer && answered !== null && answer.untilMs !== null) {
        const { untilMs } = answer;
        return { reminderClass, status: "snoozed", timeMs: dueOf(answered), untilMs };
    }
    if (schedule.nextWakeMs !== null) {
        const timeMs = schedule.nextWakeMs;
        return { reminderClass, status: "scheduled", timeMs, untilMs: null };
    }
    if (answer && answered !== null) {
        return { reminderClass, status: "dismissed", timeMs: dueOf(answered), untilMs: null };
    }
    return null;
}

/**
 * The entry of a reminder in the list at `nowMs`, from the stored facts of its schedule and the
 * generation that the view shows for its ID. `null` only for a reminder that the clock alone never
 * changes, and for one whose task is closed with no occurrence left that notifies.
 */
export function readListReading(
    definition: ReminderDefinition,
    facts: ScheduleFacts,
    shown: ShownCardValues | null,
    context: ReadingContext
): ReminderListReading | null {
    const { countedAnswer: answer, schedule } = facts;
    if (!schedule || isSuppressed(definition.schedule, context)) {
        return null;
    }
    const { nowMs } = context;
    const { current } = schedule;
    let validUntilMs = schedule.nextWakeMs;
    // Under a row dated ahead, a current occurrence stops being current at its end.
    if (current && !current.isSnoozeReturn && definition.effectiveSinceMs > nowMs) {
        const endMs = getEndTime(definition.schedule, current.occurrence, context);
        if (endMs <= definition.effectiveSinceMs && endMs > nowMs
            && (validUntilMs === null || endMs < validUntilMs)) {
            validUntilMs = endMs;
        }
    }
    const read = (status: ReminderListStatus | null, timeMs: number, occurrence: number,
        extra: Partial<ReminderListReading> = {}): ReminderListReading =>
        ({ status, timeMs, occurrence, snoozedUntilMs: null, card: null, validUntilMs, ...extra });

    const waiting = findWaitingCard(definition, facts, shown, context);
    if (waiting) {
        return read("overdue", waiting.raisedAtMs, waiting.occurrence,
            { card: { raisedAtMs: waiting.raisedAtMs } });
    }
    if (current) {
        return read("overdue", current.raisedAtMs, current.occurrence);
    }

    const next = findNextOccurrence(definition.schedule, {
        zone: context.zone,
        allDayTime: context.allDayTime,
        answer: toScheduleAnswer(answer),
        effectiveSinceMs: definition.effectiveSinceMs,
        nowMs
    });
    const untilMs = answer?.untilMs ?? null;
    const snoozed = answer && untilMs !== null && untilMs > nowMs
        ? parseLocalDateTime(answer.occurrence)
        : null;
    if (untilMs !== null && snoozed !== null) {
        // A snooze gives way to the next occurrence that comes due first, or at the same moment.
        return next === null || untilMs < next.dueMs
            ? read("upcoming", untilMs, snoozed, { snoozedUntilMs: untilMs })
            : read("upcoming", next.dueMs, next.occurrence);
    }
    if (next) {
        return read("upcoming", next.dueMs, next.occurrence);
    }
    const answered = answer ? parseLocalDateTime(answer.occurrence) : null;
    if (answer && answered !== null) {
        const dueMs = getDueTime(definition.schedule, answered, context);
        /* v8 ignore next -- only a snooze return lacks `answeredMs`, and it is current above */
        return read("dismissed", answer.answeredMs ?? dueMs, answered);
    }
    return schedule.nextWakeMs === null ? null : read(null, schedule.nextWakeMs, 0);
}

/**
 * The entry of a reminder whose two notifications are off: at the start of its current occurrence,
 * the first one whose end has not passed, else the last one, where a notification at the start
 * would come. Valid until the end of that occurrence while a later one exists. `null` for a series
 * without an occurrence, and for one whose task is closed with none left that would notify.
 */
export function readOffReading(
    definition: ReminderDefinition, context: ReadingContext
): ReminderListReading | null {
    const { schedule } = definition;
    const { rule, start } = schedule;
    const last = rule ? schedule.lastOccurrence : start;
    if (last === -Infinity || isSuppressed(schedule, context)) {
        return null;
    }

    let occurrence = start;
    let hasLater = false;
    if (rule) {
        /* v8 ignore next 3 -- `applyEndRules()` gives every all-day event an end */
        const lengthToEnd = schedule.end === null
            ? (schedule.isAllDay ? context.allDayTime : 0)
            : schedule.end - start;
        const from = context.zone.toLocalMinutes(context.nowMs) - lengthToEnd - MINUTES_PER_DAY;
        // A silent occurrence is left out, as in the entry of a reminder that notifies.
        const pausedThrough = Math.min(getPausedThrough(schedule, context), last);
        occurrence = getOccurrenceAfter(rule, start, Math.max(from, start - 1, pausedThrough));
        while (occurrence <= last
            && getEndTime(schedule, occurrence, context) <= context.nowMs) {
            occurrence = getOccurrenceAfter(rule, start, occurrence);
        }
        if (occurrence > last) {
            occurrence = last;
        } else {
            hasLater = getOccurrenceAfter(rule, start, occurrence) <= last;
        }
    }
    const endMs = getEndTime(schedule, occurrence, context);
    return {
        status: "off",
        timeMs: getDueTime(schedule, occurrence, context),
        occurrence,
        snoozedUntilMs: null,
        card: null,
        validUntilMs: hasLater && endMs > context.nowMs ? endMs : null
    };
}

/** The notes with a state or a stored entry that names a snooze. */
function collectSnoozedNotes() {
    const noteIds = new Set<string>();
    for (const label of becca.findAttributes("label", STATE_LABEL)) {
        if (isSnoozeText(label.value)) {
            noteIds.add(label.noteId);
        }
    }
    for (const { producer, tag, noteId } of store.getStoredNotifications()) {
        if (noteId && tag && producer === REMINDER_PRODUCER_NAME
            && parseReminderTag(tag)?.form === "snoozed") {
            noteIds.add(noteId);
        }
    }
    return noteIds;
}

/**
 * The live card that the view shows for the reminder and that no answer covers, when it is of the
 * current occurrence, of a later one, or without a current occurrence. A card whose occurrence
 * counts no more waits for no answer.
 */
function findWaitingCard(
    definition: ReminderDefinition,
    { countedAnswer: answer, schedule }: ScheduleFacts,
    shown: ShownCardValues | null,
    context: SeriesContext
) {
    if (!shown || shown.tag.key !== definition.key || !LIVE_FORMS.has(shown.tag.form)) {
        return null;
    }
    if ((answer && isCardCovered(answer, shown)) || isCardRetired(definition, shown, context)) {
        return null;
    }
    const occurrence = parseLocalDateTime(shown.tag.occurrence);
    const current = schedule?.current?.occurrence ?? null;
    if (occurrence === null || (current !== null && occurrence < current)) {
        return null;
    }
    return { raisedAtMs: shown.raisedAtMs, occurrence };
}
