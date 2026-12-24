/**
 * @module
 *
 * Activation records (design 6.1). `#reminder=off`, `#archived`, `#template`, a notice label of
 * one edge with `off`, and a `template` or `inherit` relation that brings one of them keep
 * reminders off. Removing such a row switches them on, so the removal writes
 * `#reminder:activated="<kind> <time>"` on the row's owner, and an occurrence that ended while
 * the row stood is not raised once it is gone.
 *
 * ```
 * value = kind " " time
 * kind  = "longhand" | "all" | "self" | "start" | "end"
 * time  = YYYY-MM-DD "T" HH:mm:ss.SSS "Z"
 * ```
 */

import { type BranchRow, compareText, isPersonalShortcutContainer } from "@triliumnext/commons";
import { parseReminderNotice } from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    walkAttributes,
    type WalkAttribute,
    type WalkNote
} from "@triliumnext/commons/src/lib/reminders/label_order.js";
import { getReminderMode } from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import { getSql } from "../sql/index.js";
import type { AttributeRemoval, StoredAttributeRow } from "./hooks.js";
import { type ActivationKind, getActivationAttributeId } from "./identity.js";
import { saveServiceLabel } from "./state.js";

export const RECORD_LABEL = "reminder:activated";

export interface ActivationRecord {
    kind: ActivationKind;
    /** `YYYY-MM-DDTHH:mm:ss.SSSZ`, the date of the write that removed the row. */
    time: string;
    timeMs: number;
}

/** A record that a removal writes: its kind, and whether it reaches the owner's subtree. */
export interface BlockingKind {
    kind: ActivationKind;
    isInheritable: boolean;
}

/** An attribute as the view hands it to the walk, with the note that owns it. */
interface ViewAttribute extends WalkAttribute {
    noteId: string;
}

/**
 * What a row of the table of design 6.1 is. `start-off` and `end-off` are the notice labels of
 * one edge with `off`, apart so that a rename from one to the other is a removal.
 */
type BlockingClass = "off" | "archived" | "template" | "relation" | "start-off" | "end-off";

const RECORD = /^(longhand|all|self|start|end) (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/;

/**
 * Records a removal that switches reminders on. A row is removed when it was a row of the table
 * and the write leaves it as no row of the same kind with the same reach: deleted, erased, given
 * another value or target, renamed, moved to another note, or made not inheritable. Every
 * instance that records one removal writes one value into one row, the time being the date of
 * the write.
 */
export function recordRemoval(removal: AttributeRemoval) {
    const { before, after, removedAt, deleteId } = removal;
    const blockingClass = before && !before.isDeleted ? getBlockingClass(before) : null;
    const noteId = before?.noteId;
    if (!before || !noteId || !blockingClass || isKept(before, after, blockingClass)
        || becca.notes[noteId]?.isVirtual || removal.isOwnerGoingAway?.()) {
        return;
    }

    const time = toRecordTime(removedAt);
    for (const { kind, isInheritable } of getBlockingKinds(before, deleteId)) {
        writeRecord(noteId, kind, isInheritable, time);
    }
}

/**
 * The records that removing a row of the table writes. For a `template` or `inherit` relation they
 * come from what its target gave the relation's owner before the removal: `longhand` for an
 * opt-out, `all` for an `#archived`, the kind of a record that the target brought, and `all` for
 * a target that the walk does not read. Each kind reaches as far as the relation carried it.
 *
 * @param deleteId the `deleteId` of a deletion, whose rows describe the tree before it.
 */
export function getBlockingKinds(row: StoredAttributeRow, deleteId: string | null): BlockingKind[] {
    const isInheritable = !!row.isInheritable;
    switch (getBlockingClass(row)) {
        case "off":
            return [ { kind: "longhand", isInheritable } ];
        case "start-off":
            return [ { kind: "start", isInheritable } ];
        case "end-off":
            return [ { kind: "end", isInheritable } ];
        case "archived":
            return [ { kind: "all", isInheritable } ];
        case "template":
            return [ { kind: "self", isInheritable: false } ];
        case "relation":
            return getKindsOfTarget(toViewAttribute(row), deleteId);
        default:
            return [];
    }
}

/** Reads the value of a record, or `null` for one that does not count. */
export function parseActivationRecord(value: string): ActivationRecord | null {
    const match = RECORD.exec(value);
    const timeMs = match ? Date.parse(match[2]) : NaN;
    if (!match || Number.isNaN(timeMs) || new Date(timeMs).toISOString() !== match[2]) {
        return null;
    }
    return { kind: match[1] as ActivationKind, time: match[2], timeMs };
}

/** The order of records in sync: the later time first, then the greater value as text. */
export function compareRecords(a: ActivationRecord, b: ActivationRecord): number {
    return Math.sign(a.timeMs - b.timeMs)
        || compareText(`${a.kind} ${a.time}`, `${b.kind} ${b.time}`);
}

function getBlockingClass(
    row: { type: string; name: string; value?: string }
): BlockingClass | null {
    if (row.type === "relation") {
        return row.name === "template" || row.name === "inherit" ? "relation" : null;
    }
    if (row.type !== "label") {
        return null;
    }
    switch (row.name) {
        case "reminder":
            return getReminderMode(row.value ?? "") === "off" ? "off" : null;
        case "reminder:notifyBeforeStart":
        case "reminder:notifyInAdvance":
            return parseReminderNotice(row.value ?? "") === "off" ? "start-off" : null;
        case "reminder:notifyBeforeEnd":
            return parseReminderNotice(row.value ?? "") === "off" ? "end-off" : null;
        case "archived":
            return "archived";
        case "template":
            return "template";
        default:
            return null;
    }
}

/** Whether the write leaves the row of the table as it was, of its kind and with its reach. */
function isKept(
    before: StoredAttributeRow,
    after: StoredAttributeRow | null,
    blockingClass: BlockingClass
) {
    return !!after && !after.isDeleted
        && after.noteId === before.noteId
        && getBlockingClass(after) === blockingClass
        && (blockingClass !== "relation" || after.value === before.value)
        && (!before.isInheritable || !!after.isInheritable);
}

function getKindsOfTarget(relation: ViewAttribute, deleteId: string | null): BlockingKind[] {
    const target = new RemovalView(relation, deleteId).getNote(relation.value);
    const attributes = target ? walkAttributes(target) : [];
    if (attributes === null) {
        return [ { kind: "all", isInheritable: true } ];
    }

    const kinds = new Map<ActivationKind, boolean>();
    for (const attribute of attributes) {
        const kind = getCarriedKind(attribute);
        if (kind) {
            kinds.set(kind, (kinds.get(kind) ?? relation.isInheritable) || attribute.isInheritable);
        }
    }
    return Array.from(kinds, ([ kind, isInheritable ]) => ({ kind, isInheritable }));
}

/** What an attribute that a template gives keeps off the notes that take the template. */
function getCarriedKind(attribute: ViewAttribute): ActivationKind | null {
    switch (getBlockingClass(attribute)) {
        case "off":
            return "longhand";
        case "start-off":
            return "start";
        case "end-off":
            return "end";
        case "archived":
            return "all";
        case null:
            if (attribute.type === "label" && attribute.name === RECORD_LABEL) {
                const record = readActivationRecord(attribute);
                return record && record.kind !== "self" ? record.kind : null;
            }
            return null;
        default:
            return null;
    }
}

/** A record counts only on the note that owns it, under the attribute ID computed for it. */
export function readActivationRecord(attribute: {
    attributeId: string;
    noteId: string;
    value: string;
    isInheritable: boolean;
}): ActivationRecord | null {
    const record = parseActivationRecord(attribute.value);
    const attributeId = record
        && getActivationAttributeId(attribute.noteId, record.kind, attribute.isInheritable);
    return record && attribute.attributeId === attributeId ? record : null;
}

/** Writes a record unless its row holds the same time or a later one. */
function writeRecord(noteId: string, kind: ActivationKind, isInheritable: boolean, time: string) {
    const attributeId = getActivationAttributeId(noteId, kind, isInheritable);
    const stored = becca.attributes[attributeId];
    const storedRecord = stored?.noteId === noteId && stored.name === RECORD_LABEL
        ? parseActivationRecord(stored.value)
        : null;
    if (storedRecord && storedRecord.time >= time) {
        return;
    }

    saveServiceLabel({
        attributeId, noteId, name: RECORD_LABEL, value: `${kind} ${time}`, isInheritable
    });
}

/** `YYYY-MM-DD HH:mm:ss.SSSZ` as a record writes it, or now for a date that cannot be read. */
function toRecordTime(utcDate: string | undefined) {
    const time = String(utcDate).replace(" ", "T");
    return parseActivationRecord(`all ${time}`) ? time : new Date().toISOString();
}

/**
 * Becca as it stood before a removal. The removed row stands as it was before the write, and
 * after a deletion each note also has its labels, relations and branches that were deleted under
 * the same `deleteId`, which Becca has dropped by the time the removal is recorded.
 */
class RemovalView {
    private readonly notes = new Map<string, WalkNote<ViewAttribute> | null>();

    constructor(
        private readonly removed: ViewAttribute,
        private readonly deleteId: string | null
    ) {}

    getNote(noteId: string): WalkNote<ViewAttribute> | null {
        let note = this.notes.get(noteId);
        if (note === undefined) {
            note = this.buildNote(noteId);
            this.notes.set(noteId, note);
        }
        return note;
    }

    private buildNote(noteId: string): WalkNote<ViewAttribute> | null {
        const beccaNote = becca.notes[noteId];
        const deletedAttributes = this.readDeleted<StoredAttributeRow>("attributes", noteId);
        const deletedBranches = this.readDeleted<BranchRow & { branchId: string }>(
            "branches", noteId);
        const isRemovedOwner = noteId === this.removed.noteId;
        if (!beccaNote && !isRemovedOwner && !deletedAttributes.length && !deletedBranches.length) {
            return null;
        }

        const own = new Map<string, ViewAttribute>();
        const attributes = [ ...beccaNote?.getOwnedAttributes() ?? [], ...deletedAttributes ];
        for (const attribute of attributes) {
            if (attribute.attributeId && attribute.attributeId !== this.removed.attributeId) {
                own.set(attribute.attributeId, toViewAttribute(attribute));
            }
        }
        if (isRemovedOwner) {
            own.set(this.removed.attributeId, this.removed);
        }

        const parentIds = new Map<string, string>();
        for (const branch of [ ...beccaNote?.getParentBranches() ?? [], ...deletedBranches ]) {
            if (branch.branchId && becca.notes[branch.parentNoteId]?.type !== "search"
                && !isPersonalShortcutContainer(branch.parentNoteId)) {
                parentIds.set(branch.branchId, branch.parentNoteId);
            }
        }

        return {
            noteId,
            getOwnedAttributes: () => [ ...own.values() ],
            getParents: () => {
                const parents: { branchId: string; note: WalkNote<ViewAttribute> }[] = [];
                for (const [ branchId, parentNoteId ] of parentIds) {
                    const parent = this.getNote(parentNoteId);
                    if (parent) {
                        parents.push({ branchId, note: parent });
                    }
                }
                return parents;
            },
            getTarget: (targetNoteId) => this.getNote(targetNoteId)
        };
    }

    private readDeleted<T>(table: "attributes" | "branches", noteId: string): T[] {
        return this.deleteId
            ? getSql().getRows<T>(/*sql*/`SELECT * FROM ${table}
                WHERE noteId = ? AND isDeleted = 1 AND deleteId = ?`, [ noteId, this.deleteId ])
            : [];
    }
}

function toViewAttribute(row: StoredAttributeRow): ViewAttribute {
    return {
        attributeId: row.attributeId ?? "",
        noteId: row.noteId ?? "",
        type: row.type,
        name: row.name,
        value: row.value ?? "",
        position: row.position ?? 0,
        isInheritable: !!row.isInheritable
    };
}
