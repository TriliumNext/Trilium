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
    REMINDER_DURATION_MAX_DAYS,
    type ReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import { checkEventDates } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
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
    type NoteReminders,
    readNoteReminders,
    readRemindersFrom,
    type ReminderDefinition,
    type ReminderRow,
    type SkipReason,
    walkReminderNote
} from "./definitions.js";
import { walkNoteAttributes } from "./label_walk.js";

/** A refusal of a method of reminders. Its message is its code. */
export class ReminderApiError extends Error {
    constructor(readonly code: ReminderApiErrorCode) {
        super(code);
        this.name = "ReminderApiError";
    }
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
const MAX_MINUTES = REMINDER_DURATION_MAX_DAYS * MINUTES_PER_DAY;
const MS_PER_DAY = MINUTES_PER_DAY * 60_000;
const ARROW = /->|→/;

/**
 * Gives a note a reminder as a `#reminder` label in the shorthand form, or writes the value into
 * the label that defines the reminder with the same key. Returns the reminder as the note has it
 * afterwards.
 */
export function createReminder(noteId: unknown, input: unknown): ReminderInfo {
    checkWritable();
    if (typeof noteId !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    const fields = readFields(input);
    const value = formatReminderShorthand(fields);
    checkReadBack(value, fields);

    const { list, note, settings } = readNote(noteId);
    const key = readKey(noteId, value, settings);
    const existing = note.reminders.find((reminder) => reminder.key === key);
    if (existing?.shorthandValue === value) {
        return toReminderInfo(existing);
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

    writeEdits(noteId, edits);
    return toReminderInfo(created);
}

/**
 * The reminders that have an occurrence in the range, each with the earliest occurrence that
 * counts: by its span, or with `includeAdvanceNotification` by its advance time, not dismissed
 * unless `includeDismissed` is set, and starting after `startsAfter`. They are ordered by their
 * occurrence, or by a property of their notes with `orderBy`.
 */
export function findReminders(range: unknown, params: unknown = {}): ReminderInfo[] {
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
    return (query.limit ? found.slice(0, query.limit) : found).map((reminder) =>
        toReminderInfo(reminder.definition, toOccurrenceInfo(reminder, allDayTime)));
}

/** The reminders of a note as the service reads them, or none for a note that takes none. */
export function listReminders(noteId: unknown): ReminderInfo[] {
    if (typeof noteId !== "string") {
        throw new ReminderApiError("invalid-input");
    }
    return readNoteReminders(noteId, readSettings()).reminders
        .map((definition) => toReminderInfo(definition));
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
    const leadMinutes = toMinutes(schedule.leadTime);
    if (leadMinutes > 0) {
        info.notifyInAdvanceMinutes = leadMinutes;
    }
    if (definition.snooze) {
        info.snoozeMinutes = toMinutes(definition.snooze);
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
    return { days: Math.floor(value / MINUTES_PER_DAY), minutes: value % MINUTES_PER_DAY };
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
    const isSameDuration = (a: ReminderDuration | null, b: ReminderDuration | null) =>
        a?.days === b?.days && a?.minutes === b?.minutes;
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
    const modes = rows
        .filter(({ attribute }) => attribute.type === "label" && attribute.name === "reminder")
        .map(({ attribute }) => getReminderMode(attribute.value));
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
    const leadOf = ({ definition }: QueriedReminder) => toMinutes(definition.schedule.leadTime);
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
    const advanceTime = occurrence + (isAllDay ? allDayTime : 0) - toMinutes(leadTime);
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

function toMinutes({ days, minutes }: ReminderDuration) {
    return days * MINUTES_PER_DAY + minutes;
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
