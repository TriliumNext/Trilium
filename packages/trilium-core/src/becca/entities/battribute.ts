"use strict";

import BNote from "./bnote.js";
import AbstractBeccaEntity from "./abstract_becca_entity.js";
import dateUtils from "../../services/utils/date";
import { isReminderServiceLabel, promotedAttributeDefinitionParser } from "@triliumnext/commons";
import type { AttributeRow, AttributeType } from "@triliumnext/commons";
import reminderHooks, { type StoredAttributeRow } from "../../services/reminders/hooks.js";
import { ForbiddenError, ValidationError } from "../../errors.js";
import { getUserId } from "../../services/context";
import { getSql } from "../../services/sql/index.js";
import { normalize, sanitizeAttributeName } from "../../services/utils/index.js";

/** Passed to `save()` by the reminder code, the only writer of the labels of its service. */
export const REMINDER_WRITE: unique symbol = Symbol("reminder write");

/** In lower case, as these are looked up without regard to case. */
const OWNER_ONLY_ATTRIBUTES = new Set([
    "customrequesthandler", "customresourceprovider", "sharecredentials",
    "inbox", "clipperinbox", "calendarroot", "searchhome", "sqlconsolehome", "llmchathome",
    "workspaceinbox", "workspacecalendarroot", "workspacesearchhome", "workspacellmchathome"
]);

interface SavingOpts {
    skipValidation?: boolean;
    /** The date to save the row under, instead of now. */
    utcDateModified?: string;
    /** {@link REMINDER_WRITE} for a save of the reminder code. */
    writer?: typeof REMINDER_WRITE;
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

    constructor(row?: AttributeRow) {
        super();

        if (!row) {
            return;
        }

        this.updateFromRow(row);
        this.ensureCanJoin();
        this.init();
    }

    /** Refuses, before the attribute is in the Becca, what a save would refuse only after. */
    private ensureCanJoin() {
        if (!this.becca.getView()) {
            return;
        }

        this.ensureKeyIsFree();
        // The notes that the relation leads to give this note their attributes, whether seen or not.
        if (this.type === "relation" && this.value in this.becca.allNotes && !(this.value in this.becca.notes)
                && !this.becca.allNotes[this.value].isBeingRestored) {
            throw new ValidationError(`Cannot save relation '${this.name}' of note '${this.noteId}' since it targets not existing note '${this.value}'.`);
        }
    }

    protected override isStoredAs(row: Record<string, unknown>) {
        return row.noteId === this.noteId;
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
            this.becca.allAttributes[this.attributeId] = this;
        }

        if (!(this.noteId in this.becca.allNotes)) {
            // entities can come out of order in sync, create skeleton which will be filled later
            this.becca.addNote(this.noteId, new BNote({ noteId: this.noteId }));
        }

        this.becca.allNotes[this.noteId].ownedAttributes.push(this);

        const key = `${this.type}-${this.name.toLowerCase()}`;
        this.becca.attributeIndex[key] ??= new Set();
        this.becca.attributeIndex[key].add(this);

        const targetNote = this.type === "relation" ? this.becca.allNotes[this.value] : undefined;

        if (targetNote) {
            targetNote.allTargetRelations.push(this);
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
        return this.becca.allNotes[this.noteId];
    }

    get targetNote() {
        if (this.type === "relation") {
            return this.becca.notes[this.value];
        }
    }

    getNote() {
        const note = this.becca.allNotes[this.noteId];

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
        return !(this.attributeId in this.becca.allAttributes);
    }

    /**
     * An attribute belongs to the note that holds it. A relation to a note that is being deleted or
     * restored goes and comes back with it, though its note can be one the user cannot write.
     */
    protected override getWriteAccessNoteId(action: "save" | "delete") {
        const target = this.type === "relation" ? this.becca.allNotes[this.value] : undefined;
        if (action === "delete" ? target?.isBeingDeleted : target?.isBeingRestored) {
            return null;
        }
        return this.noteId;
    }

    /**
     * Labels that publish a note, or make it the place where Trilium puts what its owner creates,
     * take more than write access to the note, as sharing it does.
     */
    protected override ensureWritable(action: "save" | "delete") {
        super.ensureWritable(action);
        const noteId = this.getWriteAccessNoteId(action);
        if (!noteId || this.becca.allNotes[noteId]?.isBeingDeleted || !this.becca.getView()
                || this.becca.allNotes[noteId]?.ownerId === getUserId()) {
            return;
        }

        const before = this.attributeId ? readStoredRow(this.attributeId) : null;
        const isUnchanged = action === "save" && !!before && !before.isDeleted && before.type === this.type && before.name === this.name
            && before.value === this.value && !!before.isInheritable === this.isInheritable;
        if (!isUnchanged && [ this.name, before?.name ].some((name) => name && isOwnerOnlyAttribute(name))) {
            throw new ForbiddenError(`Only the owner of note '${noteId}' and admins can change its attribute '${this.name}'.`);
        }
    }

    /**
     * Saves the row, and in the same transaction records a removal that switches reminders on.
     * The reminder service gets the stored row and the new one.
     *
     * @throws for a label of the reminder service, unless `opts.writer` is {@link REMINDER_WRITE}.
     */
    override save(opts: SavingOpts = {}): this {
        const before = this.attributeId ? readStoredRow(this.attributeId) : null;
        const isServiceLabel = isReminderServiceLabel(this.name ?? "")
            || (!!before && isReminderServiceLabel(before.name));
        if (isServiceLabel && opts.writer !== REMINDER_WRITE) {
            throw new Error(`Cannot save the label '${this.name}' of note '${this.noteId}': `
                + "only the reminder code writes it.");
        }

        getSql().transactional(() => {
            super.save(opts);
            const after = this.getPojo();
            reminderHooks.recordRemoval({
                before, after, removedAt: this.getUtcDateChanged(), deleteId: null
            });
            reminderHooks.takeAttributeWrite(before, after);
        });
        return this;
    }

    /**
     * Deletes the row, and in its transaction records a removal that switches reminders on. The
     * reminder service gets the stored row.
     */
    override markAsDeleted(deleteId: string | null = null) {
        // A record on a note that is being deleted would outlive the note.
        if (this.becca.allNotes[this.noteId]?.isBeingDeleted) {
            super.markAsDeleted(deleteId);
            return;
        }

        const before = readStoredRow(this.attributeId);
        getSql().transactional(() => {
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
        if (this.becca.allNotes[this.noteId]?.isVirtual) {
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

        this.becca.allAttributes[this.attributeId] = this;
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

/** Also covers a `child:` attribute, which every new child note gets as its own. */
function isOwnerOnlyAttribute(name: string) {
    const copiedName = name.replace(/^(child:)+/, "");
    return /^share[A-Z]/.test(copiedName) || OWNER_ONLY_ATTRIBUTES.has(copiedName.toLowerCase());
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
