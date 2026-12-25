/**
 * Benchmarks of the reminder service (requirements 22 and 47, design 7.7), skipped by default.
 * Two references of 100,000 notes: entries of one calendar that all come due on 15 December, and
 * reminders over ten years of use, nearly all answered. Another block has 10,000 tasks with due
 * dates, which a query of `note.isDueOn()` reads. To run them, take the `skip` away and run
 * the spec under the server and the standalone runner, with `NODE_OPTIONS=--expose-gc` for exact
 * heap figures. Each workload prints one line that starts with "Reminder benchmark".
 */
import {
    type EntityChangeRecord,
    type EntityRow,
    REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import { formatLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import type { SimpleRule } from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import becca_loader from "../../becca/becca_loader.js";
import BNote from "../../becca/entities/bnote.js";
import { clearTables } from "../../test/notification_fixtures.js";
import { getContext } from "../context.js";
import { getLog } from "../log.js";
import { getNotificationId } from "../notifications/model.js";
import NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import syncUpdateService from "../sync_update.js";
import SearchContext from "../search/search_context.js";
import { parseDateRange, readProcessClock } from "../search/services/date_range.js";
import searchService from "../search/services/search.js";
import { dismissCard } from "./answers.js";
import { collectReminderNotes } from "./candidates.js";
import { type CommitTarget, commitReminder } from "./commit.js";
import {
    lastOccurrences,
    readAllDayTime,
    readNoteReminders,
    readRemindersFrom,
    type ReminderDefinition,
    walkReminderNote
} from "./definitions.js";
import { getReminderKey, getReminderNotificationId, getStateAttributeId } from "./identity.js";
import { createLabelWalkPass, type ReachingAttribute } from "./label_walk.js";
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
import { getReminderSchedule, matchesRange } from "./schedule.js";
import ReminderService, { CANDIDATE_LIMIT } from "./service.js";
import { formatReminderState } from "./state.js";
import { getSyncWait, setSyncWait, SyncWait, type SyncWaitEvent } from "./sync_wait.js";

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
const SEARCH_PREFIX = "rmsearch";
const BOTH_PREFIX = "rmboth";
const TASK_PREFIX = "rmtask";
const TASK_COUNT = 10_000;
/** The states of the tasks, one after the other: an open task, a started one and closed ones. */
const TASK_STATES = [ "", "doing", "done", "cancelled" ];
/** The monthly rules of 10,000 occurrences of the search workloads, and as many with `UNTIL`. */
const COUNTED_NOTES = 1000;
/** The monthly rules of 1,000 occurrences that a sweep reads, one more beside them. */
const SWEEP_NOTES = 10_000;
/** The nested folders, and the entries under each. */
const NESTED_FOLDERS = 100;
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

/** Tasks in four states, with a due date that the list turns on and a reminder of their own. */
describe.skip("Reminder benchmarks of tasks", () => {
    beforeAll(() => {
        getContext().init(() => {
            saveOptions();
            insertTasks();
            becca_loader.load();
        });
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

    afterAll(() => cleanUp(TASK_PREFIX), 600_000);

    it("9 and 10: finds tasks by a reminder and by a due date, then builds at start", () => {
        const day = "2026-12-15";
        const reminders = timeQueries(`note.hasReminderFor(${day})`, 10);
        const due = timeQueries(`note.isDueOn(${day})`, 10);
        console.log(`Reminder benchmark 9, ${TASK_COUNT} tasks: hasReminderFor() `
            + `${reminders.text}; isDueOn() ${due.text}`);
        // The state of a task keeps it out of no search.
        expect(reminders.count).toBe(TASK_COUNT / 20);
        expect(due.count).toBeGreaterThanOrEqual(TASK_COUNT / 20);

        fakeClock(BEFORE);
        const info = vi.spyOn(getLog(), "info");
        startService(new FakeWait());
        drive(() => readBuild(info) !== null);
        const build = readBuild(info);
        console.log(`Reminder benchmark 10, build at start: ${describeBuild(build)}`);
        // The list carries the label itself, so the service reads it as well.
        expect(build?.notes).toBe(TASK_COUNT + 1);
    }, 600_000);
});

/**
 * The workloads of the search by reminder date (`note.hasReminderFor()`): the calendar of the
 * first block, counted rules within and past the reach of their counts, and nested folders that
 * each pass a relation on. Each prints one line that starts with "Reminder search benchmark".
 */
describe.skip("Reminder benchmarks of notifications about the start and the end", () => {
    const noteId = `${BOTH_PREFIX}Note`;
    const settings = { zone: ZONE, allDayTime: "09:00" };

    beforeAll(() => {
        getContext().init(() => {
            saveOptions();
            getSql().transactional(() => {
                insertNote(noteId, "root", 0);
                for (let index = 0; index < 50; index++) {
                    insertAttribute(`${noteId}a${index}`, noteId, "reminder",
                        `2026-12-15 09:${pad(index)} -> 10:${pad(index)} notifyBeforeEnd=on`, false,
                        { position: index });
                }
            });
            becca_loader.load();
        });
    });

    afterEach(() => {
        notificationService?.stop();
        notificationService = null;
        vi.useRealTimers();
        getContext().init(() => clearNotifications());
    });

    afterAll(() => cleanUp(BOTH_PREFIX));

    it("8: reads a note with 50 labels of two notifications, and commits its 100 cards", () => {
        fakeClock(DUE + DAY);
        const readMs = median(Array.from({ length: 100 }, () =>
            timed(() => readNoteReminders(noteId, settings))));
        const { reminders } = readNoteReminders(noteId, settings);
        const notifications = makeNotificationService();
        notificationService = notifications;
        let raises = 0;
        let commitMs = 0;
        // The pace raises 20 a minute, which the budget of the producer also allows.
        for (const [ index, definition ] of reminders.entries()) {
            const nowMs = DUE + DAY + Math.floor(index / 20) * MINUTE;
            vi.setSystemTime(nowMs);
            const commit = commitTarget(notifications, toCommitTarget(definition), nowMs);
            raises += commit.raises;
            commitMs += commit.commitMs;
        }
        console.log(`Reminder benchmark 8, a note with 50 labels of two notifications: the read `
            + `${ms(readMs)} ms (median of 100), the commit of ${raises} cards ${ms(commitMs)} ms`);
        expect([ reminders.length, raises ]).toEqual([ 100, 100 ]);
    }, 600_000);
});

describe.skip("Reminder search benchmarks", () => {
    beforeAll(() => {
        const startedMs = performance.now();
        getContext().init(() => {
            saveOptions();
            insertNotes();
            insertSearchNotes();
        });
        const insertedMs = performance.now();
        getContext().init(() => becca_loader.load());
        console.log(`Reminder search benchmark setup: ${Object.keys(becca.notes).length} notes, `
            + `written by SQL in ${ms(insertedMs - startedMs)} ms, Becca loaded in `
            + `${ms(performance.now() - insertedMs)} ms; Node ${process.version}, `
            + `${process.platform} ${process.arch}`);
    }, 900_000);

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    afterAll(() => {
        cleanUp(SEARCH_PREFIX);
        cleanUp(PREFIX);
    }, 900_000);

    it("W1 and W2: the calendar, all of it and ten notes of it", () => {
        const day = "2026-12-15";
        const all = timeQueries(`note.hasReminderFor(${day})`, 3);
        const years = timeQueries("note.hasReminderFor(2026 -> 2027)", 3);
        // Some rules of the other workloads fall on the same day.
        expect(all.count).toBeGreaterThanOrEqual(NOTE_COUNT);
        const scoped = timeQueries(`#benchScope and note.hasReminderFor(${day})`, 5);
        expect(scoped.count).toBe(10);
        const parts = takeQueryApart(Object.keys(becca.notes), rangeOf(day));
        const scopedParts = takeQueryApart(scopedNoteIds(), rangeOf(day));
        console.log(`Reminder search benchmark W1, ${NOTE_COUNT} entries: a day ${all.text}; `
            + `two years ${years.text}; apart: ${parts.text}`);
        console.log(`Reminder search benchmark W2, 10 notes of the calendar: ${scoped.text}; `
            + `apart: ${scopedParts.text}; collectReminderNotes() is `
            + `${(100 * scopedParts.collectMs / scoped.firstMs).toFixed(0)}% of the first query`);
    }, 900_000);

    it("W3: counted rules, and the same series with UNTIL, for a range of one month", () => {
        const steps = spyOnSteps();
        const counted = timeQueries(
            "#benchCounted and note.hasReminderFor(2026-12)", 10, steps);
        const until = timeQueries("#benchUntil and note.hasReminderFor(2026-12)", 10, steps);
        console.log(`Reminder search benchmark W3, ${COUNTED_NOTES} monthly rules of 10,000 `
            + `occurrences: ${counted.text}; with UNTIL ${until.text}; within twice the `
            + `reference: ${counted.firstMs <= 2 * until.firstMs
                && counted.restMs <= 2 * until.restMs}`);
        expect(counted.misses).toEqual(Array.from({ length: 10 }, () => 0));
        expect(counted.count).toBe(until.count);
    }, 900_000);

    it("W4: the calendar queried ten times, each with a new context, as typing does", () => {
        const typed = timeQueries("note.hasReminderFor(2026-12-14 -> 2026-12-20)", 10);
        console.log(`Reminder search benchmark W4, ${NOTE_COUNT} entries: ${typed.text}`);
        expect(typed.count).toBeGreaterThanOrEqual(NOTE_COUNT);
    }, 900_000);

    it("W5 and W7: counted rules past the reach of their counts, before and after the service",
        () => {
                const steps = spyOnSteps();
            const query = "#benchCounted and note.hasReminderFor(2900)";
            const past = timeQueries(query, 10, steps);
            console.log(`Reminder search benchmark W5, ${COUNTED_NOTES} rules past their counts: `
                + `${past.text}`);
            expect(past.count).toBe(0);

            readAsService(0, 2000);
            const afterTwoThousand = timeQueries(query, 1, steps);
            readAsService(500, 9500);
            const afterMore = timeQueries(query, 1, steps);
            console.log("Reminder search benchmark W7, the query of W5 after the service read "
                + `the ends of 2,000 rules: ${afterTwoThousand.text}; after 9,500 more, 8,000 of `
                + `them new: ${afterMore.text}`);
        }, 900_000);

    it("W6: a sweep past the reach of 10,000 and of 10,001 counted rules", () => {
        const steps = spyOnSteps();
        const fits = timeQueries("#benchSweep and note.hasReminderFor(2900)", 3, steps);
        const overflows = timeQueries(
            "(#benchSweep or #benchSweepMore) and note.hasReminderFor(2900)", 3, steps);
        console.log(`Reminder search benchmark W6, ${SWEEP_NOTES} rules of 1,000 occurrences: `
            + `${fits.text}; ${SWEEP_NOTES + 1} rules: ${overflows.text}`);
    }, 900_000);

    it("W8: nested folders, each with a relation that passes a #reminder on", () => {
        const expansions = vi.spyOn(BNote.prototype, "getTargetRelations");
        const collectMs = timed(() => collectReminderNotes());
        const counts = new Map<string, number>();
        for (const note of expansions.mock.contexts as BNote[]) {
            counts.set(note.noteId, (counts.get(note.noteId) ?? 0) + 1);
        }
        const expanded = expansions.mock.calls.length;
        expansions.mockRestore();
        const query = timeQueries("#benchNested and note.hasReminderFor(2026-12-17)", 3);
        console.log(`Reminder search benchmark W8, ${NESTED_FOLDERS} nested folders of `
            + `${NESTED_FOLDERS} entries: collectReminderNotes() ${ms(collectMs)} ms over every `
            + `reminder of the database, ${expanded} expansions of ${counts.size} notes, at most `
            + `${Math.max(...counts.values())} of one note; the query ${query.text}`);
        expect(Math.max(...counts.values())).toBeLessThanOrEqual(2);
        expect(query.count).toBe(NESTED_FOLDERS * NESTED_FOLDERS);
    }, 900_000);
});

/**
 * The notes of the search workloads, beside the calendar of `insertNotes()`: ten entries of it
 * labeled `#benchScope`; monthly rules of 10,000 occurrences and the same series with `UNTIL`;
 * monthly rules of 1,000 occurrences for a sweep; nested folders with a relation each.
 */
function insertSearchNotes() {
    const label = (noteId: string, name: string, value = "") =>
        insertAttribute(`${noteId}${name}`.slice(0, 32), noteId, name, value, false);
    getSql().transactional(() => {
        const container = `${SEARCH_PREFIX}Root`;
        insertNote(container, "root", 1);
        for (let index = 0; index < 10; index++) {
            label(noteIdOf(index * 9_973), "benchScope");
        }
        for (let index = 0; index < COUNTED_NOTES; index++) {
            const start = uniqueStart(index);
            const counted = `${SEARCH_PREFIX}C${index}`;
            insertNote(counted, container, index);
            label(counted, "reminder", `${start} 09:00 RRULE:FREQ=MONTHLY;COUNT=10000`);
            label(counted, "benchCounted");
            const bounded = `${SEARCH_PREFIX}U${index}`;
            insertNote(bounded, container, index);
            label(bounded, "reminder", `${start} 09:00 RRULE:FREQ=MONTHLY;UNTIL=`
                + `${lastOfMonthly(start, 10_000).replace(/-/g, "")}T090000`);
            label(bounded, "benchUntil");
        }
        for (let index = 0; index <= SWEEP_NOTES; index++) {
            const noteId = `${SEARCH_PREFIX}S${index}`;
            insertNote(noteId, container, index);
            label(noteId, "reminder", `${uniqueStart(index)} 09:00 RRULE:FREQ=MONTHLY;COUNT=1000`);
            label(noteId, index < SWEEP_NOTES ? "benchSweep" : "benchSweepMore");
        }
        const template = `${SEARCH_PREFIX}Template`;
        insertNote(template, container, 0);
        label(template, "reminder");
        let parent = container;
        for (let folder = 0; folder < NESTED_FOLDERS; folder++) {
            const folderId = `${SEARCH_PREFIX}F${folder}`;
            insertNote(folderId, parent, folder);
            insertAttribute(`${folderId}inherit`, folderId, "inherit", template, true,
                { type: "relation" });
            for (let child = 0; child < NESTED_FOLDERS; child++) {
                const childId = `${SEARCH_PREFIX}K${folder}x${child}`;
                insertNote(childId, folderId, child + 1);
                label(childId, "startDate", "2026-12-17");
                label(childId, "benchNested");
            }
            parent = folderId;
        }
    });
}

/**
 * A start from 1990 to 2049 on a day from the 1st to the 28th, another one for each index below
 * 20,160: 7,919 is prime to the 20,160 dates, so the multiples run through all of them.
 */
function uniqueStart(index: number) {
    const date = (index * 7_919) % 20_160;
    const year = 1990 + Math.floor(date / 336);
    return `${year}-${pad(Math.floor((date % 336) / 28) + 1)}-${pad((date % 28) + 1)}`;
}

/** The date `count - 1` months after a start on a day from the 1st to the 28th. */
function lastOfMonthly(start: string, count: number) {
    const [ year, month, day ] = start.split("-").map(Number);
    const index = year * 12 + month - 1 + count - 1;
    return `${Math.floor(index / 12)}-${pad(index % 12 + 1)}-${pad(day)}`;
}

/**
 * Runs a query `times` times, each with a new context, and describes the times and the misses of
 * `lastOccurrences`, the steps to the end of a rule with `COUNT`.
 */
function timeQueries(query: string, times: number, steps?: StepSpy) {
    const durations: number[] = [];
    const misses: number[] = [];
    const countSteps = () =>
        steps?.mock.calls.filter(([ rule ]) => rule.count !== null).length ?? 0;
    let count = 0;
    for (let run = 0; run < times; run++) {
        const stepsBefore = countSteps();
        durations.push(timed(() => {
            count = searchService.findResultsWithQuery(query, new SearchContext()).length;
        }));
        misses.push(countSteps() - stepsBefore);
    }
    const [ firstMs, ...rest ] = durations;
    const restMs = rest.length > 0 ? median(rest) : firstMs;
    const missText = steps ? `, misses ${misses.join(" ")}` : "";
    return {
        count, firstMs, restMs, misses,
        text: `${count} found, the first query ${ms(firstMs)} ms, the next ${ms(restMs)} ms `
            + `(median of ${rest.length})${missText}`
    };
}

/**
 * The parts of a query on `noteIds`: the candidates, the walk of each, the reminders read from the
 * lists, the two hashes over the same inputs and the match.
 */
function takeQueryApart(noteIds: string[], range: { from: number; to: number }) {
    const settings = { zone: ZONE, allDayTime: "09:00" };
    const allDayTime = readAllDayTime(settings.allDayTime);
    let candidates = new Set<string>();
    const collectMs = timed(() => {
        candidates = collectReminderNotes();
    });
    const pass = createLabelWalkPass();
    const lists: [ string, ReachingAttribute[] ][] = [];
    const walkMs = timed(() => {
        for (const noteId of noteIds) {
            const list = candidates.has(noteId) ? walkReminderNote(noteId, pass) : null;
            if (Array.isArray(list)) {
                lists.push([ noteId, list ]);
            }
        }
    });
    const definitions: ReminderDefinition[] = [];
    const readMs = timed(() => {
        for (const [ noteId, list ] of lists) {
            definitions.push(...readRemindersFrom(noteId, list, settings).reminders);
        }
    });
    const hashMs = timed(() => {
        for (const definition of definitions) {
            const key = getReminderKey({
                reminderClass: definition.reminderClass,
                anchorId: definition.anchorId, start: definition.start,
                recurrence: definition.recurrence, leadTime: definition.schedule.leadTime,
                end: null
            });
            getReminderNotificationId({
                noteId: definition.noteId, key, zone: settings.zone,
                allDayTime: definition.schedule.isAllDay ? settings.allDayTime : null
            });
        }
    });
    let matched = 0;
    const matchMs = timed(() => {
        for (const { schedule } of definitions) {
            matched += matchesRange(schedule, allDayTime, range) ? 1 : 0;
        }
    });
    return {
        collectMs,
        text: `collectReminderNotes() ${ms(collectMs)} ms for ${candidates.size} candidates, `
            + `the walk ${ms(walkMs)} ms for ${lists.length} notes, readRemindersFrom() `
            + `${ms(readMs)} ms for ${definitions.length} reminders, of which the two hashes `
            + `${ms(hashMs)} ms (${(100 * hashMs / readMs).toFixed(0)}%), matchesRange() `
            + `${ms(matchMs)} ms for ${matched} matches`
    };
}

function rangeOf(operand: string) {
    const parsed = parseDateRange(operand, readProcessClock());
    if (!("range" in parsed)) {
        throw new Error(`${operand} is no range.`);
    }
    return parsed.range;
}

function scopedNoteIds() {
    return becca.findAttributes("label", "benchScope").map(({ noteId }) => noteId);
}

type StepSpy = { mock: { calls: [ SimpleRule, number ][] } };

/** Spies on the steps of `lastOccurrences` to the end of a rule. */
function spyOnSteps(): StepSpy {
    const memo = lastOccurrences as unknown as {
        step: (rule: SimpleRule, start: number) => number;
    };
    return vi.spyOn(memo, "step");
}

/** Reads the last occurrences of `count` rules of the sweep, as the service reads them. */
function readAsService(from: number, count: number) {
    const settings = { zone: ZONE, allDayTime: "09:00" };
    for (let index = from; index < from + count; index++) {
        const noteId = `${SEARCH_PREFIX}S${index}`;
        for (const { schedule } of readNoteReminders(noteId, settings).reminders) {
            expect(schedule.lastOccurrence).toBeGreaterThan(0);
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
    return commitTarget(notifications, getCommitTarget(noteId), DUE);
}

/** Runs the commit of a reminder at a time, with capacity to raise. */
function commitTarget(notifications: NotificationService, target: CommitTarget, nowMs: number) {
    const startedMs = performance.now();
    const result = getContext().init(() => commitReminder(target, {
        nowMs,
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
        holdsSlot: false,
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
    return toCommitTarget(definition);
}

function toCommitTarget(definition: ReminderDefinition): CommitTarget {
    return {
        noteId: definition.noteId, id: definition.notificationId, key: definition.key, definition,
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
        insertAttribute(`${template}N`, template, "reminder:notifyBeforeStart", "15m", false,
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
        const items = [ rule, lead ? `notifyBeforeStart=${lead}` : null ].filter(Boolean);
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
        label("n", "reminder:notifyBeforeStart", lead);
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
            holdsSlot: false, isNoteWaiting: false, isFirstSyncPending: false, heldSinceMs: null,
            canEndUnresolved: false, erasedUpToMs: null
        });
        if (live.has(entry)) {
            countYears("live");
            continue;
        }
        dismissCard({ id: definition.notificationId, raisedAtMs: dueMs }, {},
            { nowMs: dueMs + 3 * MINUTE, source: "user", notifications });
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

/** Every twentieth task falls on one day, and one of five repeats each week. */
function insertTasks() {
    const list = `${TASK_PREFIX}List`;
    getSql().transactional(() => {
        insertNote(list, "root", 1);
        insertAttribute(`${list}due`, list, "due", "", true);
        for (let index = 0; index < TASK_COUNT; index++) {
            const noteId = `${TASK_PREFIX}${index}`;
            const day = `2026-12-${pad(1 + index % 20)}`;
            const labels: [ string, string ][] = [
                [ "dueDate", day ], [ "reminder", `${day} 08:00 | Prepare` ]
            ];
            const state = TASK_STATES[Math.floor(index / 20) % TASK_STATES.length];
            if (state) {
                labels.push([ "taskState", state ]);
            }
            if (Math.floor(index / 20) % 5 === 0) {
                labels.push([ "taskRecurrence", "RRULE:FREQ=WEEKLY" ]);
            }
            insertNote(noteId, list, index);
            for (const [ name, value ] of labels) {
                insertAttribute(`${noteId}${name}`, noteId, name, value, false);
            }
        }
    });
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
        clearTables(TABLES);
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
