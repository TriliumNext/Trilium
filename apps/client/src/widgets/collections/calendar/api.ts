import type { AttributeRow } from "@triliumnext/commons";
import { buildNoteTypeId } from "@triliumnext/commons/src/lib/note_type_ids.js";
import {
    type EventDateLabelName,
    planEventDateWrites
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";

import FNote from "../../../entities/fnote";
import { setAttribute } from "../../../services/attributes";
import dialog from "../../../services/dialog";
import { t } from "../../../services/i18n";
import note_create from "../../../services/note_create";
import { deleteNoteOrBranch } from "../../../services/note_deletion";
import { type NoteTypeOption } from "../../../services/note_types";
import { type TemplateChoiceConfig } from "../../react/TemplateDropdown";
import { type PromotedAttributeSetting } from "../promoted_attributes";
import { getEventLabelReaders } from "./utils";

/** What the calendar stores in its view config. */
export interface CalendarViewData extends TemplateChoiceConfig {
    /** Which attributes the events show, and in what order. See `buildEvents()`. */
    promotedAttributes?: PromotedAttributeSetting[];
}

/** What a calendar offers to make its events from until the reader picks for it. */
export const DEFAULT_EVENT_TEMPLATES = [ buildNoteTypeId("text", "text/html") ];

interface NewEventOpts {
    /** Left out, the note is named the way any new child of the calendar is — by the calendar's
     *  `#titleTemplate` where one is set (see getNewNoteTitle in trilium-core). */
    title?: string;
    startDate: string;
    endDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    componentId?: string;
    /** What the note is made from, a text note where absent. */
    template?: NoteTypeOption;
}

interface ChangeEventOpts {
    startDate: string;
    endDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    componentId?: string;
}

export async function newEvent(parentNote: FNote, {
    title, startDate, endDate, startTime, endTime, componentId, template
}: NewEventOpts) {
    const attributes: Omit<AttributeRow, "noteId" | "attributeId">[] = [];
    attributes.push({
        type: "label",
        name: "startDate",
        value: startDate
    });
    if (endDate) {
        attributes.push({
            type: "label",
            name: "endDate",
            value: endDate
        });
    }
    if (startTime) {
        attributes.push({
            type: "label",
            name: "startTime",
            value: startTime
        });
    }
    if (endTime) {
        attributes.push({
            type: "label",
            name: "endTime",
            value: endTime
        });
    }

    // Create the note, and hand it back for the detail dock to open on.
    const { note } = await note_create.createNote(parentNote.noteId, {
        title,
        isProtected: parentNote.isProtected,
        content: "",
        type: "text",
        ...(template?.options ?? {}),
        attributes,
        activate: false
    }, componentId);

    // The draft goes over the dates and times that the note takes from its template.
    if (template?.options.templateNoteId && note) {
        await writeEventDates(note, { startDate, endDate, startTime, endTime }, componentId,
            { skipsUnchanged: true });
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
 * Writes the dates of `draft` as `planEventDateWrites()` of commons plans them: under the names
 * that the note renames them to, and as an empty label over one that the note inherits.
 */
async function writeEventDates(
    note: FNote,
    draft: Partial<Record<EventDateLabelName, string | null>>,
    componentId?: string,
    options?: { skipsUnchanged?: boolean }
) {
    for (const { name, value } of planEventDateWrites(getEventLabelReaders(note), draft, options)) {
        await setAttribute(note, "label", name, value, componentId);
    }
}
