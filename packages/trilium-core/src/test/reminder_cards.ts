/**
 * @module
 *
 * Notes with reminders and the cards that the commit raises for them, written to the test
 * database, for the specs of the answers in core and of the reminder routes of ETAPI, and the
 * request that a window sends to set the state of a task. The entities in memory of the unit specs
 * are in `reminder_fixtures.ts`.
 */
import { describeTaskState, isClosingState, REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import type {
    ReminderCardRef, ReminderMarkInfo, ReminderMarkRequest, TaskPlanLabel, TaskStateLabelName
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    getReminderClass, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import { planSeriesLabel } from "@triliumnext/commons/src/lib/reminders/series_identity.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { vi } from "vitest";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import { getContext } from "../services/context.js";
import { getNotificationService } from "../services/notifications/index.js";
import notes from "../services/notes.js";
import { commitReminder } from "../services/reminders/commit.js";
import { readNoteReminders, walkReminderNote } from "../services/reminders/definitions.js";
import { toPlanLabels } from "../services/reminders/mark_request.js";
import { getTaskStates } from "../services/task_states.js";

/** Where and when a note with a reminder is written. */
export interface ReminderNoteOptions {
    writtenAtMs: number;
    parentNoteId?: string;
    title?: string;
    /** The class of the reminder, which names its label. */
    reminderClass?: ReminderClassName;
}

/** The changes that a state plans, by the names of the labels in the order of the writes. */
export type TaskChanges = Partial<Record<TaskStateLabelName, string | null>>;

/** The choice of a state from the card of a task, with what the prompt of the card gave. */
export interface TaskChoice {
    /** The name of the chosen state. */
    to: string;
    changes: TaskChanges;
    mark: ReminderMarkInfo;
}

/**
 * A note with a shorthand label, `#reminder` or that of a class, written at `writtenAtMs`. The
 * clock goes back after.
 */
export function createReminderNote(
    reminder: string,
    { writtenAtMs, parentNoteId = "root", title = "Answers", reminderClass = "reminder" }:
        ReminderNoteOptions
): BNote {
    const nowMs = Date.now();
    vi.setSystemTime(writtenAtMs);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId, title, content: "", type: "text"
        });
        created.setLabel(reminderClass, reminder);
        return created;
    });
    vi.setSystemTime(nowMs);
    return note;
}

/**
 * Raises the current occurrence of each reminder of a note as the commit does, at `nowMs`, where
 * the clock stays. Returns the generations of the producer about the note.
 */
export function raiseReminderCards(note: BNote, { zone, nowMs }: { zone: string; nowMs: number }) {
    vi.setSystemTime(nowMs);
    for (const definition of readReminderDefinitions(note, zone)) {
        getContext().init(() => commitReminder({
            noteId: note.noteId, id: definition.notificationId, key: definition.key, definition,
            wasFound: true, removedBy: null
        }, {
            nowMs,
            notifications: getNotificationService(),
            settings: {
                zone: getReminderZone(zone), allDayTime: 540, text: { locale: "en", zone }
            },
            capacity: { isCategoryOff: false, hasFreeSlot: true, isStoreFull: false,
                isParkedAtStore: false, paceLeft: 20 },
            holdsSlot: false,
            isNoteWaiting: false,
            isFirstSyncPending: false,
            heldSinceMs: null,
            canEndUnresolved: false,
            erasedUpToMs: null
        }));
    }
    return getReminderGenerations(note);
}

/** The reminders of a note in the zone, with the all-day time at 09:00. */
export function readReminderDefinitions(note: BNote, zone: string) {
    return readNoteReminders(note.noteId, { zone, allDayTime: "09:00" }).reminders;
}

/** The labels that a state of a task is planned from. */
export function readTaskPlanLabels(noteId: string): TaskPlanLabel[] {
    const list = walkReminderNote(noteId);
    /* v8 ignore next 3 -- a spec that gives a note whose reminders are not read */
    if (typeof list === "string") {
        throw new Error(`The note is not walked: ${list}`);
    }
    return toPlanLabels(noteId, list);
}

/**
 * The changes that the Task List plans to move a repeating task to its next date, open again.
 *
 * @param taskRecurrence the rule with a repetition less, for a completion that uses one up.
 */
export function planTaskMove(
    noteId: string, dueDate: string, taskRecurrence?: string
): TaskChanges {
    const note = becca.getNoteOrThrow(noteId);
    const moved: Record<string, string> =
        { dueDate, ...(taskRecurrence ? { taskRecurrence } : {}) };
    const read = (name: string) => note.getLabelValue(name);
    const taskSeries = planSeriesLabel(read, (name) => moved[name] ?? read(name),
        note.getOwnedLabels("taskSeries").map(({ value }) => value), getReminderClass("due"));
    return { ...moved, taskSeries, taskCompletedDate: null, taskState: null };
}

/** The request that a window sends for a choice, over the labels that the task has now. */
export function buildMarkRequest(
    { id, raisedAt }: ReminderCardRef, noteId: string, { to, changes, mark }: TaskChoice
): ReminderMarkRequest {
    const states = getTaskStates();
    const labels = readTaskPlanLabels(noteId);
    const from = labels.find(({ name }) => name === "taskState")?.value || "none";
    const chosen = describeTaskState(states, to);
    return {
        id, raisedAt, from: describeTaskState(states, from), to: chosen,
        otherCards: mark.otherCards, labels,
        changes: Object.entries(changes).map(([ name, value ]) =>
            ({ name: name as TaskStateLabelName, value })),
        ...("dueDate" in changes ? { day: mark.day } : {}),
        ...(isClosingState(chosen) ? {} : { nextAt: mark.nextAt ?? null })
    };
}

/** The generations of the reminder producer about a note, oldest first. */
export function getReminderGenerations(note: BNote) {
    return Object.values(becca.notifications)
        .filter(({ noteId, producer }) => noteId === note.noteId
            && producer === REMINDER_PRODUCER_NAME)
        .sort((a, b) => a.notificationId.localeCompare(b.notificationId));
}
