import { describe, expect, it } from "vitest";

import { formatLocalDateTime, parseLocalDateTime } from "./local_time.js";
import {
    getLastOccurrence,
    getOccurrenceAfter,
    getOccurrenceAtOrBefore,
    getOccurrenceBefore,
    isSurelyWithinCount,
    parseSimpleRule,
    type SimpleRule,
    WEEKDAY_CODES,
    withCountedStart,
    withExceptions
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

describe("exceptions", () => {
    const start = localTime("2026-12-14T09:00");

    it("reads existing dates only, and leaves a rule without any as it is", () => {
        const rule = simpleRule("RRULE:FREQ=DAILY");
        expect(withExceptions(rule, [])).toBe(rule);
        expect(withExceptions(rule, [ "2026-02-30", "soon", "" ])).toBe(rule);
        expect(withExceptions(rule, [ " 2026-12-15 ", "2026-12-15", "2026-02-30" ]).exceptions)
            .toEqual(new Set([ localTime("2026-12-15") / (24 * 60) ]));
    });

    it("skips the occurrences on the excluded days, forwards and backwards", () => {
        const rule = withExceptions(simpleRule("RRULE:FREQ=DAILY"), [ "2026-12-15", "2026-12-16" ]);
        expect(series(rule, start, 3)).toEqual([
            "2026-12-14T09:00", "2026-12-17T09:00", "2026-12-18T09:00"
        ]);
        expect(after(rule, start, localTime("2026-12-14T12:00"))).toBe("2026-12-17T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-16T23:00"))).toBe("2026-12-14T09:00");
        expect(before(rule, start, localTime("2026-12-17T09:00"))).toBe("2026-12-14T09:00");

        // An excluded start leaves nothing before the next occurrence.
        const fromStart = withExceptions(simpleRule("RRULE:FREQ=WEEKLY"), [ "2026-12-14" ]);
        expect(after(fromStart, start, start - 1)).toBe("2026-12-21T09:00");
        expect(atOrBefore(fromStart, start, localTime("2026-12-20T09:00"))).toBeNull();
    });

    it("counts skipped occurrences towards COUNT and leaves none past UNTIL", () => {
        const last = (text: string, exceptions: string[]) =>
            format(getLastOccurrence(withExceptions(simpleRule(text), exceptions), start));
        expect(last("RRULE:FREQ=DAILY;COUNT=3", [ "2026-12-15" ])).toBe("2026-12-16T09:00");
        expect(last("RRULE:FREQ=DAILY;COUNT=3", [ "2026-12-16" ])).toBe("2026-12-15T09:00");
        expect(last("RRULE:FREQ=DAILY;UNTIL=20261216T235959", [ "2026-12-16" ]))
            .toBe("2026-12-15T09:00");
        expect(getLastOccurrence(withExceptions(simpleRule("RRULE:FREQ=WEEKLY;COUNT=2"),
            [ "2026-12-14", "2026-12-21" ]), start)).toBe(-Infinity);
        // Without an end, the series never ends, whatever it skips.
        const endless = withExceptions(simpleRule("RRULE:FREQ=DAILY"), [ "2026-12-15" ]);
        expect(getLastOccurrence(endless, start)).toBe(Infinity);
    });
});

describe("a start that counts", () => {
    /** Every date of a series, up to `limit` of them. */
    const list = (text: string, startText: string, limit = 4) => {
        const rule = withCountedStart(simpleRule(text));
        const start = localTime(startText);
        const last = getLastOccurrence(rule, start);
        return series(rule, start, limit).filter((date) => localTime(date) <= last);
    };

    it("is the first date of its series, whatever weekday the rule names", () => {
        expect(list("RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2", "2026-12-25T00:00"))
            .toEqual([ "2026-12-25T00:00", "2026-12-28T00:00" ]);
        // A start that the rule matches is one date, not two.
        expect(list("RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2", "2026-12-21T00:00"))
            .toEqual([ "2026-12-21T00:00", "2026-12-28T00:00" ]);
        // An `UNTIL` ends the later dates alone.
        expect(list("RRULE:FREQ=WEEKLY;UNTIL=20261220", "2026-12-25T00:00"))
            .toEqual([ "2026-12-25T00:00" ]);
        expect(list("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2026-12-25T09:00", 3))
            .toEqual([ "2026-12-25T09:00", "2027-01-04T09:00", "2027-01-18T09:00" ]);
        expect(list("RRULE:FREQ=MONTHLY;COUNT=3", "2026-12-31T00:00"))
            .toEqual([ "2026-12-31T00:00", "2027-01-31T00:00", "2027-03-31T00:00" ]);

        const rule = withCountedStart(simpleRule("RRULE:FREQ=WEEKLY;BYDAY=MO"));
        const start = localTime("2026-12-25T09:00");
        expect(atOrBefore(rule, start, start)).toBe("2026-12-25T09:00");
        expect(atOrBefore(rule, start, localTime("2026-12-28T08:59"))).toBe("2026-12-25T09:00");
        expect(atOrBefore(rule, start, start - 1)).toBeNull();
        expect(before(rule, start, start)).toBeNull();
        expect(after(rule, start, localTime("2020-01-01"))).toBe("2026-12-25T09:00");
        expect(after(rule, start, start)).toBe("2026-12-28T09:00");
    });

    it("gives way to an exception on its day", () => {
        const rule = withCountedStart(withExceptions(
            simpleRule("RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2"), [ "2026-12-25" ]));
        const start = localTime("2026-12-25T00:00");
        expect(after(rule, start, start - 1)).toBe("2026-12-28T00:00");
        expect(atOrBefore(rule, start, start)).toBeNull();
        expect(format(getLastOccurrence(rule, start))).toBe("2026-12-28T00:00");
        const alone = withCountedStart(withExceptions(
            simpleRule("RRULE:FREQ=WEEKLY;UNTIL=20261220"), [ "2026-12-25" ]));
        expect(getLastOccurrence(alone, start)).toBe(-Infinity);
    });

    it("gives the start and then the dates of the rule after it, for generated rules", () => {
        for (let seed = 1; seed <= 600; seed++) {
            const { text, start } = createRandomSeries(seed);
            const plain = simpleRule(text);
            const counted = withCountedStart(plain);
            // The dates by the definition: the start, then the rule without its end.
            const limit = Math.min(plain.count ?? 30, 30);
            const dates = [ start ];
            while (dates.length < limit) {
                const next = getOccurrenceAfter(plain, start, dates[dates.length - 1]);
                if (plain.until !== null && next > plain.until) {
                    break;
                }
                dates.push(next);
            }

            const last = getLastOccurrence(counted, start);
            const isWhole = dates.length < 30 || plain.count === 30;
            if (isWhole) {
                expect(last, `${seed}: ${text}`).toBe(dates[dates.length - 1]);
            }
            for (const [ index, date ] of dates.entries()) {
                const context = `${seed}: ${text}, date ${index}`;
                expect(getOccurrenceAtOrBefore(counted, start, date), context).toBe(date);
                expect(getOccurrenceBefore(counted, start, date), context)
                    .toBe(index === 0 ? null : dates[index - 1]);
                expect(getOccurrenceAfter(counted, start, date - 1), context).toBe(date);
                expect(date <= last, context).toBe(true);
            }
            // Never sure of a date of the rule past the end.
            const next = getOccurrenceAfter(counted, start, dates[dates.length - 1]);
            if (plain.count !== null && isWhole) {
                expect(isSurelyWithinCount(counted, start, next), `${seed}: ${text}`).toBe(false);
            }
        }
    });
});

describe("isSurelyWithinCount", () => {
    it("places an occurrence inside the count by the periods before it", () => {
        const monday = localTime("2027-01-04T08:45");
        const weekly = simpleRule("RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=3");
        const within = (rule: SimpleRule, start: number, text: string) =>
            isSurelyWithinCount(rule, start, localTime(text));
        expect([ "2027-01-04T08:45", "2027-01-06T08:45", "2027-01-08T08:45", "2027-01-11T08:45" ]
            .map((text) => within(weekly, monday, text))).toEqual([ true, true, true, false ]);
        // From a Wednesday the third occurrence is in the second week, which the bound misses.
        const wednesday = localTime("2027-01-06T08:45");
        expect(within(weekly, wednesday, "2027-01-08T08:45")).toBe(true);
        expect(within(weekly, wednesday, "2027-01-11T08:45")).toBe(false);

        const monthly = simpleRule("RRULE:FREQ=MONTHLY;COUNT=3");
        const january = localTime("2027-01-31");
        expect([ "2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31" ]
            .map((text) => within(monthly, january, text))).toEqual([ true, true, false, false ]);
        // The skipped 2030 counts as a period, so the second occurrence, in 2032, is not placed.
        const yearly = simpleRule("RRULE:FREQ=YEARLY;INTERVAL=2;COUNT=2");
        const leapDay = localTime("2028-02-29");
        expect([ "2028-02-29", "2032-02-29", "2036-02-29" ]
            .map((text) => within(yearly, leapDay, text))).toEqual([ true, false, false ]);
    });

    it("is true for every occurrence of a rule without COUNT", () => {
        const start = localTime("2027-01-31T10:00");
        for (const text of [ "RRULE:FREQ=DAILY", "RRULE:FREQ=MONTHLY;UNTIL=20300101" ]) {
            expect(isSurelyWithinCount(simpleRule(text), start, localTime("2029-12-31T10:00")))
                .toBe(true);
        }
    });

    it("is never true past the count, and true inside the count of a daily rule", () => {
        const starts = [
            "2026-01-29T09:00", "2026-01-30T09:00", "2026-01-31T09:00", "2028-02-29T09:00",
            "2027-03-31", "2026-12-14T23:59", "1999-12-31T00:00"
        ];
        for (let seed = 1; seed <= 400; seed++) {
            const random = createRandom(seed);
            const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
            const frequency = pick([ "DAILY", "WEEKLY", "MONTHLY", "YEARLY" ]);
            const weekdays = WEEKDAY_CODES.filter(() => random() < 0.3);
            const byDay = frequency === "WEEKLY" && weekdays.length > 0
                ? `;BYDAY=${weekdays.join(",")}`
                : "";
            const count = 1 + Math.floor(random() * 400);
            const text = `RRULE:FREQ=${frequency};INTERVAL=${pick([ 1, 2, 3, 5, 12 ])}`
                + `${byDay};COUNT=${count}`;
            const rule = simpleRule(text);
            const start = localTime(pick(starts));

            let occurrence = getOccurrenceAfter(rule, start, start - 1);
            for (let index = 0; index < count + 20; index++) {
                const isWithin = isSurelyWithinCount(rule, start, occurrence);
                if (index >= count || frequency === "DAILY") {
                    expect(isWithin, `seed ${seed}, ${text}, occurrence ${index}`)
                        .toBe(index < count);
                }
                occurrence = getOccurrenceAfter(rule, start, occurrence);
            }
        }
    });
});

/** A rule and a start, often one that the rule does not match. */
function createRandomSeries(seed: number) {
    const random = createRandom(seed);
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const frequency = pick([ "DAILY", "WEEKLY", "WEEKLY", "WEEKLY", "MONTHLY", "YEARLY" ]);
    const weekdays = WEEKDAY_CODES.filter(() => random() < 0.3);
    const byDay = frequency === "WEEKLY" && weekdays.length > 0
        ? `;BYDAY=${weekdays.join(",")}`
        : "";
    const end = pick([ "", `;COUNT=${1 + Math.floor(random() * 30)}`, ";UNTIL=20261220",
        ";UNTIL=20270315T120000" ]);
    const start = localTime(pick([ "2026-12-21T09:00", "2026-12-25T00:00", "2026-12-27T23:59",
        "2026-12-31T00:00", "2028-02-29T09:00" ]));
    return {
        text: `RRULE:FREQ=${frequency};INTERVAL=${pick([ 1, 1, 2, 3 ])}${byDay}${end}`, start
    };
}

/** A seeded generator, so that a failing rule can be built again from its seed. */
function createRandom(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        return state / 2 ** 32;
    };
}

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
