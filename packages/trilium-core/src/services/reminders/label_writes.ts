/**
 * @module
 *
 * The writes of a request to the labels of a note, made whole or not at all: a value for a label
 * of a name or the removal of all of them, and the way back.
 */

import {
    type ReminderMarkUndoRequest,
    TASK_STATE_LABELS,
    type TaskPlanLabel
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { byPositionAndId } from "@triliumnext/commons/src/lib/reminders/label_order.js";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import eventService from "../events.js";
import { getSql } from "../sql/index.js";

/** A change of the labels of a name that a note owns. */
export interface LabelWrite<N extends string = string> {
    name: N;
    /** The value for one label of the name, or `null` to remove every one. */
    value: string | null;
    /** The label that gets the value, in place of the first one by position. */
    attributeId?: string;
}

/** What takes back the changes that `writeLabels()` made. */
export interface WrittenLabels<N extends string = string> {
    /** The labels that it changed or removed, as they were. */
    restore: (Omit<TaskPlanLabel, "name"> & { name: N })[];
    /** The IDs of the labels that it added. */
    added: string[];
}

/**
 * Makes writes in one transaction, which is a savepoint inside the transaction of a caller. When
 * one throws, the rollback takes back the rows but not Becca, so the call has Becca and the entity
 * changes of the context mended before the error goes on.
 */
export function writeWhole<T>(write: () => T): T {
    try {
        return getSql().transactional(write);
    } catch (e) {
        eventService.emit(eventService.WRITE_ROLLED_BACK);
        throw e;
    }
}

/**
 * Writes the labels of a note in the order given. A value goes into the first label of its name
 * that the note owns, by position, or else into a new label.
 */
export function writeLabels<N extends string>(
    noteId: string, writes: readonly LabelWrite<N>[]
): WrittenLabels<N> {
    const note = becca.getNoteOrThrow(noteId);
    const restore: WrittenLabels<N>["restore"] = [];
    const added: string[] = [];
    const keep = (name: N, { attributeId, value, position, isInheritable }: BAttribute) =>
        restore.push({ attributeId, name, value, position, isInheritable, isOwned: true });

    for (const { name, value, attributeId } of writes) {
        const owned = note.getOwnedLabels(name).sort(byPositionAndId);
        if (value === null) {
            for (const label of owned) {
                keep(name, label);
                label.markAsDeleted();
            }
            continue;
        }
        const label = attributeId === undefined
            ? owned.at(0)
            : owned.find((candidate) => candidate.attributeId === attributeId);
        if (label) {
            keep(name, label);
            label.value = value;
            label.save();
        } else {
            added.push(note.addLabel(name, value).attributeId);
        }
    }
    return { restore, added };
}

/**
 * Takes back the changes that a state of a task made, in the order in which it writes the labels.
 * A label that it changed or removed gets its value, position and reach again under its own ID,
 * and one that it added goes.
 */
export function restoreTaskLabels(
    noteId: string, { restore, added }: Pick<ReminderMarkUndoRequest, "restore" | "added">
) {
    const addedLabels = added.map((attributeId) => becca.getAttributeOrThrow(attributeId));
    for (const stateLabel of TASK_STATE_LABELS) {
        for (const { attributeId, name, ...fields } of restore) {
            if (name === stateLabel) {
                const label = becca.attributes[attributeId]
                    ?? new BAttribute({ attributeId, noteId, type: "label", name });
                label.value = fields.value;
                label.position = fields.position;
                label.isInheritable = fields.isInheritable;
                label.save();
            }
        }
        for (const label of addedLabels) {
            if (label.name === stateLabel) {
                label.markAsDeleted();
            }
        }
    }
}

/** Whether a note has a label of a name and an ID, also a deleted one, which Becca lacks. */
export function isStoredOnNote(
    noteId: string, { attributeId, name }: Pick<TaskPlanLabel, "attributeId" | "name">
) {
    return getSql().getValue(/*sql*/`SELECT COUNT(*) FROM attributes
        WHERE attributeId = ? AND noteId = ? AND type = 'label' AND name = ?`,
    [ attributeId, noteId, name ]) === 1;
}
