/**
 * @module
 *
 * The rules of the reminder code that attributes and sync call. `initReminders()` fills them, and
 * until then they do nothing, as on an instance of an older version. The module imports no code,
 * so that `battribute.ts` and `sync_update.ts` reach the reminder code without an import cycle.
 */

import type { AttributeRow } from "@triliumnext/commons";

/** An attribute row as the database stores it. */
export type StoredAttributeRow = AttributeRow & {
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

export interface ReminderHooks {
    /**
     * Records a removal that switches reminders on (design 6.1).
     *
     * @throws only when the database fails, which fails the write of the caller.
     */
    recordRemoval(removal: AttributeRemoval): void;
    /**
     * Which of two rows of one label of the service wins by its value (plan 3.4), or `null` to
     * leave the two to the date rule.
     */
    mergeServiceLabel(
        local: StoredAttributeRow,
        incoming: StoredAttributeRow
    ): "local" | "incoming" | null;
}

/** The rules of an instance without the reminder code: every row by its date, and no record. */
export const NO_REMINDER_RULES: Readonly<ReminderHooks> = {
    recordRemoval: () => {},
    mergeServiceLabel: () => null
};

const reminderHooks: ReminderHooks = { ...NO_REMINDER_RULES };

export default reminderHooks;
