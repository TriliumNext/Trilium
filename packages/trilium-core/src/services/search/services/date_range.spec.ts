import {
    formatLocalDate,
    formatLocalDateTime,
    getDayNumber,
    MINUTES_PER_DAY
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../../becca/becca.js";
import { makeLabel, makeNote, resetTree } from "../../../test/reminder_fixtures.js";
import SearchContext from "../search_context.js";
import { parseDateRange, type ProcessClock, readProcessClock } from "./date_range.js";
import searchService from "./search.js";

/** 2026-12-06 10:15:30 on a clock without a change of time. */
const CLOCK: ProcessClock = {
    nowMs: Date.UTC(2026, 11, 6, 10, 15, 30),
    toLocalMinutes: (instantMs) => Math.floor(instantMs / 60_000)
};

describe("parseDateRange", () => {
    it("reads every side and range of appendix A", () => {
        const rows: [ string, string, string ][] = [
            [ "2026-12-01", "2026-12-01 00:00", "2026-12-01 23:59" ],
            [ "2026-12-01 12:00", "2026-12-01 12:00", "2026-12-01 12:00" ],
            [ "2026-12-01T12:00", "2026-12-01 12:00", "2026-12-01 12:00" ],
            [ "12:00", "2026-12-06 12:00", "2026-12-06 12:00" ],
            [ "9:05", "2026-12-06 09:05", "2026-12-06 09:05" ],
            [ "2026-12", "2026-12-01 00:00", "2026-12-31 23:59" ],
            [ "2028-02", "2028-02-01 00:00", "2028-02-29 23:59" ],
            [ "2026", "2026-01-01 00:00", "2026-12-31 23:59" ],
            [ "TODAY", "2026-12-06 00:00", "2026-12-06 23:59" ],
            [ "TODAY+7", "2026-12-13 00:00", "2026-12-13 23:59" ],
            [ "today - 30", "2026-11-06 00:00", "2026-11-06 23:59" ],
            [ "NOW", "2026-12-06 10:15", "2026-12-06 10:15" ],
            [ "NOW-3600", "2026-12-06 09:15", "2026-12-06 09:15" ],
            [ "NOW+45", "2026-12-06 10:16", "2026-12-06 10:16" ],
            [ "MONTH", "2026-12-01 00:00", "2026-12-31 23:59" ],
            [ "MONTH+1", "2027-01-01 00:00", "2027-01-31 23:59" ],
            [ "MONTH-10", "2026-02-01 00:00", "2026-02-28 23:59" ],
            [ "YEAR", "2026-01-01 00:00", "2026-12-31 23:59" ],
            [ "YEAR-1", "2025-01-01 00:00", "2025-12-31 23:59" ],
            [ "2026-12-01 -> 2026-12-09", "2026-12-01 00:00", "2026-12-09 23:59" ],
            [ "2026-12-01→2026-12-09", "2026-12-01 00:00", "2026-12-09 23:59" ],
            [ "2026-12-01 12:00 -> 2026-12-09", "2026-12-01 12:00", "2026-12-09 23:59" ],
            [ "2026-12-01 12:00 -> 18:00", "2026-12-01 12:00", "2026-12-01 18:00" ],
            [ "2026-12-01 12:00 -> 12:00", "2026-12-01 12:00", "2026-12-01 12:00" ],
            [ "2026-12-01 22:00 -> 02:00", "2026-12-01 22:00", "2026-12-02 02:00" ],
            [ "2026-12-01 -> 18:00", "2026-12-01 00:00", "2026-12-01 18:00" ],
            [ "12:00 -> 18:00", "2026-12-06 12:00", "2026-12-06 18:00" ],
            [ "12:00 -> 2026-12-09", "2026-12-06 12:00", "2026-12-09 23:59" ],
            [ "TODAY -> TODAY+6", "2026-12-06 00:00", "2026-12-12 23:59" ],
            [ "NOW -> TODAY", "2026-12-06 10:15", "2026-12-06 23:59" ],
            [ "TODAY+1 -> 18:00", "2026-12-07 00:00", "2026-12-07 18:00" ],
            [ "MONTH -> MONTH+2", "2026-12-01 00:00", "2027-02-28 23:59" ],
            [ "2026 -> 2027", "2026-01-01 00:00", "2027-12-31 23:59" ]
        ];
        for (const [ operand, from, to ] of rows) {
            expect(read(operand, CLOCK), operand).toEqual([ from, to ]);
        }
    });

    it("refuses the faults of appendix A", () => {
        const rows: [ string, string ][] = [
            [ "2026-12-09 -> 2026-12-01", "end-before-start" ],
            [ "TODAY -> TODAY-1", "end-before-start" ],
            [ "12:00 -> 2026-12-01", "end-before-start" ],
            ...[
                "2026-02-30", "2026-13", "2026-1-1", "26-12-01", "24:00", "12:60", "12:00:00",
                "2026-02-30 12:00", "2026-12-01 24:00", "2026-12-01T12:60", "->",
                "2026-12-01 ->", "-> 2026-12-01", "2026-12-01 -> 2026-12-05 -> 2026-12-09",
                "2026-12-01 12:00 13:00", "TOMORROW", "TODAY+", "TODAY+1.5", "TODAY*2",
                "TODAY+1234567890", "NOW+1234567890", "TODAY+4000000", "TODAY MEETING", ""
            ].map((operand): [ string, string ] => [ operand, "unreadable" ])
        ];
        for (const [ operand, fault ] of rows) {
            expect(read(operand, CLOCK), operand).toBe(fault);
        }
    });

    it("bounds the years and the offsets", () => {
        expect(read("0000-01-01", CLOCK)).toEqual([ "0000-01-01 00:00", "0000-01-01 23:59" ]);
        expect(read("9999", CLOCK)).toEqual([ "9999-01-01 00:00", "9999-12-31 23:59" ]);
        expect(read("TODAY+999999999", CLOCK)).toBe("unreadable");
        expect(read("TODAY-999999999", CLOCK)).toBe("unreadable");
        expect(read("MONTH+95676", CLOCK)).toEqual([ "9999-12-01 00:00", "9999-12-31 23:59" ]);
        expect(read("MONTH+95677", CLOCK)).toBe("unreadable");
        expect(read("MONTH-24323", CLOCK)).toEqual([ "0000-01-01 00:00", "0000-01-31 23:59" ]);
        expect(read("MONTH-24324", CLOCK)).toBe("unreadable");
        expect(read("YEAR+7973", CLOCK)).toEqual([ "9999-01-01 00:00", "9999-12-31 23:59" ]);
        expect(read("YEAR+7974", CLOCK)).toBe("unreadable");
        expect(read("YEAR-2027", CLOCK)).toBe("unreadable");
        expect(read("NOW+999999999", CLOCK)).toEqual([ "2058-08-14 12:02", "2058-08-14 12:02" ]);
        const lastDay: ProcessClock = { ...CLOCK, nowMs: Date.UTC(9999, 11, 31, 12) };
        expect(read("NOW", lastDay)).toEqual([ "9999-12-31 12:00", "9999-12-31 12:00" ]);
        expect(read("NOW+43200", lastDay)).toBe("unreadable");
        const firstDay: ProcessClock = {
            ...CLOCK, nowMs: getDayNumber(0, 1, 1) * 86_400_000 + 12 * 3_600_000
        };
        expect(read("NOW", firstDay)).toEqual([ "0000-01-01 12:00", "0000-01-01 12:00" ]);
        expect(read("NOW-86400", firstDay)).toBe("unreadable");
        expect(read("TODAY+0001", CLOCK)).toEqual([ "2026-12-07 00:00", "2026-12-07 23:59" ]);
        // An end time alone that falls on the day after 9999 is past the years too.
        expect(read("9999-12-31 22:00 -> 23:00", CLOCK))
            .toEqual([ "9999-12-31 22:00", "9999-12-31 23:00" ]);
        expect(read("9999-12-31 22:00 -> 02:00", CLOCK)).toBe("unreadable");
    });

    it("reads keywords and times in any case, with any white space, quoted or not", () => {
        expect(read("  Today  ->   today + 6 ", CLOCK)).toEqual(read("TODAY -> TODAY+6", CLOCK));
        expect(read("2026-12-01t12:00", CLOCK)).toEqual(read("2026-12-01T12:00", CLOCK));
        expect(read("2026-12-01   12:00", CLOCK)).toEqual(read("2026-12-01 12:00", CLOCK));
        expect(read("2026-12-01\t->\n2026-12-09", CLOCK))
            .toEqual(read("2026-12-01 -> 2026-12-09", CLOCK));
        expect(read("2026-12-01 → 18:00", CLOCK)).toEqual(read("2026-12-01 -> 18:00", CLOCK));
        // An end time alone is on the first day of the start, also when the start is longer.
        expect(read("TODAY -> 00:00", CLOCK)).toEqual([ "2026-12-06 00:00", "2026-12-06 00:00" ]);
        expect(read("MONTH -> 18:00", CLOCK)).toEqual([ "2026-12-01 00:00", "2026-12-01 18:00" ]);
        // Seconds are no part of a time, and a date takes its time after one space or a `T`.
        expect(read("2026-12-01T12:00:00", CLOCK)).toBe("unreadable");
        expect(read("2026-12-0112:00", CLOCK)).toBe("unreadable");
    });

    it("reads NOW on the instant of a clock that changes its time", () => {
        const bucharest = getReminderZone("Europe/Bucharest");
        if (!bucharest) {
            throw new Error("Europe/Bucharest is a known zone.");
        }
        const clockAt = (nowMs: number): ProcessClock => ({
            nowMs, toLocalMinutes: (instantMs) => bucharest.toLocalMinutes(instantMs)
        });
        // 02:30 on the night that skips 03:00 to 03:59, and the first 03:30 of the night that
        // repeats that hour.
        const spring = clockAt(Date.UTC(2027, 2, 28, 0, 30));
        const autumn = clockAt(Date.UTC(2027, 9, 31, 0, 30));
        const rows: [ ProcessClock, string, string | string[] ][] = [
            [ spring, "NOW", [ "2027-03-28 02:30", "2027-03-28 02:30" ] ],
            [ spring, "NOW+1800", [ "2027-03-28 04:00", "2027-03-28 04:00" ] ],
            [ spring, "NOW+3600", [ "2027-03-28 04:30", "2027-03-28 04:30" ] ],
            [ spring, "NOW-1800", [ "2027-03-28 02:00", "2027-03-28 02:00" ] ],
            [ spring, "NOW -> NOW+3600", [ "2027-03-28 02:30", "2027-03-28 04:30" ] ],
            [ spring, "TODAY", [ "2027-03-28 00:00", "2027-03-28 23:59" ] ],
            [ autumn, "NOW+3600", [ "2027-10-31 03:30", "2027-10-31 03:30" ] ],
            [ autumn, "NOW -> NOW+3600", [ "2027-10-31 03:30", "2027-10-31 03:30" ] ],
            [ autumn, "NOW -> NOW+1800", "end-before-start" ]
        ];
        for (const [ clock, operand, expected ] of rows) {
            expect(read(operand, clock), operand).toEqual(expected);
        }
    });
});

describe("readProcessClock", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("reads the time of the process, and an instant through the local fields of Date", () => {
        const nowMs = Date.UTC(2026, 11, 6, 23, 59, 59, 999);
        vi.useFakeTimers({ now: nowMs, toFake: [ "Date" ] });
        const clock = readProcessClock();
        expect(clock.nowMs).toBe(nowMs);
        for (const instantMs of [ nowMs, Date.UTC(2027, 2, 28, 0, 30), 0, -86_400_000 * 400 ]) {
            const date = new Date(instantMs);
            const day = getDayNumber(date.getFullYear(), date.getMonth() + 1, date.getDate());
            expect(clock.toLocalMinutes(instantMs))
                .toBe(day * MINUTES_PER_DAY + date.getHours() * 60 + date.getMinutes());
        }
    });
});

describe("the keywords of a range", () => {
    beforeEach(() => {
        resetTree();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("name what resolveConstantOperand() names for the same keyword", () => {
        // A Monday, on a whole minute, a little before midnight and at the end of a month.
        vi.useFakeTimers({ now: new Date(2026, 10, 30, 23, 58, 0), toFake: [ "Date" ] });
        const cases: [ string, (from: number) => string ][] = [
            ...[ "TODAY", "TODAY+1", "TODAY - 31", "TODAY+400" ].map(
                (keyword): [ string, (from: number) => string ] => [ keyword, formatDay ]),
            ...[ "MONTH", "MONTH+1", "MONTH-13", "MONTH + 3" ].map(
                (keyword): [ string, (from: number) => string ] =>
                    [ keyword, (from) => formatDay(from).slice(0, 7) ]),
            ...[ "YEAR", "YEAR+1", "YEAR-20" ].map(
                (keyword): [ string, (from: number) => string ] =>
                    [ keyword, (from) => formatDay(from).slice(0, 4) ]),
            ...[ "NOW", "NOW+120", "NOW-3600", "NOW + 60" ].map(
                (keyword): [ string, (from: number) => string ] =>
                    [ keyword, (from) => `${formatLocalDateTime(from, true).replace("T", " ")}:00` ]
            )
        ];
        for (const [ index, [ keyword, format ] ] of cases.entries()) {
            const parsed = parseDateRange(keyword.toUpperCase(), readProcessClock());
            if (!("range" in parsed)) {
                throw new Error(`${keyword} is a range.`);
            }
            const value = format(parsed.range.from);
            const match = makeNote(`match${index}`);
            makeLabel(match.noteId, `when${index}`, value, 0);
            makeLabel(makeNote(`other${index}`).noteId, `when${index}`, `${value}0`, 0);

            const found = searchService.findResultsWithQuery(`#when${index} = ${keyword}`,
                new SearchContext()).map(({ noteId }) => noteId);
            expect(found, `${keyword}: ${value}`).toEqual([ match.noteId ]);
        }
        expect(Object.keys(becca.notes)).toContain("match0");
    });
});

/** The range as two local times, `YYYY-MM-DD HH:mm`, or the fault. */
function read(operand: string, clock: ProcessClock) {
    const parsed = parseDateRange(operand, clock);
    if ("fault" in parsed) {
        return parsed.fault;
    }
    const format = (time: number) => formatLocalDateTime(time, true).replace("T", " ");
    return [ format(parsed.range.from), format(parsed.range.to) ];
}

function formatDay(from: number) {
    return formatLocalDate(Math.floor(from / MINUTES_PER_DAY));
}
