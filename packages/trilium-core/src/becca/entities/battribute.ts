"use strict";

import BNote from "./bnote.js";
import AbstractBeccaEntity from "./abstract_becca_entity.js";
import dateUtils from "../../services/utils/date";
import { isReminderServiceLabel, promotedAttributeDefinitionParser } from "@triliumnext/commons";
import type { AttributeRow, AttributeType } from "@triliumnext/commons";
import reminderHooks, { type StoredAttributeRow } from "../../services/reminders/hooks.js";
import { getSql } from "../../services/sql/index.js";
import { normalize, sanitizeAttributeName } from "../../services/utils/index.js";

/** Passed to `save()` by the reminder code, the only writer of the labels of its service. */
export const REMINDER_WRITE: unique symbol = Symbol("reminder write");

interface SavingOpts {
    skipValidation?: boolean;
    /** The date to save the row under, instead of now. */
    utcDateModified?: string;
    /** {@link REMINDER_WRITE} for a save of the reminder code. */
    writer?: typeof REMINDER_WRITE;
    /** The row that the database holds, which `save()` gives `beforeSaving()`. */
    storedRow?: StoredAttributeRow | null;
}

/**
 * Attribute is an abstract concept which has two real uses - label (key - value pair)
 * and relation (representing named relationship between source and target note)
 */
class BAttribute extends AbstractBeccaEntity<BAttribute> {
    static get entityName() {
        return "attributes";
    }
    static get primaryKeyName() {
        return "attributeId";
    }
    static get hashedProperties() {
        return ["attributeId", "noteId", "type", "name", "value", "isInheritable"];
    }

    attributeId!: string;
    noteId!: string;
    type!: AttributeType;
    name!: string;
    position!: number;
    value!: string;
    isInheritable!: boolean;

    /** Pre-normalized (lowercase, diacritics removed) name for search. */
    normalizedName!: string;
    /** Pre-normalized (lowercase, diacritics removed) value for search. */
    normalizedValue!: string;

    /** Whether {@link detachUnsaved} removed this attribute from `becca` after a failed save. */
    private isDetached = false;

    constructor(row?: AttributeRow) {
        super();

        if (!row) {
            return;
        }

        this.updateFromRow(row);
        this.init();
    }

    updateFromRow(row: AttributeRow) {
        this.update([row.attributeId, row.noteId, row.type, row.name, row.value, row.isInheritable, row.position, row.utcDateModified]);
    }

    update([attributeId, noteId, type, name, value, isInheritable, position, utcDateModified]: any) {
        this.attributeId = attributeId;
        this.noteId = noteId;
        this.type = type;
        this.name = name;
        this.position = position;
        this.value = value || "";
        this.isInheritable = !!isInheritable;
        this.utcDateModified = utcDateModified;

        // Pre-compute normalized forms for search (avoids repeated normalize() calls in hot loops)
        this.normalizedName = normalize(this.name);
        this.normalizedValue = normalize(this.value);

        return this;
    }

    override init() {
        if (this.attributeId) {
            this.becca.attributes[this.attributeId] = this;
        }

        if (!(this.noteId in this.becca.notes)) {
            // entities can come out of order in sync, create skeleton which will be filled later
            this.becca.addNote(this.noteId, new BNote({ noteId: this.noteId }));
        }

        this.becca.notes[this.noteId].ownedAttributes.push(this);

        const key = `${this.type}-${this.name.toLowerCase()}`;
        this.becca.attributeIndex[key] ??= new Set();
        this.becca.attributeIndex[key].add(this);

        const targetNote = this.targetNote;

        if (targetNote) {
            targetNote.targetRelations.push(this);
        }
    }

    validate() {
        if (!["label", "relation"].includes(this.type)) {
            throw new Error(`Invalid attribute type '${this.type}' in attribute '${this.attributeId}' of note '${this.noteId}'`);
        }

        if (!this.name?.trim()) {
            throw new Error(`Invalid empty name in attribute '${this.attributeId}' of note '${this.noteId}'`);
        }

        if (this.type === "relation" && !(this.value in this.becca.notes)) {
            throw new Error(`Cannot save relation '${this.name}' of note '${this.noteId}' since it targets not existing note '${this.value}'.`);
        }
    }

    get isAffectingSubtree() {
        return this.isInheritable || (this.type === "relation" && ["template", "inherit"].includes(this.name));
    }

    get targetNoteId() {
        // alias
        return this.type === "relation" ? this.value : undefined;
    }

    isAutoLink() {
        if (isReminderServiceLabel(this.name)) {
            return true;
        }

        if (this.type === "relation") {
            return ["internalLink", "imageLink", "relationMapLink", "includeNoteLink"].includes(this.name);
        }

        if (this.type === "label") {
            return this.name === "internalBookmark";
        }

        return false;
    }

    get note() {
        return this.becca.notes[this.noteId];
    }

    get targetNote() {
        if (this.type === "relation") {
            return this.becca.notes[this.value];
        }
    }

    getNote() {
        const note = this.becca.getNote(this.noteId);

        if (!note) {
            throw new Error(`Note '${this.noteId}' of attribute '${this.attributeId}', type '${this.type}', name '${this.name}' does not exist.`);
        }

        return note;
    }

    getTargetNote() {
        if (this.type !== "relation") {
            throw new Error(`Attribute '${this.attributeId}' is not a relation.`);
        }

        if (!this.value) {
            return null;
        }

        return this.becca.getNote(this.value);
    }

    isDefinition() {
        return this.type === "label" && isDefinitionName(this.name);
    }

    getDefinition() {
        return promotedAttributeDefinitionParser.parse(this.value);
    }

    getDefinedName() {
        if (this.type === "label" && this.name.startsWith("label:")) {
            return this.name.substr(6);
        } else if (this.type === "label" && this.name.startsWith("relation:")) {
            return this.name.substr(9);
        } else {
            return this.name;
        }
    }

    override get isDeleted() {
        return !(this.attributeId in this.becca.attributes);
    }

    /**
     * Saves the row, and in the same transaction records a removal that switches reminders on, and
     * before the row the closings of tasks that it ends. The reminder service gets the stored row
     * and the new one.
     *
     * @throws for a label of the reminder service, unless `opts.writer` is {@link REMINDER_WRITE}.
     */
    override save(opts: SavingOpts = {}): this {
        const before = this.attributeId ? readStoredRow(this.attributeId) : null;
        if (this.isDetached) {
            this.isDetached = false;
            this.init();
        }

        try {
            const isServiceLabel = isReminderServiceLabel(this.name ?? "")
                || (!!before && isReminderServiceLabel(before.name));
            if (isServiceLabel && opts.writer !== REMINDER_WRITE) {
                throw new Error(`Cannot save the label '${this.name}' of note '${this.noteId}': `
                    + "only the reminder code writes it.");
            }

            getSql().transactional(() => {
                super.save({ ...opts, storedRow: before });
                const after = this.getPojo();
                reminderHooks.recordRemoval({
                    before, after, removedAt: this.getUtcDateChanged(), deleteId: null
                });
                reminderHooks.takeAttributeWrite(before, after);
            });
        } catch (e) {
            // A virtual attribute has no row either, but it belongs in `becca`.
            if (!before && !this.isVirtual) {
                this.detachUnsaved();
            }
            throw e;
        }
        return this;
    }

    /**
     * Removes an attribute without a stored row from `becca`, where `init()` registered it, after
     * its save fails, so that `BNote.deleteNote()` does not try to delete it. The next `save()`
     * calls `init()` again.
     */
    private detachUnsaved() {
        const note = this.becca.notes[this.noteId];
        if (!note?.ownedAttributes.includes(this)) {
            return;
        }

        note.invalidateThisCache();
        note.ownedAttributes = note.ownedAttributes.filter((attr) => attr !== this);

        const targetNote = this.targetNote;
        if (targetNote) {
            targetNote.targetRelations = targetNote.targetRelations.filter((attr) => attr !== this);
        }

        // `beforeSaving()` can sanitize the name after `init()` indexed the attribute under it.
        for (const attributes of Object.values(this.becca.attributeIndex)) {
            attributes.delete(this);
        }
        if (this.becca.attributes[this.attributeId] === this) {
            delete this.becca.attributes[this.attributeId];
        }
        this.isDetached = true;
    }

    /**
     * Deletes the row, and in its transaction records a removal that switches reminders on, and the
     * closings of tasks that it ends. The reminder service gets the stored row.
     */
    override markAsDeleted(deleteId: string | null = null) {
        // A record on a note that is being deleted would outlive the note.
        if (this.becca.notes[this.noteId]?.isBeingDeleted) {
            super.markAsDeleted(deleteId);
            return;
        }

        const before = readStoredRow(this.attributeId);
        getSql().transactional(() => {
            reminderHooks.recordStateChange({
                attributes: [ { before, after: null } ], changedAt: undefined
            });
            super.markAsDeleted(deleteId);
            reminderHooks.recordRemoval({
                before, after: null, removedAt: this.getUtcDateChanged(), deleteId
            });
            reminderHooks.takeAttributeWrite(before, null);
        });
    }

    override beforeSaving(opts: SavingOpts = {}) {
        // Virtual notes (e.g. the in-app help) are not user-customizable, so no persisted
        // attribute may be attached to them. (Relations *pointing to* virtual notes from
        // regular notes are fine — this guards the owning note only.)
        if (this.becca.notes[this.noteId]?.isVirtual) {
            throw new Error(`Cannot save attribute '${this.name}' for note '${this.noteId}': attributes of virtual notes cannot be modified.`);
        }

        if (!opts.skipValidation) {
            this.validate();
        }

        this.name = sanitizeAttributeName(this.name);

        if (!this.value) {
            // null value isn't allowed
            this.value = "";
        }

        if (this.position === undefined || this.position === null) {
            const maxExistingPosition = this.getNote()
                .getAttributes()
                .reduce((maxPosition, attr) => Math.max(maxPosition, attr.position || 0), 0);

            this.position = maxExistingPosition + 10;
        }

        if (!this.isInheritable) {
            this.isInheritable = false;
        }

        this.utcDateModified = opts.utcDateModified ?? dateUtils.utcNowDateTime();

        super.beforeSaving();

        // Recompute normalized fields in case name/value were modified directly
        // (e.g., attr.value = "..." followed by attr.save())
        this.normalizedName = normalize(this.name);
        this.normalizedValue = normalize(this.value);

        this.becca.attributes[this.attributeId] = this;
        reminderHooks.recordStateChange({
            attributes: [ { before: opts.storedRow ?? null, after: this.getPojo() } ],
            changedAt: this.utcDateModified
        });
    }

    getPojo() {
        return {
            attributeId: this.attributeId,
            noteId: this.noteId,
            type: this.type,
            name: this.name,
            position: this.position,
            value: this.value,
            isInheritable: this.isInheritable,
            utcDateModified: this.utcDateModified,
            isDeleted: false
        };
    }

    createClone(type: AttributeType, name: string, value: string) {
        return new BAttribute({
            noteId: this.noteId,
            type: type,
            name: name,
            value: value,
            position: this.position,
            isInheritable: this.isInheritable,
            utcDateModified: this.utcDateModified
        });
    }
}

function readStoredRow(attributeId: string) {
    return getSql().getRowOrNull<StoredAttributeRow>(
        "SELECT * FROM attributes WHERE attributeId = ?", [ attributeId ]);
}

const DEFINITION_PREFIXES = [ "label:", "relation:" ];

/**
 * A definition needs an attribute name after its prefix: `#label:` on its own defines nothing, so it
 * is treated as an ordinary label rather than as a definition for a nameless attribute.
 */
export function isDefinitionName(name: string) {
    return DEFINITION_PREFIXES.some((prefix) => name.startsWith(prefix) && name.length > prefix.length);
}

export default BAttribute;
