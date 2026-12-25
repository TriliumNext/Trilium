/** The schedule of a reminder whose task was closed: the pauses of `schedule.ts`. */
import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    formatLocalDateTime,
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    getOccurrenceAfter,
    parseSimpleRule,
    withCountedStart
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import { getReminderZone, type ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { describe, expect, it } from "vitest";

import {
    findNextOccurrence,
    getPausedThrough,
    getReminderSchedule,
    isRetired,
    isSuppressed,
    type ReminderPause,
    type ReminderSchedule,
    type ScheduleAnswer,
    type ScheduleDefinition,
    withoutLastingPause,
    withPauseEndedAt
} from "./schedule.js";

const ZONE = zoneOf("Europe/Bucharest");
const ALL_DAY_TIME = 9 * 60;
const CONTEXT = { zone: ZONE, allDayTime: ALL_DAY_TIME };
const MINUTE = 60_000;
/** The date from which every row of a case applies. */
const WRITTEN_MS = at("2026-12-01T00:00");

/** Fridays from 25 December 2026, each notified at 09:00. */
const WEEKLY = "RRULE:FREQ=WEEKLY";

describe("the occurrences that a closing of a due date covers", () => {
    it.each([
        // Closed before the due date, on it before and after its notification, and later.
        [ "2026-12-23T12:00", "0m", "2026-12-25", "2027-01-01T09:00" ],
        [ "2026-12-25T08:00", "0m", "2026-12-25", "2027-01-01T09:00" ],
        [ "2026-12-25T10:00", "0m", "2026-12-25", "2027-01-01T09:00" ],
        [ "2026-12-28T12:00", "0m", "2026-12-25", "2027-01-01T09:00" ],
        [ "2026-12-31T23:59", "0m", "2026-12-25", "2027-01-01T09:00" ],
        // Closed on the day of a later date, which it then covers.
        [ "2027-01-01T00:00", "0m", "2027-01-01", "2027-01-08T09:00" ],
        [ "2027-01-01T08:00", "0m", "2027-01-01", "2027-01-08T09:00" ],
        // The notification of 1 January came the day before, or the week before.
        [ "2026-12-31T08:59", "1d", "2026-12-25", "2026-12-31T09:00" ],
        [ "2026-12-31T09:00", "1d", "2027-01-01", "2027-01-07T09:00" ],
        [ "2026-12-25T12:00", "7d", "2027-01-01", "2027-01-01T09:00" ],
        // A year before the first date.
        [ "2025-12-25T12:00", "0m", "2026-12-25", "2027-01-01T09:00" ]
    ])("closed at %s, with a lead time of %s: through %s, and the next at %s",
        (closedAt, lead, through, wake) => {
            const task = definition("2026-12-25", { rule: WEEKLY, lead,
                pauses: [ closed(closedAt) ] });
            expect(format(getPausedThrough(task, CONTEXT))).toBe(through);
            const { current, nextWakeMs } = scheduleAt(task, closedAt);
            expect(current).toBeNull();
            expect(nextWakeMs === null ? null : localOf(nextWakeMs)).toBe(wake);
            expect(isSuppressed(task, CONTEXT)).toBe(false);

            const { current: next } = scheduleAt(task, wake);
            expect(next && localOf(next.raisedAtMs)).toBe(wake);
            const found = findNextOccurrence(task, contextAt(closedAt));
            expect(found?.occurrence).toBe(next?.occurrence);
        });

    it("notifies each day of a daily task that is closed late in the evening before", () => {
        const daily = (closedAt: string) => definition("2026-12-25", {
            rule: "RRULE:FREQ=DAILY", pauses: [ closed(closedAt) ] });
        expect(format(getPausedThrough(daily("2026-12-26T23:59"), CONTEXT))).toBe("2026-12-26");
        expect(scheduleAt(daily("2026-12-26T23:59"), "2026-12-27T09:00").current)
            .toMatchObject({ occurrence: local("2026-12-27") });
        // 00:30 of the 27th in the zone is 22:30 of the 26th in UTC.
        const afterMidnight = daily("2026-12-27T00:30");
        expect(format(getPausedThrough(afterMidnight, CONTEXT))).toBe("2026-12-27");
        expect(scheduleAt(afterMidnight, "2026-12-27T09:00").current).toBeNull();
        expect(scheduleAt(afterMidnight, "2026-12-28T09:00").current)
            .toMatchObject({ occurrence: local("2026-12-28") });
        // The same instant is the 26th in New York.
        const newYork = { zone: zoneOf("America/New_York"), allDayTime: ALL_DAY_TIME };
        expect(format(getPausedThrough(afterMidnight, newYork))).toBe("2026-12-26");
    });

    it("leaves none of a series that has ended, nor of a single date", () => {
        const ended = definition("2026-12-25", { rule: "RRULE:FREQ=WEEKLY;UNTIL=20270101",
            pauses: [ closed("2027-01-01T12:00") ] });
        const single = definition("2026-12-25", { pauses: [ closed("2026-12-01T12:00") ] });
        const longGone = definition("2026-12-25", { rule: "RRULE:FREQ=WEEKLY;UNTIL=20270101",
            pauses: [ closed("2028-01-01T12:00") ] });
        for (const task of [ ended, single, longGone ]) {
            expect(isSuppressed(task, CONTEXT)).toBe(true);
            for (const now of [ "2026-12-25T09:00", "2027-01-01T09:00", "2027-01-08T09:00" ]) {
                expect(scheduleAt(task, now), now).toMatchObject({ current: null,
                    nextWakeMs: null, isFinished: true });
            }
            expect(findNextOccurrence(task, contextAt("2026-12-02T00:00"))).toBeNull();
            // Open again, it is as a task that was never closed.
            const open = withoutLastingPause(task);
            expect(isSuppressed(open, CONTEXT)).toBe(false);
            expect(scheduleAt(open, "2026-12-25T09:00").current)
                .toMatchObject({ occurrence: local("2026-12-25") });
        }
        // One date is left of a series closed before its last date.
        expect(isSuppressed(definition("2026-12-25", { rule: "RRULE:FREQ=WEEKLY;UNTIL=20270101",
            pauses: [ closed("2026-12-31T12:00") ] }), CONTEXT)).toBe(false);
    });

    it("ends once the task is opened, while the ones before it stay as they were", () => {
        const earlier = closed("2026-12-20T12:00", { until: "2026-12-21T12:00" });
        const lasting = closed("2026-12-25T10:00");
        const endMs = at("2026-12-26T12:00");
        const opened = withPauseEndedAt(
            definition("2026-12-25", { pauses: [ earlier, lasting ] }), endMs);
        expect(opened.pauses).toEqual([ earlier, { ...lasting, untilMs: endMs } ]);
        expect(withPauseEndedAt(definition("2026-12-25"), endMs).pauses).toBeUndefined();
    });

    it("covers the first date of a series whose rule does not match it", () => {
        // 25 December 2026 is a Friday, and the rule gives the Mondays after it.
        const task = definition("2026-12-25", { rule: "RRULE:FREQ=WEEKLY;BYDAY=MO",
            pauses: [ closed("2026-12-20T12:00") ] });
        expect(format(getPausedThrough(task, CONTEXT))).toBe("2026-12-25");
        expect(scheduleAt(task, "2026-12-25T09:00").current).toBeNull();
        expect(scheduleAt(task, "2026-12-28T09:00").current)
            .toMatchObject({ occurrence: local("2026-12-28") });
    });

    it("covers nothing of a series without a date", () => {
        // The rule ends before the start, which it does not count.
        const task = definition("2026-12-25", { pauses: [ closed("2026-12-28T12:00") ] });
        const rule = parseSimpleRule("RRULE:FREQ=WEEKLY;UNTIL=20261220");
        const empty = {
            ...task, rule, lastOccurrence: rule ? getLastOccurrence(rule, task.start) : task.start
        };
        expect(empty.lastOccurrence).toBe(-Infinity);
        expect(getPausedThrough(empty, CONTEXT)).toBe(-Infinity);
        expect(isSuppressed(empty, CONTEXT)).toBe(true);
        expect(scheduleAt(empty, "2026-12-25T09:00"))
            .toMatchObject({ current: null, nextWakeMs: null, isFinished: true });
    });

    it("covers every date for a closing without a date that can be read", () => {
        const task = definition("2026-12-25", { rule: WEEKLY,
            pauses: [ { occurrences: "next", sinceMs: Infinity, untilMs: null } ] });
        expect(getPausedThrough(task, CONTEXT)).toBe(Infinity);
        expect(isSuppressed(task, CONTEXT)).toBe(true);
        expect(scheduleAt(task, "2027-01-08T09:00").current).toBeNull();
    });

    it("covers every date of an event while its note is closed", () => {
        const event = definition("2026-12-25T10:00", { rule: WEEKLY, end: "2026-12-25T11:00",
            pauses: [ closed("2026-12-28T12:00", { occurrences: "all" }) ] });
        expect(getPausedThrough(event, CONTEXT)).toBe(Infinity);
        expect(isSuppressed(event, CONTEXT)).toBe(true);
        for (const now of [ "2026-12-28T12:00", "2027-01-01T10:00", "2030-01-04T10:00" ]) {
            expect(scheduleAt(event, now), now)
                .toMatchObject({ current: null, nextWakeMs: null, isFinished: true });
        }
    });

    it("follows several closings at once: the one that covers most counts", () => {
        const task = definition("2026-12-25", { rule: WEEKLY, pauses: [
            closed("2026-12-20T12:00", { until: "2026-12-21T12:00" }),
            closed("2027-01-08T12:00"), closed("2026-12-28T12:00") ] });
        expect(format(getPausedThrough(task, CONTEXT))).toBe("2027-01-08");
    });
});

describe("a closing that has ended", () => {
    const daily = (...pauses: ReminderPause[]) =>
        definition("2026-12-25", { rule: "RRULE:FREQ=DAILY", pauses });

    it("keeps silent what passed in it, and leaves the rest as without it", () => {
        // An all-day date ends at the midnight after it.
        const rows: [ string, string, string | null ][] = [
            // Opened again before the first date ended: nothing passed.
            [ "2026-12-20T12:00", "2026-12-21T12:00", null ],
            [ "2026-12-25T10:00", "2026-12-25T23:59", null ],
            [ "2026-12-25T10:00", "2026-12-26T00:00", "2026-12-25" ],
            [ "2026-12-25T10:00", "2026-12-26T12:00", "2026-12-25" ],
            // The closing covers no date after its day, however long it lasted.
            [ "2026-12-25T10:00", "2027-01-05T12:00", "2026-12-25" ],
            // The 25th ended with the closing, so before it, and no later date is covered.
            [ "2026-12-26T00:00", "2026-12-26T12:00", null ],
            [ "2026-12-26T00:00", "2026-12-27T12:00", "2026-12-26" ],
            [ "2026-12-25T23:59", "2026-12-26T00:00", "2026-12-25" ]
        ];
        for (const [ since, until, through ] of rows) {
            const task = daily(closed(since, { until }));
            const silent = getPausedThrough(task, CONTEXT);
            expect(silent === -Infinity ? null : format(silent), `${since} ${until}`)
                .toBe(through);
            expect(isSuppressed(task, CONTEXT)).toBe(false);
        }
    });

    it("silences every date that passed in it for a class that pauses all of them", () => {
        const event = definition("2026-12-25T10:00", { rule: "RRULE:FREQ=DAILY",
            end: "2026-12-25T11:00", pauses: [ closed("2026-12-26T10:30",
                { until: "2026-12-29T10:30", occurrences: "all" }) ] });
        expect(format(getPausedThrough(event, CONTEXT))).toBe("2026-12-28T10:00");
        // The one that is going on notifies at the reopening, and so does each later one.
        expect(scheduleAt(event, "2026-12-29T10:30").current)
            .toMatchObject({ occurrence: local("2026-12-29T10:00") });
        expect(scheduleAt(event, "2026-12-30T10:00").current)
            .toMatchObject({ occurrence: local("2026-12-30T10:00") });
    });

    it("raises a date that has not ended at the reopening, at its time or at once", () => {
        const task = definition("2026-12-25T17:00",
            { lead: "2h", pauses: [ closed("2026-12-24T12:00", { until: "2026-12-25T16:00" }) ] });
        expect(scheduleAt(task, "2026-12-25T16:00").current).toMatchObject({
            occurrence: local("2026-12-25T17:00"), raisedAtMs: at("2026-12-25T15:00") });
        const early = definition("2026-12-25T17:00",
            { lead: "2h", pauses: [ closed("2026-12-24T12:00", { until: "2026-12-25T14:00" }) ] });
        expect(scheduleAt(early, "2026-12-25T14:00")).toMatchObject({ current: null,
            nextWakeMs: at("2026-12-25T15:00") });
        const late = definition("2026-12-25T17:00",
            { lead: "2h", pauses: [ closed("2026-12-24T12:00", { until: "2026-12-25T17:00" }) ] });
        expect(scheduleAt(late, "2026-12-25T17:00")).toMatchObject({ current: null,
            isFinished: true });
    });

    it("keeps a date that was missed in an earlier closing silent through a later one", () => {
        const task = daily(closed("2026-12-25T10:00", { until: "2026-12-26T12:00" }),
            closed("2026-12-26T13:00", { until: "2026-12-26T14:00" }));
        expect(format(getPausedThrough(task, CONTEXT))).toBe("2026-12-25");
        expect(isRetired(task, { occurrence: local("2026-12-25"), untilMs: null }, CONTEXT))
            .toBe(true);
        expect(isRetired(task, { occurrence: local("2026-12-26"), untilMs: null }, CONTEXT))
            .toBe(false);
    });

    it("walks over no dates of a daily series that is ten years old", () => {
        let steps = 0;
        const counting = {
            toInstant: (time: number) => {
                steps++;
                return ZONE.toInstant(time);
            },
            toLocalMinutes: (instantMs: number) => ZONE.toLocalMinutes(instantMs)
        } as ReminderZone;
        const task = definition("2016-12-25", { rule: "RRULE:FREQ=DAILY", pauses: [
            closed("2017-01-01T12:00", { until: "2026-12-20T12:00" }),
            closed("2017-01-01T12:00", { until: "2026-12-20T12:00", occurrences: "all" }) ] });
        expect(format(getPausedThrough(task, { zone: counting, allDayTime: ALL_DAY_TIME })))
            .toBe("2026-12-19");
        expect(steps).toBeLessThan(20);
    });
});

describe("a snooze and a card of a closed task", () => {
    const task = (...pauses: ReminderPause[]) =>
        definition("2026-12-25", { rule: "RRULE:FREQ=MONTHLY", pauses });
    const snoozed = (occurrence: string, until: string): ScheduleAnswer =>
        ({ kind: "snoozed", occurrence: local(occurrence), untilMs: at(until) });

    it("brings no snooze of a covered date back, and one of a later date at its end", () => {
        const invoice = task(closed("2026-12-26T12:00"));
        const covered = snoozed("2026-12-25", "2026-12-28T10:00");
        expect(scheduleAt(invoice, "2026-12-28T10:00", covered)).toMatchObject({ current: null,
            nextWakeMs: at("2027-01-25T09:00") });
        expect(scheduleAt(invoice, "2026-12-27T10:00", covered)).toMatchObject({ current: null,
            nextWakeMs: at("2027-01-25T09:00") });
        expect(scheduleAt(invoice, "2027-01-25T09:00", covered).current)
            .toMatchObject({ occurrence: local("2027-01-25"), isSnoozeReturn: false });

        const later = snoozed("2027-01-25", "2027-01-28T10:00");
        expect(scheduleAt(invoice, "2027-01-26T10:00", later).nextWakeMs)
            .toBe(at("2027-01-28T10:00"));
        expect(scheduleAt(invoice, "2027-01-28T10:00", later).current).toEqual({
            occurrence: local("2027-01-25"), raisedAtMs: at("2027-01-28T10:00"),
            isSnoozeReturn: true });
    });

    it("counts a snooze of a closing that ended by when it came back", () => {
        const invoice = task(closed("2026-12-26T12:00", { until: "2026-12-28T12:00" }));
        const rows: [ string, boolean ][] = [
            // Before the closing, at its start, in it, at its end, and after it.
            [ "2026-12-26T11:59", false ], [ "2026-12-26T12:00", false ],
            [ "2026-12-26T12:01", true ], [ "2026-12-28T12:00", true ],
            [ "2026-12-28T12:01", false ]
        ];
        // The date itself ended before the closing, so nothing else silences it.
        expect(getPausedThrough(task(closed("2026-12-26T12:00", { until: "2026-12-28T12:00" })),
            CONTEXT)).toBe(-Infinity);
        for (const [ until, isLost ] of rows) {
            const answer = snoozed("2026-12-25", until);
            expect(isRetired(invoice, answer as { occurrence: number; untilMs: number }, CONTEXT),
                until).toBe(isLost);
            const { current } = scheduleAt(invoice, "2026-12-29T12:00", answer);
            expect(current?.isSnoozeReturn ?? false, until).toBe(!isLost);
        }
        // The closing covers no date after its day.
        expect(isRetired(invoice, { occurrence: local("2027-01-25"),
            untilMs: at("2026-12-27T12:00") }, CONTEXT)).toBe(false);
    });

    it("brings back a snooze of an earlier date, though a later one passed in the closing", () => {
        // The 26th passed in the closing, the 25th before it, and its snooze ends after it.
        const daily = definition("2026-12-25", { rule: "RRULE:FREQ=DAILY",
            pauses: [ closed("2026-12-26T12:00", { until: "2026-12-27T08:00" }) ] });
        const answer = snoozed("2026-12-25", "2026-12-27T08:30");
        expect(format(getPausedThrough(daily, CONTEXT))).toBe("2026-12-26");
        expect(scheduleAt(daily, "2026-12-27T08:00", answer).nextWakeMs)
            .toBe(at("2026-12-27T08:30"));
        expect(scheduleAt(daily, "2026-12-27T08:30", answer).current)
            .toMatchObject({ occurrence: local("2026-12-25"), isSnoozeReturn: true });
    });

    it("counts no card or answer of a date before the start of a series that moved on", () => {
        const moved = definition("2027-01-25", { rule: "RRULE:FREQ=MONTHLY" });
        const covered = snoozed("2026-12-25", "2026-12-28T10:00");
        expect(isRetired(moved, { occurrence: local("2026-12-25"), untilMs: null }, CONTEXT))
            .toBe(true);
        expect(isRetired(moved, { occurrence: local("2027-01-25"), untilMs: null }, CONTEXT))
            .toBe(false);
        expect(scheduleAt(moved, "2026-12-28T10:00", covered)).toMatchObject({ current: null,
            nextWakeMs: at("2027-01-25T09:00") });
    });

    it("lets a dismissal stand, which nothing brings back", () => {
        const invoice = task(closed("2026-12-26T12:00", { until: "2026-12-28T12:00" }));
        const dismissed: ScheduleAnswer = { kind: "dismissed", occurrence: local("2026-12-25") };
        for (const reminder of [ invoice, withoutLastingPause(invoice) ]) {
            expect(scheduleAt(reminder, "2026-12-29T12:00", dismissed)).toMatchObject({
                current: null, nextWakeMs: at("2027-01-25T09:00") });
        }
    });
});

describe("a model of the pauses", () => {
    it("gives the answers of the schedule over random closings, answers and times", () => {
        const random = createRandom(20261224);
        let checked = 0;
        const seen = { silent: 0, returned: 0, lost: 0, skipped: 0, next: 0, suppressed: 0 };
        for (let round = 0; round < 1000; round++) {
            const reminder = randomDefinition(random);
            const model = new Model(reminder);
            const answer = randomAnswer(random, model);
            const effectiveSinceMs = WRITTEN_MS + (random() < 0.8 ? 0 : random() * 40 * DAY);
            for (let index = 0; index < 6; index++) {
                const nowMs = randomTime(random, model);
                const context = { ...CONTEXT, answer, effectiveSinceMs, nowMs };
                const expected = model.schedule(context);
                const actual = getReminderSchedule(reminder, context);
                const text = () => describeCase(reminder, answer, nowMs, effectiveSinceMs);
                expect({ current: actual.current, nextWakeMs: actual.nextWakeMs }, text())
                    .toEqual(expected);
                expect(findNextOccurrence(reminder, context)?.occurrence ?? null, text())
                    .toBe(model.findNext(context));
                checked++;
                seen.returned += expected.current?.isSnoozeReturn ? 1 : 0;
                seen.next += expected.nextWakeMs === null ? 0 : 1;
            }
            for (const occurrence of model.occurrences.slice(0, 12)) {
                expect(isRetired(reminder, { occurrence, untilMs: null }, CONTEXT),
                    describeCase(reminder, answer, 0, 0)).toBe(model.isRetired(occurrence, null));
            }
            seen.silent += model.hasSilent() ? 1 : 0;
            seen.lost += answer?.kind === "snoozed"
                && model.isRetired(answer.occurrence, answer.untilMs) ? 1 : 0;
            seen.skipped += answer?.kind === "snoozed"
                && !model.occurrences.includes(answer.occurrence) ? 1 : 0;
            const isPaused = !!reminder.pauses?.some(({ untilMs }) => untilMs === null);
            const isWhole = isPaused && model.isWhole();
            expect(isSuppressed(reminder, CONTEXT)).toBe(isWhole);
            seen.suppressed += isWhole ? 1 : 0;
        }
        expect(checked).toBe(6000);
        // The model met each kind of case often enough to say something.
        for (const [ kind, count ] of Object.entries(seen)) {
            expect(count, kind).toBeGreaterThan(60);
        }
    });
});

const DAY = 24 * 60 * MINUTE;
/** How far the model lists the dates of a series: past every time that a case asks about. */
const MODEL_DAYS = 200;

/** The rules of a pause by enumeration, written from its definition and not from the code. */
class Model {

    readonly occurrences: number[] = [];
    private readonly rows: ModelRow[];
    private readonly lastSilent: number;

    constructor(readonly definition: ScheduleDefinition) {
        const { rule, start, lastOccurrence } = definition;
        let occurrence = start;
        while (occurrence <= lastOccurrence && occurrence < start + MODEL_DAYS * MINUTES_PER_DAY) {
            this.occurrences.push(occurrence);
            if (!rule) {
                break;
            }
            occurrence = getOccurrenceAfter(rule, start, occurrence);
        }
        this.rows = this.occurrences.map((time) => ({ occurrence: time, dueMs: this.due(time),
            endMs: this.end(time), isSilent: this.isRetired(time, null) }));
        this.lastSilent = Math.max(-Infinity,
            ...this.rows.filter(({ isSilent }) => isSilent).map((row) => row.occurrence));
    }

    due(occurrence: number) {
        const { leadTime, isAllDay } = this.definition;
        const anchor = occurrence + (isAllDay ? ALL_DAY_TIME : 0)
            - leadTime.days * MINUTES_PER_DAY;
        return ZONE.toInstant(anchor) - leadTime.minutes * MINUTE;
    }

    end(occurrence: number) {
        const { start, end } = this.definition;
        return ZONE.toInstant(end === null ? occurrence : occurrence + end - start);
    }

    isCovered(occurrence: number, { occurrences, sinceMs }: ReminderPause) {
        if (occurrences === "all" || !this.definition.rule) {
            return true;
        }
        const day = (time: number) => Math.floor(time / MINUTES_PER_DAY);
        const closedOn = day(ZONE.toLocalMinutes(sinceMs));
        const about = this.occurrences.filter((candidate, index) => index === 0
            || day(candidate) <= closedOn || this.due(candidate) <= sinceMs);
        return occurrence <= Math.max(...about);
    }

    hasSilent() {
        return this.rows.some(({ isSilent }) => isSilent);
    }

    /** Whether no occurrence comes after the silent ones. */
    isWhole() {
        return this.rows.every(({ occurrence }) => occurrence <= this.lastSilent);
    }

    isRetired(occurrence: number, untilMs: number | null) {
        return !this.occurrences.includes(occurrence)
            || !!this.definition.pauses?.some((pause) => this.isCovered(occurrence, pause)
                && (pause.untilMs === null || isIn(this.end(occurrence), pause)
                    || (untilMs !== null && isIn(untilMs, pause))));
    }

    schedule({ answer, effectiveSinceMs, nowMs }: Moment) {
        const isLost = answer?.kind === "snoozed"
            && this.isRetired(answer.occurrence, answer.untilMs);
        const snooze = answer?.kind === "snoozed" && !isLost ? answer : null;
        const answered = answer?.occurrence ?? -Infinity;
        const latest = this.rows.filter(({ dueMs }) => dueMs <= nowMs).at(-1);
        let current: ReminderSchedule["current"] = null;
        if (latest && latest.occurrence > answered && !latest.isSilent
            && latest.endMs > Math.min(effectiveSinceMs, nowMs)) {
            current = { occurrence: latest.occurrence, raisedAtMs: latest.dueMs,
                isSnoozeReturn: false };
        } else if (snooze && snooze.untilMs <= nowMs) {
            current = { occurrence: snooze.occurrence, raisedAtMs: snooze.untilMs,
                isSnoozeReturn: true };
        }
        const ahead = this.rows.find(({ occurrence }) => occurrence > this.lastSilent
            && occurrence > (latest?.occurrence ?? -Infinity) && occurrence > answered);
        const wakes = ahead ? [ ahead.dueMs ] : [];
        if (!current && snooze && snooze.untilMs > nowMs) {
            wakes.push(snooze.untilMs);
        }
        return { current, nextWakeMs: wakes.length > 0 ? Math.min(...wakes) : null };
    }

    /** The next occurrence that becomes current at its own due time. */
    findNext(moment: Moment) {
        const next = this.rows.find(({ occurrence, dueMs }) => {
            const current = dueMs > moment.nowMs
                ? this.schedule({ ...moment, nowMs: dueMs }).current
                : null;
            return current?.occurrence === occurrence && !current.isSnoozeReturn;
        });
        return next?.occurrence ?? null;
    }

}

/** An occurrence of the model with its instants. */
interface ModelRow {
    occurrence: number;
    dueMs: number;
    endMs: number;
    isSilent: boolean;
}

interface Moment {
    answer: ScheduleAnswer | null;
    effectiveSinceMs: number;
    nowMs: number;
}

function isIn(timeMs: number, { sinceMs, untilMs }: ReminderPause) {
    return untilMs !== null && timeMs > sinceMs && timeMs <= untilMs;
}

function randomDefinition(random: () => number) {
    const pick = <T>(values: T[]) => values[Math.floor(random() * values.length)];
    const startDay = pick([ "2026-12-25", "2026-12-28", "2027-03-27" ]);
    const time = pick([ "", "T00:00", "T09:30", "T23:30" ]);
    const rule = pick([ undefined, "RRULE:FREQ=DAILY", "RRULE:FREQ=DAILY;COUNT=5",
        "RRULE:FREQ=WEEKLY", "RRULE:FREQ=WEEKLY;BYDAY=MO,TH", "RRULE:FREQ=MONTHLY",
        "RRULE:FREQ=WEEKLY;UNTIL=20270115" ]);
    const pauses: ReminderPause[] = [];
    let timeMs = at(`${startDay}T00:00`) + (random() * 40 - 15) * DAY;
    for (let count = Math.floor(random() * 4); count > 0; count--) {
        const sinceMs = Math.round(timeMs / MINUTE) * MINUTE;
        const untilMs = sinceMs + Math.ceil(random() ** 2 * 12 * DAY / MINUTE) * MINUTE;
        const isLast = count === 1 && random() < 0.5;
        pauses.push({ occurrences: random() < 0.75 ? "next" : "all", sinceMs,
            untilMs: isLast ? null : untilMs });
        timeMs = untilMs + random() * 5 * DAY;
    }
    return definition(`${startDay}${time}`, { rule, pauses,
        lead: pick([ "0m", "0m", "2h", "1d", "7d" ]) });
}

/** An answer about one of the first dates, or about one after the last, as an _Undo_ leaves it. */
function randomAnswer(
    random: () => number, { occurrences, definition: { rule, lastOccurrence } }: Model
): ScheduleAnswer | null {
    const isPastEnd = random() < 0.6 && !!rule && Number.isFinite(lastOccurrence);
    const index = Math.floor(random() * Math.min(6, occurrences.length));
    const occurrence = isPastEnd ? lastOccurrence + MINUTES_PER_DAY : occurrences[index];
    if (random() < 0.35) {
        return null;
    }
    const answeredMs = ZONE.toInstant(occurrence) + random() * DAY;
    return random() < 0.3
        ? { kind: "dismissed", occurrence }
        : { kind: "snoozed", occurrence,
            untilMs: Math.round((answeredMs + random() ** 2 * 10 * DAY) / MINUTE) * MINUTE };
}

/** A time from the last write of a closing on: a record names no time ahead of it. */
function randomTime(random: () => number, { occurrences, definition: { pauses } }: Model) {
    const written = (pauses ?? []).map(({ sinceMs, untilMs }) => untilMs ?? sinceMs);
    const first = ZONE.toInstant(occurrences[0]);
    const timeMs = Math.max(first + (random() * 45 - 8) * DAY, ...written)
        + (random() < 0.3 ? 0 : random() * 5 * DAY);
    return Math.ceil(timeMs / MINUTE) * MINUTE;
}

/** A pseudo-random sequence, the same in every run. */
function createRandom(seed: number) {
    let state = seed;
    return () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return state / 4_294_967_296;
    };
}

function describeCase(
    { start, isAllDay, rule, leadTime, pauses }: ScheduleDefinition, answer: ScheduleAnswer | null,
    nowMs: number, effectiveSinceMs: number
) {
    return JSON.stringify({
        start: formatLocalDateTime(start, !isAllDay), rule, leadTime,
        pauses: pauses?.map(({ occurrences, sinceMs, untilMs }) =>
            [ occurrences, localOf(sinceMs), untilMs === null ? null : localOf(untilMs) ]),
        answer: answer && { ...answer, occurrence: formatLocalDateTime(answer.occurrence, true),
            until: answer.kind === "snoozed" ? localOf(answer.untilMs) : undefined },
        now: localOf(nowMs), since: localOf(effectiveSinceMs)
    });
}

/** A closing from a local time on, to another one, or without an end. */
function closed(
    since: string,
    { until, occurrences = "next" }: { until?: string; occurrences?: "next" | "all" } = {}
): ReminderPause {
    return { occurrences, sinceMs: at(since), untilMs: until === undefined ? null : at(until) };
}

interface DefinitionOptions {
    rule?: string;
    end?: string;
    lead?: string;
    pauses?: ReminderPause[];
}

/** A definition of the class `due` as the reader builds it: its rule counts the start. */
function definition(
    startText: string, { rule, end, lead = "0m", pauses }: DefinitionOptions = {}
): ScheduleDefinition {
    const start = local(startText);
    const isAllDay = !startText.includes("T");
    const parsedRule = rule ? parseSimpleRule(rule) : null;
    const leadTime = parseReminderDuration(lead, "lead");
    if ((rule && !parsedRule) || !leadTime) {
        throw new Error(`Not a definition: ${rule} ${lead}`);
    }
    const counted = parsedRule && withCountedStart(parsedRule);
    return {
        start, isAllDay, leadTime, edge: "start", pauses, rule: counted,
        end: end ? local(end) : (isAllDay ? start + MINUTES_PER_DAY : null),
        lastOccurrence: counted ? getLastOccurrence(counted, start) : start
    };
}

function contextAt(now: string, answer: ScheduleAnswer | null = null) {
    return { ...CONTEXT, answer, effectiveSinceMs: WRITTEN_MS, nowMs: at(now) };
}

function scheduleAt(
    reminder: ScheduleDefinition, now: string, answer: ScheduleAnswer | null = null
) {
    return getReminderSchedule(reminder, contextAt(now, answer));
}

/** An instant of the zone, such as `2026-12-25T09:00`. */
function at(text: string) {
    return zoneOf("Europe/Bucharest").toInstant(local(text));
}

/** The local time of an instant of the zone. */
function localOf(instantMs: number) {
    return formatLocalDateTime(ZONE.toLocalMinutes(instantMs), true);
}

function format(occurrence: number) {
    return formatLocalDateTime(occurrence, occurrence % MINUTES_PER_DAY !== 0);
}

function local(text: string) {
    const time = parseLocalDateTime(text);
    if (time === null) {
        throw new Error(`Not a local time: ${text}`);
    }
    return time;
}

function zoneOf(name: string) {
    const zone = getReminderZone(name);
    if (!zone) {
        throw new Error(`Unknown zone: ${name}`);
    }
    return zone;
}
