import type { EntityChange } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import SyncInstances, { type SyncInstance } from "../../test/sync_instances.js";
import consistencyChecks from "../consistency_checks.js";
import entityChangesService from "../entity_changes.js";
import { getLog } from "../log.js";
import notes from "../notes.js";
import { getSql } from "../sql/index.js";
import { parseActivationRecord } from "./activation.js";
import reminderHooks, { NO_REMINDER_RULES, type ReminderHooks } from "./hooks.js";
import { getActivationAttributeId, getStateAttributeId } from "./identity.js";
import { readState, type ReminderState, writeState } from "./state.js";

const START = Date.UTC(2026, 11, 4, 9, 0, 0, 0);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const KEY = "k3Jd82LmQp0x";

let instances: SyncInstances;
let olderVersions: Set<SyncInstance>;

beforeEach(() => {
    instances = new SyncInstances(START);
    olderVersions = new Set();
    const run = instances.run.bind(instances);
    instances.run = <T>(instance: SyncInstance, fn: () => T) => run(instance, () =>
        olderVersions.has(instance) ? withRules(NO_REMINDER_RULES, fn) : fn());
});

afterEach(() => {
    instances.dispose();
    vi.restoreAllMocks();
});

describe("the state label in sync", () => {
    it.each([ "a", "b" ])("keeps one of two answers with one at, when %s syncs first", (first) => {
        const a = instances.create("a");
        const b = instances.create("b");
        const noteId = createNote(instances.server);
        instances.settle([ a, b ]);

        answer(a, noteId, snooze(START));
        answer(b, noteId, dismissal(START));
        for (const client of first === "a" ? [ a, b ] : [ b, a ]) {
            instances.sync(client);
        }
        instances.settle([ a, b ]);

        for (const instance of [ instances.server, a, b ]) {
            expect(stateOf(instance, noteId), instance.name).toEqual(snooze(START));
        }
        expect(instances.sync(a) + instances.sync(b)).toBe(0);
        expectConverged([ a, b ]);
    });

    it.each([
        [ "an older server", "the newer client" ],
        [ "an older server", "the older client" ],
        [ "a newer server", "the newer client" ],
        [ "a newer server", "the older client" ]
    ])("keeps a Dismiss against a Snooze that an older client saved again later, through %s, "
        + "when %s uploads first", (server, first) => {
        const a = instances.create("a");
        const older = instances.create("older");
        olderVersions.add(older);
        if (server === "an older server") {
            olderVersions.add(instances.server);
        }
        const noteId = createNote(instances.server);
        instances.settle([ a, older ]);

        answer(a, noteId, snooze(START));
        instances.settle([ a, older ]);
        instances.advance(MINUTE);
        answer(a, noteId, dismissal(START + MINUTE));
        instances.advance(MINUTE);
        saveAgain(older, getStateAttributeId(noteId, KEY));
        for (const client of first === "the newer client" ? [ a, older ] : [ older, a ]) {
            instances.sync(client);
        }
        instances.settle([ a, older ]);

        for (const instance of [ instances.server, a, older ]) {
            expect(stateOf(instance, noteId), instance.name).toEqual(dismissal(START + MINUTE));
        }
        expectConverged([ a, older ]);
    });

    it("dates a winner one millisecond after a row that an older server holds ahead", () => {
        const a = instances.create("a");
        olderVersions.add(instances.server);
        instances.server.clockOffsetMs = 2 * MINUTE;
        const noteId = createNote(instances.server);
        const attributeId = getStateAttributeId(noteId, KEY);
        instances.settle([ a ]);

        answer(a, noteId, snooze(START));
        instances.sync(a);
        instances.advance(MINUTE);
        answer(a, noteId, dismissal(START + MINUTE));
        const serverDate = saveAgain(instances.server, attributeId);
        expect(serverDate).toBe(utcDate(START + 3 * MINUTE));

        instances.sync(a);
        expect(instances.run(a, () => changeOf(attributeId)).utcDateChanged)
            .toBe(utcDate(START + 3 * MINUTE + 1));
        instances.push(a);

        for (const instance of [ instances.server, a ]) {
            expect(stateOf(instance, noteId), instance.name).toEqual(dismissal(START + MINUTE));
        }
        expectConverged([ a ]);

        instances.advance(3 * MINUTE);
        instances.run(a, () => becca.getAttributeOrThrow(attributeId).markAsDeleted());
        instances.settle([ a ]);
        for (const instance of [ instances.server, a ]) {
            expect(stateOf(instance, noteId), instance.name).toBeNull();
        }
        expectConverged([ a ]);
    });

    it("keeps a later answer against an earlier one from a pull, and queues it again", () => {
        const a = instances.create("a");
        const b = instances.create("b");
        const noteId = createNote(instances.server);
        const stateId = getStateAttributeId(noteId, KEY);
        instances.settle([ a, b ]);

        answer(b, noteId, snooze(START));
        instances.sync(b);
        instances.advance(MINUTE);
        answer(a, noteId, dismissal(START + MINUTE));
        const changeBefore = instances.run(a, () => changeOf(stateId).id ?? 0);
        instances.pull(a);

        expect(stateOf(a, noteId)).toEqual(dismissal(START + MINUTE));
        expect(instances.run(a, () => changeOf(stateId).id)).toBeGreaterThan(changeBefore);
        instances.settle([ a, b ]);
        for (const instance of [ instances.server, a, b ]) {
            expect(stateOf(instance, noteId), instance.name).toEqual(dismissal(START + MINUTE));
        }
        expectConverged([ a, b ]);
    });

    it("keeps a state far ahead until a backend script deletes it", () => {
        const a = instances.create("a");
        const noteId = createNote(instances.server);
        instances.settle([ a ]);
        const forged = { ...dismissal(START), occurrence: "9999-12-31" };

        instances.run(a, () => writeState(noteId, forged));
        instances.settle([ a ]);
        instances.advance(MINUTE);
        expect(instances.run(instances.server, () =>
            writeState(noteId, dismissal(START + MINUTE)))).toBe(false);
        instances.settle([ a ]);
        expect(stateOf(a, noteId)).toEqual(forged);

        instances.run(a, () =>
            becca.getAttributeOrThrow(getStateAttributeId(noteId, KEY)).markAsDeleted());
        instances.settle([ a ]);
        expect(stateOf(instances.server, noteId)).toBeNull();
    });
});

describe("activation records in sync", () => {
    it.each([ "this version", "an older version" ])(
        "are written by the receiver as by the remover, which is of %s",
        (version) => {
            const a = instances.create("a");
            const b = instances.create("b");
            if (version === "an older version") {
                olderVersions.add(a);
            }
            const kept = createNote(instances.server);
            instances.run(instances.server, () =>
                becca.getNoteOrThrow(kept).addLabel("reminder", "off", true));
            instances.settle([ a, b ]);

            instances.advance(MINUTE);
            const unseen = createNote(a);
            instances.run(a, () => {
                becca.getNoteOrThrow(kept).getOwnedLabels("reminder")[0].markAsDeleted();
                becca.getNoteOrThrow(unseen).addLabel("archived").markAsDeleted();
            });
            instances.settle([ a, b ]);

            const time = iso(START + MINUTE);
            for (const instance of [ instances.server, a, b ]) {
                expect(recordsOf(instance, kept), instance.name)
                    .toEqual([ `longhand inheritable ${time}` ]);
                expect(recordsOf(instance, unseen), instance.name).toEqual([ `all ${time}` ]);
            }
            expectConverged([ a, b ]);
        }
    );

    it.each([ 1000, 1 ])("are written for the deletion of a template, in batches of %i",
        async (batchSize) => {
        // The first check records the change of `adminUserId`, which `seedAdminUser()` leaves out.
        await checkConsistency(instances.server);
        const a = instances.create("a");
        olderVersions.add(a);
        const folder = createNote(instances.server);
        const template = createNote(instances.server, folder);
        const consumer = createNote(instances.server);
        instances.run(instances.server, () => {
            becca.getNoteOrThrow(folder).addLabel("reminder", "off", true);
            becca.getNoteOrThrow(template).addLabel("archived");
            becca.getNoteOrThrow(consumer).addRelation("template", template);
        });
        instances.settle([ a ]);

        instances.advance(MINUTE);
        instances.run(a, () => becca.getNoteOrThrow(template).deleteNote());
        instances.push(a, { batchSize });

        const time = iso(START + MINUTE);
        expect(recordsOf(instances.server, consumer))
            .toEqual([ `all ${time}`, `longhand inheritable ${time}` ]);
        expect(recordsOf(instances.server, template)).toEqual([]);
        expect(await checkConsistency(instances.server)).toEqual([
            "All consistency checks passed with no errors detected"
        ]);
    });

    it("are written by a receiver that never had the deleted template or its consumer", () => {
        const a = instances.create("a");
        const b = instances.create("b");
        olderVersions.add(a);
        const folder = createNote(a);
        const template = createNote(a, folder);
        const consumer = createNote(a);
        instances.run(a, () => {
            becca.getNoteOrThrow(folder).addLabel("reminder", "off", true);
            becca.getNoteOrThrow(template).addLabel("archived");
            becca.getNoteOrThrow(consumer).addRelation("template", template);
        });
        instances.advance(MINUTE);
        instances.run(a, () => becca.getNoteOrThrow(template).deleteNote());

        instances.push(a);
        instances.pull(b);

        const time = iso(START + MINUTE);
        for (const instance of [ instances.server, b ]) {
            expect(recordsOf(instance, consumer), instance.name)
                .toEqual([ `all ${time}`, `longhand inheritable ${time}` ]);
        }
    });

    it.each([ 1000, 1 ])(
        "are written for a label that arrives before the branch and the row of its note, "
            + "in batches of %i",
        (batchSize) => {
            const a = instances.create("a");
            const b = instances.create("b");
            olderVersions.add(a);
            const noteId = createNote(a);
            instances.advance(MINUTE);
            instances.run(a, () => {
                const note = becca.getNoteOrThrow(noteId);
                note.addLabel("reminder", "off").markAsDeleted();
                note.title = "Renamed";
                note.save();
                const branch = note.getParentBranches()[0];
                branch.prefix = "moved";
                branch.save();
            });

            instances.push(a, { batchSize });
            instances.pull(b, { batchSize });

            for (const instance of [ instances.server, b ]) {
                expect(recordsOf(instance, noteId), instance.name)
                    .toEqual([ `longhand ${iso(START + MINUTE)}` ]);
                expect(instances.run(instance, () => getSql().getValue(/*sql*/`SELECT position
                    FROM attributes WHERE noteId = ? AND name = 'reminder:activated'`,
                [ noteId ])), instance.name).toBe(0);
            }
        }
    );

    it("are not written for a label of a virtual note that a peer sends and removes", () => {
        const a = instances.create("a");
        const virtualNoteId = instances.run(instances.server, () =>
            Object.values(becca.notes).find((note) => note.isVirtual)?.noteId ?? "");
        expect(virtualNoteId).not.toBe("");
        const attributeId = "virtualOptOut";
        writeRawLabel(a, { attributeId, noteId: virtualNoteId, name: "reminder", value: "off" });
        instances.push(a);
        instances.advance(MINUTE);
        writeRawLabel(a, {
            attributeId, noteId: virtualNoteId, name: "reminder", value: "off", isDeleted: 1
        });

        instances.push(a);

        expect(instances.run(instances.server, () => getSql().getValue(
            "SELECT isDeleted FROM attributes WHERE attributeId = ?", [ attributeId ]))).toBe(1);
        expect(recordsOf(instances.server, virtualNoteId)).toEqual([]);
    });

    it("fail a batch when one cannot be written, and nothing of the batch stays", () => {
        const a = instances.create("a");
        const noteId = createNote(instances.server);
        const label = instances.run(instances.server, () =>
            becca.getNoteOrThrow(noteId).addLabel("reminder", "off").attributeId);
        instances.settle([ a ]);
        instances.advance(MINUTE);
        instances.run(a, () => becca.getAttributeOrThrow(label).markAsDeleted());
        const rowOnServer = () => instances.run(instances.server, () => [
            getSql().getValue("SELECT isDeleted FROM attributes WHERE attributeId = ?", [ label ]),
            changeOf(label).changeId
        ]);
        const before = rowOnServer();
        vi.spyOn(reminderHooks, "recordRemoval").mockImplementation(() => {
            throw new Error("The disk is full.");
        });

        expect(() => instances.push(a)).toThrow(/disk/);
        expect(rowOnServer()).toEqual(before);
    });

    it("are all, inheritable, for a relation of a group past the limits, made elsewhere", () => {
        const a = instances.create("a");
        olderVersions.add(a);
        const [ deleted, repointed ] = [ createRing(instances.server, 51),
            createRing(instances.server, 51) ];
        const crowded = createRing(instances.server, 40);
        const outside = createNote(instances.server);
        instances.run(instances.server, () => {
            for (const noteId of crowded) {
                for (let index = 0; index < 12; index++) {
                    becca.getNoteOrThrow(noteId).addLabel(`spec${index}`);
                }
            }
        });
        instances.settle([ a ]);

        instances.advance(MINUTE);
        instances.run(a, () => {
            relationOf(deleted[0]).markAsDeleted();
            relationOf(crowded[0]).markAsDeleted();
            const relation = relationOf(repointed[0]);
            relation.value = outside;
            relation.save();
        });
        instances.push(a);

        const time = iso(START + MINUTE);
        for (const noteId of [ deleted[0], repointed[0], crowded[0] ]) {
            expect(recordsOf(instances.server, noteId)).toEqual([ `all inheritable ${time}` ]);
        }
    });

    it.each([ "the later remover", "the earlier remover" ])(
        "keep the later time of a record of an edge, when %s syncs first",
        (first) => {
            const earlier = instances.create("earlier");
            const later = instances.create("later");
            const noteId = createNote(instances.server);
            const [ firstOff, secondOff ] = instances.run(instances.server, () => {
                const note = becca.getNoteOrThrow(noteId);
                return [
                    note.addLabel("reminder:notifyBeforeEnd", "off"),
                    note.addLabel("reminder:notifyBeforeEnd", "off")
                ].map((label) => label.attributeId);
            });
            instances.settle([ earlier, later ]);

            instances.advance(HOUR);
            instances.run(earlier, () => becca.getAttributeOrThrow(firstOff).markAsDeleted());
            instances.advance(HOUR);
            instances.run(later, () => becca.getAttributeOrThrow(secondOff).markAsDeleted());
            for (const client of first === "the later remover"
                ? [ later, earlier ] : [ earlier, later ]) {
                instances.sync(client);
            }
            instances.settle([ earlier, later ]);

            for (const instance of [ instances.server, earlier, later ]) {
                expect(recordsOf(instance, noteId), instance.name)
                    .toEqual([ `end ${iso(START + 2 * HOUR)}` ]);
            }
            expectConverged([ earlier, later ]);
        }
    );

    it.each([ "the remover of the later opt-out", "the instance that wrote the earlier time" ])(
        "keep the later of two times wherever they meet, when %s syncs first",
        (first) => {
            const earlier = instances.create("earlier");
            const later = instances.create("later");
            const upgraded = instances.create("upgraded");
            olderVersions.add(instances.server);
            olderVersions.add(upgraded);
            const noteId = createNote(instances.server);
            const [ first10, second11 ] = instances.run(instances.server, () => {
                const note = becca.getNoteOrThrow(noteId);
                return [ note.addLabel("reminder", "off"), note.addLabel("reminder", "off") ]
                    .map((label) => label.attributeId);
            });
            instances.settle([ earlier, later, upgraded ]);

            instances.advance(HOUR);
            instances.run(earlier, () => becca.getAttributeOrThrow(first10).markAsDeleted());
            instances.advance(HOUR);
            instances.run(later, () => becca.getAttributeOrThrow(second11).markAsDeleted());
            instances.push(later, { batchSize: 1, maxBatches: 1 });
            instances.pull(upgraded);
            olderVersions.delete(upgraded);
            instances.advance(HOUR);
            instances.push(earlier);
            instances.pull(upgraded);
            expect(recordsOf(upgraded, noteId)).toEqual([ `longhand ${iso(START + HOUR)}` ]);
            expect(instances.run(upgraded, () => changeOf(recordIdOf(noteId)).utcDateChanged))
                .toBe(utcDate(START + 3 * HOUR));

            const clients = [ earlier, later, upgraded ];
            for (const client of first === "the instance that wrote the earlier time"
                ? [ upgraded, later ] : [ later, upgraded ]) {
                instances.sync(client);
            }
            instances.settle(clients);

            for (const instance of [ instances.server, ...clients ]) {
                expect(recordsOf(instance, noteId), instance.name)
                    .toEqual([ `longhand ${iso(START + 2 * HOUR)}` ]);
            }
            expectConverged(clients);
        }
    );
});

let counter = 0;

function createNote(instance: SyncInstance, parentNoteId = "root") {
    counter++;
    return instances.run(instance, () => notes.createNewNote({
        parentNoteId, title: `reminder-sync-${counter}`, content: "", type: "text"
    }).note.noteId);
}

/** Notes that each take the next one as template, the last one the first. */
function createRing(instance: SyncInstance, size: number) {
    const ring = Array.from({ length: size }, () => createNote(instance));
    instances.run(instance, () => {
        for (const [ index, noteId ] of ring.entries()) {
            becca.getNoteOrThrow(noteId).addRelation("template", ring[(index + 1) % size]);
        }
    });
    return ring;
}

function relationOf(noteId: string) {
    return becca.getNoteOrThrow(noteId).getOwnedRelations("template")[0];
}

function answer(instance: SyncInstance, noteId: string, state: ReminderState) {
    instances.run(instance, () => writeState(noteId, state));
}

function stateOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => readState(noteId, KEY));
}

function snooze(atMs: number): ReminderState {
    return {
        key: KEY, occurrence: "2026-12-14T09:00", kind: "snoozed", answeredMs: START - HOUR,
        untilMs: START + HOUR, atMs
    };
}

function dismissal(atMs: number): ReminderState {
    return {
        key: KEY, occurrence: "2026-12-14T09:00", kind: "dismissed", answeredMs: START - HOUR,
        untilMs: null, atMs
    };
}

/**
 * Saves a row again under the clock of the instance, as a client of an older version does when
 * it saves the attributes of a note, and returns the date.
 */
function saveAgain(instance: SyncInstance, attributeId: string) {
    return instances.run(instance, () => {
        const date = utcDate(Date.now());
        getSql().execute("UPDATE attributes SET utcDateModified = ? WHERE attributeId = ?",
            [ date, attributeId ]);
        entityChangesService.putEntityChange({
            ...changeOf(attributeId), id: undefined, changeId: null, instanceId: null,
            utcDateChanged: date
        });
        return date;
    });
}

/** Writes a row of a label by SQL, with its entity change, as a peer that guards nothing can. */
function writeRawLabel(instance: SyncInstance, row: {
    attributeId: string; noteId: string; name: string; value: string; isDeleted?: number;
}) {
    instances.run(instance, () => {
        const date = utcDate(Date.now());
        getSql().replace("attributes", {
            ...row, type: "label", position: 0, isInheritable: 0, isDeleted: row.isDeleted ?? 0,
            deleteId: null, utcDateModified: date
        });
        entityChangesService.putEntityChange({
            entityName: "attributes", entityId: row.attributeId, hash: `raw${row.isDeleted ?? 0}`,
            isErased: false, utcDateChanged: date, isSynced: true
        });
    });
}

function changeOf(attributeId: string) {
    const change = getSql().getRowOrNull<EntityChange>(
        /*sql*/`SELECT * FROM entity_changes WHERE entityName = 'attributes' AND entityId = ?`,
        [ attributeId ]);
    if (!change) {
        throw new Error(`No entity change of ${attributeId}`);
    }
    return change;
}

/** The records of a note, as `<kind> [inheritable] <time>`. */
function recordsOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => getSql().getRows<{
        attributeId: string; value: string; isInheritable: number;
    }>(/*sql*/`SELECT attributeId, value, isInheritable FROM attributes
        WHERE noteId = ? AND name = 'reminder:activated' AND isDeleted = 0 ORDER BY value`,
    [ noteId ]).map(({ attributeId, value, isInheritable }) => {
        const record = parseActivationRecord(value);
        expect(attributeId).toBe(getActivationAttributeId(
            noteId, record?.kind ?? "all", !!isInheritable));
        return `${record?.kind}${isInheritable ? " inheritable" : ""} ${record?.time}`;
    }));
}

function recordIdOf(noteId: string) {
    return getActivationAttributeId(noteId, "longhand", false);
}

/** What the consistency checks log about an instance, without their times. */
async function checkConsistency(instance: SyncInstance) {
    const messages: string[] = [];
    const spy = vi.spyOn(getLog(), "info").mockImplementation((message) => {
        messages.push(String(message));
    });
    await instances.run(instance, () => consistencyChecks.runOnDemandChecks(true));
    spy.mockRestore();
    return messages
        .filter((message) => /consistency/i.test(message))
        .map((message) => message.replace(/ \(took \d+ms\)$/, ""));
}

/** The labels of reminders and their entity changes, as sync and the hash check see them. */
function expectConverged(clients: SyncInstance[]) {
    const tablesOf = (instance: SyncInstance) => instances.run(instance, () => ({
        rows: getSql().getRows(/*sql*/`SELECT attributeId, noteId, name, value, isInheritable,
            isDeleted FROM attributes WHERE name LIKE 'reminder%' ORDER BY attributeId`),
        changes: getSql().getRows(/*sql*/`SELECT entity_changes.entityId, hash, isErased
            FROM entity_changes JOIN attributes ON attributes.attributeId = entityId
            WHERE entityName = 'attributes' AND attributes.name LIKE 'reminder%'
            ORDER BY entityId`)
    }));
    const server = tablesOf(instances.server);
    for (const client of clients) {
        expect(tablesOf(client), client.name).toEqual(server);
    }
}

function withRules<T>(rules: ReminderHooks, fn: () => T): T {
    const saved = { ...reminderHooks };
    Object.assign(reminderHooks, rules);
    try {
        return fn();
    } finally {
        Object.assign(reminderHooks, saved);
    }
}

function utcDate(ms: number) {
    return new Date(ms).toISOString().replace("T", " ");
}

function iso(ms: number) {
    return new Date(ms).toISOString();
}
