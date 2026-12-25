/**
 * @module
 *
 * The tools of reminders: adapters over the methods of reminders (`reminders/api.ts`) and the
 * answers (`reminders/answers.ts`). A tool reads its arguments, makes the checks of the tools
 * (excluded and protected notes, a read-only database before an answer), calls the primitive as a
 * program, and turns its result or its refusal into what the model reads.
 */

import {
    parseReminderDefinition,
    type ReminderApiErrorCode,
    type ReminderErrorCode
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { REMINDER_CLASSES } from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    formatReminderDuration,
    minutesToReminderDuration,
    parseReminderDuration,
    reminderDurationToMinutes
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    formatLocalDateTime,
    getWeekday,
    MINUTES_PER_DAY
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { SHORTHAND_MAX_LENGTH } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { getReminderZone, ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { z } from "zod";

import config from "../../config.js";
import { getLog } from "../../log.js";
import { getNotificationService } from "../../notifications/index.js";
import { parseUtcDateTime } from "../../notifications/model.js";
import {
    type AnswerOutcome,
    dismissCard,
    isReminderCardId,
    listPendingSnoozes,
    readCard,
    readRaiseOutlook,
    ReminderAnswerError,
    snoozeCard,
    toCardRef
} from "../../reminders/answers.js";
import {
    createEventReminder,
    createReminderEntry,
    type EventNotice,
    findReminderEntries,
    formatReminderValue,
    listReminderEntries,
    ReminderApiError,
    type ReminderEntry,
    removeReminder,
    sharesNotification
} from "../../reminders/api.js";
import { isSameSource, readAllDayTime, readStoredOption } from "../../reminders/definitions.js";
import { isReminderCategoryOff } from "../../reminders/index.js";
import { getStackFrames } from "../../utils/index.js";
import { getLlmNote } from "./helpers.js";
import { defineTools } from "./tool_registry.js";

/** A refusal as the model reads it: a sentence, and the code for a client. */
interface ToolRefusal {
    error: string;
    code: RefusalCode;
}

/** The codes of the refusals: those of the primitives, and those of the tools alone. */
type RefusalCode = ReminderApiErrorCode | ReminderErrorCode | "not-found" | "not-waiting"
    | "note-protected" | "moves-event";

const WEEKDAYS = [ "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
    "Sunday" ];
const SEARCH_LIMIT = 50;
const MAX_SEARCH_LIMIT = 200;
const CLASS = z.enum(REMINDER_CLASSES.map(({ name }) => name));

const SENTENCES: Record<RefusalCode, string> = {
    "invalid-input": "A value has the wrong form: dates are YYYY-MM-DD, times HH:mm, durations "
        + "whole minutes, and a definition is copied as a tool returned it. A due date (class "
        + "\"due\") takes no end and no notification about one, and updates names a reminder of "
        + "the class of the call.",
    "invalid-date": "startDate or endDate is no date in the form YYYY-MM-DD, or a date that does "
        + "not exist.",
    "invalid-time": "startTime or endTime is no time in the form HH:mm.",
    "end-before-start": "The end comes before the start.",
    "invalid-duration": "A number of minutes is not whole, or out of its range: from 0 for the "
        + "time of a notification and from 1 for a snooze, up to 527040, which is 366 days.",
    "unsupported-rule": "Reminders repeat only by the rules of the calendar's Repeats dropdown, "
        + "with the RRULE: prefix. load_skill \"reminders\" lists them.",
    "too-long": "The reminder is too long: its label holds at most 1,000 characters, so shorten "
        + "the description.",
    "note-not-found": "Note not found",
    "note-archived": "The note is archived, and such a note does not remind.",
    "note-template": "The note is a template, and such a note does not remind.",
    "note-hidden": "The note is hidden, and such a note does not remind.",
    "note-unreadable": "The labels of this note come through too many templates to be read, so "
        + "it cannot remind.",
    "already-defined": "Another reminder of the note, the event's own or one of another label, "
        + "already gives a notification at this date, time and time of the notification, or the "
        + "reminder that this call changes shares a notification with another reminder. "
        + "create_reminder does not change such labels: tell the user to change them by hand.",
    "reminder-limit": "The note has as many reminders as a note can: 50 of each kind, with those "
        + "that it inherits. Remove one first, or tell the user.",
    "shared-labels": "Other notes take this note's labels, through a template or inherit "
        + "relation or as its children, so the change would reach them too. Tell the user to "
        + "change it by hand.",
    "calendar-labels": "A #calendar: label of the note reads a date of the event from a reminder "
        + "label, so the change would move the event. Tell the user to change it by hand.",
    "invalid-range": "The range cannot be read. Write a date (2026-12-07), a date and time, a "
        + "month (2026-12) or a year, or two of them joined by ->.",
    "internal": "The reminder could not be read or written.",
    "read-only": "The database is read-only, so nothing can be changed.",
    "not-initialized": "The database is not open yet.",
    "date-passed": "This reminder would never show: its time has passed, or it is the minute "
        + "that has just begun.",
    "no-start-date": "The note is no calendar event: it has no start date. Use create_reminder "
        + "with a date instead.",
    "reminder-off": "#reminder=off, or an off of this notification such as "
        + "#reminder:notifyBeforeEnd=off, on a parent or template of the note switches it off for "
        + "this event. Tell the user to change it there.",
    "event-unreadable": "The labels of the event cannot be read as a reminder. Tell the user to "
        + "check its dates and its #reminder:snooze.",
    "other-reminders-off": "This call would also turn on other reminders of the event, which are "
        + "off now.",
    "reminder-exists": "The note has a reminder that notifies at one of these times already, at "
        + "this date, time and repetition, which this call would update. Tell the user, and ask "
        + "before you change either.",
    "reminder-changed": "The reminder that updates names changed or was removed since you read "
        + "it, or this call keeps none of its notifications at its time: another date, time or "
        + "repetition, or a change from the start to the end. Read the note's reminders again: "
        + "tell the user if it is gone, and copy its fields again if it changed. To give it "
        + "other times, create the new reminder with onlyIfNew, then remove the old one.",
    "no-end": "The event has no end: an end time after the start time, or, without times, an "
        + "end date after the start date. A notification about the end needs one.",
    "no-notification": "Both notifications of the reminder are off. Keep one of "
        + "notifyBeforeStartMinutes and notifyBeforeEndMinutes.",
    "stale": "The reminder changed since. Read the pending reminders again.",
    "date-unwritable": "The reminder cannot be moved to this date. Ask the user for another one.",
    "no-reschedule": "This reminder takes no new date: it repeats, it does not ask for one, "
        + "other notes use its dates, or another notification of it is scheduled later. Dismiss "
        + "it without a new date.",
    "budget": "Programs answered too many reminders in the last minute. Wait a minute, then try "
        + "again.",
    "not-found": "No pending reminder has this ID. Read the pending reminders again.",
    "not-waiting": "This reminder was answered already, or it changed. Read the pending "
        + "reminders again.",
    "note-protected": "Note is protected and cannot be modified",
    "moves-event": "This is a calendar event's own reminder, and a new date would move the "
        + "event. For a reminder on another date, create it with create_reminder first, and "
        + "dismiss this one without a date when its outlook is scheduled, and its endOutlook "
        + "too when the result has one. Move the event only when the user asks to move it."
};

const EVENT_SENTENCES: Partial<Record<RefusalCode, string>> = {
    "unsupported-rule": "The event repeats by a rule that reminders do not support, so it cannot "
        + "remind.",
    "already-defined": "A separate reminder of the note comes at the time of an event reminder "
        + "that this call would turn on, and would lose its place to it. Tell the user, or "
        + "remove that reminder first."
};

/** The sentences of `create_event_reminder` for the due date of a task. */
const DUE_SENTENCES: Partial<Record<RefusalCode, string>> = {
    "invalid-input": "A value has the wrong form, or the call names the end: a due date has no "
        + "end, so notifyBefore is start or absent.",
    "no-start-date": "The note has no due date. A task has one in its #dueDate label. For a "
        + "note that is no task, use create_reminder with class \"due\" and the date.",
    "unsupported-rule": "The task repeats by a rule that reminders do not support, so its due "
        + "date cannot remind.",
    "event-unreadable": "The labels of the due date cannot be read. Tell the user to check "
        + "#dueDate, #dueTime and #due:snooze.",
    "reminder-off": "#due=off, or #due:notifyBeforeStart=off, on a parent or template of the note "
        + "switches the notification off for this task. Tell the user to change it there.",
    "already-defined": "A separate due date of the note comes at the time of the one that this "
        + "call would turn on, and would lose its place to it. Tell the user, or remove that one "
        + "first."
};

const DELETE_SENTENCES: Partial<Record<RefusalCode, string>> = {
    "not-found": "No reminder of the note has this definition. Read the note's reminders again "
        + "and copy the definition exactly."
};

const DISMISS_SENTENCES: Partial<Record<RefusalCode, string>> = {
    "date-passed": "The new date has passed."
};

/** The sentence for the card of a task's due date, in place of the one for an event. */
const DUE_DISMISS_SENTENCES: Partial<Record<RefusalCode, string>> = {
    "moves-event": "This is the due date of a task, which a new date here would move. Dismiss it "
        + "without a date. Change the task's #dueDate only when the user asks to move the due "
        + "date: the reminder moves with it."
};

const BOTH_CONDITIONS = "onlyIfNew is for another date or time, updates for a change of the "
    + "same reminder: pass one of them.";

export const reminderTools = defineTools({
    get_reminder_settings: {
        description: "Get the current date, time and weekday in the time zone of reminders, with "
            + "the reminder settings. Call it before you work out or search a date for a "
            + "reminder: you don't know today's date otherwise, and every date of a reminder is "
            + "a time of this zone. It also says whether reminders show at all.",
        inputSchema: z.object({}),
        execute: () => runTool("get_reminder_settings", {}, () => ({
            ...readReminderClock(Date.now()),
            allDayTime: formatTime(readAllDayTime(readStoredOption("reminderAllDayTime"))),
            areRemindersOn: !isReminderCategoryOff()
        }))
    },

    search_reminders: {
        description: "Find the reminders that come on a date or in a range of dates. Each result "
            + "is one notification of a reminder: notifyBefore says whether it is about the start "
            + "or the end, and a reminder with both is two results. Each result has its note, "
            + "its fields, its definition and the date at which it was found (occurrence), with "
            + "the calculated date and time of its notification (notifyDate, notifyTime): the "
            + "start or the end minus the time before it, on the clock, which can be an hour off "
            + "when the clock changes in between. By default a reminder is found by the time of "
            + "its event. With includeAdvanceNotification it is also found by the time of its "
            + "notification, so a result can be a reminder whose event is in the range and whose "
            + "notification comes before it. Each notification is found once, at its earliest "
            + "date that matches. A result with class \"due\" is a due date that notifies, and one "
            + "without a class a reminder: class keeps one of them. isSuppressed marks one of a "
            + "task that is done or cancelled, which does not show until the task is open again. "
            + "Tasks whose due date does not notify are not found here, but by search_notes with "
            + "note.isDueOn(...). leadTime gives the time before the start or the end as days "
            + "on the calendar and minutes of elapsed time. Write dates from "
            + "get_reminder_settings: TODAY and NOW follow the server's clock, which can be in "
            + "another time zone.",
        inputSchema: z.object({
            range: z.string().describe("A date (2026-12-07), a date and time (2026-12-07 14:00), "
                + "a month (2026-12) or a year (2026), or two of them joined by '->', such as "
                + "'2026-12-07 -> 2026-12-13'. Both ends are included"),
            includeAdvanceNotification: z.boolean().optional().describe("Also find a reminder "
                + "whose notification comes in the range before its date. The results still hold "
                + "the reminders found by their own date, whose notification can be on another "
                + "day. Default false"),
            includeDismissed: z.boolean().optional().describe("Also return a date that the user "
                + "dismissed already. Default false"),
            class: CLASS.optional().describe("Only the due dates (\"due\") or only the other "
                + "reminders (\"reminder\"). Both without it"),
            startsAfter: z.string().optional().describe("Only dates that start after this date "
                + "or minute, such as '2026-12-06 14:05'. With the current minute it gives the "
                + "next date of each reminder"),
            ancestorNoteId: z.string().optional().describe("Only the reminders of this note and "
                + "of the notes below it"),
            limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional().describe("The most "
                + "results to return: 50 by default, 200 at most")
        }),
        execute: ({ range, limit = SEARCH_LIMIT, ...params }) =>
            runTool("search_reminders", {}, () => {
                if (params.ancestorNoteId !== undefined && !getLlmNote(params.ancestorNoteId)) {
                    return refuse("note-not-found");
                }
                const results = findReminderEntries(range, params).flatMap(toVisibleReminder);
                return {
                    timeZone: readReminderClock(Date.now()).timeZone,
                    totalCount: results.length,
                    results: results.slice(0, limit)
                };
            })
    },

    get_note_reminders: {
        description: "Get every reminder of a note, one result per notification: notifyBefore "
            + "says whether it is about the start or the end. On a calendar event its own "
            + "reminders come first (followsEvent true, definition 'reminder:<noteId>'), one per "
            + "time of a notification: they use the event's dates and move with it. A task's own "
            + "due date is the same with class \"due\" (definition 'due:<noteId>'). Then the "
            + "reminders with a date of their own (definition 'reminder:<noteId>@<value>', or "
            + "'due:<noteId>@<value>' for a due date), whose "
            + "two notifications share one definition. isSuppressed marks a reminder of a task "
            + "that is done or cancelled, which does not show until the task is open again. Pass "
            + "a definition to delete_reminder to "
            + "remove that reminder. leadTime gives the time before the start or the end as days "
            + "on the calendar and minutes of elapsed time: 1d and 24h both have "
            + "notifyBeforeStartMinutes 1440, and come an hour apart when the clock changes in "
            + "between. isCopyable says whether create_reminder writes a reminder back as it is "
            + "from its fields, which a change of it needs.",
        inputSchema: z.object({
            noteId: z.string().describe("The ID of the note")
        }),
        execute: ({ noteId }) => runTool("get_note_reminders", {}, () => {
            const note = getLlmNote(noteId);
            if (!note) {
                return refuse("note-not-found");
            }
            return {
                noteId,
                title: note.getTitleOrProtected(),
                reminders: listReminderEntries(noteId).flatMap(toVisibleReminder)
            };
        })
    },

    get_pending_reminders: {
        description: "Get the reminders that wait for the user's answer in the notification "
            + "panel, each with notifyBefore, start or end, and the snoozed ones with the time "
            + "they come back (until). A repeating "
            + "reminder comes back with its next date instead, when that date comes first. "
            + "class says what each one is: \"due\" for a due date, \"reminder\" for another "
            + "reminder, and null for one that changed or was removed since it showed, which can "
            + "still be dismissed. Answer a waiting one with snooze_reminder or "
            + "dismiss_reminder, passing its id and raisedAt exactly as given. A snoozed one "
            + "takes no answer until it comes back.",
        inputSchema: z.object({}),
        execute: () => runTool("get_pending_reminders", {}, () => {
            const nowMs = Date.now();
            return {
                timeZone: readReminderClock(nowMs).timeZone,
                areRemindersOn: !isReminderCategoryOff(),
                waiting: readWaitingCards(nowMs),
                snoozed: listPendingSnoozes({ nowMs }).flatMap((snooze) => {
                    const note = getLlmNote(snooze.noteId);
                    return note ? [ {
                        noteId: snooze.noteId,
                        title: note.getTitleOrProtected(),
                        class: snooze.reminderClass,
                        description: snooze.description,
                        ...splitOccurrence(snooze.occurrence),
                        until: formatInZone(snooze.untilMs)
                    } ] : [];
                })
            };
        })
    },

    create_reminder: {
        description: "Give a note a reminder at a date and time of its own, such as \"remind me "
            + "tomorrow at 9 to call Ana\". Call get_reminder_settings first for today's date. "
            + "Put the reminder on the note that it is about. Without startTime it comes at the "
            + "all-day time. A reminder never moves a calendar event: when the user names a time "
            + "of its own for an event (\"remind me tomorrow about the offsite\"), create the "
            + "reminder on the event's note at that time, with a description that names the "
            + "event and its date, and leave the event's dates as they are. For a time relative "
            + "to the event (\"an hour before the meeting\", \"remind me of the meeting\") or the "
            + "event's own time, use create_event_reminder. A reminder notifies at its start "
            + "unless the user asks otherwise. Add the notification about the end only when the "
            + "user names the end, and the event has one. Set priority only when the user names "
            + "one: high sends the reminder to the notification channels, such as an email "
            + "address. Creating a reminder that notifies at one of the same times, with the same "
            + "date, time and repetition, again updates that reminder with the fields that you "
            + "pass: to change a reminder, copy the fields of one whose isCopyable is true, and "
            + "pass its definition as updates, or onlyIfNew for another date or time. The result's "
            + "outlook says whether the notification that the result describes will show, and "
            + "endOutlook, for a reminder with both notifications, the one about the end: "
            + "\"scheduled\" when it will; \"waiting\" when it waits in the panel already; "
            + "\"dismissed\" when the user dismissed this date of it already; \"past\" when its "
            + "time has gone; \"reminders-off\" when the Reminders notifications are turned off; "
            + "\"suppressed\" when the note is a task that is done or cancelled, so the reminder "
            + "shows only once the task is open again; "
            + "\"no-time-zone\" when no time zone of reminders is set. When one of them is not "
            + "\"scheduled\", tell the user why after the time of that notification, or offer "
            + "another time. Only when the user asks for a reminder.",
        inputSchema: z.object({
            noteId: z.string().describe("The note that the reminder is about"),
            class: CLASS.optional().describe("\"due\" when the date is a deadline of the note, "
                + "such as \"the report is due on Friday\": the notification then says that it is "
                + "due on that date. For a task with a #dueDate use create_event_reminder "
                + "instead. A due date takes no end and no notification about one. Default "
                + "\"reminder\". For a change, the class that the reminder has"),
            startDate: z.string().describe("YYYY-MM-DD in the time zone of reminders. For a "
                + "repeating reminder, its first date"),
            startTime: z.string().optional().describe("HH:mm, 24-hour. Without it, the reminder "
                + "comes at the all-day time"),
            endDate: z.string().optional().describe("The last day of the event that the "
                + "reminder is about, YYYY-MM-DD"),
            endTime: z.string().optional().describe("When that event ends, HH:mm"),
            recurrence: z.string().optional().describe("A rule that repeats the reminder, such as "
                + "'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR'. Only the rules that load_skill 'reminders' "
                + "lists"),
            description: z.string().optional().describe("The text of the notification, whose "
                + "title is the note's title"),
            notifyBeforeStartMinutes: z.union([ z.number(), z.literal(false) ]).optional()
                .describe("Show the notification about the start this many minutes before it: 0 "
                    + "or absent for the start itself, 60 for an hour, 1440 for a day, at the "
                    + "same time on the day before. false for no notification about the start"),
            notifyBeforeEndMinutes: z.union([ z.number(), z.literal(false) ]).optional()
                .describe("Add a notification about the end, this many minutes before it: 0 for "
                    + "the end itself. Absent or false for none. Only when the user names the "
                    + "end, and the event has an end time or an end date"),
            priority: z.enum([ "low", "medium", "high" ]).optional().describe("Only when the "
                + "user names one. low shows no toast; medium, the default, a toast for a few "
                + "seconds; high a toast until it is closed, and the notification channels "
                + "forward it"),
            snoozeMinutes: z.number().optional().describe("The minutes that the Snooze button "
                + "suggests"),
            askForReschedule: z.boolean().optional().describe("Ask the user for the next date "
                + "after Dismiss, for a date that comes back at times nobody knows ahead, such as "
                + "a passport's expiry"),
            onlyIfNew: z.boolean().optional().describe("True when the call gives a reminder "
                + "another date, time, repetition or time of a notification: it is then refused, "
                + "instead of updating, when the note has a reminder there already. Default "
                + "false"),
            updates: z.string().optional().describe("The definition of the reminder that this "
                + "call changes, exactly as a tool gave it: for a new description, end, snooze, "
                + "priority or askForReschedule, for a notification added or removed beside one "
                + "that keeps its time, or for a merge that the user agreed to. The call is "
                + "refused when that reminder changed or was removed since, or when the call "
                + "keeps none of its notifications at its time. Not with onlyIfNew")
        }),
        mutates: true,
        execute: ({ noteId, onlyIfNew, updates, ...fields }) => {
            const sentences = onlyIfNew && updates !== undefined
                ? { "invalid-input": BOTH_CONDITIONS }
                : {};
            return runTool("create_reminder", sentences, () => {
                const note = getLlmNote(noteId);
                if (!note) {
                    return refuse("note-not-found");
                }
                if (note.isProtected) {
                    return refuse("note-protected");
                }
                const nowMs = Date.now();
                const entry = createReminderEntry(noteId, fields,
                    { source: "program", nowMs, onlyIfNew, updates });
                const end = findEndOf(entry);
                return {
                    success: true,
                    ...toToolReminder(entry, note.getTitleOrProtected()),
                    outlook: readRaiseOutlook(entry.definition, { nowMs }),
                    ...(end ? { endOutlook: readRaiseOutlook(end.definition, { nowMs }) } : {})
                };
            });
        }
    },

    create_event_reminder: {
        description: "Make a calendar event remind the user at its start or its end, or a set time "
            + "before either: \"remind me of the meeting\", \"an hour before the meeting\", \"the "
            + "day before the birthday\", \"when the meeting ends\". The notification is about the "
            + "start unless the user names the end, which the event must have. The reminder uses "
            + "the event's own dates, so it moves and repeats "
            + "with the event, and the event's other reminders stay. The note must have a "
            + "#startDate. For a time of its own (\"tomorrow\", \"on Friday at 9\"), use "
            + "create_reminder on the event's note instead. Never change the event's dates to "
            + "make a reminder come at another time. When the call would also turn on other "
            + "reminders of the event that are off now, such as those that #reminder=off keeps "
            + "off, it is refused with their times: ask the user before you turn them on with "
            + "alsoTurnOn. The priority is one for every reminder of the event, and this tool "
            + "does not set it. The result's outlook says whether the reminder will show, as "
            + "for create_reminder: when it is not \"scheduled\", tell the user. With class "
            + "\"due\" it does the same for a task: it reminds at the task's due date (#dueDate, "
            + "#dueTime), or a set time before it. Only when the user asks for a reminder.",
        inputSchema: z.object({
            noteId: z.string().describe("The calendar event's note, or the task's"),
            class: CLASS.optional().describe("\"due\" for the due date of a task. Default "
                + "\"reminder\", for a calendar event"),
            notifyBefore: z.enum([ "start", "end" ]).optional().describe("What the notification "
                + "is about: the start of the event, the default, or its end"),
            minutes: z.number().optional().describe("How long before the start or the end, in "
                + "minutes: 0 or absent for the start or the end itself, 60 for an hour, 1440 for "
                + "a day, at the same time on the day before"),
            alsoTurnOn: z.array(z.object({
                notifyBefore: z.enum([ "start", "end" ]),
                days: z.number(),
                minutes: z.number()
            })).optional().describe("Only after the refusal other-reminders-off, and only when "
                + "the user agreed: the notifications that it lists, copied exactly. Days count "
                + "on the calendar and minutes as elapsed time. Those reminders of the event, off "
                + "now, come on with this one")
        }),
        mutates: true,
        execute: ({ noteId, ...input }) => runTool("create_event_reminder",
            input.class === "due" ? DUE_SENTENCES : EVENT_SENTENCES, () => {
            const note = getLlmNote(noteId);
            if (!note) {
                return refuse("note-not-found");
            }
            if (note.isProtected) {
                return refuse("note-protected");
            }
            const nowMs = Date.now();
            const title = note.getTitleOrProtected();
            const entry = createEventReminder(noteId, input, { source: "program", nowMs });
            return {
                success: true,
                ...toToolReminder(entry, title),
                outlook: readRaiseOutlook(entry.definition, { nowMs }),
                eventReminders: listReminderEntries(noteId)
                    .filter(({ definition }) => isSameSource(definition, entry.definition))
                    .map((own) => toToolReminder(own, title))
            };
        })
    },

    delete_reminder: {
        description: "Remove a reminder by its definition, copied exactly from get_note_reminders, "
            + "search_reminders or a creating tool. It removes the reminder alone, never the "
            + "note. A definition without '@' names a calendar event's own reminders, or with "
            + "'due:' the notifications of a task's due date: all of "
            + "them go, and the event stays in the calendar without reminding, as the task keeps "
            + "its due date. When the user "
            + "asks to remove one of them and the event has more, ask first. The result lists the "
            + "reminders that the note still has. A definition with '@' names a label, and both "
            + "of its notifications go. To give a reminder another date or time, create the new "
            + "one first with onlyIfNew, and remove the old one only when that result's outlook is "
            + "\"scheduled\", and its endOutlook too when the result has one. Only when the user "
            + "asks to remove or change a reminder.",
        inputSchema: z.object({
            definition: z.string().describe("The definition of the reminder, such as "
                + "'reminder:aBcDeFgHiJkL@2027-03-16 14:30 | Call the dentist'")
        }),
        mutates: true,
        execute: ({ definition }) => runTool("delete_reminder", DELETE_SENTENCES, () => {
            const ref = parseReminderDefinition(definition);
            if (!ref) {
                return refuse("invalid-input");
            }
            const note = getLlmNote(ref.noteId);
            if (!note) {
                return refuse("not-found", DELETE_SENTENCES);
            }
            if (note.isProtected) {
                return refuse("note-protected");
            }
            if (!removeReminder(definition)) {
                return refuse("not-found", DELETE_SENTENCES);
            }
            const title = note.getTitleOrProtected();
            return {
                success: true,
                noteId: ref.noteId,
                definition,
                remainingReminders: listReminderEntries(ref.noteId)
                    .map((entry) => toToolReminder(entry, title))
            };
        })
    },

    snooze_reminder: {
        description: "Snooze a reminder that waits in the notification panel: it comes back after "
            + "the given minutes, or after its own snooze duration (snoozeMinutes of "
            + "get_pending_reminders). Pass id and raisedAt exactly as get_pending_reminders gave "
            + "them. Only when the user asks.",
        inputSchema: z.object({
            id: z.string().describe("The id from get_pending_reminders"),
            raisedAt: z.string().describe("The raisedAt from get_pending_reminders"),
            minutes: z.number().optional().describe("How long to snooze, in minutes, such as 60 "
                + "for an hour")
        }),
        mutates: true,
        execute: ({ id, raisedAt, minutes }) => runTool("snooze_reminder", {}, () => {
            const nowMs = Date.now();
            const card = findPendingCard(id, nowMs);
            if ("error" in card) {
                return card;
            }
            const duration = minutes === undefined
                ? undefined
                : formatReminderDuration(minutesToReminderDuration(minutes));
            return toAnswer(snoozeCard(toCardRef(id, raisedAt), { duration },
                { nowMs, source: "program" }), card.noteId);
        })
    },

    dismiss_reminder: {
        description: "Dismiss a reminder that waits in the notification panel, as its Dismiss "
            + "button does: it is done for that date, and a repeating reminder goes on with its "
            + "next date. Pass id and raisedAt exactly as get_pending_reminders gave them. When "
            + "the user gives the next date of what a separate reminder (followsEvent false) is "
            + "about, such as the next expiry, and its asksForReschedule is true, pass "
            + "newStartDate and, if needed, newStartTime: the reminder moves there and keeps its "
            + "other settings. A calendar event's own reminder (followsEvent true) takes no new "
            + "date, which would move the event. When the user wants to be reminded again at "
            + "another time, create that reminder with create_reminder first, and dismiss this "
            + "one only when that result's outlook is \"scheduled\", and its endOutlook too when "
            + "the result has one. When the Dismiss is then "
            + "refused, call get_pending_reminders before you say whether this one still waits. "
            + "Only when the user asks.",
        inputSchema: z.object({
            id: z.string().describe("The id from get_pending_reminders"),
            raisedAt: z.string().describe("The raisedAt from get_pending_reminders"),
            newStartDate: z.string().optional().describe("The next date of the reminder, "
                + "YYYY-MM-DD"),
            newStartTime: z.string().optional().describe("Its time, HH:mm")
        }),
        mutates: true,
        execute: ({ id, raisedAt, newStartDate, newStartTime }) =>
            runTool("dismiss_reminder", DISMISS_SENTENCES, () => {
                const nowMs = Date.now();
                const card = findPendingCard(id, nowMs);
                if ("error" in card) {
                    return card;
                }
                if (newStartDate === undefined && newStartTime !== undefined) {
                    return refuse("invalid-input");
                }
                if (newStartDate !== undefined && card.isProtected) {
                    return refuse("note-protected");
                }
                if (newStartDate !== undefined && card.isEntryDate) {
                    return refuse("moves-event",
                        card.class === "due" ? DUE_DISMISS_SENTENCES : {});
                }
                const start = newStartDate === undefined
                    ? undefined
                    : [ newStartDate, newStartTime ].filter((part) => part !== undefined).join(" ");
                return toAnswer(dismissCard(toCardRef(id, raisedAt), { start },
                    { nowMs, source: "program" }), card.noteId);
            })
    }
});

/**
 * Runs a tool. A refusal of a primitive becomes `{ error, code }` with the sentence of the tool,
 * and any other error is logged by its stack and thrown, so that the transaction of the call rolls
 * back.
 */
function runTool<T extends object>(
    name: string, sentences: Partial<Record<RefusalCode, string>>, run: () => T
): T | ToolRefusal {
    try {
        return run();
    } catch (e) {
        const refusal = toToolRefusal(e, sentences);
        if (refusal) {
            return refusal;
        }
        getLog().error(`A reminder tool failed: ${name}.${getStackFrames(e)}`);
        throw e;
    }
}

/** The refusal of an error of the primitives, `null` for another error and for `internal`. */
function toToolRefusal(
    e: unknown, sentences: Partial<Record<RefusalCode, string>>
): ToolRefusal | null {
    const isRefusal = e instanceof ReminderApiError || e instanceof ReminderAnswerError;
    if (!isRefusal || e.code === "internal") {
        return null;
    }
    if (e instanceof ReminderApiError && e.code === "other-reminders-off") {
        return { error: describeTurnedOn(e.turnedOn), code: e.code };
    }
    const refusal = refuse(e.code, sentences);
    if (e.code === "date-passed") {
        const { date, time, weekday, timeZone } = readReminderClock(Date.now());
        refusal.error += ` It is now ${weekday} ${date} ${time} in ${timeZone}.`;
    }
    return refusal;
}

function refuse(
    code: RefusalCode, sentences: Partial<Record<RefusalCode, string>> = {}
): ToolRefusal {
    return { error: sentences[code] ?? SENTENCES[code], code };
}

/**
 * The sentence of `other-reminders-off`: the reminders that the call would turn on, in words and
 * as the items that `alsoTurnOn` takes.
 */
function describeTurnedOn(turnedOn: EventNotice[]) {
    const words = turnedOn.map(describeNotice);
    const reminders = words.length === 1
        ? `the event's reminder ${words[0]}, which is off now`
        : `the event's reminders ${words.slice(0, -1).join(", ")} and ${words.at(-1)}, which `
            + "are off now";
    const items = JSON.stringify(turnedOn.map(({ notifyBefore, days, minutes }) =>
        ({ notifyBefore, days, minutes })));
    return `This call would also turn on ${reminders}, as #reminder=off on the event can keep `
        + `it. Ask the user. If they agree, call again with alsoTurnOn ${items}.`;
}

/**
 * A notification in words: "at the start", "10 minutes before the start", "at the end", "1 day
 * before the end (counted on the calendar)".
 */
function describeNotice({ notifyBefore, days, minutes }: EventNotice) {
    if (days === 0 && minutes === 0) {
        return `at the ${notifyBefore}`;
    }
    const parts: string[] = [];
    if (days > 0) {
        parts.push(countOf(days, "day"));
    }
    if (minutes > 0) {
        parts.push(minutes % 60 === 0 ? countOf(minutes / 60, "hour") : countOf(minutes, "minute"));
    }
    return `${parts.join(" and ")} before the ${notifyBefore}`
        + (days > 0 ? " (counted on the calendar)" : "");
}

function countOf(count: number, unit: string) {
    return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** The reminder of an entry for the model, when the model can see its note. */
function toVisibleReminder(entry: ReminderEntry) {
    const note = getLlmNote(entry.info.noteId);
    return note ? [ toToolReminder(entry, note.getTitleOrProtected()) ] : [];
}

/**
 * A reminder as a tool returns it: the object of the methods with the title of its note, whether
 * it follows its event, its lead time as days and minutes, and whether `create_reminder` writes it
 * back as it is from its fields.
 */
function toToolReminder({ info, definition }: ReminderEntry, title: string) {
    const { noteId, definition: text, ...fields } = info;
    const { leadTime } = definition.schedule;
    const followsEvent = definition.shorthandAttributeId === null;
    return {
        noteId,
        title,
        definition: text,
        followsEvent,
        isCopyable: !followsEvent && isCopyable({ info, definition }),
        ...fields,
        leadTime: leadTime.days > 0 || leadTime.minutes > 0 ? { ...leadTime } : undefined
    };
}

/**
 * Whether `create_reminder` writes a shorthand back as it is from its fields: no anchor, no
 * progress flag, no hours that its minutes turn into days, a value within the length of a label,
 * and no notification that another reminder of the note gives.
 */
function isCopyable({ info, definition }: ReminderEntry) {
    const { notices, snooze } = definition;
    const hasDayOfHours = [ notices.start, notices.end, snooze ].some((duration) =>
        duration !== "off" && duration !== null && duration.minutes >= MINUTES_PER_DAY);
    return !definition.anchorId && !definition.tracksOngoingProgress && !hasDayOfHours
        && formatReminderValue(info).length <= SHORTHAND_MAX_LENGTH
        && !sharesNotification(definition);
}

/** The notification about the end of a reminder whose result describes the one about the start. */
function findEndOf({ definition }: ReminderEntry) {
    if (definition.edge !== "start" || !definition.hasEndNotification) {
        return undefined;
    }
    return listReminderEntries(definition.noteId).find((entry) =>
        isSameSource(entry.definition, definition) && entry.definition.edge === "end");
}

/** The cards of reminders that wait for an answer, of the notes that the model can see. */
function readWaitingCards(nowMs: number) {
    const notifications = getNotificationService()
        .list({ category: "reminder" }, { isPublicOnly: true, nowMs });
    return notifications.flatMap((notification) => {
        const card = isReminderCardId(notification.id) ? readCard(notification.id, { nowMs }) : null;
        const note = card?.isWaiting ? getLlmNote(card.noteId) : null;
        if (!card || !note) {
            return [];
        }
        return [ {
            id: card.id,
            raisedAt: card.raisedAt,
            noteId: card.noteId,
            title: note.getTitleOrProtected(),
            class: card.class,
            description: notification.description,
            ...splitOccurrence(card.occurrence),
            notifyBefore: card.notifyBefore,
            followsEvent: card.isEntryDate,
            asksForReschedule: card.asksForReschedule,
            snoozeMinutes: readMinutes(card.snooze)
        } ];
    });
}

/**
 * The card that an answer names, when the view shows a reminder's card under the ID and the model
 * can see its note. A read-only database is refused first.
 */
function findPendingCard(id: string, nowMs: number) {
    if (config.General.readOnly) {
        return refuse("read-only");
    }
    const card = isReminderCardId(id) ? readCard(id, { nowMs }) : null;
    const note = card ? getLlmNote(card.noteId) : null;
    if (!card || !note) {
        return refuse("not-found");
    }
    return {
        noteId: card.noteId, class: card.class, isEntryDate: card.isEntryDate,
        isProtected: note.isProtected
    };
}

/** The result of an answer: what was answered, in the reminder zone. */
function toAnswer(outcome: AnswerOutcome, noteId: string) {
    if (outcome.outcome !== "answered") {
        return refuse(outcome.outcome);
    }
    const { answer, occurrence, until, start } = outcome.result;
    const untilMs = until === undefined ? null : parseUtcDateTime(until);
    return {
        success: true,
        noteId,
        answer,
        ...splitOccurrence(occurrence),
        until: untilMs === null ? undefined : formatInZone(untilMs),
        newStart: start
    };
}

/** The current minute in the reminder zone, in UTC while no zone is set or known. */
function readReminderClock(nowMs: number) {
    const name = readStoredOption("reminderTimeZone");
    const zone = getReminderZone(name);
    const local = (zone ?? new ReminderZone("UTC")).toLocalMinutes(nowMs);
    const { date, time } = splitOccurrence(formatLocalDateTime(local, true));
    return {
        date,
        time,
        weekday: WEEKDAYS[getWeekday(Math.floor(local / MINUTES_PER_DAY))],
        timeZone: zone ? name : "UTC",
        isTimeZoneSet: zone !== null
    };
}

/** An instant as `YYYY-MM-DD HH:mm` in the reminder zone. */
function formatInZone(instantMs: number) {
    const zone = getReminderZone(readStoredOption("reminderTimeZone")) ?? new ReminderZone("UTC");
    return formatLocalDateTime(zone.toLocalMinutes(instantMs), true).replace("T", " ");
}

/** The date and the time of an occurrence, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
function splitOccurrence(occurrence: string) {
    const [ date, time ] = occurrence.split("T");
    return { date, time };
}

/** Minutes after midnight as `HH:mm`. */
function formatTime(minutes: number) {
    return formatLocalDateTime(minutes, true).substring("1970-01-01T".length);
}

/** The minutes of a duration as `readCard()` formats it, such as `10m` or `1d`. */
function readMinutes(text: string) {
    const duration = parseReminderDuration(text, "snooze");
    return duration && reminderDurationToMinutes(duration);
}
