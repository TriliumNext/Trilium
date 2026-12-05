import { describe, expect, it } from "vitest";

import { formatLocalDateTime, parseLocalDateTime } from "./local_time.js";
import {
    getLastOccurrence,
    getOccurrenceAfter,
    getOccurrenceAtOrBefore,
    getOccurrenceBefore,
    parseSimpleRule,
    type SimpleRule
} from "./recurrence_rules.js";

describe("parseSimpleRule", () => {
    it("reads the rules that the editor writes", () => {
        expect(parseSimpleRule("RRULE:FREQ=DAILY")).toEqual(
            { frequency: "DAILY", interval: 1, weekdays: [], until: null, count: null });
        expect(parseSimpleRule("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO")).toEqual({
            frequency: "WEEKLY", interval: 2, weekdays: [ "FR", "MO" ], until: null, count: null
        });
        expect(parseSimpleRule("  rrule:freq=monthly;count=10  ")).toEqual(
            { frequency: "MONTHLY", interval: 1, weekdays: [], until: null, count: 10 });
    });

    it("keeps the time of UNTIL, reads a Z as local time and a date alone as its midnight", () => {
        const until = (value: string) => parseSimpleRule(`RRULE:FREQ=DAILY;UNTIL=${value}`)?.until;
        expect(until("20261216T080000")).toBe(localTime("2026-12-16T08:00"));
        expect(until("20261216T080000Z")).toBe(localTime("2026-12-16T08:00"));
        expect(until("20261216T235959")).toBe(localTime("2026-12-16T23:59"));
        expect(until("20261216")).toBe(localTime("2026-12-16"));
    });

    it("bounds its numbers and its UNTIL before it computes anything", () => {
        expect(parseSimpleRule("RRULE:FREQ=DAILY;INTERVAL=1000")?.interval).toBe(1000);
        expect(parseSimpleRule("RRULE:FREQ=DAILY;INTERVAL=1001")).toBeNull();
        expect(parseSimpleRule("RRULE:FREQ=DAILY;COUNT=10000")?.count).toBe(10_000);
        expect(parseSimpleRule("RRULE:FREQ=DAILY;COUNT=10001")).toBeNull();
        expect(parseSimpleRule("RRULE:FREQ=DAILY;INTERVAL=00000000000000000002")?.interval).toBe(2);
        expect(parseSimpleRule("RRULE:FREQ=DAILY;INTERVAL=99999999999999999999")).toBeNull();
        expect(parseSimpleRule("RRULE:FREQ=DAILY;COUNT=99999999999999999999")).toBeNull();
        expect(parseSimpleRule("RRULE:FREQ=DAILY;UNTIL=99991231T235959")?.until)
            .toBe(localTime("9999-12-31T23:59"));
        expect(parseSimpleRule("RRULE:FREQ=DAILY;UNTIL=19000101")?.until)
            .toBe(localTime("1900-01-01"));
        for (const until of [ "18991231", "20260230", "20261216T240000", "20261216T086000",
            "20261216T080060", "2026-12-16", "" ]) {
            expect(parseSimpleRule(`RRULE:FREQ=DAILY;UNTIL=${until}`)).toBeNull();
        }
    });

    it.each([
        [ "a rule set of several lines", "RRULE:FREQ=DAILY\nEXDATE:20260101T000000" ],
        [ "a rule without its prefix", "FREQ=DAILY" ],
        [ "an unsupported parameter", "RRULE:FREQ=MONTHLY;BYMONTHDAY=15" ],
        [ "a minute of the hour", "RRULE:FREQ=DAILY;BYMINUTE=30" ],
        [ "a week start", "RRULE:FREQ=WEEKLY;WKST=SU" ],
        [ "a day of a monthly rule", "RRULE:FREQ=MONTHLY;BYDAY=TU" ],
        [ "a day with a position", "RRULE:FREQ=WEEKLY;BYDAY=2TU" ],
        [ "both UNTIL and COUNT", "RRULE:FREQ=DAILY;UNTIL=20260101;COUNT=3" ],
        [ "a repeated parameter", "RRULE:FREQ=DAILY;INTERVAL=2;INTERVAL=3" ],
        [ "a parameter without a value", "RRULE:FREQ=DAILY;JUSTAWORD" ],
        [ "a parameter without a name", "RRULE:=DAILY" ],
        [ "an unknown weekday", "RRULE:FREQ=WEEKLY;BYDAY=MO,XX" ],
        [ "an hourly rule", "RRULE:FREQ=HOURLY" ],
        [ "a rule without a frequency", "RRULE:INTERVAL=2" ],
        [ "an interval that is no number", "RRULE:FREQ=DAILY;INTERVAL=often" ],
        [ "a zero interval", "RRULE:FREQ=DAILY;INTERVAL=0" ],
        [ "a zero count", "RRULE:FREQ=DAILY;COUNT=0" ],
        [ "an empty count", "RRULE:FREQ=DAILY;COUNT=" ]
    ])("leaves out %s", (_case, value) => {
        expect(parseSimpleRule(value)).toBeNull();
    });
});

describe("occurrences", () => {
    it("steps a daily rule by its interval", () => {
        const rule = simpleRule("RRULE:FREQ=DAILY;INTERVAL=2");
        const start = localTime("2026-12-14T09:00");
        expect(after(rule, start, start - 1)).toBe("2026-12-14T09:00");
        expect(after(rule, start, start)).toBe("2026-12-16T09:00");
        expect(after(rule, start, localTime("2026-12-15T12:00"))).toBe("2026-12-16T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-17T10:00"))).toBe("2026-12-16T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-16T09:00"))).toBe("2026-12-16T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-16T08:59"))).toBe("2026-12-14T09:00");
        expect(before(rule, start, localTime("2026-12-16T09:00"))).toBe("2026-12-14T09:00");
        expect(before(rule, start, start)).toBeNull();
        expect(atOrBefore(rule, start, localTime("2026-12-13T23:00"))).toBeNull();
    });

    it("takes the days of a weekly rule in the weeks of its interval", () => {
        const rule = simpleRule("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TH,TU,TH");
        const start = localTime("2026-12-16T09:00");
        expect(series(rule, start, 5)).toEqual([
            "2026-12-17T09:00", "2026-12-29T09:00", "2026-12-31T09:00",
            "2027-01-12T09:00", "2027-01-14T09:00"
        ]);
        expect(atOrBefore(rule, start, localTime("2026-12-27T23:00"))).toBe("2026-12-17T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-28T10:00"))).toBe("2026-12-17T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-30T10:00"))).toBe("2026-12-29T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-16T10:00"))).toBeNull();
    });

    it("takes the weekday of the start for a weekly rule without days", () => {
        const rule = simpleRule("RRULE:FREQ=WEEKLY");
        const start = localTime("2026-12-16T09:00");
        expect(series(rule, start, 3)).toEqual([
            "2026-12-16T09:00", "2026-12-23T09:00", "2026-12-30T09:00"
        ]);
        expect(atOrBefore(rule, start, localTime("2026-12-29T09:00"))).toBe("2026-12-23T09:00");
    });

    it("leaves out a start that is on none of the days of a weekly rule", () => {
        const rule = simpleRule("RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2");
        const start = localTime("2026-12-15T09:00");
        expect(series(rule, start, 2)).toEqual([ "2026-12-21T09:00", "2026-12-28T09:00" ]);
        expect(atOrBefore(rule, start, localTime("2026-12-20T12:00"))).toBeNull();
        expect(before(rule, start, localTime("2026-12-21T09:00"))).toBeNull();
        expect(formatLocalDateTime(getLastOccurrence(rule, start), true)).toBe("2026-12-28T09:00");
    });

    it("skips the months that lack the day of a monthly rule", () => {
        const monthly = simpleRule("RRULE:FREQ=MONTHLY");
        const start = localTime("2026-01-31T09:00");
        expect(series(monthly, start, 4)).toEqual([
            "2026-01-31T09:00", "2026-03-31T09:00", "2026-05-31T09:00", "2026-07-31T09:00"
        ]);
        expect(atOrBefore(monthly, start, localTime("2026-04-30T12:00"))).toBe("2026-03-31T09:00");
        expect(before(monthly, start, localTime("2026-03-31T09:00"))).toBe("2026-01-31T09:00");

        const everyOther = simpleRule("RRULE:FREQ=MONTHLY;INTERVAL=2");
        expect(after(everyOther, start, localTime("2026-07-31T09:00"))).toBe("2027-01-31T09:00");
        expect(atOrBefore(everyOther, start, localTime("2026-12-31T23:00")))
            .toBe("2026-07-31T09:00");
    });

    it("skips the years without 29 February of a yearly rule", () => {
        const yearly = simpleRule("RRULE:FREQ=YEARLY");
        const leapDay = localTime("2024-02-29");
        expect(after(yearly, leapDay, leapDay)).toBe("2028-02-29T00:00");
        expect(atOrBefore(yearly, leapDay, localTime("2027-12-31"))).toBe("2024-02-29T00:00");

        const everyFourYears = simpleRule("RRULE:FREQ=YEARLY;INTERVAL=4");
        const lastLeapDay = localTime("2096-02-29T09:00");
        expect(after(everyFourYears, lastLeapDay, lastLeapDay)).toBe("2104-02-29T09:00");
    });

    it("ends a series at UNTIL, at the very time too, or after COUNT occurrences", () => {
        const start = localTime("2026-12-14T09:00");
        const last = (text: string) => getLastOccurrence(simpleRule(text), start);
        expect(last("RRULE:FREQ=DAILY;UNTIL=20261216T080000")).toBe(localTime("2026-12-15T09:00"));
        expect(last("RRULE:FREQ=DAILY;UNTIL=20261216T090000")).toBe(localTime("2026-12-16T09:00"));
        expect(last("RRULE:FREQ=DAILY;UNTIL=20261216")).toBe(localTime("2026-12-15T09:00"));
        expect(last("RRULE:FREQ=DAILY;UNTIL=20261213T090000")).toBe(-Infinity);
        expect(last("RRULE:FREQ=DAILY;COUNT=3")).toBe(localTime("2026-12-16T09:00"));
        expect(last("RRULE:FREQ=DAILY;COUNT=1")).toBe(start);
        expect(last("RRULE:FREQ=DAILY")).toBe(Infinity);
        const wholeDays = simpleRule("RRULE:FREQ=DAILY;UNTIL=20261216");
        expect(getLastOccurrence(wholeDays, localTime("2026-12-14"))).toBe(localTime("2026-12-16"));
    });

    it("gives no end to a COUNT series that runs past the year 9999", () => {
        const start = localTime("2027-01-01T00:00");
        const last = (text: string) => getLastOccurrence(simpleRule(text), start);
        expect(format(last("RRULE:FREQ=YEARLY;INTERVAL=1000;COUNT=8"))).toBe("9027-01-01T00:00");
        expect(last("RRULE:FREQ=YEARLY;INTERVAL=1000;COUNT=9")).toBe(Infinity);
        expect(last("RRULE:FREQ=YEARLY;INTERVAL=1000;COUNT=10000")).toBe(Infinity);
        expect(last("RRULE:FREQ=MONTHLY;INTERVAL=1000;COUNT=10000")).toBe(Infinity);
    });
});

function simpleRule(text: string): SimpleRule {
    const rule = parseSimpleRule(text);
    if (!rule) {
        throw new Error(`Not a simple rule: ${text}`);
    }
    return rule;
}

function localTime(text: string) {
    const time = parseLocalDateTime(text);
    if (time === null) {
        throw new Error(`Not a local time: ${text}`);
    }
    return time;
}

function format(time: number | null) {
    return time === null ? null : formatLocalDateTime(time, true);
}

function after(rule: SimpleRule, start: number, time: number) {
    return format(getOccurrenceAfter(rule, start, time));
}

function atOrBefore(rule: SimpleRule, start: number, time: number) {
    return format(getOccurrenceAtOrBefore(rule, start, time));
}

function before(rule: SimpleRule, start: number, time: number) {
    return format(getOccurrenceBefore(rule, start, time));
}

function series(rule: SimpleRule, start: number, count: number) {
    const times: string[] = [];
    let occurrence = getOccurrenceAfter(rule, start, start - 1);
    while (times.length < count) {
        times.push(formatLocalDateTime(occurrence, true));
        occurrence = getOccurrenceAfter(rule, start, occurrence);
    }
    return times;
}
