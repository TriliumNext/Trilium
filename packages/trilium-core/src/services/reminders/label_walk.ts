/**
 * @module
 *
 * The attributes that reach a note, read through `walkAttributes()` of commons over Becca, each
 * with the date since which a way carries it to the note (design 6.1). A way is a chain of steps
 * from the note to the owner of the attribute: to a parent through a branch, or to a template
 * through a `template` or `inherit` relation. The date of a way is the latest date among its
 * rows, the attribute included, and of several ways the earliest counts: the one that carried the
 * attribute first.
 */

import {
    createWalkPass,
    isTemplateMarker,
    isTemplateRelation,
    walkAttributes,
    type WalkNote,
    type WalkPass
} from "@triliumnext/commons/src/lib/reminders/label_order.js";

import becca from "../../becca/becca.js";
import type BAttribute from "../../becca/entities/battribute.js";
import type BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import dateUtils from "../utils/date.js";

/** An attribute that reaches a note, and since when a way carries it there. */
export interface ReachingAttribute {
    attribute: BAttribute;
    /** In milliseconds. A date that cannot be read counts as `Infinity`. */
    sinceMs: number;
}

/** The carried dates of the attributes that reach a note, by attribute ID. */
type AttributeDates = Map<string, ReachingAttribute>;

/**
 * The rows of one side of a write by their IDs, `null` for a row that this side does not have. A
 * pass reads them in place of Becca's rows of those IDs.
 */
export interface ReplacedRows {
    attributes: ReadonlyMap<string, BAttribute | null>;
    branches: ReadonlyMap<string, BBranch | null>;
}

/** What one reading keeps, so that each note is walked and dated once. */
export interface LabelWalkPass {
    walk: WalkPass<BAttribute>;
    notes: Map<string, WalkNote<BAttribute>>;
    /** The dates of each note that a computation finished. */
    dates: Map<string, AttributeDates>;
    /** What each callback read for all notes, by its `shared` (`class_behavior.ts`). */
    shared: Map<object, ReadonlySet<string>>;
    replaced: ReplacedRows | null;
}

/** The state of a note while its dates are computed. */
interface DatedNote {
    note: BNote;
    /** What reaches it through its own attributes and its parents, which define its templates. */
    passed: AttributeDates;
    /** What reaches it by any way. */
    all: AttributeDates;
    /** The notes that it takes as template, with the date of the relation that carries each. */
    templates: Map<string, number>;
}

/** A step from a note to a parent that the walk reads. */
interface ParentStep {
    branchId: string;
    branchMs: number;
    parent: BNote;
}

/** @param replaced the rows of one side of a write, to read the tree as it was or as it will be. */
export function createLabelWalkPass(replaced: ReplacedRows | null = null): LabelWalkPass {
    return {
        walk: createWalkPass(), notes: new Map(), dates: new Map(), shared: new Map(), replaced
    };
}

/**
 * The attributes that reach a note in the order of design 5.1, each with its date, or `null`
 * when the note is not in Becca or the walk does not read it (a group of templates past its
 * limits).
 */
export function walkNoteAttributes(
    noteId: string,
    pass: LabelWalkPass = createLabelWalkPass()
): ReachingAttribute[] | null {
    const note = becca.notes[noteId];
    const list = note ? walkAttributes(toWalkNote(note, pass), pass.walk) : null;
    if (!note || !list) {
        return null;
    }

    computeDates(note, pass);
    const dates = getComputed(pass.dates, noteId);
    return list.map((attribute) => ({
        attribute,
        sinceMs: getComputed(dates, attribute.attributeId).sinceMs
    }));
}

/** The branches to the children of a note, in no order, as the pass reads them. */
export function getChildBranches(noteId: string, { replaced }: LabelWalkPass): BBranch[] {
    // Becca has no branch for a child while a sync writes the rows of both.
    const branches = (becca.notes[noteId]?.getChildBranches() ?? []).filter((branch) => branch);
    return replaced
        ? replaceRows(branches, replaced.branches, "branchId",
            (branch) => branch.parentNoteId === noteId)
        : branches;
}

/**
 * The notes that the walk can read for some notes: the notes themselves, their parents and the
 * targets of their `template` and `inherit` relations, upward to the root.
 *
 * @param pass gives the rows, those of Becca without it.
 */
export function collectWalkInputs(
    noteIds: Iterable<string>, pass: Pick<LabelWalkPass, "replaced"> = { replaced: null }
): Set<string> {
    const inputs = new Set<string>();
    const pending = [ ...noteIds ];
    for (let noteId = pending.pop(); noteId !== undefined; noteId = pending.pop()) {
        if (inputs.has(noteId)) {
            continue;
        }
        inputs.add(noteId);
        const note = becca.notes[noteId];
        if (!note) {
            continue;
        }
        for (const { parent } of getParentSteps(note, pass)) {
            pending.push(parent.noteId);
        }
        for (const relation of getOwnedAttributes(note, pass)) {
            if (isTemplateRelation(relation) && becca.notes[relation.value]) {
                pending.push(relation.value);
            }
        }
    }
    return inputs;
}

/** The notes of each cyclic group that the walk of a pass met, read or not, each group once. */
export function listWalkGroups(pass: LabelWalkPass): string[][] {
    const groups = new Map<string, string[]>();
    for (const group of pass.walk.groups.values()) {
        if (group) {
            const members = group.notes.map(({ note }) => note.noteId);
            groups.set(members.join(" "), members);
        }
    }
    return [ ...groups.values() ];
}

/** Whether the walk of a pass met the note on no cyclic group. */
export function isOnNoGroup(pass: LabelWalkPass, noteId: string) {
    return pass.walk.groups.get(noteId) === null;
}

/** The milliseconds of a date as Becca stores it, `Infinity` for one that cannot be read. */
export function readDateMs(row: { utcDateModified?: string | null }): number {
    const text = row.utcDateModified;
    if (!text) {
        return Infinity;
    }
    const ms = dateUtils.parseFixedUtcDateTime(text, " ") ?? Date.parse(text.replace(" ", "T"));
    return Number.isNaN(ms) ? Infinity : ms;
}

/**
 * Dates every note that `start` reaches through parents and templates, by offering each date
 * along the ways until no date gets earlier. A note whose dates a former computation finished is
 * a fixed source: everything that it reaches was dated with it.
 */
function computeDates(start: BNote, pass: LabelWalkPass) {
    if (pass.dates.has(start.noteId)) {
        return;
    }

    const { notes, allOf } = collectNotes(start, pass);
    const queue: [ DatedNote, ReachingAttribute ][] = [];
    const children = new Map<string, { child: DatedNote; branchMs: number }[]>();
    const takers = new Map<string, DatedNote[]>();

    const offerAll = (target: DatedNote, attribute: BAttribute, sinceMs: number) => {
        const known = target.all.get(attribute.attributeId);
        if (!known || sinceMs < known.sinceMs) {
            const entry = { attribute, sinceMs };
            target.all.set(attribute.attributeId, entry);
            queue.push([ target, entry ]);
        }
    };
    const offerTemplate = (
        taker: DatedNote, templateId: string, templateAll: AttributeDates, relationMs: number
    ) => {
        const known = taker.templates.get(templateId);
        if (known !== undefined && known <= relationMs) {
            return;
        }
        taker.templates.set(templateId, relationMs);
        if (known === undefined) {
            takers.set(templateId, [ ...takers.get(templateId) ?? [], taker ]);
        }
        for (const { attribute, sinceMs } of templateAll.values()) {
            if (!isTemplateMarker(attribute)) {
                offerAll(taker, attribute, Math.max(relationMs, sinceMs));
            }
        }
    };
    const offerPassed = (target: DatedNote, attribute: BAttribute, sinceMs: number) => {
        const known = target.passed.get(attribute.attributeId);
        if (known && known.sinceMs <= sinceMs) {
            return;
        }
        target.passed.set(attribute.attributeId, { attribute, sinceMs });
        offerAll(target, attribute, sinceMs);
        // A relation that a dated parent passes down points to a note that was dated with it.
        const templateAll = isTemplateRelation(attribute)
            ? allOf.get(attribute.value) ?? pass.dates.get(attribute.value)
            : undefined;
        if (templateAll) {
            offerTemplate(target, attribute.value, templateAll, sinceMs);
        }
    };

    for (const dated of notes.values()) {
        for (const { branchMs, parent } of getParentSteps(dated.note, pass)) {
            const parentDated = notes.get(parent.noteId);
            if (parentDated) {
                children.set(parent.noteId, [
                    ...children.get(parent.noteId) ?? [], { child: dated, branchMs }
                ]);
                continue;
            }
            for (const { attribute, sinceMs } of getComputed(allOf, parent.noteId).values()) {
                if (attribute.isInheritable) {
                    offerPassed(dated, attribute, Math.max(branchMs, sinceMs));
                }
            }
        }
    }
    for (const dated of notes.values()) {
        for (const attribute of getOwnedAttributes(dated.note, pass)) {
            offerPassed(dated, attribute, readDateMs(attribute));
        }
    }

    for (let head = 0; head < queue.length; head++) {
        const [ source, entry ] = queue[head];
        if (source.all.get(entry.attribute.attributeId) !== entry) {
            continue;
        }
        const { attribute, sinceMs } = entry;
        if (attribute.isInheritable) {
            for (const { child, branchMs } of children.get(source.note.noteId) ?? []) {
                offerPassed(child, attribute, Math.max(branchMs, sinceMs));
            }
        }
        if (!isTemplateMarker(attribute)) {
            for (const taker of takers.get(source.note.noteId) ?? []) {
                const relationMs = getComputed(taker.templates, source.note.noteId);
                offerAll(taker, attribute, Math.max(relationMs, sinceMs));
            }
        }
    }

    for (const [ noteId, dated ] of notes) {
        pass.dates.set(noteId, dated.all);
    }
}

/**
 * The notes that `start` reaches through its parents and the targets of its own `template` and
 * `inherit` relations, up to the notes whose dates are known: every way of the walk runs along
 * these steps. `allOf` holds the dates of both kinds, the ones being computed as they grow.
 */
function collectNotes(start: BNote, pass: LabelWalkPass) {
    const notes = new Map<string, DatedNote>();
    const allOf = new Map<string, AttributeDates>();
    const pending = [ start ];
    for (let note = pending.pop(); note; note = pending.pop()) {
        if (allOf.has(note.noteId)) {
            continue;
        }
        const known = pass.dates.get(note.noteId);
        if (known) {
            allOf.set(note.noteId, known);
            continue;
        }

        const dated: DatedNote = {
            note, passed: new Map(), all: new Map(), templates: new Map()
        };
        notes.set(note.noteId, dated);
        allOf.set(note.noteId, dated.all);
        for (const { parent } of getParentSteps(note, pass)) {
            pending.push(parent);
        }
        for (const relation of getOwnedAttributes(note, pass)) {
            const template = isTemplateRelation(relation) ? becca.notes[relation.value] : null;
            if (template) {
                pending.push(template);
            }
        }
    }
    return { notes, allOf };
}

/** The attributes that a note owns, as the pass reads them. */
function getOwnedAttributes(note: BNote, { replaced }: Pick<LabelWalkPass, "replaced">) {
    const attributes = note.getOwnedAttributes();
    return replaced
        ? replaceRows(attributes, replaced.attributes, "attributeId",
            (attribute) => attribute.noteId === note.noteId)
        : attributes;
}

/** The branches to the parents of a note, as the pass reads them. */
export function getParentBranches(note: BNote, { replaced }: Pick<LabelWalkPass, "replaced">) {
    const branches = note.getParentBranches();
    return replaced
        ? replaceRows(branches, replaced.branches, "branchId",
            (branch) => branch.noteId === note.noteId)
        : branches;
}

/** `rows` without those that `replaced` names, and with its rows that `isIncluded` accepts. */
function replaceRows<K extends string, T extends Partial<Record<K, string>>>(
    rows: T[], replaced: ReadonlyMap<string | undefined, T | null>, idField: K,
    isIncluded: (row: T) => boolean
): T[] {
    const kept = rows.filter((row) => !replaced.has(row[idField]));
    for (const row of replaced.values()) {
        if (row && isIncluded(row)) {
            kept.push(row);
        }
    }
    return kept;
}

/**
 * The steps to the parents that the walk reads: none above the root and the hidden root, none to
 * a search note, and none through a branch that is not saved yet.
 */
function getParentSteps(note: BNote, pass: Pick<LabelWalkPass, "replaced">): ParentStep[] {
    if (note.noteId === "root" || note.noteId === "_hidden") {
        return [];
    }

    const steps: ParentStep[] = [];
    for (const branch of getParentBranches(note, pass)) {
        const { branchId, parentNoteId } = branch;
        const parent = becca.notes[parentNoteId];
        if (branchId && parent && parent.type !== "search") {
            steps.push({ branchId, branchMs: readDateMs(branch), parent });
        }
    }
    return steps;
}

/** A note of Becca as the walk of commons reads it, kept for the pass. */
function toWalkNote(note: BNote, pass: LabelWalkPass): WalkNote<BAttribute> {
    const known = pass.notes.get(note.noteId);
    if (known) {
        return known;
    }

    const walkNote: WalkNote<BAttribute> = {
        noteId: note.noteId,
        getOwnedAttributes: () => getOwnedAttributes(note, pass),
        getParents: () => getParentSteps(note, pass).map(({ branchId, parent }) =>
            ({ branchId, note: toWalkNote(parent, pass) })),
        getTarget: (noteId) => {
            const target = becca.notes[noteId];
            return target ? toWalkNote(target, pass) : null;
        }
    };
    pass.notes.set(note.noteId, walkNote);
    return walkNote;
}

/** A value that the computation put in the map before it is read. */
function getComputed<V>(map: Map<string, V>, key: string): V {
    const value = map.get(key);
    /* v8 ignore next 3 -- the dates follow the steps of the walk, so the entry exists */
    if (value === undefined) {
        throw new Error(`The walk of reminders found no entry ${key}.`);
    }
    return value;
}
