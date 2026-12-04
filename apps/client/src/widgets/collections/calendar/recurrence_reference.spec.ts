import {
    formatLocalDate,
    formatLocalDateTime,
    getDayNumber,
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    getOccurrenceAfter,
    getOccurrenceAtOrBefore,
    getOccurrenceBefore,
    parseSimpleRule,
    WEEKDAY_CODES
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import * as rruleLib from "rrule";
import { describe, expect, it } from "vitest";

/** How many occurrences of each series are compared. */
const LIMIT = 50;

describe("the occurrences of the shared rules", () => {
    it.each([
        [ "a start on the 31st", "2026-01-31T09:00", "RRULE:FREQ=MONTHLY;COUNT=12" ],
        [ "a start on 29 February", "2024-02-29", "RRULE:FREQ=YEARLY;COUNT=4" ],
        [ "29 February every four years", "2096-02-29T09:00",
            "RRULE:FREQ=YEARLY;INTERVAL=4;COUNT=3" ],
        [ "a start on none of the weekly days", "2026-12-15T09:00",
            "RRULE:FREQ=WEEKLY;BYDAY=MO,FR" ],
        [ "an UNTIL a minute before an occurrence", "2026-12-14T09:00",
            "RRULE:FREQ=DAILY;UNTIL=20261220T085900" ],
        [ "an UNTIL at the time of an occurrence", "2026-12-14T09:00",
            "RRULE:FREQ=DAILY;UNTIL=20261220T090000" ],
        [ "an UNTIL as a date alone", "2026-12-14T09:00", "RRULE:FREQ=DAILY;UNTIL=20261220" ],
        [ "an UNTIL as a date alone, for whole days", "2026-12-14",
            "RRULE:FREQ=DAILY;UNTIL=20261220" ],
        [ "an UNTIL with a Z", "2026-12-14T09:00", "RRULE:FREQ=WEEKLY;UNTIL=20270201T090000Z" ],
        [ "an UNTIL before the start time of its day", "2026-12-14T09:00",
            "RRULE:FREQ=DAILY;UNTIL=20261216T080000" ],
        [ "an UNTIL before the start", "2026-12-14T09:00",
            "RRULE:FREQ=DAILY;UNTIL=20261213T090000" ]
    ])("are those of rrule for %s", (_case, start, rule) => {
        expect(fromCommons(start, rule)).toEqual(fromRrule(start, rule));
    });

    it("are those of rrule for generated rules and starts", () => {
        const random = createRandom(36);
        for (let index = 0; index < 400; index++) {
            const start = createStart(random);
            const rule = createRule(random, start);
            expect(fromCommons(start, rule), `seed 36, case ${index}: ${start} ${rule}`)
                .toEqual(fromRrule(start, rule));
        }
    });

    it("leave a rule set, BYMINUTE and an hourly rule to the calendar", () => {
        expect(parseSimpleRule("RRULE:FREQ=DAILY\nEXDATE:20261224T090000")).toBeNull();
        expect(parseSimpleRule("RRULE:FREQ=DAILY;BYMINUTE=30")).toBeNull();
        expect(parseSimpleRule("RRULE:FREQ=HOURLY")).toBeNull();
    });
});

/**
 * The first occurrences that `rrule` gives for the text that `buildEvent()` builds: a DTSTART
 * without a zone, and an UNTIL without its `Z`. The UTC fields of each result are local times.
 */
function fromRrule(start: string, rule: string) {
    const isAllDay = !start.includes("T");
    const dtStart = start.replaceAll("-", "").replace(":", "") + (isAllDay ? "" : "00");
    const text = `DTSTART:${dtStart}\n${rule.replace(/\b(UNTIL=\d{8}T\d{6})Z\b/gi, "$1")}`;
    const set = rruleLib.rrulestr(text, { forceset: true }) as rruleLib.RRuleSet;
    return set.all((_date, index) => index < LIMIT)
        .map((date) => date.toISOString().substring(0, 16));
}

/** The same occurrences through the shared rules, checked against each other on the way. */
function fromCommons(start: string, ruleText: string) {
    const rule = parseSimpleRule(ruleText);
    const startTime = parseLocalDateTime(start);
    if (!rule || startTime === null) {
        throw new Error(`Not a simple rule and a start: ${start} ${ruleText}`);
    }

    const last = getLastOccurrence(rule, startTime);
    const times: string[] = [];
    let previous: number | null = null;
    let occurrence = getOccurrenceAfter(rule, startTime, startTime - 1);
    while (occurrence <= last && times.length < LIMIT) {
        expect(getOccurrenceAtOrBefore(rule, startTime, occurrence)).toBe(occurrence);
        expect(getOccurrenceBefore(rule, startTime, occurrence)).toBe(previous);
        times.push(formatLocalDateTime(occurrence, true));
        previous = occurrence;
        occurrence = getOccurrenceAfter(rule, startTime, occurrence);
    }
    return times;
}

/** A start between 1999 and 2030, often at the end of a month, with or without a time. */
function createStart(random: () => number) {
    const year = 1999 + Math.floor(random() * 32);
    const month = 1 + Math.floor(random() * 12);
    const lastDay = getDayNumber(year, month + 1, 0) - getDayNumber(year, month, 0);
    const isMonthEnd = random() < 0.4;
    const dayOfMonth = isMonthEnd
        ? lastDay - Math.floor(random() * 3)
        : 1 + Math.floor(random() * 28);
    const day = getDayNumber(year, month, dayOfMonth);
    if (random() < 0.3) {
        return formatLocalDate(day);
    }
    const minutes = Math.floor(random() * 24) * 60 + Math.floor(random() * 4) * 15;
    return formatLocalDateTime(day * MINUTES_PER_DAY + minutes, true);
}

/** A rule that the editor can write, with an end of each kind or none. */
function createRule(random: () => number, start: string) {
    const frequencies = [ "DAILY", "WEEKLY", "MONTHLY", "YEARLY" ];
    const frequency = frequencies[Math.floor(random() * frequencies.length)];
    const parts = [ `FREQ=${frequency}` ];
    if (random() < 0.5) {
        parts.push(`INTERVAL=${1 + Math.floor(random() * (random() < 0.8 ? 5 : 30))}`);
    }
    if (frequency === "WEEKLY" && random() < 0.7) {
        const days = WEEKDAY_CODES.filter(() => random() < 0.4);
        parts.push(`BYDAY=${(days.length > 0 ? days : [ "WE" ]).join(",")}`);
    }

    const end = random();
    if (end < 0.3) {
        parts.push(`COUNT=${1 + Math.floor(random() * 60)}`);
    } else if (end < 0.6) {
        const startTime = parseLocalDateTime(start) ?? 0;
        const until = startTime + Math.floor(random() * 3000) * MINUTES_PER_DAY
            + Math.floor(random() * MINUTES_PER_DAY) - MINUTES_PER_DAY;
        const text = formatLocalDateTime(until, true).replaceAll("-", "").replace(":", "");
        // A date alone, a time without a zone, or a time with a `Z`.
        const shapes = [ text.substring(0, 8), `${text}00`, `${text}00Z` ];
        parts.push(`UNTIL=${shapes[Math.floor(random() * shapes.length)]}`);
    }
    return `RRULE:${parts.join(";")}`;
}

function createRandom(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        return state / 2 ** 32;
    };
}
