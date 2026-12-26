/**
 * @module
 *
 * The model of the longhand reminder: the reminder of an event as its labels give it, read in the
 * order of the walk as `readLonghand()` of core reads them, and the label writes that give the
 * note the reminder of a draft. The event popup of the calendar edits the labels of one event.
 * The reminder defaults of a collection are inheritable labels of its note, which reach every
 * child.
 *
 * A label is read by its role, and written under the name that a class of reminders gives the role
 * (`classes.ts` of commons). The functions take the class last, `reminder` by default. A part that
 * the class lacks is not read, and no write is planned for it.
 */

import type { NoteType } from "@triliumnext/commons";
import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    DEFAULT_REMINDER_CLASS,
    REMINDER_CLASSES,
    type ReminderClass,
    type ReminderParameter
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    minutesToReminderDuration,
    parseNoticeLabel,
    parseReminderDuration,
    REMINDER_DURATION_MAX_DAYS,
    type ReminderDuration,
    reminderDurationToMinutes,
    type ReminderNotice
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
    type EventDateLabelName,
    getAnchorDistance,
    type LabelReader
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    createLabelReader,
    walkAttributes,
    type WalkAttribute,
    type WalkNote
} from "@triliumnext/commons/src/lib/reminders/label_order.js";
import { MINUTES_PER_DAY } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getReminderMode,
    parseReminderPriority,
    type ReminderPriority
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import type { AttributeType, default as FAttribute } from "../../entities/fattribute";
import type FNote from "../../entities/fnote";
import froca from "../../services/froca";
import server from "../../services/server";
import ws from "../../services/ws";
import type { DurationUnit } from "../react/DurationPicker";

/** What a label is for the reminders of a class: the flag, a parameter, or the note's group. */
export type ReminderLabelRole = "flag" | "group" | ReminderParameter;

/** A label that reaches the note, in the order of the walk. */
export interface ReminderLabel {
    attributeId: string;
    name: string;
    role: ReminderLabelRole;
    value: string;
    isInheritable: boolean;
    /** Whether the note owns the label, and so can change it. */
    isOwned: boolean;
}

/** The notification about the start of the event, or the one about its end. */
export interface EdgeReminder {
    isOn: boolean;
    /** The first lead time of the labels, also while the edge is off; `null` without one. */
    leadTime: ReminderDuration | null;
    /** Why the row can't change the lead time: several lead times, or one from another note. */
    lock: "several" | "inherited" | null;
    /** Why the edge can't be switched on: an `off` from another note, or no end. */
    blocker: "off-elsewhere" | "no-end" | null;
}

/** The parameters that the notifications about the start and the end share. */
export interface ReminderParameters {
    priority: ReminderPriority;
    tracksOngoingProgress: boolean;
    asksForReschedule: boolean;
}

/** The longhand reminder of an event, as its labels give it. */
export interface EventReminder extends ReminderParameters {
    start: EdgeReminder;
    end: EdgeReminder;
}

/** The reminder as the row shows it. A change in the row writes a new draft. */
export interface ReminderDraft extends ReminderParameters {
    start: EdgeDraft;
    end: EdgeDraft;
}

export interface EdgeDraft {
    isOn: boolean;
    leadTime: ReminderDuration;
}

/** The reminder defaults that a note gives its children, as its labels give them. */
export interface ReminderDefaults extends EventReminder {
    /** The first `#notificationGroup`, empty without one. */
    group: string;
    /** The first snooze label; `null` without one, or with an empty or wrong value. */
    snooze: ReminderDuration | null;
}

/** The reminder defaults as the card shows them. A change in the card writes a new draft. */
export interface ReminderDefaultsDraft extends ReminderDraft {
    group: string;
    snooze: ReminderDuration | null;
}

/** The dates of an event, as its labels or the form of a new event give them. */
export type EventDateValues = Partial<Record<EventDateLabelName, string | null>>;

/** One write of a label of the note. */
export type ReminderLabelWrite =
    | { kind: "add"; name: string; value: string }
    | { kind: "update"; attributeId: string; name: string; value: string }
    | { kind: "remove"; attributeId: string };

/** The unit of a custom lead time or snooze. The durations of reminders have no month. */
export type LeadTimeUnit = Exclude<DurationUnit, "months">;

export const LEAD_TIME_UNITS: readonly LeadTimeUnit[] = [ "minutes", "hours", "days" ];

/** The lead time of a notification at the start or the end itself. */
export const AT_THE_TIME: ReminderDuration = { days: 0, minutes: 0 };

/** The lead times that the list offers after the time itself. */
export const LEAD_TIME_PRESETS: readonly ReminderDuration[] = [
    { days: 0, minutes: 5 },
    { days: 0, minutes: 15 },
    { days: 0, minutes: 30 },
    { days: 0, minutes: 60 },
    { days: 1, minutes: 0 },
    { days: 2, minutes: 0 },
    { days: 7, minutes: 0 },
    { days: 14, minutes: 0 }
];

/** The longest lead time, and the longest snooze, in minutes. */
export const MAX_LEAD_MINUTES = REMINDER_DURATION_MAX_DAYS * MINUTES_PER_DAY;

export const UNIT_MINUTES: Record<LeadTimeUnit, number> = {
    minutes: 1, hours: 60, days: MINUTES_PER_DAY
};

/** The label of the group, which every class of reminders reads. */
const GROUP_LABEL = "notificationGroup";
/** The parameter of the notices of each edge. */
const NOTICE_ROLES: Record<ReminderEdge, ReminderParameter> = {
    start: "notifyBeforeStart",
    end: "notifyBeforeEnd"
};
/** The role of each label of a class, its old names included, by the name of the label. */
const LABEL_ROLES = new Map(REMINDER_CLASSES.map((reminderClass) =>
    [ reminderClass.name, listLabelRoles(reminderClass) ]));

/** The labels of a class of reminders that reach `note`, in the order of the walk. */
export function readReminderLabels(
    note: FNote, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): ReminderLabel[] {
    const attributes = walkAttributes(toWalkNote(note)) ?? note.getAttributes();
    return toReminderLabels(attributes, ({ noteId }) => noteId === note.noteId, reminderClass);
}

/**
 * The reminder labels that will reach a new child of `parent` made from the template
 * `templateNoteId`, in the order of the walk. The new note owns only the copies of the `child:`
 * labels of `parent`.
 */
export function readNewEventReminderLabels(
    parent: FNote, templateNoteId?: string
): ReminderLabel[] {
    const copies = copyChildLabels(parent);
    return toReminderLabels(walkNewChild(parent, templateNoteId, copies),
        (attribute) => copies.includes(attribute), DEFAULT_REMINDER_CLASS);
}

/**
 * Reads the labels that will reach a new child of `parent` of the type `type`, made from the
 * loaded template `templateNoteId`. Loads the targets of the `child:` relations, and applies
 * `child:template` as `copyChildAttributes()` of core does: not beside `templateNoteId`, and not
 * from a note of another type.
 */
export async function getNewChildLabelReader(
    parent: FNote, type: NoteType, templateNoteId?: string
): Promise<LabelReader> {
    const relations = copyChildAttributes(parent, "relation").filter(({ name }) =>
        name === "inherit" || (name === "template" && !templateNoteId));
    await froca.getNotes(relations.map(({ value }) => value), true);

    const applied = relations.filter(({ name, value }) =>
        name === "inherit" || froca.notes[value]?.type === type);
    return createLabelReader(
        walkNewChild(parent, templateNoteId, [ ...copyChildLabels(parent), ...applied ]));
}

/**
 * The reminder labels that reach a new child of `note`, in the order of the walk: the reminder
 * defaults of `note`. The note owns its inheritable labels among them.
 */
export function readReminderDefaultLabels(
    note: FNote, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): ReminderLabel[] {
    const ownIds = new Set(note.getOwnedAttributes().map(({ attributeId }) => attributeId));
    return toReminderLabels(walkNewChild(note), ({ attributeId }) => ownIds.has(attributeId),
        reminderClass);
}

/**
 * The longest lead time of a notification about the end of an event, in minutes: the distance
 * from the anchor of the start to that of the end. `null` for an event without an end.
 */
export function getEndLeadLimit({
    startDate, endDate, startTime, endTime
}: EventDateValues): number | null {
    if (!startDate) {
        return null;
    }
    const checked = checkEventDates({
        startDate, endDate: endDate ?? null, startTime: startTime ?? null, endTime: endTime ?? null
    });
    return "fault" in checked ? null : getAnchorDistance(checked.times);
}

/** Whether the longhand reaches the note: an empty flag does, and none with `off`. */
export function isLonghandOn(labels: ReminderLabel[]) {
    return labels.some(isLonghandFlag) && !labels.some(isOffFlag);
}

/** Reads the longhand reminder of an event from the labels that reach it. */
export function readEventReminder(
    labels: ReminderLabel[], hasEnd: boolean, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): EventReminder {
    const context = {
        isLonghandOn: isLonghandOn(labels),
        isOffElsewhere: labels.some((label) => !label.isOwned && isOffFlag(label))
    };

    return {
        start: readEdge(labels, "start", { ...context, hasEnd: true }),
        end: readEdge(labels, "end", { ...context, hasEnd: hasEnd && hasEndNotice(reminderClass) }),
        priority: readPriority(getValue(labels, "priority")),
        tracksOngoingProgress: readFlagValue(getValue(labels, "trackOngoingProgress")),
        asksForReschedule: readFlagValue(getValue(labels, "askForReschedule"))
    };
}

/** Reads the reminder defaults from the labels that `readReminderDefaultLabels()` gives. */
export function readReminderDefaults(
    labels: ReminderLabel[], reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): ReminderDefaults {
    return {
        ...readEventReminder(labels, true, reminderClass),
        group: readGroup(getValue(labels, "group")),
        snooze: readSnooze(getValue(labels, "snooze"))
    };
}

/**
 * The draft that the row shows for `reminder`. A value that the labels no longer give, such as
 * the priority of a reminder switched off, comes from `previous`, so that switching the reminder
 * on again gives it back.
 */
export function toReminderDraft(
    reminder: EventReminder, previous: ReminderDraft | null
): ReminderDraft {
    const isOn = reminder.start.isOn || reminder.end.isOn;
    const keepsPrevious = !isOn && previous !== null;
    return {
        start: {
            isOn: reminder.start.isOn,
            leadTime: reminder.start.leadTime ?? previous?.start.leadTime ?? AT_THE_TIME
        },
        end: {
            isOn: reminder.end.isOn,
            leadTime: reminder.end.leadTime ?? previous?.end.leadTime ?? AT_THE_TIME
        },
        priority: keepsPrevious ? previous.priority : reminder.priority,
        tracksOngoingProgress: keepsPrevious
            ? previous.tracksOngoingProgress
            : reminder.tracksOngoingProgress,
        asksForReschedule: keepsPrevious ? previous.asksForReschedule : reminder.asksForReschedule
    };
}

/**
 * The draft that the card shows for `defaults`. The lead time of the start and the other values
 * come from the labels, which keep them while the notifications are off. The labels drop the lead
 * time of the end while it is off, so that one comes from `previous`, as in `toReminderDraft()`.
 */
export function toReminderDefaultsDraft(
    defaults: ReminderDefaults, previous: ReminderDefaultsDraft | null
): ReminderDefaultsDraft {
    return {
        start: { isOn: defaults.start.isOn, leadTime: defaults.start.leadTime ?? AT_THE_TIME },
        end: toReminderDraft(defaults, previous).end,
        priority: defaults.priority,
        tracksOngoingProgress: defaults.tracksOngoingProgress,
        asksForReschedule: defaults.asksForReschedule,
        group: defaults.group,
        snooze: defaults.snooze
    };
}

/** `draft` with the lead time of `edge` changed. */
export function withLeadTime<D extends ReminderDraft>(
    draft: D, edge: ReminderEdge, leadTime: ReminderDuration
): D {
    return { ...draft, [edge]: { ...draft[edge], leadTime } };
}

/**
 * The writes that give the note the reminder of `draft`, in order. Only labels that the note owns
 * change, and an edge whose lead time the row can't change (`EdgeReminder.lock`) keeps it. With
 * both notifications off, the longhand goes, or with `isKeptOff` stays with both edges off.
 */
export function planReminderWrites(
    labels: ReminderLabel[], draft: ReminderDraft, hasEnd: boolean, isKeptOff = false,
    reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): ReminderLabelWrite[] {
    const isEndOn = draft.end.isOn && hasEnd && hasEndNotice(reminderClass);
    if (!draft.start.isOn && !isEndOn && !isKeptOff) {
        // As `removeLonghand()` of core does, the labels that the note does not pass on go.
        return planRemoval(labels, (label) => label.isOwned && !label.isInheritable
            && (isLonghandFlag(label) || isParameter(label)), reminderClass);
    }
    return planLonghand(labels, draft, hasEnd,
        planEdge(labels, "start", draft.start, reminderClass), reminderClass);
}

/**
 * The reminder that the labels give a new child of `parent` made from the template
 * `templateNoteId` on `dates`, and the draft that the new event gets: `draft`, or else that
 * reminder, fitted to the dates.
 */
export function readNewEventReminder(
    parent: FNote, templateNoteId: string | undefined, dates: EventDateValues,
    draft: ReminderDraft | null
) {
    const endLeadLimit = getEndLeadLimit(dates);
    const labels = readNewEventReminderLabels(parent, templateNoteId);
    const reminder = readEventReminder(labels, endLeadLimit !== null);
    const fitted = fitNewEventDraft(draft ?? toReminderDraft(reminder, null), endLeadLimit,
        reminder.end.lock !== null);
    return { reminder, endLeadLimit, draft: fitted };
}

/**
 * `draft` as a new event with `endLeadLimit` gets it: no notification about the end without an
 * end, and the lead time of the end cut to the limit, so that it does not come before the start.
 * A locked lead time stays, as `planEdge()` keeps it.
 */
export function fitNewEventDraft(
    draft: ReminderDraft, endLeadLimit: number | null, isEndLocked: boolean
): ReminderDraft {
    if (endLeadLimit === null) {
        return { ...draft, end: { ...draft.end, isOn: false } };
    }
    const end = fitEndLeadTime(draft.end, endLeadLimit, isEndLocked);
    return end === draft.end ? draft : { ...draft, end };
}

/**
 * `end` with its lead time cut to `endLeadLimit`, so that it does not come before the start. A
 * locked lead time stays, as `planEdge()` keeps it.
 */
export function fitEndLeadTime(end: EdgeDraft, endLeadLimit: number, isLocked: boolean): EdgeDraft {
    const limit = getLeadTimeLimit("end", endLeadLimit);
    if (isLocked || reminderDurationToMinutes(end.leadTime) <= limit) {
        return end;
    }
    return { ...end, leadTime: minutesToReminderDuration(limit) };
}

/**
 * The writes that give a note the reminder defaults of `draft`, on the labels that
 * `readReminderDefaultLabels()` reads. Only labels that the note owns change, and the caller adds
 * labels as inheritable, so that they reach the children. While the start is off, the note keeps
 * its lead time for the reminders of children that have a flag of their own, beside an
 * `off` while the end is on. Switching the last notification off removes the note's flags and the
 * labels of the end, and its other labels stay for those reminders. While both stay off, the
 * labels of the switches do not change.
 */
export function planReminderDefaultWrites(
    labels: ReminderLabel[], draft: ReminderDefaultsDraft,
    reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): ReminderLabelWrite[] {
    const writes = [
        ...planValue(labels, getWrittenLabel("group", reminderClass), draft.group.trim(),
            readGroup, (group) => group),
        ...planValue(labels, getWrittenLabel("snooze", reminderClass), formatSnooze(draft.snooze),
            readSnoozeValue, (value) => value)
    ];
    if (draft.start.isOn || (draft.end.isOn && hasEndNotice(reminderClass))) {
        // The `off` comes first, so that the start never reads on while its lead time changes.
        const start = draft.start.isOn
            ? planEdge(labels, "start", draft.start, reminderClass)
            : [
                ...planStartOff(labels, true, reminderClass),
                ...planStartLeadTime(labels, draft.start.leadTime, reminderClass)
            ];
        return [ ...writes, ...planLonghand(labels, draft, true, start, reminderClass) ];
    }

    const current = readReminderDefaults(labels, reminderClass);
    const parameters = planParameters(labels, draft, reminderClass);
    const startLeadTime = planStartLeadTime(labels, draft.start.leadTime, reminderClass);
    if (!current.start.isOn && !current.end.isOn) {
        return [ ...writes, ...parameters, ...startLeadTime ];
    }
    return [
        ...writes,
        ...parameters,
        // The flag goes first, so that the longhand is off before the `off` of the start goes.
        ...planRemoval(labels, (label) => label.isOwned && isLonghandFlag(label), reminderClass),
        ...planStartOff(labels, false, reminderClass),
        ...startLeadTime,
        ...labels.filter(({ isOwned, role }) => isOwned && role === NOTICE_ROLES.end)
            .map(toRemoval)
    ];
}

/**
 * The writes that give the longhand the description `description`: none where the note reads it
 * already, and an empty label of the note's own to clear an inherited one.
 */
export function planDescriptionWrites(
    labels: ReminderLabel[], description: string,
    reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): ReminderLabelWrite[] {
    return planValue(labels, getWrittenLabel("description", reminderClass), description.trim(),
        readDescription, (value) => value);
}

/** The description that the labels give the longhand, trimmed; empty without one. */
export function readLonghandDescription(labels: ReminderLabel[]) {
    return readDescription(getValue(labels, "description"));
}

/** The last call of `writeReminderDefaults()`, which the next one waits for. */
let defaultsWrite: Promise<void> = Promise.resolve();

/**
 * Gives `note` the reminder defaults that `change()` makes of its current ones, with the
 * inheritable labels that `planReminderDefaultWrites()` plans. Each call waits for the writes of
 * the one before it, so that it plans from the labels that they left.
 */
export function writeReminderDefaults(
    note: FNote, change: (current: ReminderDefaultsDraft) => ReminderDefaultsDraft,
    reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
) {
    const write = defaultsWrite.then(async () => {
        const labels = readReminderDefaultLabels(note, reminderClass);
        const current = readReminderDefaults(labels, reminderClass);
        const draft = change(toReminderDefaultsDraft(current, null));
        await writeReminderLabels(note, planReminderDefaultWrites(labels, draft, reminderClass),
            true);
    }).catch(() => {
        // `server` shows the error of the failed request, and the controls read the labels again.
    });
    defaultsWrite = write;
    return write;
}

/** Sends `writes` one after the other, and waits until Froca has them. */
export async function writeReminderLabels(
    note: FNote, writes: ReminderLabelWrite[], isInheritable: boolean
) {
    for (const write of writes) {
        if (write.kind === "remove") {
            await server.remove(`notes/${note.noteId}/attributes/${write.attributeId}`);
            continue;
        }
        await server.put(`notes/${note.noteId}/attribute`, {
            attributeId: write.kind === "update" ? write.attributeId : undefined,
            type: "label",
            name: write.name,
            value: write.value,
            isInheritable
        });
    }
    await ws.waitForMaxKnownEntityChangeId();
}

/** The unit that shows a lead time as a whole number: days, hours, or else minutes. */
export function getLeadTimeUnit({ days, minutes }: ReminderDuration): LeadTimeUnit {
    if (days > 0 && minutes === 0) {
        return "days";
    }
    return days === 0 && minutes > 0 && minutes % 60 === 0 ? "hours" : "minutes";
}

/** A lead time as a number of `unit`, or `null` where it is not a whole number of them. */
export function toLeadTimeAmount(
    { days, minutes }: ReminderDuration, unit: LeadTimeUnit
): number | null {
    if (unit === "days") {
        return minutes === 0 ? days : null;
    }
    if (unit === "hours") {
        return days === 0 && minutes % 60 === 0 ? minutes / 60 : null;
    }
    // A lead time of whole days shows in days.
    return days === 0 || minutes > 0 ? days * MINUTES_PER_DAY + minutes : null;
}

/** A lead time of `amount` of `unit`. A day is a calendar day, as in a label. */
export function fromLeadTimeAmount(amount: number, unit: LeadTimeUnit): ReminderDuration {
    if (unit === "days") {
        return { days: amount, minutes: 0 };
    }
    return { days: 0, minutes: amount * UNIT_MINUTES[unit] };
}

/** The longest lead time of an edge, in minutes. The end's must not come before the start. */
export function getLeadTimeLimit(edge: ReminderEdge, endLeadLimit: number | null) {
    return edge === "start" ? MAX_LEAD_MINUTES : Math.min(endLeadLimit ?? 0, MAX_LEAD_MINUTES);
}

/** A note of Froca as the walk reads it. A search note is no parent. */
export function toWalkNote(note: FNote): WalkNote<FAttribute> {
    return {
        noteId: note.noteId,
        getOwnedAttributes: () => note.getOwnedAttributes(),
        getParents: () => note.getParentNotes()
            .filter((parent) => parent.type !== "search")
            .map((parent) => ({
                branchId: note.parentToBranch[parent.noteId], note: toWalkNote(parent)
            })),
        getTarget: (noteId) => {
            const target = froca.notes[noteId];
            return target ? toWalkNote(target) : null;
        }
    };
}

/**
 * The attributes that reach a new child of `parent` made from the template `templateNoteId`, in
 * the order of the walk. The new note owns `copies` as well.
 */
function walkNewChild(
    parent: FNote, templateNoteId?: string, copies: WalkAttribute[] = []
): WalkAttribute[] {
    const owned: WalkAttribute[] = templateNoteId
        ? [ {
            attributeId: "", type: "relation", name: "template", value: templateNoteId,
            position: 0, isInheritable: false
        }, ...copies ]
        : copies;
    const newNote: WalkNote<WalkAttribute> = {
        noteId: "",
        getOwnedAttributes: () => owned,
        getParents: () => [ { branchId: "", note: toWalkNote(parent) } ],
        getTarget: (noteId) => {
            const target = froca.notes[noteId];
            return target ? toWalkNote(target) : null;
        }
    };
    return walkAttributes(newNote) ?? [];
}

/**
 * The labels that `copyChildAttributes()` of core copies onto a new child of `parent`: each
 * `child:` label without its prefix. A copy keeps the ID of its label.
 */
function copyChildLabels(parent: FNote): WalkAttribute[] {
    return copyChildAttributes(parent, "label");
}

function copyChildAttributes(parent: FNote, type: AttributeType): WalkAttribute[] {
    return parent.getAttributes(type)
        .filter(({ name }) => name.startsWith("child:"))
        .map(({ attributeId, name, value, position, isInheritable }) => ({
            attributeId, type, name: name.substring("child:".length), value, position,
            isInheritable
        }));
}

/** The labels of a class among `attributes`, with the role of each and whether the note owns it. */
function toReminderLabels<A extends WalkAttribute>(
    attributes: A[], isOwned: (attribute: A) => boolean, { name: className }: ReminderClass
): ReminderLabel[] {
    const roles = LABEL_ROLES.get(className);
    const labels: ReminderLabel[] = [];
    for (const attribute of attributes) {
        const { attributeId, type, name, value, isInheritable } = attribute;
        const role = type === "label" ? roles?.get(name) : undefined;
        if (role) {
            labels.push({
                attributeId, name, role, value, isInheritable, isOwned: isOwned(attribute)
            });
        }
    }
    return labels;
}

function listLabelRoles({ name, parameters, aliases }: ReminderClass) {
    const roles = new Map<string, ReminderLabelRole>(
        [ [ name, "flag" ], [ GROUP_LABEL, "group" ] ]);
    for (const parameter of parameters) {
        for (const written of [ parameter, ...aliases[parameter] ?? [] ]) {
            roles.set(`${name}:${written}`, parameter);
        }
    }
    return roles;
}

/** A label to write: its role, and its name, `undefined` for a parameter that the class lacks. */
interface WrittenLabel {
    role: ReminderLabelRole;
    name: string | undefined;
}

function getWrittenLabel(role: ReminderLabelRole, { name, labels }: ReminderClass): WrittenLabel {
    if (role === "flag") {
        return { role, name };
    }
    return { role, name: role === "group" ? GROUP_LABEL : labels[role] };
}

/** Whether a class of reminders notifies about the end of an event. */
function hasEndNotice({ noticeLabels }: ReminderClass) {
    return noticeLabels.end.length > 0;
}

/** Whether a label is a parameter of the longhand, which goes with it. */
function isParameter({ role }: ReminderLabel) {
    return role !== "flag" && role !== "group";
}

/** The value of the first label of a role. */
function getValue(labels: ReminderLabel[], role: ReminderLabelRole) {
    return labels.find((label) => label.role === role)?.value;
}

interface EdgeContext {
    isLonghandOn: boolean;
    /** Whether a flag with `off` from another note reaches the note. */
    isOffElsewhere: boolean;
    /** Whether the event has an end, and the class a notification about it. */
    hasEnd: boolean;
}

function readEdge(labels: ReminderLabel[], edge: ReminderEdge, context: EdgeContext): EdgeReminder {
    const notices = readNotices(labels, edge);
    const isOn = context.isLonghandOn && context.hasEnd && notices.isOn;

    let blocker: EdgeReminder["blocker"] = null;
    if (!context.hasEnd) {
        blocker = "no-end";
    } else if (context.isOffElsewhere || notices.offs.some(({ isOwned }) => !isOwned)) {
        blocker = "off-elsewhere";
    }

    return {
        isOn,
        leadTime: isOn || notices.durations.length > 0 ? notices.leadTime : null,
        lock: notices.lock,
        blocker
    };
}

/** The notice labels of an edge, and what they give while the longhand is on. */
function readNotices(labels: ReminderLabel[], edge: ReminderEdge) {
    const notices = labels.filter(({ role }) => role === NOTICE_ROLES[edge]);
    const offs = notices.filter(isOffNotice);
    const leadTimes = notices.filter((label) => !isOffNotice(label));
    const durations = leadTimes.map(({ value }) => parseNoticeLabel(value)).filter(isDuration);
    // Without a lead time, the start reminds at the start and the end does not remind.
    const isAtTheTime = edge === "start" && leadTimes.length === 0;

    let lock: EdgeReminder["lock"] = null;
    if (leadTimes.length > 1) {
        lock = "several";
    } else if (leadTimes.some(({ isOwned }) => !isOwned)) {
        lock = "inherited";
    }

    return {
        notices,
        offs,
        durations,
        lock,
        isOn: offs.length === 0 && (durations.length > 0 || isAtTheTime),
        leadTime: durations.length > 0 ? durations[0] : AT_THE_TIME
    };
}

/**
 * The writes that switch the longhand on: `startWrites` for the start, then the end and the
 * parameters of `draft`, and the flag last.
 */
function planLonghand(
    labels: ReminderLabel[], draft: ReminderDraft, hasEnd: boolean,
    startWrites: ReminderLabelWrite[], reminderClass: ReminderClass
): ReminderLabelWrite[] {
    const writes = [
        ...startWrites,
        ...(hasEnd ? planEdge(labels, "end", draft.end, reminderClass) : []),
        ...planParameters(labels, draft, reminderClass)
    ];

    // The flag comes last, so that the longhand turns on with its parameters already written.
    writes.push(...labels.filter((label) => label.isOwned && isOffFlag(label)).map(toRemoval));
    if (!labels.some(isLonghandFlag)) {
        writes.push({ kind: "add", name: reminderClass.name, value: "" });
    }
    return writes;
}

function planEdge(
    labels: ReminderLabel[], edge: ReminderEdge, draft: EdgeDraft, reminderClass: ReminderClass
): ReminderLabelWrite[] {
    const { name } = getWrittenLabel(NOTICE_ROLES[edge], reminderClass);
    if (name === undefined) {
        return [];
    }
    const { notices, offs, lock, isOn, leadTime } = readNotices(labels, edge);
    const own = notices.filter(({ isOwned }) => isOwned);

    if (draft.isOn) {
        if (lock) {
            return offs.filter(({ isOwned }) => isOwned).map(toRemoval);
        }
        if (isOn && isSameDuration(leadTime, draft.leadTime)) {
            return [];
        }
        return setOwnValues(own, name, toNoticeValues(edge, draft.leadTime));
    }

    if (!isOn) {
        return [];
    }
    // A locked edge keeps its lead times, so that switching it on again gives them back.
    if (lock) {
        return [ { kind: "add", name, value: "off" } ];
    }
    return setOwnValues(own, name, edge === "start" ? [ "off" ] : []);
}

/**
 * The writes of the `off` of the start of the reminder defaults while it is off. While
 * `isFlagKept`, an `off` of the note's own keeps the start off, unless an `off` from another note
 * does. Else the note's own `off` goes.
 */
function planStartOff(
    labels: ReminderLabel[], isFlagKept: boolean, reminderClass: ReminderClass
): ReminderLabelWrite[] {
    const { notices, offs } = readNotices(labels, "start");
    const ownOffs = notices.filter((label) => label.isOwned && isOffNotice(label));
    const hasOwnOff = ownOffs.length > 0;
    const keepsOff = isFlagKept && (hasOwnOff || offs.length === 0);
    return keepsOff === hasOwnOff
        ? []
        : setOwnValues(ownOffs, getWrittenLabel(NOTICE_ROLES.start, reminderClass).name,
            keepsOff ? [ "off" ] : []);
}

/**
 * The writes of the lead time of the start of the reminder defaults while it is off. The note
 * keeps it for the reminders of children with a flag of their own.
 */
function planStartLeadTime(
    labels: ReminderLabel[], leadTime: ReminderDuration, reminderClass: ReminderClass
): ReminderLabelWrite[] {
    const { notices, durations, lock } = readNotices(labels, "start");
    // A locked start keeps its lead times, as in `planEdge()`.
    if (lock || isSameDuration(durations[0] ?? AT_THE_TIME, leadTime)) {
        return [];
    }
    return setOwnValues(notices.filter((label) => label.isOwned && !isOffNotice(label)),
        getWrittenLabel(NOTICE_ROLES.start, reminderClass).name,
        toNoticeValues("start", leadTime));
}

/**
 * The writes that switch the longhand off by removing the labels that `isRemoved()` picks, with a
 * flag of the note's own with `off` where an empty flag still reaches the note.
 */
function planRemoval(
    labels: ReminderLabel[], isRemoved: (label: ReminderLabel) => boolean,
    reminderClass: ReminderClass
): ReminderLabelWrite[] {
    const removed = labels.filter(isRemoved);
    const kept = labels.filter((label) => !removed.includes(label));
    const writes: ReminderLabelWrite[] = [];
    if (kept.some(isLonghandFlag) && !kept.some(isOffFlag)) {
        writes.push({ kind: "add", name: reminderClass.name, value: "off" });
    }

    // The flag goes first, so that the longhand is off before its parameters go.
    const flagsFirst = [
        ...removed.filter(isLonghandFlag),
        ...removed.filter((label) => !isLonghandFlag(label))
    ];
    return [ ...writes, ...flagsFirst.map(toRemoval) ];
}

/** The writes of the priority, the progress flag and the reschedule request of `draft`. */
function planParameters(
    labels: ReminderLabel[], draft: ReminderDraft, reminderClass: ReminderClass
): ReminderLabelWrite[] {
    return [
        ...planValue(labels, getWrittenLabel("priority", reminderClass), draft.priority,
            readPriority, (priority) => priority),
        ...planValue(labels, getWrittenLabel("trackOngoingProgress", reminderClass),
            draft.tracksOngoingProgress, readFlagValue, writeFlagValue),
        ...planValue(labels, getWrittenLabel("askForReschedule", reminderClass),
            draft.asksForReschedule, readFlagValue, writeFlagValue)
    ];
}

/**
 * The writes of a label of one value: none where the note reads `wanted` already, the removal of
 * its own labels where it reads `wanted` without them, and else one label of its own.
 */
function planValue<T>(
    labels: ReminderLabel[], { role, name }: WrittenLabel, wanted: T,
    read: (value: string | undefined) => T, write: (value: T) => string
): ReminderLabelWrite[] {
    const named = labels.filter((label) => label.role === role);
    const own = named.filter(({ isOwned }) => isOwned);
    if (read(named[0]?.value) === wanted) {
        return [];
    }
    if (read(named.find(({ isOwned }) => !isOwned)?.value) === wanted) {
        return own.map(toRemoval);
    }
    return setOwnValues(own, name, [ write(wanted) ]);
}

/**
 * The writes that leave the note one label `name` of its own per value: they reuse its labels of
 * that name, in order, and remove its other labels in `own`. None without a name, which the class
 * then lacks.
 */
function setOwnValues(
    own: ReminderLabel[], name: string | undefined, values: string[]
): ReminderLabelWrite[] {
    if (name === undefined) {
        return [];
    }
    const reused = own.filter((label) => label.name === name);
    const writes = own.filter((label) => label.name !== name).map(toRemoval);

    for (const [ index, label ] of reused.entries()) {
        if (index >= values.length) {
            writes.push(toRemoval(label));
            continue;
        }
        const value = values[index];
        if (value !== label.value) {
            writes.push({ kind: "update", attributeId: label.attributeId, name, value });
        }
    }
    for (const value of values.slice(reused.length)) {
        writes.push({ kind: "add", name, value });
    }
    return writes;
}

/** The values of the notice labels of one lead time: none for the start itself. */
function toNoticeValues(edge: ReminderEdge, leadTime: ReminderDuration): string[] {
    if (reminderDurationToMinutes(leadTime) > 0) {
        return [ formatDuration(leadTime) ];
    }
    return edge === "start" ? [] : [ "on" ];
}

/** Writes a duration with the largest units: `5m`, `1h`, `1h30m`, `2d`. */
function formatDuration({ days, minutes }: ReminderDuration) {
    const hours = Math.floor(minutes / 60);
    return [
        days > 0 ? `${days}d` : "",
        hours > 0 ? `${hours}h` : "",
        minutes % 60 > 0 ? `${minutes % 60}m` : ""
    ].join("");
}

function readPriority(value: string | undefined): ReminderPriority {
    return (value === undefined ? null : parseReminderPriority(value)) ?? "medium";
}

/** The group of a `#notificationGroup`: empty for none, as core reads an empty one. */
function readGroup(value: string | undefined) {
    return value?.trim() ?? "";
}

/** The text of a description label: empty for none, as core reads an empty one. */
function readDescription(value: string | undefined) {
    return value?.trim() ?? "";
}

/** The snooze of a snooze label: `null` for an empty value, and here for a wrong one. */
function readSnooze(value: string | undefined): ReminderDuration | null {
    return value?.trim() ? parseReminderDuration(value, "snooze") : null;
}

/**
 * A snooze label as `planValue()` compares it with a draft: the snooze as the model writes it,
 * empty for none, and a wrong value as it is, which no draft gives.
 */
function readSnoozeValue(value: string | undefined) {
    const snooze = readSnooze(value);
    return snooze ? formatDuration(snooze) : value?.trim() ?? "";
}

/** Writes the snooze of a draft: empty for none, which core reads as no snooze of its own. */
function formatSnooze(snooze: ReminderDuration | null) {
    return snooze ? formatDuration(snooze) : "";
}

/** A flag of the longhand: present with any value but `false`. */
function readFlagValue(value: string | undefined) {
    return value !== undefined && value.trim().toLowerCase() !== "false";
}

/** Writes a flag of the longhand: empty for on, `false` for off. */
function writeFlagValue(isOn: boolean) {
    return isOn ? "" : "false";
}

function isLonghandFlag({ role, value }: ReminderLabel) {
    return role === "flag" && getReminderMode(value) === "longhand";
}

function isOffFlag({ role, value }: ReminderLabel) {
    return role === "flag" && getReminderMode(value) === "off";
}

function isOffNotice({ value }: ReminderLabel) {
    return parseNoticeLabel(value) === "off";
}

function isDuration(notice: ReminderNotice | null): notice is ReminderDuration {
    return notice !== null && notice !== "off";
}

function isSameDuration(a: ReminderDuration, b: ReminderDuration) {
    return a.days === b.days && a.minutes === b.minutes;
}

function toRemoval({ attributeId }: ReminderLabel): ReminderLabelWrite {
    return { kind: "remove", attributeId };
}
