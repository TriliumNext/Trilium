/**
 * @module
 *
 * What the classes of reminders do in core, one row per class: the handler and the texts of a
 * card, and the callback that the reminder code asks before it prepares a notification. The names
 * of a class are in the table of commons (`classes.ts`).
 *
 * A callback answers from synced data alone: the labels that it declares, with their dates, and
 * what its `shared` reads. It reads no clock, no option of one device, no card and no answer, so
 * that two instances with the same notes agree, and it writes nothing.
 */

import {
    DUE_REMINDER_HANDLER,
    getClosedTaskStates,
    readTaskStates,
    REMINDER_HANDLER,
    TASK_STATES_CONTAINER_ID,
    type TaskStateSource
} from "@triliumnext/commons";
import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { createLabelReader } from "@triliumnext/commons/src/lib/reminders/label_order.js";

import { getChildBranches, type LabelWalkPass, walkNoteAttributes } from "./label_walk.js";
import type { ReminderPause } from "./schedule.js";

/** The texts of a card, as keys of `server.json`. */
export interface ClassTexts {
    /** The date of an occurrence, for a reminder that notifies about its start alone. */
    atStart: string;
    /** The dates of a reminder that also notifies about the end, for a class with an end. */
    withEnd?: Record<"startsAt" | "startsOn" | "endsAt" | "endsOn", string>;
    /**
     * Whether the date comes above the description, rather than in place of a missing one. The
     * client's `DUE_CARD_HOOK` shows its status in place of this first line.
     */
    leadsWithDate: boolean;
}

/** What a callback reads of a note. */
export interface NotifyContext {
    noteId: string;
    /**
     * The first label of a name that reaches the note, with the date since which it does. `null`
     * for a name that `NotifyCallback.labels` leaves out.
     */
    readLabel(name: string): { value: string; sinceMs: number } | null;
    /** What `NotifyCallback.shared` read for every note. */
    shared: ReadonlySet<string>;
}

export interface NotifyCallback {
    /** Since when the note holds back the reminders of the class; `null` where they notify. */
    getPausedSince(context: NotifyContext): number | null;
    /** The occurrences that such a pause covers. */
    pauses: ReminderPause["occurrences"];
    /** The labels of the note that the answer reads. A change of one reads the note again. */
    labels: readonly string[];
    /** The labels of other notes that the answer for every note reads, read once per pass. */
    shared: {
        /** The note whose children have the labels. */
        parentNoteId: string;
        labels: readonly string[];
        read(pass: LabelWalkPass): ReadonlySet<string>;
    };
}

export interface ReminderClassBehavior {
    /** The handler of the actions of a card. */
    handler: string;
    /** Whether the card of the longhand sets the state of its task (`markCard()`). */
    hasMarkAction: boolean;
    texts: ClassTexts;
    /** Without one, the reminders of the class always notify. */
    callback?: NotifyCallback;
}

/** The names of the states in which a task is closed, from the definitions of the task states. */
const CLOSED_TASK_STATES: NotifyCallback["shared"] = {
    parentNoteId: TASK_STATES_CONTAINER_ID,
    // The labels that decide whether a definition counts and whether its state is completed.
    labels: [ "stateId", "isCompleted", "markdownSymbol", "iconClass", "archived" ],
    read: (pass) => {
        const sources = getChildBranches(TASK_STATES_CONTAINER_ID, pass)
            .map((branch): TaskStateSource => ({
                noteId: branch.noteId,
                title: "",
                position: branch.notePosition,
                /* v8 ignore next -- a branch in Becca has its ID */
                branchId: branch.branchId ?? "",
                readLabel: createLabelReader((walkNoteAttributes(branch.noteId, pass) ?? [])
                    .map(({ attribute }) => attribute))
            }));
        return getClosedTaskStates(readTaskStates(sources).valid);
    }
};

export const REMINDER_CLASS_BEHAVIOR: Record<ReminderClassName, ReminderClassBehavior> = {
    reminder: {
        handler: REMINDER_HANDLER,
        hasMarkAction: false,
        texts: {
            atStart: "reminders.default-text",
            withEnd: {
                startsAt: "reminders.starts-at", startsOn: "reminders.starts-on",
                endsAt: "reminders.ends-at", endsOn: "reminders.ends-on"
            },
            leadsWithDate: false
        },
        callback: pauseClosedTask("all")
    },
    due: {
        handler: DUE_REMINDER_HANDLER,
        hasMarkAction: true,
        texts: { atStart: "reminders.due-text", leadsWithDate: true },
        callback: pauseClosedTask("next")
    }
};

/** The callbacks of the classes that have one. */
export const NOTIFY_CALLBACKS: readonly NotifyCallback[] = Object.values(REMINDER_CLASS_BEHAVIOR)
    .map(({ callback }) => callback)
    .filter((callback) => callback !== undefined);

/** The callback that holds the reminders of a task back while the task is done or cancelled. */
function pauseClosedTask(pauses: ReminderPause["occurrences"]): NotifyCallback {
    return {
        getPausedSince: ({ readLabel, shared }) => {
            const state = readLabel("taskState");
            return state && shared.has(state.value) ? state.sinceMs : null;
        },
        pauses,
        labels: [ "taskState" ],
        shared: CLOSED_TASK_STATES
    };
}
