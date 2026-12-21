import { describe, expect, it } from "vitest";

import { isTaskRecurrence, planNextOccurrence } from "./recurrence";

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
