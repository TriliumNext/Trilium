import { isReminderServiceLabel } from "@triliumnext/commons/src/lib/builtin_attributes.js";
import { buildNoteTypeId } from "@triliumnext/commons/src/lib/note_type_ids.js";
import {
    DEFAULT_REMINDER_CLASS, type ReminderClass
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    EVENT_DATE_LABELS,
    EVENT_LABELS,
    type EventDateLabelName,
    listEventDateWriteNames,
    planEventDateWrites,
    readEventLabels,
    RECURRENCE_EXCEPTION_LABEL
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";

import FNote from "../../../entities/fnote";
import attributes, {
    removeOwnedAttributesByNameOrType, setAttribute
} from "../../../services/attributes";
import dialog from "../../../services/dialog";
import { t } from "../../../services/i18n";
import note_create from "../../../services/note_create";
import { deleteNoteOrBranch } from "../../../services/note_deletion";
import { type NoteTypeOption } from "../../../services/note_types";
import server from "../../../services/server";
import { type TemplateChoiceConfig } from "../../react/TemplateDropdown";
import { type PromotedAttributeSetting } from "../promoted_attributes";
import {
    getNewChildLabelReader, planReminderWrites, readNewEventReminder, readReminderLabels,
    type ReminderDraft, writeReminderLabels
} from "../reminder_model";
import { parseRecurrence } from "./recurrence_model";
import { type EventDates, getEventLabelReaders, readEndLeadLimit } from "./utils";

/** What the calendar stores in its view config. */
export interface CalendarViewData extends TemplateChoiceConfig {
    /** Which attributes the events show, and in what order. See `buildEvents()`. */
    promotedAttributes?: PromotedAttributeSetting[];
}

/** What a calendar offers to make its events from until the reader picks for it. */
export const DEFAULT_EVENT_TEMPLATES = [ buildNoteTypeId("text", "text/html") ];

interface NewEventOpts extends EventDates {
    /** Left out, the note is named the way any new child of the calendar is — by the calendar's
     *  `#titleTemplate` where one is set (see getNewNoteTitle in trilium-core). */
    title?: string;
    componentId?: string;
    /** What the note is made from, a text note where absent. */
    template?: NoteTypeOption;
    /** The reminder to give the note once it exists. Left out, the note gets only the reminder
     *  that the calendar and the template give. */
    reminder?: ReminderDraft;
}

interface ChangeEventOpts extends EventDates {
    componentId?: string;
}

export async function newEvent(parentNote: FNote, {
    title, startDate, endDate, startTime, endTime, componentId, template, reminder
}: NewEventOpts) {
    const dates: EventDates = { startDate, endDate, startTime, endTime };
    const givenNames = new Set<string>(EVENT_DATE_LABELS.filter((name) => dates[name]));
    const dateNames = listEventDateWriteNames(await getNewChildLabelReader(
        parentNote, template?.options.type ?? "text", template?.options.templateNoteId));

    // Create the note, and hand it back for the detail dock to open on.
    const { note } = await note_create.createNote(parentNote.noteId, {
        title,
        isProtected: parentNote.isProtected,
        content: "",
        type: "text",
        ...(template?.options ?? {}),
        attributes: EVENT_DATE_LABELS.flatMap((name) => {
            const value = dates[name];
            return value ? [ { type: "label" as const, name, value } ] : [];
        }),
        // A default would lengthen the event or give it a time. The calendar reads a label that
        // `#calendar:startDate` or similar names before the stock one, so its default would also
        // replace a given date.
        unsetLabels: dateNames.filter((name) => !givenNames.has(name)),
        activate: false
    }, componentId);

    // The draft goes over the dates and times that the note takes from its template.
    if (template?.options.templateNoteId && note) {
        await writeEventDates(note, dates, componentId, { skipsUnchanged: true });
    }

    // Planned from the labels that the note got from the calendar and the template.
    if (reminder && note) {
        const { draft } = readNewEventReminder(
            parentNote, template?.options.templateNoteId, dates, reminder);
        try {
            await writeEventReminder(note, draft);
        } catch {
            // The note exists, so the creation succeeds. `server` shows the error of the request.
        }
    }

    return note;
}

/**
 * Takes an event off the calendar, having asked first, and offers to delete its note while it is at
 * it — the bargain the geo map strikes for a marker (see removeFromMap there): taking an event off
 * the calendar and getting rid of its note are different wishes, and granting only one of them left
 * a note behind that the calendar no longer showed. What deleting would actually cost is the
 * dialog's to work out and to say (see confirmDeleteNoteBoxWithNote); all this has to know is which
 * branch the calendar holds the note by.
 *
 * Answers whether anything was done, the caller's pane having nothing else to close itself by: an
 * event taken off the calendar is still a note of the collection, so no watcher of the collection's
 * notes will stand the pane down.
 */
export async function removeFromCalendar(note: FNote, calendarNote: FNote) {
    // The calendar's own branch for the note, which is how a note the calendar merely shows —
    // cloned in from elsewhere, and clone-able out again — is told from one that lives here and
    // nowhere else.
    const branchId = note.parentToBranch[calendarNote.noteId] ?? null;

    const result = await dialog.confirmDeleteNoteBoxWithNote(
        note.title,
        { noteId: note.noteId, branchId },
        { message: t("calendar_view.remove_from_calendar_confirmation", { title: note.title }) }
    );

    if (typeof result !== "object" || !result.confirmed) {
        return false;
    }

    if (result.isDeleteNoteChecked) {
        await deleteNoteOrBranch(note.noteId, branchId);
    } else {
        // Only the start date goes — the label the calendar draws the event by, under whatever
        // name the note draws it by (see writeEventDates). Whatever else the note holds about its
        // dates keeps: an end or a time without a start puts nothing on the calendar.
        await writeEventDates(note, { startDate: null });
    }

    return true;
}

/** Skips the occurrence of a recurring event on `date` (`YYYY-MM-DD`), for the calendar and
 *  for reminders alike. */
export async function skipOccurrence(note: FNote, date: string) {
    if (note.getLabels(RECURRENCE_EXCEPTION_LABEL).some(({ value }) => value.trim() === date)) {
        return;
    }
    await attributes.addLabel(note.noteId, RECURRENCE_EXCEPTION_LABEL, date);
}

/** Brings back a skipped occurrence. Only the note's own exceptions can be removed. */
export async function restoreOccurrence(note: FNote, date: string) {
    await removeOwnedAttributesByNameOrType(note, "label", RECURRENCE_EXCEPTION_LABEL, date);
}

/**
 * Moves one occurrence of a recurring event: a child of the series note takes the occurrence at
 * `dates` (see {@link createSeriesPart}), and the series skips `occurrence` (`YYYY-MM-DD`). The
 * date is skipped only once the child exists, so a failure leaves the series as it was.
 */
export async function moveOccurrence(
    note: FNote, occurrence: string, dates: EventDates, componentId?: string
) {
    const part = await createSeriesPart(note, dates, componentId);
    await skipOccurrence(note, occurrence);
    return part;
}

/**
 * Creates a child of the series note `source` that carries one occurrence on its own. The child
 * takes the title and the non-inheritable attributes that `source` owns, except the dates, the
 * recurrence, its exceptions and the labels of the reminder service. Inheritable attributes reach
 * it from `source`, its parent.
 */
export async function createSeriesPart(source: FNote, dates: EventDates, componentId?: string) {
    const { read } = getEventLabelReaders(source);
    const seriesLabels = new Set<string>([ RECURRENCE_EXCEPTION_LABEL ]);
    for (const name of EVENT_LABELS) {
        seriesLabels.add(name);
        const renamed = read(`calendar:${name}`);
        if (renamed) seriesLabels.add(renamed);
    }

    const copied = source.getOwnedAttributes()
        .filter(({ type, name, isInheritable }) => !isInheritable
            && !(type === "label" && (seriesLabels.has(name) || isReminderServiceLabel(name))))
        .map(({ type, name, value, isInheritable }) => ({ type, name, value, isInheritable }));

    const { note } = await note_create.createNote(source.noteId, {
        title: source.title,
        isProtected: source.isProtected,
        content: "",
        type: "text",
        attributes: copied,
        activate: false
    }, componentId);
    if (!note) {
        throw new Error(`The part of the series ${source.noteId} could not be created.`);
    }

    await writeEventDates(note, {
        startDate: dates.startDate,
        endDate: dates.endDate === dates.startDate ? null : dates.endDate ?? null,
        startTime: dates.startTime ?? null,
        endTime: dates.endTime ?? null
    }, componentId, { skipsUnchanged: true });

    // The child is one occurrence, so a rule it inherits from `source` or a template is emptied.
    await writeEventRecurrence(note, null, componentId);
    return note;
}

/**
 * Whether the series of `note` can be split at `occurrence` (`YYYY-MM-DD`): only a rule that
 * the recurrence editor can show in its fields, after the first occurrence.
 */
export function canSplitSeries(note: FNote, occurrence: string) {
    const { startDate, recurrence } = readEventLabels(getEventLabelReaders(note).read);
    return !!startDate && occurrence > startDate && parseRecurrence(recurrence).kind === "simple";
}

/**
 * Splits the series of `note` at `occurrence`: a duplicate placed after it takes that occurrence
 * and the ones after it, and the series ends the day before (see `splitSeries()` in core). The
 * duplicate goes under the parent through which `calendar` shows the note.
 */
export async function splitSeries(note: FNote, occurrence: string, calendar: FNote) {
    const parent = note.getParentNotes().find((candidate) =>
        candidate.noteId === calendar.noteId || candidate.hasAncestor(calendar.noteId)) ?? calendar;
    const { note: part } = await server.post<{ note: { noteId: string } }>(
        `notes/${note.noteId}/calendar/split-series`, { occurrence, parentNoteId: parent.noteId });
    return part.noteId;
}

/**
 * Gives `note` the reminder of `draft` with the writes of `planReminderWrites()`, one after the
 * other, and waits until Froca has them.
 */
export async function writeEventReminder(
    note: FNote, draft: ReminderDraft, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
) {
    const labels = readReminderLabels(note, reminderClass);
    const hasEnd = readEndLeadLimit(note, reminderClass) !== null;
    const writes = planReminderWrites(labels, draft, hasEnd, false, reminderClass);
    await writeReminderLabels(note, writes, false);
}

export async function changeEvent(note: FNote, { startDate, endDate, startTime, endTime, componentId }: ChangeEventOpts) {
    // Don't store the end date if it's empty.
    if (endDate === startDate) {
        endDate = undefined;
    }

    await writeEventDates(note, {
        startDate, endDate: endDate ?? null, startTime: startTime ?? null, endTime: endTime ?? null
    }, componentId);
}

/**
 * Writes the rule of an event under the name that `#calendar:recurrence` gives it, or the rule of
 * another class of reminders under its own name. `null` clears the renamed and the stock rule as
 * `planEventDateWrites()` clears a date: it removes a label that only the note has, and writes an
 * empty label over one that the note inherits.
 */
export async function writeEventRecurrence(
    note: FNote, value: string | null, componentId?: string,
    { dates, hasCalendarNames }: ReminderClass = DEFAULT_REMINDER_CLASS
) {
    const labels = getEventLabelReaders(note);
    const customName = hasCalendarNames ? labels.read("calendar:recurrence") : null;
    if (value !== null) {
        await setAttribute(note, "label", customName || dates.recurrence, value, componentId);
        return;
    }
    for (const name of customName ? [ customName, dates.recurrence ] : [ dates.recurrence ]) {
        const inherited = labels.readInherited(name);
        await setAttribute(note, "label", name, inherited === null ? null : "", componentId);
    }
}

/**
 * Writes the dates of `draft` as `planEventDateWrites()` of commons plans them: under the names
 * that the note renames them to, or those of another class of reminders, and as an empty label
 * over one that the note inherits.
 */
export async function writeEventDates(
    note: FNote,
    draft: Partial<Record<EventDateLabelName, string | null>>,
    componentId?: string,
    options?: { skipsUnchanged?: boolean; reminderClass?: ReminderClass }
) {
    for (const { name, value } of planEventDateWrites(getEventLabelReaders(note), draft, options)) {
        await setAttribute(note, "label", name, value, componentId);
    }
}
