import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { EVENT_DATE_FIXTURES } from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import {
    checkEventDates,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    formatLocalDateTime,
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    parseSimpleRule
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import { describe, expect, it } from "vitest";

import {
    getReminderSchedule,
    type ReminderSchedule,
    type ScheduleAnswer,
    type ScheduleDefinition
} from "./schedule.js";
import { getReminderZone, type ReminderZone } from "./zone.js";

const ALL_DAY_TIME = 9 * 60;
const BUCHAREST = zoneOf("Europe/Bucharest");

describe("getReminderSchedule", () => {
    it("follows the example of design 6.1", () => {
        const weekly = definition("2026-12-14T09:00", { rule: "RRULE:FREQ=WEEKLY", lead: "1d" });
        const written = "2026-12-01T10:00:00.000Z";
        const occurrence = local("2026-12-14T09:00");
        const snoozed: ScheduleAnswer = {
            kind: "snoozed", occurrence, untilMs: Date.parse("2026-12-13T09:20:00Z")
        };
        const dismissed: ScheduleAnswer = { kind: "dismissed", occurrence };
        const rows: [ string, ScheduleAnswer | null, string[] ][] = [
            [ "2026-12-13T07:00:00.000Z", null,
                [ "2026-12-14T09:00 @ 2026-12-13T07:00:00.000Z", "2026-12-20T07:00:00.000Z" ] ],
            [ "2026-12-13T07:20:00.000Z", snoozed, [ "none", "2026-12-13T09:20:00.000Z" ] ],
            [ "2026-12-13T09:20:00.000Z", snoozed, [
                "2026-12-14T09:00 @ 2026-12-13T09:20:00.000Z returns", "2026-12-20T07:00:00.000Z"
            ] ],
            [ "2026-12-13T09:25:00.000Z", dismissed, [ "none", "2026-12-20T07:00:00.000Z" ] ],
            [ "2026-12-20T07:00:00.000Z", dismissed,
                [ "2026-12-21T09:00 @ 2026-12-20T07:00:00.000Z", "2026-12-27T07:00:00.000Z" ] ]
        ];
        for (const [ now, answer, expected ] of rows) {
            const result = schedule(weekly, BUCHAREST, { now, answer, effectiveSince: written });
            expect(describeSchedule(result), now).toEqual(expected);
        }
    });

    describe.each([ "Europe/Bucharest", "America/New_York" ])("in %s", (zoneName) => {
        const zone = zoneOf(zoneName);
        const at = (text: string) => new Date(zone.toInstant(local(text))).toISOString();

        it("raises an occurrence that is not over when it takes effect, at its due time", () => {
            const tomorrow = definition("2026-12-15T09:00", { lead: "1d" });
            const madeAt = at("2026-12-14T15:00");
            const result = schedule(tomorrow, zone, { now: madeAt, effectiveSince: madeAt });
            expect(describeSchedule(result))
                .toEqual([ `2026-12-15T09:00 @ ${at("2026-12-14T09:00")}`, "none" ]);
        });

        it("raises no occurrence that was over then, unless its end or a snooze is later", () => {
            const options = { now: at("2026-12-14T12:00"), effectiveSince: at("2026-12-14T10:00") };
            const over = schedule(definition("2026-12-14T09:00"), zone, options);
            expect(describeSchedule(over)).toEqual([ "none", "none" ]);
            expect([ over.isFinished, over.isOver ]).toEqual([ true, true ]);

            const withEnd = definition("2026-12-14T09:00", { end: "2026-12-14T11:00" });
            expect(describeSchedule(schedule(withEnd, zone, options)))
                .toEqual([ `2026-12-14T09:00 @ ${at("2026-12-14T09:00")}`, "none" ]);

            const answer: ScheduleAnswer = {
                kind: "snoozed",
                occurrence: local("2026-12-14T09:00"),
                untilMs: Date.parse(at("2026-12-14T11:30"))
            };
            const snoozed = schedule(definition("2026-12-14T09:00"), zone, { ...options, answer });
            expect(describeSchedule(snoozed))
                .toEqual([ `2026-12-14T09:00 @ ${at("2026-12-14T11:30")} returns`, "none" ]);
        });

        it("lets an occurrence that comes due before a snooze ends take its place", () => {
            const daily = definition("2026-12-14T09:00", { rule: "RRULE:FREQ=DAILY" });
            const answer: ScheduleAnswer = {
                kind: "snoozed",
                occurrence: local("2026-12-14T09:00"),
                untilMs: Date.parse(at("2026-12-15T12:00"))
            };
            const result = schedule(daily, zone, { now: at("2026-12-15T09:00"), answer });
            expect(describeSchedule(result)).toEqual([
                `2026-12-15T09:00 @ ${at("2026-12-15T09:00")}`, at("2026-12-16T09:00")
            ]);
        });

        it("waits for the first occurrence, and finishes when the last one is answered", () => {
            const three = definition("2026-12-14T09:00", { rule: "RRULE:FREQ=DAILY;COUNT=3" });
            const waiting = schedule(three, zone, { now: at("2026-12-10T00:00") });
            expect(describeSchedule(waiting)).toEqual([ "none", at("2026-12-14T09:00") ]);
            expect([ waiting.isFinished, waiting.isOver ]).toEqual([ false, false ]);

            const answer: ScheduleAnswer = {
                kind: "dismissed", occurrence: local("2026-12-16T09:00")
            };
            const ended = schedule(three, zone, { now: at("2026-12-20T09:00"), answer });
            expect(describeSchedule(ended)).toEqual([ "none", "none" ]);
            expect([ ended.isFinished, ended.isOver ]).toEqual([ true, true ]);
        });

        it("is over once the last occurrence has ended, or when a rule has none", () => {
            const meeting = definition("2026-12-14T09:00", { end: "2026-12-14T11:00" });
            const answer: ScheduleAnswer = {
                kind: "dismissed", occurrence: local("2026-12-14T09:00")
            };
            const during = schedule(meeting, zone, { now: at("2026-12-14T10:59"), answer });
            expect([ during.isFinished, during.isOver ]).toEqual([ true, false ]);
            const after = schedule(meeting, zone, { now: at("2026-12-14T11:00"), answer });
            expect([ after.isFinished, after.isOver ]).toEqual([ true, true ]);

            const day = definition("2026-12-14", { rule: "RRULE:FREQ=DAILY;COUNT=2" });
            const lastDay: ScheduleAnswer = { kind: "dismissed", occurrence: local("2026-12-15") };
            expect(schedule(day, zone, { now: at("2026-12-15T23:59"), answer: lastDay }).isOver)
                .toBe(false);
            expect(schedule(day, zone, { now: at("2026-12-16T00:00"), answer: lastDay }).isOver)
                .toBe(true);

            const none = definition("2026-12-14T09:00",
                { rule: "RRULE:FREQ=DAILY;UNTIL=20261201" });
            expect(schedule(none, zone, { now: at("2026-12-10T00:00") }).isOver).toBe(true);
        });

        it("raises a start without a time at the all-day time", () => {
            const birthday = definition("2026-12-16", { rule: "RRULE:FREQ=YEARLY", lead: "1d" });
            expect(describeSchedule(schedule(birthday, zone, { now: at("2026-12-15T08:59") })))
                .toEqual([ "none", at("2026-12-15T09:00") ]);
            expect(describeSchedule(schedule(birthday, zone, { now: at("2026-12-15T09:00") })))
                .toEqual([ `2026-12-16 @ ${at("2026-12-15T09:00")}`, at("2027-12-15T09:00") ]);
        });

        it("is due at the start that the calendar draws for each date fixture", () => {
            for (const fixture of EVENT_DATE_FIXTURES) {
                const { labels } = fixture;
                const read = (name: string) => (name in labels ? labels[name] : null);
                const { startDate, endDate, startTime, endTime } = readEventLabels(read);
                const checked = checkEventDates(
                    { startDate: startDate ?? "", endDate, startTime, endTime });
                if (!("times" in checked)) {
                    throw new Error(`${fixture.name}: ${checked.fault}`);
                }
                const { start, end, isAllDay } = checked.times;
                const event: ScheduleDefinition = {
                    start, end, isAllDay, rule: null, lastOccurrence: start,
                    leadTime: { days: 0, minutes: 0 }
                };
                const timeOfDay = isAllDay ? ALL_DAY_TIME : 0;
                const drawnStart = zone.toInstant(local(fixture.start) + timeOfDay);
                const waiting = schedule(event, zone, { now: at("2026-01-01T00:00") });
                expect(waiting.nextWakeMs, fixture.name).toBe(drawnStart);
                const due = schedule(event, zone, { now: new Date(drawnStart).toISOString() });
                expect(due.current?.raisedAtMs, fixture.name).toBe(drawnStart);
            }
        });
    });

    it("steps a daily series across the clock changes of Bucharest and Lord Howe", () => {
        const daily = definition("2026-03-27T09:00", { rule: "RRULE:FREQ=DAILY" });
        expect(step(daily, BUCHAREST, "2026-03-26T00:00:00Z", 5)).toEqual([
            "2026-03-27T09:00 @ 2026-03-27T07:00:00.000Z",
            "2026-03-28T09:00 @ 2026-03-28T07:00:00.000Z",
            "2026-03-29T09:00 @ 2026-03-29T06:00:00.000Z",
            "2026-03-30T09:00 @ 2026-03-30T06:00:00.000Z",
            "2026-03-31T09:00 @ 2026-03-31T06:00:00.000Z"
        ]);

        const lordHowe = definition("2026-10-02T02:15", { rule: "RRULE:FREQ=DAILY" });
        expect(step(lordHowe, zoneOf("Australia/Lord_Howe"), "2026-10-01T00:00:00Z", 4)).toEqual([
            "2026-10-02T02:15 @ 2026-10-01T15:45:00.000Z",
            "2026-10-03T02:15 @ 2026-10-02T15:45:00.000Z",
            "2026-10-04T02:15 @ 2026-10-03T15:45:00.000Z",
            "2026-10-05T02:15 @ 2026-10-04T15:15:00.000Z"
        ]);

        const inGap = definition("2026-03-29T03:30", { rule: "RRULE:FREQ=DAILY" });
        expect(step(inGap, BUCHAREST, "2026-03-28T00:00:00Z", 2)).toEqual([
            "2026-03-29T03:30 @ 2026-03-29T01:30:00.000Z",
            "2026-03-30T03:30 @ 2026-03-30T00:30:00.000Z"
        ]);
    });

    it("drops the earlier of two occurrences that the day Apia skipped puts on one instant", () => {
        const apia = zoneOf("Pacific/Apia");
        const daily = definition("2011-12-28T09:00", { rule: "RRULE:FREQ=DAILY" });
        expect(step(daily, apia, "2011-12-27T00:00:00Z", 4)).toEqual([
            "2011-12-28T09:00 @ 2011-12-28T19:00:00.000Z",
            "2011-12-29T09:00 @ 2011-12-29T19:00:00.000Z",
            "2011-12-31T09:00 @ 2011-12-30T19:00:00.000Z",
            "2012-01-01T09:00 @ 2011-12-31T19:00:00.000Z"
        ]);

        const dayBefore = definition("2011-12-29T09:00", { rule: "RRULE:FREQ=DAILY", lead: "1d" });
        expect(step(dayBefore, apia, "2011-12-27T00:00:00Z", 4)).toEqual([
            "2011-12-29T09:00 @ 2011-12-28T19:00:00.000Z",
            "2011-12-30T09:00 @ 2011-12-29T19:00:00.000Z",
            "2012-01-01T09:00 @ 2011-12-30T19:00:00.000Z",
            "2012-01-02T09:00 @ 2011-12-31T19:00:00.000Z"
        ]);
    });

    it("raises each occurrence of an ordinary series of three, and then nothing", () => {
        const three = definition("2026-12-14T09:00", { rule: "RRULE:FREQ=DAILY;COUNT=3" });
        expect(step(three, BUCHAREST, "2026-12-13T00:00:00Z", 5)).toEqual([
            "2026-12-14T09:00 @ 2026-12-14T07:00:00.000Z",
            "2026-12-15T09:00 @ 2026-12-15T07:00:00.000Z",
            "2026-12-16T09:00 @ 2026-12-16T07:00:00.000Z"
        ]);
    });
});

interface DefinitionOptions {
    rule?: string;
    end?: string;
    lead?: string;
}

interface ScheduleOptions {
    now: string;
    answer?: ScheduleAnswer | null;
    effectiveSince?: string;
}

/** A definition as the service builds it: a whole day ends at the next midnight. */
function definition(
    start: string, { rule, end, lead = "0m" }: DefinitionOptions = {}
): ScheduleDefinition {
    const startTime = local(start);
    const isAllDay = !start.includes("T");
    const simpleRule = rule ? parseSimpleRule(rule) : null;
    const leadTime = parseReminderDuration(lead, "lead");
    if ((rule && !simpleRule) || !leadTime) {
        throw new Error(`Not a definition: ${rule} ${lead}`);
    }

    let endTime: number | null = isAllDay ? startTime + MINUTES_PER_DAY : null;
    if (end) {
        endTime = local(end);
    }
    return {
        start: startTime,
        isAllDay,
        end: endTime,
        rule: simpleRule,
        lastOccurrence: simpleRule ? getLastOccurrence(simpleRule, startTime) : startTime,
        leadTime
    };
}

function schedule(
    reminder: ScheduleDefinition,
    zone: ReminderZone,
    { now, answer = null, effectiveSince = "2000-01-01T00:00:00Z" }: ScheduleOptions
): ReminderSchedule {
    return getReminderSchedule(reminder, {
        zone,
        allDayTime: ALL_DAY_TIME,
        answer,
        effectiveSinceMs: Date.parse(effectiveSince),
        nowMs: Date.parse(now)
    });
}

/** The current occurrence with the time it is raised at, and the next wake. */
function describeSchedule({ current, nextWakeMs }: ReminderSchedule) {
    let occurrence = "none";
    if (current) {
        const raisedAt = new Date(current.raisedAtMs).toISOString();
        occurrence = `${formatOccurrence(current.occurrence)} @ ${raisedAt}`
            + (current.isSnoozeReturn ? " returns" : "");
    }
    return [ occurrence, nextWakeMs === null ? "none" : new Date(nextWakeMs).toISOString() ];
}

/** Moves the time from one next wake to the next, and lists what each wake raises. */
function step(reminder: ScheduleDefinition, zone: ReminderZone, from: string, count: number) {
    const raised: string[] = [];
    let now = from;
    for (let index = 0; index < count; index++) {
        const { nextWakeMs } = schedule(reminder, zone, { now });
        if (nextWakeMs === null) {
            break;
        }
        now = new Date(nextWakeMs).toISOString();
        raised.push(describeSchedule(schedule(reminder, zone, { now }))[0]);
    }
    return raised;
}

function formatOccurrence(occurrence: number) {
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
