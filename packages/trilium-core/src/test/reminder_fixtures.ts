/**
 * @module
 *
 * Becca entities for the specs of reminders, built in memory with the dates that a spec gives,
 * under a root note so that no note is hidden completely. No row is written to the database.
 */
import type { NoteType } from "@triliumnext/commons";

import becca from "../becca/becca.js";
import BAttribute from "../becca/entities/battribute.js";
import BBranch from "../becca/entities/bbranch.js";
import BNote from "../becca/entities/bnote.js";

interface AttributeOptions {
    isInheritable?: boolean;
    position?: number;
    attributeId?: string;
}

let attributeCount = 0;

/** Empties Becca and adds the root note. */
export function resetTree() {
    becca.reset();
    attributeCount = 0;
    makeNote("root", { parents: [] });
}

/** A note under the given parents, under the root by default, with branches dated `dateMs`. */
export function makeNote(
    noteId: string,
    { type = "text", parents = [ "root" ], dateMs = 0 }:
        { type?: NoteType; parents?: string[]; dateMs?: number } = {}
) {
    const note = new BNote({
        noteId, title: noteId, type, mime: "text/html", isProtected: false, blobId: ""
    });
    for (const parentNoteId of parents) {
        makeBranch(noteId, parentNoteId, dateMs);
    }
    return note;
}

export function makeBranch(noteId: string, parentNoteId: string, dateMs: number) {
    return new BBranch({
        branchId: `${parentNoteId}_${noteId}`, noteId, parentNoteId, notePosition: 0,
        prefix: null, isExpanded: false, utcDateModified: toUtcDate(dateMs)
    });
}

export function makeLabel(
    noteId: string, name: string, value: string, dateMs: number, options: AttributeOptions = {}
) {
    return makeAttribute(noteId, "label", name, value, dateMs, options);
}

export function makeRelation(
    noteId: string, name: string, targetNoteId: string, dateMs: number,
    options: AttributeOptions = {}
) {
    return makeAttribute(noteId, "relation", name, targetNoteId, dateMs, options);
}

/** A date as Becca stores it: `YYYY-MM-DD HH:mm:ss.SSSZ`. */
export function toUtcDate(ms: number) {
    return new Date(ms).toISOString().replace("T", " ");
}

function makeAttribute(
    noteId: string, type: "label" | "relation", name: string, value: string, dateMs: number,
    { isInheritable = false, position, attributeId }: AttributeOptions
) {
    attributeCount++;
    return new BAttribute({
        attributeId: attributeId ?? `fixture${String(attributeCount).padStart(5, "0")}`,
        noteId, type, name, value, position: position ?? attributeCount, isInheritable,
        utcDateModified: toUtcDate(dateMs)
    });
}
