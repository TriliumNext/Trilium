/**
 * @module
 *
 * The methods of reminders that scripts, the internal routes and ETAPI share: create a reminder
 * from its fields, find the reminders that have an occurrence in a range, list those of a note,
 * and remove the labels that a definition names. A reminder stays its labels, and nothing else is
 * stored. A write changes labels of the named note alone, every check comes before the first
 * write, and the writes of a call go into one transaction. Each method serves every class of
 * reminders; an input that names none is about the class `reminder`.
 */

import { compareText, isPlainObject } from "@triliumnext/commons";
import {
    formatReminderDefinition,
    parseReminderDefinition,
    type ReminderApiErrorCode,
    type ReminderEdge,
    type ReminderInfo,
    type ReminderOccurrenceInfo,
    type SeenReminderLabel
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    DEFAULT_REMINDER_CLASS,
    findReminderClass,
    getReminderClass,
    type ReminderClass,
    type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    formatReminderDuration,
    minutesToReminderDuration,
    parseReminderNotice,
    REMINDER_DURATION_MAX_DAYS,
    type ReminderDuration,
    reminderDurationToMinutes,
    type ReminderNotice
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
    type EventDates,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { createLabelReader } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    MINUTES_PER_DAY,
    parseExistingDate,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { parseSimpleRule } from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import {
    formatReminderShorthand,
    getReminderMode,
    parseReminderShorthand,
    type ReminderPriority,
    type ShorthandFields,
    type ShorthandReminder
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import config from "../config.js";
import eventService from "../events.js";
import ReminderComparisonExp, {
    type QueriedReminder,
    ReminderQueryState
} from "../search/expressions/reminder_comparison.js";
import SearchContext from "../search/search_context.js";
import { applySearchContext } from "../search/services/parse.js";
import { parseDateRange, type ProcessClock } from "../search/services/date_range.js";
import { loadNeededInfoFromDatabase } from "../search/services/search.js";
import type { SearchParams } from "../search/services/types.js";
import { getSql } from "../sql/index.js";
import {
    type DefinitionSettings,
    getEndAnchor,
    isTakenAsTemplate,
    keepsEventLabels,
    MAX_REMINDERS_PER_KIND,
    type NoteReminders,
    readAllDayTime,
    readDefinitionSettings,
    readNoteReminders,
    readRemindersFrom,
    type ReminderDefinition,
    type ReminderRow,
    type SkipReason,
    walkReminderNote
} from "./definitions.js";
import { walkNoteAttributes } from "./label_walk.js";
import {
    getAnchorOffset, getReminderSchedule, isSuppressed, withoutLastingPause
} from "./schedule.js";
import { getReminderZone, ReminderZone } from "./zone.js";

/** A notification of a calendar entry's own reminder: its edge and its lead time. */
export interface EventNotice extends ReminderDuration {
    notifyBefore: ReminderEdge;
}

/** A refusal of a method of reminders. Its message is its code. */
export class ReminderApiError extends Error {
    constructor(
        readonly code: ReminderApiErrorCode,
        /** For `other-reminders-off`: the notifications that the call turns on. */
        readonly turnedOn: EventNotice[] = []
    ) {
        super(code);
        this.name = "ReminderApiError";
    }
}

/** Who writes a reminder, and the conditions of the write. */
export interface ReminderWriteContext {
    /** A script, or a program: an ETAPI client or an AI tool. */
    source: "script" | "program";
    /** The moment of the call. Default: now. */
    nowMs?: number;
    /** For `createReminderEntry()`: refuses a key that a reminder of the note has already. */
    onlyIfNew?: boolean;
    /** For `createReminderEntry()`: the definition of the reminder that the call rewrites. */
    updates?: string;
}

/** A reminder with the definition that the service reads it from. */
export interface ReminderEntry {
    info: ReminderInfo;
    definition: ReminderDefinition;
}

/** The label writes of one call, which `applyEdits()` models and `writeEdits()` makes. */
interface LabelEdits {
    /** The labels to delete, by attribute ID. */
    deleted: string[];
    /** New values of labels, by attribute ID. */
    changed: { attributeId: string; value: string }[];
    /** New labels of the note, not inheritable, after its own attributes. */
    added: { name: string; value: string }[];
}

/** The parameters of a query, checked. */
interface QueryParams {
    /** `null` for the reminders of every class. */
    reminderClass: ReminderClassName | null;
    includeDismissed: boolean;
    includeAdvanceNotification: boolean;
    startsAfter: string | null;
    limit: number | null;
    isDescending: boolean;
    /** Whether the notes are ordered by a property, and the reminders of each note follow it. */
    isOrderedByNote: boolean;
    searchParams: SearchParams;
}

/** The fields that `createReminder()` takes. */
const INPUT_FIELDS = new Set([
    "class", "startDate", "startTime", "endDate", "endTime", "recurrence", "description",
    "notifyBeforeStartMinutes", "notifyBeforeEndMinutes", "priority", "snoozeMinutes",
    "askForReschedule", "trackOngoingProgress"
]);
/** The fields that need a part which a class can lack. */
const FIELDS_OF_PARTS: Record<string, (reminderClass: ReminderClass) => boolean> = {
    endDate: ({ dates }) => dates.endDate !== null,
    endTime: ({ dates }) => dates.endTime !== null,
    notifyBeforeEndMinutes: ({ labels }) => labels.notifyBeforeEnd !== undefined,
    trackOngoingProgress: ({ labels }) => labels.trackOngoingProgress !== undefined
};
/** The fields of a returned reminder that `createReminder()` ignores, so that it takes a copy. */
const READ_ONLY_FIELDS = new Set([
    "noteId", "definition", "occurrence", "notifyBefore", "isSuppressed"
]);
const SKIP_CODES: Record<SkipReason, ReminderApiErrorCode> = {
    missing: "note-not-found",
    hidden: "note-hidden",
    unread: "note-unreadable",
    template: "note-template",
    archived: "note-archived"
};
const EVENT_INPUT_FIELDS = new Set([ "class", "notifyBefore", "minutes", "alsoTurnOn" ]);
const NO_LEAD_TIME: ReminderDuration = { days: 0, minutes: 0 };
const AT_START: EventNotice = { notifyBefore: "start", ...NO_LEAD_TIME };
const SCRIPT: ReminderWriteContext = { source: "script" };
const MAX_MINUTES = REMINDER_DURATION_MAX_DAYS * MINUTES_PER_DAY;
const MS_PER_DAY = MINUTES_PER_DAY * 60_000;
const ARROW = /->|→/;

/**
 * Gives a note a reminder as a label in the shorthand form, `#reminder` or that of its class, or
 * writes the value into the label of the reminder that shares a notification with it. Returns the
 * reminder as the note has it afterwards: its notification about the start, or about the end
 * without one.
 */
export function createReminder(noteId: unknown, input: unknown): ReminderInfo {
    return createReminderEntry(noteId, input).info;
}

/**
 * `createReminder()` for a caller with a context, which also returns the definition. A program is
 * refused a reminder that would never show (`date-passed`), except one that the note has already.
 */
export function createReminderEntry(
    noteId: unknown, input: unknown, context: ReminderWriteContext = SCRIPT
): ReminderEntry {
    checkWritable();
    if (typeof noteId !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    const reminderClass = readInputClass(input);
    const updated = readUpdated(noteId, reminderClass, context);
    const fields = readFields(input, reminderClass);
    const value = formatReminderShorthand(fields, reminderClass);
    checkReadBack(value, fields, reminderClass);

    const { list, note, settings } = readNote(noteId);
    const keys = readKeys(noteId, reminderClass.name, value, settings);
    const owners = findOwners(note, keys);
    if (context.onlyIfNew && owners.length > 0) {
        throw new ReminderApiError(owners.includes(null) ? "already-defined" : "reminder-exists");
    }
    // The call takes no notification from another reminder, and rewrites one label at most.
    const [ owner ] = owners;
    if (owners.length > 1 || owner === null
        || (owner !== undefined && !ownsItsKeys(noteId, note, owner, settings))) {
        throw new ReminderApiError("already-defined");
    }
    const label = owner === undefined ? null : becca.getAttributeOrThrow(owner);
    // The reminder of the keys must still have the label value that the caller read.
    if (updated !== null && label?.value !== updated) {
        throw new ReminderApiError("reminder-changed");
    }
    if (label?.value === value) {
        return toEntry(findFirst(note.reminders, label.attributeId));
    }

    const edits: LabelEdits = label
        ? { deleted: [], changed: [ { attributeId: label.attributeId, value } ], added: [] }
        : { deleted: [], changed: [], added: [ { name: reminderClass.name, value } ] };
    if (isTakenAsTemplate(noteId) || (label?.isInheritable && hasChildren(noteId))) {
        throw new ReminderApiError("shared-labels");
    }

    const planned = applyEdits(noteId, list, edits);
    const after = readRemindersFrom(noteId, planned, settings);
    const plannedId = label?.attributeId ?? "";
    const created = after.reminders.filter(({ shorthandAttributeId }) =>
        shorthandAttributeId === plannedId);
    // The written label owns every key of its value; a 51st label is not read.
    if (!keys.every((key) => created.some((reminder) => reminder.key === key))) {
        throw new ReminderApiError("reminder-limit");
    }
    if (!keepsEventLabels(list, planned)) {
        throw new ReminderApiError("calendar-labels");
    }
    checkRaised(created, settings, context);

    writeEdits(noteId, edits);
    return toEntry(readWritten(noteId, created[0]));
}

/**
 * Gives a calendar entry its own reminder, at its start or its end, or a lead time before either,
 * and keeps the entry's other reminders: the inverse of the removal of the longhand. With the
 * class `due`, a task gets one at its due date. A reminder that the call also turns on, such as
 * one that the entry's `#reminder=off` kept off, must be in `alsoTurnOn`. Returns the new reminder
 * with its definition.
 */
export function createEventReminder(
    noteId: unknown, input: unknown, context: ReminderWriteContext = SCRIPT
): ReminderEntry {
    checkWritable();
    if (typeof noteId !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    const { reminderClass, notice, alsoTurnOn } = readEventInput(input);
    const { list, note, settings } = readNote(noteId);
    const dates = readEventLabels(readerOf(list), reminderClass);
    if (dates.startDate === null) {
        throw new ReminderApiError("no-start-date");
    }
    if (notice.notifyBefore === "end" && isWithoutEnd({ ...dates, startDate: dates.startDate })) {
        throw new ReminderApiError("no-end");
    }
    const present = findLonghand(note.reminders, reminderClass, notice);
    if (present) {
        return toEntry(present);
    }

    const edits = planEventEdits(noteId, list, note, { reminderClass, notice }, settings);
    const planned = applyEdits(noteId, list, edits);
    const created = checkEventReminders(noteId, note, planned,
        { reminderClass, notice, alsoTurnOn }, settings);
    if (!keepsEventLabels(list, planned)) {
        throw new ReminderApiError("calendar-labels");
    }
    checkRaised([ created ], settings, context);

    writeEdits(noteId, edits);
    return toEntry(readWritten(noteId, created));
}

/**
 * The reminders that have an occurrence in the range, each with the earliest occurrence that
 * counts: by its span, or with `includeAdvanceNotification` by its advance time, not dismissed
 * unless `includeDismissed` is set, and starting after `startsAfter`. They are ordered by their
 * occurrence, or by a property of their notes with `orderBy`.
 */
export function findReminders(range: unknown, params: unknown = {}): ReminderInfo[] {
    return findReminderEntries(range, params).map(({ info }) => info);
}

/** `findReminders()`, which also gives the definition of each reminder. */
export function findReminderEntries(range: unknown, params: unknown = {}): ReminderEntry[] {
    if (typeof range !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    const query = readQueryParams(params);
    // One state for the call, so that `NOW` names one minute and each note is read once.
    const state = new ReminderQueryState();
    const clock = state.getClock();
    const parsed = parseDateRange(range, clock);
    if ("fault" in parsed) {
        throw new ReminderApiError(parsed.fault === "end-before-start"
            ? "end-before-start"
            : "invalid-range");
    }
    const startsAfter = query.startsAfter === null
        ? null
        : readStartsAfter(query.startsAfter, clock);

    const searchContext = new SearchContext(query.searchParams);
    const { reminderClass, includeDismissed, includeAdvanceNotification } = query;
    const comparison = new ReminderComparisonExp(parsed.range, state, {
        reminderClass, query: { includeDismissed, includeAdvanceNotification, startsAfter }
    });
    const expression = applySearchContext(searchContext, [ comparison ]);
    if (searchContext.dbLoadNeeded) {
        loadNeededInfoFromDatabase();
    }
    const { notes } = expression.execute(becca.getAllNoteSet(), { noteIdToNotePath: {} },
        searchContext);

    let found: QueriedReminder[];
    if (query.isOrderedByNote) {
        found = notes.flatMap((note) => [ ...comparison.getFound(note.noteId) ].sort(compareFound));
    } else {
        const sign = query.isDescending ? -1 : 1;
        found = notes.flatMap((note) => comparison.getFound(note.noteId))
            .sort((a, b) => sign * compareFound(a, b));
    }
    const allDayTime = state.getAllDayTime();
    return (query.limit ? found.slice(0, query.limit) : found).map((reminder) => ({
        info: toReminderInfo(reminder.definition, toOccurrenceInfo(reminder, allDayTime)),
        definition: reminder.definition
    }));
}

/** The reminders of a note as the service reads them, or none for a note that takes none. */
export function listReminders(noteId: unknown): ReminderInfo[] {
    return listReminderEntries(noteId).map(({ info }) => info);
}

/** `listReminders()`, which also gives the definition of each reminder. */
export function listReminderEntries(noteId: unknown): ReminderEntry[] {
    if (typeof noteId !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    return readNoteReminders(noteId, readDefinitionSettings()).reminders.map(toEntry);
}

/**
 * Removes the reminders that a definition names. Returns whether the note changed: `false` for a
 * definition that matches nothing, an unknown note among them. With `isUnscheduledIncluded`, a
 * longhand goes whenever the reminders dialog lists it, also one that gives no reminder, such as
 * one with both notifications off, on an archived note or with dates that do not read. With
 * `expectedLabels`, a longhand whose reminder labels differ from them stays.
 */
export function removeReminder(
    definition: unknown, isUnscheduledIncluded: unknown = false, expectedLabels?: unknown
): boolean {
    checkWritable();
    const ref = typeof definition === "string" ? parseReminderDefinition(definition) : null;
    if (!ref || typeof isUnscheduledIncluded !== "boolean") {
        throw new ReminderApiError("invalid-input");
    }
    const expected = readSeenLabels(expectedLabels);
    if (!becca.notes[ref.noteId]) {
        return false;
    }
    const reminderClass = getReminderClass(ref.reminderClass);
    return ref.value === null
        ? removeLonghand(ref.noteId, reminderClass, isUnscheduledIncluded, expected)
        : removeShorthand(ref.noteId, reminderClass, ref.value);
}

/**
 * The object of a reminder: its fields as its labels write them, with the description trimmed,
 * an option that the reminder ignores left out, and each field at its default left out.
 */
export function toReminderInfo(
    definition: ReminderDefinition, occurrence?: ReminderOccurrenceInfo
): ReminderInfo {
    const { reminderClass, noteId, shorthandValue, dates, notices } = definition;
    const info: ReminderInfo = {
        noteId,
        ...(getReminderClass(reminderClass).isDefault ? {} : { class: reminderClass }),
        definition: formatReminderDefinition(reminderClass, noteId, shorthandValue),
        notifyBefore: definition.edge,
        startDate: dates.startDate
    };
    if (dates.startTime) {
        info.startTime = dates.startTime;
    }
    if (dates.endDate) {
        info.endDate = dates.endDate;
    }
    if (dates.endTime) {
        info.endTime = dates.endTime;
    }
    if (definition.recurrence) {
        info.recurrence = definition.recurrence;
    }
    const description = definition.description?.trim();
    if (description) {
        info.description = description;
    }
    if (notices.start === "off") {
        info.notifyBeforeStartMinutes = false;
    } else if (reminderDurationToMinutes(notices.start) > 0) {
        info.notifyBeforeStartMinutes = reminderDurationToMinutes(notices.start);
    }
    if (notices.end !== "off") {
        info.notifyBeforeEndMinutes = reminderDurationToMinutes(notices.end);
    }
    if (definition.priority !== "medium") {
        info.priority = definition.priority;
    }
    if (definition.snooze) {
        info.snoozeMinutes = reminderDurationToMinutes(definition.snooze);
    }
    if (definition.asksForReschedule) {
        info.askForReschedule = true;
    }
    if (definition.tracksOngoingProgress) {
        info.trackOngoingProgress = true;
    }
    if (isSuppressedNow(definition)) {
        info.isSuppressed = true;
    }
    if (occurrence) {
        info.occurrence = occurrence;
    }
    return info;
}

/** Whether the task of a reminder is closed, and no occurrence is left that notifies. */
function isSuppressedNow({ schedule }: ReminderDefinition) {
    // Most notes have no pause, for which no option is read.
    if (!schedule.pauses?.some(({ untilMs }) => untilMs === null)) {
        return false;
    }
    const settings = readDefinitionSettings();
    return isSuppressed(schedule, {
        zone: getReminderZone(settings.zone) ?? new ReminderZone("UTC"),
        allDayTime: readAllDayTime(settings.allDayTime)
    });
}

/**
 * The label value that `createReminder()` writes for the fields, which can be longer than the
 * label that they were read from.
 */
export function formatReminderValue(input: unknown) {
    const reminderClass = readInputClass(input);
    return formatReminderShorthand(readFields(input, reminderClass), reminderClass);
}

/**
 * Whether the label of a shorthand reminder gives a notification whose key another reminder of
 * the note owns. Its object has that notification in its fields.
 */
export function sharesNotification({ noteId, shorthandAttributeId }: ReminderDefinition) {
    if (shorthandAttributeId === null) {
        return false;
    }
    const settings = readDefinitionSettings();
    const note = readNoteReminders(noteId, settings);
    return !ownsItsKeys(noteId, note, shorthandAttributeId, settings);
}

/** Refuses a write on a read-only database. The SQL layer skips each write there silently. */
function checkWritable() {
    if (config.General.readOnly) {
        throw new ReminderApiError("read-only");
    }
}

/** The class that an input names in its field `class`, the default one without the field. */
function readInputClass(input: unknown): ReminderClass {
    return (isPlainObject(input) ? readClass(input.class) : null) ?? DEFAULT_REMINDER_CLASS;
}

/** A class by its name, `null` without one. */
function readClass(value: unknown): ReminderClass | null {
    if (value === undefined) {
        return null;
    }
    const reminderClass = typeof value === "string" ? findReminderClass(value) : null;
    if (!reminderClass) {
        throw new ReminderApiError("invalid-input");
    }
    return reminderClass;
}

/** The fields of a call, each checked by the grammar of its label, in the form of a shorthand. */
function readFields(input: unknown, reminderClass: ReminderClass): ShorthandFields {
    if (!isPlainObject(input)) {
        throw new ReminderApiError("invalid-input");
    }
    for (const [ name, value ] of Object.entries(input)) {
        const isKnown = INPUT_FIELDS.has(name) || READ_ONLY_FIELDS.has(name);
        if (!isKnown || (value !== undefined && FIELDS_OF_PARTS[name]?.(reminderClass) === false)) {
            throw new ReminderApiError("invalid-input");
        }
    }
    const startDate = readDate(input.startDate);
    if (startDate === null) {
        throw new ReminderApiError("invalid-input");
    }

    const dates = {
        startDate,
        endDate: readDate(input.endDate),
        startTime: readTime(input.startTime),
        endTime: readTime(input.endTime)
    };
    const fields: ShorthandFields = {
        dates,
        recurrence: readRule(input.recurrence),
        notifyBeforeStart: readNotice(input.notifyBeforeStartMinutes, NO_LEAD_TIME),
        notifyBeforeEnd: readNotice(input.notifyBeforeEndMinutes, "off"),
        priority: readPriority(input.priority),
        snooze: readMinutes(input.snoozeMinutes, 1),
        description: readText(input.description),
        asksForReschedule: readFlag(input.askForReschedule),
        tracksOngoingProgress: readFlag(input.trackOngoingProgress)
    };
    // Each date reads, so only an end before the start is left.
    const checked = checkEventDates(dates);
    if ("fault" in checked) {
        throw new ReminderApiError("end-before-start");
    }
    // A label ignores a notice of the end of an event without one, so the call refuses it.
    if (fields.notifyBeforeEnd !== "off" && getEndAnchor(checked.times) === null) {
        throw new ReminderApiError("no-end");
    }
    if (fields.notifyBeforeStart === "off" && fields.notifyBeforeEnd === "off") {
        throw new ReminderApiError("no-notification");
    }
    return fields;
}

/** A notice in minutes: a lead time, `false` for `off`, or `fallback` without the field. */
function readNotice(value: unknown, fallback: ReminderNotice): ReminderNotice {
    if (value === false) {
        return "off";
    }
    return readMinutes(value, 0) ?? fallback;
}

function readPriority(value: unknown): ReminderPriority {
    if (value === undefined) {
        return "medium";
    }
    if (value !== "low" && value !== "medium" && value !== "high") {
        throw new ReminderApiError("invalid-input");
    }
    return value;
}

function readDate(value: unknown) {
    if (value === undefined) {
        return null;
    }
    if (typeof value !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    if (parseExistingDate(value) === null) {
        throw new ReminderApiError("invalid-date");
    }
    return value;
}

/** A time `H:mm` or `HH:mm`, written with two digits. */
function readTime(value: unknown) {
    if (value === undefined) {
        return null;
    }
    if (typeof value !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    if (parseLocalTime(value) === null) {
        throw new ReminderApiError("invalid-time");
    }
    return value.padStart(5, "0");
}

/** A rule that `parseSimpleRule()` reads, written trimmed. Such a rule has no space and no bar. */
function readRule(value: unknown) {
    if (value === undefined) {
        return null;
    }
    if (typeof value !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    if (!parseSimpleRule(value)) {
        throw new ReminderApiError("unsupported-rule");
    }
    return value.trim();
}

/**
 * A whole number of minutes from `min` to 366 days, as days and minutes: each 1,440 minutes are
 * a calendar day. `null` without the field.
 */
function readMinutes(value: unknown, min: number): ReminderDuration | null {
    if (value === undefined) {
        return null;
    }
    if (typeof value !== "number") {
        throw new ReminderApiError("invalid-input");
    }
    if (!Number.isInteger(value) || value < min || value > MAX_MINUTES) {
        throw new ReminderApiError("invalid-duration");
    }
    return minutesToReminderDuration(value);
}

/** A description, trimmed; an empty one is none. */
function readText(value: unknown) {
    if (value === undefined) {
        return null;
    }
    if (typeof value !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    return value.trim() || null;
}

function readFlag(value: unknown) {
    if (value === undefined) {
        return false;
    }
    if (typeof value !== "boolean") {
        throw new ReminderApiError("invalid-input");
    }
    return value;
}

/**
 * Reads the built value back. Past the checks of the fields, only a long description can make it
 * fail, as `too-long`; any other fault, or a field that reads back otherwise, is a defect.
 */
function checkReadBack(value: string, fields: ShorthandFields, reminderClass: ReminderClass) {
    const result = parseReminderShorthand(value, reminderClass);
    if ("fault" in result) {
        throw new ReminderApiError(result.fault === "too-long" ? "too-long" : "internal");
    }
    if (!isSameFields(result.reminder, fields)) {
        throw new ReminderApiError("internal");
    }
}

function isSameFields(read: ShorthandReminder, fields: ShorthandFields) {
    return read.dates.startDate === fields.dates.startDate
        && read.dates.startTime === fields.dates.startTime
        && read.dates.endDate === fields.dates.endDate
        && read.dates.endTime === fields.dates.endTime
        && read.recurrence === fields.recurrence
        && isSameNotice(read.notifyBeforeStart, fields.notifyBeforeStart)
        && isSameNotice(read.notifyBeforeEnd, fields.notifyBeforeEnd)
        && read.priority === fields.priority
        && isSameDuration(read.snooze, fields.snooze)
        && read.asksForReschedule === fields.asksForReschedule
        && read.tracksOngoingProgress === fields.tracksOngoingProgress
        && read.description === fields.description
        && read.anchorId === null;
}

/** A note that takes reminders, with its walked attributes; a refusal with the reason otherwise. */
function readNote(noteId: string) {
    const list = walkReminderNote(noteId);
    if (typeof list === "string") {
        throw new ReminderApiError(SKIP_CODES[list]);
    }
    const settings = readDefinitionSettings();
    const note: NoteReminders = readRemindersFrom(noteId, list, settings);
    if (note.skipped) {
        throw new ReminderApiError(SKIP_CODES[note.skipped]);
    }
    return { list, note, settings };
}

/** The keys of a shorthand value, one or two, read as the service reads that label alone. */
function readKeys(noteId: string, name: string, value: string, settings: DefinitionSettings) {
    return readRemindersFrom(noteId, [ toNewRow(noteId, name, value) ], settings)
        .reminders.map(({ key }) => key);
}

/**
 * The sources that own keys among the reminders of a note, each once, in the order of the note:
 * the attribute ID of a label, or `null` for the longhand. A key belongs to one class, and so to
 * the longhand of that class. The longhand of a series that moved owns two keys.
 */
function findOwners(note: NoteReminders, keys: string[]) {
    const owners: (string | null)[] = [];
    for (const { key, fieldsKey, shorthandAttributeId } of note.reminders) {
        if ((keys.includes(key) || keys.includes(fieldsKey))
            && !owners.includes(shorthandAttributeId)) {
            owners.push(shorthandAttributeId);
        }
    }
    return owners;
}

/** Whether a label owns every key of its value, none of them taken by another source. */
function ownsItsKeys(
    noteId: string, note: NoteReminders, attributeId: string, settings: DefinitionSettings
) {
    const { name, value } = becca.getAttributeOrThrow(attributeId);
    const keys = readKeys(noteId, name, value, settings);
    return keys.every((key) => note.reminders.some((reminder) =>
        reminder.key === key && reminder.shorthandAttributeId === attributeId));
}

/** The first reminder of a label: its notification about the start, or else about the end. */
function findFirst(reminders: ReminderDefinition[], attributeId: string) {
    const first = reminders.find(({ shorthandAttributeId }) => shorthandAttributeId === attributeId);
    /* v8 ignore next 3 -- the label owns a key of the note */
    if (!first) {
        throw new ReminderApiError("internal");
    }
    return first;
}

function hasChildren(noteId: string) {
    return becca.getNoteOrThrow(noteId).hasChildren();
}

/**
 * The label value of the reminder that `updates` names, or `null` without it. `invalid-input`
 * with `onlyIfNew`, and for a definition of another note, of another class than the call or of the
 * longhand.
 */
function readUpdated(
    noteId: string, { name }: ReminderClass, { onlyIfNew, updates }: ReminderWriteContext
) {
    if (updates === undefined) {
        return null;
    }
    const ref = onlyIfNew ? null : parseReminderDefinition(updates);
    if (!ref || ref.noteId !== noteId || ref.reminderClass !== name || ref.value === null) {
        throw new ReminderApiError("invalid-input");
    }
    return ref.value;
}

/**
 * Refuses, for a program, a reminder that the service would never raise: with its labels written
 * now, none of the occurrences of its notifications ends after now (design 6.1). A reminder of a
 * closed task that waits for the task to be reopened is none of these.
 */
function checkRaised(
    definitions: ReminderDefinition[], settings: DefinitionSettings,
    context: ReminderWriteContext
) {
    if (context.source !== "program") {
        return;
    }
    const nowMs = context.nowMs ?? Date.now();
    const isFinished = definitions.every(({ schedule }) =>
        getReminderSchedule(withoutLastingPause(schedule), {
            zone: getReminderZone(settings.zone) ?? new ReminderZone("UTC"),
            allDayTime: readAllDayTime(settings.allDayTime),
            answer: null,
            effectiveSinceMs: nowMs,
            nowMs
        }).isFinished);
    if (isFinished) {
        throw new ReminderApiError("date-passed");
    }
}

/** The reminder of a key as the note has it after a write, with the dates of the written rows. */
function readWritten(noteId: string, planned: ReminderDefinition) {
    const written = readNoteReminders(noteId, readDefinitionSettings()).reminders
        .find(({ key }) => key === planned.key);
    /* v8 ignore next -- the write leaves the labels that were planned */
    return written ?? planned;
}

function toEntry(definition: ReminderDefinition): ReminderEntry {
    return { info: toReminderInfo(definition), definition };
}

/** The input of `createEventReminder()`: the notification asked for, and those of `alsoTurnOn`. */
function readEventInput(input: unknown) {
    if (!isPlainObject(input)) {
        throw new ReminderApiError("invalid-input");
    }
    for (const name of Object.keys(input)) {
        if (!EVENT_INPUT_FIELDS.has(name)) {
            throw new ReminderApiError("invalid-input");
        }
    }
    const leadTime = readMinutes(input.minutes, 0) ?? NO_LEAD_TIME;
    return {
        reminderClass: readInputClass(input),
        notice: { notifyBefore: readEdge(input.notifyBefore ?? "start"), ...leadTime },
        alsoTurnOn: readEventNotices(input.alsoTurnOn)
    };
}

function readEdge(value: unknown): ReminderEdge {
    if (value !== "start" && value !== "end") {
        throw new ReminderApiError("invalid-input");
    }
    return value;
}

/**
 * Notifications as an edge, days and minutes: whole numbers that give at most 366 days together.
 */
function readEventNotices(value: unknown): EventNotice[] {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new ReminderApiError("invalid-input");
    }
    return value.map((item: unknown) => {
        if (!isPlainObject(item) || Object.keys(item).some((name) =>
            name !== "notifyBefore" && name !== "days" && name !== "minutes")) {
            throw new ReminderApiError("invalid-input");
        }
        const { days, minutes } = item;
        if (typeof days !== "number" || typeof minutes !== "number") {
            throw new ReminderApiError("invalid-input");
        }
        if (!Number.isInteger(days) || !Number.isInteger(minutes) || days < 0 || minutes < 0
            || days * MINUTES_PER_DAY + minutes > MAX_MINUTES) {
            throw new ReminderApiError("invalid-duration");
        }
        return { notifyBefore: readEdge(item.notifyBefore), days, minutes };
    });
}

/** Whether the dates of an entry give an event without an end. Dates that do not read have none. */
function isWithoutEnd(dates: EventDates) {
    const checked = checkEventDates(dates);
    return !("fault" in checked) && getEndAnchor(checked.times) === null;
}

/**
 * The writes that turn on a notification of the longhand of a class: the entry's own `off` labels
 * of the class and of the edge go, an empty flag comes where none reaches the entry, and the lead
 * time where the labels planned so far do not give it. `on` keeps a reminder at the start that the
 * flag alone gave.
 */
function planEventEdits(
    noteId: string, list: ReminderRow[], note: NoteReminders,
    { reminderClass, notice }: { reminderClass: ReminderClass; notice: EventNotice },
    settings: DefinitionSettings
): LabelEdits {
    const flag = reminderClass.name;
    const names = reminderClass.noticeLabels[notice.notifyBefore];
    const offs = becca.getNoteOrThrow(noteId).getOwnedAttributes("label")
        .filter(({ name, value }) => (name === flag && getReminderMode(value) === "off")
            || (names.includes(name) && parseReminderNotice(value) === "off"));
    // Such a relation gives every label of the note to the note that owns it.
    if (isTakenAsTemplate(noteId)
        || (offs.some(({ isInheritable }) => isInheritable) && hasChildren(noteId))) {
        throw new ReminderApiError("shared-labels");
    }
    const edits: LabelEdits = {
        deleted: offs.map(({ attributeId }) => attributeId), changed: [], added: []
    };
    const remaining = applyEdits(noteId, list, edits);
    const modes = readReminderModes(remaining, reminderClass);
    const isEdgeOff = remaining.some(({ attribute }) => isNoticeLabel(attribute, names)
        && parseReminderNotice(attribute.value) === "off");
    if (modes.includes("off") || isEdgeOff) {
        throw new ReminderApiError("reminder-off");
    }
    if (!modes.includes("longhand")) {
        edits.added.push({ name: flag, value: "" });
    }

    const planned = applyEdits(noteId, list, edits);
    const { reminders } = readRemindersFrom(noteId, planned, settings);
    if (findLonghand(reminders, reminderClass, notice)) {
        return edits;
    }
    const isAtAnchor = notice.days === 0 && notice.minutes === 0;
    const hasLabels = planned.some(({ attribute }) => isNoticeLabel(attribute, names));
    if (notice.notifyBefore === "start" && !isAtAnchor && !hasLabels
        && findLonghand(note.reminders, reminderClass, AT_START)) {
        edits.added.push({ name: names[0], value: "on" });
    }
    // The flag alone reminds at the start, while no lead time of the start reaches the entry.
    if (notice.notifyBefore === "end" || !isAtAnchor || hasLabels) {
        edits.added.push({ name: names[0], value: formatNoticeValue(notice) });
    }
    return edits;
}

/**
 * Reads the reminders of an entry again over the planned labels. The new reminder is among them,
 * each key of a shorthand label keeps that owner, and the call turns on no other reminder than
 * those of `alsoTurnOn`. Returns the new reminder.
 */
function checkEventReminders(
    noteId: string, note: NoteReminders, planned: ReminderRow[],
    { reminderClass, notice, alsoTurnOn }: {
        reminderClass: ReminderClass; notice: EventNotice; alsoTurnOn: EventNotice[]
    },
    settings: DefinitionSettings
) {
    // The reader takes the first 50 of an edge, and a new label comes before the inherited ones.
    const names = reminderClass.noticeLabels[notice.notifyBefore];
    const labelCount = planned.filter(({ attribute }) => isNoticeLabel(attribute, names)).length;
    if (labelCount > MAX_REMINDERS_PER_KIND) {
        throw new ReminderApiError("reminder-limit");
    }
    const after = readRemindersFrom(noteId, planned, settings).reminders;
    const created = findLonghand(after, reminderClass, notice);
    if (!created) {
        const { recurrence } = readEventLabels(readerOf(planned), reminderClass);
        throw new ReminderApiError(recurrence && !parseSimpleRule(recurrence)
            ? "unsupported-rule"
            : "event-unreadable");
    }
    // A longhand with the key of a shorthand takes its place, while the label stays.
    const owners = new Map(after.map(({ key, shorthandAttributeId }) =>
        [ key, shorthandAttributeId ]));
    const keepsOwners = note.reminders
        .filter(({ shorthandAttributeId }) => shorthandAttributeId !== null)
        .every(({ key, shorthandAttributeId }) => owners.get(key) === shorthandAttributeId);
    if (!keepsOwners) {
        throw new ReminderApiError("already-defined");
    }

    const turnedOn = after
        .filter((reminder) => reminder !== created && isLonghandOf(reminder, reminderClass)
            && !findLonghand(note.reminders, reminderClass, toEventNotice(reminder)))
        .map(toEventNotice);
    if (turnedOn.length > 0 && !isSameNotices(turnedOn, alsoTurnOn)) {
        throw new ReminderApiError("other-reminders-off", turnedOn);
    }
    /* v8 ignore next 3 -- the checks above keep every reminder of the note */
    if (!note.reminders.every(({ key }) => after.some((reminder) => reminder.key === key))) {
        throw new ReminderApiError("internal");
    }
    return created;
}

/** The longhand reminder of a class for a notification: its edge and its lead time. */
function findLonghand(
    reminders: ReminderDefinition[], reminderClass: ReminderClass,
    { notifyBefore, days, minutes }: EventNotice
) {
    return reminders.find((reminder) => isLonghandOf(reminder, reminderClass)
        && reminder.edge === notifyBefore
        && isSameDuration(reminder.schedule.leadTime, { days, minutes }));
}

function isLonghandOf(reminder: ReminderDefinition, { name }: ReminderClass) {
    return reminder.shorthandAttributeId === null && reminder.reminderClass === name;
}

function toEventNotice({ edge, schedule }: ReminderDefinition): EventNotice {
    return { notifyBefore: edge, ...schedule.leadTime };
}

/** Whether two lists hold the same notifications, in any order. */
function isSameNotices(a: EventNotice[], b: EventNotice[]) {
    const sorted = (list: EventNotice[]) => list
        .map(({ notifyBefore, days, minutes }) =>
            `${notifyBefore} ${formatReminderDuration({ days, minutes })}`)
        .sort().join(" ");
    return sorted(a) === sorted(b);
}

/** A notice label as a call writes it: `on` for a lead time of zero. */
function formatNoticeValue({ days, minutes }: EventNotice) {
    return days === 0 && minutes === 0 ? "on" : formatReminderDuration({ days, minutes });
}

function isNoticeLabel(attribute: ReminderRow["attribute"], names: readonly string[]) {
    return attribute.type === "label" && names.includes(attribute.name);
}

/** The modes of the flags of a class that reach a note. */
function readReminderModes(rows: ReminderRow[], reminderClass: ReminderClass) {
    return rows
        .filter(({ attribute: { type, name } }) =>
            type === "label" && name === reminderClass.name)
        .map(({ attribute }) => getReminderMode(attribute.value));
}

function readerOf(rows: ReminderRow[]) {
    return createLabelReader(rows.map(({ attribute }) => attribute));
}

/**
 * Deletes every label named as the class that the note owns with the value. Refused where a label
 * reaches another note, or where the deletion moves a date of a calendar entry or of a task.
 */
function removeShorthand(noteId: string, reminderClass: ReminderClass, value: string) {
    const note = becca.getNoteOrThrow(noteId);
    const labels = note.getOwnedLabels(reminderClass.name)
        .filter((label) => label.value === value);
    if (labels.length === 0) {
        return false;
    }
    if (isTakenAsTemplate(noteId)
        || (labels.some(({ isInheritable }) => isInheritable) && note.hasChildren())) {
        throw new ReminderApiError("shared-labels");
    }
    const list = walkNoteAttributes(noteId);
    if (!list) {
        throw new ReminderApiError("note-unreadable");
    }

    const edits: LabelEdits = {
        deleted: labels.map(({ attributeId }) => attributeId), changed: [], added: []
    };
    if (!keepsEventLabels(list, applyEdits(noteId, list, edits))) {
        throw new ReminderApiError("calendar-labels");
    }
    writeEdits(noteId, edits);
    return true;
}

/**
 * Removes the longhand reminders of a class: deletes the labels of the longhand that the note owns
 * and does not pass on, then adds the flag with `off` where an empty one still reaches the note.
 * `false` for a note without a longhand reminder of the class, or without a longhand that the
 * reminders dialog lists with `isUnscheduledIncluded`, and for reminder labels other than
 * `expected`.
 */
function removeLonghand(
    noteId: string, reminderClass: ReminderClass, isUnscheduledIncluded: boolean,
    expected: SeenReminderLabel[] | null
) {
    const list = isUnscheduledIncluded
        ? readListedLonghand(noteId, reminderClass)
        : readScheduledLonghand(noteId, reminderClass);
    if (!list || (expected && !isSameSeenLabels(list, expected, reminderClass))) {
        return false;
    }
    // Such a relation gives every label of the note to the note that owns it, an opt-out too.
    if (isTakenAsTemplate(noteId)) {
        throw new ReminderApiError("shared-labels");
    }

    const deleted = becca.getNoteOrThrow(noteId).getOwnedAttributes("label")
        .filter((label) => !label.isInheritable && isLonghandLabel(label, reminderClass))
        .map(({ attributeId }) => attributeId);
    const edits: LabelEdits = { deleted, changed: [], added: [] };
    if (isLonghandOn(applyEdits(noteId, list, edits), reminderClass)) {
        edits.added.push({ name: reminderClass.name, value: "off" });
    }
    if (!keepsEventLabels(list, applyEdits(noteId, list, edits))) {
        throw new ReminderApiError("calendar-labels");
    }
    writeEdits(noteId, edits);
    return true;
}

/** The walked attributes of a note whose longhand of a class gives a reminder, or `null`. */
function readScheduledLonghand(noteId: string, reminderClass: ReminderClass) {
    const list = walkReminderNote(noteId);
    if (typeof list === "string") {
        return null;
    }
    const { reminders } = readRemindersFrom(noteId, list, readDefinitionSettings());
    return reminders.some((reminder) => isLonghandOf(reminder, reminderClass)) ? list : null;
}

/**
 * The walked attributes of a note whose longhand of a class the reminders dialog lists, or `null`:
 * an empty flag and a start date of the class reach the note, and no flag with `off` does.
 * Refused for a note whose labels the walk cannot read.
 */
function readListedLonghand(noteId: string, reminderClass: ReminderClass) {
    const list = walkNoteAttributes(noteId);
    if (!list) {
        throw new ReminderApiError("note-unreadable");
    }
    return isLonghandOn(list, reminderClass)
        && readEventLabels(readerOf(list), reminderClass).startDate ? list : null;
}

/** Whether a label of the note belongs to the longhand of a class: an empty flag or a parameter. */
function isLonghandLabel(
    { name, value }: { name: string; value: string }, reminderClass: ReminderClass
) {
    return name === reminderClass.name
        ? getReminderMode(value) === "longhand"
        : reminderClass.grantLabels.includes(name);
}

/** The reminder labels that a client saw, as `ReminderRemoveRequest` gives them, or `null`. */
function readSeenLabels(value: unknown): SeenReminderLabel[] | null {
    if (value === undefined) {
        return null;
    }
    if (!Array.isArray(value)) {
        throw new ReminderApiError("invalid-input");
    }
    return value.map((item: unknown) => {
        if (!isPlainObject(item)) {
            throw new ReminderApiError("invalid-input");
        }
        const { attributeId, name, value: labelValue, isInheritable } = item;
        if (typeof attributeId !== "string" || typeof name !== "string"
            || typeof labelValue !== "string" || typeof isInheritable !== "boolean") {
            throw new ReminderApiError("invalid-input");
        }
        return { attributeId, name, value: labelValue, isInheritable };
    });
}

/** Whether the labels of a class among the walked attributes are `seen`, in the same order. */
function isSameSeenLabels(
    rows: ReminderRow[], seen: SeenReminderLabel[], { grantLabels }: ReminderClass
) {
    // The group serves the reminders of every class.
    const names = [ ...grantLabels, "notificationGroup" ];
    const labels = rows.map(({ attribute }) => attribute)
        .filter(({ type, name }) => type === "label" && names.includes(name));
    return labels.length === seen.length && labels.every((label, position) =>
        label.attributeId === seen[position].attributeId && label.name === seen[position].name
        && label.value === seen[position].value
        && label.isInheritable === seen[position].isInheritable);
}

/** Whether an empty flag of a class reaches the note and none with `off` does. */
function isLonghandOn(rows: ReminderRow[], reminderClass: ReminderClass) {
    const modes = readReminderModes(rows, reminderClass);
    return modes.includes("longhand") && !modes.includes("off");
}

/** The walked attributes of a note as `writeEdits()` leaves them. */
function applyEdits(noteId: string, list: ReminderRow[], edits: LabelEdits): ReminderRow[] {
    const deleted = new Set(edits.deleted);
    const changed = new Map(edits.changed.map(({ attributeId, value }) => [ attributeId, value ]));
    const planned = list
        .filter(({ attribute }) => !deleted.has(attribute.attributeId))
        .map((row) => {
            const value = changed.get(row.attribute.attributeId);
            return value === undefined ? row : { ...row, attribute: { ...row.attribute, value } };
        });

    // A new label comes after the note's own attributes, which the walk lists first.
    let end = 0;
    for (const [ index, { attribute } ] of planned.entries()) {
        if (attribute.noteId === noteId) {
            end = index + 1;
        }
    }
    const added = edits.added.map(({ name, value }) => toNewRow(noteId, name, value));
    return [ ...planned.slice(0, end), ...added, ...planned.slice(end) ];
}

/** A new label of the note, not inheritable, as `applyEdits()` plans it. */
function toNewRow(noteId: string, name: string, value: string): ReminderRow {
    return {
        attribute: {
            attributeId: "", noteId, type: "label", name, value, position: Infinity,
            isInheritable: false, utcDateModified: undefined
        },
        sinceMs: Infinity
    };
}

/**
 * Makes the edits in one transaction, which is a savepoint inside the transaction of a caller.
 * When a write throws, the rollback takes back the rows but not Becca, so the call has Becca and
 * the entity changes of the context mended before the error goes on.
 */
function writeEdits(noteId: string, edits: LabelEdits) {
    try {
        getSql().transactional(() => {
            for (const attributeId of edits.deleted) {
                becca.getAttributeOrThrow(attributeId).markAsDeleted();
            }
            for (const { attributeId, value } of edits.changed) {
                const label = becca.getAttributeOrThrow(attributeId);
                label.value = value;
                label.save();
            }
            const note = becca.getNoteOrThrow(noteId);
            for (const { name, value } of edits.added) {
                note.addLabel(name, value);
            }
        });
    } catch (e) {
        eventService.emit(eventService.WRITE_ROLLED_BACK);
        throw e;
    }
}

/** The parameters of a query, each checked by its type. A name that is not known is ignored. */
function readQueryParams(params: unknown): QueryParams {
    if (!isPlainObject(params)) {
        throw new ReminderApiError("invalid-input");
    }
    const readBoolean = (name: string) => readParam(params, name, "boolean") as boolean | undefined;
    const readString = (name: string) => readParam(params, name, "string") as string | undefined;

    const limit = params.limit === null
        ? undefined
        : readParam(params, "limit", "number") as number | undefined;
    const orderDirection = readString("orderDirection");
    const isLimitValid = limit === undefined || (Number.isInteger(limit) && limit >= 0);
    const isDirectionValid = orderDirection === undefined
        || orderDirection === "asc" || orderDirection === "desc";
    if (!isLimitValid || !isDirectionValid) {
        throw new ReminderApiError("invalid-input");
    }
    const orderBy = readString("orderBy");
    const isOrderedByNote = !!orderBy && orderBy !== "relevancy";
    return {
        reminderClass: readClass(params.class)?.name ?? null,
        includeDismissed: readBoolean("includeDismissed") ?? false,
        includeAdvanceNotification: readBoolean("includeAdvanceNotification") ?? false,
        startsAfter: readString("startsAfter") ?? null,
        limit: limit ?? null,
        isDescending: orderDirection === "desc",
        isOrderedByNote,
        // As `searchForNotes()` of a backend script: archived notes come in, and have no reminders.
        searchParams: {
            ancestorNoteId: readString("ancestorNoteId"),
            ancestorDepth: readString("ancestorDepth"),
            ignoreHoistedNote: readBoolean("ignoreHoistedNote") ?? true,
            includeArchivedNotes: true,
            orderBy: isOrderedByNote ? orderBy : undefined,
            orderDirection: orderDirection ?? "asc"
        }
    };
}

/** A parameter, or `undefined` when it is absent; `invalid-input` for one of another type. */
function readParam(
    params: Record<string, unknown>, name: string, type: "boolean" | "string" | "number"
) {
    const value = params[name];
    if (value !== undefined && typeof value !== type) {
        throw new ReminderApiError("invalid-input");
    }
    return value;
}

/**
 * The minute after which an occurrence must start: the last minute of one side of a range, read
 * on the clock of the range.
 */
function readStartsAfter(text: string, clock: ProcessClock) {
    const parsed = ARROW.test(text) ? null : parseDateRange(text, clock);
    if (!parsed || "fault" in parsed) {
        throw new ReminderApiError("invalid-range");
    }
    return parsed.range.to;
}

/**
 * The order of results by occurrence: by start, a reminder without a time first on its day, then
 * by note ID, by definition, by edge, the start first, and by lead time, so that every call gives
 * one order.
 */
function compareFound(a: QueriedReminder, b: QueriedReminder) {
    const timeRank = ({ definition }: QueriedReminder) => definition.schedule.isAllDay ? 0 : 1;
    const textOf = ({ definition: { reminderClass, noteId, shorthandValue } }: QueriedReminder) =>
        formatReminderDefinition(reminderClass, noteId, shorthandValue);
    const edgeRank = ({ definition }: QueriedReminder) => definition.edge === "end" ? 1 : 0;
    const leadOf = ({ definition }: QueriedReminder) =>
        reminderDurationToMinutes(definition.schedule.leadTime);
    return a.occurrence - b.occurrence
        || timeRank(a) - timeRank(b)
        || compareText(a.definition.noteId, b.definition.noteId)
        || compareText(textOf(a), textOf(b))
        || edgeRank(a) - edgeRank(b)
        || leadOf(a) - leadOf(b);
}

/**
 * The occurrence of a result, with its advance time on the wall clock: the start, or the end for
 * a notification about the end, minus the lead time.
 */
function toOccurrenceInfo(
    { definition, occurrence, isDismissed }: QueriedReminder, allDayTime: number
): ReminderOccurrenceInfo {
    const { schedule } = definition;
    const { isAllDay, leadTime } = schedule;
    const advanceTime = occurrence + getAnchorOffset(schedule, allDayTime)
        - reminderDurationToMinutes(leadTime);
    return {
        date: formatDay(occurrence),
        ...(isAllDay ? {} : { time: formatTime(occurrence) }),
        notifyDate: formatDay(advanceTime),
        notifyTime: formatTime(advanceTime),
        isDismissed
    };
}

/**
 * The date of a local time, `YYYY-MM-DD`, with a signed year of six digits outside the years 0000
 * to 9999, as `toISOString()` writes it.
 */
function formatDay(localTime: number) {
    const text = new Date(Math.floor(localTime / MINUTES_PER_DAY) * MS_PER_DAY).toISOString();
    return text.substring(0, text.indexOf("T"));
}

/** The time of day of a local time, `HH:mm`. */
function formatTime(localTime: number) {
    const minutes = localTime - Math.floor(localTime / MINUTES_PER_DAY) * MINUTES_PER_DAY;
    const pad = (part: number) => String(part).padStart(2, "0");
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function isSameDuration(a: ReminderDuration | null, b: ReminderDuration | null) {
    return a?.days === b?.days && a?.minutes === b?.minutes;
}

function isSameNotice(a: ReminderNotice, b: ReminderNotice) {
    return a === "off" || b === "off" ? a === b : isSameDuration(a, b);
}
