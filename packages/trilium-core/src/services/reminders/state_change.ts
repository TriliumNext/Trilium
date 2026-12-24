/**
 * @module
 *
 * The records of the closings that a write ends (`closings.ts`). A write that opens a task takes
 * away what told of its closing, so its hook runs before the write, and compares since when the
 * callbacks held the reminders of each note back with since when they do after it:
 *
 * - A closing that the write ends leaves a `closing-ended` with both of its times. It also ends
 *   where another one takes its place, or where the row that carries it gets a new date.
 * - A closing that begins with the write, by a label that is older, leaves a `closing-began`. The
 *   write took away the open state that kept that label from counting.
 *
 * The records are written before the changed row, and sync sends changes in the order of their
 * writes, so no device has the change without them. Only the instance that makes the change writes
 * them, whether it knows of an answer that depends on them or not.
 */

import type { AttributeRow, BranchRow } from "@triliumnext/commons";
import { REMINDER_CLASSES } from "@triliumnext/commons/src/lib/reminders/classes.js";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import { toRecordTime } from "./activation.js";
import {
    collectMarkedNotes, createSharedRowTest, getTargetTakers, hasLabelNamed, LabelReach
} from "./candidates.js";
import { NOTIFY_CALLBACKS, REMINDER_CLASS_BEHAVIOR } from "./class_behavior.js";
import {
    type ClosingRecord, formatClosingRecord, type PausedNote, readClosedSince, writeClosingRecord
} from "./closings.js";
import {
    type DefinitionSettings, readDefinitionSettings, readLocatedReminders, type ReminderRow
} from "./definitions.js";
import type { StateChange } from "./hooks.js";
import {
    createLabelWalkPass, getParentBranches, isOnNoGroup, type LabelWalkPass, walkNoteAttributes
} from "./label_walk.js";

/** The labels that close a task, on the task or on a note from which it takes them. */
const STATE_LABELS = [ ...new Set(NOTIFY_CALLBACKS.flatMap(({ labels }) => labels)) ];

/** Writes the records of the closings that a write ends or dates, inside its transaction. */
export function recordStateChange(change: StateChange) {
    const { attributes = [], branches = [] } = change;
    const isSharedRow = createSharedRowTest();
    const isShared = [
        ...attributes.map((sides) => ({ entityName: "attributes", ...sides })),
        ...branches.map((sides) => ({ entityName: "branches", ...sides }))
    ].some(({ entityName, before, after }) =>
        isSharedRow(entityName, before) !== null || isSharedRow(entityName, after) !== null);
    if (!isShared && !(branches.length > 0 || attributes.some(canPassState))) {
        return;
    }
    // Without a reminder or a state, no closing holds anything back.
    if (!REMINDER_CLASSES.some(({ name }) => hasLabelNamed(name))
        || !STATE_LABELS.some(hasLabelNamed)) {
        return;
    }

    const before = createSidePass(change, "before");
    const after = createSidePass(change, "after");
    const noteIds = collectChangedNotes(change, before, after);
    if (isShared) {
        addTasksOfChangedStates(noteIds, before, after);
    }
    if (noteIds.size === 0) {
        return;
    }

    const timeMs = Date.parse(toRecordTime(change.changedAt));
    const settings = readDefinitionSettings();
    for (const noteId of noteIds) {
        const records = listRecords(noteId, { before, after }, timeMs, settings);
        for (const record of records) {
            writeClosingRecord(noteId, record);
        }
    }
}

/** Whether an attribute can change the state that reaches a note. */
function canPassState({ before, after }: NonNullable<StateChange["attributes"]>[number]) {
    return [ before, after ].some((row) => !!row && (row.type === "relation"
        ? row.name === "template" || row.name === "inherit"
        : STATE_LABELS.includes(row.name)));
}

/** A pass that reads the tree with the rows of one side of the write. */
function createSidePass({ attributes = [], branches = [] }: StateChange, side: "before" | "after") {
    const attributesById = new Map<string, BAttribute | null>();
    for (const sides of attributes) {
        const row = sides[side];
        const attributeId = sides.before?.attributeId ?? sides.after?.attributeId;
        if (attributeId) {
            attributesById.set(attributeId, row && !row.isDeleted ? toAttribute(row) : null);
        }
    }
    const branchesById = new Map<string, BBranch | null>();
    for (const sides of branches) {
        const row = sides[side];
        const branchId = sides.before?.branchId ?? sides.after?.branchId;
        if (branchId) {
            branchesById.set(branchId, row && !row.isDeleted ? toBranch(row) : null);
        }
    }
    return createLabelWalkPass({ attributes: attributesById, branches: branchesById });
}

/** An attribute that Becca does not hold. */
function toAttribute(row: AttributeRow) {
    const attribute = new BAttribute();
    attribute.updateFromRow(row);
    return attribute;
}

function toBranch(row: Omit<BranchRow, "isDeleted">) {
    const branch = new BBranch();
    branch.updateFromRow(row);
    return branch;
}

/**
 * The notes to which the write brings another state, or takes one from them. From the notes of its
 * rows, it goes on to the children and the takers of a note only where the states of that note
 * differ, since they take them from it.
 */
function collectChangedNotes(
    { attributes = [], branches = [] }: StateChange, before: LabelWalkPass, after: LabelWalkPass
): Set<string> {
    const changed = new Set<string>();
    const visited = new Set<string>();
    const pending: string[] = [];
    const visit = (noteId: string | undefined) => {
        if (noteId && !visited.has(noteId)) {
            visited.add(noteId);
            pending.push(noteId);
        }
    };

    for (const sides of [ ...attributes, ...branches ]) {
        visit(sides.before?.noteId);
        visit(sides.after?.noteId);
    }
    for (let noteId = pending.pop(); noteId !== undefined; noteId = pending.pop()) {
        const note = becca.notes[noteId];
        const isSame = listStates(noteId, before) === listStates(noteId, after);
        // The notes of a cycle take from each other, so one of them says nothing of the next.
        if (!note || (isSame && isOnNoGroup(before, noteId) && isOnNoGroup(after, noteId))) {
            continue;
        }
        changed.add(noteId);
        for (const { noteId: childId } of note.children) {
            visit(childId);
        }
        for (const { owner } of getTargetTakers(note)) {
            visit(owner.noteId);
        }
    }
    return changed;
}

/** The states that reach a note, in the order of the walk, as text. */
function listStates(noteId: string, pass: LabelWalkPass) {
    return (walkNoteAttributes(noteId, pass) ?? [])
        .filter(({ attribute }) => attribute.type === "label"
            && STATE_LABELS.includes(attribute.name))
        .map(({ attribute, sinceMs }) =>
            JSON.stringify([ attribute.attributeId, attribute.value, sinceMs ]))
        .join(" ");
}

/** Adds the tasks in the states that a changed definition opens or closes. */
function addTasksOfChangedStates(
    noteIds: Set<string>, before: LabelWalkPass, after: LabelWalkPass
) {
    const reach = new LabelReach();
    for (const { shared, labels } of NOTIFY_CALLBACKS) {
        const closedBefore = shared.read(before);
        const closedAfter = shared.read(after);
        const isChanged = (state: string) => closedBefore.has(state) !== closedAfter.has(state);
        for (const label of labels.flatMap((name) => becca.findAttributes("label", name))) {
            if (isChanged(label.value)) {
                collectMarkedNotes("attributes", label, () => true, reach);
            }
        }
    }
    for (const noteId of reach.noteIds) {
        noteIds.add(noteId);
    }
}

/** The records that the write leaves on a note, each once for all classes. */
function listRecords(
    noteId: string, passes: { before: LabelWalkPass; after: LabelWalkPass }, timeMs: number,
    settings: DefinitionSettings
): ClosingRecord[] {
    const { before, after } = passes;
    const [ noteBefore, noteAfter ] = [ before, after ].map((pass) => readNote(noteId, pass));
    const records = new Map<string, ClosingRecord>();
    for (const { name } of REMINDER_CLASSES) {
        if (!REMINDER_CLASS_BEHAVIOR[name].callback) {
            continue;
        }
        const endedSinceMs = readClosedSince(name, noteBefore, before);
        const sinceMs = readClosedSince(name, noteAfter, after);
        if (endedSinceMs === sinceMs) {
            continue;
        }
        const ofClass: ClosingRecord[] = [];
        if (endedSinceMs !== null && Number.isFinite(endedSinceMs)) {
            ofClass.push({ beganMs: endedSinceMs, endedMs: timeMs });
        }
        if (sinceMs !== null && sinceMs < timeMs) {
            ofClass.push({ beganMs: timeMs, endedMs: null });
        }
        if (ofClass.length > 0 && staysInTree(noteId, after)
            && hasRemindersOf(name, noteAfter, after, settings)) {
            for (const record of ofClass) {
                records.set(formatClosingRecord(record), record);
            }
        }
    }
    return [ ...records.values() ];
}

function readNote(noteId: string, pass: LabelWalkPass): PausedNote & { list: ReminderRow[] } {
    const list: ReminderRow[] = walkNoteAttributes(noteId, pass) ?? [];
    return {
        noteId,
        list,
        getFirst: (name) =>
            list.find(({ attribute }) => attribute.type === "label" && attribute.name === name)
    };
}

/** Whether the class gives the note a reminder after the write, also one that is off. */
function hasRemindersOf(
    name: string, { noteId, list }: { noteId: string; list: ReminderRow[] }, pass: LabelWalkPass,
    settings: DefinitionSettings
) {
    // `#archived` hides the reminders of a note, which come back once it goes.
    const shown = list.filter(({ attribute }) =>
        attribute.type !== "label" || attribute.name !== "archived");
    const { reminders, off } = readLocatedReminders(noteId, shown, settings, { pass });
    return [ ...reminders, ...off ].some(({ definition }) => definition.reminderClass === name);
}

/**
 * Whether a note has a way to the root after the write. A branch goes before its note when a note
 * is deleted, and a weak branch keeps no note.
 */
function staysInTree(noteId: string, pass: LabelWalkPass): boolean {
    const visited = new Set<string>();
    const pending: (BNote | undefined)[] = [ becca.notes[noteId] ];
    while (pending.length > 0) {
        const note = pending.pop();
        if (!note || visited.has(note.noteId)) {
            continue;
        }
        if (note.noteId === "root") {
            return true;
        }
        visited.add(note.noteId);
        for (const branch of getParentBranches(note, pass)) {
            if (!branch.isWeak) {
                pending.push(becca.notes[branch.parentNoteId]);
            }
        }
    }
    return false;
}
