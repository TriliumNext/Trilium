"use strict";

import { canOnlyAdminsEdit } from "../../../services/script_trust.js";
import AbstractShacaEntity from "./abstract_shaca_entity.js";
import type { SAttributeRow } from "./rows.js";
import type SNote from "./snote.js";

class SAttribute extends AbstractShacaEntity {
    attributeId: string;
    private noteId: string;
    type: string;
    name: string;
    private position: number;
    value: string;
    isInheritable: boolean;
    private utcDateModified: string;

    constructor([attributeId, noteId, type, name, value, isInheritable, position, utcDateModified]: SAttributeRow) {
        super();

        this.attributeId = attributeId;
        this.noteId = noteId;
        this.type = type;
        this.name = name;
        this.position = position;
        this.value = value;
        this.isInheritable = !!isInheritable;
        this.utcDateModified = utcDateModified ?? "";

        this.shaca.notes[this.noteId].addOwnedAttribute(this);

        const targetNote = this.targetNote;

        if (targetNote) {
            targetNote.targetRelations.push(this);
        }

        if (this.type === "relation" && this.name === "imageLink") {
            const linkedChildNote = this.note.getChildNotes().find((childNote) => childNote.noteId === this.value);

            if (linkedChildNote) {
                const branch = this.shaca.getBranchFromChildAndParent(linkedChildNote.noteId, this.noteId);

                branch.isHidden = true;
            }
        }

        if (this.type === "label" && this.name === "shareAlias") {
            this.claimAlias(this.value.trim());
        }

        // The landing page and the index stand for the whole instance, so members do not set them.
        if (this.type === "label" && this.name === "shareRoot" && canOnlyAdminsEdit(this.noteId)) {
            this.shaca.shareRootNote = this.note;
        }

        if (this.type === "label" && this.name === "shareIndex" && canOnlyAdminsEdit(this.noteId)) {
            this.shaca.shareIndexEnabled = true;
        }
    }

    /**
     * Takes `alias` for the note, unless it is the ID of a shared note or a label that goes first
     * has it: one of a note that only admins can edit, then the oldest one.
     */
    private claimAlias(alias: string) {
        if (!alias || Object.hasOwn(this.shaca.notes, alias)) {
            return;
        }

        const holder = this.shaca.aliasLabels[alias];
        if (!holder || this.goesBefore(holder)) {
            this.shaca.aliasLabels[alias] = this;
            this.shaca.aliasToNote[alias] = this.note;
        }
    }

    private goesBefore(other: SAttribute) {
        const isTrusted = canOnlyAdminsEdit(this.noteId);
        if (isTrusted !== canOnlyAdminsEdit(other.noteId)) {
            return isTrusted;
        }
        return this.utcDateModified === other.utcDateModified
            ? this.attributeId < other.attributeId
            : this.utcDateModified < other.utcDateModified;
    }

    get isAffectingSubtree() {
        return this.isInheritable || (this.type === "relation" && ["template", "inherit"].includes(this.name));
    }

    get targetNoteId() {
        // alias
        return this.type === "relation" ? this.value : undefined;
    }

    isAutoLink() {
        return this.type === "relation" && ["internalLink", "imageLink", "relationMapLink", "includeNoteLink"].includes(this.name);
    }

    get note(): SNote {
        return this.shaca.notes[this.noteId];
    }

    get targetNote(): SNote | null | undefined {
        if (this.type === "relation") {
            return this.shaca.notes[this.value];
        }
    }

    getNote(): SNote | null {
        return this.shaca.getNote(this.noteId);
    }

    getTargetNote(): SNote | null {
        if (this.type !== "relation") {
            throw new Error(`Attribute '${this.attributeId}' is not relation`);
        }

        if (!this.value) {
            return null;
        }

        return this.shaca.getNote(this.value);
    }

    getPojo() {
        return {
            attributeId: this.attributeId,
            noteId: this.noteId,
            type: this.type,
            name: this.name,
            position: this.position,
            value: this.value,
            isInheritable: this.isInheritable
        };
    }
}

export default SAttribute;
