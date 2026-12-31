import { describe, expect, it } from "vitest";

import {
    formatReminderDuration,
    minutesToReminderDuration,
    parseNoticeLabel,
    parseReminderDuration,
    parseReminderNotice,
    type ReminderDuration,
    reminderDurationToMinutes
} from "./durations.js";

describe("parseReminderDuration", () => {
    it("adds up its pairs in any order, apart by spaces or not", () => {
        expect(parseReminderDuration("24h30m", "lead")).toEqual({ days: 0, minutes: 1470 });
        expect(parseReminderDuration("30m24h", "lead")).toEqual({ days: 0, minutes: 1470 });
        expect(parseReminderDuration("24h 30m", "lead")).toEqual({ days: 0, minutes: 1470 });
        expect(parseReminderDuration(" 1d  2h ", "lead")).toEqual({ days: 1, minutes: 120 });
        expect(parseReminderDuration("1D30M", "snooze")).toEqual({ days: 1, minutes: 30 });
    });

    it.each([
        [ "a unit given twice", "1h1h", "1h" ],
        [ "a fraction", "1.5h", "15h" ],
        [ "a sign", "-1h", "1h" ],
        [ "an empty value", " ", "1m" ],
        [ "a number without a unit", "10", "10m" ],
        [ "a unit without a number", "h", "1h" ],
        [ "a space inside a pair", "1 h", "1h" ],
        [ "an unknown unit", "1w", "7d" ],
        [ "a number of twenty digits", "12345678901234567890m", "1234m" ]
    ])("refuses %s", (_case, refused, taken) => {
        expect(parseReminderDuration(refused, "lead")).toBeNull();
        expect(parseReminderDuration(taken, "lead")).not.toBeNull();
    });

    it("bounds both kinds at 366 days, and a snooze from a minute", () => {
        expect(parseReminderDuration("366d", "lead")).toEqual({ days: 366, minutes: 0 });
        expect(parseReminderDuration("365d1440m", "snooze")).toEqual({ days: 365, minutes: 1440 });
        expect(parseReminderDuration("367d", "lead")).toBeNull();
        expect(parseReminderDuration("365d1441m", "snooze")).toBeNull();
        expect(parseReminderDuration("527041m", "lead")).toBeNull();
        expect(parseReminderDuration("0m", "lead")).toEqual({ days: 0, minutes: 0 });
        expect(parseReminderDuration("0m", "snooze")).toBeNull();
        expect(parseReminderDuration("1m", "snooze")).toEqual({ days: 0, minutes: 1 });
    });
});

describe("parseReminderNotice", () => {
    it("reads on as a lead time of zero, off, and a lead time, in any case and trimmed", () => {
        expect(parseReminderNotice("on")).toEqual({ days: 0, minutes: 0 });
        expect(parseReminderNotice("ON")).toEqual({ days: 0, minutes: 0 });
        expect(parseReminderNotice(" Off ")).toBe("off");
        expect(parseReminderNotice("0m")).toEqual({ days: 0, minutes: 0 });
        expect(parseReminderNotice("1d12h")).toEqual({ days: 1, minutes: 720 });
    });

    it("refuses an empty text, the words of a flag, and a lead time past 366 days", () => {
        for (const text of [ "", "  ", "true", "false", "yes", "no", "onn", "367d" ]) {
            expect(parseReminderNotice(text), text).toBeNull();
        }
    });
});

describe("parseNoticeLabel", () => {
    it("reads an empty value as on, and any other value as a notice", () => {
        expect(parseNoticeLabel("")).toEqual({ days: 0, minutes: 0 });
        expect(parseNoticeLabel("  ")).toEqual({ days: 0, minutes: 0 });
        expect(parseNoticeLabel(" OFF ")).toBe("off");
        expect(parseNoticeLabel("1h30m")).toEqual({ days: 0, minutes: 90 });
        expect(parseNoticeLabel("true")).toBeNull();
    });
});

describe("formatReminderDuration", () => {
    it("writes days and minutes, and reads back what it writes", () => {
        const cases: [ ReminderDuration, string ][] = [
            [ { days: 0, minutes: 0 }, "0m" ],
            [ { days: 1, minutes: 0 }, "1d" ],
            [ { days: 0, minutes: 90 }, "90m" ],
            [ { days: 1, minutes: 30 }, "1d30m" ]
        ];
        for (const [ duration, text ] of cases) {
            expect(formatReminderDuration(duration)).toBe(text);
            expect(parseReminderDuration(text, "lead")).toEqual(duration);
        }
        // An hour is written as minutes, so `1h` and `60m` are one lead time.
        expect(formatReminderDuration({ days: 0, minutes: 60 })).toBe("60m");
    });
});

describe("the minutes of a duration", () => {
    it("count each 1,440 minutes as a calendar day, and back", () => {
        const cases: [ number, ReminderDuration ][] = [
            [ 0, { days: 0, minutes: 0 } ],
            [ 90, { days: 0, minutes: 90 } ],
            [ 1439, { days: 0, minutes: 1439 } ],
            [ 1440, { days: 1, minutes: 0 } ],
            [ 1500, { days: 1, minutes: 60 } ],
            [ 527_040, { days: 366, minutes: 0 } ]
        ];
        for (const [ total, duration ] of cases) {
            expect(minutesToReminderDuration(total)).toEqual(duration);
            expect(reminderDurationToMinutes(duration)).toBe(total);
        }
        // `24h` is as long as `1d`, and stays apart from it as a duration.
        expect(reminderDurationToMinutes({ days: 0, minutes: 1440 })).toBe(1440);
        expect(minutesToReminderDuration(1440)).not.toEqual({ days: 0, minutes: 1440 });
    });
});
