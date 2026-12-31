/**
 * @module
 *
 * The reminders of a note (design 5): the longhand reminder of each class, one per lead time, and
 * the shorthand reminders of the labels that the note owns, each with its key, its notification
 * ID and `effectiveSince` (design 6.1), and the faults of the labels that define no reminder
 * (design 5.4). Every label is read through the walk of `label_walk.ts`, in the order of design
 * 5.1, under the names that the class gives it (`classes.ts` of commons).
 */

import {
    formatReminderDefinition,
    type ReminderEdge
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    findReminderClass,
    getReminderClass,
    REMINDER_CLASSES,
    type ReminderClass,
    type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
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
    type EventLabelName,
    type EventTimes,
    getAnchorDistance,
    readEventLabels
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
    type SimpleRule,
    withExceptions
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import {
    findSeriesIdentity,
    readSeriesForm,
    type SeriesIdentity
} from "@triliumnext/commons/src/lib/reminders/series_identity.js";
import {
    getReminderMode,
    parseReminderPriority,
    parseReminderRule,
    parseReminderShorthand,
    type ReminderPriority
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import type BAttribute from "../../becca/entities/battribute.js";
import optionService from "../options.js";
import { type ActivationRecord, readActivationRecord, RECORD_LABEL } from "./activation.js";
import { readPauses } from "./closings.js";
import {
    getReminderKey, getReminderNotificationId, type ReminderKeyInput
} from "./identity.js";
import {
    createLabelWalkPass,
    type LabelWalkPass,
    type ReachingAttribute,
    readDateMs,
    walkNoteAttributes
} from "./label_walk.js";
import type { ReminderPause, ScheduleDefinition } from "./schedule.js";

/** The most shorthand labels of a class, and lead times of its longhand, that a note reads. */
export const MAX_REMINDERS_PER_KIND = 50;
/** The time of day of a start without a time when the option cannot be read: 09:00. */
const DEFAULT_ALL_DAY_TIME = 9 * 60;
/** The most last occurrences of counted rules that `lastOccurrences` keeps. */
const LAST_OCCURRENCES_KEPT = 10_000;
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
        const key = `${start} ${rule.frequency} ${rule.interval} ${weekdays} ${rule.count} `
            + `${!!rule.countsStart} ${exceptions}`;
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
    reminderClass: ReminderClassName;
    key: string;
    /**
     * The key that the dates and the rule of the reminder give. Another than `key` only for a
     * series that moved, whose `key` stays that of its first dates (`series_identity.ts`).
     */
    fieldsKey: string;
    notificationId: string;
    /** The label of a shorthand reminder, `null` for the longhand of the class. */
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
    reminderClass: ReminderClassName;
    sourceId: string | null;
    isLonghand: boolean;
    lastOccurrence: number;
}

/**
 * The last occurrences that the entries of a note kept, which a read takes in place of a count:
 * by source while the rows that the reader reads hash as they did, and otherwise only for the same
 * shorthand label under the same ID.
 */
export interface KeptLastOccurrences {
    isSameSource: boolean;
    entries: readonly KeptLastOccurrence[];
}

/** What a read of reminders can take from another one. */
interface ReadOptions {
    /** Gives what the callbacks of the classes read for every note. */
    pass?: LabelWalkPass;
    kept?: KeptLastOccurrences;
}

/** A reminder of the list by the label that gives it and its ID. */
export interface ReminderLocator {
    id: string;
    reminderClass: ReminderClassName;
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
    /** The labels named as each class, its flags and its shorthands, in the order of the walk. */
    flags: Map<string, ReminderRow[]>;
    pass: LabelWalkPass;
    /** The pauses of each class, read for its first reminder. */
    pauses: Map<ReminderClassName, ReminderPause[]>;
}

/** The dates and the rule of a reminder. */
interface ParsedDates {
    dates: EventDates;
    times: EventTimes;
    rule: SimpleRule | null;
    recurrence: string | null;
}

/** The dates of the longhand of a class, with the rows that gave them. */
interface LonghandDates extends ParsedDates {
    /** The rows that the key of every reminder reads. */
    keyRows: ReminderRow[];
    /** The rows that the key of a reminder of the end also reads. */
    endRows: ReminderRow[];
}

/** What a longhand or a shorthand reminder gives before its identity. */
interface ParsedReminder extends ParsedDates {
    reminderClass: ReminderClassName;
    /** The start and the rule that the key hashes for a series that moved, else `null`. */
    identity: SeriesIdentity | null;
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

/** The longhand of a class before its definitions: its base and the lead times of both edges. */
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

/** The reminders of one shorthand label, or the reminder that is off for one that gives none. */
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
    return typeof list === "string" ? skip(list) : readRemindersFrom(noteId, list, settings, pass);
}

/** The attributes that reach a note in the order of the walk, or why its reminders are not read. */
export function walkReminderNote(
    noteId: string,
    pass: LabelWalkPass = createLabelWalkPass()
): ReachingAttribute[] | "missing" | "hidden" | "unread" {
    const note = becca.getNote(noteId);
    if (!note) {
        return "missing";
    }
    if (note.isHiddenCompletely()) {
        return "hidden";
    }
    return walkNoteAttributes(noteId, pass) ?? "unread";
}

/**
 * The reminders of a note from its walked attributes: `readNoteReminders()` after the walk.
 *
 * @param pass gives what the callbacks of the classes read for every note.
 */
export function readRemindersFrom(
    noteId: string,
    list: ReminderRow[],
    settings: DefinitionSettings,
    pass: LabelWalkPass = createLabelWalkPass()
): NoteReminders {
    const { reminders, faults, skipped } = readLocatedReminders(noteId, list, settings, { pass });
    return { reminders: reminders.map(({ definition }) => definition), faults, skipped };
}

/**
 * The reminders of a note from its walked attributes, each with the label that gives it, and the
 * reminders whose two notifications are off: the longhand of each class in the order of the
 * table, then the note's own shorthand labels in the order of the walk. Of two definitions that
 * share one of their two keys, the first counts, so a label with the dates of a series that moved
 * defines nothing beside it.
 */
export function readLocatedReminders(
    noteId: string,
    list: ReminderRow[],
    settings: DefinitionSettings,
    { pass = createLabelWalkPass(), kept }: ReadOptions = {}
): LocatedNoteReminders {
    const labels = indexLabels(noteId, list, pass);
    if (labels.first.has("template")) {
        return { ...skip("template"), reminders: [], off: [] };
    }
    if (labels.first.has("archived")) {
        return { ...skip("archived"), reminders: [], off: [] };
    }

    const faults: DefinitionFault[] = [];
    const parsed: ParsedReminder[] = [];
    const offParsed: ParsedReminder[] = [];
    for (const reminderClass of REMINDER_CLASSES) {
        const longhand = readLonghandParts(labels, faults, reminderClass);
        parsed.push(...longhand ? toLonghandReminders(longhand) : []);
        offParsed.push(...longhand?.isOff ? [ toOffLonghand(longhand) ] : []);
    }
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
            // Only a longhand has another `fieldsKey`, and the longhands come first.
            keys.add(definition.key).add(definition.fieldsKey);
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
 * The definitions of the located reminders alone, by their source: for a shorthand, its label; for
 * the longhand of a class, its base once, then the located notice. A located reminder whose
 * source no longer gives its ID is left out. Which source owns a key comes from the read that
 * located the reminders.
 */
export function readSourceDefinitions(
    noteId: string,
    list: ReminderRow[],
    settings: DefinitionSettings,
    locators: readonly ReminderLocator[],
    { pass = createLabelWalkPass(), kept }: ReadOptions = {}
): Map<string, ReminderDefinition> {
    const labels = indexLabels(noteId, list, pass);
    const found = new Map<string, ReminderDefinition>();
    if (labels.first.has("template") || labels.first.has("archived")) {
        return found;
    }

    const faults: DefinitionFault[] = [];
    const longhands = new Map<string, LonghandParts | null>();
    for (const { isLonghand, reminderClass } of locators) {
        if (isLonghand && !longhands.has(reminderClass)) {
            longhands.set(reminderClass,
                readLonghandParts(labels, faults, getReminderClass(reminderClass)));
        }
    }
    const shorthands = new Map(getOwnShorthands(labels)
        .map((label) => [ label.attribute.attributeId, label ]));
    for (const locator of locators) {
        let parsed: ParsedReminder[] = [];
        const longhand = longhands.get(locator.reminderClass);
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

/** A place that gives reminders: a shorthand label, or the longhand of one class on a note. */
export type ReminderSource = Pick<ReminderDefinition, "reminderClass" | "shorthandAttributeId">;

/** Whether two reminders of one note come from one source. */
export function isSameSource(a: ReminderSource, b: ReminderSource) {
    return a.reminderClass === b.reminderClass
        && a.shorthandAttributeId === b.shorthandAttributeId;
}

/**
 * The dates that a class reads of a note, whether they notify or not: those of its longhand,
 * whatever its flag and its notices say, and those of each shorthand label of the note. Dates or
 * a rule at fault give none. A template has none.
 */
export function readNoteDates(
    noteId: string, list: ReminderRow[], reminderClass: ReminderClass
): ScheduleDefinition[] {
    const labels = indexLabels(noteId, list, createLabelWalkPass());
    if (labels.first.has("template")) {
        return [];
    }
    const longhand = readLonghandDates(labels, [], reminderClass);
    const shorthands = getOwnShorthands(labels)
        .filter(({ attribute }) => attribute.name === reminderClass.name)
        .flatMap((label) => {
            const { reminders: [ reminder ], off } = readShorthand(labels, label, []);
            return reminder ?? off ?? [];
        });
    return [ ...longhand ? [ longhand ] : [], ...shorthands ]
        .map((dates) => toSchedule(dates, { leadTime: NO_LEAD, edge: "start" }));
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
    return !!becca.notes[noteId]?.getTargetRelations()
        .some(({ name }) => name === "template" || name === "inherit");
}

/**
 * Whether the five labels of an event read the same over the planned rows as over the walked
 * ones, so that a write moves no date and no rule of a calendar entry. The dates of a task have
 * fixed names, which no write of a reminder has.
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

function indexLabels(noteId: string, list: ReminderRow[], pass: LabelWalkPass): NoteLabels {
    const first = new Map<string, ReminderRow>();
    const flags = new Map<string, ReminderRow[]>(
        REMINDER_CLASSES.map(({ name }): [ string, ReminderRow[] ] => [ name, [] ]));
    for (const entry of list) {
        const { type, name } = entry.attribute;
        if (type === "label") {
            flags.get(name)?.push(entry);
            if (!first.has(name)) {
                first.set(name, entry);
            }
        }
    }
    return { noteId, list, first, flags, pass, pauses: new Map() };
}

/**
 * The longhand of a class on a note (design 5.2): an empty flag of the class reaches the note and
 * none with `off` does, and the note has the start date of the class. `null` without one, or for
 * one at fault. The callback of the class is no part of this: a reminder that it holds back is
 * defined.
 */
function readLonghandParts(
    labels: NoteLabels, faults: DefinitionFault[], reminderClass: ReminderClass
): LonghandParts | null {
    const { name, noticeLabels } = reminderClass;
    /* v8 ignore next -- `indexLabels()` gives each class a list */
    const flags = labels.flags.get(name) ?? [];
    const modes = flags.map(({ attribute }) => getReminderMode(attribute.value));
    if (!modes.includes("longhand") || modes.includes("off")) {
        return null;
    }
    const read = readLonghandDates(labels, faults, reminderClass);
    if (!read) {
        return null;
    }

    const parameters = reminderClass.labels;
    const snoozeLabel = getFirst(labels, parameters.snooze);
    const snooze = snoozeLabel?.attribute.value
        ? parseReminderDuration(snoozeLabel.attribute.value, "snooze")
        : null;
    if (snoozeLabel?.attribute.value && !snooze) {
        addFault(labels, faults, "unreadable", [ snoozeLabel ]);
        return null;
    }

    let priority: ReminderPriority = "medium";
    const priorityLabel = getFirst(labels, parameters.priority);
    if (priorityLabel?.attribute.value.trim()) {
        const value = parseReminderPriority(priorityLabel.attribute.value);
        if (!value) {
            addFault(labels, faults, "unreadable", [ priorityLabel ]);
            return null;
        }
        priority = value;
    }

    const { keyRows, endRows, ...dates } = read;
    const starts = readNoticeLabels(labels, faults, noticeLabels.start, NO_LEAD);
    const ends = getEndAnchor(dates.times) === null
        ? { notices: [], isOff: true }
        : readNoticeLabels(labels, faults, noticeLabels.end, null);
    const base: ReminderBase = {
        ...dates,
        reminderClass: name,
        identity: readIdentity(labels, reminderClass),
        priority,
        hasStartNotification: starts.notices.length > 0,
        hasEndNotification: ends.notices.length > 0,
        snooze,
        asksForReschedule: readFlag(labels, parameters.askForReschedule),
        tracksOngoingProgress: readFlag(labels, parameters.trackOngoingProgress),
        description: getFirst(labels, parameters.description)?.attribute.value || null,
        anchorId: null,
        shorthandAttributeId: null,
        shorthandValue: null
    };
    return {
        base, starts: starts.notices, ends: ends.notices, isOff: starts.isOff && ends.isOff,
        keyRows, endRows, flags
    };
}

/** The dates and the rule of the longhand of a class, whether it notifies or not. */
function readLonghandDates(
    labels: NoteLabels, faults: DefinitionFault[], reminderClass: ReminderClass
): LonghandDates | null {
    const startDate = readEventLabel(labels, "startDate", reminderClass);
    if (!startDate) {
        return null;
    }
    const startTime = readEventLabel(labels, "startTime", reminderClass);
    const endDate = readEventLabel(labels, "endDate", reminderClass);
    const endTime = readEventLabel(labels, "endTime", reminderClass);
    const recurrence = readEventLabel(labels, "recurrence", reminderClass);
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
    const parsedRule = recurrence ? parseReminderRule(recurrence.value, reminderClass) : null;
    if (recurrence && !parsedRule) {
        addFault(labels, faults, "unsupported", recurrence.rows);
        return null;
    }
    // Not among the dated rows: skipping one occurrence must not move `effectiveSince` past the
    // start of the current one.
    const { exceptionLabel } = reminderClass;
    const exceptions = parsedRule && exceptionLabel ? getLabels(labels, exceptionLabel) : [];
    const rule = parsedRule && withExceptions(parsedRule,
        exceptions.map(({ attribute }) => attribute.value));

    return {
        dates: padTimes(dates),
        times: checked.times,
        rule,
        recurrence: recurrence?.value.trim() ?? null,
        keyRows: [ startDate, startTime, recurrence ].flatMap((row) => row?.rows ?? []),
        // The key of the end reads the end date, and the end time only for a start with a time.
        endRows: [ endDate, checked.times.isAllDay ? null : endTime ]
            .flatMap((row) => row?.rows ?? [])
    };
}

/** The identity that a series keeps from before it moved, by the note's own label of the class. */
function readIdentity(labels: NoteLabels, reminderClass: ReminderClass): SeriesIdentity | null {
    const { seriesLabel } = reminderClass;
    const values = seriesLabel === null ? [] : getLabels(labels, seriesLabel)
        .filter(({ attribute }) => attribute.noteId === labels.noteId)
        .map(({ attribute }) => attribute.value);
    return values.length === 0 ? null : findSeriesIdentity(values, readSeriesForm(
        (name) => labels.first.get(name)?.attribute.value ?? null, reminderClass));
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
    labels: NoteLabels, faults: DefinitionFault[], names: readonly string[],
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

/**
 * The labels of the shorthand form that the note owns (design 5.3), the first 50 of each class, in
 * the order of the walk.
 */
function getOwnShorthands({ noteId, list, flags }: NoteLabels): ReminderRow[] {
    const own = [ ...flags.values() ].map((rows) => rows.filter(({ attribute }) =>
        attribute.noteId === noteId && getReminderMode(attribute.value) === "shorthand"));
    const counted = own.flatMap((rows) => rows.slice(0, MAX_REMINDERS_PER_KIND));
    // Labels of one class are in their order already.
    return own.filter((rows) => rows.length > 0).length < 2
        ? counted
        : list.filter((row) => counted.includes(row));
}

/**
 * The shorthand reminders of one label: one for its start, unless it is `off`, and one for its
 * end, if the event has one. A label that gives neither is a reminder whose notifications are off.
 */
function readShorthand(
    labels: NoteLabels, label: ReminderRow, faults: DefinitionFault[]
): ShorthandParts {
    const reminderClass = findReminderClass(label.attribute.name);
    /* v8 ignore next 3 -- `getOwnShorthands()` gives the labels of the classes alone */
    if (!reminderClass) {
        return { reminders: [], off: null };
    }
    const result = parseReminderShorthand(label.attribute.value, reminderClass);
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
        reminderClass: reminderClass.name,
        identity: null,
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
function toOffId(
    noteId: string, { reminderClass, shorthandValue }: Pick<ParsedReminder, "reminderClass"
        | "shorthandValue">
) {
    return `off:${formatReminderDefinition(reminderClass, noteId, shorthandValue)}`;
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
    const { times, edge, identity, reminderClass } = reminder;
    const start = formatLocalDateTime(times.start, !times.isAllDay);
    const fields: ReminderKeyInput = {
        reminderClass, anchorId: reminder.anchorId, start, recurrence: reminder.recurrence,
        leadTime: reminder.leadTime, end: edge === "end" ? getEndAnchor(times) : null
    };
    const fieldsKey = getReminderKey(fields);
    const key = identity
        ? getReminderKey({ ...fields, start: identity.start, recurrence: identity.rule })
        : fieldsKey;
    const notificationId = offId ?? getReminderNotificationId({
        noteId, key, zone: settings.zone,
        allDayTime: times.isAllDay ? settings.allDayTime : null
    });

    return {
        noteId,
        reminderClass,
        key,
        fieldsKey,
        notificationId,
        shorthandAttributeId: reminder.shorthandAttributeId,
        shorthandValue: reminder.shorthandValue,
        start,
        dates: reminder.dates,
        schedule: toSchedule(reminder, {
            leadTime: reminder.leadTime,
            edge,
            pauses: readNotePauses(labels, reminderClass)
        }, () => findKept(kept, reminder, notificationId)),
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
 * The schedule of dates and a rule.
 *
 * @param findLast gives a last occurrence that was kept from an earlier read.
 */
function toSchedule(
    { times, rule }: ParsedDates,
    options: Pick<ScheduleDefinition, "leadTime" | "edge" | "pauses">,
    findLast?: () => number | undefined
): ScheduleDefinition {
    const { start, end, isAllDay } = times;
    let lastOccurrence: number | undefined;
    return {
        ...options,
        start,
        isAllDay,
        // A start without a time ends at the midnight after its last day, whatever its end time.
        end: isAllDay && end !== null ? (getLastDay(end) + 1) * MINUTES_PER_DAY : end,
        rule,
        // Stepped to at the first read: a search reads it only for a range that can pass it.
        get lastOccurrence() {
            lastOccurrence ??= rule
                ? findLast?.() ?? lastOccurrences.get(rule, start)
                : start;
            return lastOccurrence;
        }
    };
}

/** The pauses of a class on the note, read once for all of its reminders. */
function readNotePauses(labels: NoteLabels, reminderClass: ReminderClassName) {
    let pauses = labels.pauses.get(reminderClass);
    if (!pauses) {
        const { noteId, list, first, pass } = labels;
        pauses = readPauses(reminderClass,
            { noteId, list, getFirst: (name) => first.get(name) }, pass);
        labels.pauses.set(reminderClass, pauses);
    }
    return pauses;
}

/**
 * The last occurrence that an entry kept for a counted rule: under the same source, that of an
 * entry of the same source, which shares the start and the rule; across a changed source, only
 * that of the same shorthand label under the same ID, since a shorthand has no exceptions.
 */
function findKept(kept: KeptLastOccurrences | undefined, reminder: ParsedReminder, id: string) {
    if (!kept || reminder.rule?.count === null) {
        return undefined;
    }
    const isLonghand = reminder.shorthandAttributeId === null;
    for (const entry of kept.entries) {
        if (entry.reminderClass !== reminder.reminderClass) {
            continue;
        }
        const isSameLabel = !isLonghand && !entry.isLonghand
            && entry.sourceId === reminder.shorthandAttributeId;
        const isOfSource = isLonghand ? entry.isLonghand : isSameLabel;
        if (kept.isSameSource ? isOfSource : isSameLabel && entry.id === id) {
            return entry.lastOccurrence;
        }
    }
    return undefined;
}

/**
 * The newest date among the rows that make a reminder apply (design 6.1): its own rows, every
 * `template` and `inherit` relation of the walk, and the times of the activation records of its
 * kinds. A row's date is the date of the way that carried it first. A record of a class counts for
 * its longhand, and one of the kind `start` or `end` for the longhand notifications of that edge.
 */
function getEffectiveSince(labels: NoteLabels, reminder: ParsedReminder) {
    const isCounted = ({ scope, reminderClass }: ActivationRecord, isOwn: boolean) => {
        if (reminderClass === null) {
            return scope === "all" || isOwn;
        }
        return reminder.shorthandAttributeId === null && reminderClass === reminder.reminderClass
            && (scope === "longhand" || scope === reminder.edge);
    };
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
        if (record && isCounted(record, attribute.noteId === labels.noteId)) {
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

/** The first label of a parameter, `undefined` also for a parameter that the class lacks. */
function getFirst(labels: NoteLabels, name: string | undefined) {
    return name === undefined ? undefined : labels.first.get(name);
}

/**
 * A label of the dates of a class as `readEventLabels()` reads it: the label that
 * `#calendar:<name>` names, for a class with such names, else the one of the class, each by its
 * first label and only with a value. `rows` are the labels that gave the value, the `calendar:`
 * label among them.
 */
function readEventLabel(
    labels: NoteLabels, name: EventLabelName, { dates, hasCalendarNames }: ReminderClass
) {
    const rename = hasCalendarNames ? labels.first.get(`calendar:${name}`) : undefined;
    const custom = rename?.attribute.value ? labels.first.get(rename.attribute.value) : undefined;
    if (rename && custom?.attribute.value) {
        return { value: custom.attribute.value, rows: [ rename, custom ] };
    }
    const stock = getFirst(labels, dates[name] ?? undefined);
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
function readFlag(labels: NoteLabels, name: string | undefined) {
    const label = getFirst(labels, name);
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
