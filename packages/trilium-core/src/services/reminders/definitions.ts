/**
 * @module
 *
 * The reminders of a note (design 5): the longhand reminder, one per lead time, and the shorthand
 * reminders of the labels that the note owns, each with its key, its notification ID and
 * `effectiveSince` (design 6.1), and the faults of the labels that define no reminder (design
 * 5.4). Every label is read through the walk of `label_walk.ts`, in the order of design 5.1.
 */

import {
    formatReminderDefinition,
    type ReminderEdge
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    parseNoticeLabel,
    parseReminderDuration,
    type ReminderDuration,
    type ReminderNotice
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
    EVENT_LABELS,
    type EventDates,
    type EventTimes,
    getAnchorDistance,
    readEventLabels,
    RECURRENCE_EXCEPTION_LABEL
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { createLabelReader } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    formatLocalDate,
    formatLocalDateTime,
    MINUTES_PER_DAY,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    parseSimpleRule,
    type SimpleRule,
    withExceptions
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import {
    getReminderMode,
    parseReminderPriority,
    parseReminderShorthand,
    type ReminderPriority
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import type BAttribute from "../../becca/entities/battribute.js";
import optionService from "../options.js";
import { RECORD_LABEL, readActivationRecord } from "./activation.js";
import { getReminderKey, getReminderNotificationId } from "./identity.js";
import {
    createLabelWalkPass,
    type LabelWalkPass,
    type ReachingAttribute,
    readDateMs,
    walkNoteAttributes
} from "./label_walk.js";
import type { ScheduleDefinition } from "./schedule.js";

/** The most shorthand labels, and the most lead times of the longhand, that a note reads. */
export const MAX_REMINDERS_PER_KIND = 50;
/** The time of day of a start without a time when the option cannot be read: 09:00. */
const DEFAULT_ALL_DAY_TIME = 9 * 60;
/** The most last occurrences of counted rules that `lastOccurrences` keeps. */
const LAST_OCCURRENCES_KEPT = 10_000;
/** The labels of the lead times of the start: the new name, and its alias until the release. */
const START_NOTICE_LABELS = [ "reminder:notifyBeforeStart", "reminder:notifyInAdvance" ];
const END_NOTICE_LABELS = [ "reminder:notifyBeforeEnd" ];
const NO_LEAD: ReminderDuration = { days: 0, minutes: 0 };

/**
 * The last occurrences of rules with `COUNT`, which `getLastOccurrence()` steps to, by rule and
 * start. Past its capacity it drops the key read longest ago.
 */
export class LastOccurrenceMemo {

    private readonly kept = new Map<string, number>();

    constructor(
        private readonly capacity: number,
        private readonly step: (rule: SimpleRule, start: number) => number = getLastOccurrence
    ) {}

    get(rule: SimpleRule, start: number): number {
        if (rule.count === null) {
            return this.step(rule, start);
        }
        // A rule with `COUNT` has no `UNTIL`, and the order of `BYDAY` changes no occurrence.
        const weekdays = [ ...new Set(rule.weekdays) ].sort().join(",");
        const exceptions = [ ...rule.exceptions ?? [] ].sort((a, b) => a - b).join(",");
        const key =
            `${start} ${rule.frequency} ${rule.interval} ${weekdays} ${rule.count} ${exceptions}`;
        let last = this.kept.get(key);
        if (last === undefined) {
            last = this.step(rule, start);
            const oldest = this.kept.keys().next();
            if (this.kept.size >= this.capacity && !oldest.done) {
                this.kept.delete(oldest.value);
            }
        } else {
            // Read again, so it moves to the end of the order of reads.
            this.kept.delete(key);
        }
        this.kept.set(key, last);
        return last;
    }

}

/** The memo that the search and the service share. */
export const lastOccurrences = new LastOccurrenceMemo(LAST_OCCURRENCES_KEPT);

/** One reminder of a note. */
export interface ReminderDefinition {
    noteId: string;
    key: string;
    notificationId: string;
    /** The `#reminder` label of a shorthand reminder, `null` for the longhand one. */
    shorthandAttributeId: string | null;
    /** The value of that label, `null` for the longhand reminder. */
    shorthandValue: string | null;
    /** The start as the key reads it: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    start: string;
    /** The dates as the labels write them, with the hour of each time in two digits. */
    dates: EventDates;
    schedule: ScheduleDefinition;
    recurrence: string | null;
    /** The delay that the Snooze prompt offers, `null` for the option's. */
    snooze: ReminderDuration | null;
    asksForReschedule: boolean;
    tracksOngoingProgress: boolean;
    description: string | null;
    group: string | null;
    anchorId: string | null;
    /** Whether the notification is about the start or the end of the event. */
    edge: ReminderEdge;
    /** The attention level of the card. */
    priority: ReminderPriority;
    /** Whether the source of the reminder gives a notification about the start. */
    hasStartNotification: boolean;
    /** Whether the source of the reminder gives a notification about the end. */
    hasEndNotification: boolean;
    /**
     * The notices that the object of the reminder shows: those of a shorthand label as written,
     * with an end that the event lacks as `off`; for the longhand, its own lead time on its edge
     * and `off` on the other.
     */
    notices: ReminderNotices;
    /** Since when the reminder has applied to the note, in milliseconds. */
    effectiveSinceMs: number;
}

/** The notices of the start and of the end, as a reminder object shows them. */
export interface ReminderNotices {
    start: ReminderNotice;
    end: ReminderNotice;
}

/** Why a label defines no reminder: it cannot be read, or its rule is not supported yet. */
export type DefinitionFaultCode = "unreadable" | "unsupported";

export interface DefinitionFault {
    code: DefinitionFaultCode;
    /**
     * The latest date of the labels at fault that the note owns, `null` when the fault lies only
     * in labels that reach it from other notes.
     */
    writtenAtMs: number | null;
}

/** Why a note has no reminders at all (design 5.1, 7.6). */
export type SkipReason = "missing" | "hidden" | "unread" | "template" | "archived";

export interface NoteReminders {
    reminders: ReminderDefinition[];
    faults: DefinitionFault[];
    skipped: SkipReason | null;
}

/** A reminder with the label that gives it. */
export interface LocatedReminder {
    definition: ReminderDefinition;
    /**
     * The `#reminder` label of a shorthand, the notice label of an edge of the longhand, or `null`
     * for the start of a longhand without notice labels.
     */
    sourceId: string | null;
}

/**
 * A reminder whose two notifications are off. Its definition is that of a notification at the
 * start without a lead time, and labels of one value give one such reminder.
 */
export interface OffReminder {
    /** `off:` and the definition of the reminder, which no notification ID can be. */
    id: string;
    definition: ReminderDefinition;
    /** The first `#reminder` label of the value, or `null` for the longhand. */
    sourceId: string | null;
}

/** The reminders of a note, each with its source, and those whose notifications are off. */
export interface LocatedNoteReminders {
    reminders: LocatedReminder[];
    off: OffReminder[];
    faults: DefinitionFault[];
    skipped: SkipReason | null;
}

/** The last occurrence of a counted rule that an entry kept from an earlier read. */
export interface KeptLastOccurrence {
    /** The notification ID of the entry, or the `off:` ID of a reminder that is off. */
    id: string;
    sourceId: string | null;
    isLonghand: boolean;
    lastOccurrence: number;
}

/**
 * The last occurrences that the entries of a note kept, which a read takes in place of a count:
 * by source while the rows that the reader reads hash as they did, and otherwise only for the same
 * `#reminder` label under the same ID.
 */
export interface KeptLastOccurrences {
    isSameSource: boolean;
    entries: readonly KeptLastOccurrence[];
}

/** A reminder of the list by the label that gives it and its ID. */
export interface ReminderLocator {
    id: string;
    sourceId: string | null;
    isLonghand: boolean;
    isOff: boolean;
}

/** The synced options that a definition reads, as stored. */
export interface DefinitionSettings {
    zone: string;
    allDayTime: string;
}

/** The fields of an attribute that `readRemindersFrom()` uses. */
export type ReminderAttribute = Pick<BAttribute, "attributeId" | "noteId" | "type" | "name"
    | "value" | "position" | "isInheritable" | "utcDateModified">;

/** An attribute that reaches a note, in the shape of `ReachingAttribute` of the walk. */
export interface ReminderRow {
    attribute: ReminderAttribute;
    sinceMs: number;
}

/** What the reminders of a note are read from. */
interface NoteLabels {
    noteId: string;
    list: ReminderRow[];
    /** The first label of each name, as `createLabelReader()` reads it. */
    first: Map<string, ReminderRow>;
}

/** What a longhand or a shorthand reminder gives before its identity. */
interface ParsedReminder {
    dates: EventDates;
    times: EventTimes;
    rule: SimpleRule | null;
    recurrence: string | null;
    leadTime: ReminderDuration;
    edge: ReminderEdge;
    priority: ReminderPriority;
    hasStartNotification: boolean;
    hasEndNotification: boolean;
    notices: ReminderNotices;
    snooze: ReminderDuration | null;
    asksForReschedule: boolean;
    tracksOngoingProgress: boolean;
    description: string | null;
    anchorId: string | null;
    shorthandAttributeId: string | null;
    shorthandValue: string | null;
    /** The rows whose dates `effectiveSince` counts, beside those of every reminder. */
    datedRows: ReminderRow[];
    /** The label that gives the reminder: see `LocatedReminder.sourceId`. */
    sourceId: string | null;
}

/** What a parsed reminder shares with the other reminders of its source. */
type ReminderBase = Omit<ParsedReminder, "edge" | "leadTime" | "notices" | "datedRows"
    | "sourceId">;

/** The longhand of a note before its definitions: its base and the lead times of both edges. */
interface LonghandParts {
    base: ReminderBase;
    starts: LonghandNotice[];
    ends: LonghandNotice[];
    /** Whether both notifications are off, by an `off` or without an end. */
    isOff: boolean;
    keyRows: ReminderRow[];
    endRows: ReminderRow[];
    flags: ReminderRow[];
}

/** The reminders of one `#reminder` label, or the reminder that is off for one that gives none. */
interface ShorthandParts {
    reminders: ParsedReminder[];
    off: ParsedReminder | null;
}

/** The reminders of a note and the faults of its labels. */
export function readNoteReminders(
    noteId: string,
    settings: DefinitionSettings,
    pass: LabelWalkPass = createLabelWalkPass()
): NoteReminders {
    const list = walkReminderNote(noteId, pass);
    return typeof list === "string" ? skip(list) : readRemindersFrom(noteId, list, settings);
}

/** The attributes that reach a note in the order of the walk, or why its reminders are not read. */
export function walkReminderNote(
    noteId: string,
    pass: LabelWalkPass = createLabelWalkPass()
): ReachingAttribute[] | "missing" | "hidden" | "unread" {
    const note = becca.notes[noteId];
    if (!note) {
        return "missing";
    }
    if (note.isHiddenCompletely()) {
        return "hidden";
    }
    return walkNoteAttributes(noteId, pass) ?? "unread";
}

/** The reminders of a note from its walked attributes: `readNoteReminders()` after the walk. */
export function readRemindersFrom(
    noteId: string,
    list: ReminderRow[],
    settings: DefinitionSettings
): NoteReminders {
    const { reminders, faults, skipped } = readLocatedReminders(noteId, list, settings);
    return { reminders: reminders.map(({ definition }) => definition), faults, skipped };
}

/**
 * The reminders of a note from its walked attributes, each with the label that gives it, and the
 * reminders whose two notifications are off. Of two definitions with one key, the first counts.
 */
export function readLocatedReminders(
    noteId: string,
    list: ReminderRow[],
    settings: DefinitionSettings,
    kept?: KeptLastOccurrences
): LocatedNoteReminders {
    const labels = indexLabels(noteId, list);
    if (labels.first.has("template")) {
        return { ...skip("template"), reminders: [], off: [] };
    }
    if (labels.first.has("archived")) {
        return { ...skip("archived"), reminders: [], off: [] };
    }

    const faults: DefinitionFault[] = [];
    const longhand = readLonghandParts(labels, faults);
    const parsed = longhand ? toLonghandReminders(longhand) : [];
    const offParsed = longhand?.isOff ? [ toOffLonghand(longhand) ] : [];
    for (const label of getOwnShorthands(labels)) {
        const parts = readShorthand(labels, label, faults);
        parsed.push(...parts.reminders);
        if (parts.off) {
            offParsed.push(parts.off);
        }
    }

    const reminders: LocatedReminder[] = [];
    const keys = new Set<string>();
    for (const reminder of parsed) {
        const definition = toDefinition(labels, reminder, settings, kept);
        if (!keys.has(definition.key)) {
            keys.add(definition.key);
            reminders.push({ definition, sourceId: reminder.sourceId });
        }
    }
    const off: OffReminder[] = [];
    const offIds = new Set<string>();
    for (const reminder of offParsed) {
        const id = toOffId(noteId, reminder);
        if (!offIds.has(id)) {
            offIds.add(id);
            off.push({ id, definition: toDefinition(labels, reminder, settings, kept, id),
                sourceId: reminder.sourceId });
        }
    }
    return { reminders, off, faults, skipped: null };
}

/**
 * The definitions of the located reminders alone, by their source: for a shorthand, its
 * `#reminder` label; for the longhand, its base once, then the located notice. A located reminder
 * whose source no longer gives its ID is left out. Which source owns a key comes from the read
 * that located the reminders.
 */
export function readSourceDefinitions(
    noteId: string,
    list: ReminderRow[],
    settings: DefinitionSettings,
    locators: readonly ReminderLocator[],
    kept?: KeptLastOccurrences
): Map<string, ReminderDefinition> {
    const labels = indexLabels(noteId, list);
    const found = new Map<string, ReminderDefinition>();
    if (labels.first.has("template") || labels.first.has("archived")) {
        return found;
    }

    const faults: DefinitionFault[] = [];
    const longhand = locators.some(({ isLonghand }) => isLonghand)
        ? readLonghandParts(labels, faults)
        : null;
    const shorthands = new Map(getOwnShorthands(labels)
        .map((label) => [ label.attribute.attributeId, label ]));
    for (const locator of locators) {
        let parsed: ParsedReminder[] = [];
        if (locator.isLonghand && longhand) {
            parsed = locator.isOff
                ? (longhand.isOff ? [ toOffLonghand(longhand) ] : [])
                : toLonghandReminders(longhand)
                    .filter(({ sourceId }) => sourceId === locator.sourceId);
        } else if (!locator.isLonghand && locator.sourceId !== null) {
            const label = shorthands.get(locator.sourceId);
            const parts = label ? readShorthand(labels, label, faults) : null;
            if (parts) {
                parsed = locator.isOff ? (parts.off ? [ parts.off ] : []) : parts.reminders;
            }
        }
        for (const reminder of parsed) {
            const offId = locator.isOff ? toOffId(noteId, reminder) : undefined;
            const definition = toDefinition(labels, reminder, settings, kept, offId);
            if ((offId ?? definition.notificationId) === locator.id) {
                found.set(locator.id, definition);
            }
        }
    }
    return found;
}

/** The minutes after midnight of `reminderAllDayTime`, or 09:00 for a value that is no time. */
export function readAllDayTime(value: string) {
    return parseLocalTime(value) ?? DEFAULT_ALL_DAY_TIME;
}

/** The synced options that a definition reads, as stored. */
export function readDefinitionSettings(): DefinitionSettings {
    return {
        zone: readStoredOption("reminderTimeZone"),
        allDayTime: readStoredOption("reminderAllDayTime")
    };
}

/** An option as stored, or an empty text where this database has none. */
export function readStoredOption(
    name: "reminderTimeZone" | "reminderAllDayTime" | "formattingLocale" | "locale"
) {
    return optionService.getOptionOrNull(name) ?? "";
}

/**
 * Whether a `template` or `inherit` relation names the note. Such a relation gives every label of
 * the note, inheritable or not, to the note that owns the relation.
 */
export function isTakenAsTemplate(noteId: string) {
    return !!becca.allNotes[noteId]?.allTargetRelations
        .some(({ name }) => name === "template" || name === "inherit");
}

/**
 * Whether the five labels of an event read the same over the planned rows as over the walked
 * ones, so that a write moves no date and no rule of a calendar entry.
 */
export function keepsEventLabels(list: ReminderRow[], planned: ReminderRow[]) {
    const read = (rows: ReminderRow[]) =>
        readEventLabels(createLabelReader(rows.map(({ attribute }) => attribute)));
    const before = read(list);
    const after = read(planned);
    return EVENT_LABELS.every((name) => before[name] === after[name]);
}

function skip(skipped: SkipReason): NoteReminders {
    return { reminders: [], faults: [], skipped };
}

function indexLabels(noteId: string, list: ReminderRow[]): NoteLabels {
    const first = new Map<string, ReminderRow>();
    for (const entry of list) {
        if (entry.attribute.type === "label" && !first.has(entry.attribute.name)) {
            first.set(entry.attribute.name, entry);
        }
    }
    return { noteId, list, first };
}

/**
 * The longhand of a note (design 5.2): an empty `#reminder` reaches the note and no
 * `#reminder=off` does, and the note has a start date. `null` without one, or for one at fault.
 */
function readLonghandParts(labels: NoteLabels, faults: DefinitionFault[]): LonghandParts | null {
    const flags = getLabels(labels, "reminder");
    const modes = flags.map(({ attribute }) => getReminderMode(attribute.value));
    if (!modes.includes("longhand") || modes.includes("off")) {
        return null;
    }

    const startDate = readEventLabel(labels, "startDate");
    if (!startDate) {
        return null;
    }
    const dateRows = [ startDate ];
    const startTime = readEventLabel(labels, "startTime");
    const endDate = readEventLabel(labels, "endDate");
    const endTime = readEventLabel(labels, "endTime");
    const recurrence = readEventLabel(labels, "recurrence");
    const dates: EventDates = {
        startDate: startDate.value,
        startTime: startTime?.value ?? null,
        endDate: endDate?.value ?? null,
        endTime: endTime?.value ?? null
    };

    const checked = checkEventDates(dates);
    if ("fault" in checked) {
        addFault(labels, faults, "unreadable",
            [ startDate, startTime, endDate, endTime ].flatMap((row) => row?.rows ?? []));
        return null;
    }
    const parsedRule = recurrence ? parseSimpleRule(recurrence.value) : null;
    if (recurrence && !parsedRule) {
        addFault(labels, faults, "unsupported", recurrence.rows);
        return null;
    }
    // Not among the dated rows: skipping one occurrence must not move `effectiveSince` past the
    // start of the current one.
    const exceptions = parsedRule ? getLabels(labels, RECURRENCE_EXCEPTION_LABEL) : [];
    const rule = parsedRule && withExceptions(parsedRule,
        exceptions.map(({ attribute }) => attribute.value));

    const snoozeLabel = labels.first.get("reminder:snooze");
    const snooze = snoozeLabel?.attribute.value
        ? parseReminderDuration(snoozeLabel.attribute.value, "snooze")
        : null;
    if (snoozeLabel?.attribute.value && !snooze) {
        addFault(labels, faults, "unreadable", [ snoozeLabel ]);
        return null;
    }

    let priority: ReminderPriority = "medium";
    const priorityLabel = labels.first.get("reminder:priority");
    if (priorityLabel?.attribute.value.trim()) {
        const value = parseReminderPriority(priorityLabel.attribute.value);
        if (!value) {
            addFault(labels, faults, "unreadable", [ priorityLabel ]);
            return null;
        }
        priority = value;
    }

    const keyRows = [ ...dateRows, startTime, recurrence ]
        .flatMap((row) => row?.rows ?? []);
    // The key of the end reads the end date, and the end time only for a start with a time.
    const endRows = [ endDate, checked.times.isAllDay ? null : endTime ]
        .flatMap((row) => row?.rows ?? []);
    const starts = readNoticeLabels(labels, faults, START_NOTICE_LABELS, NO_LEAD);
    const ends = getEndAnchor(checked.times) === null
        ? { notices: [], isOff: true }
        : readNoticeLabels(labels, faults, END_NOTICE_LABELS, null);
    const base: ReminderBase = {
        dates: padTimes(dates),
        times: checked.times,
        rule,
        recurrence: recurrence?.value.trim() ?? null,
        priority,
        hasStartNotification: starts.notices.length > 0,
        hasEndNotification: ends.notices.length > 0,
        snooze,
        asksForReschedule: readFlag(labels, "reminder:askForReschedule"),
        tracksOngoingProgress: readFlag(labels, "reminder:trackOngoingProgress"),
        description: labels.first.get("reminder:description")?.attribute.value || null,
        anchorId: null,
        shorthandAttributeId: null,
        shorthandValue: null
    };
    return {
        base, starts: starts.notices, ends: ends.notices, isOff: starts.isOff && ends.isOff,
        keyRows, endRows, flags
    };
}

/** The longhand reminders: one per lead time of each edge. */
function toLonghandReminders(parts: LonghandParts): ParsedReminder[] {
    return [
        ...parts.starts.map((notice) => toLonghandReminder(parts, "start", notice)),
        ...parts.ends.map((notice) => toLonghandReminder(parts, "end", notice))
    ];
}

function toLonghandReminder(
    parts: LonghandParts, edge: ReminderEdge, { leadTime, label }: LonghandNotice
): ParsedReminder {
    const extraRows = edge === "end" ? parts.endRows : [];
    return {
        ...parts.base,
        edge,
        leadTime,
        notices: edge === "start"
            ? { start: leadTime, end: "off" }
            : { start: "off", end: leadTime },
        datedRows: [ ...parts.keyRows, ...extraRows, ...(label ? [ label ] : []), ...parts.flags ],
        sourceId: label?.attribute.attributeId ?? null
    };
}

/** The longhand whose two notifications are off, as a notification at the start would come. */
function toOffLonghand(parts: LonghandParts): ParsedReminder {
    return {
        ...parts.base,
        edge: "start",
        leadTime: NO_LEAD,
        notices: { start: "off", end: "off" },
        datedRows: [ ...parts.keyRows, ...parts.flags ],
        sourceId: null
    };
}

/** A lead time of one edge of the longhand, with its label, `null` for the default. */
interface LonghandNotice {
    leadTime: ReminderDuration;
    label: ReminderRow | null;
}

/**
 * The lead times of one edge of the longhand: one per label of `names` that reaches the note, of
 * the first 50, or `fallback` without any label. An `off` among all of them gives none, and no
 * other label of the edge is read. `isOff` tells an edge without a notification by an `off` or
 * by default from one whose labels are at fault.
 */
function readNoticeLabels(
    labels: NoteLabels, faults: DefinitionFault[], names: string[],
    fallback: ReminderDuration | null
): { notices: LonghandNotice[]; isOff: boolean } {
    const rows = labels.list.filter(({ attribute }) =>
        attribute.type === "label" && names.includes(attribute.name));
    const notices = rows.map(({ attribute }) => parseNoticeLabel(attribute.value));
    if (notices.includes("off")) {
        return { notices: [], isOff: true };
    }
    if (rows.length === 0) {
        return fallback
            ? { notices: [ { leadTime: fallback, label: null } ], isOff: false }
            : { notices: [], isOff: true };
    }

    const result: LonghandNotice[] = [];
    for (const [ index, label ] of rows.slice(0, MAX_REMINDERS_PER_KIND).entries()) {
        const notice = notices[index];
        if (notice === null || notice === "off") {
            addFault(labels, faults, "unreadable", [ label ]);
            continue;
        }
        result.push({ leadTime: notice, label });
    }
    return { notices: result, isOff: false };
}

/** The first 50 `#reminder` labels of the shorthand form that the note owns (design 5.3). */
function getOwnShorthands(labels: NoteLabels): ReminderRow[] {
    return labels.list.filter(({ attribute }) => attribute.noteId === labels.noteId
        && attribute.type === "label" && attribute.name === "reminder"
        && getReminderMode(attribute.value) === "shorthand").slice(0, MAX_REMINDERS_PER_KIND);
}

/**
 * The shorthand reminders of one label: one for its start, unless it is `off`, and one for its
 * end, if the event has one. A label that gives neither is a reminder whose notifications are off.
 */
function readShorthand(
    labels: NoteLabels, label: ReminderRow, faults: DefinitionFault[]
): ShorthandParts {
    const result = parseReminderShorthand(label.attribute.value);
    if ("fault" in result) {
        addFault(labels, faults,
            result.fault === "unsupported-rule" ? "unsupported" : "unreadable", [ label ]);
        return { reminders: [], off: null };
    }

    const { reminder } = result;
    const checked = checkEventDates(reminder.dates);
    /* v8 ignore next 3 -- the shorthand parser checks the dates with the same function */
    if ("fault" in checked) {
        return { reminders: [], off: null };
    }
    const { notifyBeforeStart, notifyBeforeEnd } = reminder;
    const endLead = notifyBeforeEnd !== "off" && getEndAnchor(checked.times) !== null
        ? notifyBeforeEnd
        : null;
    const notices: ReminderNotices = { start: notifyBeforeStart, end: endLead ?? "off" };
    const base = {
        dates: padTimes(reminder.dates),
        times: checked.times,
        rule: reminder.rule,
        recurrence: reminder.recurrence,
        priority: reminder.priority,
        hasStartNotification: notifyBeforeStart !== "off",
        hasEndNotification: endLead !== null,
        notices,
        snooze: reminder.snooze,
        asksForReschedule: reminder.asksForReschedule,
        tracksOngoingProgress: reminder.tracksOngoingProgress,
        description: reminder.description,
        anchorId: reminder.anchorId,
        shorthandAttributeId: label.attribute.attributeId,
        shorthandValue: label.attribute.value,
        datedRows: [ label ],
        sourceId: label.attribute.attributeId
    };
    const reminders: ParsedReminder[] = [];
    if (notifyBeforeStart !== "off") {
        reminders.push({ ...base, edge: "start", leadTime: notifyBeforeStart });
    }
    if (endLead) {
        reminders.push({ ...base, edge: "end", leadTime: endLead });
    }
    const off: ParsedReminder | null = reminders.length === 0
        ? { ...base, edge: "start", leadTime: NO_LEAD }
        : null;
    return { reminders, off };
}

/** The ID of a reminder whose notifications are off: `off:` and its definition. */
function toOffId(noteId: string, reminder: Pick<ParsedReminder, "shorthandValue">) {
    return `off:${formatReminderDefinition(noteId, reminder.shorthandValue)}`;
}

/**
 * The anchor of the end of an event, as the key of a notification about the end hashes it: the
 * end, or the last day for a start without a time. `null` for an event without an end: its end
 * does not come after its start, or its start has no time and it lasts one day.
 */
export function getEndAnchor(times: EventTimes): string | null {
    const { end, isAllDay } = times;
    if (end === null || getAnchorDistance(times) === null) {
        return null;
    }
    return isAllDay ? formatLocalDate(getLastDay(end)) : formatLocalDateTime(end, true);
}

/** `offId` is the ID of a reminder whose notifications are off, in place of a notification ID. */
function toDefinition(
    labels: NoteLabels, reminder: ParsedReminder, settings: DefinitionSettings,
    kept?: KeptLastOccurrences, offId?: string
): ReminderDefinition {
    const { noteId } = labels;
    const { times, rule, edge } = reminder;
    const start = formatLocalDateTime(times.start, !times.isAllDay);
    const key = getReminderKey({
        anchorId: reminder.anchorId, start, recurrence: reminder.recurrence,
        leadTime: reminder.leadTime, end: edge === "end" ? getEndAnchor(times) : null
    });
    const notificationId = offId ?? getReminderNotificationId({
        noteId, key, zone: settings.zone,
        allDayTime: times.isAllDay ? settings.allDayTime : null
    });
    let lastOccurrence: number | undefined;

    return {
        noteId,
        key,
        notificationId,
        shorthandAttributeId: reminder.shorthandAttributeId,
        shorthandValue: reminder.shorthandValue,
        start,
        dates: reminder.dates,
        schedule: {
            start: times.start,
            isAllDay: times.isAllDay,
            // A start without a time ends at the midnight after its last day, whatever its end time.
            end: times.isAllDay && times.end !== null
                ? (getLastDay(times.end) + 1) * MINUTES_PER_DAY
                : times.end,
            rule,
            // Stepped to at the first read: a search reads it only for a range that can pass it.
            get lastOccurrence() {
                lastOccurrence ??= rule
                    ? findKept(kept, reminder, notificationId) ?? lastOccurrences.get(rule,
                        times.start)
                    : times.start;
                return lastOccurrence;
            },
            leadTime: reminder.leadTime,
            edge
        },
        recurrence: reminder.recurrence,
        snooze: reminder.snooze,
        asksForReschedule: reminder.asksForReschedule,
        tracksOngoingProgress: reminder.tracksOngoingProgress,
        description: reminder.description,
        group: labels.first.get("notificationGroup")?.attribute.value || null,
        anchorId: reminder.anchorId,
        edge,
        priority: reminder.priority,
        hasStartNotification: reminder.hasStartNotification,
        hasEndNotification: reminder.hasEndNotification,
        notices: reminder.notices,
        effectiveSinceMs: getEffectiveSince(labels, reminder)
    };
}

/**
 * The last occurrence that an entry kept for a counted rule: under the same source, that of an
 * entry of the same source, which shares the start and the rule; across a changed source, only
 * that of the same `#reminder` label under the same ID, since a shorthand has no exceptions.
 */
function findKept(kept: KeptLastOccurrences | undefined, reminder: ParsedReminder, id: string) {
    if (!kept || reminder.rule?.count === null) {
        return undefined;
    }
    const isLonghand = reminder.shorthandAttributeId === null;
    for (const entry of kept.entries) {
        const isSameLabel = !isLonghand && !entry.isLonghand
            && entry.sourceId === reminder.shorthandAttributeId;
        const isSameSource = isLonghand ? entry.isLonghand : isSameLabel;
        if (kept.isSameSource ? isSameSource : isSameLabel && entry.id === id) {
            return entry.lastOccurrence;
        }
    }
    return undefined;
}

/**
 * The newest date among the rows that make a reminder apply (design 6.1): its own rows, every
 * `template` and `inherit` relation of the walk, and the times of the activation records of its
 * kinds. A row's date is the date of the way that carried it first. A record of the kind `start`
 * or `end` counts for the longhand notifications of that edge.
 */
function getEffectiveSince(labels: NoteLabels, reminder: ParsedReminder) {
    const isLonghand = reminder.shorthandAttributeId === null;
    let sinceMs = Math.max(-Infinity, ...reminder.datedRows.map((row) => row.sinceMs));
    for (const { attribute, sinceMs: rowMs } of labels.list) {
        if (attribute.type === "relation"
            && (attribute.name === "template" || attribute.name === "inherit")) {
            sinceMs = Math.max(sinceMs, rowMs);
            continue;
        }
        const record = attribute.type === "label" && attribute.name === RECORD_LABEL
            ? readActivationRecord(attribute)
            : null;
        const isCounted = record?.kind === "all"
            || (record?.kind === "longhand" && isLonghand)
            || (record?.kind === reminder.edge && isLonghand)
            || (record?.kind === "self" && attribute.noteId === labels.noteId);
        if (record && isCounted) {
            sinceMs = Math.max(sinceMs, record.timeMs);
        }
    }
    return sinceMs;
}

/** Every label of a name that reaches the note, in the order of the walk. */
function getLabels(labels: NoteLabels, name: string) {
    return labels.list.filter(({ attribute }) =>
        attribute.type === "label" && attribute.name === name);
}

/**
 * A label of an event as `readEventLabels()` reads it: the label that `#calendar:<name>` names,
 * else the stock one, each by its first label and only with a value. `rows` are the labels that
 * gave the value, the `calendar:` label among them.
 */
function readEventLabel(labels: NoteLabels, name: string) {
    const rename = labels.first.get(`calendar:${name}`);
    const custom = rename?.attribute.value ? labels.first.get(rename.attribute.value) : undefined;
    if (rename && custom?.attribute.value) {
        return { value: custom.attribute.value, rows: [ rename, custom ] };
    }
    const stock = labels.first.get(name);
    return stock?.attribute.value ? { value: stock.attribute.value, rows: [ stock ] } : null;
}

/** The last day of an event whose start has no time, from its end: the day before that midnight. */
function getLastDay(end: number) {
    return Math.floor(end / MINUTES_PER_DAY) - 1;
}

/** The dates with the hour of each time in two digits. */
function padTimes(dates: EventDates): EventDates {
    return {
        ...dates,
        startTime: dates.startTime?.padStart(5, "0") ?? null,
        endTime: dates.endTime?.padStart(5, "0") ?? null
    };
}

/** A flag of the longhand: empty or any value but `false`. */
function readFlag(labels: NoteLabels, name: string) {
    const label = labels.first.get(name);
    return !!label && label.attribute.value.trim().toLowerCase() !== "false";
}

/** Adds a fault, dated by the labels at fault that the note owns. */
function addFault(
    labels: NoteLabels, faults: DefinitionFault[], code: DefinitionFaultCode,
    rows: ReminderRow[]
) {
    const ownedMs = rows.filter(({ attribute }) => attribute.noteId === labels.noteId)
        .map(({ attribute }) => readDateMs(attribute));
    faults.push({ code, writtenAtMs: ownedMs.length > 0 ? Math.max(...ownedMs) : null });
}
