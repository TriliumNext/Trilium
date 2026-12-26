import {
    formatLocalDate, MINUTES_PER_DAY, parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence, getOccurrenceAfter, parseSimpleRule, withCountedStart
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import { describe, expect, it } from "vitest";

import { findLastOccurrence, isTaskRecurrence, planNextOccurrence } from "./recurrence";

/** Monday. */
const TODAY = "2026-12-21";

describe("planNextOccurrence", () => {
    const plan = (rule: string, date: string, time?: string) =>
        planNextOccurrence(rule, { date, time }, TODAY);

    it("moves to the first date after both the due date and today", () => {
        expect(plan("RRULE:FREQ=DAILY", TODAY)).toMatchObject({ date: "2026-12-22", days: 1 });
        // An overdue task skips the dates it missed, keeping the rhythm of its due date.
        expect(plan("RRULE:FREQ=DAILY;INTERVAL=3", "2026-12-10")).toMatchObject({ date: "2026-12-22", days: 12 });
        expect(plan("RRULE:FREQ=WEEKLY", "2026-12-14", "09:00")).toMatchObject({ date: "2026-12-28", days: 14 });
        expect(plan("RRULE:FREQ=DAILY", TODAY, "23:59")).toMatchObject({ date: "2026-12-22" });
        // A task completed ahead of time moves on from its due date.
        expect(plan("RRULE:FREQ=WEEKLY", "2026-12-25")).toMatchObject({ date: "2027-01-01", days: 7 });
        // A due date off the days of the rule leads to the next of them.
        expect(plan("RRULE:FREQ=WEEKLY;BYDAY=MO,FR", "2026-12-23")).toMatchObject({ date: "2026-12-25", days: 2 });
        // A month without the day is skipped.
        expect(plan("RRULE:FREQ=MONTHLY", "2027-01-31")).toMatchObject({ date: "2027-03-31" });
    });

    it("counts a repetition down, and has none after the last one", () => {
        expect(plan("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=3", TODAY))
            .toEqual({ date: "2027-01-04", days: 14, recurrence: "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=2" });
        // The missed dates of an overdue task do not count.
        expect(plan("RRULE:FREQ=DAILY;COUNT=2", "2026-12-01")?.recurrence).toBe("RRULE:FREQ=DAILY;COUNT=1");
        expect(plan("RRULE:FREQ=DAILY;COUNT=1", TODAY)).toBeNull();

        const until = "RRULE:FREQ=DAILY;UNTIL=20261222T235959";
        expect(plan(until, TODAY, "14:00")).toEqual({ date: "2026-12-22", days: 1, recurrence: until });
        expect(plan(until, "2026-12-22")).toBeNull();
    });

    it("keeps the rule for a skip, which ends at the last date and not at the last repetition",
        () => {
            const skip = (rule: string, date: string, time?: string) =>
                planNextOccurrence(rule, { date, time }, TODAY, true);
            for (const rule of [ "RRULE:FREQ=DAILY;COUNT=3", "RRULE:FREQ=DAILY;COUNT=1",
                "RRULE:FREQ=DAILY;UNTIL=20261222T235959", "RRULE:FREQ=DAILY" ]) {
                expect(skip(rule, TODAY), rule)
                    .toEqual({ date: "2026-12-22", days: 1, recurrence: rule });
            }
            expect(skip("RRULE:FREQ=DAILY;UNTIL=20261221", TODAY)).toBeNull();
            expect(skip("weekly", TODAY)).toBeNull();

            // The end of a rule is a time: a date at that time counts, and one after it does not.
            for (const isSkip of [ false, true ]) {
                const move = (until: string) => planNextOccurrence(
                    `RRULE:FREQ=DAILY;UNTIL=${until}`, { date: TODAY, time: "09:00" }, TODAY,
                    isSkip);
                expect(move("20261222T090000")?.date, String(isSkip)).toBe("2026-12-22");
                expect(move("20261222T085900"), String(isSkip)).toBeNull();
            }
        });

    it("moves along the dates that the due date notifies on, up to the last one", () => {
        for (const rule of [
            "RRULE:FREQ=DAILY;INTERVAL=3;COUNT=5", "RRULE:FREQ=WEEKLY;COUNT=4",
            "RRULE:FREQ=WEEKLY;BYDAY=MO,FR;COUNT=6",
            "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;COUNT=5",
            "RRULE:FREQ=MONTHLY;COUNT=4", "RRULE:FREQ=YEARLY;COUNT=2", "RRULE:FREQ=DAILY;COUNT=1",
            "RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20270210", "RRULE:FREQ=MONTHLY;UNTIL=20270531",
            "RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270101", "RRULE:FREQ=YEARLY;UNTIL=20280229"
        ]) {
            for (const start of [ "2027-01-01", "2027-01-31", "2028-02-29" ]) {
                expect(completedDates(rule, start), `${rule} from ${start}`)
                    .toEqual(notifiedDates(rule, start));
            }
        }
    });

    it("has no next date for a rule or a due date that it cannot read", () => {
        expect(plan("", TODAY)).toBeNull();
        expect(planNextOccurrence(null, { date: TODAY }, TODAY)).toBeNull();
        expect(plan("RRULE:FREQ=MONTHLY;BYDAY=2TU", TODAY)).toBeNull();
        expect(plan("RRULE:FREQ=DAILY", "2026-02-30")).toBeNull();
        expect(isTaskRecurrence("RRULE:FREQ=DAILY")).toBe(true);
        expect(isTaskRecurrence("weekly")).toBe(false);
        expect(isTaskRecurrence(null)).toBe(false);
    });
});

describe("findLastOccurrence", () => {
    it("gives the last date on which a due date notifies, and none for an endless rule", () => {
        const until = "RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261226T090000";
        const last = (rule: string | null, date = "2026-12-22", time?: string) =>
            findLastOccurrence(rule, { date, time });
        expect(last(until, "2026-12-22", "09:00"))
            .toEqual({ date: "2026-12-26", days: 4, recurrence: until });
        expect(last(until, "2026-12-22", "09:30")?.date).toBe("2026-12-24");
        // The due date is a date of its series, also where its rule does not match it.
        expect(last("RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=1", "2026-12-25"))
            .toMatchObject({ date: "2026-12-25", days: 0 });
        for (const rule of [ "RRULE:FREQ=DAILY", "weekly", "", null ]) {
            expect(last(rule), String(rule)).toBeNull();
        }
        expect(last(until, "2026-02-30")).toBeNull();
    });
});

/** The due dates of a task that is completed on the day of each of them. */
function completedDates(rule: string, start: string) {
    const dates = [ start ];
    let next = planNextOccurrence(rule, { date: start }, start);
    while (next) {
        dates.push(next.date);
        next = planNextOccurrence(next.recurrence, { date: next.date }, next.date);
    }
    return dates;
}

/** The dates on which the due date of an open task notifies, as the reminders count them. */
function notifiedDates(text: string, date: string) {
    const parsed = parseSimpleRule(text);
    const start = parseLocalDateTime(date);
    if (!parsed || start === null) throw new Error(`${text} from ${date} does not read.`);
    const rule = withCountedStart(parsed);
    const last = getLastOccurrence(rule, start);
    const dates: string[] = [];
    for (let time = start; time <= last; time = getOccurrenceAfter(rule, start, time)) {
        dates.push(formatLocalDate(time / MINUTES_PER_DAY));
    }
    return dates;
}
