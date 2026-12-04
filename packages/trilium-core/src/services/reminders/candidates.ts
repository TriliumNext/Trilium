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

/** The candidates in a queue by next wake, and the IDs of each note's candidates. */
export class CandidateQueue extends WakeQueue {

    private readonly byNote = new Map<string, Set<string>>();

    override set(candidate: Candidate) {
        super.set(candidate);
        let ids = this.byNote.get(candidate.noteId);
        if (!ids) {
            ids = new Set();
            this.byNote.set(candidate.noteId, ids);
        }
        ids.add(candidate.notificationId);
    }

    override delete(notificationId: string) {
        const known = super.delete(notificationId);
        if (known) {
            const ids = this.byNote.get(known.noteId);
            ids?.delete(notificationId);
            if (ids?.size === 0) {
                this.byNote.delete(known.noteId);
            }
        }
        return known;
    }

    /** The notification IDs of a note's candidates. */
    getOfNote(noteId: string): string[] {
        return [ ...this.byNote.get(noteId) ?? [] ];
    }

    override clear() {
        super.clear();
        this.byNote.clear();
    }

}

/**
 * Adds the notes whose reminders a change of a row can change: the owner of a label that the
 * service reads and the notes that take it as template, with all their subtrees for an
 * inheritable label or a `template` or `inherit` relation; the subtree of a branch's note; a note
 * itself. `isReadRow` names the rows that count.
 */
export function collectMarkedNotes(
    entityName: string,
    row: MarkedRow | null,
    isReadRow: (entityName: string, row: MarkedRow) => boolean,
    into: Set<string>
) {
    const noteId = row?.noteId;
    if (!row || !noteId || !isReadRow(entityName, row)) {
        return;
    }
    const note = becca.notes[noteId];
    if (!note) {
        into.add(noteId);
        return;
    }

    const isRelation = row.type === "relation";
    const reachesSubtree = entityName === "branches" || isRelation || !!row.isInheritable;
    const notes = entityName === "notes" ? [ note ]
        : reachesSubtree ? note.getSubtreeNotesIncludingTemplated()
            : getTemplateTakers(note);
    for (const marked of notes) {
        into.add(marked.noteId);
    }
}

/** The notes that can have reminders: those that a `#reminder` label reaches (design 7.2). */
export function collectReminderNotes(): Set<string> {
    const noteIds = new Set<string>();
    for (const label of becca.findAttributes("label", "reminder")) {
        collectMarkedNotes("attributes", label, () => true, noteIds);
    }
    return noteIds;
}

/** A note and the notes that take it as `template` or `inherit`, at any depth. */
function getTemplateTakers(note: BNote): BNote[] {
    const found = new Map<string, BNote>([ [ note.noteId, note ] ]);
    const pending = [ note ];
    for (let current = pending.pop(); current; current = pending.pop()) {
        for (const relation of current.getTargetRelations()) {
            const taker = relation.name === "template" || relation.name === "inherit"
                ? relation.note
                : null;
            if (taker && !found.has(taker.noteId)) {
                found.set(taker.noteId, taker);
                pending.push(taker);
            }
        }
    }
    return [ ...found.values() ];
}
