import { describe, expect, it } from "vitest";

import { getReminderClass, type ReminderClass } from "./classes.js";
import type { ReminderNotice } from "./durations.js";
import type { EventDates } from "./event_dates.js";
import {
    formatReminderEnd,
    formatReminderShorthand,
    getReminderMode,
    parseReminderDates,
    parseReminderPriority,
    parseReminderShorthand,
    parseReminderStart,
    type ReminderPriority,
    replaceShorthandDates,
    SHORTHAND_MAX_LENGTH,
    type ShorthandFields,
    type ShorthandReminder
} from "./shorthand.js";

describe("getReminderMode", () => {
    it("reads an empty value as the longhand, off as the opt-out, the rest as shorthand", () => {
        expect([ "", "  ", "off", " OFF ", "Off", "offf", "2026-12-16", "off 2026-12-16" ]
            .map(getReminderMode))
            .toEqual([ "longhand", "longhand", "off", "off", "off", "shorthand", "shorthand",
                "shorthand" ]);
    });
});

describe("parseReminderShorthand", () => {
    it("reads the examples of the design", () => {
        expect(read("2026-12-16")).toMatchObject({
            dates: dates("2026-12-16"), recurrence: null, rule: null,
            notifyBeforeStart: { days: 0, minutes: 0 }, notifyBeforeEnd: "off",
            priority: "medium", snooze: null, anchorId: null, asksForReschedule: false,
            tracksOngoingProgress: false, description: null
        });
        expect(read("2026-12-16 09:00 | Call the dentist")).toMatchObject({
            dates: dates("2026-12-16", "09:00"), description: "Call the dentist"
        });
        expect(read("2026-12-16 09:00 -> 10:30 notifyBeforeStart=1d")).toMatchObject({
            dates: dates("2026-12-16", "09:00", null, "10:30"),
            notifyBeforeStart: { days: 1, minutes: 0 },
            tokens: [
                { kind: "start-date", from: 0, to: 10 },
                { kind: "start-time", from: 11, to: 16 },
                { kind: "arrow", from: 17, to: 19 },
                { kind: "end-time", from: 20, to: 25 },
                { kind: "property", from: 26, to: 46 }
            ]
        });
        expect(read("2026-12-16 09:00 -> 2026-12-18 17:00 trackOngoingProgress")).toMatchObject({
            dates: dates("2026-12-16", "09:00", "2026-12-18", "17:00"), tracksOngoingProgress: true
        });
        expect(read("2026-01-05 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR snooze=10m | Stand-up"))
            .toMatchObject({
                dates: dates("2026-01-05", "08:45"),
                recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
                rule: { frequency: "WEEKLY", interval: 1, weekdays: [ "MO", "WE", "FR" ] },
                snooze: { days: 0, minutes: 10 },
                description: "Stand-up"
            });
        expect(read(
            "2026-12-16T09:00 notifyBeforeStart=14d anchorId=838489393 | A sample reminder"
        )).toMatchObject({
            dates: dates("2026-12-16", "09:00"),
            notifyBeforeStart: { days: 14, minutes: 0 },
            anchorId: "838489393",
            description: "A sample reminder",
            tokens: [
                { kind: "start-date", from: 0, to: 16 },
                { kind: "property", from: 17, to: 38 },
                { kind: "property", from: 39, to: 57 }
            ]
        });
    });

    it("takes both arrows, items in any order and names in any case", () => {
        expect(read("2026-12-16 09:00 → 10:30").dates)
            .toEqual(dates("2026-12-16", "09:00", null, "10:30"));
        expect(read("2026-12-16 SNOOZE=5m askforreschedule NotifyBeforeStart=2h")).toMatchObject({
            snooze: { days: 0, minutes: 5 },
            asksForReschedule: true,
            notifyBeforeStart: { days: 0, minutes: 120 }
        });
    });

    it("reads the notices as on, off or a lead time, and a bare notice as on", () => {
        expect(read("2026-12-16 10:00 -> 11:00 notifyBeforeStart=OFF notifyBeforeEnd=On"))
            .toMatchObject({ notifyBeforeStart: "off", notifyBeforeEnd: { days: 0, minutes: 0 } });
        expect(read("2026-12-16 notifyBeforeStart=on notifyBeforeEnd=1d10m")).toMatchObject({
            notifyBeforeStart: { days: 0, minutes: 0 }, notifyBeforeEnd: { days: 1, minutes: 10 }
        });
        const bare = read("2026-12-16 10:00 -> 11:00 notifyBeforeEnd priority=HIGH");
        expect(bare).toMatchObject({
            notifyBeforeStart: { days: 0, minutes: 0 },
            notifyBeforeEnd: { days: 0, minutes: 0 },
            priority: "high"
        });
        expect(bare.tokens.slice(4)).toEqual([
            { kind: "flag", from: 26, to: 41 },
            { kind: "property", from: 42, to: 55 }
        ]);
        expect(read("2026-12-16 notifyBeforeStart notifyBeforeEnd=off").notifyBeforeStart)
            .toEqual({ days: 0, minutes: 0 });
        expect([ "low", " Medium", "high" ].map((level) =>
            read(`2026-12-16 priority=${level.trim()}`).priority))
            .toEqual([ "low", "medium", "high" ]);
    });

    it("reads the item of the alias as the notice of the start, and its bare word as unknown", () => {
        expect(read("2026-12-16 NotifyInAdvance=1d").notifyBeforeStart)
            .toEqual({ days: 1, minutes: 0 });
        expect(read("2026-12-16 notifyInAdvance=off").notifyBeforeStart).toBe("off");
        expect(read("2026-12-16 notifyInAdvance notifyBeforeStart=2d").notifyBeforeStart)
            .toEqual({ days: 2, minutes: 0 });

        const fields = pickFields(read("2026-12-16 09:00 notifyInAdvance=30m | Call"));
        expect(formatReminderShorthand(fields)).toBe("2026-12-16 09:00 notifyBeforeStart=30m | Call");
    });

    it("keeps and ignores unknown properties and flags, the state words among them", () => {
        const reminder = read("2026-12-16\tcolor=red urgent snoozed status=x =bare | Note");
        expect(reminder).toMatchObject({ dates: dates("2026-12-16"), description: "Note",
            asksForReschedule: false, tracksOngoingProgress: false });
        expect(reminder.tokens.map((token) => token.kind)).toEqual(
            [ "start-date", "property", "flag", "flag", "property", "property" ]);

        // Spaces split the tokens of a shorthand, so a duration has none.
        const spaced = read("2026-12-16 notifyBeforeStart=24h 30m");
        expect(spaced.notifyBeforeStart).toEqual({ days: 0, minutes: 1440 });
        expect(spaced.tokens[2]).toEqual({ kind: "flag", from: 33, to: 36 });
    });

    it.each([
        [ "a value too long", `2026-12-16 | ${"x".repeat(988)}`, "too-long", SHORTHAND_MAX_LENGTH ],
        [ "an empty value", "", "no-start", 0 ],
        [ "a description alone", "  | Call", "no-start", 0 ],
        [ "a word before the date", "next 2026-12-16", "no-start", 0 ],
        [ "a start date that does not exist", "2026-02-30", "invalid-date", 0 ],
        [ "an end date that does not exist", "2026-12-16 -> 2026-02-30", "invalid-date", 14 ],
        [ "a start time out of the day", "2026-12-16 25:00", "invalid-time", 11 ],
        [ "a joined start time out of the day", "2026-12-16T25:00", "invalid-time", 0 ],
        [ "an end time out of the hour", "2026-12-16 -> 2026-12-17 10:61", "invalid-time", 25 ],
        [ "an arrow at the end", "2026-12-16 ->", "invalid-end", 13 ],
        [ "an arrow before the description", "2026-12-16 -> | Call", "invalid-end", 14 ],
        [ "a word after the arrow", "2026-12-16 -> soon", "invalid-end", 14 ],
        [ "a timed end before the start", "2026-12-16 09:00 -> 2026-12-15 08:00",
            "end-before-start", 20 ],
        [ "a whole day ending before it", "2026-12-16 -> 2026-12-14", "end-before-start", 14 ],
        [ "a time among the items", "2026-12-16 snooze=5m 10:00", "misplaced", 21 ],
        [ "an arrow among the items", "2026-12-16 snooze=5m -> 10:00", "misplaced", 21 ],
        [ "a second start time", "2026-12-16T09:00 10:00", "misplaced", 17 ],
        [ "a second date", "2026-12-16 09:00 2026-12-17", "misplaced", 17 ],
        [ "a property given twice", "2026-12-16 snooze=5m Snooze=10m", "duplicate", 21 ],
        [ "a flag given twice", "2026-12-16 askForReschedule ASKFORRESCHEDULE", "duplicate", 28 ],
        [ "the alias beside the new name", "2026-12-16 notifyInAdvance=1d notifyBeforeStart=2d",
            "duplicate", 30 ],
        [ "a bare notice beside its item", "2026-12-16 notifyBeforeEnd notifyBeforeEnd=10m",
            "duplicate", 27 ],
        [ "a notice given twice", "2026-12-16 notifyBeforeEnd=on notifyBeforeEnd=off",
            "duplicate", 30 ],
        [ "a priority given twice", "2026-12-16 priority=low Priority=high", "duplicate", 24 ],
        [ "a lead time that is no duration", "2026-12-16 notifyBeforeStart=1x",
            "invalid-duration", 11 ],
        [ "a lead time under the alias that is no duration", "2026-12-16 notifyInAdvance=1x",
            "invalid-duration", 11 ],
        [ "a notice without a value", "2026-12-16 notifyBeforeEnd=", "invalid-duration", 11 ],
        [ "a notice of a flag's word", "2026-12-16 notifyBeforeStart=true",
            "invalid-duration", 11 ],
        [ "a priority that is no level", "2026-12-16 priority=urgent", "invalid-priority", 11 ],
        [ "a priority without a value", "2026-12-16 priority=", "invalid-priority", 11 ],
        [ "a snooze of no time", "2026-12-16 snooze=0m", "invalid-duration", 11 ],
        [ "an anchor with another character", "2026-12-16 anchorId=bad!", "invalid-anchor", 11 ],
        [ "an anchor too long", `2026-12-16 anchorId=${"a".repeat(33)}`, "invalid-anchor", 11 ],
        [ "a second rule", "2026-12-16 RRULE:FREQ=DAILY RRULE:FREQ=WEEKLY",
            "unsupported-rule", 28 ],
        [ "a rule line of another name", "2026-12-16 EXDATE:20261224", "unsupported-rule", 11 ],
        [ "a rule beyond the editor's", "2026-12-16 RRULE:FREQ=MONTHLY;BYMONTHDAY=15",
            "unsupported-rule", 11 ]
    ])("gives the position of %s", (_case, value, code, position) => {
        expect(parseReminderShorthand(value)).toEqual({ fault: code, position });
    });

    it("takes a value at its limit, and an anchor of 32 characters", () => {
        const schedule = `2026-12-16 anchorId=${"a".repeat(32)} | `;
        const longest = schedule + "x".repeat(SHORTHAND_MAX_LENGTH - schedule.length);
        expect(longest).toHaveLength(SHORTHAND_MAX_LENGTH);
        expect(read(longest).anchorId).toHaveLength(32);
    });

    it("never throws, and reads back what its rewrite writes, for generated values", () => {
        const random = createRandom(20261216);
        let readCount = 0;
        for (let index = 0; index < 10_000; index++) {
            const value = createRandomValue(random);
            const result = parseReminderShorthand(value);
            if ("reminder" in result) {
                readCount++;
                const { dates: readDates } = result.reminder;
                const rewritten = replaceShorthandDates(value, result.reminder, readDates);
                expect(read(rewritten).dates, `${value} -> ${rewritten}`).toEqual(readDates);
            }
        }
        expect(readCount).toBeGreaterThan(500);
    });
});

describe("a value of the class due", () => {
    const due = getReminderClass("due");

    it("reads the parts that the class has, and a start that counts for its rule", () => {
        expect(read("2026-12-25 | Pay the invoice", due)).toMatchObject({
            dates: dates("2026-12-25"), rule: null, notifyBeforeStart: { days: 0, minutes: 0 },
            notifyBeforeEnd: "off", description: "Pay the invoice"
        });
        expect(read("2026-12-25 17:00 notifyBeforeStart=2h priority=high snooze=1d anchorId=a-1"
            + " askForReschedule", due)).toMatchObject({
            dates: dates("2026-12-25", "17:00"), notifyBeforeStart: { days: 0, minutes: 120 },
            priority: "high", snooze: { days: 1, minutes: 0 }, anchorId: "a-1",
            asksForReschedule: true
        });
        expect(read("2026-12-25 notifyBeforeStart=off", due).notifyBeforeStart).toBe("off");
        const text = "2026-12-25 RRULE:FREQ=YEARLY | Renew the certificate";
        expect(read(text, due)).toMatchObject({
            recurrence: "RRULE:FREQ=YEARLY", rule: { frequency: "YEARLY", countsStart: true }
        });
        expect(read(text).rule).not.toHaveProperty("countsStart");
    });

    it("reads the parts that the class lacks as unknown words, and an end as a fault", () => {
        for (const item of [ "notifyBeforeEnd=10m", "notifyBeforeEnd=often", "notifyBeforeEnd",
            "trackOngoingProgress", "notifyInAdvance=1d" ]) {
            expect(read(`2026-12-25 17:00 ${item} ${item}`, due), item).toMatchObject({
                notifyBeforeStart: { days: 0, minutes: 0 }, notifyBeforeEnd: "off",
                tracksOngoingProgress: false
            });
        }
        for (const end of [ "-> 18:00", "→ 2026-12-26", "->" ]) {
            expect(parseReminderShorthand(`2026-12-25 17:00 ${end}`, due), end)
                .toEqual({ fault: "misplaced", position: 17 });
        }
        expect(parseReminderShorthand("2026-12-25 RRULE:FREQ=HOURLY", due))
            .toEqual({ fault: "unsupported-rule", position: 11 });
    });

    it("writes no part that the class lacks, and reads back each part that it has", () => {
        const fields: ShorthandFields = {
            dates: dates("2026-12-25", "17:00", "2026-12-26", "18:00"),
            recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO", notifyBeforeStart: { days: 1, minutes: 0 },
            notifyBeforeEnd: { days: 0, minutes: 10 }, priority: "low",
            snooze: { days: 0, minutes: 30 }, anchorId: "a-1", asksForReschedule: true,
            tracksOngoingProgress: true, description: "Pay the invoice"
        };
        const text = formatReminderShorthand(fields, due);
        expect(text).toBe("2026-12-25 17:00 RRULE:FREQ=WEEKLY;BYDAY=MO notifyBeforeStart=1d"
            + " priority=low snooze=30m anchorId=a-1 askForReschedule | Pay the invoice");
        expect(read(text, due)).toMatchObject({
            ...fields, dates: dates("2026-12-25", "17:00"), notifyBeforeEnd: "off",
            tracksOngoingProgress: false
        });
        expect(replaceShorthandDates(text, read(text, due), dates("2026-12-31")))
            .toBe(text.replace("2026-12-25 17:00", "2026-12-31"));
    });
});

describe("replaceShorthandDates", () => {
    it("changes the tokens of the dates alone", () => {
        const value = "2026-12-16 09:00 -> 10:30  mystery=1  notifyBeforeStart=1d | Call  me";
        expect(rewrite(value, dates("2026-12-20", "10:15", null, "11:45")))
            .toBe("2026-12-20 10:15 -> 11:45  mystery=1  notifyBeforeStart=1d | Call  me");
        expect(rewrite("2026-12-16 09:00 -> 2026-12-18 17:00 trackOngoingProgress",
            dates("2026-12-20", "09:00", "2026-12-22", "17:00")))
            .toBe("2026-12-20 09:00 -> 2026-12-22 17:00 trackOngoingProgress");
    });

    it("keeps a joined start joined, and adds or drops the start time", () => {
        expect(rewrite("2026-12-16T09:00 snooze=5m", dates("2026-12-20", "10:00")))
            .toBe("2026-12-20T10:00 snooze=5m");
        expect(rewrite("2026-12-16T09:00 snooze=5m", dates("2026-12-20")))
            .toBe("2026-12-20 snooze=5m");
        expect(rewrite("2026-12-16  snooze=5m", dates("2026-12-20", "08:00")))
            .toBe("2026-12-20 08:00  snooze=5m");
        expect(rewrite("2026-12-16 09:00 x", dates("2026-12-20"))).toBe("2026-12-20 x");
    });

    it("drops an end that the dates lack, with its arrow", () => {
        expect(rewrite("2026-12-16 09:00 -> 10:30  snooze=5m | Call", dates("2026-12-20")))
            .toBe("2026-12-20  snooze=5m | Call");
        expect(rewrite("2026-12-16T09:00 → 2026-12-18 17:00", dates("2026-12-20")))
            .toBe("2026-12-20");
    });

    it("adds an end after the start of a value without one, with an arrow", () => {
        expect(rewrite("2026-12-16 09:00  snooze=5m | Call", dates("2026-12-20", "09:00", null,
            "10:30"))).toBe("2026-12-20 09:00 -> 10:30  snooze=5m | Call");
        expect(rewrite("2026-12-16T09:00", dates("2026-12-20", "10:00", "2026-12-21", "11:00")))
            .toBe("2026-12-20T10:00 -> 2026-12-21 11:00");
        expect(rewrite("2026-12-16 | Trip", dates("2026-12-20", null, "2026-12-22")))
            .toBe("2026-12-20 -> 2026-12-22 | Trip");
    });
});

describe("formatReminderShorthand", () => {
    it("writes the parts in one order, with one space between them", () => {
        expect(format({ dates: dates("2027-03-16") })).toBe("2027-03-16");
        expect(format({ dates: dates("2027-03-16", "14:30"), description: "Call the dentist" }))
            .toBe("2027-03-16 14:30 | Call the dentist");
        expect(format({ dates: dates("2027-03-20"), notifyBeforeStart: { days: 1, minutes: 0 },
            description: "Send the report" }))
            .toBe("2027-03-20 notifyBeforeStart=1d | Send the report");
        expect(format({ dates: dates("2027-03-16", "10:00", null, "11:30"),
            notifyBeforeStart: { days: 0, minutes: 10 } }))
            .toBe("2027-03-16 10:00 -> 11:30 notifyBeforeStart=10m");
        expect(format({
            dates: dates("2027-01-04", "08:45"), recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
            notifyBeforeStart: { days: 0, minutes: 60 }, snooze: { days: 0, minutes: 5 },
            description: "Stand-up meeting"
        })).toBe("2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR notifyBeforeStart=60m"
            + " snooze=5m | Stand-up meeting");
        expect(format({ dates: dates("2027-06-30"), notifyBeforeStart: { days: 30, minutes: 0 },
            asksForReschedule: true, description: "Renew the domain name" }))
            .toBe("2027-06-30 notifyBeforeStart=30d askForReschedule | Renew the domain name");
    });

    it("writes an end date with its time, both flags, and no item for a lead time of zero", () => {
        expect(format({ dates: dates("2027-03-16", "22:00", "2027-03-17", "02:00"),
            notifyBeforeStart: { days: 0, minutes: 0 }, snooze: { days: 1, minutes: 60 },
            asksForReschedule: true, tracksOngoingProgress: true }))
            .toBe("2027-03-16 22:00 -> 2027-03-17 02:00 snooze=1d60m askForReschedule"
                + " trackOngoingProgress");
        expect(format({ dates: dates("2027-03-16", null, "2027-03-18") }))
            .toBe("2027-03-16 -> 2027-03-18");
    });

    it("writes the notices and the priority after the rule, and nothing for a default", () => {
        expect(format({ dates: dates("2027-03-16", "10:00", null, "11:30"),
            recurrence: "RRULE:FREQ=DAILY", notifyBeforeStart: "off",
            notifyBeforeEnd: { days: 0, minutes: 0 }, priority: "high",
            snooze: { days: 0, minutes: 5 } }))
            .toBe("2027-03-16 10:00 -> 11:30 RRULE:FREQ=DAILY notifyBeforeStart=off"
                + " notifyBeforeEnd=on priority=high snooze=5m");
        expect(format({ dates: dates("2027-01-01", null, "2027-12-31"),
            notifyBeforeEnd: { days: 30, minutes: 0 }, priority: "low" }))
            .toBe("2027-01-01 -> 2027-12-31 notifyBeforeEnd=30d priority=low");
        expect(format({ dates: dates("2027-03-16"), notifyBeforeStart: { days: 0, minutes: 0 },
            notifyBeforeEnd: "off", priority: "medium" }))
            .toBe("2027-03-16");
    });

    it("writes the anchor after the snooze, so that a rewritten value keeps its key", () => {
        expect(format({ dates: dates("2027-03-16", "10:00"), snooze: { days: 0, minutes: 5 },
            anchorId: "meeting-1", asksForReschedule: true, description: "Call" }))
            .toBe("2027-03-16 10:00 snooze=5m anchorId=meeting-1 askForReschedule | Call");
        const reminder = read("2027-03-16 anchorId=a_1 | Call");
        expect(format({ ...pickFields(reminder), anchorId: reminder.anchorId }))
            .toBe("2027-03-16 anchorId=a_1 | Call");
        expect(format({ dates: dates("2027-03-16"), anchorId: null })).toBe("2027-03-16");
    });

    it("writes values that read back as their fields, for generated fields", () => {
        const random = createRandom(20270316);
        const pick = <T>(values: T[]) => values[Math.floor(random() * values.length)];
        for (let index = 0; index < 2_000; index++) {
            const startTime = pick([ null, "00:00", "09:30", "23:59" ]);
            const fields: ShorthandFields = {
                dates: dates(pick([ "2027-03-16", "0000-01-01", "9999-12-31" ]), startTime,
                    pick([ null, "2027-03-20" ]), startTime ? pick([ null, "08:00" ]) : null),
                recurrence: pick([ null, "RRULE:FREQ=DAILY", "rrule:freq=weekly;byday=mo,fr" ]),
                notifyBeforeStart: pick<ReminderNotice>([ { days: 0, minutes: 0 }, "off",
                    { days: 0, minutes: 30 }, { days: 366, minutes: 0 },
                    { days: 1, minutes: 1439 } ]),
                notifyBeforeEnd: pick<ReminderNotice>([ "off", { days: 0, minutes: 0 },
                    { days: 0, minutes: 10 } ]),
                priority: pick<ReminderPriority>([ "low", "medium", "high" ]),
                snooze: pick([ null, { days: 0, minutes: 1 }, { days: 2, minutes: 0 } ]),
                asksForReschedule: pick([ true, false ]),
                tracksOngoingProgress: pick([ true, false ]),
                description: pick([ null, "Call", "a | b -> c snooze=1m", "line\nbreak" ])
            };
            const value = formatReminderShorthand(fields);
            const result = parseReminderShorthand(value);
            if ("fault" in result) {
                // Only an end before the start is a fault: the fields are not checked together.
                expect(result.fault, value).toBe("end-before-start");
                continue;
            }
            expect(pickFields(result.reminder), value).toEqual(fields);
        }
    });
});

describe("parseReminderPriority", () => {
    it("reads the three levels in any case and trimmed, and nothing else", () => {
        expect([ "low", " MEDIUM ", "High" ].map(parseReminderPriority))
            .toEqual([ "low", "medium", "high" ]);
        for (const text of [ "", "urgent", "standard", "hi", "1" ]) {
            expect(parseReminderPriority(text), text).toBeNull();
        }
    });
});

describe("parseReminderStart", () => {
    it("reads a date, with a time after a space or a T, and pads the hour", () => {
        expect(parseReminderStart(" 2026-12-20 ")).toEqual({
            startDate: "2026-12-20", startTime: null
        });
        expect(parseReminderStart("2026-12-20 9:05")).toEqual({
            startDate: "2026-12-20", startTime: "09:05"
        });
        expect(parseReminderStart("2026-12-20T17:30")).toEqual({
            startDate: "2026-12-20", startTime: "17:30"
        });
    });

    it("refuses anything beside the start, and a start that does not exist", () => {
        for (const text of [ "", "9:00", "2026-02-30", "2026-12-20 24:00", "2026-12-20 |",
            "2026-12-20 | Call", "2026-12-20 09:00 -> 10:00", "2026-12-20 snooze=5m",
            "2026-12-20 9:00 x" ]) {
            expect(parseReminderStart(text), text).toBeNull();
        }
    });
});

describe("parseReminderDates and formatReminderEnd", () => {
    it("reads a start with an end as a shorthand writes it, or with none, and pads hours", () => {
        expect(parseReminderDates("2026-12-20 9:00", "9:30"))
            .toEqual(dates("2026-12-20", "09:00", null, "09:30"));
        expect(parseReminderDates("2026-12-20T22:00", " 2026-12-21 1:15 "))
            .toEqual(dates("2026-12-20", "22:00", "2026-12-21", "01:15"));
        expect(parseReminderDates("2026-12-20", "2026-12-22"))
            .toEqual(dates("2026-12-20", null, "2026-12-22"));
        expect(parseReminderDates(" 2026-12-20 ", null)).toEqual(dates("2026-12-20"));
        // A time before the start is on the next day.
        expect(parseReminderDates("2026-12-20 22:00", "01:00"))
            .toEqual(dates("2026-12-20", "22:00", null, "01:00"));
    });

    it("refuses anything beside the dates, and an end before the start", () => {
        const cases: [ string, string | null ][] = [ [ "tomorrow", "10:00" ], [ "tomorrow", null ],
            [ "2026-12-20 09:00", "" ], [ "2026-12-20 09:00", "soon" ],
            [ "2026-12-20 09:00", "10:00 | Call" ], [ "2026-12-20 09:00", "10:00 snooze=5m" ],
            [ "2026-12-20 09:00", "10:00 -> 11:00" ], [ "2026-12-20 09:00", "2026-12-21T10:00" ],
            [ "2026-12-20 09:00", "2026-12-19" ], [ "2026-12-20 | x", "2026-12-21" ],
            [ "2026-12-20 09:00 -> 10:00", "2026-12-21" ] ];
        for (const [ start, end ] of cases) {
            expect(parseReminderDates(start, end), `${start} -> ${end}`).toBeNull();
        }
    });

    it("writes the end that it reads, and nothing without an end", () => {
        expect(formatReminderEnd(dates("2026-12-20", "09:00", "2026-12-21", "10:00")))
            .toBe("2026-12-21 10:00");
        expect(formatReminderEnd(dates("2026-12-20", "09:00", null, "10:00"))).toBe("10:00");
        expect(formatReminderEnd(dates("2026-12-20", null, "2026-12-22"))).toBe("2026-12-22");
        expect(formatReminderEnd(dates("2026-12-20"))).toBe("");
    });
});

function read(value: string, reminderClass?: ReminderClass): ShorthandReminder {
    const result = parseReminderShorthand(value, reminderClass);
    if (!("reminder" in result)) {
        throw new Error(`${result.fault} at ${result.position}: ${value}`);
    }
    return result.reminder;
}

function rewrite(value: string, newDates: EventDates) {
    return replaceShorthandDates(value, read(value), newDates);
}

/** Writes the fields given, the others at their default. */
function format(fields: Partial<ShorthandFields> & Pick<ShorthandFields, "dates">) {
    return formatReminderShorthand({
        recurrence: null, notifyBeforeStart: { days: 0, minutes: 0 }, notifyBeforeEnd: "off",
        priority: "medium", snooze: null, asksForReschedule: false, tracksOngoingProgress: false,
        description: null, ...fields
    });
}

/** The fields of a read reminder that the builder writes. */
function pickFields(reminder: ShorthandReminder): ShorthandFields {
    const { dates: readDates, recurrence, notifyBeforeStart, notifyBeforeEnd, priority, snooze,
        asksForReschedule, tracksOngoingProgress, description } = reminder;
    return { dates: readDates, recurrence, notifyBeforeStart, notifyBeforeEnd, priority, snooze,
        asksForReschedule, tracksOngoingProgress, description };
}

function dates(
    startDate: string, startTime: string | null = null, endDate: string | null = null,
    endTime: string | null = null
): EventDates {
    return { startDate, startTime, endDate, endTime };
}

/** Values made of the pieces of the grammar and of noise, apart by one or two spaces or none. */
function createRandomValue(random: () => number) {
    const pieces = [
        "2026-12-16", "2026-02-30", "2026-12-16T09:00", "9:00", "09:00", "25:61", "->", "→",
        "2026-12-18", "17:00", "notifyInAdvance=1d", "notifyBeforeStart=off", "notifyBeforeEnd",
        "notifyBeforeEnd=10m", "priority=high", "snooze=10m", "snooze=0m", "anchorId=a-1",
        "askForReschedule", "trackOngoingProgress", "RRULE:FREQ=DAILY", "RRULE:FREQ=HOURLY",
        "EXDATE:20261224", "status=x", "|", "Call", "=", ":", "", "\t", "x".repeat(40)
    ];
    const separators = [ " ", "  ", "" ];
    let value = random() < 0.8 ? "2026-12-16" : "";
    for (let count = Math.floor(random() * 8); count > 0; count--) {
        value += separators[Math.floor(random() * separators.length)]
            + pieces[Math.floor(random() * pieces.length)];
    }
    return value;
}

function createRandom(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        return state / 2 ** 32;
    };
}
