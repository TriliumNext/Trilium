import {
    type AttributeRow, BUILTIN_ATTRIBUTES, isReminderServiceLabel
} from "@triliumnext/commons";

import searchService from "./search/services/search.js";
import becca from "../becca/becca.js";
import BAttribute from "../becca/entities/battribute.js";
import type BNote from "../becca/entities/bnote.js";
import attribute_formatter from "./attribute_formatter.js";
import { isTrustedByCurrentUser } from "./script_trust.js";
import userService from "./user_service.js";

const ATTRIBUTE_TYPES = new Set(["label", "relation"]);

function getNotesWithLabel(name: string, value?: string): BNote[] {
    const query = attribute_formatter.formatAttrForSearch({ type: "label", name, value }, value !== undefined);
    return searchService.searchNotes(query, {
        includeArchivedNotes: true,
        ignoreHoistedNote: true
    });
}

/**
 * The notes with the label that can take effect in the client of the current user, such as an
 * `#appCss` note: those that nobody but the user and admins can edit.
 */
function getTrustedNotesWithLabel(name: string, value?: string): BNote[] {
    return getNotesWithLabel(name, value).filter((note) => isTrustedByCurrentUser(note.noteId));
}

// TODO: should be in search service
function getNoteWithLabel(name: string, value?: string): BNote | null {
    // optimized version (~20 times faster) without using normal search, useful for e.g., finding date notes
    const attrs = becca.findAttributes("label", name);

    if (value === undefined) {
        return attrs[0]?.getNote();
    }

    value = value?.toLowerCase();

    for (const attr of attrs) {
        if (attr.value.toLowerCase() === value) {
            return attr.getNote();
        }
    }

    return null;
}

/**
 * The note that the acting user labeled for a purpose, such as `#inbox`. Notes of other users are left
 * out, which the user can see when they are shared or as an admin.
 */
function getOwnNoteWithLabel(name: string): BNote | null {
    for (const label of becca.findAttributes("label", name)) {
        const note = label.getNote();
        if (userService.isOwnedByActingUser(note.ownerId)) {
            return note;
        }
    }

    return null;
}

function createLabel(noteId: string, name: string, value: string = "") {
    return createAttribute({
        noteId,
        type: "label",
        name,
        value
    });
}

function createRelation(noteId: string, name: string, targetNoteId: string) {
    return createAttribute({
        noteId,
        type: "relation",
        name,
        value: targetNoteId
    });
}

function createAttribute(attribute: AttributeRow) {
    return new BAttribute(attribute).save();
}

/** The attribute names to suggest, from the notes that the user can see and the built-in ones. */
function getAttributeNames(type: string, nameLike: string) {
    const searchedName = nameLike.toLowerCase();
    const names = new Set<string>();
    for (const attribute of becca.findAttributesWithPrefix(type, "")) {
        // The attributes of the help pages are virtual.
        if (!attribute.isVirtual && attribute.name.toLowerCase().includes(searchedName)) {
            names.add(attribute.name);
        }
    }

    return completeAttributeNames([ ...names ], type, nameLike);
}

/** The values to suggest for a label, sorted, from the notes that the user can see. */
function getLabelValues(name: string) {
    const values = new Set<string>();
    for (const label of becca.findAttributes("label", name)) {
        if (!label.isVirtual && label.value) {
            values.add(label.value);
        }
    }

    return [ ...values ].sort();
}

/**
 * Adds to `names`, the attribute names of `type` matching `nameLike` found in notes, the built-in
 * ones that match, leaves out the names of the links Trilium keeps itself, and lists the names
 * starting with `nameLike` first.
 */
function completeAttributeNames(foundNames: string[], type: string, nameLike: string) {
    nameLike = nameLike.toLowerCase();
    let names = [ ...foundNames ];

    for (const attr of BUILTIN_ATTRIBUTES) {
        if (attr.type === type && attr.name.toLowerCase().includes(nameLike) && !names.includes(attr.name)) {
            names.push(attr.name);
        }
    }

    const linkNames = [
        "internalLink", "imageLink", "includeNoteLink", "relationMapLink", "internalBookmark"
    ];
    names = names.filter((name) => !linkNames.includes(name) && !isReminderServiceLabel(name));

    names.sort((a, b) => {
        const aPrefix = a.toLowerCase().startsWith(nameLike);
        const bPrefix = b.toLowerCase().startsWith(nameLike);

        if (aPrefix !== bPrefix) {
            return aPrefix ? -1 : 1;
        }

        return a < b ? -1 : 1;
    });

    return names;
}

function isAttributeType(type: string): boolean {
    return ATTRIBUTE_TYPES.has(type);
}

/** Whether the attribute runs code, directly or through `copyChildAttributes()` on the notes created under its owner. */
function isAttributeDangerous(type: string, name: string): boolean {
    const effectiveName = name.trim().toLowerCase().replace(/^(child:)+/, "");
    return BUILTIN_ATTRIBUTES.some((attr) => attr.type === type && attr.name.toLowerCase() === effectiveName && attr.isDangerous);
}

export default {
    getNotesWithLabel,
    getTrustedNotesWithLabel,
    getNoteWithLabel,
    getOwnNoteWithLabel,
    createLabel,
    createRelation,
    createAttribute,
    getAttributeNames,
    completeAttributeNames,
    getLabelValues,
    isAttributeType,
    isAttributeDangerous
};
