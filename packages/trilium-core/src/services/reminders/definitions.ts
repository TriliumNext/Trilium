/**
 * @module
 *
 * The reminders of a note (design 5): the longhand reminder, one per lead time, and the shorthand
 * reminders of the labels that the note owns, each with its key, its notification ID and
 * `effectiveSince` (design 6.1), and the faults of the labels that define no reminder (design
 * 5.4). Every label is read through the walk of `label_walk.ts`, in the order of design 5.1.
 */

import {
    type ReminderDuration,
    parseReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
    EVENT_LABELS,
    type EventDates,
    type EventTimes,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { createLabelReader } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    formatLocalDateTime,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    parseSimpleRule,
    type SimpleRule
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import {
    getReminderMode,
    parseReminderShorthand
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import type BAttribute from "../../becca/entities/battribute.js";
import optionService from "../options.js";
import { hashedBlobId } from "../utils/index.js";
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
        const key = `${start} ${rule.frequency} ${rule.interval} ${weekdays} ${rule.count}`;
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
    /** Since when the reminder has applied to the note, in milliseconds. */
    effectiveSinceMs: number;
    /** A hash of the rows that define the reminder, with their dates (design 6.4). */
    revision: string;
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
    snooze: ReminderDuration | null;
    asksForReschedule: boolean;
    tracksOngoingProgress: boolean;
    description: string | null;
    anchorId: string | null;
    shorthandAttributeId: string | null;
    shorthandValue: string | null;
    /** The rows whose dates `effectiveSince` counts, beside those of every reminder. */
    datedRows: ReminderRow[];
    /** The rows whose content and dates the revision hashes. */
    revisionRows: ReminderAttribute[];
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
    const labels = indexLabels(noteId, list);
    if (labels.first.has("template")) {
        return skip("template");
    }
    if (labels.first.has("archived")) {
        return skip("archived");
    }

    const faults: DefinitionFault[] = [];
    const parsed = [
        ...readLonghand(labels, faults),
        ...readShorthands(labels, faults)
    ];
    const reminders: ReminderDefinition[] = [];
    const keys = new Set<string>();
    for (const reminder of parsed) {
        const definition = toDefinition(labels, reminder, settings);
        if (!keys.has(definition.key)) {
            keys.add(definition.key);
            reminders.push(definition);
        }
    }
    return { reminders, faults, skipped: null };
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
export function readStoredOption(name: "reminderTimeZone" | "reminderAllDayTime"
    | "reminderDefaultSnooze" | "formattingLocale" | "locale") {
    return optionService.getOptionOrNull(name) ?? "";
}

/**
 * Whether a `template` or `inherit` relation names the note. Such a relation gives every label of
 * the note, inheritable or not, to the note that owns the relation.
 */
export function isTakenAsTemplate(noteId: string) {
    return !!becca.notes[noteId]?.getTargetRelations()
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
 * The longhand reminders (design 5.2): an empty `#reminder` reaches the note and no
 * `#reminder=off` does, and the note has a start date. One reminder per lead time.
 */
function readLonghand(labels: NoteLabels, faults: DefinitionFault[]): ParsedReminder[] {
    const flags = getLabels(labels, "reminder");
    const modes = flags.map(({ attribute }) => getReminderMode(attribute.value));
    if (!modes.includes("longhand") || modes.includes("off")) {
        return [];
    }

    const startDate = readEventLabel(labels, "startDate");
    if (!startDate) {
        return [];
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
        return [];
    }
    const rule = recurrence ? parseSimpleRule(recurrence.value) : null;
    if (recurrence && !rule) {
        addFault(labels, faults, "unsupported", recurrence.rows);
        return [];
    }

    const snoozeLabel = labels.first.get("reminder:snooze");
    const snooze = snoozeLabel?.attribute.value
        ? parseReminderDuration(snoozeLabel.attribute.value, "snooze")
        : null;
    if (snoozeLabel?.attribute.value && !snooze) {
        addFault(labels, faults, "unreadable", [ snoozeLabel ]);
        return [];
    }

    const keyRows = [ ...dateRows, startTime, recurrence ]
        .flatMap((row) => row?.rows ?? []);
    const revisionRows = [
        ...[ startDate, startTime, endDate, endTime, recurrence ].flatMap((row) => row?.rows ?? []),
        ...flags,
        ...[ "reminder:snooze", "reminder:askForReschedule", "reminder:trackOngoingProgress",
            "reminder:description" ].flatMap((name) => labels.first.get(name) ?? [])
    ].map(({ attribute }) => attribute);
    const base = {
        dates: padTimes(dates),
        times: checked.times,
        rule,
        recurrence: recurrence?.value.trim() ?? null,
        snooze,
        asksForReschedule: readFlag(labels, "reminder:askForReschedule"),
        tracksOngoingProgress: readFlag(labels, "reminder:trackOngoingProgress"),
        description: labels.first.get("reminder:description")?.attribute.value || null,
        anchorId: null,
        shorthandAttributeId: null,
        shorthandValue: null
    };

    const leadLabels = getLabels(labels, "reminder:notifyInAdvance")
        .slice(0, MAX_REMINDERS_PER_KIND);
    if (leadLabels.length === 0) {
        return [ {
            ...base, leadTime: { days: 0, minutes: 0 }, datedRows: [ ...keyRows, ...flags ],
            revisionRows
        } ];
    }

    const reminders: ParsedReminder[] = [];
    for (const leadLabel of leadLabels) {
        const leadTime = parseReminderDuration(leadLabel.attribute.value, "lead");
        if (!leadTime) {
            addFault(labels, faults, "unreadable", [ leadLabel ]);
            continue;
        }
        reminders.push({
            ...base, leadTime, datedRows: [ ...keyRows, leadLabel, ...flags ],
            revisionRows: [ ...revisionRows, leadLabel.attribute ]
        });
    }
    return reminders;
}

/** The shorthand reminders (design 5.3), of the `#reminder` labels that the note owns. */
function readShorthands(labels: NoteLabels, faults: DefinitionFault[]): ParsedReminder[] {
    const own = labels.list.filter(({ attribute }) => attribute.noteId === labels.noteId
        && attribute.type === "label" && attribute.name === "reminder"
        && getReminderMode(attribute.value) === "shorthand");

    const reminders: ParsedReminder[] = [];
    for (const label of own.slice(0, MAX_REMINDERS_PER_KIND)) {
        const result = parseReminderShorthand(label.attribute.value);
        if ("fault" in result) {
            addFault(labels, faults,
                result.fault === "unsupported-rule" ? "unsupported" : "unreadable", [ label ]);
            continue;
        }

        const { reminder } = result;
        const checked = checkEventDates(reminder.dates);
        /* v8 ignore next 3 -- the shorthand parser checks the dates with the same function */
        if ("fault" in checked) {
            continue;
        }
        reminders.push({
            dates: padTimes(reminder.dates),
            times: checked.times,
            rule: reminder.rule,
            recurrence: reminder.recurrence,
            leadTime: reminder.notifyInAdvance ?? { days: 0, minutes: 0 },
            snooze: reminder.snooze,
            asksForReschedule: reminder.asksForReschedule,
            tracksOngoingProgress: reminder.tracksOngoingProgress,
            description: reminder.description,
            anchorId: reminder.anchorId,
            shorthandAttributeId: label.attribute.attributeId,
            shorthandValue: label.attribute.value,
            datedRows: [ label ],
            revisionRows: [ label.attribute ]
        });
    }
    return reminders;
}

function toDefinition(
    labels: NoteLabels, reminder: ParsedReminder, settings: DefinitionSettings
): ReminderDefinition {
    const { noteId } = labels;
    const { times, rule } = reminder;
    const start = formatLocalDateTime(times.start, !times.isAllDay);
    const key = getReminderKey({
        anchorId: reminder.anchorId, start, recurrence: reminder.recurrence,
        leadTime: reminder.leadTime
    });
    let lastOccurrence: number | undefined;

    return {
        noteId,
        key,
        notificationId: getReminderNotificationId({
            noteId, key, zone: settings.zone,
            allDayTime: times.isAllDay ? settings.allDayTime : null
        }),
        shorthandAttributeId: reminder.shorthandAttributeId,
        shorthandValue: reminder.shorthandValue,
        start,
        dates: reminder.dates,
        schedule: {
            start: times.start,
            isAllDay: times.isAllDay,
            end: times.end,
            rule,
            // Stepped to at the first read: a search reads it only for a range that can pass it.
            get lastOccurrence() {
                lastOccurrence ??= rule ? lastOccurrences.get(rule, times.start) : times.start;
                return lastOccurrence;
            },
            leadTime: reminder.leadTime
        },
        recurrence: reminder.recurrence,
        snooze: reminder.snooze,
        asksForReschedule: reminder.asksForReschedule,
        tracksOngoingProgress: reminder.tracksOngoingProgress,
        description: reminder.description,
        group: labels.first.get("notificationGroup")?.attribute.value || null,
        anchorId: reminder.anchorId,
        effectiveSinceMs: getEffectiveSince(labels, reminder),
        // Hashed when read, since only the answer routes read it.
        get revision() {
            return hashedBlobId(JSON.stringify(reminder.revisionRows.map((row) =>
                [ row.attributeId, row.noteId, row.name, row.value, row.utcDateModified ])));
        }
    };
}

/**
 * The newest date among the rows that make a reminder apply (design 6.1): its own rows, every
 * `template` and `inherit` relation of the walk, and the times of the activation records of its
 * kinds. A row's date is the date of the way that carried it first.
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
