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
        expect(queue.getOfNote("n1").sort()).toEqual([ "a", "b" ]);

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

function label(noteId: string, isInheritable: boolean): MarkedRow {
    return { noteId, type: "label", name: "startDate", isInheritable };
}

function mark(entityName: string, row: MarkedRow | null) {
    const into = new Set<string>();
    collectMarkedNotes(entityName, row, () => true, into);
    return [ ...into ].sort();
}
