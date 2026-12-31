import { TASK_STATES_CONTAINER_ID } from "@triliumnext/commons";
import {
    afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi
} from "vitest";

import becca from "../../becca/becca.js";
import becca_loader from "../../becca/becca_loader.js";
import type BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import branchService from "../branches.js";
import cloningService from "../cloning.js";
import { getContext } from "../context.js";
import entityChangesService from "../entity_changes.js";
import hiddenSubtreeService from "../hidden_subtree.js";
import { getLog } from "../log.js";
import notes from "../notes.js";
import { formatUtcDateTime } from "../notifications/model.js";
import { getSql } from "../sql/index.js";
import { createTaskStateNote } from "../task_states.js";
import treeService from "../tree.js";
import { RECORD_LABEL } from "./activation.js";
import { NOTIFY_CALLBACKS, REMINDER_CLASS_BEHAVIOR } from "./class_behavior.js";
import { parseClosingRecord } from "./closings.js";
import { readNoteReminders } from "./definitions.js";
import { getActivationAttributeId } from "./identity.js";
import { createLabelWalkPass, walkNoteAttributes } from "./label_walk.js";
import type { ReminderPause } from "./schedule.js";

const START = Date.UTC(2026, 11, 20, 10);
const HOUR = 60 * 60_000;
const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };

let hours: number;

beforeAll(() => {
    // The task states exist, with their defaults.
    getContext().init(() => hiddenSubtreeService.checkHiddenSubtree());
});

beforeEach(() => {
    vi.useFakeTimers({ toFake: [ "Date" ] });
    hours = 0;
    vi.setSystemTime(START);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("a write that opens a task", () => {
    it("leaves the closing that it ends on the task, by each way to change the label", () => {
        const ways: [ string, (label: BAttribute) => void ][] = [
            [ "deleted", (label) => label.markAsDeleted() ],
            [ "open", (label) => saveWith(label, { value: "doing" }) ],
            [ "none", (label) => saveWith(label, { value: "none" }) ],
            [ "empty", (label) => saveWith(label, { value: "" }) ],
            [ "renamed", (label) => saveWith(label, { name: "oldState" }) ],
            [ "in the editor", (label) => label.note?.setLabel("taskState", "maybe") ]
        ];
        for (const [ way, open ] of ways) {
            for (const state of [ "done", "cancelled" ]) {
                const task = createTask();
                run(() => task.setLabel("taskState", state));
                const closedAt = Date.now();
                run(() => open(task.getOwnedLabels("taskState")[0]));
                expect(recordsOf(task), `${way} ${state}`).toEqual([ ended(closedAt) ]);
                expect(statesOf(task), `${way} ${state}`).toEqual([ "was closed" ]);
            }
        }
    });

    it("leaves it for a move, a clone, a template and an own state over an inherited one", () => {
        const project = createNote("Project");
        const other = createNote("Other");
        run(() => project.addLabel("taskState", "cancelled", true));
        const template = createNote("Template");
        run(() => template.setLabel("taskState", "done"));

        const [ moved, unlinked, cloned, own ] = Array.from({ length: 4 }, () =>
            createTask({}, project.noteId));
        run(() => cloningService.cloneNoteToParentNote(unlinked.noteId, other.noteId));
        const taker = createTask();
        run(() => taker.addRelation("template", template.noteId));
        const madeAt = Date.now();
        // The first way counts, and the branches of a note are read by their IDs.
        const open = createNote("Open", "root", "000000openFirst");
        run(() => open.addLabel("taskState", "doing", true));
        const tasks = [ moved, unlinked, cloned, own ];
        expect([ ...tasks, taker ].map(recordsOf)).toEqual([ [], [], [], [], [] ]);

        const since = new Map([ ...tasks, taker ].map((task) => [ task, closedSince(task) ]));
        run(() => moveNote(moved, project, other));
        const movedAt = Date.now();
        run(() => becca.getBranchFromChildAndParent(unlinked.noteId, project.noteId)
            ?.markAsDeleted());
        const unlinkedAt = Date.now();
        run(() => cloningService.cloneNoteToParentNote(cloned.noteId, open.noteId));
        const clonedAt = Date.now();
        run(() => own.setLabel("taskState", "none"));
        const ownAt = Date.now();
        run(() => taker.getOwnedRelations("template")[0].markAsDeleted());
        const takenAt = Date.now();

        const expected = [ movedAt, unlinkedAt, clonedAt, ownAt, takenAt ];
        for (const [ index, task ] of [ ...tasks, taker ].entries()) {
            expect(recordsOf(task), String(index))
                .toEqual([ ended(since.get(task) ?? 0, expected[index]) ]);
        }
        expect(since.get(taker)).toBe(madeAt);
        // The template and the project have no reminders themselves.
        expect([ template, project, open, other ].map(recordsOf)).toEqual([ [], [], [], [] ]);
    });

    it("leaves it on a note that takes from the changed one in a circle", () => {
        // `task` takes from `first` and then `open`. Before, it reads `done` through `first`.
        const [ task, first, open, done ] = [ createTask(), createNote("First"),
            createNote("Open"), createNote("Done") ];
        const inherit = (from: BNote, to: BNote) =>
            run(() => from.addRelation("inherit", to.noteId));
        run(() => open.setLabel("taskState", "doing"));
        run(() => done.setLabel("taskState", "done"));
        inherit(first, task);
        inherit(open, done);
        inherit(task, first);
        inherit(task, open);
        expect(closedSince(task)).toBeNull();
        const direct = inherit(first, done);
        const since = closedSince(task) ?? 0;
        expect(recordsOf(task)).toEqual([ began(since) ]);

        // `first` still reads both states through the circle, `doing` first.
        run(() => direct.markAsDeleted());
        expect(closedSince(task)).toBeNull();
        expect(recordsOf(task)).toEqual([ began(since), ended(since) ]);
    });

    it("ends the closing at the date that the write gives its row", () => {
        const task = createTask({ taskState: "done" });
        const [ label ] = task.getOwnedLabels("taskState");
        const closedAt = closedSince(task) ?? 0;
        // The clock goes on between the date of the row and the hook.
        const saveAt = (value: string, atMs: number) => run(() => {
            label.value = value;
            label.save({ utcDateModified: formatUtcDateTime(atMs) });
        });
        saveAt("doing", closedAt + HOUR / 2);
        expect(recordsOf(task)).toEqual([ ended(closedAt, closedAt + HOUR / 2) ]);
        saveAt("cancelled", closedAt + HOUR);
        expect(closedSince(task)).toBe(closedAt + HOUR);
        expect(recordsOf(task)).toHaveLength(1);
    });

    it("leaves none where the write opens nothing that has a reminder", () => {
        const project = createNote("Project");
        run(() => project.addLabel("taskState", "done", true));
        const plain = createNote("Plain", project.noteId);
        const busy = createTask({ taskState: "doing" }, project.noteId);
        const undated = createTask({ dueDate: "" }, project.noteId);
        const taskList = createNote("Task list");
        const first = createTask({}, taskList.noteId);
        // The first closing, a move below a closed parent, and a new note there.
        run(() => first.setLabel("taskState", "done"));
        const movedIn = createTask();
        run(() => moveNote(movedIn, becca.getNoteOrThrow("root"), project));
        expect([ plain, busy, undated, first, movedIn ].map(recordsOf))
            .toEqual([ [], [], [], [], [] ]);

        // Other labels of a closed task, and labels that are no state.
        run(() => {
            first.setLabel("priority", "high");
            first.setLabel("dueDate", "2026-12-28");
            first.setLabel("taskStateNote", "x");
            project.setLabel("color", "red");
        });
        expect([ first, movedIn ].map(recordsOf)).toEqual([ [], [] ]);

        run(() => project.getOwnedLabels("taskState")[0].markAsDeleted());
        expect([ plain, busy, undated ].map(recordsOf)).toEqual([ [], [], [] ]);
        expect(recordsOf(movedIn)).toHaveLength(1);
    });

    it("leaves none for a class without a callback, whose reminders always notify", () => {
        const task = createTask({ taskState: "done" });
        run(() => task.setLabel("taskState", "doing"));
        const records = recordsOf(task);
        expect(records).toHaveLength(1);
        expect(statesOf(task)).toEqual([ "was closed" ]);

        const behavior = REMINDER_CLASS_BEHAVIOR.due;
        const { callback } = behavior;
        onTestFinished(() => {
            behavior.callback = callback;
        });
        behavior.callback = undefined;
        const error = vi.spyOn(getLog(), "error");
        expect(statesOf(task)).toEqual([]);
        run(() => task.setLabel("taskState", "done"));
        expect(statesOf(task)).toEqual([]);
        run(() => task.setLabel("taskState", "doing"));
        expect(recordsOf(task)).toEqual(records);
        expect(error).not.toHaveBeenCalled();
    });

    it("leaves none on a note whose labels cannot be read", () => {
        // A ring of notes past the limit of a group.
        const task = createTask();
        const ring = [ task, ...Array.from({ length: 50 }, () => createNote("Ring")) ];
        for (const [ index, note ] of ring.entries()) {
            run(() => note.addRelation("inherit", ring[(index + 1) % ring.length].noteId));
        }
        expect(walkNoteAttributes(task.noteId)).toBeNull();
        run(() => task.setLabel("taskState", "done"));
        run(() => task.setLabel("taskState", "doing"));
        expect(recordsOf(task)).toEqual([]);
        run(() => task.getOwnedRelations("inherit")[0].markAsDeleted());
    });

    it("leaves none on a clone whose every way to the root goes", () => {
        const project = createNote("Project");
        run(() => project.addLabel("taskState", "done", true));
        const folder = createNote("Folder", project.noteId);
        const [ first, second ] = [ 1, 2 ].map(() => createNote("Part", folder.noteId));
        const task = createTask({}, first.noteId);
        run(() => cloningService.cloneNoteToParentNote(task.noteId, second.noteId));
        expect(statesOf(task)).toEqual([ "is closed" ]);
        run(() => becca.getBranchFromChildAndParent(folder.noteId, project.noteId)
            ?.markAsDeleted());
        expect(recordsOf(task)).toEqual([]);
    });

    it("leaves none for a deleted branch that was never saved", () => {
        const project = createNote("Project");
        run(() => project.addLabel("taskState", "done", true));
        const task = createTask();
        const branch = new BBranch({
            branchId: "neverSaved", noteId: task.noteId, parentNoteId: project.noteId
        });
        run(() => branch.markAsDeleted());
        expect(recordsOf(task)).toEqual([]);
        expect(task.getParentNotes().map(({ noteId }) => noteId)).toEqual([ "root" ]);
    });

    it("leaves it on each task that an inherited state opens, not on one with its own", () => {
        for (const [ kind, attach ] of [
            [ "parent", (project: BNote) => project.noteId ],
            [ "template", () => null ]
        ] satisfies [ string, (project: BNote) => string | null ][]) {
            const project = createNote("Project");
            run(() => project.addLabel("taskState", "done", true));
            const closedAt = Date.now();
            const parentId = attach(project);
            const own: Record<string, string>[] = [ {}, { taskState: "doing" } ];
            const [ plain, busy ] = own.map((labels) => {
                const task = createTask(labels, parentId ?? "root");
                if (parentId === null) {
                    run(() => task.addRelation("template", project.noteId));
                }
                return task;
            });
            const since = closedSince(plain);
            expect(since, kind).toBeGreaterThan(closedAt);
            const [ busyLabel ] = busy.getOwnedLabels("taskState");
            run(() => saveWith(project.getOwnedLabels("taskState")[0], { value: "doing" }));
            expect(recordsOf(plain), kind).toEqual([ ended(since ?? 0) ]);
            expect(recordsOf(busy), kind).toEqual([]);
            expect(busyLabel.value).toBe("doing");
            // A second opening of the same task leaves a record of its own.
            run(() => plain.setLabel("taskState", "done"));
            const again = Date.now();
            run(() => plain.setLabel("taskState", "maybe"));
            expect(recordsOf(plain), kind).toHaveLength(2);
            expect(recordsOf(plain), kind).toContain(ended(again));
        }
    });

    it("leaves it on a reminder that is off, archived or of either class", () => {
        const tasks = [
            createTask({ due: "off", reminder: "2026-12-25 | Own" }),
            createTask({ "due:notifyBeforeStart": "off" }),
            createTask({ archived: "" }),
            createTask({ due: "2026-12-25 | Shorthand", dueDate: "" }),
            createTask({ due: "", dueDate: "", reminder: "", startDate: "2026-12-25" })
        ];
        const gone = createTask({ due: "off" });
        for (const task of [ ...tasks, gone ]) {
            run(() => task.setLabel("taskState", "done"));
            run(() => task.setLabel("taskState", "none"));
        }
        expect(tasks.map((task) => recordsOf(task).length)).toEqual([ 1, 1, 1, 1, 1 ]);
        expect(recordsOf(gone)).toEqual([]);
    });
});

describe("a write that leaves a task closed", () => {
    it("ends its closing and begins one where the state or its way has a new date", () => {
        const changed = createTask({ taskState: "done" });
        const closedAt = Date.now();
        run(() => changed.setLabel("taskState", "cancelled"));
        expect(recordsOf(changed)).toEqual([ ended(closedAt) ]);
        expect(closedSince(changed)).toBe(Date.now());

        const project = createNote("Project");
        run(() => project.addLabel("taskState", "done", true));
        const task = createTask({}, project.noteId);
        const since = closedSince(task) ?? 0;
        run(() => {
            const branch = becca.getBranchFromChildAndParent(task.noteId, project.noteId);
            if (branch) {
                branch.prefix = "New";
                branch.save();
            }
        });
        expect(recordsOf(task)).toEqual([ ended(since) ]);
        expect(closedSince(task)).toBe(Date.now());

        // The same value again writes nothing, and a row saved again is a closing anew.
        run(() => changed.setLabel("taskState", "cancelled"));
        expect(recordsOf(changed)).toHaveLength(1);
        const [ label ] = changed.getOwnedLabels("taskState");
        run(() => label.save());
        expect(recordsOf(changed)).toHaveLength(2);
        expect(closedSince(changed)).toBe(Date.now());
    });

    it("dates the closing of an older state that it uncovers", () => {
        const project = createNote("Project");
        run(() => project.addLabel("taskState", "cancelled", true));
        const task = createTask({}, project.noteId);
        const since = closedSince(task) ?? 0;

        run(() => task.setLabel("taskState", "doing"));
        const openedAt = Date.now();
        expect(recordsOf(task)).toEqual([ ended(since, openedAt) ]);
        run(() => task.getOwnedLabels("taskState")[0].markAsDeleted());
        const uncoveredAt = Date.now();
        expect(recordsOf(task)).toEqual([ began(uncoveredAt), ended(since, openedAt) ]);
        expect(closedSince(task)).toBe(uncoveredAt);

        // An own closed state there: its closing ends, and the uncovered one begins.
        run(() => task.setLabel("taskState", "done"));
        const doneAt = Date.now();
        run(() => task.getOwnedLabels("taskState")[0].markAsDeleted());
        expect(recordsOf(task)).toEqual(expect.arrayContaining([
            ended(uncoveredAt, doneAt), ended(doneAt), began(Date.now()) ]));
        expect(closedSince(task)).toBe(Date.now());
    });
});

describe("a change of the task states", () => {
    /** A completed state of the user, and a task in it, with one in another state. */
    function createState(labels: { isCompleted?: boolean; name?: string } = {}) {
        const name = labels.name ?? `state${++counter}`;
        const definition = getContext().init(() => createTaskStateNote({
            name, title: name, markdownSymbol: "", isCompleted: labels.isCompleted ?? true,
            color: "", icon: "bx bx-check"
        }));
        return { name, definition };
    }

    function createTasks(name: string) {
        const closed = createTask({ taskState: name });
        const since = closedSince(closed);
        return { closed, since: since ?? 0, other: createTask({ taskState: "done" }) };
    }

    it("leaves the closing that it ends on the tasks in the state, by each way", () => {
        const target = createNote("Target");
        run(() => target.setLabel("isCompleted", "true"));
        const ways: [ string, (definition: BNote) => unknown ][] = [
            [ "the label", (note) => saveWith(note.getOwnedLabels("isCompleted")[0],
                { value: "false" }) ],
            [ "without the label", (note) => note.getOwnedLabels("isCompleted")[0]
                .markAsDeleted() ],
            [ "archived", (note) => note.setLabel("archived", "") ],
            [ "renamed", (note) => note.setLabel("stateId", `renamed${++counter}`) ],
            [ "without an icon", (note) => note.setLabel("iconClass", "") ],
            [ "moved away", (note) => moveNote(note, containerNote(), target) ],
            [ "deleted", (note) => note.deleteNote() ]
        ];
        for (const [ way, change ] of ways) {
            const { name, definition } = createState();
            const { closed, since, other } = createTasks(name);
            expect(since, way).toBe(Date.now() - HOUR);
            run(() => change(definition));
            expect(recordsOf(closed), way).toEqual([ ended(since) ]);
            expect(recordsOf(other), way).toEqual([]);
        }
    });

    it("counts a label that a definition takes from another note", () => {
        const { name, definition } = createState();
        run(() => definition.getOwnedLabels("isCompleted")[0].markAsDeleted());
        const source = createNote("Source");
        run(() => source.setLabel("isCompleted", "true"));
        run(() => definition.addRelation("inherit", source.noteId));
        const first = createTasks(name);
        expect(first.since).toBeGreaterThan(0);
        run(() => source.setLabel("isCompleted", "false"));
        expect(recordsOf(first.closed)).toEqual([ ended(first.since) ]);

        run(() => source.setLabel("isCompleted", "true"));
        const second = createTasks(name);
        const other = createNote("Other source");
        run(() => saveWith(definition.getOwnedRelations("inherit")[0], { value: other.noteId }));
        expect(recordsOf(second.closed)).toEqual([ ended(second.since) ]);
        // Closed twice and opened twice, the second time by the note alone.
        expect(recordsOf(first.closed)).toHaveLength(3);
    });

    it("dates the closing of the tasks in a state that becomes completed", () => {
        const { name, definition } = createState({ isCompleted: false });
        const { closed: task, other } = createTasks(name);
        expect(closedSince(task)).toBeNull();
        run(() => saveWith(definition.getOwnedLabels("isCompleted")[0], { value: "true" }));
        expect(recordsOf(task)).toEqual([ began(Date.now()) ]);
        expect(closedSince(task)).toBe(Date.now());
        expect(recordsOf(other)).toEqual([]);
    });

    it("follows which of two definitions of one name comes first", () => {
        const name = `twice${++counter}`;
        const [ completed, open ] = [ true, false ].map((isCompleted) =>
            createState({ name, isCompleted }).definition);
        const { closed: task, since, other } = createTasks(name);
        const [ completedBranch ] = completed.getParentBranches();
        run(() => {
            completedBranch.notePosition = 10_000;
            completedBranch.save();
        });
        const movedAt = Date.now();
        expect(recordsOf(task)).toEqual([ ended(since, movedAt) ]);
        expect(closedSince(task)).toBeNull();

        // _Sort children by..._ writes the positions without a save of the branches.
        run(() => {
            completed.setLabel("sortKey", "1");
            open.setLabel("sortKey", "2");
        });
        for (const state of containerNote().getChildNotes()) {
            if (state !== completed && state !== open) {
                run(() => state.setLabel("sortKey", "3"));
            }
        }
        expect(recordsOf(task)).toHaveLength(1);
        run(() => treeService.sortNotes(TASK_STATES_CONTAINER_ID, "#sortKey"));
        expect(recordsOf(task)).toEqual([ began(Date.now()), ended(since, movedAt) ]);
        expect(closedSince(task)).toBe(Date.now());
        expect(recordsOf(other)).toEqual([]);
        // The same order again writes nothing.
        run(() => treeService.sortNotes(TASK_STATES_CONTAINER_ID, "#sortKey"));
        expect(recordsOf(task)).toHaveLength(2);
    });
});

describe("a record in its transaction", () => {
    it("goes with a write that fails after it, also where the caller catches the error", () => {
        const project = createNote("Project");
        run(() => project.addLabel("taskState", "done", true));
        const other = createNote("Other");
        const [ byLabel, byDeletion, byBranch, byNewBranch ] = Array.from({ length: 4 }, () =>
            createTask({}, project.noteId));
        run(() => byLabel.setLabel("taskState", "done"));
        run(() => byDeletion.setLabel("taskState", "done"));
        run(() => cloningService.cloneNoteToParentNote(byBranch.noteId, other.noteId));
        const tasks = [ byLabel, byDeletion, byBranch, byNewBranch ];
        const before = tasks.map(recordsOf);
        const writes: (() => void)[] = [
            () => becca.getNoteOrThrow(byLabel.noteId).setLabel("taskState", "none"),
            () => becca.getNoteOrThrow(byDeletion.noteId).getOwnedLabels("taskState")[0]
                .markAsDeleted(),
            () => becca.getBranchFromChildAndParent(byBranch.noteId, project.noteId)
                ?.markAsDeleted(),
            () => becca.getBranchFromChildAndParent(byNewBranch.noteId, project.noteId)?.save()
        ];
        for (const write of writes) {
            vi.setSystemTime(Date.now() + HOUR);
            let recorded = 0;
            const put = entityChangesService.putEntityChange;
            const spy = vi.spyOn(entityChangesService, "putEntityChange")
                .mockImplementation((change) => {
                    const row = becca.attributes[change.entityId ?? ""];
                    if (row?.name === RECORD_LABEL) {
                        recorded++;
                    } else if (recorded > 0) {
                        throw new Error("The disk is full.");
                    }
                    return put.call(entityChangesService, change);
                });
            getContext().init(() => getSql().transactional(() => {
                expect(() => getSql().transactional(write)).toThrow("The disk is full.");
                spy.mockRestore();
                becca.getNoteOrThrow(other.noteId).setLabel("color", "red");
            }));
            getContext().init(() => becca_loader.load());
            expect(recorded).toBeGreaterThan(0);
        }
        expect(tasks.map(recordsOf)).toEqual(before);
        expect(becca.getNoteOrThrow(other.noteId).getOwnedLabelValue("color")).toBe("red");

        // Without a transaction of the caller, as in a script.
        for (const [ index, write ] of writes.entries()) {
            vi.setSystemTime(Date.now() + HOUR);
            const put = entityChangesService.putEntityChange;
            const spy = vi.spyOn(entityChangesService, "putEntityChange")
                .mockImplementation((change) => {
                    if (becca.attributes[change.entityId ?? ""]?.name !== RECORD_LABEL) {
                        throw new Error("The disk is full.");
                    }
                    return put.call(entityChangesService, change);
                });
            getContext().init(() => expect(write, String(index)).toThrow("The disk is full."));
            spy.mockRestore();
            getContext().init(() => becca_loader.load());
        }
        expect(tasks.map(recordsOf)).toEqual(before);
    });

    it("is written before the change, so that a sync never has the change without it", () => {
        const task = createTask({ taskState: "done" });
        const [ label ] = task.getOwnedLabels("taskState");
        run(() => label.markAsDeleted());
        const positions = getSql().getColumn<string>(/*sql*/`SELECT attributes.name
            FROM entity_changes JOIN attributes ON attributes.attributeId = entity_changes.entityId
            WHERE entityName = 'attributes' AND attributes.noteId = ? AND name IN (?, 'taskState')
            ORDER BY id`, [ task.noteId, RECORD_LABEL ]);
        expect(positions).toEqual([ RECORD_LABEL, "taskState" ]);
    });

    it("is not written again by a second closing, nor on a note that is deleted", () => {
        const task = createTask({ taskState: "done" });
        run(() => task.setLabel("taskState", "none"));
        const [ record ] = task.getOwnedLabels(RECORD_LABEL);
        const changeOf = () => getSql().getValue<number>(/*sql*/`SELECT id FROM entity_changes
            WHERE entityName = 'attributes' AND entityId = ?`, [ record.attributeId ]);
        const changeId = changeOf();
        run(() => task.setLabel("taskState", "done"));
        run(() => task.setLabel("taskState", "none"));
        expect(recordsOf(task)).toHaveLength(2);
        expect(changeOf()).toBe(changeId);

        const project = createNote("Project");
        run(() => project.addLabel("taskState", "done", true));
        const [ below, clonedAway, bookmarked ] =
            [ 1, 2, 3 ].map(() => createTask({}, project.noteId));
        const elsewhere = createNote("Elsewhere");
        run(() => cloningService.cloneNoteToParentNote(clonedAway.noteId, elsewhere.noteId));
        // A bookmark keeps no note.
        run(() => cloningService.cloneNoteToParentNote(bookmarked.noteId, "_lbBookmarks"));
        const since = closedSince(clonedAway) ?? 0;
        run(() => project.deleteNote());
        expect(recordsOf(clonedAway)).toEqual([ ended(since) ]);
        const single = createTask({ taskState: "done" });
        run(() => single.deleteNote());
        for (const note of [ below, bookmarked, single ]) {
            expect(becca.notes[note.noteId]).toBeUndefined();
            expect(getSql().getValue(/*sql*/`SELECT COUNT(*) FROM attributes
                WHERE noteId = ? AND name = ?`, [ note.noteId, RECORD_LABEL ])).toBe(0);
        }
    });
});

describe("a random sequence of writes", () => {
    it("is told by the records as an observer sees it, who asks after each write", () => {
        const random = createRandom(20261224);
        const seen = { closings: 0, closed: 0, open: 0, uncovered: 0 };
        for (let round = 0; round < 60; round++) {
            runSequence(random, seen);
        }
        for (const [ kind, count ] of Object.entries(seen)) {
            expect(count, kind).toBeGreaterThan(10);
        }
    });
});

/**
 * Random writes to a tree of two projects, a template, a state of the user and a task, with an
 * observer that keeps its own list of closings: it asks the callback alone, after each write.
 */
function runSequence(random: () => number, seen: Record<string, number>) {
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const state = `paid${++counter}`;
    const definition = getContext().init(() => createTaskStateNote({ name: state, title: state,
        markdownSymbol: "", isCompleted: true, color: "", icon: "bx bx-check" }));
    const projects = [ createNote("A"), createNote("B") ];
    const template = createNote("Template");
    const task = createTask({ due: "", dueDate: "2026-12-20", reminder: "",
        startDate: "2026-12-20", taskRecurrence: "RRULE:FREQ=DAILY",
        recurrence: "RRULE:FREQ=DAILY" }, projects[0].noteId);
    const states = [ "done", "cancelled", state, "doing", "none", null ];

    const setState = (note: BNote, value: string | null, isInheritable = false) => {
        const [ label ] = note.getOwnedLabels("taskState");
        if (value === null) {
            label?.markAsDeleted();
        } else if (label) {
            saveWith(label, { value });
        } else {
            note.addLabel("taskState", value, isInheritable);
        }
    };
    const steps: (() => unknown)[] = [
        () => setState(task, pick(states)),
        // An own state that goes uncovers the one of the project.
        () => setState(task, pick([ "doing", null, null ])),
        () => setState(pick(projects), pick(states), true),
        () => setState(template, pick(states)),
        () => {
            const [ relation ] = task.getOwnedRelations("template");
            return relation ? relation.markAsDeleted()
                : task.addRelation("template", template.noteId);
        },
        () => {
            const isInFirst = task.getParentNotes().includes(projects[0]);
            const [ from, to ] = isInFirst ? projects : [ ...projects ].reverse();
            return moveNote(task, from, to);
        },
        () => definition.setLabel("isCompleted", pick([ "true", "false" ])),
        () => task.setLabel("color", pick([ "red", "blue" ]))
    ];

    /** The closings as the observer sees them: when each began and ended. */
    const closings: ReminderPause[] = [];
    const polls: { atMs: number; isClosed: boolean }[] = [];
    let known: number | null = null;
    const observe = () => {
        const raw = askCallback(task);
        const nowMs = Date.now();
        polls.push({ atMs: nowMs, isClosed: raw !== null });
        const last = closings.at(-1);
        const open = last?.untilMs === null ? last : null;
        const isSame = raw === known || (open && raw !== null && raw < open.sinceMs
            && known !== null && known < open.sinceMs);
        if (open && !isSame) {
            open.untilMs = nowMs;
        }
        if (raw !== null && (!open || !isSame)) {
            closings.push({ occurrences: "next", sinceMs: nowMs, untilMs: null });
            seen.uncovered += raw < nowMs ? 1 : 0;
        }
        known = raw;
    };
    observe();
    const startedMs = Date.now();
    for (let index = 0; index < 14; index++) {
        run(pick(steps));
        observe();

        const [ reminder, due ] = readNoteReminders(task.noteId, SETTINGS).reminders;
        const lasting = ({ sinceMs, untilMs }: ReminderPause) => sinceMs !== untilMs;
        expect(sortPauses(due.schedule.pauses), describeSteps(closings))
            .toEqual(sortPauses(closings.filter(lasting)));
        expect(sortPauses(reminder.schedule.pauses)).toEqual(sortPauses(closings
            .filter(lasting).map((closing) => ({ ...closing, occurrences: "all" }))));
        // Asked at a random time: the note was closed then, or it was not.
        const atMs = startedMs + random() * (Date.now() - startedMs);
        const poll = polls.filter((entry) => entry.atMs < atMs).at(-1);
        const wasClosed = (reminder.schedule.pauses ?? []).some(({ sinceMs, untilMs }) =>
            atMs > sinceMs && atMs <= (untilMs ?? Infinity));
        expect(wasClosed, describeSteps(closings)).toBe(poll?.isClosed ?? false);
        seen[wasClosed ? "closed" : "open"]++;
    }
    seen.closings += closings.length;
}

/** What the callback alone says of a note, without its records. */
function askCallback(note: BNote) {
    const pass = createLabelWalkPass();
    const list = walkNoteAttributes(note.noteId, pass) ?? [];
    const [ callback ] = NOTIFY_CALLBACKS;
    return callback.getPausedSince({
        noteId: note.noteId,
        readLabel: (name) => {
            const row = list.find(({ attribute }) => attribute.type === "label"
                && attribute.name === name);
            return row ? { value: row.attribute.value, sinceMs: row.sinceMs } : null;
        },
        shared: callback.shared.read(pass)
    });
}

function sortPauses(pauses: readonly ReminderPause[] = []) {
    return [ ...pauses ].sort((a, b) => a.sinceMs - b.sinceMs);
}

function describeSteps(closings: ReminderPause[]) {
    return JSON.stringify(closings.map(({ sinceMs, untilMs }) =>
        [ (sinceMs - START) / HOUR, untilMs === null ? null : (untilMs - START) / HOUR ]));
}

let counter = 0;

/** A pseudo-random sequence, the same in every run. */
function createRandom(seed: number) {
    let state = seed;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
    };
}

/** A write an hour after the one before it. */
function run<T>(write: () => T): T {
    hours++;
    vi.setSystemTime(START + hours * HOUR);
    return getContext().init(write);
}

function createNote(title: string, parentNoteId = "root", noteId?: string) {
    return run(() => notes.createNewNote({
        parentNoteId, title: `${title} ${++counter}`, content: "", type: "text",
        ...noteId ? { noteId, branchId: `${parentNoteId}_${noteId}` } : {}
    }).note);
}

/** A note with a due date that notifies, and the given labels in one write. */
function createTask(labels: Record<string, string> = {}, parentNoteId = "root") {
    const note = createNote("Task", parentNoteId);
    getContext().init(() => {
        for (const [ name, value ] of Object.entries({
            due: "", dueDate: "2026-12-25", ...labels
        })) {
            note.setLabel(name, value);
        }
    });
    return note;
}

function containerNote() {
    return becca.getNoteOrThrow(TASK_STATES_CONTAINER_ID);
}

/** Moves a note as the tree does: a new branch, and the old one deleted. */
function moveNote(note: BNote, from: BNote, to: BNote) {
    const branch = becca.getBranchFromChildAndParent(note.noteId, from.noteId);
    if (!branch) {
        throw new Error("The note is not below its old parent.");
    }
    branchService.moveBranchToNote(branch, to.noteId);
}

/** Changes an attribute in place and saves it, as a script can. */
function saveWith(attribute: BAttribute, fields: Partial<Pick<BAttribute, "name" | "value">>) {
    Object.assign(attribute, fields);
    return attribute.save();
}

/** The values of the closing records of a note in the database, each under its computed ID. */
function recordsOf(note: BNote) {
    const rows = getSql().getRows<{ attributeId: string; value: string; isInheritable: number }>(
        /*sql*/`SELECT attributeId, value, isInheritable FROM attributes
            WHERE noteId = ? AND name = ? AND isDeleted = 0 ORDER BY value`,
        [ note.noteId, RECORD_LABEL ]);
    return rows.flatMap(({ attributeId, value, isInheritable }) => {
        if (!parseClosingRecord(value)) {
            return [];
        }
        expect(attributeId).toBe(getActivationAttributeId(note.noteId, value, false));
        expect(isInheritable).toBe(0);
        return [ value ];
    });
}

function ended(beganMs: number, endedMs = Date.now()) {
    return `closing-ended ${iso(beganMs)} ${iso(endedMs)}`;
}

function began(beganMs: number) {
    return `closing-began ${iso(beganMs)}`;
}

/** Since when the due date of a task is held back, or `null`. */
function closedSince(note: BNote) {
    return readNoteReminders(note.noteId, SETTINGS).reminders[0]?.schedule.pauses
        ?.find(({ untilMs }) => untilMs === null)?.sinceMs ?? null;
}

/** What the pauses of a task say: that it is closed, or that it was. */
function statesOf(note: BNote) {
    return readNoteReminders(note.noteId, SETTINGS).reminders[0]?.schedule.pauses
        ?.map(({ untilMs }) => untilMs === null ? "is closed" : "was closed");
}

function iso(ms: number) {
    return new Date(ms).toISOString();
}
