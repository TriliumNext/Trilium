import { describe, expect, it } from "vitest";

import { planSeriesSplit } from "./calendar_series";

const dates = (startDate: string, startTime: string | null = null) =>
    ({ startDate, startTime, endDate: null, endTime: null });

describe("planSeriesSplit", () => {
    it("ends the series the day before and starts the rest at the occurrence", () => {
        expect(planSeriesSplit(
            { startDate: "2026-12-01", startTime: "09:00", endDate: null, endTime: "10:00" },
            "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU", "2026-12-29"
        )).toEqual({
            before: "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;UNTIL=20261228T235959",
            after: "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU",
            dates: { startDate: "2026-12-29", startTime: "09:00", endDate: null, endTime: "10:00" }
        });

        // A multi-day event keeps its length, and an UNTIL is kept by the rest of the series.
        expect(planSeriesSplit(
            { startDate: "2026-12-01", startTime: null, endDate: "2026-12-02", endTime: null },
            "RRULE:FREQ=MONTHLY;UNTIL=20270630T235959", "2027-03-01"
        )).toEqual({
            before: "RRULE:FREQ=MONTHLY;UNTIL=20270228T235959",
            after: "RRULE:FREQ=MONTHLY;UNTIL=20270630T235959",
            dates: {
                startDate: "2027-03-01", startTime: null, endDate: "2027-03-02", endTime: null
            }
        });
    });

    it("divides a COUNT between the two parts", () => {
        const plan = planSeriesSplit(
            dates("2026-12-01"), "RRULE:FREQ=DAILY;COUNT=10", "2026-12-04");
        expect(plan).toMatchObject({
            before: "RRULE:FREQ=DAILY;UNTIL=20261203T235959",
            after: "RRULE:FREQ=DAILY;COUNT=7"
        });
    });

    it("refuses what cannot be split", () => {
        const daily = "RRULE:FREQ=DAILY;COUNT=3";
        expect(planSeriesSplit(dates("2026-12-01"), null, "2026-12-02"))
            .toEqual({ fault: "no-rule" });
        expect(planSeriesSplit(dates("2026-12-01"), "RRULE:FREQ=DAILY;BYMONTHDAY=1", "2026-12-02"))
            .toEqual({ fault: "no-rule" });
        expect(planSeriesSplit(dates("2026-12-01"), daily, "2026-12-01"))
            .toEqual({ fault: "first-occurrence" });
        expect(planSeriesSplit(dates("2026-12-01"), daily, "2026-12-04"))
            .toEqual({ fault: "not-an-occurrence" });
        expect(planSeriesSplit(dates("2026-12-01"), "RRULE:FREQ=WEEKLY", "2026-12-02"))
            .toEqual({ fault: "not-an-occurrence" });
        expect(planSeriesSplit(dates("2026-12-01"), daily, "2026-02-30"))
            .toEqual({ fault: "not-an-occurrence" });
    });
});
