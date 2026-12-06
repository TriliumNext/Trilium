import { describe, expect, it } from "vitest";

import {
    formatLocalDate,
    formatLocalDateTime,
    getDateParts,
    getDayNumber,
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
