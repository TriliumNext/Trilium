/**
 * @module
 *
 * The methods of reminders that scripts, the internal routes and ETAPI share: create a reminder
 * from its fields, find the reminders that have an occurrence in a range, list those of a note,
 * and remove the labels that a definition names. A reminder stays its labels, and nothing else is
 * stored. A write changes labels of the named note alone, every check comes before the first
 * write, and the writes of a call go into one transaction.
 */

import {
    formatReminderDefinition,
    parseReminderDefinition,
    type ReminderApiErrorCode,
    type ReminderInfo,
    type ReminderOccurrenceInfo
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatReminderDuration,
    minutesToReminderDuration,
    REMINDER_DURATION_MAX_DAYS,
    type ReminderDuration,
    reminderDurationToMinutes
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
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
    type ShorthandFields,
    type ShorthandReminder
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import config from "../config.js";
import eventService from "../events.js";
import optionService from "../options.js";
import ReminderComparisonExp, {
    type QueriedReminder,
    ReminderQueryState
} from "../search/expressions/reminder_comparison.js";
import SearchContext from "../search/search_context.js";
import { applySearchContext } from "../search/services/parse.js";
import { type ProcessClock, parseReminderRange } from "../search/services/reminder_range.js";
import { loadNeededInfoFromDatabase } from "../search/services/search.js";
import type { SearchParams } from "../search/services/types.js";
import { getSql } from "../sql/index.js";
import {
    type DefinitionSettings,
    isTakenAsTemplate,
    keepsEventLabels,
    MAX_REMINDERS_PER_KIND,
    type NoteReminders,
    readAllDayTime,
    readNoteReminders,
    readRemindersFrom,
    type ReminderDefinition,
    type ReminderRow,
    type SkipReason,
    walkReminderNote
} from "./definitions.js";
import { walkNoteAttributes } from "./label_walk.js";
import { getReminderSchedule } from "./schedule.js";
import { getReminderZone, ReminderZone } from "./zone.js";

/** A refusal of a method of reminders. Its message is its code. */
export class ReminderApiError extends Error {
    constructor(
        readonly code: ReminderApiErrorCode,
        /** For `other-reminders-off`: the lead times of the reminders that the call turns on. */
        readonly leadTimes: ReminderDuration[] = []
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
    "startDate", "startTime", "endDate", "endTime", "recurrence", "description",
    "notifyInAdvanceMinutes", "snoozeMinutes", "askForReschedule", "trackOngoingProgress"
]);
/** The fields of a returned reminder that `createReminder()` ignores, so that it takes a copy. */
const READ_ONLY_FIELDS = new Set([ "noteId", "definition", "occurrence" ]);
/** The labels that a removed longhand deletes, beside an empty `#reminder`. */
const LONGHAND_PARAMETERS = new Set([
    "reminder:notifyInAdvance", "reminder:snooze", "reminder:askForReschedule",
    "reminder:trackOngoingProgress", "reminder:description"
]);
const SKIP_CODES: Record<SkipReason, ReminderApiErrorCode> = {
    missing: "note-not-found",
    hidden: "note-hidden",
    unread: "note-unreadable",
    template: "note-template",
    archived: "note-archived"
};
const EVENT_INPUT_FIELDS = new Set([ "notifyInAdvanceMinutes", "alsoTurnOn" ]);
const LEAD_LABEL = "reminder:notifyInAdvance";
const NO_LEAD_TIME: ReminderDuration = { days: 0, minutes: 0 };
const SCRIPT: ReminderWriteContext = { source: "script" };
const MAX_MINUTES = REMINDER_DURATION_MAX_DAYS * MINUTES_PER_DAY;
const MS_PER_DAY = MINUTES_PER_DAY * 60_000;
const ARROW = /->|→/;

/**
 * Gives a note a reminder as a `#reminder` label in the shorthand form, or writes the value into
 * the label that defines the reminder with the same key. Returns the reminder as the note has it
 * afterwards.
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
    const updated = readUpdated(noteId, context);
    const fields = readFields(input);
    const value = formatReminderShorthand(fields);
    checkReadBack(value, fields);

    const { list, note, settings } = readNote(noteId);
    const key = readKey(noteId, value, settings);
    const existing = note.reminders.find((reminder) => reminder.key === key);
    if (context.onlyIfNew && existing) {
        throw new ReminderApiError(existing.shorthandAttributeId === null
            ? "already-defined"
            : "reminder-exists");
    }
    // The reminder of the key must still have the label value that the caller read.
    if (updated !== null && existing?.shorthandValue !== updated) {
        throw new ReminderApiError("reminder-changed");
    }
    if (existing?.shorthandValue === value) {
        return toEntry(existing);
    }

    // The label that defines the reminder with the key gets the value, or a new label is added.
    const label = existing?.shorthandAttributeId
        ? becca.getAttributeOrThrow(existing.shorthandAttributeId)
        : null;
    const edits: LabelEdits = label
        ? { deleted: [], changed: [ { attributeId: label.attributeId, value } ], added: [] }
        : { deleted: [], changed: [], added: [ { name: "reminder", value } ] };
    if (isTakenAsTemplate(noteId) || (label?.isInheritable && hasChildren(noteId))) {
        throw new ReminderApiError("shared-labels");
    }

    const planned = applyEdits(noteId, list, edits);
    const after = readRemindersFrom(noteId, planned, settings);
    const plannedId = label?.attributeId ?? "";
    const created = after.reminders.find(({ shorthandAttributeId }) =>
        shorthandAttributeId === plannedId);
    if (!created) {
        const isDefined = after.reminders.some((reminder) =>
            reminder.shorthandAttributeId === null && reminder.key === key);
        throw new ReminderApiError(isDefined ? "already-defined" : "reminder-limit");
    }
    if (!keepsEventLabels(list, planned)) {
        throw new ReminderApiError("calendar-labels");
    }
    checkRaised(created, settings, context);

    writeEdits(noteId, edits);
    return toEntry(readWritten(noteId, created));
}

/**
 * Gives a calendar entry its own reminder, at its start or a lead time before it, and keeps the
 * entry's other reminders: the inverse of the removal of the longhand. A reminder that the call
 * also turns on, such as one that the entry's `#reminder=off` kept off, must be in `alsoTurnOn`.
 * Returns the new reminder with its definition.
 */
export function createEventReminder(
    noteId: unknown, input: unknown, context: ReminderWriteContext = SCRIPT
): ReminderEntry {
    checkWritable();
    if (typeof noteId !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    const { leadTime, alsoTurnOn } = readEventInput(input);
    const { list, note, settings } = readNote(noteId);
    if (readEventLabels(readerOf(list)).startDate === null) {
        throw new ReminderApiError("no-start-date");
    }
    const present = findLonghand(note.reminders, leadTime);
    if (present) {
        return toEntry(present);
    }

    const edits = planEventEdits(noteId, list, note, leadTime, settings);
    const planned = applyEdits(noteId, list, edits);
    const created = checkEventReminders(noteId, note, planned, { leadTime, alsoTurnOn },
        settings);
    if (!keepsEventLabels(list, planned)) {
        throw new ReminderApiError("calendar-labels");
    }
    checkRaised(created, settings, context);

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
    const parsed = parseReminderRange(range, clock);
    if ("fault" in parsed) {
        throw new ReminderApiError(parsed.fault === "end-before-start"
            ? "end-before-start"
            : "invalid-range");
    }
    const startsAfter = query.startsAfter === null
        ? null
        : readStartsAfter(query.startsAfter, clock);

    const searchContext = new SearchContext(query.searchParams);
    const comparison = new ReminderComparisonExp(parsed.range, state, {
        includeDismissed: query.includeDismissed,
        includeAdvanceNotification: query.includeAdvanceNotification,
        startsAfter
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
    return readNoteReminders(noteId, readSettings()).reminders.map(toEntry);
}

/**
 * Removes the reminders that a definition names. Returns whether the note changed: `false` for a
 * definition that matches nothing, an unknown note among them.
 */
export function removeReminder(definition: unknown): boolean {
    checkWritable();
    const ref = typeof definition === "string" ? parseReminderDefinition(definition) : null;
    if (!ref) {
        throw new ReminderApiError("invalid-input");
    }
    if (!becca.notes[ref.noteId]) {
        return false;
    }
    return ref.value === null
        ? removeLonghand(ref.noteId)
        : removeShorthand(ref.noteId, ref.value);
}

/**
 * The object of a reminder: its fields as its labels write them, with the description trimmed,
 * and each field that the reminder does not set left out.
 */
export function toReminderInfo(
    definition: ReminderDefinition, occurrence?: ReminderOccurrenceInfo
): ReminderInfo {
    const { dates, schedule } = definition;
    const info: ReminderInfo = {
        noteId: definition.noteId,
        definition: formatReminderDefinition(definition.noteId, definition.shorthandValue),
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
    const leadMinutes = reminderDurationToMinutes(schedule.leadTime);
    if (leadMinutes > 0) {
        info.notifyInAdvanceMinutes = leadMinutes;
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
    if (occurrence) {
        info.occurrence = occurrence;
    }
    return info;
}

/** Refuses a write on a read-only database. The SQL layer skips each write there silently. */
function checkWritable() {
    if (config.General.readOnly) {
        throw new ReminderApiError("read-only");
    }
}

/** The fields of a call, each checked by the grammar of its label, in the form of a shorthand. */
function readFields(input: unknown): ShorthandFields {
    if (!isPlainObject(input)) {
        throw new ReminderApiError("invalid-input");
    }
    for (const name of Object.keys(input)) {
        if (!INPUT_FIELDS.has(name) && !READ_ONLY_FIELDS.has(name)) {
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
        notifyInAdvance: readMinutes(input.notifyInAdvanceMinutes, 0),
        snooze: readMinutes(input.snoozeMinutes, 1),
        description: readText(input.description),
        asksForReschedule: readFlag(input.askForReschedule),
        tracksOngoingProgress: readFlag(input.trackOngoingProgress)
    };
    // Each date reads, so only an end before the start is left.
    if ("fault" in checkEventDates(dates)) {
        throw new ReminderApiError("end-before-start");
    }
    return fields;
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
 * a calendar day. A lead time of zero is none.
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
    if (value === 0) {
        return null;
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
function checkReadBack(value: string, fields: ShorthandFields) {
    const result = parseReminderShorthand(value);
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
        && isSameDuration(read.notifyInAdvance, fields.notifyInAdvance)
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
    const settings = readSettings();
    const note: NoteReminders = readRemindersFrom(noteId, list, settings);
    if (note.skipped) {
        throw new ReminderApiError(SKIP_CODES[note.skipped]);
    }
    return { list, note, settings };
}

/** The key of a shorthand value, read as the service reads that label alone. */
function readKey(noteId: string, value: string, settings: DefinitionSettings) {
    const [ reminder ] = readRemindersFrom(noteId, [ toNewRow(noteId, "reminder", value) ],
        settings).reminders;
    return reminder.key;
}

function hasChildren(noteId: string) {
    return becca.getNoteOrThrow(noteId).hasChildren();
}

/**
 * The label value of the reminder that `updates` names, or `null` without it. `invalid-input`
 * with `onlyIfNew`, and for a definition of another note or of the longhand.
 */
function readUpdated(noteId: string, { onlyIfNew, updates }: ReminderWriteContext) {
    if (updates === undefined) {
        return null;
    }
    const ref = onlyIfNew ? null : parseReminderDefinition(updates);
    if (!ref || ref.noteId !== noteId || ref.value === null) {
        throw new ReminderApiError("invalid-input");
    }
    return ref.value;
}

/**
 * Refuses, for a program, a reminder that the service would never raise: with its labels written
 * now, none of its occurrences ends after now (design 6.1).
 */
function checkRaised(
    definition: ReminderDefinition, settings: DefinitionSettings, context: ReminderWriteContext
) {
    if (context.source !== "program") {
        return;
    }
    const nowMs = context.nowMs ?? Date.now();
    const { isFinished } = getReminderSchedule(definition.schedule, {
        zone: getReminderZone(settings.zone) ?? new ReminderZone("UTC"),
        allDayTime: readAllDayTime(settings.allDayTime),
        answer: null,
        effectiveSinceMs: nowMs,
        nowMs
    });
    if (isFinished) {
        throw new ReminderApiError("date-passed");
    }
}

/** The reminder of a key as the note has it after a write, with the dates of the written rows. */
function readWritten(noteId: string, planned: ReminderDefinition) {
    const written = readNoteReminders(noteId, readSettings()).reminders
        .find(({ key }) => key === planned.key);
    /* v8 ignore next -- the write leaves the labels that were planned */
    return written ?? planned;
}

function toEntry(definition: ReminderDefinition): ReminderEntry {
    return { info: toReminderInfo(definition), definition };
}

/** The input of `createEventReminder()`: the lead time, and those that `alsoTurnOn` lists. */
function readEventInput(input: unknown) {
    if (!isPlainObject(input)) {
        throw new ReminderApiError("invalid-input");
    }
    for (const name of Object.keys(input)) {
        if (!EVENT_INPUT_FIELDS.has(name)) {
            throw new ReminderApiError("invalid-input");
        }
    }
    return {
        leadTime: readMinutes(input.notifyInAdvanceMinutes, 0) ?? NO_LEAD_TIME,
        alsoTurnOn: readLeadTimes(input.alsoTurnOn)
    };
}

/** Lead times as days and minutes: whole numbers that give at most 366 days together. */
function readLeadTimes(value: unknown): ReminderDuration[] {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new ReminderApiError("invalid-input");
    }
    return value.map((item: unknown) => {
        if (!isPlainObject(item)
            || Object.keys(item).some((name) => name !== "days" && name !== "minutes")) {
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
        return { days, minutes };
    });
}

/**
 * The writes that turn the longhand of an entry on at a lead time: the entry's own
 * `#reminder=off` labels go, an empty `#reminder` comes where none reaches the entry, and the lead
 * time where the labels planned so far do not give it. `0m` keeps a reminder at the start that the
 * flag alone gave.
 */
function planEventEdits(
    noteId: string, list: ReminderRow[], note: NoteReminders, leadTime: ReminderDuration,
    settings: DefinitionSettings
): LabelEdits {
    const offs = becca.getNoteOrThrow(noteId).getOwnedLabels("reminder")
        .filter(({ value }) => getReminderMode(value) === "off");
    // Such a relation gives every label of the note to the note that owns it.
    if (isTakenAsTemplate(noteId)
        || (offs.some(({ isInheritable }) => isInheritable) && hasChildren(noteId))) {
        throw new ReminderApiError("shared-labels");
    }
    const edits: LabelEdits = {
        deleted: offs.map(({ attributeId }) => attributeId), changed: [], added: []
    };
    const modes = readReminderModes(applyEdits(noteId, list, edits));
    if (modes.includes("off")) {
        throw new ReminderApiError("reminder-off");
    }
    if (!modes.includes("longhand")) {
        edits.added.push({ name: "reminder", value: "" });
    }

    const planned = applyEdits(noteId, list, edits);
    if (findLonghand(readRemindersFrom(noteId, planned, settings).reminders, leadTime)) {
        return edits;
    }
    const hasLeadLabels = planned.some(isLeadLabel);
    const isAtStart = isSameDuration(leadTime, NO_LEAD_TIME);
    if (!isAtStart && !hasLeadLabels && findLonghand(note.reminders, NO_LEAD_TIME)) {
        edits.added.push({ name: LEAD_LABEL, value: "0m" });
    }
    // The flag alone reminds at the start, while no lead time reaches the entry.
    if (!isAtStart || hasLeadLabels) {
        edits.added.push({ name: LEAD_LABEL, value: formatReminderDuration(leadTime) });
    }
    return edits;
}

/**
 * Reads the reminders of an entry again over the planned labels. The new reminder is among them,
 * each separate reminder still comes from its own label, and the call turns on no other reminder
 * than those of `alsoTurnOn`. Returns the new reminder.
 */
function checkEventReminders(
    noteId: string, note: NoteReminders, planned: ReminderRow[],
    { leadTime, alsoTurnOn }: { leadTime: ReminderDuration; alsoTurnOn: ReminderDuration[] },
    settings: DefinitionSettings
) {
    // The reader takes the first 50, and a new label comes before the inherited ones.
    if (planned.filter(isLeadLabel).length > MAX_REMINDERS_PER_KIND) {
        throw new ReminderApiError("reminder-limit");
    }
    const after = readRemindersFrom(noteId, planned, settings).reminders;
    const created = findLonghand(after, leadTime);
    if (!created) {
        const { recurrence } = readEventLabels(readerOf(planned));
        throw new ReminderApiError(recurrence && !parseSimpleRule(recurrence)
            ? "unsupported-rule"
            : "event-unreadable");
    }
    // A longhand with the key of a shorthand takes its place, while the label stays.
    const isEachSeparateKept = note.reminders
        .filter(({ shorthandAttributeId }) => shorthandAttributeId !== null)
        .every(({ shorthandAttributeId }) => after.some((reminder) =>
            reminder.shorthandAttributeId === shorthandAttributeId));
    if (!isEachSeparateKept) {
        throw new ReminderApiError("already-defined");
    }

    const turnedOn = after
        .filter((reminder) => reminder !== created && reminder.shorthandAttributeId === null
            && !findLonghand(note.reminders, reminder.schedule.leadTime))
        .map(({ schedule }) => schedule.leadTime);
    if (turnedOn.length > 0 && !isSameLeadTimes(turnedOn, alsoTurnOn)) {
        throw new ReminderApiError("other-reminders-off", turnedOn);
    }
    /* v8 ignore next 3 -- the checks above keep every reminder of the note */
    if (!note.reminders.every(({ key }) => after.some((reminder) => reminder.key === key))) {
        throw new ReminderApiError("internal");
    }
    return created;
}

/** The longhand reminder of a lead time, as days and minutes. */
function findLonghand(reminders: ReminderDefinition[], leadTime: ReminderDuration) {
    return reminders.find((reminder) => reminder.shorthandAttributeId === null
        && isSameDuration(reminder.schedule.leadTime, leadTime));
}

/** Whether two lists hold the same lead times, in any order. */
function isSameLeadTimes(a: ReminderDuration[], b: ReminderDuration[]) {
    const sorted = (list: ReminderDuration[]) => list.map(formatReminderDuration).sort().join(" ");
    return sorted(a) === sorted(b);
}

function isLeadLabel({ attribute }: ReminderRow) {
    return attribute.type === "label" && attribute.name === LEAD_LABEL;
}

/** The modes of the `#reminder` labels that reach a note. */
function readReminderModes(rows: ReminderRow[]) {
    return rows
        .filter(({ attribute }) => attribute.type === "label" && attribute.name === "reminder")
        .map(({ attribute }) => getReminderMode(attribute.value));
}

function readerOf(rows: ReminderRow[]) {
    return createLabelReader(rows.map(({ attribute }) => attribute));
}

/**
 * Deletes every `#reminder` label that the note owns with the value. Refused where a label reaches
 * another note, or where the deletion moves a date of the calendar entry.
 */
function removeShorthand(noteId: string, value: string) {
    const note = becca.getNoteOrThrow(noteId);
    const labels = note.getOwnedLabels("reminder").filter((label) => label.value === value);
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
 * Removes the longhand reminders of a note: deletes the labels of the longhand that the note owns
 * and does not pass on, then adds `#reminder=off` where an empty `#reminder` still reaches the
 * note. `false` for a note without a longhand reminder.
 */
function removeLonghand(noteId: string) {
    const list = walkReminderNote(noteId);
    if (typeof list === "string") {
        return false;
    }
    const { reminders } = readRemindersFrom(noteId, list, readSettings());
    if (!reminders.some(({ shorthandAttributeId }) => shorthandAttributeId === null)) {
        return false;
    }
    // Such a relation gives every label of the note to the note that owns it, an opt-out too.
    if (isTakenAsTemplate(noteId)) {
        throw new ReminderApiError("shared-labels");
    }

    const deleted = becca.getNoteOrThrow(noteId).getOwnedAttributes("label")
        .filter((label) => !label.isInheritable && isLonghandLabel(label.name, label.value))
        .map(({ attributeId }) => attributeId);
    const edits: LabelEdits = { deleted, changed: [], added: [] };
    if (isLonghandOn(applyEdits(noteId, list, edits))) {
        edits.added.push({ name: "reminder", value: "off" });
    }
    if (!keepsEventLabels(list, applyEdits(noteId, list, edits))) {
        throw new ReminderApiError("calendar-labels");
    }
    writeEdits(noteId, edits);
    return true;
}

/** Whether a label of the note belongs to its longhand: an empty `#reminder` or a parameter. */
function isLonghandLabel(name: string, value: string) {
    return (name === "reminder" && getReminderMode(value) === "longhand")
        || LONGHAND_PARAMETERS.has(name);
}

/** Whether an empty `#reminder` reaches the note and no `#reminder=off` does. */
function isLonghandOn(rows: ReminderRow[]) {
    const modes = readReminderModes(rows);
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
    const parsed = ARROW.test(text) ? null : parseReminderRange(text, clock);
    if (!parsed || "fault" in parsed) {
        throw new ReminderApiError("invalid-range");
    }
    return parsed.range.to;
}

/**
 * The order of results by occurrence: by start, a reminder without a time first on its day, then
 * by note ID, by definition and by lead time, so that every call gives one order.
 */
function compareFound(a: QueriedReminder, b: QueriedReminder) {
    const timeRank = ({ definition }: QueriedReminder) => definition.schedule.isAllDay ? 0 : 1;
    const textOf = ({ definition }: QueriedReminder) =>
        formatReminderDefinition(definition.noteId, definition.shorthandValue);
    const leadOf = ({ definition }: QueriedReminder) =>
        reminderDurationToMinutes(definition.schedule.leadTime);
    return a.occurrence - b.occurrence
        || timeRank(a) - timeRank(b)
        || compareText(a.definition.noteId, b.definition.noteId)
        || compareText(textOf(a), textOf(b))
        || leadOf(a) - leadOf(b);
}

/** The occurrence of a result, with its advance time: the start, minus the lead time. */
function toOccurrenceInfo(
    { definition, occurrence, isDismissed }: QueriedReminder, allDayTime: number
): ReminderOccurrenceInfo {
    const { isAllDay, leadTime } = definition.schedule;
    const advanceTime = occurrence + (isAllDay ? allDayTime : 0)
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

function compareText(a: string, b: string) {
    if (a === b) {
        return 0;
    }
    return a < b ? -1 : 1;
}

/** The synced options that a definition reads, as stored. */
function readSettings(): DefinitionSettings {
    const read = (name: "reminderTimeZone" | "reminderAllDayTime") =>
        optionService.getOptionOrNull(name) ?? "";
    return { zone: read("reminderTimeZone"), allDayTime: read("reminderAllDayTime") };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
