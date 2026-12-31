/**
 * @module
 *
 * Activation records (design 6.1). The flag of a class with `off`, such as `#reminder=off`, a
 * notice label of one edge with `off`, `#archived`, `#template`, and a `template` or `inherit`
 * relation that brings one of them keep reminders off. Removing such a row switches them on, so
 * the removal writes `#reminder:activated="<kind> <time>"` on the row's owner, and an occurrence
 * that ended while the row stood is not raised once it is gone.
 *
 * ```
 * value = kind " " time
 * kind  = "all" | "self" | [ class ":" ] ( "longhand" | "start" | "end" )
 * class = the name of a class other than the default
 * time  = YYYY-MM-DD "T" HH:mm:ss.SSS "Z"
 * ```
 *
 * The same label keeps the records of the closings of a task (`closings.ts`), which are no records
 * of a removal.
 */

import { type BranchRow, compareText } from "@triliumnext/commons";
import {
    REMINDER_CLASSES,
    type ReminderClass,
    type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    walkAttributes,
    type WalkAttribute,
    type WalkNote
} from "@triliumnext/commons/src/lib/reminders/label_order.js";
import { getReminderMode } from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import { getSql } from "../sql/index.js";
import type { AttributeRemoval, StoredAttributeRow } from "./hooks.js";
import {
    type ActivationKind,
    getActivationAttributeId,
    type LonghandScope
} from "./identity.js";
import { saveServiceLabel } from "./state.js";

export const RECORD_LABEL = "reminder:activated";

export interface ActivationRecord {
    kind: ActivationKind;
    /** The class whose longhand was kept off, `null` for the reminders of every class. */
    reminderClass: ReminderClassName | null;
    /** What was kept off: of that class, or `all` or `self` for every class. */
    scope: LonghandScope | "all" | "self";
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
 * What a row of the table of design 6.1 keeps off, by the kind of the record that its removal
 * writes, so that a rename from one kind to another is a removal. A relation keeps off what its
 * target gives.
 */
type BlockingRow = ActivationKind | "relation";

const RECORD = /^(\S+) (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/;
/** The kinds of records that count, each with its class and what it keeps off. */
const KINDS = new Map<string, Pick<ActivationRecord, "kind" | "reminderClass" | "scope">>([
    [ "all", { kind: "all", reminderClass: null, scope: "all" } ],
    [ "self", { kind: "self", reminderClass: null, scope: "self" } ],
    ...REMINDER_CLASSES.flatMap(listKinds)
]);
/** The labels that keep the longhand of a class or one of its edges off with `off`. */
const OFF_LABELS = new Map<string, ActivationKind>(REMINDER_CLASSES.flatMap(listOffLabels));

/**
 * Records a removal that switches reminders on. A row is removed when it was a row of the table
 * and the write leaves it as no row of the same kind with the same reach: deleted, erased, given
 * another value or target, renamed, moved to another note, or made not inheritable. Every
 * instance that records one removal writes one value into one row, the time being the date of
 * the write.
 */
export function recordRemoval(removal: AttributeRemoval) {
    const { before, after, removedAt, deleteId } = removal;
    const blockingRow = before && !before.isDeleted ? getBlockingRow(before) : null;
    const noteId = before?.noteId;
    if (!before || !noteId || !blockingRow || isKept(before, after, blockingRow)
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
    const kind = getBlockingRow(row);
    switch (kind) {
        case null:
            return [];
        case "relation":
            return getKindsOfTarget(toViewAttribute(row), deleteId);
        case "self":
            return [ { kind, isInheritable: false } ];
        default:
            return [ { kind, isInheritable: !!row.isInheritable } ];
    }
}

/** Reads the value of a record, or `null` for one that does not count. */
export function parseActivationRecord(value: string): ActivationRecord | null {
    const match = RECORD.exec(value);
    const kind = match ? KINDS.get(match[1]) : undefined;
    const timeMs = match ? Date.parse(match[2]) : NaN;
    if (!match || !kind || Number.isNaN(timeMs) || new Date(timeMs).toISOString() !== match[2]) {
        return null;
    }
    return { ...kind, time: match[2], timeMs };
}

/** The order of records in sync: the later time first, then the greater value as text. */
export function compareRecords(a: ActivationRecord, b: ActivationRecord): number {
    return Math.sign(a.timeMs - b.timeMs)
        || compareText(`${a.kind} ${a.time}`, `${b.kind} ${b.time}`);
}

function getBlockingRow(row: { type: string; name: string; value?: string }): BlockingRow | null {
    if (row.type === "relation") {
        return row.name === "template" || row.name === "inherit" ? "relation" : null;
    }
    if (row.type !== "label") {
        return null;
    }
    if (row.name === "archived") {
        return "all";
    }
    if (row.name === "template") {
        return "self";
    }
    // `getReminderMode()` reads the `off` of a notice as that of a flag.
    const kind = OFF_LABELS.get(row.name);
    return kind && getReminderMode(row.value ?? "") === "off" ? kind : null;
}

/** The kinds that the records of a class can have: its longhand, and each edge that it has. */
function listKinds(reminderClass: ReminderClass) {
    const { name, noticeLabels } = reminderClass;
    const scopes: LonghandScope[] = [ "longhand" ];
    for (const edge of [ "start", "end" ] as const) {
        if (noticeLabels[edge].length > 0) {
            scopes.push(edge);
        }
    }
    return scopes.map((scope) => {
        const kind = toKind(reminderClass, scope);
        return [ kind, { kind, reminderClass: name, scope } ] as const;
    });
}

function listOffLabels(reminderClass: ReminderClass): [ string, ActivationKind ][] {
    const { name, noticeLabels } = reminderClass;
    return [
        [ name, toKind(reminderClass, "longhand") ],
        ...noticeLabels.start.map((label): [ string, ActivationKind ] =>
            [ label, toKind(reminderClass, "start") ]),
        ...noticeLabels.end.map((label): [ string, ActivationKind ] =>
            [ label, toKind(reminderClass, "end") ])
    ];
}

function toKind({ name, isDefault }: ReminderClass, scope: LonghandScope): ActivationKind {
    return isDefault ? scope : `${name}:${scope}`;
}

/** Whether the write leaves the row of the table as it was, of its kind and with its reach. */
function isKept(
    before: StoredAttributeRow,
    after: StoredAttributeRow | null,
    blockingRow: BlockingRow
) {
    return !!after && !after.isDeleted
        && after.noteId === before.noteId
        && getBlockingRow(after) === blockingRow
        && (blockingRow !== "relation" || after.value === before.value)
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
    const isRecord = attribute.type === "label" && attribute.name === RECORD_LABEL;
    const kind = isRecord
        ? readActivationRecord(attribute)?.kind ?? null
        : getBlockingRow(attribute);
    return kind === "self" || kind === "relation" ? null : kind;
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
export function toRecordTime(utcDate: string | undefined) {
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
            if (branch.branchId && becca.notes[branch.parentNoteId]?.type !== "search") {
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
