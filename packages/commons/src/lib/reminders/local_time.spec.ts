import { describe, expect, it, vi } from "vitest";

import {
    addMonths,
    formatLocalDate,
    formatLocalDateTime,
    getDateParts,
    getDayNumber,
    getWallClockNow,
    getWeekday,
    MINUTES_PER_DAY,
    parseExistingDate,
    parseLocalDate,
    parseLocalDateTime,
    parseLocalTime
} from "./local_time.js";

const DECEMBER_16 = getDayNumber(2026, 12, 16);

describe("dates", () => {
    it("counts days from 1970, a day past its month running into the next", () => {
        expect(getDayNumber(1970, 1, 1)).toBe(0);
        expect(getDayNumber(1969, 12, 31)).toBe(-1);
        expect(parseLocalDate("2026-12-16")).toBe(DECEMBER_16);
        expect(formatLocalDate(DECEMBER_16)).toBe("2026-12-16");
        expect(parseLocalDate("2026-02-30")).toBe(getDayNumber(2026, 3, 2));
        expect(parseLocalDate("2026-2-3")).toBeNull();
        expect(getDateParts(DECEMBER_16)).toEqual({ year: 2026, month: 12, day: 16 });
    });

    it("keeps a year below 100 as written", () => {
        expect(formatLocalDate(getDayNumber(99, 1, 1))).toBe("0099-01-01");
        expect(parseExistingDate("0990-03-14")).toBe(getDayNumber(990, 3, 14));
    });

    it("takes only a date that exists where one has to exist", () => {
        expect(parseExistingDate("2024-02-29")).toBe(getDayNumber(2024, 2, 29));
        expect(parseExistingDate("2026-02-29")).toBeNull();
        expect(parseExistingDate("2026-13-01")).toBeNull();
        expect(parseExistingDate("2026-12-00")).toBeNull();
        expect(parseExistingDate("soon")).toBeNull();
    });

    it("names the weekday from Monday", () => {
        expect(getWeekday(0)).toBe(3);
        expect(getWeekday(getDayNumber(2026, 12, 14))).toBe(0);
        expect(getWeekday(getDayNumber(1969, 12, 28))).toBe(6);
    });

    it("adds months on the same day of the month, or on the last day of a shorter month", () => {
        const cases: [ string, number, string ][] = [
            [ "2026-12-16", 1, "2027-01-16" ],
            [ "2026-12-16", 12, "2027-12-16" ],
            [ "2027-01-31", 1, "2027-02-28" ],
            [ "2028-01-31", 1, "2028-02-29" ],
            [ "2027-03-31", 3, "2027-06-30" ],
            [ "2028-02-29", 12, "2029-02-28" ],
            [ "0099-12-15", 1, "0100-01-15" ]
        ];
        for (const [ from, months, to ] of cases) {
            expect(formatLocalDate(addMonths(parseDay(from), months)), from).toBe(to);
        }
    });
});

describe("the wall clock", () => {
    it("reads the clock of a zone, the runtime's own for an empty or unknown one", () => {
        const nowMs = Date.UTC(2026, 11, 14, 22, 30);
        expect(getWallClockNow("Asia/Tokyo", nowMs)).toBe(parseLocalDateTime("2026-12-15T07:30"));
        expect(getWallClockNow("Not/A_Zone", nowMs)).toBe(getWallClockNow("", nowMs));
    });

    it("reads the clock at the current time by default", () => {
        vi.useFakeTimers({ now: Date.UTC(2027, 2, 16, 9, 45) });
        try {
            expect(getWallClockNow("UTC")).toBe(parseLocalDateTime("2027-03-16T09:45"));
        } finally {
            vi.useRealTimers();
        }
    });
});

describe("times", () => {
    it("reads an hour of one or two digits, within a day", () => {
        expect(parseLocalTime("9:05")).toBe(545);
        expect(parseLocalTime("09:05")).toBe(545);
        expect(parseLocalTime("23:59")).toBe(1439);
        expect(parseLocalTime("24:00")).toBeNull();
        expect(parseLocalTime("10:60")).toBeNull();
        expect(parseLocalTime("9:5")).toBeNull();
    });

    it("reads and writes a date with or without a time", () => {
        const morning = DECEMBER_16 * MINUTES_PER_DAY + 9 * 60 + 30;
        expect(parseLocalDateTime("2026-12-16")).toBe(DECEMBER_16 * MINUTES_PER_DAY);
        expect(parseLocalDateTime("2026-12-16T09:30")).toBe(morning);
        expect(formatLocalDateTime(morning, true)).toBe("2026-12-16T09:30");
        expect(formatLocalDateTime(morning, false)).toBe("2026-12-16");
        expect(parseLocalDateTime("2026-12-16T25:00")).toBeNull();
        expect(parseLocalDateTime("2026-02-30T09:00")).toBeNull();
        expect(parseLocalDateTime("2026-12-16T9:30")).toBeNull();
    });
});

/** The day of a date `YYYY-MM-DD`. */
function parseDay(text: string) {
    const day = parseLocalDate(text);
    if (day === null) {
        throw new Error(`Not a date: ${text}`);
    }
    return day;
}
