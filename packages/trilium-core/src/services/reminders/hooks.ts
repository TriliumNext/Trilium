/**
 * @module
 *
 * The rules of the reminder code that attributes and sync call. `initReminders()` fills them, and
 * until then they do nothing, as on an instance of an older version. The module imports no code,
 * so that `battribute.ts` and `sync_update.ts` reach the reminder code without an import cycle.
 */

import type { AttributeRow, BranchRow } from "@triliumnext/commons";

/** An attribute row as the database stores it. */
export type StoredAttributeRow = AttributeRow & {
    isDeleted?: number | boolean;
    deleteId?: string | null;
};

/** A branch row as the database stores it. */
export type StoredBranchRow = Omit<BranchRow, "isDeleted"> & {
    isDeleted?: number | boolean;
    deleteId?: string | null;
};

/** A write that changed or ended an attribute row. */
export interface AttributeRemoval {
    /** The row as the database held it before the write, `null` for a row that did not exist. */
    before: StoredAttributeRow | null;
    /** The row that the write leaves, `null` once it is deleted or erased. */
    after: StoredAttributeRow | null;
    /**
     * The date of the write, as the row carries it afterwards in `utcDateModified`. A date that is
     * missing or cannot be read counts as now.
     */
    removedAt: string | undefined;
    /** The `deleteId` of a deletion, whose other rows describe the tree before it. */
    deleteId: string | null;
    /**
     * Whether the owner of the row goes away with it, asked only for a row that kept reminders
     * off. A record on such a note would outlive it.
     */
    isOwnerGoingAway?: () => boolean;
}

/** A write that changes attributes or branches, as its hook gets it before the write. */
export interface StateChange {
    /** Each row before the write, `null` for a new one, and after it, `null` for a deleted one. */
    attributes?: { before: StoredAttributeRow | null; after: StoredAttributeRow | null }[];
    branches?: { before: StoredBranchRow | null; after: StoredBranchRow | null }[];
    /** The date of the write, as its rows carry it afterwards. Without one, it is now. */
    changedAt: string | undefined;
}

/**
 * A change that sync applied: of an attribute or a branch, with the local row before it, `null`
 * when there was none, and the row that it left, `null` for an erasure; or a new order of the
 * children of a note.
 */
export type TouchedChange =
    | { entityName: "attributes"; before: StoredAttributeRow | null;
        after: StoredAttributeRow | null }
    | { entityName: "branches"; before: StoredBranchRow | null; after: StoredBranchRow | null }
    | { entityName: "note_reordering"; before: null; after: { parentNoteId: string } };

/**
 * The notes that a sync server holds back for its clients, in the answer of a pull. `notes` pairs
 * a note ID with the milliseconds that its hold has left, and is left out when the asker already
 * holds this `version`.
 */
export interface ReminderHolds {
    version: string;
    notes?: [ string, number ][];
}

export interface ReminderHooks {
    /**
     * Records a removal that switches reminders on (design 6.1).
     *
     * @throws only when the database fails, which fails the write of the caller.
     */
    recordRemoval(removal: AttributeRemoval): void;
    /**
     * Records the closings of tasks that a write ends, before the write and inside its
     * transaction (`state_change.ts`).
     *
     * @throws only when the database fails, which fails the write of the caller.
     */
    recordStateChange(change: StateChange): void;
    /**
     * Which of two rows of one label of the service wins by its value (plan 3.4), or `null` to
     * leave the two to the date rule.
     */
    mergeServiceLabel(
        local: StoredAttributeRow,
        incoming: StoredAttributeRow
    ): "local" | "incoming" | null;
    /**
     * Saves the notes that a pulled batch changed, inside the transaction of the batch.
     *
     * @throws when the notes cannot be saved, which fails the batch.
     */
    takePullBatch(changes: TouchedChange[]): void;
    /**
     * Holds the notes that a pushed batch changed, inside the transaction of the batch.
     *
     * @param position the highest change ID of the batch's records, in the log of the pusher.
     * @throws when the hold cannot be saved, which fails the batch.
     */
    takePushBatch(instanceId: string, position: number, changes: TouchedChange[]): void;
    /** The held notes for the answer of a pull, or `undefined` from an instance without them. */
    getHeldList(askingInstanceId: string | undefined, version: string | undefined):
        ReminderHolds | undefined;
    /** The version of the list that this client holds from a server, or `null`. */
    getHeldListVersion(serverInstanceId: string): string | null;
    /** Takes the list of the answer of a pull, before the rows of that answer are applied. */
    takeHeldList(serverInstanceId: string, holds: ReminderHolds): void;
    /** Releases the holds of a client's pushed batches at or below its position. */
    releasePush(instanceId: string, lastSyncedPush: number): void;
    /**
     * Hands the reminder service a local write of an attribute, with the row before it and the
     * row after it, which an entity event does not carry. It only marks.
     */
    takeAttributeWrite(before: StoredAttributeRow | null, after: StoredAttributeRow | null): void;
}

/**
 * The rules of an instance without the reminder code: every row by its date, no record, no hold
 * and no list.
 */
export const NO_REMINDER_RULES: Readonly<ReminderHooks> = {
    recordRemoval: () => {},
    recordStateChange: () => {},
    mergeServiceLabel: () => null,
    takePullBatch: () => {},
    takePushBatch: () => {},
    getHeldList: () => undefined,
    getHeldListVersion: () => null,
    takeHeldList: () => {},
    releasePush: () => {},
    takeAttributeWrite: () => {}
};

const reminderHooks: ReminderHooks = { ...NO_REMINDER_RULES };

export default reminderHooks;
