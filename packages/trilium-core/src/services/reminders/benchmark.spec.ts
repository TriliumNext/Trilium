/**
 * Benchmarks of the reminder service (requirements 22 and 47, design 7.7), skipped by default.
 * Two references of 100,000 notes: entries of one calendar that all come due on 15 December, and
 * reminders over ten years of use, nearly all answered. To run them, take the `skip` away and run
 * the spec under the server and the standalone runner, with `NODE_OPTIONS=--expose-gc` for exact
 * heap figures. Each workload prints one line that starts with "Reminder benchmark".
 */
import {
    type EntityChangeRecord,
    type EntityRow,
    REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import { formatLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import becca_loader from "../../becca/becca_loader.js";
import { getContext } from "../context.js";
import { getLog } from "../log.js";
import { formatUtcDateTime, getNotificationId } from "../notifications/model.js";
import NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import syncUpdateService from "../sync_update.js";
import { dismissCard } from "./answers.js";
import { type CommitTarget, commitReminder } from "./commit.js";
import { readAllDayTime, readNoteReminders, type ReminderDefinition } from "./definitions.js";
import { getStateAttributeId } from "./identity.js";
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
import { getReminderSchedule } from "./schedule.js";
import ReminderService, { CANDIDATE_LIMIT } from "./service.js";
import { formatReminderState } from "./state.js";
import { getSyncWait, setSyncWait, SyncWait, type SyncWaitEvent } from "./sync_wait.js";
import { getReminderZone } from "./zone.js";

type OptionName = "reminderTimeZone" | "reminderAllDayTime" | "notificationDisabledCategories";
type YearsKind = "recurring" | "late" | "templated" | "longhand" | "shorthand";

/** A reminder of the ten-year fixture whose occurrence came due before now. */
interface YearsDue {
    index: number;
    noteId: string;
    kind: YearsKind;
    definition: ReminderDefinition;
    dueMs: number;
    occurrence: string;
}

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
const YEARS_PREFIX = "rmyears";
const FIRST_DAY = Date.UTC(2017, 0, 1) / DAY;
const LAST_DAY = Date.UTC(2027, 0, 31) / DAY;
const CALENDARS = 10;
const FOLDERS = 100;
/** The latest answers that go through the real raise and Dismiss. */
const ANSWERED_BY_CODE = 200;
const LIVE_CARDS = 100;
/** The rules that the calendar's editor writes. */
const RULES = [
    "RRULE:FREQ=WEEKLY;BYDAY=MO", "RRULE:FREQ=MONTHLY", "RRULE:FREQ=YEARLY", "RRULE:FREQ=DAILY",
    "RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20240101", "RRULE:FREQ=DAILY;COUNT=30",
    "RRULE:FREQ=WEEKLY;INTERVAL=2"
];

let notificationService: NotificationService | null = null;
let service: ReminderService | null = null;
let savedOptions: [ OptionName, string | null ][] = [];
const yearsStats: Record<string, number> = {};

describe.skip("Reminder benchmarks", () => {
    beforeAll(() => {
        const startedMs = performance.now();
        getContext().init(() => {
            saveOptions();
            insertNotes();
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

    afterAll(() => cleanUp(PREFIX), 600_000);

    it("1 and 2: builds at start, then reads one note that a sync changed", () => {
        fakeClock(BEFORE);
        const wait = new FakeWait();
        const info = vi.spyOn(getLog(), "info");
        const { reminders, startMs } = startService(wait);
        const run = drive(() => readBuild(info) !== null);
        console.log(`Reminder benchmark 1, build at start: ${describeBuild(readBuild(info))}; `
            + `start() ${ms(startMs)} ms before the first slice; ${run.steps} timer callbacks, `
            + `${ms(run.totalMs)} ms in all, the longest ${ms(run.longestMs)} ms`);
        expect(reminders.getCandidateCount()).toBeLessThanOrEqual(CANDIDATE_LIMIT);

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

    it("5: the heap that the service holds after the build", () => {
        fakeClock(BEFORE);
        const held: number[] = [];
        for (let run = 0; run < 5; run++) {
            held.push(buildAndMeasure().heldMb);
            notificationService?.stop();
        }
        console.log(`Reminder benchmark 5, the heap that the service holds after the build of `
            + `${NOTE_COUNT} notes: ${median(held).toFixed(2)} MB freed by stop() (median of 5: `
            + `${held.map((mb) => mb.toFixed(2)).join(", ")}); `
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

describe.skip("Reminder benchmarks over ten years of use", () => {
    beforeAll(() => {
        const startedMs = performance.now();
        getContext().init(() => {
            saveOptions();
            const planned = insertYears();
            becca_loader.load();
            answerYears(planned);
            becca_loader.load();
        });
        console.log(`Reminder benchmark setup over ten years: ${NOTE_COUNT} notes in `
            + `${ms(performance.now() - startedMs)} ms; ${JSON.stringify(yearsStats)}; `
            + `${store.getStoredNotifications().length} stored notifications`);
    }, 1_800_000);

    afterEach(() => {
        service?.stop();
        service = null;
        notificationService?.stop();
        notificationService = null;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    afterAll(() => cleanUp(YEARS_PREFIX), 600_000);

    it("7: builds at start, and the heap that the service holds after it", () => {
        fakeClock(BEFORE);
        const { build, startMs, run, heldMb } = buildAndMeasure();
        console.log(`Reminder benchmark 7, build at start over ten years: `
            + `${describeBuild(build)}; start() ${ms(startMs)} ms; ${run.steps} timer callbacks, `
            + `${ms(run.totalMs)} ms in all, the longest ${ms(run.longestMs)} ms; the service `
            + `holds ${heldMb.toFixed(2)} MB`);
        expect(build?.candidates).toBeLessThanOrEqual(CANDIDATE_LIMIT);
    }, 1_800_000);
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

/** Builds a service from its start, and measures the heap that it holds afterwards. */
function buildAndMeasure() {
    const info = vi.spyOn(getLog(), "info");
    collectGarbage();
    const { reminders, startMs } = startService(new FakeWait());
    const run = drive(() => readBuild(info) !== null);
    const build = readBuild(info);
    collectGarbage();
    const builtBytes = process.memoryUsage().heapUsed;
    reminders.stop();
    collectGarbage();
    info.mockRestore();
    return { build, startMs, run, heldMb: (builtBytes - process.memoryUsage().heapUsed) / MB };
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

/**
 * Reminders over ten years: 48% calendar entries, 47% shorthand labels, 2% rules of the calendar's
 * editor, 1% through a template, 3% added after their event, with dates from 2017 to January 2027.
 */
function insertYears() {
    const planned: { noteId: string; kind: YearsKind }[] = [];
    const long = "2016-06-01 10:00:00.000Z";
    getSql().transactional(() => {
        for (let calendar = 0; calendar < CALENDARS; calendar++) {
            const calendarId = `${YEARS_PREFIX}Cal${calendar}`;
            insertNote(calendarId, "root", calendar, long);
            insertAttribute(`${calendarId}F`, calendarId, "reminder", "", true, { written: long });
            // Half of the calendars keep their entries in a note per year.
            if (calendar >= CALENDARS / 2) {
                for (let year = 2017; year <= 2027; year++) {
                    insertNote(`${calendarId}Y${year}`, calendarId, year, long);
                }
            }
        }
        for (let folder = 0; folder < FOLDERS; folder++) {
            insertNote(`${YEARS_PREFIX}Fold${folder}`, "root", 100 + folder, long);
        }
        const template = `${YEARS_PREFIX}Tpl`;
        insertNote(template, "root", 1000, long);
        insertAttribute(`${template}T`, template, "template", "", false, { written: long });
        insertAttribute(`${template}R`, template, "reminder", "", false, { written: long });
        insertAttribute(`${template}N`, template, "reminder:notifyInAdvance", "15m", false,
            { written: long });
        for (let index = 0; index < NOTE_COUNT; index++) {
            planned.push(insertYearsNote(index));
        }
    });
    return planned;
}

function insertYearsNote(index: number) {
    const random = mulberry32(index * 7919 + 17);
    const noteId = yearsNoteIdOf(index);
    const slot = index % 100;
    const kind: YearsKind = slot < 2 ? "recurring"
        : slot < 5 ? "late"
            : slot < 6 ? "templated"
                : slot < 53 ? "longhand" : "shorthand";
    const isEntry = kind === "longhand" || kind === "templated"
        || ((kind === "recurring" || kind === "late") && index % 2 === 0);

    let day = FIRST_DAY + Math.floor(random() * (LAST_DAY - FIRST_DAY));
    if (kind === "recurring") {
        // A series started before 2026.
        day = FIRST_DAY + Math.floor(random() * (Date.UTC(2025, 11, 31) / DAY - FIRST_DAY));
    }
    const date = new Date(day * DAY).toISOString().substring(0, 10);
    const hasTime = kind === "recurring" || random() < 0.6;
    const minutes = 7 * 60 + 15 * Math.floor(random() * 52);
    const time = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
    // An entry added after its event never reminds; the others were written two weeks before.
    const writtenMs = kind === "late" ? (day + 30) * DAY : (day - 14) * DAY;
    const written = new Date(writtenMs).toISOString().replace("T", " ");
    const lead = random() < 0.1 ? [ "1d", "2h", "30m" ][index % 3] : null;
    const rule = kind === "recurring" ? RULES[index % RULES.length] : null;

    const calendar = index % CALENDARS;
    const year = Math.min(2027, Math.max(2017, Number(date.substring(0, 4))));
    const parentId = !isEntry || kind === "templated" ? `${YEARS_PREFIX}Fold${index % FOLDERS}`
        : calendar >= CALENDARS / 2 ? `${YEARS_PREFIX}Cal${calendar}Y${year}`
            : `${YEARS_PREFIX}Cal${calendar}`;
    insertNote(noteId, parentId, index, written);

    const label = (suffix: string, name: string, value: string) =>
        insertAttribute(`${noteId}${suffix}`, noteId, name, value, false, { written });
    if (!isEntry) {
        const items = [ rule, lead ? `notifyInAdvance=${lead}` : null ].filter(Boolean);
        label("m", "reminder", `${date}${hasTime ? ` ${time}` : ""}`
            + `${items.length > 0 ? ` ${items.join(" ")}` : ""} | Entry ${index}`);
        return { noteId, kind };
    }
    if (kind === "templated") {
        insertAttribute(`${noteId}t`, noteId, "template", `${YEARS_PREFIX}Tpl`, false,
            { type: "relation", written });
    }
    label("d", "startDate", date);
    if (hasTime) {
        label("s", "startTime", time);
        if (random() < 0.3) {
            label("e", "endTime", `${pad(Math.min(23, Math.floor(minutes / 60) + 1))}:00`);
        }
    }
    if (rule) {
        label("r", "recurrence", rule);
    }
    if (lead && kind !== "templated") {
        label("n", "reminder:notifyInAdvance", lead);
    }
    return { noteId, kind };
}

/**
 * Answers what came due before now, as ten years of use leave it: most reminders dismissed long
 * ago, with their state labels and the erasures of their cards by SQL, the latest ones through the
 * real raise and Dismiss, some live cards never answered, and a few cards erased without an answer.
 */
function answerYears(planned: { noteId: string; kind: YearsKind }[]) {
    const zone = getReminderZone(ZONE);
    if (!zone) {
        throw new Error(`Unknown zone: ${ZONE}`);
    }
    const settings = { zone: ZONE, allDayTime: "09:00" };
    const due: YearsDue[] = [];
    for (const [ index, { noteId, kind } ] of planned.entries()) {
        for (const definition of readNoteReminders(noteId, settings).reminders) {
            const { current } = getReminderSchedule(definition.schedule, {
                zone, allDayTime: readAllDayTime("09:00"), answer: null,
                effectiveSinceMs: definition.effectiveSinceMs, nowMs: BEFORE
            });
            if (current) {
                due.push({ index, noteId, kind, definition, dueMs: current.raisedAtMs,
                    occurrence: formatLocalDateTime(current.occurrence,
                        !definition.schedule.isAllDay) });
            }
        }
    }
    due.sort((a, b) => a.dueMs - b.dueMs);

    // The cards of the last four days stay live; one in 200 cards was erased without an answer.
    const live = new Set(due.filter(({ dueMs, kind }) => kind !== "recurring"
        && dueMs > BEFORE - 4 * DAY).slice(-LIVE_CARDS));
    const isErasedUnanswered = (index: number) => index % 200 === 11;
    const byCode = new Set([ ...due.filter((entry) => !live.has(entry)
        && !isErasedUnanswered(entry.index)).slice(-ANSWERED_BY_CODE), ...live ]);
    getSql().transactional(() => {
        for (const entry of due) {
            if (byCode.has(entry)) {
                continue;
            }
            const { noteId, definition, dueMs, occurrence } = entry;
            insertErasure(getNotificationId(definition.notificationId, dueMs), dueMs);
            if (isErasedUnanswered(entry.index)) {
                countYears("erasedUnanswered");
                continue;
            }
            const atMs = dueMs + 3 * MINUTE;
            insertAttribute(getStateAttributeId(noteId, definition.key), noteId,
                "reminder:state", formatReminderState({ key: definition.key, occurrence,
                    kind: "dismissed", answeredMs: dueMs, untilMs: null, atMs }), false,
                { written: new Date(atMs).toISOString().replace("T", " "), position: 0 });
            insertErasure(getNotificationId(definition.notificationId, dueMs + 1), dueMs + 1);
            countYears("dismissed");
        }
    });
    becca_loader.load();

    const notifications = makeNotificationService();
    const commitSettings = {
        zone, allDayTime: readAllDayTime("09:00"), text: { locale: "en", zone: ZONE }
    };
    for (const entry of [ ...byCode ].sort((a, b) => a.dueMs - b.dueMs)) {
        const { noteId, definition, dueMs } = entry;
        commitReminder({
            noteId, id: definition.notificationId, key: definition.key, definition,
            wasFound: false, removedBy: null
        }, {
            nowMs: dueMs, notifications, settings: commitSettings,
            capacity: { isCategoryOff: false, hasFreeSlot: true, isStoreFull: false,
                isParkedAtStore: false, paceLeft: 20 },
            isNoteWaiting: false, isFirstSyncPending: false, heldSinceMs: null,
            canEndUnresolved: false, erasedUpToMs: null
        });
        if (live.has(entry)) {
            countYears("live");
            continue;
        }
        dismissCard({ id: definition.notificationId, raisedAt: formatUtcDateTime(dueMs) },
            { nowMs: dueMs + 3 * MINUTE, notifications });
        countYears("dismissedByCode");
    }
    notifications.stop();
}

function countYears(name: string) {
    yearsStats[name] = (yearsStats[name] ?? 0) + 1;
}

/** The erasure of a generation, as sync keeps it in place of the row. */
function insertErasure(notificationId: string, timeMs: number) {
    getSql().execute(`INSERT INTO entity_changes (entityName, entityId, hash, isErased, changeId,
        componentId, instanceId, isSynced, utcDateChanged)
        VALUES ('notifications', ?, 'erased', 1, ?, ?, ?, 1, ?)`,
    [ notificationId, `${YEARS_PREFIX}${notificationId}`, YEARS_PREFIX, YEARS_PREFIX,
        new Date(timeMs).toISOString().replace("T", " ") ]);
}

/** Keeps the options that the benchmarks set, and sets them. */
function saveOptions() {
    savedOptions = OPTIONS.map(([ name ]): [ OptionName, string | null ] =>
        [ name, optionService.getOptionOrNull(name) ]);
    for (const [ name, value ] of OPTIONS) {
        optionService.setOption(name, value);
    }
}

/** Deletes the notes of a fixture and what the benchmarks wrote, and loads Becca again. */
function cleanUp(prefix: string) {
    getContext().init(() => {
        const sql = getSql();
        sql.transactional(() => {
            sql.execute(`DELETE FROM entity_changes WHERE instanceId LIKE '${prefix}%'
                OR (entityName = 'notes' AND entityId LIKE '${prefix}%')
                OR (entityName = 'branches' AND entityId IN
                    (SELECT branchId FROM branches WHERE noteId LIKE '${prefix}%'))
                OR (entityName = 'attributes' AND entityId IN
                    (SELECT attributeId FROM attributes WHERE noteId LIKE '${prefix}%'))`);
            for (const table of [ "notes", "branches", "attributes" ]) {
                sql.execute(`DELETE FROM ${table} WHERE noteId LIKE '${prefix}%'`);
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
        clearNotifications();
        becca_loader.load();
    });
    setSyncWait(new SyncWait());
}

function insertNote(noteId: string, parentNoteId: string, position: number, written = WRITTEN) {
    getSql().execute(`INSERT INTO notes (noteId, title, isProtected, type, mime, isDeleted,
        dateCreated, dateModified, utcDateCreated, utcDateModified)
        VALUES (?, ?, 0, 'text', 'text/html', 0, ?, ?, ?, ?)`,
    [ noteId, noteId, written, written, written, written ]);
    getSql().execute(`INSERT INTO branches (branchId, noteId, parentNoteId, notePosition,
        prefix, isExpanded, isDeleted, utcDateModified) VALUES (?, ?, ?, ?, NULL, 0, 0, ?)`,
    [ `${parentNoteId}_${noteId}`, noteId, parentNoteId, position, written ]);
}

function insertAttribute(
    attributeId: string, noteId: string, name: string, value: string, isInheritable: boolean,
    { type = "label", written = WRITTEN, position = 10 } = {}
) {
    getSql().execute(`INSERT INTO attributes (attributeId, noteId, type, name, value, position,
        utcDateModified, isDeleted, isInheritable) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [ attributeId, noteId, type, name, value, position, written, Number(isInheritable) ]);
}

function noteIdOf(index: number) {
    return `${PREFIX}${index.toString(36).padStart(4, "0")}`;
}

function yearsNoteIdOf(index: number) {
    return `${YEARS_PREFIX}${index.toString(36).padStart(4, "0")}`;
}

function pad(value: number) {
    return String(value).padStart(2, "0");
}

/** A generator of random numbers from a seed, so that every run builds the same fixture. */
function mulberry32(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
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
