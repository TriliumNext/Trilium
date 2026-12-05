/**
 * Benchmarks of the reminder service (requirements 22 and 47, design 7.7), skipped by default.
 * To run them, take the `skip` away and run the spec under the server and the standalone runner,
 * with `NODE_OPTIONS=--expose-gc` for exact heap figures. Each workload prints one line that
 * starts with "Reminder benchmark".
 */
import {
    type EntityChangeRecord,
    type EntityRow,
    REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import becca_loader from "../../becca/becca_loader.js";
import { getContext } from "../context.js";
import { getLog } from "../log.js";
import { getNotificationId } from "../notifications/model.js";
import NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import syncUpdateService from "../sync_update.js";
import { type CommitTarget, commitReminder } from "./commit.js";
import { readAllDayTime, readNoteReminders } from "./definitions.js";
import { SLOT_CAP } from "./limits.js";
import {
    clearPullHolds,
    PULL_HOLDS_RECORD,
    PUSH_HOLDS_RECORD,
    writeHeldSince,
    writePushHolds,
    writeServerHolds
} from "./local_records.js";
import { CAP_NOTICE_ID } from "./payload.js";
import ReminderService from "./service.js";
import { getSyncWait, setSyncWait, SyncWait, type SyncWaitEvent } from "./sync_wait.js";
import { getReminderZone } from "./zone.js";

type OptionName = "reminderTimeZone" | "reminderAllDayTime" | "notificationDisabledCategories";

interface MinuteStats {
    reads: number;
    steps: number;
    workMs: number;
    longestMs: number;
    slots: number;
}

const NOTE_COUNT = 100_000;
const BATCH_SIZE = 1000;
const PREFIX = "rmbench";
const CALENDAR_ID = `${PREFIX}Calendar`;
const ZONE = "Europe/Bucharest";
const WRITTEN = "2026-12-01 10:00:00.000Z";
/** 08:00 on 14 December in the zone: every reminder lies ahead. */
const BEFORE = Date.UTC(2026, 11, 14, 6, 0, 0);
/** 09:00 on 15 December in the zone, when every reminder is due. */
const DUE = Date.UTC(2026, 11, 15, 7, 0, 0);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MB = 1024 * 1024;
const MAX_STEPS = 1_000_000;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const OPTIONS: [ OptionName, string ][] = [
    [ "reminderTimeZone", ZONE ],
    [ "reminderAllDayTime", "09:00" ],
    [ "notificationDisabledCategories", "[]" ]
];
const BUILD_LINE = new RegExp("read (\\d+) notes at \\w+ in (\\d+) ms of work, (\\d+) slices, "
    + "the longest (\\d+) ms; (\\d+) candidates", "u");

let notificationService: NotificationService | null = null;
let service: ReminderService | null = null;
let savedOptions: [ OptionName, string | null ][] = [];

describe.skip("Reminder benchmarks", () => {
    beforeAll(() => {
        const startedMs = performance.now();
        getContext().init(() => {
            savedOptions = OPTIONS.map(([ name ]): [ OptionName, string | null ] =>
                [ name, optionService.getOptionOrNull(name) ]);
            insertNotes();
            for (const [ name, value ] of OPTIONS) {
                optionService.setOption(name, value);
            }
        });
        const insertedMs = performance.now();
        getContext().init(() => becca_loader.load());
        console.log(`Reminder benchmark setup: ${NOTE_COUNT} notes written by SQL in `
            + `${ms(insertedMs - startedMs)} ms, Becca loaded in `
            + `${ms(performance.now() - insertedMs)} ms; Node ${process.version}, `
            + `${process.platform} ${process.arch}, gc ${hasGc() ? "exposed" : "not exposed"}`);
    }, 600_000);

    afterEach(() => {
        service?.stop();
        service = null;
        notificationService?.stop();
        notificationService = null;
        vi.useRealTimers();
        vi.restoreAllMocks();
        getContext().init(() => clearNotifications());
    });

    afterAll(() => {
        getContext().init(() => {
            const sql = getSql();
            sql.transactional(() => {
                sql.execute(`DELETE FROM entity_changes WHERE instanceId LIKE '${PREFIX}%'
                    OR (entityName = 'notes' AND entityId LIKE '${PREFIX}%')
                    OR (entityName = 'branches' AND entityId IN
                        (SELECT branchId FROM branches WHERE noteId LIKE '${PREFIX}%'))
                    OR (entityName = 'attributes' AND entityId IN
                        (SELECT attributeId FROM attributes WHERE noteId LIKE '${PREFIX}%'))`);
                for (const table of [ "notes", "branches", "attributes" ]) {
                    sql.execute(`DELETE FROM ${table} WHERE noteId LIKE '${PREFIX}%'`);
                }
                clearPullHolds();
                writePushHolds([]);
                writeServerHolds(null);
                writeHeldSince(new Map());
                for (const [ name, value ] of savedOptions) {
                    if (value !== null) {
                        optionService.setOption(name, value);
                    }
                }
            });
            becca_loader.load();
        });
        setSyncWait(new SyncWait());
    }, 600_000);

    it("1 and 2: builds at start, then reads one note that a sync changed", () => {
        fakeClock(BEFORE);
        const wait = new FakeWait();
        const info = vi.spyOn(getLog(), "info");
        const { reminders, startMs } = startService(wait);
        const run = drive(() => readBuild(info) !== null);
        console.log(`Reminder benchmark 1, build at start: ${describeBuild(readBuild(info))}; `
            + `start() ${ms(startMs)} ms before the first slice; ${run.steps} timer callbacks, `
            + `${ms(run.totalMs)} ms in all, the longest ${ms(run.longestMs)} ms`);
        expect(reminders.getCandidateCount()).toBe(NOTE_COUNT);

        // A sync changed one label of a note: the service marks the note and reads it later.
        const readsAfterBuild = wait.reads;
        const marks: number[] = [];
        const reads: number[] = [];
        for (let index = 7; index < 207; index += 10) {
            const row = becca.attributes[attributeIdOf(index, 0)].getPojo();
            marks.push(timed(() => wait.emit({ kind: "applied", changes: [
                { entityName: "attributes", before: row, after: { ...row, value: "2026-12-16" } }
            ] })));
            const readsBefore = wait.reads;
            reads.push(drive(() => wait.reads > readsBefore).totalMs);
        }
        const idleMs = median(Array.from({ length: 20 }, () => drive(() => false, 1).totalMs));
        console.log("Reminder benchmark 2, a sync of one note among "
            + `${reminders.getCandidateCount()} candidates: the mark ${ms(median(marks))} ms, `
            + `the read ${ms(median(reads))} ms, the longest read ${ms(Math.max(...reads))} ms `
            + `(medians of 20 notes); an idle callback ${ms(idleMs)} ms (median of 20)`);
        expect(wait.reads).toBe(readsAfterBuild + 20);
    }, 600_000);

    it("3: a backlog of 100,000 reminders due at once", () => {
        fakeClock(DUE + 1000);
        const wait = new FakeWait();
        const info = vi.spyOn(getLog(), "info");
        collectGarbage();
        const heapBefore = process.memoryUsage().heapUsed;
        const { reminders, startMs } = startService(wait);
        const minutes: MinuteStats[] = [];
        const progress: { reads: number; filledAtMs: number | null } = {
            reads: 0, filledAtMs: null
        };
        const run = drive(() => Date.now() >= DUE + 7 * MINUTE, MAX_STEPS, (stepMs) => {
            const index = Math.floor((Date.now() - DUE) / MINUTE);
            minutes[index] ??= { reads: 0, steps: 0, workMs: 0, longestMs: 0, slots: 0 };
            const minute = minutes[index];
            minute.reads += wait.reads - progress.reads;
            progress.reads = wait.reads;
            minute.steps++;
            minute.workMs += stepMs;
            minute.longestMs = Math.max(minute.longestMs, stepMs);
            minute.slots = reminders.getSlotCount();
            if (progress.filledAtMs === null && minute.slots >= SLOT_CAP) {
                progress.filledAtMs = Date.now() - DUE;
            }
        });
        collectGarbage();
        const heapMb = (process.memoryUsage().heapUsed - heapBefore) / MB;
        const filled = progress.filledAtMs === null ? "never"
            : `${(progress.filledAtMs / 1000).toFixed(1)} s after the due time`;
        const perMinute = minutes.map((minute, index) => `minute ${index}: ${minute.reads} `
            + `reads, ${ms(minute.workMs)} ms in ${minute.steps} callbacks, the longest `
            + `${ms(minute.longestMs)} ms, ${minute.slots} slots`);
        console.log(`Reminder benchmark 3, a backlog of ${NOTE_COUNT} due at once: start() `
            + `${ms(startMs)} ms, the build ${describeBuild(readBuild(info))}; over 7 minutes `
            + `${wait.reads} reads and ${ms(run.totalMs)} ms of work in ${run.steps} callbacks, `
            + `the longest ${ms(run.longestMs)} ms; ${SLOT_CAP} slots full ${filled}; `
            + `${store.getGenerations(CAP_NOTICE_ID).length} notice at the cap; heap grew by `
            + `${heapMb.toFixed(1)} MB; ${perMinute.join("; ")}`);
        expect(reminders.getSlotCount()).toBe(SLOT_CAP);
    }, 900_000);

    it("4: a raise for an ID with ten years of erased generations", () => {
        fakeClock(DUE);
        const notifications = makeNotificationService();
        notificationService = notifications;
        const baseline = commitAt(notifications, noteIdOf(21));
        const { id } = getCommitTarget(noteIdOf(1));
        getContext().init(() => getSql().transactional(() => {
            for (let day = 1; day <= 3650; day++) {
                getSql().execute(`INSERT INTO entity_changes (entityName, entityId, hash,
                    isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                    VALUES ('notifications', ?, 'bench', 1, ?, ?, ?, 1, ?)`,
                [ getNotificationId(id, DUE - day * DAY), `${PREFIX}e${day}`, PREFIX, PREFIX,
                    WRITTEN ]);
            }
        }));
        const erasedMs = median(Array.from({ length: 20 }, () =>
            timed(() => store.getErasedTimes(id))));
        const classifyMs = median(Array.from({ length: 20 }, () =>
            timed(() => store.classify(id, DUE))));
        const raise = commitAt(notifications, noteIdOf(1));
        console.log("Reminder benchmark 4, an ID with "
            + `${store.getErasedTimes(id).length} erased generations: getErasedTimes `
            + `${ms(erasedMs)} ms and classify ${ms(classifyMs)} ms (medians of 20); one commit `
            + `that raises ${ms(raise.commitMs)} ms, against ${ms(baseline.commitMs)} ms for an ID `
            + "without erased generations");
        expect([ baseline.raises, raise.raises ]).toEqual([ 1, 1 ]);
    }, 600_000);

    it("5: the heap that the service adds over 100,000 candidates", () => {
        fakeClock(BEFORE);
        const freed: number[] = [];
        const grown: number[] = [];
        for (let run = 0; run < 5; run++) {
            const info = vi.spyOn(getLog(), "info");
            collectGarbage();
            const beforeBytes = process.memoryUsage().heapUsed;
            const { reminders } = startService(new FakeWait());
            drive(() => readBuild(info) !== null);
            const candidates = reminders.getCandidateCount();
            collectGarbage();
            const builtBytes = process.memoryUsage().heapUsed;
            reminders.stop();
            collectGarbage();
            freed.push((builtBytes - process.memoryUsage().heapUsed) / candidates);
            grown.push((builtBytes - beforeBytes) / candidates);
            info.mockRestore();
            notificationService?.stop();
        }
        console.log(`Reminder benchmark 5, heap over ${NOTE_COUNT} candidates: `
            + `${Math.round(median(freed))} bytes a candidate freed by stop() (median of 5: `
            + `${freed.map(Math.round).join(", ")}), ${Math.round(median(grown))} bytes a `
            + `candidate grown over the build (${grown.map(Math.round).join(", ")}); `
            + `${hasGc() ? "gc before each reading" : "no gc, so garbage counts"}`);
    }, 600_000);

    it("6: a push and a pull of 100,000 rows with their holds", () => {
        fakeClock(DUE);
        // `updateEntities()` logs every ID that a batch applied.
        vi.spyOn(getLog(), "info").mockImplementation(() => {});
        setSyncWait(new SyncWait());
        const plain = applyBatches("reminder:snooze", (records) =>
            syncUpdateService.updateEntities(records, `${PREFIX}Server`));
        const push = applyBatches("reminder:description", (records) =>
            syncUpdateService.applyPushBatch(records, `${PREFIX}Client`));
        const pull = applyBatches("notificationGroup", (records) =>
            syncUpdateService.applyPullBatch(records, `${PREFIX}Server`));
        console.log(`Reminder benchmark 6, ${NOTE_COUNT} rows in batches of ${BATCH_SIZE}: the `
            + `push ${describeBatches(push)}, its record ${readRecordLength(PUSH_HOLDS_RECORD)} `
            + `characters; the pull ${describeBatches(pull)}, its record `
            + `${readRecordLength(PULL_HOLDS_RECORD)} characters; the same rows without holds `
            + describeBatches(plain));
        expect(getSyncWait().isNoteWaiting(noteIdOf(NOTE_COUNT - 1), DUE)).toBe(true);
        expect(readRecordLength(PULL_HOLDS_RECORD)).toBeGreaterThan(NOTE_COUNT);
    }, 900_000);
});

/** A wait in which no note waits. It counts the notes that the service reads. */
class FakeWait {
    reads = 0;
    private readonly listeners = new Set<(event: SyncWaitEvent) => void>();

    isNoteWaiting() {
        this.reads++;
        return false;
    }

    getNextEndMs() {
        return null;
    }

    subscribe(listener: (event: SyncWaitEvent) => void) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    emit(event: SyncWaitEvent) {
        for (const listener of this.listeners) {
            listener(event);
        }
    }
}

function fakeClock(nowMs: number) {
    vi.useFakeTimers({ now: nowMs, toFake: [ "Date", "setTimeout", "clearTimeout" ] });
}

function makeNotificationService() {
    return new NotificationService({
        store,
        transport: { send: () => {}, getClientCount: () => 1 },
        settings: { isCategoryOff: () => false },
        getLastSyncedBatchTime: () => 0
    });
}

/** Starts a service on the fake clock, with the time that `start()` itself took. */
function startService(wait: FakeWait) {
    const notifications = makeNotificationService();
    notificationService = notifications;
    let heldSince = new Map<string, number>();
    const reminders = new ReminderService({
        notifications,
        getSyncWait: () => wait as unknown as SyncWait,
        hasSyncServer: () => false,
        isCategoryOff: () => false,
        readHeldSince: () => new Map(heldSince),
        writeHeldSince: (entries) => {
            heldSince = new Map(entries);
        },
        readAnnounced: () => new Set(),
        writeAnnounced: () => undefined,
        sendToClients: () => undefined,
        getClientCount: () => 0
    });
    notifications.registerProducerGate(REMINDER_PRODUCER_NAME, reminders.getGate());
    service = reminders;
    const startMs = timed(() => getContext().init(() => reminders.start()));
    return { reminders, startMs };
}

/**
 * Runs the timers one callback at a time until `isDone()` holds, and times each callback. A
 * callback of the service is one slice with what it gathers before and writes after.
 */
function drive(isDone: () => boolean, maxSteps = MAX_STEPS, onStep?: (stepMs: number) => void) {
    const result = { steps: 0, totalMs: 0, longestMs: 0 };
    while (!isDone() && result.steps < maxSteps && vi.getTimerCount() > 0) {
        const stepMs = timed(() => vi.advanceTimersToNextTimer());
        result.steps++;
        result.totalMs += stepMs;
        result.longestMs = Math.max(result.longestMs, stepMs);
        onStep?.(stepMs);
    }
    return result;
}

/** The numbers of the log line that ends a build, `null` before it. */
function readBuild(info: { mock: { calls: unknown[][] } }) {
    for (const [ message ] of info.mock.calls) {
        const match = BUILD_LINE.exec(String(message));
        if (match) {
            return {
                notes: Number(match[1]), totalMs: Number(match[2]), slices: Number(match[3]),
                longestMs: Number(match[4]), candidates: Number(match[5])
            };
        }
    }
    return null;
}

function describeBuild(build: ReturnType<typeof readBuild>) {
    return build
        ? `${build.notes} notes in ${build.totalMs} ms of work, ${build.slices} slices, the `
            + `longest ${build.longestMs} ms, ${build.candidates} candidates`
        : "no log line";
}

/** Runs the commit of a note's first reminder at the due time, with capacity to raise. */
function commitAt(notifications: NotificationService, noteId: string) {
    const target = getCommitTarget(noteId);
    const startedMs = performance.now();
    const result = getContext().init(() => commitReminder(target, {
        nowMs: DUE,
        notifications,
        settings: {
            zone: getReminderZone(ZONE),
            allDayTime: readAllDayTime("09:00"),
            text: { locale: "en", zone: ZONE }
        },
        capacity: {
            isCategoryOff: false, hasFreeSlot: true, isStoreFull: false, isParkedAtStore: false,
            paceLeft: 20
        },
        isNoteWaiting: false,
        isFirstSyncPending: false,
        heldSinceMs: null,
        canEndUnresolved: false,
        erasedUpToMs: null
    }));
    return { commitMs: performance.now() - startedMs, raises: result.raises };
}

/** The target of a note's first reminder, as a read finds it the first time. */
function getCommitTarget(noteId: string): CommitTarget {
    const definition = readNoteReminders(noteId, { zone: ZONE, allDayTime: "09:00" })
        .reminders.at(0);
    if (!definition) {
        throw new Error(`Note ${noteId} has no reminder.`);
    }
    return {
        noteId, id: definition.notificationId, key: definition.key, definition,
        wasFound: false, removedBy: null
    };
}

/**
 * Applies a new label on every note, in batches that each run in a transaction.
 *
 * @returns the time of each batch.
 */
function applyBatches(name: string, apply: (records: EntityChangeRecord[]) => void) {
    const batches: number[] = [];
    for (let first = 0; first < NOTE_COUNT; first += BATCH_SIZE) {
        const records: EntityChangeRecord[] = [];
        for (let index = first; index < first + BATCH_SIZE; index++) {
            records.push(getSyncedLabel(name, index));
        }
        batches.push(timed(() => getContext().init(() =>
            getSql().transactional(() => apply(records)))));
    }
    return batches;
}

function describeBatches(batches: number[]) {
    const totalMs = batches.reduce((sum, batchMs) => sum + batchMs, 0);
    return `${ms(totalMs)} ms, the slowest batch ${ms(Math.max(...batches))} ms, the first `
        + `${ms(batches[0])} ms, the last ${ms(batches[batches.length - 1])} ms`;
}

/** A label on a bench note, as a peer sends it. */
function getSyncedLabel(name: string, index: number): EntityChangeRecord {
    const attributeId = `${PREFIX}${name.replace(":", "")}${index}`;
    return {
        entityChange: {
            id: index + 1, entityName: "attributes", entityId: attributeId, hash: "bench",
            isErased: false, isSynced: true, changeId: `${attributeId}c`, componentId: PREFIX,
            instanceId: PREFIX, utcDateChanged: WRITTEN
        },
        entity: {
            attributeId, noteId: noteIdOf(index), type: "label", name, value: "Bench",
            position: 50, isInheritable: 0, isDeleted: 0, utcDateModified: WRITTEN
        } as unknown as EntityRow
    };
}

function readRecordLength(name: string) {
    return getSql().getValue<number | null>("SELECT length(value) FROM options WHERE name = ?",
        [ name ]) ?? 0;
}

/** A calendar that reminds, and its entries: all due at 09:00 on 15 December. */
function insertNotes() {
    getSql().transactional(() => {
        insertNote(CALENDAR_ID, "root", 0);
        insertAttribute(`${PREFIX}CalendarFlag`, CALENDAR_ID, "reminder", "", true);
        for (let index = 0; index < NOTE_COUNT; index++) {
            const noteId = noteIdOf(index);
            insertNote(noteId, CALENDAR_ID, index);
            for (const [ position, [ name, value ] ] of getLabels(index).entries()) {
                insertAttribute(attributeIdOf(index, position), noteId, name, value, false);
            }
        }
    });
}

/** A tenth of the notes have a shorthand, a tenth a daily rule, a tenth a time, the rest a date. */
function getLabels(index: number): [ string, string ][] {
    switch (index % 10) {
        case 0:
            return [ [ "reminder", `2026-12-15 09:00 | Entry ${index}` ] ];
        case 1:
            return [ [ "startDate", "2026-12-15" ], [ "recurrence", "RRULE:FREQ=DAILY" ] ];
        case 2:
            return [ [ "startDate", "2026-12-15" ], [ "startTime", "09:00" ],
                [ "endTime", "10:00" ] ];
        default:
            return [ [ "startDate", "2026-12-15" ] ];
    }
}

function insertNote(noteId: string, parentNoteId: string, position: number) {
    getSql().execute(`INSERT INTO notes (noteId, title, isProtected, type, mime, isDeleted,
        dateCreated, dateModified, utcDateCreated, utcDateModified)
        VALUES (?, ?, 0, 'text', 'text/html', 0, ?, ?, ?, ?)`,
    [ noteId, noteId, WRITTEN, WRITTEN, WRITTEN, WRITTEN ]);
    getSql().execute(`INSERT INTO branches (branchId, noteId, parentNoteId, notePosition,
        prefix, isExpanded, isDeleted, utcDateModified) VALUES (?, ?, ?, ?, NULL, 0, 0, ?)`,
    [ `${parentNoteId}_${noteId}`, noteId, parentNoteId, position, WRITTEN ]);
}

function insertAttribute(
    attributeId: string, noteId: string, name: string, value: string, isInheritable: boolean
) {
    getSql().execute(`INSERT INTO attributes (attributeId, noteId, type, name, value, position,
        utcDateModified, isDeleted, isInheritable) VALUES (?, ?, 'label', ?, ?, 10, ?, 0, ?)`,
    [ attributeId, noteId, name, value, WRITTEN, Number(isInheritable) ]);
}

function noteIdOf(index: number) {
    return `${PREFIX}${index.toString(36).padStart(4, "0")}`;
}

function attributeIdOf(index: number, position: number) {
    return `${noteIdOf(index)}a${position}`;
}

function clearNotifications() {
    getSql().transactional(() => {
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
    });
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
}

function hasGc() {
    return typeof (globalThis as { gc?: unknown }).gc === "function";
}

/** Collects garbage when Node runs with `--expose-gc`, so that the heap holds only live data. */
function collectGarbage() {
    (globalThis as { gc?: () => void }).gc?.();
}

function timed(fn: () => unknown) {
    const startedMs = performance.now();
    fn();
    return performance.now() - startedMs;
}

function median(values: number[]) {
    const sorted = [ ...values ].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

function ms(value: number) {
    return value.toFixed(value < 10 ? 2 : 0);
}
