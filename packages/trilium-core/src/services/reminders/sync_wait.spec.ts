import type { EntityChangeRecord, EntityRow } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import ReminderInstances from "../../test/reminder_instances.js";
import type { SyncInstance } from "../../test/sync_instances.js";
import * as cls from "../context.js";
import eraseService from "../erase.js";
import events from "../events.js";
import hiddenSubtreeService from "../hidden_subtree.js";
import { getLog } from "../log.js";
import notes from "../notes.js";
import { getSql } from "../sql/index.js";
import sqlInit from "../sql_init.js";
import syncUpdateService from "../sync_update.js";
import { createTaskStateNote } from "../task_states.js";
import treeService from "../tree.js";
import reminderHooks, { NO_REMINDER_RULES } from "./hooks.js";
import { PULL_HOLDS_RECORD, PUSH_HOLDS_RECORD, readPushHolds } from "./local_records.js";
import {
    getSyncWait,
    getTouchedNotes,
    isFixedReadName,
    isReminderReadRow,
    subscribeSyncWait,
    SyncWait,
    type SyncWaitEvent,
    type TouchedChange
} from "./sync_wait.js";

const START = Date.UTC(2026, 11, 4, 9, 0, 0, 0);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

let instances: ReminderInstances;

beforeEach(() => {
    instances = new ReminderInstances(START);
});

afterEach(() => {
    instances.dispose();
    vi.restoreAllMocks();
});

describe("the rows that make a note wait", () => {
    it("are the labels that the service reads, template relations and branches", () => {
        for (const name of [ "reminder", "reminder:description", "notificationGroup",
            "reminder:state", "reminder:activated", "archived", "template", "startDate",
            "recurrence", "calendar:startDate", "calendar:recurrence", "due",
            "due:notifyBeforeStart", "dueDate", "dueTime", "taskRecurrence", "taskSeries",
            "taskState" ]) {
            expect(isReminderReadRow("attributes", { type: "label", name }), name).toBe(true);
        }
        for (const name of [ "color", "disabled:reminder", "child:reminder", "deadline" ]) {
            expect(isReminderReadRow("attributes", { type: "label", name }), name).toBe(false);
        }
        expect([ "template", "inherit", "author" ].map((name) =>
            isReminderReadRow("attributes", { type: "relation", name })))
            .toEqual([ true, true, false ]);
        expect(isReminderReadRow("branches", { name: undefined })).toBe(true);
        expect(isReminderReadRow("notes", { type: "label", name: "reminder" })).toBe(false);
        expect(isReminderReadRow("attributes", { type: "label" })).toBe(false);
        expect(isReminderReadRow("attributes", null)).toBe(false);
    });

    it("include a label that a `calendar:` label names as a date of an event", () => {
        const calendar = createNote(instances.server);
        const labelId = addLabel(instances.server, calendar, "calendar:startDate", "deadline",
            true);
        expect(instances.run(instances.server, () =>
            isReminderReadRow("attributes", { type: "label", name: "deadline" }))).toBe(true);

        instances.run(instances.server, () => becca.getAttributeOrThrow(labelId).markAsDeleted());
        expect(instances.run(instances.server, () =>
            isReminderReadRow("attributes", { type: "label", name: "deadline" }))).toBe(false);
    });

    it("name the owners of both rows of an attribute and the children of both rows of a branch",
        () => {
            const date = { type: "label", name: "startDate" };
            const other = { type: "label", name: "color" };
            expect(getTouchedNotes("attributes", { ...date, noteId: "a" },
                { ...other, noteId: "a" })).toEqual([ "a" ]);
            expect(getTouchedNotes("attributes", { ...date, noteId: "a" },
                { ...date, noteId: "b" })).toEqual([ "a", "b" ]);
            expect(getTouchedNotes("attributes", { ...date, noteId: "a" }, null)).toEqual([ "a" ]);
            expect(getTouchedNotes("attributes", null, { ...date, noteId: "c" })).toEqual([ "c" ]);
            expect(getTouchedNotes("attributes", { ...other, noteId: "a" },
                { ...other, noteId: "b" })).toEqual([]);
            expect(getTouchedNotes("branches", { noteId: "d" }, { noteId: "d" })).toEqual([ "d" ]);
            expect(getTouchedNotes("attributes", { ...date }, null)).toEqual([]);
        });
});

describe("the wait of a client", () => {
    it("holds a note that a pull changed, the notes below it and those that take it as template, "
        + "until a run converges", () => {
        const client = instances.create("client");
        const changed = createNote(instances.server);
        const child = createNote(instances.server, changed);
        const consumer = createNote(instances.server);
        const unrelated = createNote(instances.server);
        addRelation(instances.server, consumer, "template", changed);
        instances.converge(client);
        const heard = listen(client);

        addLabel(instances.server, changed, "startDate", "2026-12-16");
        instances.pull(client);
        expect(waiting(client, [ changed, child, consumer, unrelated ]))
            .toEqual([ true, true, true, false ]);
        expect(heard).toEqual([ { kind: "applied", changes: [ expect.objectContaining({
            entityName: "attributes", before: null,
            after: expect.objectContaining({ noteId: changed, name: "startDate" }) }) ] } ]);

        addLabel(client, unrelated, "startDate", "2026-12-17");
        expect(waiting(client, [ unrelated ])).toEqual([ false ]);

        instances.converge(client);
        expect(waiting(client, [ changed, child, consumer ])).toEqual([ false, false, false ]);
        expect(heard.at(-1)).toEqual({ kind: "released" });
        expect(storedRecord(client, PULL_HOLDS_RECORD)).toBe("");
    });

    it("keeps the notes of a pull across a restart, also one whose label was saved again here",
        () => {
            const client = instances.create("client");
            const noteId = createNote(instances.server);
            instances.settle([ client ]);

            const labelId = addLabel(instances.server, noteId, "startDate", "2026-12-16");
            instances.pull(client);
            instances.run(client, () => {
                const label = becca.getAttributeOrThrow(labelId);
                label.value = "2026-12-18";
                label.save();
            });
            instances.restart(client);

            expect(waiting(client, [ noteId ])).toEqual([ true ]);
            instances.converge(client);
            expect(waiting(client, [ noteId ])).toEqual([ false ]);
        });

    it("leaves the set as it was when the transaction of a batch fails", () => {
        const client = instances.create("client");
        const [ held, failed ] = [ createNote(client), createNote(client) ];
        instances.run(client, () => getSql().transactional(() =>
            syncUpdateService.applyPullBatch([ labelRecord(held, "heldLabel01") ], "server")));
        const recordBefore = storedRecord(client, PULL_HOLDS_RECORD);

        expect(() => instances.run(client, () => getSql().transactional(() =>
            syncUpdateService.applyPullBatch([ labelRecord(failed, "failedLabel1"),
                { entityChange: labelRecord(failed, "noRowLabel01").entityChange } ], "server"))))
            .toThrow(/Empty entity row/);

        expect(storedRecord(client, PULL_HOLDS_RECORD)).toBe(recordBefore);
        expect(waiting(client, [ held, failed ])).toEqual([ true, false ]);
        instances.restart(client);
        expect(waiting(client, [ held, failed ])).toEqual([ true, false ]);
    });

    it("keeps exactly the 5,000 notes of a pull that stopped, after a restart without a network",
        () => {
            const client = instances.create("client");
            const unrelated = createNote(client);
            const execute = vi.spyOn(getSql(), "execute");
            const noteIds: string[] = [];
            for (let batch = 0; batch < 5; batch++) {
                const records = Array.from({ length: 1000 }, (_, index) => {
                    const noteId = `bulk${batch}x${String(index).padStart(4, "0")}`;
                    noteIds.push(noteId);
                    return labelRecord(noteId, `${noteId}L`);
                });
                instances.run(client, () => getSql().transactional(() =>
                    syncUpdateService.applyPullBatch(records, "server")));
            }
            expect(execute.mock.calls.filter(([ , params ]) =>
                params?.includes(PULL_HOLDS_RECORD))).toHaveLength(5);

            instances.restart(client);
            expect(waiting(client, noteIds).every(Boolean)).toBe(true);
            expect(waiting(client, [ unrelated ])).toEqual([ false ]);
        });

    it("saves no set on a database that is not initialized", () => {
        const client = instances.create("client");
        const noteId = createNote(client);
        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);

        instances.run(client, () => getSql().transactional(() =>
            syncUpdateService.applyPullBatch([ labelRecord(noteId, "uninitLabel1") ], "server")));

        expect(storedRecord(client, PULL_HOLDS_RECORD)).toBe("");
        expect(waiting(client, [ noteId ])).toEqual([ false ]);

        vi.mocked(sqlInit.isDbInitialized).mockReturnValue(true);
        instances.run(client, () => getSql().transactional(() =>
            syncUpdateService.applyPullBatch([ labelRecord(noteId, "initLabel001") ], "server")));
        expect(waiting(client, [ noteId ])).toEqual([ true ]);
    });

    it("makes every note wait when its record says so, until a run converges", () => {
        const client = instances.create("client");
        const noteId = createNote(client);
        setRecord(client, PULL_HOLDS_RECORD, "*");
        instances.restart(client);

        expect(waiting(client, [ noteId, "noteThatDoesNotExist" ])).toEqual([ true, true ]);
        instances.run(client, () => syncUpdateService.applyPullBatch(
            [ labelRecord(noteId, "allLabel0001") ], "server"));
        expect(storedRecord(client, PULL_HOLDS_RECORD)).toBe("*");

        instances.converge(client);
        expect(waiting(client, [ noteId ])).toEqual([ false ]);
        expect(storedRecord(client, PULL_HOLDS_RECORD)).toBe("");
    });

    it("walks a cycle of templates once, and holds every note of it", () => {
        const client = instances.create("client");
        const [ first, second ] = [ createNote(client), createNote(client) ];
        const below = createNote(client, first);
        addRelation(client, first, "template", second);
        addRelation(client, second, "inherit", first);
        addRelation(client, first, "author", below);
        instances.run(client, () => syncUpdateService.applyPullBatch(
            [ labelRecord("elsewhere01", "elsewhereL01") ], "server"));

        expect(waiting(client, [ first, second, below ])).toEqual([ false, false, false ]);
        instances.run(client, () => syncUpdateService.applyPullBatch(
            [ labelRecord(second, "secondLabel1") ], "server"));
        expect(waiting(client, [ first, second, below ])).toEqual([ true, true, true ]);
    });
});

describe("the wait for a change of the task states", () => {
    /** A definition, a note from which it takes a label, and notes with a state and without. */
    function createStates(client: SyncInstance) {
        const { server } = instances;
        // As the hidden subtree has them.
        instances.run(server, () => hiddenSubtreeService.checkHiddenSubtree());
        const definition = instances.run(server, () => createTaskStateNote({
            name: "paid", title: "Paid", markdownSymbol: "", isCompleted: false, color: "",
            icon: "bx bx-check"
        }).noteId);
        const source = createNote(server);
        addRelation(server, definition, "inherit", source);
        const project = createNote(server);
        const [ own, inherited, plain ] = [ createNote(server), createNote(server, project),
            createNote(server) ];
        addLabel(server, own, "taskState", "paid");
        addLabel(server, project, "taskState", "doing", true);
        instances.converge(client);
        const notes = [ own, inherited, plain ];
        expect(waiting(client, notes)).toEqual([ false, false, false ]);
        return { definition, source, notes };
    }

    it("holds the tasks with a state on a client, until a run converges", () => {
        const client = instances.create("client");
        const { server } = instances;
        const { definition, source, notes } = createStates(client);
        const changes: (() => void)[] = [
            () => addLabel(server, definition, "isCompleted", "true"),
            () => addLabel(server, source, "isCompleted", "true"),
            () => addRelation(server, definition, "template", source),
            () => instances.run(server, () => treeService.sortNotes("_taskStates", "title", true))
        ];
        for (const [ index, change ] of changes.entries()) {
            change();
            instances.pull(client);
            expect(waiting(client, notes), String(index)).toEqual([ true, true, false ]);
            instances.restart(client);
            expect(waiting(client, notes), String(index)).toEqual([ true, true, false ]);
            instances.converge(client);
            expect(waiting(client, notes), String(index)).toEqual([ false, false, false ]);
        }

        addLabel(server, definition, "color", "red");
        instances.pull(client);
        expect(waiting(client, notes)).toEqual([ false, false, false ]);
    });

    it("holds them on the server and on another client, whose list names the parent alone", () => {
        const [ client, other ] = [ instances.create("client"), instances.create("other") ];
        const { definition, source, notes } = createStates(client);
        instances.converge(other);

        addLabel(client, source, "isCompleted", "true");
        instances.push(client);
        expect(waiting(instances.server, notes)).toEqual([ true, true, false ]);
        expect(heldList("other").notes?.map(([ noteId ]) => noteId)).toEqual([ "_taskStates" ]);
        instances.pull(other);
        expect(waiting(other, notes)).toEqual([ true, true, false ]);
        expect(waiting(other, [ definition ])).toEqual([ true ]);

        release(client, client.lastSyncedPush);
        expect(waiting(instances.server, notes)).toEqual([ false, false, false ]);
        instances.converge(other);
        expect(waiting(other, notes)).toEqual([ false, false, false ]);
    });
});

describe("the wait of a sync server", () => {
    it("holds the notes of a pushed batch until the pusher completes past its position", () => {
        const client = instances.create("client");
        const noteId = createNote(instances.server);
        instances.settle([ client ]);
        const heard = listen(instances.server);

        addLabel(client, noteId, "reminder", "off");
        instances.push(client);
        const position = client.lastSyncedPush;
        expect(waiting(instances.server, [ noteId ])).toEqual([ true ]);
        expect(instances.run(instances.server, () => readPushHolds())).toEqual([ {
            instanceId: "client", position, endMs: START + HOUR, noteIds: [ noteId ]
        } ]);
        expect(heard).toEqual([ expect.objectContaining({ kind: "applied" }) ]);

        release(client, position - 1);
        expect(waiting(instances.server, [ noteId ])).toEqual([ true ]);
        release(client, position);
        expect(waiting(instances.server, [ noteId ])).toEqual([ false ]);
        expect(heard.at(-1)).toEqual({ kind: "released" });
        const holdsAfter = storedRecord(instances.server, PUSH_HOLDS_RECORD);

        release(client, position);
        expect(storedRecord(instances.server, PUSH_HOLDS_RECORD)).toBe(holdsAfter);
        expect(heard.filter(({ kind }) => kind === "released")).toHaveLength(1);
    });

    it("fails a push whose hold cannot be written, and keeps none of its rows", () => {
        const client = instances.create("client");
        const noteId = createNote(instances.server);
        instances.settle([ client ]);
        const labelId = addLabel(client, noteId, "startDate", "2026-12-16");
        instances.run(instances.server, () => getSql().execute(
            "DELETE FROM options WHERE name = ?", [ PUSH_HOLDS_RECORD ]));

        expect(() => instances.push(client)).toThrow();
        expect(instances.run(instances.server, () => getSql().getValue(
            "SELECT 1 FROM attributes WHERE attributeId = ?", [ labelId ]))).toBeUndefined();
    });

    it("keeps its holds across a restart, until their hour ends", () => {
        const client = instances.create("client");
        const noteId = createNote(instances.server);
        instances.settle([ client ]);

        addLabel(client, noteId, "startDate", "2026-12-16");
        instances.push(client);
        instances.restart(instances.server);
        expect(waiting(instances.server, [ noteId ])).toEqual([ true ]);
        expect(nextEnd(instances.server)).toBe(START + HOUR);

        instances.advance(HOUR);
        expect(waiting(instances.server, [ noteId ])).toEqual([ false ]);
        expect(nextEnd(instances.server)).toBeNull();
    });

    it("keeps the holds of a later run when the completion of an earlier one arrives late", () => {
        const client = instances.create("client");
        const [ first, second ] = [ createNote(instances.server), createNote(instances.server) ];
        instances.settle([ client ]);

        addLabel(client, first, "startDate", "2026-12-16");
        instances.push(client);
        const runOne = client.lastSyncedPush;
        addLabel(client, second, "startDate", "2026-12-17");
        instances.push(client);

        release(client, runOne);
        expect(waiting(instances.server, [ first, second ])).toEqual([ false, true ]);
        release(client, runOne);
        expect(waiting(instances.server, [ first, second ])).toEqual([ false, true ]);
    });

    it("drops the holds whose hour ended at a completion that releases nothing, silently", () => {
        const client = instances.create("client");
        const noteId = createNote(instances.server);
        instances.settle([ client ]);
        addLabel(client, noteId, "startDate", "2026-12-16");
        instances.push(client);
        instances.advance(HOUR + MINUTE);
        const heard = listen(instances.server);

        release(client, 0);
        expect(storedRecord(instances.server, PUSH_HOLDS_RECORD)).toBe("");
        expect(heard).toEqual([]);
    });

    it("compacts the holds whose hour ended when it holds a new batch", () => {
        const client = instances.create("client");
        const [ first, second ] = [ createNote(instances.server), createNote(instances.server) ];
        instances.settle([ client ]);
        addLabel(client, first, "startDate", "2026-12-16");
        instances.push(client);

        instances.advance(HOUR + MINUTE);
        addLabel(client, second, "startDate", "2026-12-17");
        instances.push(client);

        expect(instances.run(instances.server, () => readPushHolds().map(({ noteIds }) => noteIds)))
            .toEqual([ [ second ] ]);
    });
});

describe("the list of held notes", () => {
    it("names the holds of the other instances with their time left, once per version", () => {
        const [ a, b ] = [ instances.create("a"), instances.create("b") ];
        const noteId = createNote(instances.server);
        instances.settle([ a, b ]);

        addLabel(a, noteId, "startDate", "2026-12-16");
        instances.push(a);
        instances.advance(10 * MINUTE);

        const forB = heldList(b.name);
        expect(forB.notes).toEqual([ [ noteId, 50 * MINUTE ] ]);
        expect(heldList(a.name).notes).toEqual([]);
        expect(heldList(b.name, forB.version)).toEqual({ version: forB.version });

        instances.advance(HOUR);
        const ended = heldList(b.name, forB.version);
        expect(ended.version).not.toBe(forB.version);
        expect(ended.notes).toEqual([]);
    });

    it("holds a note on a client for the server, across a restart, and releases it after the "
        + "list drops it, with a converged run whose pull brought nothing", () => {
        const [ a, b ] = [ instances.create("a"), instances.create("b") ];
        const noteId = createNote(instances.server);
        instances.settle([ a, b ]);

        // Case 26: A pushes half of its save and stops; B syncs fully with the server.
        addLabel(a, noteId, "startDate", "2026-12-16");
        instances.push(a);
        instances.converge(b);
        expect(waiting(b, [ noteId ])).toEqual([ true ]);
        instances.restart(b);
        expect(waiting(b, [ noteId ])).toEqual([ true ]);
        expect(nextEnd(b)).toBe(START + HOUR);

        instances.converge(a);
        const page = instances.fetchPage(b);
        expect(page.lastId).toBeNull();
        instances.arrive(b, page);
        instances.commit(b, page);
        expect(waiting(b, [ noteId ])).toEqual([ true ]);
        expect(nextEnd(b)).toBeNull();

        instances.converge(b);
        expect(waiting(b, [ noteId ])).toEqual([ false ]);
    });

    it("keeps a dropped hold until a run converges, whatever its end", () => {
        for (const listAfterEnd of [ false, true ]) {
            const [ a, b ] = [ instances.create(`a${listAfterEnd}`),
                instances.create(`b${listAfterEnd}`) ];
            const noteId = createNote(instances.server);
            instances.settle([ a, b ]);
            const description = addLabel(a, noteId, "reminder:description", "first");
            instances.push(a);
            // B converges with the server, whose list still names the note.
            instances.converge(b);
            expect(waiting(b, [ noteId ]), String(listAfterEnd)).toEqual([ true ]);
            const event = listen(b);

            // Case 30: A completes with the opt-out, and B's pull stops before its page.
            instances.advance(listAfterEnd ? HOUR + MINUTE : HOUR - MINUTE);
            instances.run(a, () => becca.getAttributeOrThrow(description).markAsDeleted());
            addLabel(a, noteId, "reminder", "off");
            instances.converge(a);
            instances.arrive(b, instances.fetchPage(b));
            expect(event.at(-1), String(listAfterEnd)).toEqual({ kind: "grew" });

            instances.advance(2 * HOUR);
            expect(waiting(b, [ noteId ]), String(listAfterEnd)).toEqual([ true ]);
            instances.restart(b);
            expect(waiting(b, [ noteId ]), String(listAfterEnd)).toEqual([ true ]);

            instances.converge(b);
            expect(waiting(b, [ noteId ]), String(listAfterEnd)).toEqual([ false ]);
        }
    });

    it("ends a hold that the list still names at its end, without a run", () => {
        const [ a, b ] = [ instances.create("a"), instances.create("b") ];
        const noteId = createNote(instances.server);
        instances.settle([ a, b ]);
        instances.converge(b);
        addLabel(a, noteId, "startDate", "2026-12-16");
        instances.push(a);
        instances.arrive(b, instances.fetchPage(b));

        expect(waiting(b, [ noteId ])).toEqual([ true ]);
        instances.advance(HOUR);
        expect(waiting(b, [ noteId ])).toEqual([ false ]);
    });

    it("lets the list of another server replace the record, the old notes waiting", () => {
        const [ a, b ] = [ instances.create("a"), instances.create("b") ];
        const noteId = createNote(instances.server);
        instances.settle([ a, b ]);
        instances.converge(b);
        addLabel(a, noteId, "startDate", "2026-12-16");
        instances.push(a);
        instances.arrive(b, instances.fetchPage(b));

        instances.run(b, () => getSyncWait().takeHeldList("otherServer",
            { version: "other.1", notes: [] }));
        expect(instances.run(b, () => getSyncWait().getHeldListVersion("otherServer")))
            .toBe("other.1");
        expect(instances.run(b, () => getSyncWait().getHeldListVersion("server"))).toBeNull();
        instances.advance(2 * HOUR);
        expect(waiting(b, [ noteId ])).toEqual([ true ]);

        instances.run(b, () => events.emit(events.SYNC_CONVERGED));
        expect(waiting(b, [ noteId ])).toEqual([ false ]);
    });

    it("bounds what a list names to an hour, and leaves out a pair it cannot read", () => {
        const b = instances.create("b");
        instances.run(b, () => getSyncWait().takeHeldList("server", { version: "v1",
            notes: [ [ "far", 10 * HOUR ], [ "past", -MINUTE ],
                [ 5, 1 ] as unknown as [ string, number ] ] }));

        expect(nextEnd(b)).toBe(START + HOUR);
        expect(waiting(b, [ "far", "past", "5" ])).toEqual([ true, false, false ]);
        instances.run(b, () => getSyncWait().takeHeldList("server", { version: "v1" }));
        expect(waiting(b, [ "far" ])).toEqual([ true ]);
    });
});

describe("the changes that count by both of their rows", () => {
    it.each([ "push", "pull" ] as const)("hold a note after a %s of a description renamed in "
        + "place, a label moved to another note and an erasure", (direction) => {
        const writer = instances.create("writer");
        const reader = direction === "push" ? instances.server : instances.create("reader");
        const [ renamed, from, to, erased ] = [ 1, 2, 3, 4 ].map(() =>
            createNote(instances.server));
        const description = addLabel(instances.server, renamed, "reminder:description", "x");
        const moved = addLabel(instances.server, from, "startDate", "2026-12-16");
        const toErase = addLabel(instances.server, erased, "startDate", "2026-12-17");
        instances.settle(direction === "push" ? [ writer ] : [ writer, reader ]);
        if (direction === "pull") {
            instances.converge(reader);
        }

        instances.run(writer, () => {
            const label = becca.getAttributeOrThrow(description);
            label.name = "notReadByTheService";
            label.save();
            const date = becca.getAttributeOrThrow(moved);
            date.noteId = to;
            date.save();
            becca.getAttributeOrThrow(toErase).markAsDeleted();
            eraseService.eraseDeletedNotesNow();
        });
        instances.push(writer);
        if (direction === "pull") {
            instances.pull(reader);
        }

        expect(waiting(reader, [ renamed, from, to, erased ])).toEqual([ true, true, true, true ]);
    });
});

describe("an instance of an older version", () => {
    it("keeps no hold, gives no list and takes none", () => {
        const [ a, b ] = [ instances.create("a"), instances.create("b") ];
        const noteId = createNote(instances.server);
        instances.settle([ a, b ]);
        instances.converge(b);
        const older = new Set<SyncInstance>([ instances.server ]);
        const run = instances.run.bind(instances);
        instances.run = <T>(instance: SyncInstance, fn: () => T) =>
            run(instance, () => older.has(instance) ? withoutReminderRules(fn) : fn());

        // An older server holds nothing for a push, lists nothing and takes no completion.
        addLabel(a, noteId, "startDate", "2026-12-16");
        instances.push(a);
        const page = instances.fetchPage(b);
        expect(page.holds).toBeUndefined();
        instances.arrive(b, page);
        instances.converge(a);
        expect(waiting(instances.server, [ noteId ])).toEqual([ false ]);

        // An older client takes neither the rows nor the list into a wait.
        older.clear();
        older.add(b);
        addLabel(a, noteId, "endDate", "2026-12-17");
        instances.push(a);
        instances.pull(b);
        expect(instances.getWait(b).isNoteWaiting(noteId, Date.now())).toBe(false);
    });
});

describe("the listeners of the wait", () => {
    it("hear each change until they unsubscribe, and a throwing one fails no batch", () => {
        const client = instances.create("client");
        const wait = instances.getWait(client);
        const heard: SyncWaitEvent[] = [];
        const unsubscribe = wait.subscribe((event) => heard.push(event));
        wait.subscribe(() => {
            throw new Error("A listener failed.");
        });
        const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});

        instances.run(client, () => syncUpdateService.applyPullBatch(
            [ labelRecord("heardNote01", "heardLabel1") ], "server"));
        expect(heard).toHaveLength(1);
        expect(error).toHaveBeenCalledWith(expect.not.stringContaining("heardNote01"));

        unsubscribe();
        instances.converge(client);
        expect(heard).toHaveLength(1);
    });

    it("are not called for a batch without a change that counts", () => {
        const client = instances.create("client");
        const heard = listen(client);
        const noteId = createNote(client);

        instances.run(client, () => syncUpdateService.applyPullBatch(
            [ labelRecord(noteId, "colorLabel01", "color") ], "server"));
        instances.run(client, () => getSyncWait().takePushBatch("other", 5, []));
        instances.run(client, () => getSyncWait().releasePush("other", 5));
        expect(heard).toEqual([]);
        expect(waiting(client, [ noteId ])).toEqual([ false ]);

        instances.run(client, () => syncUpdateService.applyPullBatch(
            [ labelRecord(noteId, "dateLabel001") ], "server"));
        expect(heard).toEqual([ expect.objectContaining({ kind: "applied" }) ]);
    });
});

describe("isFixedReadName", () => {
    it("names the labels and relations that the reader reads, aliases left out", () => {
        expect([ isFixedReadName("label", "reminder"), isFixedReadName("label", "startDate"),
            isFixedReadName("label", "calendar:startDate"), isFixedReadName("relation", "inherit"),
            isFixedReadName("relation", "imageLink"), isFixedReadName("label", "color"),
            isFixedReadName("relation", "reminder") ])
            .toEqual([ true, true, true, true, false, false, false ]);
    });
});

describe("the rows of a batch", () => {
    it("reach a listener of rows, both rows of every change, before the wait counts them", () => {
        const client = instances.create("client");
        const rows: TouchedChange[][] = [];
        const unsubscribe = instances.getWait(client)
            .subscribeRows((changes) => rows.push(changes));
        const heard = listen(client);
        const noteId = createNote(client);

        instances.run(client, () => syncUpdateService.applyPullBatch(
            [ labelRecord(noteId, "colorLabel02", "color") ], "server"));
        expect(rows).toEqual([ [ expect.objectContaining({ entityName: "attributes",
            before: null, after: expect.objectContaining({ name: "color" }) }) ] ]);
        expect(heard).toEqual([]);

        const deleted = labelRecord(noteId, "colorLabel02", "color");
        const laterDate = "2026-12-04 09:00:00.000Z";
        instances.run(client, () => syncUpdateService.applyPullBatch([ {
            entityChange: { ...deleted.entityChange, changeId: "chgDeleted01",
                utcDateChanged: laterDate },
            entity: { ...deleted.entity, isDeleted: 1, utcDateModified: laterDate } as unknown as
                EntityRow
        } ], "server"));
        expect(rows[1]).toEqual([ expect.objectContaining({
            before: expect.objectContaining({ name: "color", noteId }) }) ]);
        expect(heard).toEqual([]);

        const pushed: TouchedChange = { entityName: "branches", before: null,
            after: { branchId: "b1", noteId, parentNoteId: "root", notePosition: 0, prefix: null,
                isExpanded: false, utcDateModified: "2026-12-04 08:00:00.000Z" } };
        instances.run(client, () => getSyncWait().takePushBatch("other", 5, [ pushed ]));
        expect(rows[2]).toEqual([ pushed ]);
        expect(heard).toEqual([ expect.objectContaining({ kind: "applied" }) ]);

        unsubscribe();
        instances.run(client, () => getSyncWait().takePushBatch("other", 6, [ pushed ]));
        expect(rows).toHaveLength(3);
        const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        instances.getWait(client).subscribeRows(() => {
            throw new Error("A listener of rows failed.");
        });
        instances.run(client, () => getSyncWait().takePushBatch("other", 7, [ pushed ]));
        expect(error).toHaveBeenCalledWith(expect.stringContaining("failed: internal."));
    });
});

describe("the end of a converged run", () => {
    it("reaches the wait of the process through one subscription", () => {
        const subscribe = vi.spyOn(events, "subscribe");
        subscribeSyncWait();
        expect(subscribe).not.toHaveBeenCalled();
    });
});

describe("a new wait", () => {
    it("reads the records of the database that is active when it is first used", () => {
        const client = instances.create("client");
        setRecord(client, PULL_HOLDS_RECORD, ",\"recordNote1\"");
        const wait = new SyncWait();

        expect(instances.run(client, () => wait.isNoteWaiting("recordNote1", Date.now())))
            .toBe(true);
        expect(wait.getNextEndMs(Date.now())).toBeNull();
    });
});

/** Runs `fn` with the rules of an instance without the reminder code. */
function withoutReminderRules<T>(fn: () => T): T {
    const installed = { ...reminderHooks };
    Object.assign(reminderHooks, NO_REMINDER_RULES);
    try {
        return fn();
    } finally {
        Object.assign(reminderHooks, installed);
    }
}

function createNote(instance: SyncInstance, parentNoteId = "root"): string {
    return instances.run(instance, () => notes.createNewNote({
        parentNoteId, title: "wait", content: "", type: "text"
    }).note.noteId);
}

function addLabel(
    instance: SyncInstance, noteId: string, name: string, value = "", isInheritable = false
): string {
    return instances.run(instance, () =>
        becca.getNoteOrThrow(noteId).addLabel(name, value, isInheritable).attributeId);
}

function addRelation(instance: SyncInstance, noteId: string, name: string, targetId: string) {
    instances.run(instance, () => becca.getNoteOrThrow(noteId).addRelation(name, targetId));
}

function waiting(instance: SyncInstance, noteIds: string[]) {
    return instances.run(instance, () =>
        noteIds.map((noteId) => getSyncWait().isNoteWaiting(noteId, Date.now())));
}

function nextEnd(instance: SyncInstance) {
    return instances.run(instance, () => getSyncWait().getNextEndMs(Date.now()));
}

function heldList(askingInstanceId: string, version?: string) {
    return instances.run(instances.server, () =>
        getSyncWait().getHeldList(askingInstanceId, version));
}

function release(client: SyncInstance, position: number) {
    instances.run(instances.server, () => getSyncWait().releasePush(client.name, position));
}

function listen(instance: SyncInstance) {
    const heard: SyncWaitEvent[] = [];
    instances.getWait(instance).subscribe((event) => heard.push(event));
    return heard;
}

function storedRecord(instance: SyncInstance, name: string) {
    return instances.run(instance, () => getSql().getValue<string>(
        "SELECT value FROM options WHERE name = ?", [ name ]));
}

function setRecord(instance: SyncInstance, name: string, value: string) {
    instances.run(instance, () => getSql().execute(
        "UPDATE options SET value = ? WHERE name = ?", [ value, name ]));
}

/** A label row as a pull brings it. */
function labelRecord(noteId: string, attributeId: string, name = "startDate"): EntityChangeRecord {
    const utcDate = "2026-12-04 08:00:00.000Z";
    return {
        entityChange: {
            entityName: "attributes", entityId: attributeId, hash: "pulled", isErased: false,
            isSynced: true, utcDateChanged: utcDate, changeId: `chg${attributeId}`,
            instanceId: "server", componentId: "spec"
        },
        entity: {
            attributeId, noteId, type: "label", name, value: "2026-12-16", position: 0,
            isInheritable: 0, isDeleted: 0, utcDateModified: utcDate
        } as unknown as EntityRow
    };
}
