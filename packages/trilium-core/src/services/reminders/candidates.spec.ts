import { beforeEach, describe, expect, it } from "vitest";

import { makeLabel, makeNote, makeRelation, resetTree } from "../../test/reminder_fixtures.js";
import {
    type Candidate,
    CandidateQueue,
    collectMarkedNotes,
    collectReminderNotes,
    type MarkedRow
} from "./candidates.js";

const NOW = Date.UTC(2026, 11, 14, 7, 0, 0);

describe("the queue", () => {
    it("gives the earliest next wake, moves and deletes entries, and takes what is due", () => {
        const queue = new CandidateQueue();
        queue.set(candidate("a", "n1", NOW + 30));
        queue.set(candidate("b", "n1", NOW + 10));
        queue.set(candidate("c", "n2", NOW + 20));
        queue.set(candidate("d", "n3", NOW + 40));
        expect(queue.size).toBe(4);
        expect(queue.peek()?.notificationId).toBe("b");
        expect(idsOf(queue.getOfNote("n1"))).toEqual([ "a", "b" ]);

        queue.set(candidate("b", "n1", NOW + 50));
        queue.delete("c");
        queue.delete("missing");
        expect(queue.get("c")).toBeNull();
        expect(queue.get("b")?.nextWakeMs).toBe(NOW + 50);
        expect(queue.takeDue(NOW + 45).map(({ notificationId }) => notificationId))
            .toEqual([ "a", "d" ]);
        expect(queue.getOfNote("n2")).toEqual([]);
        expect(queue.getAll().map(({ notificationId }) => notificationId)).toEqual([ "b" ]);
        expect(queue.takeDue(NOW + 45)).toEqual([]);

        queue.set(candidate("e", "n4", NOW + 60));
        queue.set(candidate("f", "n5", NOW + 55));
        expect(queue.take(0)).toEqual([]);
        expect(queue.take(2).map(({ notificationId }) => notificationId)).toEqual([ "b", "f" ]);
        expect(queue.take(5).map(({ notificationId }) => notificationId)).toEqual([ "e" ]);

        queue.clear();
        expect(queue.peek()).toBeNull();
        expect(queue.size).toBe(0);
    });

    it("keeps its order through many moves, also of entries that never move again", () => {
        const queue = new CandidateQueue();
        for (let index = 0; index < 10; index++) {
            queue.set(candidate(`stable${index}`, `s${index}`, NOW + 50 + index));
        }
        for (let round = 0; round < 50; round++) {
            for (let index = 0; index < 10; index++) {
                queue.set(candidate(`id${index}`, `n${index}`, NOW + ((index * 7 + round) % 13)));
            }
        }
        const due = queue.takeDue(NOW + 100);
        expect(due).toHaveLength(20);
        expect(due.map(({ nextWakeMs }) => nextWakeMs))
            .toEqual([ ...due.map(({ nextWakeMs }) => nextWakeMs) ].sort((a, b) => a - b));
    });

    it("keeps the earliest wakes up to its limit, and drops those at or after its horizon", () => {
        const queue = new CandidateQueue(4);
        for (const [ index, offset ] of [ 50, 10, 40, 20, 30 ].entries()) {
            queue.set(candidate(`c${index}`, `n${index}`, NOW + offset));
        }
        // Past its limit it keeps three quarters, and the first wake that it drops is the horizon.
        expect(idsOf(queue.getAll())).toEqual([ "c1", "c3", "c4" ]);
        expect(queue.getHorizonMs()).toBe(NOW + 40);

        queue.set(candidate("late", "n9", NOW + 40));
        queue.set(candidate("c1", "n1", NOW + 45));
        expect(idsOf(queue.getAll())).toEqual([ "c3", "c4" ]);
        expect(queue.getOfNote("n1")).toEqual([]);
        queue.set(candidate("early", "n8", NOW + 5));
        expect(idsOf(queue.getAll())).toEqual([ "c3", "c4", "early" ]);

        const tied = new CandidateQueue(4);
        for (let index = 0; index < 5; index++) {
            tied.set(candidate(`t${index}`, `n${index}`, NOW + 10));
        }
        expect(tied.size).toBe(0);
        expect(tied.getHorizonMs()).toBe(NOW + 10);
    });

    it("takes the horizon that a read of every note sets at its end", () => {
        const queue = new CandidateQueue(2);
        queue.set(candidate("a", "n1", NOW + 10));
        queue.set(candidate("b", "n2", NOW + 20));
        queue.set(candidate("c", "n3", NOW + 30));
        expect(idsOf(queue.getAll())).toEqual([ "a" ]);
        expect(queue.getHorizonMs()).toBe(NOW + 20);

        queue.beginRead();
        queue.set(candidate("b", "n2", NOW + 25));
        expect(queue.getHorizonMs()).toBe(NOW + 20);
        queue.endRead();
        queue.endRead();
        expect(idsOf(queue.getAll())).toEqual([ "a", "b" ]);
        expect(queue.getHorizonMs()).toBe(Infinity);

        queue.beginRead();
        queue.set(candidate("c", "n3", NOW + 30));
        queue.set(candidate("d", "n4", NOW + 26));
        expect(idsOf(queue.getAll())).toEqual([ "a" ]);
        queue.endRead();
        expect(queue.getHorizonMs()).toBe(NOW + 25);

        queue.clear();
        expect(queue.getHorizonMs()).toBe(Infinity);
    });
});

describe("the notes that a change marks", () => {
    beforeEach(() => {
        resetTree();
        makeNote("calendar");
        makeNote("entry", { parents: [ "calendar" ] });
        makeNote("child", { parents: [ "entry" ] });
        makeNote("template");
        makeNote("fromTemplate");
        makeNote("fromTaker");
        makeNote("takerChild", { parents: [ "fromTemplate" ] });
        makeRelation("fromTemplate", "template", "template", NOW);
        makeRelation("fromTaker", "inherit", "fromTemplate", NOW);
        // A taker reached twice, and a relation that takes nothing.
        makeRelation("fromTaker", "template", "template", NOW);
        makeRelation("entry", "author", "template", NOW);
    });

    it("follow the reach of the row: inheritable, template takers, a branch, a note", () => {
        expect(mark("attributes", label("calendar", true))).toEqual(
            [ "calendar", "child", "entry" ]);
        expect(mark("attributes", label("template", false))).toEqual(
            [ "fromTaker", "fromTemplate", "template" ]);
        expect(mark("attributes", { noteId: "template", type: "relation", name: "template" }))
            .toEqual([ "fromTaker", "fromTemplate", "takerChild", "template" ]);
        expect(mark("branches", { noteId: "entry" })).toEqual([ "child", "entry" ]);
        expect(mark("notes", { noteId: "entry" })).toEqual([ "entry" ]);
        expect(mark("attributes", label("goneNote", false))).toEqual([ "goneNote" ]);
        expect(mark("attributes", null)).toEqual([]);
        expect(mark("attributes", { type: "label", name: "reminder" })).toEqual([]);

        const into = new Set<string>();
        collectMarkedNotes("attributes", label("calendar", true), () => false, into);
        expect(into.size).toBe(0);
    });

    it("give the notes that a #reminder label reaches", () => {
        makeLabel("calendar", "reminder", "", NOW, { isInheritable: true });
        makeLabel("template", "reminder", "2026-12-16", NOW);
        makeLabel("entry", "color", "red", NOW, { isInheritable: true });

        expect([ ...collectReminderNotes() ].sort()).toEqual([
            "calendar", "child", "entry", "fromTaker", "fromTemplate", "template"
        ]);
    });
});

function candidate(notificationId: string, noteId: string, nextWakeMs: number): Candidate {
    return { notificationId, noteId, nextWakeMs };
}

function idsOf(candidates: Candidate[]) {
    return candidates.map(({ notificationId }) => notificationId).sort();
}

function label(noteId: string, isInheritable: boolean): MarkedRow {
    return { noteId, type: "label", name: "startDate", isInheritable };
}

function mark(entityName: string, row: MarkedRow | null) {
    const into = new Set<string>();
    collectMarkedNotes(entityName, row, () => true, into);
    return [ ...into ].sort();
}
