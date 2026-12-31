/**
 * @module
 *
 * The candidates of the reminder service (design 7.2): one entry per reminder with a due time
 * ahead, in a queue by next wake, and the notes whose reminders a change marks for reading again.
 * A note's reminders reach as its labels do: through its children for an inheritable label, a
 * branch or a `template` relation, and to the notes that take it as template for every label.
 */

import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import { REMINDER_CLASSES } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { isTemplateRelation } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import type BNote from "../../becca/entities/bnote.js";
import { NOTIFY_CALLBACKS } from "./class_behavior.js";
import { isLiveCard } from "./decide.js";
import { collectWalkInputs } from "./label_walk.js";

/** A reminder with a due time ahead, by its notification ID. */
export interface Candidate {
    notificationId: string;
    noteId: string;
    nextWakeMs: number;
}

/** A row as an entity event or sync carries it. */
export interface MarkedRow {
    noteId?: string;
    /** The parent of a branch, and the note whose children a changed order is about. */
    parentNoteId?: string;
    type?: string;
    name?: string;
    isInheritable?: boolean | number;
}

/** The newest generation of an ID of the producer whose tag is a card's. */
export interface CardEntry {
    id: string;
    notificationId: string;
    noteId: string;
    key: string;
    /** Whether the card waits for an answer, unlike the entry that takes its place. */
    isLive: boolean;
}

/** The note of a row, whether its labels pass on to the children, and whether it is a branch. */
export interface MarkRoot {
    noteId: string;
    passes: boolean;
    isBranch: boolean;
}

/** A note that takes the labels of another through a `template` or `inherit` relation. */
export interface Taker {
    owner: BNote;
    isInheritable: boolean;
}

/** The takers of a note. */
export type TakersOf = (note: BNote) => Taker[];

/**
 * Notes in a binary heap by time, each once at its place, which moves when its time changes. No
 * operation leaves an old place behind, so each costs at most the log of the size.
 */
export class IndexedWakeQueue {

    private readonly heap: { id: string; timeMs: number }[] = [];
    private readonly places = new Map<string, number>();

    get size() {
        return this.heap.length;
    }

    /** The time of a note, or `null` when it is not queued. */
    get(id: string): number | null {
        const place = this.places.get(id);
        return place === undefined ? null : this.heap[place].timeMs;
    }

    /** Adds a note at its time, or moves it there. */
    set(id: string, timeMs: number) {
        const place = this.places.get(id);
        if (place === undefined) {
            this.heap.push({ id, timeMs });
            this.places.set(id, this.heap.length - 1);
            this.siftUp(this.heap.length - 1);
            return;
        }
        const old = this.heap[place].timeMs;
        this.heap[place].timeMs = timeMs;
        if (timeMs < old) {
            this.siftUp(place);
        } else {
            this.siftDown(place);
        }
    }

    delete(id: string) {
        const place = this.places.get(id);
        if (place === undefined) {
            return;
        }
        const last = this.heap.length - 1;
        this.swap(place, last);
        this.heap.pop();
        this.places.delete(id);
        if (place < this.heap.length) {
            this.siftDown(place);
            this.siftUp(place);
        }
    }

    /** The note with the earliest time, or `null`. */
    peek(): { id: string; timeMs: number } | null {
        const head = this.heap[0];
        return head ? { id: head.id, timeMs: head.timeMs } : null;
    }

    clear() {
        this.heap.length = 0;
        this.places.clear();
    }

    private siftUp(start: number) {
        for (let index = start; index > 0;) {
            const parent = (index - 1) >> 1;
            if (this.heap[parent].timeMs <= this.heap[index].timeMs) {
                return;
            }
            this.swap(parent, index);
            index = parent;
        }
    }

    private siftDown(start: number) {
        const { heap } = this;
        for (let index = start; ;) {
            const left = 2 * index + 1;
            const right = left + 1;
            let smallest = index;
            if (left < heap.length && heap[left].timeMs < heap[smallest].timeMs) {
                smallest = left;
            }
            if (right < heap.length && heap[right].timeMs < heap[smallest].timeMs) {
                smallest = right;
            }
            if (smallest === index) {
                return;
            }
            this.swap(smallest, index);
            index = smallest;
        }
    }

    private swap(a: number, b: number) {
        const { heap, places } = this;
        [ heap[a], heap[b] ] = [ heap[b], heap[a] ];
        places.set(heap[a].id, a);
        places.set(heap[b].id, b);
    }

}

/** Entries in a queue by next wake. Moved entries leave stale places, which are skipped. */
export class WakeQueue {

    private readonly entries = new Map<string, Candidate>();
    private heap: Candidate[] = [];

    get size() {
        return this.entries.size;
    }

    /** Adds an entry, or moves it to its new next wake. */
    set(candidate: Candidate) {
        this.delete(candidate.notificationId);
        this.entries.set(candidate.notificationId, candidate);
        this.push(candidate);
    }

    /** Removes an entry, and returns it, or `null` when it was not queued. */
    delete(notificationId: string): Candidate | null {
        const known = this.get(notificationId);
        this.entries.delete(notificationId);
        return known;
    }

    get(notificationId: string) {
        return this.entries.get(notificationId) ?? null;
    }

    getAll(): Candidate[] {
        return [ ...this.entries.values() ];
    }

    /** The candidate with the earliest next wake, or `null`. */
    peek(): Candidate | null {
        while (this.heap.length > 0 && !this.isCurrent(this.heap[0])) {
            this.pop();
        }
        return this.heap[0] ?? null;
    }

    /** Takes up to `count` candidates, the earliest next wake first. */
    take(count: number): Candidate[] {
        const taken: Candidate[] = [];
        for (let head = this.peek(); head && taken.length < count; head = this.peek()) {
            this.delete(head.notificationId);
            taken.push(head);
        }
        return taken;
    }

    /** Takes the candidates whose next wake has come, the earliest first. */
    takeDue(nowMs: number): Candidate[] {
        const due: Candidate[] = [];
        for (let head = this.peek(); head && head.nextWakeMs <= nowMs; head = this.peek()) {
            this.delete(head.notificationId);
            due.push(head);
        }
        return due;
    }

    clear() {
        this.entries.clear();
        this.heap = [];
    }

    private isCurrent(candidate: Candidate) {
        return this.entries.get(candidate.notificationId) === candidate;
    }

    private push(candidate: Candidate) {
        // Moved and deleted entries leave places behind; a heap of mostly those is built again.
        if (this.heap.length > 2 * this.entries.size + 16) {
            this.heap = [];
            for (const entry of this.entries.values()) {
                if (entry !== candidate) {
                    this.siftUp(entry);
                }
            }
        }
        this.siftUp(candidate);
    }

    private siftUp(candidate: Candidate) {
        const heap = this.heap;
        heap.push(candidate);
        for (let index = heap.length - 1; index > 0;) {
            const parent = (index - 1) >> 1;
            if (heap[parent].nextWakeMs <= heap[index].nextWakeMs) {
                break;
            }
            [ heap[parent], heap[index] ] = [ heap[index], heap[parent] ];
            index = parent;
        }
    }

    private pop() {
        const heap = this.heap;
        const last = heap.pop() as Candidate;
        if (heap.length === 0) {
            return;
        }
        heap[0] = last;
        for (let index = 0; ;) {
            const left = 2 * index + 1;
            const right = left + 1;
            let smallest = index;
            if (left < heap.length && heap[left].nextWakeMs < heap[smallest].nextWakeMs) {
                smallest = left;
            }
            if (right < heap.length && heap[right].nextWakeMs < heap[smallest].nextWakeMs) {
                smallest = right;
            }
            if (smallest === index) {
                return;
            }
            [ heap[smallest], heap[index] ] = [ heap[index], heap[smallest] ];
            index = smallest;
        }
    }

}

/**
 * The candidates in a queue by next wake, and the candidates of each note. The queue keeps at
 * most `limit` candidates (design 7.2): every candidate whose next wake comes before the
 * horizon, and none at or after it. The next read of every note offers those again.
 */
export class CandidateQueue extends WakeQueue {

    private readonly byNote = new Map<string, Map<string, Candidate>>();
    private horizonMs = Infinity;
    /** The horizon that the read of every note sets at its end, `null` outside such a read. */
    private readHorizonMs: number | null = null;

    constructor(private readonly limit = Infinity) {
        super();
    }

    /** The time from which candidates are dropped, `Infinity` while none were dropped. */
    getHorizonMs() {
        return this.horizonMs;
    }

    /** A read of every note starts: what it offers sets the horizon at its end. */
    beginRead() {
        this.readHorizonMs = Infinity;
    }

    /** A read of every note ended: every note offered its candidates under the new horizon. */
    endRead() {
        if (this.readHorizonMs !== null) {
            this.horizonMs = this.readHorizonMs;
            this.readHorizonMs = null;
        }
    }

    /** Adds a candidate, or moves it; a candidate at or after the horizon is dropped. */
    override set(candidate: Candidate) {
        if (candidate.nextWakeMs >= (this.readHorizonMs ?? this.horizonMs)) {
            this.delete(candidate.notificationId);
            return;
        }
        super.set(candidate);
        let ofNote = this.byNote.get(candidate.noteId);
        if (!ofNote) {
            ofNote = new Map();
            this.byNote.set(candidate.noteId, ofNote);
        }
        ofNote.set(candidate.notificationId, candidate);
        if (this.size > this.limit) {
            this.trim();
        }
    }

    /**
     * Keeps the earliest three quarters of the limit and moves the horizons back to the first
     * wake that it drops. Candidates that share that wake are all dropped.
     */
    private trim() {
        const sorted = this.getAll().sort((a, b) => a.nextWakeMs - b.nextWakeMs);
        const horizonMs = sorted[Math.max(1, Math.floor(this.limit * 3 / 4))].nextWakeMs;
        for (const candidate of sorted) {
            if (candidate.nextWakeMs >= horizonMs) {
                this.delete(candidate.notificationId);
            }
        }
        this.horizonMs = Math.min(this.horizonMs, horizonMs);
        if (this.readHorizonMs !== null) {
            this.readHorizonMs = Math.min(this.readHorizonMs, horizonMs);
        }
    }

    override delete(notificationId: string) {
        const known = super.delete(notificationId);
        if (known) {
            const ofNote = this.byNote.get(known.noteId);
            ofNote?.delete(notificationId);
            if (ofNote?.size === 0) {
                this.byNote.delete(known.noteId);
            }
        }
        return known;
    }

    /** The candidates of a note. */
    getOfNote(noteId: string): Candidate[] {
        return [ ...this.byNote.get(noteId)?.values() ?? [] ];
    }

    override clear() {
        super.clear();
        this.byNote.clear();
        this.horizonMs = Infinity;
        this.readHorizonMs = null;
    }

}

/**
 * The notes to which the labels of some notes can pass, along the steps of the walk of the
 * definitions (design 5.1). One reach serves a whole collection: each note is reached once, and
 * passes on to its children once.
 */
export class LabelReach {

    readonly noteIds = new Set<string>();
    private readonly reached = new Set<string>();
    private readonly passing = new Set<string>();

    /** `takersOf` gives the takers of a note, by default from Becca's reverse relation links. */
    constructor(private readonly takersOf: TakersOf = getTargetTakers) {}

    /**
     * Adds a note and the notes that take its labels: the owners of `template` and `inherit`
     * relations to it, and, when `passes`, its children, which take an inheritable label or what an
     * inheritable relation brings.
     */
    add(note: BNote, passes: boolean) {
        const pending: [ BNote, boolean ][] = [ [ note, passes ] ];
        for (let item = pending.pop(); item; item = pending.pop()) {
            const [ current, passesOn ] = item;
            const isNew = !this.reached.has(current.noteId);
            const startsPassing = passesOn && !this.passing.has(current.noteId);
            if (!isNew && !startsPassing) {
                continue;
            }
            this.reached.add(current.noteId);
            this.noteIds.add(current.noteId);
            for (const { owner, isInheritable } of this.takersOf(current)) {
                pending.push([ owner, passesOn || isInheritable ]);
            }
            if (startsPassing) {
                this.passing.add(current.noteId);
                // The walk takes no step to a search parent (`getParentSteps()`).
                const children = current.type === "search" ? [] : current.children;
                for (const child of children) {
                    // The root and the hidden root take nothing from a parent.
                    if (child.noteId !== "root" && child.noteId !== "_hidden") {
                        pending.push([ child, true ]);
                    }
                }
            }
        }
    }

}

/**
 * Adds the notes whose reminders a change of a row can change: the owner of a label that the
 * service reads and the notes that take it as template, passing on to their children for an
 * inheritable label, a `template` or `inherit` relation and a branch; a note itself. `isReadRow`
 * names the rows that count.
 */
export function collectMarkedNotes(
    entityName: string,
    row: MarkedRow | null,
    isReadRow: (entityName: string, row: MarkedRow) => boolean,
    into: LabelReach
) {
    const root = row && isReadRow(entityName, row) ? readMarkRoot(entityName, row) : null;
    if (!root) {
        return;
    }
    const note = becca.notes[root.noteId];
    if (!note || entityName === "notes") {
        into.noteIds.add(root.noteId);
        return;
    }
    into.add(note, root.passes);
}

/**
 * The note of a row and whether its labels pass on to the children: those of a branch, of a
 * relation and of an inheritable label. `null` for a row without a note.
 */
export function readMarkRoot(entityName: string, row: MarkedRow | null): MarkRoot | null {
    const noteId = row?.noteId;
    if (!row || !noteId) {
        return null;
    }
    const isBranch = entityName === "branches";
    return { noteId, passes: isBranch || row.type === "relation" || !!row.isInheritable, isBranch };
}

/**
 * Adds every descendant of a note through every child, a saved search included, whose
 * visibility a branch of the note can change (`isHiddenCompletely()`).
 */
export function addVisibilityReach(note: BNote, into: Set<string>) {
    const visited = new Set([ note.noteId ]);
    const pending = [ note ];
    for (let current = pending.pop(); current; current = pending.pop()) {
        for (const child of current.children) {
            if (!visited.has(child.noteId)) {
                visited.add(child.noteId);
                into.add(child.noteId);
                pending.push(child);
            }
        }
    }
}

/**
 * The notes that can have reminders: those that the flag of a class reaches (design 7.2), with the
 * takers that `takersOf` gives.
 */
export function collectReminderNotes(takersOf?: TakersOf): Set<string> {
    return collectLabelNotes(REMINDER_CLASSES.map(({ name }) => name), takersOf);
}

/** The notes that the labels of some names reach, with the takers that `takersOf` gives. */
export function collectLabelNotes(names: readonly string[], takersOf?: TakersOf): Set<string> {
    const reach = new LabelReach(takersOf);
    for (const label of names.flatMap((name) => becca.findAttributes("label", name))) {
        collectMarkedNotes("attributes", label, () => true, reach);
    }
    return reach.noteIds;
}

/** Whether Becca has a label of a name. */
export function hasLabelNamed(name: string) {
    return (becca.attributeIndex[`label-${name.toLowerCase()}`]?.size ?? 0) > 0;
}

/**
 * The notes whose reminders a callback can hold back or let go by what it reads for every note:
 * those with reminders that a label of a callback reaches.
 */
export function collectPausableNotes(takersOf?: TakersOf): string[] {
    const reminderNotes = collectReminderNotes(takersOf);
    const labels = [ ...new Set(NOTIFY_CALLBACKS.flatMap((callback) => callback.labels)) ];
    return [ ...collectLabelNotes(labels, takersOf) ].filter((noteId) => reminderNotes.has(noteId));
}

/**
 * Makes a test for the shared rows, on which the reminders of every task depend: the definitions
 * of the task states, and the notes from which these take a label. Such a row is a label that a
 * callback declares in `shared`, or a `template` or `inherit` relation, on one of those notes, a
 * branch of one of them or below their parent, and the order of that parent's children.
 *
 * One test serves one write or one batch of a sync. It collects the notes at the first row whose
 * name counts, so a row that arrives before the branch or the relation that makes its note one of
 * them is no shared row yet, and the branch or the relation counts when it comes.
 *
 * @returns a function that gives the parent of the definitions for a shared row, else `null`.
 */
export function createSharedRowTest() {
    const sources = [ ...new Set(NOTIFY_CALLBACKS.map(({ shared }) => shared)) ]
        .map((shared) => ({ ...shared, inputs: null as Set<string> | null }));
    return (entityName: string, row: MarkedRow | null): string | null => {
        for (const source of row ? sources : []) {
            const { parentNoteId, labels } = source;
            const isNamed = entityName === "attributes" && (row?.type === "relation"
                ? row.name === "template" || row.name === "inherit"
                : labels.includes(row?.name ?? ""));
            const isBelow = entityName !== "attributes" && row?.parentNoteId === parentNoteId;
            if (isNamed || (entityName === "branches" && !isBelow)) {
                source.inputs ??= collectDefinitionInputs(parentNoteId);
            }
            if (isBelow || ((isNamed || entityName === "branches")
                && source.inputs?.has(row?.noteId ?? ""))) {
                return parentNoteId;
            }
        }
        return null;
    };
}

/**
 * The notes that the definitions below a note can take a label from: the definitions themselves,
 * and upward their parents and the targets of their relations, also a target that is not in
 * Becca, whose labels count once it arrives.
 */
function collectDefinitionInputs(parentNoteId: string) {
    const children = becca.notes[parentNoteId]?.getChildNotes() ?? [];
    const inputs = collectWalkInputs(children.map(({ noteId }) => noteId));
    for (const noteId of [ ...inputs ]) {
        for (const relation of becca.notes[noteId]?.getOwnedAttributes() ?? []) {
            if (isTemplateRelation(relation)) {
                inputs.add(relation.value);
            }
        }
    }
    return inputs;
}

/** The newest-generation rule of a card: a row of the producer whose tag parses, with a note. */
export function readCardEntry(row: BNotification): CardEntry | null {
    const tag = row.producer === REMINDER_PRODUCER_NAME ? parseReminderTag(row.tag ?? "") : null;
    if (!tag || !row.noteId) {
        return null;
    }
    return {
        id: row.id, notificationId: row.notificationId, noteId: row.noteId, key: tag.key,
        isLive: isLiveCard({ tag })
    };
}

/** The owners of the `template` and `inherit` relations on Becca's list of a note. */
export function getTargetTakers(note: BNote): Taker[] {
    const takers: Taker[] = [];
    for (const relation of note.getTargetRelations()) {
        const owner = relation.name === "template" || relation.name === "inherit"
            ? relation.note
            : null;
        if (owner) {
            takers.push({ owner, isInheritable: relation.isInheritable });
        }
    }
    return takers;
}
