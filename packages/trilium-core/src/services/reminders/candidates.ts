/**
 * @module
 *
 * The candidates of the reminder service (design 7.2): one entry per reminder with a due time
 * ahead, in a queue by next wake, and the notes whose reminders a change marks for reading again.
 * A note's reminders reach as its labels do: through its children for an inheritable label, a
 * branch or a `template` relation, and to the notes that take it as template for every label.
 */

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";

/** A reminder with a due time ahead, by its notification ID. */
export interface Candidate {
    notificationId: string;
    noteId: string;
    nextWakeMs: number;
}

/** A row as an entity event or sync carries it. */
export interface MarkedRow {
    noteId?: string;
    type?: string;
    name?: string;
    isInheritable?: boolean | number;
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
            for (const relation of current.getTargetRelations()) {
                const taker = relation.name === "template" || relation.name === "inherit"
                    ? relation.note
                    : null;
                if (taker) {
                    pending.push([ taker, passesOn || relation.isInheritable ]);
                }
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
    const noteId = row?.noteId;
    if (!row || !noteId || !isReadRow(entityName, row)) {
        return;
    }
    const note = becca.notes[noteId];
    if (!note || entityName === "notes") {
        into.noteIds.add(noteId);
        return;
    }

    const isRelation = row.type === "relation";
    into.add(note, entityName === "branches" || isRelation || !!row.isInheritable);
}

/** The notes that can have reminders: those that a `#reminder` label reaches (design 7.2). */
export function collectReminderNotes(): Set<string> {
    const reach = new LabelReach();
    for (const label of becca.findAttributes("label", "reminder")) {
        collectMarkedNotes("attributes", label, () => true, reach);
    }
    return reach.noteIds;
}
