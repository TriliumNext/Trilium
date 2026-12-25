import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { EVENT_DATE_FIXTURES } from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import {
    checkEventDates,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    formatLocalDateTime,
    getDaysInMonth,
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    getOccurrenceAfter,
    parseSimpleRule,
    SERIES_END_BOUND,
    withExceptions
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import { getReminderZone, type ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { describe, expect, it } from "vitest";

import {
    findNextOccurrence,
    findOccurrenceInRange,
    getAnchorOffset,
    getDueTime,
    getEndTime,
    getReminderSchedule,
    matchesRange,
    type NextOccurrence,
    type OccurrenceQuery,
    type ReminderSchedule,
    type ScheduleAnswer,
    type ScheduleDefinition
} from "./schedule.js";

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

        it("does not bring back the snooze of an occurrence that the series lacks", () => {
            const answer: ScheduleAnswer = {
                kind: "snoozed",
                occurrence: local("2026-12-16T09:00"),
                untilMs: Date.parse(at("2026-12-16T12:00"))
            };
            const describeAt = (rule: string, exceptions?: string[]) =>
                [ "2026-12-16T10:00", "2026-12-16T12:00" ].map((now) =>
                    describeSchedule(schedule(definition("2026-12-14T09:00", { rule, exceptions }),
                        zone, { now: at(now), answer })));
            const daily = "RRULE:FREQ=DAILY";
            const none = [ "none", "none" ];
            const next = [ "none", at("2026-12-17T09:00") ];
            expect(describeAt(`${daily};COUNT=2`)).toEqual([ none, none ]);
            expect(describeAt(`${daily};COUNT=3`, [ "2026-12-16" ])).toEqual([ none, none ]);
            expect(describeAt(daily, [ "2026-12-16" ])).toEqual([ next, next ]);
            expect(describeAt(`${daily};COUNT=3`, [ "2026-12-15" ])).toEqual([
                [ "none", at("2026-12-16T12:00") ],
                [ `2026-12-16T09:00 @ ${at("2026-12-16T12:00")} returns`, "none" ]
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
                    leadTime: { days: 0, minutes: 0 }, edge: "start"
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

describe("getAnchorOffset", () => {
    it("counts from the start, the end, or the all-day time of the first or the last day", () => {
        const offsetOf = (reminder: ScheduleDefinition) => getAnchorOffset(reminder, ALL_DAY_TIME);
        expect(offsetOf(definition("2027-03-16T10:00", { end: "2027-03-16T11:30" }))).toBe(0);
        expect(offsetOf(definition("2027-03-16T10:00", { end: "2027-03-16T11:30", edge: "end" })))
            .toBe(90);
        expect(offsetOf(definition("2027-03-16"))).toBe(ALL_DAY_TIME);
        expect(offsetOf(definition("2027-03-16", { end: "2027-03-19", edge: "end" })))
            .toBe(2 * MINUTES_PER_DAY + ALL_DAY_TIME);
        expect(offsetOf(definition("2027-03-16T10:00", { edge: "end" }))).toBe(0);
    });
});

describe("the notification about the end", () => {
    describe.each([ "Europe/Bucharest", "America/New_York" ])("in %s", (zoneName) => {
        const zone = zoneOf(zoneName);
        const at = (text: string) => new Date(zone.toInstant(local(text))).toISOString();
        const dueOf = (reminder: ScheduleDefinition, occurrence: string) => new Date(getDueTime(
            reminder, local(occurrence), { zone, allDayTime: ALL_DAY_TIME })).toISOString();
        const meeting = definition("2027-03-16T10:00", { end: "2027-03-16T11:30", edge: "end" });

        it("is due at the end minus the lead time, the time at which the schedule raises it", () => {
            expect(dueOf(meeting, "2027-03-16T10:00")).toBe(at("2027-03-16T11:30"));
            expect(describeSchedule(schedule(meeting, zone, { now: at("2027-03-16T11:29") })))
                .toEqual([ "none", at("2027-03-16T11:30") ]);
            expect(describeSchedule(schedule(meeting, zone, { now: at("2027-03-16T11:30") })))
                .toEqual([ `2027-03-16T10:00 @ ${at("2027-03-16T11:30")}`, "none" ]);

            const early = definition("2027-03-16T10:00",
                { end: "2027-03-16T11:30", edge: "end", lead: "10m" });
            expect(dueOf(early, "2027-03-16T10:00")).toBe(at("2027-03-16T11:20"));
            const night = definition("2027-03-16T23:00", { end: "2027-03-17T01:00", edge: "end" });
            expect(dueOf(night, "2027-03-16T23:00")).toBe(at("2027-03-17T01:00"));
            expect(dueOf({ ...meeting, edge: "start" }, "2027-03-16T10:00"))
                .toBe(at("2027-03-16T10:00"));
        });

        it("is due at the all-day time of the last day of an event without times", () => {
            const range = definition("2027-03-16", { end: "2027-03-19", edge: "end" });
            expect(dueOf(range, "2027-03-16")).toBe(at("2027-03-18T09:00"));
            // An end time after the last day moves nothing; one day more does.
            const endTime = definition("2027-03-16", { end: "2027-03-19T17:00", edge: "end" });
            expect(dueOf(endTime, "2027-03-16")).toBe(at("2027-03-18T09:00"));
            const longer = definition("2027-03-16", { end: "2027-03-20", edge: "end" });
            expect(dueOf(longer, "2027-03-16")).toBe(at("2027-03-19T09:00"));

            const subscription = definition("2027-01-01",
                { end: "2028-01-01", edge: "end", lead: "30d" });
            expect(dueOf(subscription, "2027-01-01")).toBe(at("2027-12-01T09:00"));
        });

        it("raises the card of a label written during the event, and none after it", () => {
            const now = at("2027-03-16T11:40");
            expect(describeSchedule(schedule(meeting, zone,
                { now, effectiveSince: at("2027-03-16T11:00") })))
                .toEqual([ `2027-03-16T10:00 @ ${at("2027-03-16T11:30")}`, "none" ]);
            expect(describeSchedule(schedule(meeting, zone,
                { now, effectiveSince: at("2027-03-16T11:35") })))
                .toEqual([ "none", "none" ]);
        });

        it("gives the latest due occurrence of a repeating event, also one due before its start", () => {
            const daily = definition("2027-03-16T10:00",
                { end: "2027-03-16T11:00", rule: "RRULE:FREQ=DAILY", edge: "end" });
            expect(describeSchedule(schedule(daily, zone, { now: at("2027-03-18T10:30") })))
                .toEqual([ `2027-03-17T10:00 @ ${at("2027-03-17T11:00")}`, at("2027-03-18T11:00") ]);

            const before = definition("2027-03-16T10:00",
                { end: "2027-03-16T11:00", rule: "RRULE:FREQ=DAILY", edge: "end", lead: "2h" });
            expect(describeSchedule(schedule(before, zone, { now: at("2027-03-18T09:30") })))
                .toEqual([ `2027-03-18T10:00 @ ${at("2027-03-18T09:00")}`, at("2027-03-19T09:00") ]);
        });
    });

    it("counts the days of a lead time on the local clock and its hours as real time", () => {
        // Bucharest moves its clock from 03:00 to 04:00 on 28 March 2027.
        const dueOf = (lead: string) => new Date(getDueTime(
            definition("2027-03-20", { end: "2027-03-29", edge: "end", lead }),
            local("2027-03-20"), { zone: BUCHAREST, allDayTime: ALL_DAY_TIME })).toISOString();
        expect(dueOf("0m")).toBe("2027-03-28T06:00:00.000Z");
        expect(dueOf("1d")).toBe("2027-03-27T07:00:00.000Z");
        expect(dueOf("24h")).toBe("2027-03-27T06:00:00.000Z");
    });
});

describe("matchesRange", () => {
    const weekly = "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR";
    /** The rows of appendix B of the plan of the search: reminders, queries, the answer. */
    const rows: MatchRow[] = [
        [ 1, [ definition("2026-12-09") ], [ "2026-12-09" ], true ],
        [ 2, [ definition("2026-12-09") ], [ "2026-12-09T23:59" ], true ],
        [ 3, [ definition("2026-12-09") ],
            [ "2026-12-08", "2026-12-10", "2026-12-10T00:00" ], false ],
        [ 4, [ definition("2026-12-09", { lead: "1d" }) ], [ "2026-12-08" ], true ],
        [ 5, [ definition("2026-12-09", { lead: "1d" }) ], [ "2026-12-08T09:00" ], true ],
        [ 6, [ definition("2026-12-09", { lead: "1d" }) ],
            [ "2026-12-08T08:00 -> 2026-12-08T08:59", "2026-12-08T09:01 -> 2026-12-08T23:59" ],
            false ],
        [ 7, [ definition("2026-12-09", { lead: "1d" }) ], [ "2026-12-09" ], true ],
        [ 8, [ definition("2026-12-09", { lead: "1d" }) ], [ "2026-12-07" ], false ],
        [ 9, [ definition("2026-12-09", { lead: "1d" }) ], [ "2026-12-08T18:00" ], true, 18 * 60 ],
        [ 10, [ definition("2026-12-09", { lead: "1d" }) ],
            [ "2026-12-08T17:00 -> 2026-12-08T17:59" ], false, 18 * 60 ],
        [ 11, [ definition("2026-12-09T14:30") ],
            [ "2026-12-09T14:30", "2026-12-09", "2026-12-09T14:00 -> 2026-12-09T15:00" ], true ],
        [ 12, [ definition("2026-12-09T14:30") ], [ "2026-12-09T14:31", "2026-12-09T14:29" ],
            false ],
        [ 13, [ definition("2026-12-09T14:30", { lead: "1h30m" }) ], [ "2026-12-09T13:00" ],
            true ],
        [ 14, [ definition("2026-12-09T14:30", { lead: "1h30m" }) ], [ "2026-12-09T12:59" ],
            false ],
        [ 15, [ definition("2026-12-09T00:30", { lead: "45m" }) ], [ "2026-12-08" ], true ],
        [ 16, [ definition("2026-12-01T10:00", { end: "2026-12-01T11:30" }) ],
            [ "2026-12-01T10:00", "2026-12-01T11:29" ], true ],
        [ 17, [ definition("2026-12-01T10:00", { end: "2026-12-01T11:30" }) ],
            [ "2026-12-01T11:30", "2026-12-01T09:59" ], false ],
        [ 18, [ definition("2026-12-01T10:00", { end: "2026-12-01T10:00" }) ],
            [ "2026-12-01T10:00" ], true ],
        [ 19, [ definition("2026-12-01T22:00", { end: "2026-12-02T02:00" }) ],
            [ "2026-12-02", "2026-12-02T01:59" ], true ],
        [ 20, [ definition("2026-12-01T22:00", { end: "2026-12-02T02:00" }) ],
            [ "2026-12-02T02:00" ], false ],
        [ 21, [ definition("2026-12-01", { end: "2026-12-06" }) ], [ "2026-12-03", "2026-12-05" ],
            true ],
        [ 22, [ definition("2026-12-01", { end: "2026-12-06" }) ], [ "2026-12-06", "2026-11-30" ],
            false ],
        [ 23, [ definition("2026-12-01T10:00", { end: "2026-12-04" }) ], [ "2026-12-03T23:00" ],
            true ],
        [ 24, [ definition("2026-12-01T10:00", { end: "2026-12-04" }) ], [ "2026-12-04" ], false ],
        [ 25, [ definition("2026-12-20", { lead: "7d" }), definition("2026-12-20") ],
            [ "2026-12-13", "2026-12-20" ], true ],
        [ 26, [ definition("2026-12-20", { lead: "7d" }), definition("2026-12-20") ],
            [ "2026-12-14 -> 2026-12-19" ], false ],
        [ 27, [ definition("2027-01-04T08:45", { rule: weekly }) ],
            [ "2027-01-06", "2027-01-06T08:45" ], true ],
        [ 28, [ definition("2027-01-04T08:45", { rule: weekly }) ],
            [ "2027-01-05", "2027-01-03", "2027-01-06T08:46" ], false ],
        [ 29, [ definition("2027-01-04T08:45", { rule: weekly }) ], [ "2037-01-05 -> 2037-01-11" ],
            true ],
        [ 30, [ definition("2027-01-04T08:45", { rule: `${weekly};UNTIL=20270131T235959` }) ],
            [ "2027-01-29" ], true ],
        [ 31, [ definition("2027-01-04T08:45", { rule: `${weekly};UNTIL=20270131T235959` }) ],
            [ "2027-02-03" ], false ],
        [ 32, [ definition("2027-01-04T08:45", { rule: `${weekly};COUNT=3` }) ], [ "2027-01-08" ],
            true ],
        [ 33, [ definition("2027-01-04T08:45", { rule: `${weekly};COUNT=3` }) ], [ "2027-01-11" ],
            false ],
        [ 34, [ definition("2027-01-31", { rule: "RRULE:FREQ=MONTHLY" }) ], [ "2027-03-31" ],
            true ],
        [ 35, [ definition("2027-01-31", { rule: "RRULE:FREQ=MONTHLY" }) ],
            [ "2027-02", "2027-02-28" ], false ],
        [ 36, [ definition("2028-02-29", { rule: "RRULE:FREQ=YEARLY" }) ], [ "2032-02-29" ], true ],
        [ 37, [ definition("2028-02-29", { rule: "RRULE:FREQ=YEARLY" }) ],
            [ "2029", "2029-02-28 -> 2029-03-01" ], false ],
        [ 38, [ definition("1990-03-14", { rule: "RRULE:FREQ=YEARLY", lead: "7d" }) ],
            [ "2027-03-07", "2027-03-14" ], true ],
        [ 39, [ definition("1990-03-14", { rule: "RRULE:FREQ=YEARLY", lead: "7d" }) ],
            [ "2027-03-08 -> 2027-03-13" ], false ],
        [ 40, [ definition("2020-01-01T07:00", { rule: "RRULE:FREQ=DAILY" }) ],
            [ "2020-01-01 -> 2030-01-01" ], true ],
        [ 41, [ definition("2020-01-01T07:00", { rule: "RRULE:FREQ=DAILY" }) ],
            [ "2019", "2019-12-31 -> 2020-01-01T06:59" ], false ],
        [ 42, [ definition("2027-01-10", { rule: "RRULE:FREQ=DAILY", lead: "2d" }) ],
            [ "2027-01-08" ], true ],
        [ 43, [ definition("2027-01-10", { rule: "RRULE:FREQ=DAILY", lead: "2d" }) ],
            [ "2027-01-07" ], false ],
        [ 44, [ definition("2027-01-04", { rule: "RRULE:FREQ=DAILY;UNTIL=20261231" }) ],
            [ "2027-01-04", "2026", "1990 -> 2999" ], false ],
        [ 45, [ definition("2027-03-28T05:30", { lead: "3h" }) ], [ "2027-03-28T02:30" ], true ],
        [ 46, [ definition("2027-03-28T05:30", { lead: "3h" }) ], [ "2027-03-28T01:30" ], false ],
        [ 47, [ definition("2027-03-28T03:30", { lead: "10m" }) ], [ "2027-03-28T03:20" ], true ],
        [ 48, [ definition("2027-03-28T03:30", { lead: "10m" }) ], [ "2027-03-28T04:20" ], false ],
        [ 49, [ definition("2027-03-29T03:30", { lead: "1d" }) ], [ "2027-03-28T03:30" ], true ],
        [ 50, [ definition("2027-03-29T03:30", { lead: "1d" }) ], [ "2027-03-28T04:30" ], false ]
    ];

    it.each(rows)("gives row %i of the appendix", (_row, reminders, queries, expected, allDay) => {
        for (const query of queries) {
            const answer = reminders.some((reminder) =>
                matchesRange(reminder, allDay ?? ALL_DAY_TIME, rangeOf(query)));
            expect(answer, query).toBe(expected);
        }
    });

    it("finds the edges of spans and advance times that the appendix leaves out", () => {
        const matches = (reminder: ScheduleDefinition, query: string, allDay = ALL_DAY_TIME) =>
            matchesRange(reminder, allDay, rangeOf(query));
        // A lead time of days and minutes, and one that moves an all-day time to the day before.
        const both = definition("2026-12-09T08:00", { lead: "1d2h" });
        expect(matches(both, "2026-12-08T06:00")).toBe(true);
        expect(matches(both, "2026-12-08T06:01 -> 2026-12-09T07:59")).toBe(false);
        const early = definition("2026-12-09", { lead: "30m" });
        expect(matches(early, "2026-12-08T23:40", 10)).toBe(true);
        expect(matches(early, "2026-12-08T23:39", 10)).toBe(false);
        // A start that is on none of the days of a weekly rule is no occurrence.
        const mondays = definition("2027-01-05T10:00", { rule: "RRULE:FREQ=WEEKLY;BYDAY=MO" });
        expect(matches(mondays, "2027-01-05")).toBe(false);
        expect(matches(mondays, "2027-01-11")).toBe(true);
        // Spans of several days that repeat, and spans longer than the interval of their rule.
        const threeDays = definition("2026-12-01",
            { end: "2026-12-04", rule: "RRULE:FREQ=WEEKLY" });
        expect(matches(threeDays, "2026-12-10")).toBe(true);
        expect(matches(threeDays, "2026-12-11 -> 2026-12-14")).toBe(false);
        const overlapping = definition("2026-12-01T20:00",
            { end: "2026-12-03T08:00", rule: "RRULE:FREQ=DAILY;COUNT=2" });
        expect(matches(overlapping, "2026-12-04T07:59")).toBe(true);
        expect(matches(overlapping, "2026-12-04T08:00")).toBe(false);
        // Local times before 1970 are negative.
        const old = definition("1969-12-31T23:30", { rule: "RRULE:FREQ=YEARLY", lead: "1h" });
        expect(matches(old, "1969-12-31")).toBe(true);
        expect(matches(old, "1969-12-31T22:30")).toBe(true);
        expect(matches(old, "1969-12-31T22:31 -> 1969-12-31T23:29")).toBe(false);
        expect(matches(old, "1968")).toBe(false);
        expect(matches(old, "1970-12-31T22:30")).toBe(true);
        // The first and the last minute of a range count.
        const minute = definition("2026-12-09T14:30");
        expect(matches(minute, "2026-12-09T14:30 -> 2026-12-09T18:00")).toBe(true);
        expect(matches(minute, "2026-12-09T10:00 -> 2026-12-09T14:30")).toBe(true);
    });

    it("reads the end of a counted rule only where an occurrence can pass it", () => {
        const monthly = "RRULE:FREQ=MONTHLY;COUNT=10000";
        const cases: [ ScheduleDefinition, string, boolean, number ][] = [
            [ definition("2027-01-15T09:00", { rule: monthly }), "2027-02", true, 0 ],
            [ definition("2027-01-31", { rule: monthly }), "2900-02", false, 0 ],
            [ definition("2027-01-31", { rule: monthly, lead: "1d" }), "2900-02", false, 0 ],
            [ definition("2027-01-15T09:00", { rule: monthly }), "2900", false, 1 ],
            // `UNTIL` is compared with the occurrence itself.
            [ definition("2027-01-15T09:00", { rule: "RRULE:FREQ=DAILY;UNTIL=20270201" }),
                "2027-01-20", true, 0 ],
            [ definition("2027-01-31", { rule: "RRULE:FREQ=MONTHLY;COUNT=10" }), "2028-05-31",
                true, 1 ],
            [ definition("2027-01-31", { rule: "RRULE:FREQ=MONTHLY;COUNT=10" }), "2028-07-31",
                false, 1 ],
            [ definition("2027-01-04", { rule: "RRULE:FREQ=DAILY" }), "2999", true, 0 ]
        ];
        for (const [ reminder, query, expected, expectedReads ] of cases) {
            let reads = 0;
            const counted: ScheduleDefinition = {
                ...reminder,
                get lastOccurrence() {
                    reads++;
                    return reminder.lastOccurrence;
                }
            };
            const range = rangeOf(query);
            expect(matchesRange(counted, ALL_DAY_TIME, range), query).toBe(expected);
            expect(matchesRange(reminder, ALL_DAY_TIME, range), query).toBe(expected);
            expect(reads, query).toBe(expectedReads);

            // The query reads no more ends, with and without the advance time and a cutoff.
            for (const occurrenceQuery of [ { byAdvanceTime: false, cutoff: null },
                { byAdvanceTime: true, cutoff: range.from } ]) {
                reads = 0;
                findOccurrenceInRange(counted, ALL_DAY_TIME, range, occurrenceQuery);
                expect(reads, `${query} ${JSON.stringify(occurrenceQuery)}`)
                    .toBeLessThanOrEqual(expectedReads);
            }
        }
    });

    it("reads no end near the first occurrences of distinct counted rules", () => {
        let reads = 0;
        const start = local("2027-01-04T09:00");
        for (let index = 0; index < 1000; index++) {
            const rule = parseSimpleRule(`RRULE:FREQ=DAILY;INTERVAL=${index + 1};COUNT=10000`);
            const reminder: ScheduleDefinition = {
                start, isAllDay: false, end: null, rule,
                get lastOccurrence() {
                    reads++;
                    return Infinity;
                },
                leadTime: { days: 0, minutes: 0 },
                edge: "start"
            };
            expect(matchesRange(reminder, ALL_DAY_TIME, rangeOf("2027-01"))).toBe(true);
            expect(findOccurrenceInRange(reminder, ALL_DAY_TIME, rangeOf("2027-01"),
                { byAdvanceTime: true, cutoff: start + 1 }) !== null).toBe(index < 27);
        }
        expect(reads).toBe(0);
    });
});

describe("findOccurrenceInRange", () => {
    const find = (reminder: ScheduleDefinition, query: string, options: OccurrenceQuery) => {
        const occurrence = findOccurrenceInRange(reminder, ALL_DAY_TIME, rangeOf(query), options);
        return occurrence === null ? null : formatOccurrence(occurrence);
    };
    const bySpan = { byAdvanceTime: false, cutoff: null };
    const byBoth = { byAdvanceTime: true, cutoff: null };

    it("gives the earliest occurrence by span, one that is still going on included", () => {
        const morning = definition("2027-03-16T09:00",
            { end: "2027-03-16T11:00", rule: "RRULE:FREQ=DAILY" });
        expect(find(morning, "2027-03-16T10:00 -> 2027-03-31", bySpan)).toBe("2027-03-16T09:00");
        expect(find(morning, "2027-03-16T11:00 -> 2027-03-31", bySpan)).toBe("2027-03-17T09:00");
        expect(find(morning, "2027-03-16T10:00 -> 2027-03-31",
            { byAdvanceTime: false, cutoff: local("2027-03-16T10:01") })).toBe("2027-03-17T09:00");
        expect(find(morning, "2027-03-15", bySpan)).toBeNull();
        expect(find(definition("2027-03-16"), "2027-03-16",
            { byAdvanceTime: true, cutoff: local("2027-03-16T00:01") })).toBeNull();
    });

    it("gives the earlier of the starts by span and by advance time", () => {
        const daily = definition("2027-03-16T09:00", { rule: "RRULE:FREQ=DAILY", lead: "1d" });
        expect(find(daily, "2027-03-16T09:00", byBoth)).toBe("2027-03-16T09:00");
        expect(find(daily, "2027-03-16T09:00",
            { byAdvanceTime: true, cutoff: local("2027-03-16T09:01") })).toBe("2027-03-17T09:00");
        expect(find(daily, "2027-03-16T09:00",
            { byAdvanceTime: false, cutoff: local("2027-03-16T09:01") })).toBeNull();
        expect(find(definition("2027-03-20", { lead: "1d" }), "2027-03-19", byBoth))
            .toBe("2027-03-20");
    });

    it("finds a notification about the end by its advance time, with a lead time or without", () => {
        const meeting = definition("2027-03-16T10:00", { end: "2027-03-16T11:30", edge: "end" });
        expect(find(meeting, "2027-03-16T11:30", byBoth)).toBe("2027-03-16T10:00");
        expect(find(meeting, "2027-03-16T11:30", bySpan)).toBeNull();
        expect(find({ ...meeting, edge: "start" }, "2027-03-16T11:30", byBoth)).toBeNull();

        const early = definition("2027-03-16T10:00",
            { end: "2027-03-16T11:30", edge: "end", lead: "3h" });
        expect(find(early, "2027-03-16T08:30", byBoth)).toBe("2027-03-16T10:00");
        expect(find(early, "2027-03-16T08:30", bySpan)).toBeNull();

        const range = definition("2027-03-16", { end: "2027-03-19", edge: "end", lead: "5d" });
        expect(find(range, "2027-03-13", byBoth)).toBe("2027-03-16");
        expect(find(range, "2027-03-19", byBoth)).toBeNull();
    });

    it("finds the advance time on the wall clock, where the due time counts real minutes", () => {
        // In Bucharest, 03:00 to 04:00 on 28 March 2027 does not exist.
        const early = definition("2027-03-28T04:30",
            { end: "2027-03-28T05:30", edge: "end", lead: "3h" });
        expect(find(early, "2027-03-28T02:30", byBoth)).toBe("2027-03-28T04:30");
        expect(getDueTime(early, local("2027-03-28T04:30"),
            { zone: BUCHAREST, allDayTime: ALL_DAY_TIME }))
            .toBe(BUCHAREST.toInstant(local("2027-03-28T01:30")));
    });

    it("leaves out a candidate past the end of its series", () => {
        const until = definition("2027-03-16", { rule: "RRULE:FREQ=DAILY;UNTIL=20270318" });
        expect(find(until, "2027-03-18 -> 2027-03-20", byBoth)).toBe("2027-03-18");
        expect(find(until, "2027-03-19 -> 2027-03-20", byBoth)).toBeNull();
        const counted = definition("2027-03-16", { rule: "RRULE:FREQ=DAILY;COUNT=3", lead: "1d" });
        expect(find(counted, "2027-03-18", byBoth)).toBe("2027-03-18");
        // The advance time of the 19th, past the count, lies on the 18th as well.
        expect(find(counted, "2027-03-18",
            { byAdvanceTime: true, cutoff: local("2027-03-18T00:01") })).toBeNull();
    });
});

/** A reminder or several, the queries, the answer and an all-day time other than 09:00. */
type MatchRow = [ number, ScheduleDefinition[], string[], boolean, number? ];

describe("findNextOccurrence", () => {
    const UTC = zoneOf("UTC");
    const APIA = zoneOf("Pacific/Apia");

    it("gives the occurrence that the schedule makes current at its own due time", () => {
        const settings: [ ReminderZone, string ][] = [
            [ UTC, "2027-03-26" ], [ BUCHAREST, "2027-03-26" ], [ BUCHAREST, "2027-10-29" ],
            [ APIA, "2011-12-27" ]
        ];
        let checked = 0;
        for (const [ zone, day ] of settings) {
            const base = local(day);
            const instant = (days: number, minutes: number) =>
                zone.toInstant(base + days * MINUTES_PER_DAY + minutes);
            const cuts = [ instant(-1, 0), instant(2, 225), instant(3, 720), instant(8, 300),
                instant(60, 0), Infinity ];
            const nows = [ instant(-1, 720), instant(4, 720) ];
            for (const [ start, end, edges ] of matrixShapes(day)) {
                for (const edge of edges) {
                    for (const lead of [ "0m", "10m", "1d" ]) {
                        for (const interval of [ 1, 2 ]) {
                            const rule = `RRULE:FREQ=DAILY;INTERVAL=${interval};COUNT=16`;
                            const reminder = definition(start, { rule, end, lead, edge });
                            const third = local(start) + 2 * interval * MINUTES_PER_DAY;
                            const answers: (ScheduleAnswer | null)[] =
                                [ null, { kind: "dismissed", occurrence: third } ];
                            for (const effectiveSinceMs of cuts) {
                                for (const nowMs of nows) {
                                    for (const answer of answers) {
                                        const context = { nowMs, answer, effectiveSinceMs };
                                        const label = JSON.stringify({ day, start, end, edge,
                                            lead, interval, effectiveSinceMs, nowMs, answer });
                                        expect(next(reminder, zone, context), label)
                                            .toEqual(enumerateNext(reminder, zone, context));
                                        checked++;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        expect(checked).toBe(4 * 6 * 3 * 2 * 6 * 2 * 2);
    });

    it("steps from one occurrence to the next, and gives none past the end of a series", () => {
        const once = definition("2027-03-16T09:00");
        expect(describeNext(once, UTC, { now: "2027-03-16T08:00:00Z" }))
            .toBe("2027-03-16T09:00 @ 2027-03-16T09:00:00.000Z");
        expect(describeNext(once, UTC, { now: "2027-03-16T10:00:00Z" })).toBe("none");

        const daily = definition("2027-03-16T09:00", { rule: "RRULE:FREQ=DAILY" });
        expect(describeNext(daily, UTC, { now: "2027-03-16T10:00:00Z" }))
            .toBe("2027-03-17T09:00 @ 2027-03-17T09:00:00.000Z");
        const dismissed: ScheduleAnswer =
            { kind: "dismissed", occurrence: local("2027-03-17T09:00") };
        expect(describeNext(daily, UTC, { now: "2027-03-16T10:00:00Z", answer: dismissed }))
            .toBe("2027-03-18T09:00 @ 2027-03-18T09:00:00.000Z");

        for (const rule of [ "RRULE:FREQ=DAILY;COUNT=3", "RRULE:FREQ=DAILY;UNTIL=20270318" ]) {
            const ended = definition("2027-03-16T09:00", { rule });
            expect(describeNext(ended, UTC, { now: "2027-03-17T10:00:00Z" }), rule)
                .toBe(rule.includes("COUNT") ? "2027-03-18T09:00 @ 2027-03-18T09:00:00.000Z"
                    : "none");
            expect(describeNext(ended, UTC, { now: "2027-03-18T10:00:00Z" }), rule).toBe("none");
        }
    });

    it("skips the occurrences that end by a row dated ahead, a day of them and many days", () => {
        const daily = definition("2027-03-16T09:00", { rule: "RRULE:FREQ=DAILY" });
        const now = "2027-03-16T08:00:00Z";
        expect(describeNext(daily, UTC, { now, effectiveSince: "2027-03-16T09:00:00Z" }))
            .toBe("2027-03-17T09:00 @ 2027-03-17T09:00:00.000Z");
        expect(describeNext(daily, UTC, { now, effectiveSince: "2027-03-26T09:00:01Z" }))
            .toBe("2027-03-27T09:00 @ 2027-03-27T09:00:00.000Z");
        expect(describeNext(daily, UTC, { now, effectiveSinceMs: Infinity })).toBe("none");

        // A.12: the end of 16 March is at or before the cut, the end of 17 March after it.
        for (const rule of [ "RRULE:FREQ=DAILY", "RRULE:FREQ=DAILY;COUNT=2" ]) {
            const end = definition("2027-03-16T09:00",
                { rule, end: "2027-03-16T10:00", edge: "end" });
            expect(describeNext(end, BUCHAREST, {
                now: "2027-03-16T07:30:00Z", effectiveSince: "2027-03-17T07:30:00Z"
            }), rule).toBe("2027-03-17T09:00 @ 2027-03-17T08:00:00.000Z");
        }

        // A timed event of 09:00 to 09:00 is due at its own end, in every occurrence.
        const instant = definition("2027-03-16T09:00",
            { rule: "RRULE:FREQ=DAILY;COUNT=16", end: "2027-03-16T09:00" });
        expect(describeNext(instant, UTC, {
            now: "2027-03-16T08:00:00Z", effectiveSince: "2027-03-29T09:01:00Z"
        })).toBe("2027-03-30T09:00 @ 2027-03-30T09:00:00.000Z");
    });

    it("checks each occurrence by its own instants on the spring night", () => {
        // 03:30 does not exist on 28 March 2027: it is due at 04:30, its own end.
        const hour = definition("2027-03-25T03:30",
            { rule: "RRULE:FREQ=DAILY", end: "2027-03-25T04:30" });
        expect(describeNext(hour, BUCHAREST, {
            now: "2027-03-27T12:00:00Z", effectiveSince: "2027-03-29T03:00:00Z"
        })).toBe("2027-03-29T03:30 @ 2027-03-29T00:30:00.000Z");

        // Ten minutes before a start in the gap is after the end at 04:10.
        const short = definition("2027-03-25T03:30",
            { rule: "RRULE:FREQ=DAILY", end: "2027-03-25T04:10", lead: "10m" });
        expect(describeNext(short, BUCHAREST, {
            now: "2027-03-28T01:17:00Z", effectiveSince: "2027-03-28T01:15:00Z"
        })).toBe("2027-03-29T03:30 @ 2027-03-29T00:20:00.000Z");
    });

    it("takes the later of two occurrences due at one instant, where a zone skips a date", () => {
        const daily = definition("2011-12-27T09:00", { rule: "RRULE:FREQ=DAILY" });
        expect(describeNext(daily, APIA, { now: "2011-12-29T20:00:00Z" }))
            .toBe("2011-12-31T09:00 @ 2011-12-30T19:00:00.000Z");

        // The end of the occurrence of 29 December comes before its due time.
        const days = definition("2011-12-29",
            { rule: "RRULE:FREQ=DAILY;INTERVAL=2", end: "2011-12-31", edge: "end" });
        expect(describeNext(days, APIA, {
            now: "2011-12-20T00:00:00Z", effectiveSince: "2012-01-02T00:00:00Z"
        })).toBe("2011-12-31 @ 2011-12-31T19:00:00.000Z");
    });

    it("follows sparse rules whose occurrences fall on one spring night", () => {
        const sparse = (start: string, rule: string) =>
            definition(start, { rule, end: `${start.slice(0, 10)}T04:30` });
        const read = (reminder: ScheduleDefinition, now: string) =>
            describeNext(reminder, BUCHAREST, { now, effectiveSinceMs: Infinity });

        // A.16: the first ten occurrences are due at their own end.
        const five = sparse("2035-03-25T03:30", "RRULE:FREQ=WEEKLY;INTERVAL=261;COUNT=11");
        expect(read(five, "2035-03-24T00:00:00Z"))
            .toBe("2085-04-01T03:30 @ 2085-04-01T00:30:00.000Z");

        const drift = "RRULE:FREQ=WEEKLY;INTERVAL=887;COUNT=60";
        const from2041 = sparse("2041-03-31T03:30", drift);
        expect(read(from2041, "2041-03-30T00:00:00Z"))
            .toBe("2976-03-24T03:30 @ 2976-03-24T01:30:00.000Z");
        expect(countOccurrencesBefore(from2041, local("2976-03-24T03:30"))).toBe(55);

        // Read after its fourth occurrence, its 56 other occurrences all fall in the gap.
        const from2052 = sparse("2052-03-31T03:30", drift);
        const start2052 = local("2052-03-31T03:30");
        const fourth = getOccurrenceAfter(parseRule(drift), start2052,
            start2052 + 2 * 887 * 7 * MINUTES_PER_DAY);
        expect(read(from2052, new Date(BUCHAREST.toInstant(fourth) + 3_600_000).toISOString()))
            .toBe("none");

        const yearly = sparse("2027-03-28T03:30", "RRULE:FREQ=YEARLY;INTERVAL=400");
        expect(read(yearly, "2027-03-27T00:00:00Z")).toBe("none");
        expect(countOccurrencesBefore(yearly, SERIES_END_BOUND)).toBe(20);
    });
});

describe("getEndTime", () => {
    it.each([ "Europe/Bucharest", "America/New_York" ])("gives the end of an occurrence in %s",
        (zoneName) => {
            const zone = zoneOf(zoneName);
            const timing = { zone, allDayTime: ALL_DAY_TIME };
            const timed = definition("2027-03-16T09:00", { end: "2027-03-16T11:30" });
            expect(getEndTime(timed, local("2027-03-18T09:00"), timing))
                .toBe(zone.toInstant(local("2027-03-18T11:30")));

            const day = definition("2027-03-16");
            expect(getEndTime(day, local("2027-03-18"), timing))
                .toBe(zone.toInstant(local("2027-03-19")));

            const instant = definition("2027-03-16T09:00");
            expect(getEndTime(instant, local("2027-03-18T09:00"), timing))
                .toBe(zone.toInstant(local("2027-03-18T09:00")));
        });
});

/** The shapes of the matrix: a start, an end and the edges that notify. */
function matrixShapes(day: string): [ string, string | undefined, ReminderEdge[] ][] {
    return [
        [ `${day}T03:30`, `${day}T04:30`, [ "start", "end" ] ],
        [ `${day}T03:30`, `${day}T03:30`, [ "start" ] ],
        [ `${day}T03:30`, undefined, [ "start" ] ],
        [ day, undefined, [ "start", "end" ] ]
    ];
}

interface NextContext {
    nowMs: number;
    answer: ScheduleAnswer | null;
    effectiveSinceMs: number;
}

function next(reminder: ScheduleDefinition, zone: ReminderZone, context: NextContext) {
    return findNextOccurrence(reminder, { zone, allDayTime: ALL_DAY_TIME, ...context });
}

/**
 * The first occurrence, after the latest one due by now and after the answered one, that
 * `getReminderSchedule()` makes current at its own due time, not as the return of a snooze.
 */
function enumerateNext(
    reminder: ScheduleDefinition, zone: ReminderZone, context: NextContext
): NextOccurrence | null {
    const timing = { zone, allDayTime: ALL_DAY_TIME };
    const occurrences = listOccurrences(reminder);
    const dueOf = (occurrence: number) => getDueTime(reminder, occurrence, timing);
    const latest = occurrences.filter((occurrence) => dueOf(occurrence) <= context.nowMs).at(-1);
    const after = Math.max(latest ?? -Infinity, context.answer?.occurrence ?? -Infinity);
    for (const occurrence of occurrences.filter((candidate) => candidate > after)) {
        const dueMs = dueOf(occurrence);
        const { current } = getReminderSchedule(reminder, { ...timing, ...context, nowMs: dueMs });
        if (current?.occurrence === occurrence && !current.isSnoozeReturn) {
            return { occurrence, dueMs };
        }
    }
    return null;
}

function listOccurrences({ rule, start, lastOccurrence }: ScheduleDefinition) {
    if (!rule) {
        return [ start ];
    }
    const occurrences: number[] = [];
    let occurrence = getOccurrenceAfter(rule, start, start - 1);
    for (; occurrence <= lastOccurrence; occurrence = getOccurrenceAfter(rule, start, occurrence)) {
        occurrences.push(occurrence);
    }
    return occurrences;
}

/** How many occurrences of a series come before a local time. */
function countOccurrencesBefore({ rule, start, lastOccurrence }: ScheduleDefinition, time: number) {
    let count = 0;
    let occurrence = rule ? getOccurrenceAfter(rule, start, start - 1) : start;
    while (rule && occurrence < time && occurrence <= lastOccurrence) {
        count++;
        occurrence = getOccurrenceAfter(rule, start, occurrence);
    }
    return count;
}

function describeNext(
    reminder: ScheduleDefinition,
    zone: ReminderZone,
    { now, answer = null, effectiveSince = "2000-01-01T00:00:00Z", effectiveSinceMs }:
        ScheduleOptions & { effectiveSinceMs?: number }
) {
    const found = findNextOccurrence(reminder, {
        zone,
        allDayTime: ALL_DAY_TIME,
        answer,
        effectiveSinceMs: effectiveSinceMs ?? Date.parse(effectiveSince),
        nowMs: Date.parse(now)
    });
    return found
        ? `${formatOccurrence(found.occurrence)} @ ${new Date(found.dueMs).toISOString()}`
        : "none";
}

function parseRule(text: string) {
    const rule = parseSimpleRule(text);
    if (!rule) {
        throw new Error(`Not a rule: ${text}`);
    }
    return rule;
}

/**
 * A range as the search reads it from one side or two joined by ` -> `: a date is its whole day, a
 * month or a year its whole length, and a date with a time that minute.
 */
function rangeOf(query: string) {
    const [ first, last = first ] = query.split(" -> ");
    return { from: periodOf(first).from, to: periodOf(last).to };
}

function periodOf(text: string) {
    if (/^\d{4}$/.test(text)) {
        return { from: local(`${text}-01-01`), to: local(`${text}-12-31`) + MINUTES_PER_DAY - 1 };
    }
    if (/^\d{4}-\d{2}$/.test(text)) {
        const days = getDaysInMonth(Number(text.slice(0, 4)), Number(text.slice(5)));
        return {
            from: local(`${text}-01`),
            to: local(`${text}-${String(days)}`) + MINUTES_PER_DAY - 1
        };
    }
    const time = local(text);
    return { from: time, to: text.includes("T") ? time : time + MINUTES_PER_DAY - 1 };
}

interface DefinitionOptions {
    rule?: string;
    exceptions?: string[];
    end?: string;
    lead?: string;
    edge?: ReminderEdge;
}

interface ScheduleOptions {
    now: string;
    answer?: ScheduleAnswer | null;
    effectiveSince?: string;
}

/** A definition as the service builds it: a whole day ends at the next midnight. */
function definition(
    start: string,
    { rule, exceptions = [], end, lead = "0m", edge = "start" }: DefinitionOptions = {}
): ScheduleDefinition {
    const startTime = local(start);
    const isAllDay = !start.includes("T");
    const parsedRule = rule ? parseSimpleRule(rule) : null;
    const simpleRule = parsedRule && withExceptions(parsedRule, exceptions);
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
        leadTime,
        edge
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
