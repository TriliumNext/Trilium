import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import { formatReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BNote from "../../becca/entities/bnote.js";
import BNotification from "../../becca/entities/bnotification.js";
import { makeLabel, makeNote, makeRelation, resetTree } from "../../test/reminder_fixtures.js";
import {
    addVisibilityReach,
    type Candidate,
    CandidateQueue,
    collectMarkedNotes,
    collectPausableNotes,
    collectReminderNotes,
    createSharedRowTest,
    IndexedWakeQueue,
    LabelReach,
    type MarkedRow,
    readCardEntry,
    readMarkRoot
} from "./candidates.js";
import { readNoteReminders } from "./definitions.js";

const NOW = Date.UTC(2026, 11, 14, 7, 0, 0);
const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };
const ID = `${REMINDER_PRODUCER_NAME}:aaaaaaaaaaaaaaaaaaaa`;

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

describe("IndexedWakeQueue", () => {
    it("keeps each note once at its time, as a sorted list, under random changes", () => {
        let state = 7;
        const random = () => {
            state = (state * 1103515245 + 12345) % 2147483648;
            return state / 2147483648;
        };
        const queue = new IndexedWakeQueue();
        const reference = new Map<string, number>();
        for (let step = 0; step < 3000; step++) {
            const id = `n${Math.floor(random() * 50)}`;
            if (random() < 0.25) {
                queue.delete(id);
                reference.delete(id);
            } else {
                const timeMs = Math.floor(random() * 1000);
                queue.set(id, timeMs);
                reference.set(id, timeMs);
            }
            const earliest = Math.min(Infinity, ...reference.values());
            expect(queue.size).toBe(reference.size);
            expect(queue.peek()?.timeMs ?? Infinity).toBe(earliest);
            expect(queue.get(id)).toBe(reference.get(id) ?? null);
        }

        // Every note moved to a later time: the head is found without old places left behind.
        for (const id of reference.keys()) {
            queue.set(id, 5000 + (reference.get(id) ?? 0));
        }
        expect(queue.peek()?.timeMs).toBe(5000 + Math.min(...reference.values()));
        queue.clear();
        expect([ queue.size, queue.peek() ]).toEqual([ 0, null ]);
    });
});

describe("readCardEntry", () => {
    beforeEach(() => resetTree());

    it("takes a generation of the producer whose tag parses and that names a note", () => {
        const base = { key: "aaaaaaaaaaaa", occurrence: "2026-12-14T09:00" };
        const tag = formatReminderTag({ form: "due", ...base });
        expect(readCardEntry(generation({ tag }))).toEqual({ id: ID, notificationId: "row1",
            noteId: "n1", key: "aaaaaaaaaaaa", isLive: true });
        const answered = formatReminderTag({ form: "dismissed", ...base, atMs: NOW });
        expect(readCardEntry(generation({ tag: answered }))).toMatchObject({ isLive: false });
        expect(readCardEntry(generation({ tag, producer: "script" }))).toBeNull();
        expect(readCardEntry(generation({ tag: "not a tag" }))).toBeNull();
        expect(readCardEntry(generation({ tag, noteId: null }))).toBeNull();
    });
});

describe("readMarkRoot and addVisibilityReach", () => {
    beforeEach(() => resetTree());

    it("give the note of a row, and the reach that collectMarkedNotes() expands from it", () => {
        makeNote("parent");
        makeNote("child", { parents: [ "parent" ] });
        makeNote("template");
        makeRelation("child", "template", "template", NOW);
        for (const [ entityName, row ] of [
            [ "attributes", label("parent", true) ], [ "attributes", label("parent", false) ],
            [ "attributes", { noteId: "child", type: "relation", name: "template" } ],
            [ "branches", { noteId: "child" } ], [ "notes", { noteId: "parent" } ]
        ] as [ string, MarkedRow ][]) {
            const root = readMarkRoot(entityName, row);
            const expanded = new LabelReach();
            if (root) {
                expanded.add(becca.getNoteOrThrow(root.noteId), root.passes);
            }
            const marked = new LabelReach();
            collectMarkedNotes(entityName, row, () => true, marked);
            if (entityName !== "notes") {
                expect(sorted(expanded.noteIds), JSON.stringify(row))
                    .toEqual(sorted(marked.noteIds));
            }
            expect(root?.isBranch).toBe(entityName === "branches");
        }
        expect(readMarkRoot("attributes", null)).toBeNull();
        expect(readMarkRoot("attributes", { name: "x" })).toBeNull();
    });

    it("reach every descendant through every child, a saved search and a clone included", () => {
        makeNote("top");
        makeNote("search", { type: "search", parents: [ "top" ] });
        makeNote("below", { parents: [ "search" ] });
        makeNote("clone", { parents: [ "below", "top" ] });
        const reached = new Set<string>();
        addVisibilityReach(becca.getNoteOrThrow("top"), reached);
        expect(sorted(reached)).toEqual([ "below", "clone", "search" ]);

        // The reach of inheritance stops at the saved search.
        const reach = new LabelReach();
        reach.add(becca.getNoteOrThrow("top"), true);
        expect(sorted(reach.noteIds)).toEqual([ "clone", "search", "top" ]);
    });

    it("lets LabelReach take the takers from a function, as Becca's lists give them", () => {
        makeNote("source");
        makeNote("owner");
        makeNote("child", { parents: [ "owner" ] });
        makeRelation("owner", "inherit", "source", NOW, { isInheritable: true });
        const byBecca = new LabelReach();
        byBecca.add(becca.getNoteOrThrow("source"), false);
        const byFunction = new LabelReach((note) => note.getTargetRelations()
            .map((relation) => ({ owner: relation.note, isInheritable: relation.isInheritable })));
        byFunction.add(becca.getNoteOrThrow("source"), false);
        expect(sorted(byFunction.noteIds)).toEqual(sorted(byBecca.noteIds));
        expect(sorted(byBecca.noteIds)).toEqual([ "child", "owner", "source" ]);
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

        const into = new LabelReach();
        collectMarkedNotes("attributes", label("calendar", true), () => false, into);
        expect(into.noteIds.size).toBe(0);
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

describe("the reach of a #reminder", () => {
    beforeEach(() => {
        resetTree();
        makeNote("template");
        makeLabel("template", "reminder", "", NOW);
        makeNote("folder");
        makeNote("child", { parents: [ "folder" ] });
        makeNote("grandchild", { parents: [ "child" ] });
        makeLabel("child", "startDate", "2026-12-16", NOW);
    });

    describe.each([ "inherit", "template" ])("through an inheritable ~%s", (name) => {
        it("passes a label that is not inheritable to the subtree of the relation's owner", () => {
            makeRelation("folder", name, "template", NOW, { isInheritable: true });

            expect(readNoteReminders("child", SETTINGS).reminders).toHaveLength(1);
            expect(sorted(collectReminderNotes()))
                .toEqual([ "child", "folder", "grandchild", "template" ]);
            expect(mark("attributes", reminderRow("template", false)))
                .toEqual([ "child", "folder", "grandchild", "template" ]);
        });
    });

    it("passes on a relation that a template carries to the subtree of its taker", () => {
        makeNote("carrier");
        makeRelation("carrier", "inherit", "template", NOW, { isInheritable: true });
        makeRelation("folder", "template", "carrier", NOW);

        expect(readNoteReminders("child", SETTINGS).reminders).toHaveLength(1);
        expect(sorted(collectReminderNotes()))
            .toEqual([ "carrier", "child", "folder", "grandchild", "template" ]);
    });

    it("ends in a cycle of templates, and passes on from every note of it", () => {
        makeNote("other");
        makeNote("otherChild", { parents: [ "other" ] });
        makeRelation("template", "template", "other", NOW, { isInheritable: true });
        makeRelation("other", "inherit", "template", NOW, { isInheritable: true });

        expect(sorted(collectReminderNotes())).toEqual([ "other", "otherChild", "template" ]);
        expect(mark("attributes", { noteId: "template", type: "relation", name: "template" }))
            .toEqual([ "other", "otherChild", "template" ]);
    });

    it("reaches the owner alone through a relation that is not inheritable", () => {
        makeRelation("folder", "inherit", "template", NOW);

        expect(readNoteReminders("child", SETTINGS).reminders).toEqual([]);
        expect(sorted(collectReminderNotes())).toEqual([ "folder", "template" ]);
    });

    describe("from the hidden root", () => {
        beforeEach(() => {
            makeNote("_hidden");
            makeNote("clone", { parents: [ "root", "_hidden" ] });
            makeNote("hiddenOnly", { parents: [ "_hidden" ] });
            makeLabel("clone", "startDate", "2026-12-16", NOW);
            makeLabel("hiddenOnly", "startDate", "2026-12-16", NOW);
        });

        it("passes its inheritable relation to a clone, which the walk reads", () => {
            makeRelation("_hidden", "inherit", "template", NOW, { isInheritable: true });

            expect(readNoteReminders("clone", SETTINGS).reminders).toHaveLength(1);
            expect(readNoteReminders("hiddenOnly", SETTINGS).skipped).toBe("hidden");
            expect(sorted(collectReminderNotes())).toEqual(
                [ "_hidden", "clone", "hiddenOnly", "template" ]);
            const relation: MarkedRow = {
                noteId: "_hidden", type: "relation", name: "inherit", isInheritable: true
            };
            expect(mark("attributes", relation)).toEqual([ "_hidden", "clone", "hiddenOnly" ]);
            expect(mark("attributes", reminderRow("template", false))).toEqual(
                [ "_hidden", "clone", "hiddenOnly", "template" ]);
        });

        it("passes its inheritable #reminder to a clone", () => {
            makeLabel("_hidden", "reminder", "", NOW, { isInheritable: true });

            expect(readNoteReminders("clone", SETTINGS).reminders).toHaveLength(1);
            expect(sorted(collectReminderNotes())).toEqual(
                [ "_hidden", "clone", "hiddenOnly", "template" ]);
        });

        it("takes nothing from the root", () => {
            makeLabel("root", "reminder", "", NOW, { isInheritable: true });

            expect(readNoteReminders("hiddenOnly", SETTINGS).skipped).toBe("hidden");
            expect(sorted(collectReminderNotes())).toEqual(
                [ "child", "clone", "folder", "grandchild", "root", "template" ]);
        });
    });

    it("passes nothing to the children of a saved search, and reaches its takers", () => {
        makeNote("search", { type: "search" });
        makeLabel("search", "reminder", "", NOW, { isInheritable: true });
        makeNote("result", { parents: [ "search", "root" ] });
        makeLabel("result", "startDate", "2026-12-16", NOW);
        makeNote("taker");
        makeRelation("taker", "template", "search", NOW);
        makeLabel("taker", "startDate", "2026-12-16", NOW);

        expect(readNoteReminders("result", SETTINGS).reminders).toEqual([]);
        expect(readNoteReminders("taker", SETTINGS).reminders).toHaveLength(1);
        expect(sorted(collectReminderNotes())).toEqual([ "search", "taker", "template" ]);
    });

    it("expands each note at most twice where subtrees overlap", () => {
        let parent = "root";
        for (let index = 0; index < 100; index++) {
            const folder = `nested${index}`;
            makeNote(folder, { parents: [ parent ] });
            makeRelation(folder, "inherit", "template", NOW, { isInheritable: true });
            parent = folder;
        }
        const reads = vi.spyOn(BNote.prototype, "getTargetRelations");

        expect(collectReminderNotes().size).toBe(101);
        expect(reads.mock.calls.length).toBeGreaterThanOrEqual(101);
        expect(maxReadsPerNote(reads.mock.contexts)).toBeLessThanOrEqual(2);

        reads.mockClear();
        const reach = new LabelReach();
        for (let index = 0; index < 100; index++) {
            const relation: MarkedRow = {
                noteId: `nested${index}`, type: "relation", name: "inherit", isInheritable: true
            };
            collectMarkedNotes("attributes", relation, () => true, reach);
        }
        expect(reach.noteIds.size).toBe(100);
        expect(reads.mock.calls.length).toBeGreaterThanOrEqual(100);
        expect(maxReadsPerNote(reads.mock.contexts)).toBeLessThanOrEqual(2);
        reads.mockRestore();
    });
});

describe("the notes that a flag of the class due reaches", () => {
    it("are candidates beside those of a #reminder, each note once", () => {
        resetTree();
        makeNote("tasks");
        makeLabel("tasks", "due", "", NOW, { isInheritable: true });
        makeNote("task", { parents: [ "tasks" ] });
        makeNote("own");
        makeLabel("own", "due", "2026-12-25", NOW);
        makeNote("event");
        makeLabel("event", "reminder", "2026-12-25", NOW);
        makeLabel("event", "due", "2026-12-25", NOW);
        makeNote("dated");
        makeLabel("dated", "dueDate", "2026-12-25", NOW);
        makeLabel("dated", "due:priority", "high", NOW);
        expect(sorted(collectReminderNotes())).toEqual([ "event", "own", "task", "tasks" ]);
    });

    it("can be held back where a state reaches them too", () => {
        resetTree();
        makeNote("tasks");
        makeLabel("tasks", "due", "", NOW, { isInheritable: true });
        makeNote("project", { parents: [ "tasks" ] });
        makeLabel("project", "taskState", "doing", NOW, { isInheritable: true });
        makeNote("task", { parents: [ "project" ] });
        makeNote("stateless", { parents: [ "tasks" ] });
        makeNote("silent");
        makeLabel("silent", "taskState", "done", NOW);
        expect(collectPausableNotes().sort()).toEqual([ "project", "task" ]);
    });
});

describe("the shared rows, on which every task depends", () => {
    beforeEach(() => {
        resetTree();
        makeNote("_hidden");
        makeNote("_taskStates", { parents: [ "_hidden" ] });
        makeNote("states", { parents: [ "_hidden" ] });
        makeNote("source");
        makeNote("sourceParent");
        makeNote("target", { parents: [ "sourceParent" ] });
        makeNote("own", { parents: [ "_taskStates" ] });
        makeNote("below", { parents: [ "_taskStates", "states" ] });
        makeNote("taker", { parents: [ "_taskStates" ] });
        makeRelation("taker", "inherit", "target", NOW);
        makeRelation("own", "template", "missing", NOW);
        makeNote("task");
    });

    const attribute = (noteId: string, name: string, type = "label"): MarkedRow =>
        ({ noteId, name, type });
    const NAMES = [ "stateId", "isCompleted", "markdownSymbol", "iconClass", "archived" ];

    it("are the labels that decide a definition, on each note from which one can come", () => {
        const isShared = createSharedRowTest();
        for (const noteId of [ "own", "below", "taker", "_taskStates", "states", "target",
            "sourceParent", "_hidden", "missing" ]) {
            for (const name of NAMES) {
                expect(isShared("attributes", attribute(noteId, name)), `${noteId} ${name}`)
                    .toBe("_taskStates");
            }
        }
        for (const [ noteId, name ] of [ [ "own", "color" ], [ "own", "title" ],
            [ "own", "taskState" ], [ "task", "isCompleted" ], [ "source", "isCompleted" ],
            [ "gone", "isCompleted" ] ]) {
            expect(isShared("attributes", attribute(noteId, name)), `${noteId} ${name}`)
                .toBeNull();
        }
        expect(isShared("attributes", null)).toBeNull();
        expect(isShared("notes", { noteId: "own" })).toBeNull();
        expect(isShared("options", {})).toBeNull();
        // A row without a name or a note.
        expect(isShared("attributes", {})).toBeNull();
        expect(isShared("branches", {})).toBeNull();
    });

    it("are those of a definition whose note a sync deletes before its branch", () => {
        delete becca.notes.own;
        expect(createSharedRowTest()("attributes", attribute("own", "isCompleted")))
            .toBe("_taskStates");
    });

    it("are the relations, the branches and the order that say where a definition reads", () => {
        const isShared = createSharedRowTest();
        const rows: [ string, MarkedRow, boolean ][] = [
            [ "attributes", attribute("own", "inherit", "relation"), true ],
            [ "attributes", attribute("target", "template", "relation"), true ],
            [ "attributes", attribute("own", "author", "relation"), false ],
            // A label with the name of a relation is none.
            [ "attributes", attribute("own", "inherit"), false ],
            [ "attributes", attribute("task", "inherit", "relation"), false ],
            [ "branches", { noteId: "task", parentNoteId: "_taskStates" }, true ],
            [ "branches", { noteId: "own", parentNoteId: "root" }, true ],
            [ "branches", { noteId: "target", parentNoteId: "root" }, true ],
            [ "branches", { noteId: "task", parentNoteId: "root" }, false ],
            [ "branches", { noteId: "task", parentNoteId: "target" }, false ],
            [ "note_reordering", { parentNoteId: "_taskStates" }, true ],
            [ "note_reordering", { parentNoteId: "states" }, false ]
        ];
        for (const [ entityName, row, expected ] of rows) {
            expect(isShared(entityName, row) !== null, `${entityName} ${JSON.stringify(row)}`)
                .toBe(expected);
        }
    });

    it("are found by one collection for a whole batch, and by none without a name", () => {
        const reads = vi.spyOn(BNote.prototype, "getParentBranches");
        const isShared = createSharedRowTest();
        for (let index = 0; index < 1000; index++) {
            isShared("attributes", attribute("own", "color"));
            isShared("note_reordering", { parentNoteId: "root" });
        }
        expect(reads).not.toHaveBeenCalled();
        for (let index = 0; index < 1000; index++) {
            isShared("attributes", attribute("task", "archived"));
            isShared("branches", { noteId: "task", parentNoteId: "root" });
        }
        const collected = new Set(reads.mock.contexts);
        expect(reads.mock.calls.length).toBeLessThan(2 * collected.size + 1);
        reads.mockRestore();

        // A label that arrives before the relation that makes its note one of them.
        const relation = makeRelation("own", "inherit", "source", NOW);
        expect(isShared("attributes", attribute("source", "isCompleted"))).toBeNull();
        expect(isShared("attributes", relation)).toBe("_taskStates");
        expect(createSharedRowTest()("attributes", attribute("source", "isCompleted")))
            .toBe("_taskStates");
    });
});

/** A stored generation in memory, of the reminder producer unless told otherwise. */
function generation({ tag, producer = REMINDER_PRODUCER_NAME, noteId = "n1" }:
    { tag: string; producer?: string; noteId?: string | null }) {
    return new BNotification({
        notificationId: "row1", id: ID, raisedAt: "2026-12-14 07:00:00.000Z", tag, noteId,
        category: "reminder", type: "persistent", attentionLevel: "high", isSensitive: false,
        producer, content: "{}", utcDateCreated: "2026-12-14 07:00:00.000Z",
        utcDateModified: "2026-12-14 07:00:00.000Z"
    });
}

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
    const into = new LabelReach();
    collectMarkedNotes(entityName, row, () => true, into);
    return sorted(into.noteIds);
}

function reminderRow(noteId: string, isInheritable: boolean): MarkedRow {
    return { noteId, type: "label", name: "reminder", isInheritable };
}

function sorted(noteIds: Set<string>) {
    return [ ...noteIds ].sort();
}

/** The most calls that one note received, from the `this` of each call of a spy. */
function maxReadsPerNote(contexts: unknown[]) {
    const reads = new Map<string, number>();
    for (const note of contexts as BNote[]) {
        reads.set(note.noteId, (reads.get(note.noteId) ?? 0) + 1);
    }
    return Math.max(0, ...reads.values());
}
