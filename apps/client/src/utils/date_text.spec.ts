import { LOCALES, normalizeLocale } from "@triliumnext/commons/src/lib/i18n.js";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import options from "../services/options";
import { withTimeZone } from "../test/time_zone";
import {
    createDateTextFormat, formatTime, getDateTextFormat, getDateValueLimits, getDateValueTimestamp, getLimitProblem,
    getTimeLimitsOfDay, getTimeValueLimits, joinDateValue, limitTime, narrowLimits, parseDateText,
    parseTimeText, readTimeValue, splitDateValue, withTime
} from "./date_text";
import { formatDateText, formatTimeText } from "./formatters";

/** Every locale that can be picked as the formatting locale, and one on another calendar. */
const LOCALE_IDS = [
    ...LOCALES.filter((locale) => locale.electronLocale).map((locale) => locale.id),
    "th-TH"
];
const TIMES = [ "00:00", "02:05", "11:59", "12:00", "12:30", "14:05", "23:59" ];

describe("parseDateText", () => {
    it("reads back every day that the field writes, with and without a time", () => {
        const isTimed = (day: string) => day.startsWith("2026") || Number(day.slice(8)) <= 3;
        expect(roundTrip([ 1000, 2024, 2026, 9999 ], isTimed)).toEqual([]);
    });

    it("reads back what the field writes in time zones that skip a day or change the clock", () => {
        for (const timeZone of [ "Pacific/Apia", "America/Los_Angeles" ]) {
            withTimeZone(timeZone, () => {
                const isTimed = (day: string) => day.endsWith("-01");
                expect(roundTrip([ 2011, 2026 ], isTimed), timeZone).toEqual([]);
                expect(read("en", "12/30/2011"), timeZone).toEqual(date("2011-12-30"));
                expect(read("en", "2011-12-30"), timeZone).toEqual(date("2011-12-30"));
            });
        }
    });

    it("reads the long and the short month name of every locale", () => {
        const failures: string[] = [];
        for (const id of LOCALE_IDS) {
            for (const month of [ "long", "short" ] as const) {
                const formatter = createFormatter(id, { day: "numeric", month, year: "numeric" });
                for (let index = 0; index < 12; index++) {
                    const text = formatter.format(Date.UTC(2026, index, 17));
                    const expected = `2026-${String(index + 1).padStart(2, "0")}-17`;
                    if (!isReading(read(id, text), expected)) failures.push(`${id}: ${text}`);
                }
            }
        }
        expect(failures).toEqual([]);
    });

    it("reads numbers in the locale's order, and in the other order when only it is real", () => {
        for (const text of [ "12/17/2026", "12-17-2026", "12.17.2026", "17/12/2026" ]) {
            expect(read("en", text), text).toEqual(date("2026-12-17"));
        }
        expect(read("en", "03/04/2026")).toEqual(date("2026-03-04"));
        expect(read("en", "2026/3/4")).toEqual(date("2026-03-04"));
        expect(read("de", "3.4.2026")).toEqual(date("2026-04-03"));
        for (const text of [ "17.12.2026", "12/17/2026" ]) {
            expect(read("de", text), text).toEqual(date("2026-12-17"));
        }
        for (const text of [ "17. 12. 2026", "17.12.2026" ]) {
            expect(read("cs", text), text).toEqual(date("2026-12-17"));
        }
        expect(read("ko", "2026. 12. 17.")).toEqual(date("2026-12-17"));
        // A locale that writes the year first takes the other order only when one order is real.
        expect(read("ja", "17/12/2026")).toEqual(date("2026-12-17"));
        expect(read("ja", "3/4/2026")).toBeNull();
    });

    it("reads month names, the words of long dates, CJK marks and other digits", () => {
        const cases: [ string, string, string ][] = [
            [ "en", "Dec 17, 2026", "2026-12-17" ],
            [ "en", "Dec. 17, 2026", "2026-12-17" ],
            [ "en", "17 December 2026", "2026-12-17" ],
            [ "en", "2026-12-17", "2026-12-17" ],
            [ "de", "17. Dezember 2026", "2026-12-17" ],
            [ "de", "17 dec 2026", "2026-12-17" ],
            [ "fr", "17 déc 2026", "2026-12-17" ],
            [ "pl", "17 grudnia 2026", "2026-12-17" ],
            [ "pl", "17 stycznia 2026", "2026-01-17" ],
            [ "pl", "17 grudzień 2026", "2026-12-17" ],
            [ "cs", "17. prosince 2026", "2026-12-17" ],
            [ "ru", "17 декабря 2026 г.", "2026-12-17" ],
            [ "uk", "17 грудня 2026 р.", "2026-12-17" ],
            [ "ga", "17 Meán Fómhair 2026", "2026-09-17" ],
            [ "es", "17 de diciembre de 2026", "2026-12-17" ],
            [ "pt", "17 de dezembro de 2026", "2026-12-17" ],
            [ "vi", "17 tháng 1, 2026", "2026-01-17" ],
            [ "vi", "17 thg 12, 2026", "2026-12-17" ],
            [ "ja", "2026年12月17日", "2026-12-17" ],
            [ "ja", "２０２６／１２／１７", "2026-12-17" ],
            [ "ko", "2026년 12월 17일", "2026-12-17" ],
            [ "fa", "۲۰۲۶/۱۲/۱۷", "2026-12-17" ],
            [ "ar", "١٧/١٢/٢٠٢٦", "2026-12-17" ]
        ];
        for (const [ id, text, expected ] of cases) {
            expect(read(id, text), `${id}: ${text}`).toEqual(date(expected));
        }
        // The second run of ten digits in a block of twenty, which NFKC keeps.
        const pwoKaren = "12/17/2026".replace(/\d/g,
            (digit) => String.fromCodePoint(0x116DA + Number(digit)));
        expect(read("en", pwoKaren)).toEqual(date("2026-12-17"));
    });

    it("rejects a date without a year, and tells a year of two digits apart", () => {
        for (const [ id, text ] of [ [ "en", "12/17" ], [ "en", "01/05" ], [ "de", "17.12." ],
            [ "de", "17.12" ], [ "da", "17.12" ], [ "en", "Dec 17" ] ]) {
            expect(read(id, text), `${id}: ${text}`).toBeNull();
        }
        for (const [ id, text ] of [ [ "en", "12/17/26" ], [ "en", "12/17/60" ],
            [ "de", "17.12.26" ], [ "ko", "26. 12. 17." ] ]) {
            expect(read(id, text), `${id}: ${text}`).toEqual({ problem: "two-digit-year" });
        }
    });

    it("rejects what is not a date", () => {
        const texts = [
            "2/29", "02/30/2026", "2/29/2025", "13/13/2026", "20261217", "12/2026", "17 Dec 26",
            "12/17/0999", "12//26", "12/17//2026", "12,,26", "12/,26", "Dec # 17 2026",
            "12/17/02026", "1/2/3", "Dec Jan 2026", "2026/17/12/1", "17 2026 12", "2026/012/05",
            "12,,17,2026", "12/,17/2026",
            "12/17/2026 2:30 PM", "\u{E000} 17 2026", "", "   "
        ];
        for (const text of texts) expect(read("en", text), text).toBeNull();
        expect(read("en", "2/29/2024")).toEqual(date("2024-02-29"));
    });

    it("reads a time in the forms of the locale and on the 24-hour clock", () => {
        const cases: [ string, string, string ][] = [
            [ "en", "12/17/2026 2:30 PM", "2026-12-17T14:30" ],
            [ "en", "12/17/2026, 2:30pm", "2026-12-17T14:30" ],
            [ "en", "12/17/2026 14:30", "2026-12-17T14:30" ],
            [ "en", "12/17/2026 2:30", "2026-12-17T02:30" ],
            [ "en", "12/17/2026 12:30", "2026-12-17T12:30" ],
            [ "en", "2:30 PM 12/17/2026", "2026-12-17T14:30" ],
            [ "en", "2026-12-17T14:30", "2026-12-17T14:30" ],
            [ "en", "12/17/2026 0:30", "2026-12-17T00:30" ],
            [ "en", "2026-12-17T02:30", "2026-12-17T02:30" ],
            [ "en", "12/17/2026 2 PM", "2026-12-17T14:00" ],
            [ "en", "12/17/2026 12:30 a.m.", "2026-12-17T00:30" ],
            [ "de", "17.12.2026, 14:05", "2026-12-17T14:05" ],
            [ "de", "17.12.2026 2:30", "2026-12-17T02:30" ],
            [ "es", "17/12/2026 2:30 p. m.", "2026-12-17T14:30" ],
            [ "es", "17/12/2026 2:30 pm", "2026-12-17T14:30" ],
            [ "da", "17.12.2026 14.05", "2026-12-17T14:05" ],
            [ "da", "17.12.2026 14:05", "2026-12-17T14:05" ],
            // The end where the locale writes the time wins over 01:12 on January 5.
            [ "da", "1.12 2026 1.05", "2026-12-01T01:05" ],
            [ "vi", "14:05 17/12/2026", "2026-12-17T14:05" ],
            [ "ko", "2026. 12. 17. 오후 2:05", "2026-12-17T14:05" ],
            [ "ko", "2026. 12. 17. 2:05", "2026-12-17T02:05" ],
            [ "tw", "2026/12/17 下午2:05", "2026-12-17T14:05" ],
            [ "tw", "2026/12/17下午2:05", "2026-12-17T14:05" ]
        ];
        for (const [ id, text, expected ] of cases) {
            const [ expectedDate, expectedTime ] = expected.split("T");
            expect(read(id, text, true), `${id}: ${text}`)
                .toEqual({ date: expectedDate, time: expectedTime });
        }
        expect(read("en", "12/17/2026", true)).toEqual(date("2026-12-17"));
        for (const text of [ "12/17/2026 14:30 PM", "12/17/2026 25:00", "2026-12T17",
            "12/17/2026 14:30:15", "2026-12-17T14:30Z", "12/17/2026 2:30 PM PM",
            "12/17/2026 2:60 PM", "12/17 2:30", "12/17/2026 2:30 5", "PM 12/17/2026 2:30",
            "12/17 2:30 PM 2026", "12/17/2026 2:30 \u{E002}", "14:30 12/17/2026 14:30" ]) {
            expect(read("en", text, true), text).toBeNull();
        }
        expect(read("da", "17.12 14.05", true)).toBeNull();
        expect(read("da", "17.12.2026 14", true)).toBeNull();
    });

    it("leaves out a month name that names two months", () => {
        const format = createDateTextFormat({
            dateParts: parts("day", "/", "month", "/", "year"),
            dateTimeParts: parts("day", "/", "month", "/", "year", " ", "hour", ":", "minute"),
            dayPeriodNames: [ "AM", "PM" ],
            monthNames: [ [ "Jan", "Mar" ], [], [ "Mar" ], [], [], [], [], [], [], [], [], [] ],
            dateWords: []
        });
        expect(parseDateText("17 jan 2026", format)).toEqual(date("2026-01-17"));
        expect(parseDateText("17 mar 2026", format)).toBeNull();
    });

    it("reads AM and PM by every name, before and after the time, joined or apart", () => {
        const failures: string[] = [];
        for (const id of LOCALE_IDS) {
            setLocale(id);
            const day = formatDateText("2026-12-17");
            for (const [ name, period ] of getDateTextFormat().dayPeriods) {
                for (const space of [ "", " ", "\u{A0}", "\u{202F}" ]) {
                    const spelled = name.replace(/ /g, space || " ");
                    for (const hour of [ 1, 2, 12 ]) {
                        const expected = `${String(hour % 12 + 12 * period).padStart(2, "0")}:30`;
                        for (const time of [ `${hour}:30${space}${spelled}`,
                            `${spelled}${space}${hour}:30` ]) {
                            const reading = read(id, `${day} ${time}`, true);
                            if (!isReading(reading, "2026-12-17", expected)) {
                                failures.push(`${id}: ${day} ${time}`);
                            }
                        }
                    }
                }
            }
        }
        expect(failures).toEqual([]);
    });
});

describe("parseTimeText", () => {
    it("reads back every time of the day that a time field writes, in every locale", () => {
        const failures: string[] = [];
        for (const id of LOCALE_IDS) {
            setLocale(id);
            const format = getDateTextFormat();
            for (let minutes = 0; minutes < 24 * 60; minutes++) {
                const text = formatTimeText(formatTime(minutes));
                if (parseTimeText(text, format) !== formatTime(minutes)) {
                    failures.push(`${id}: ${text}`);
                }
            }
        }
        expect(failures).toEqual([]);
    });

    it("reads AM and PM before or after the time, and a time without them on 24 hours", () => {
        const cases: [ string, string, string ][] = [
            [ "en", "01:32 AM", "01:32" ],
            [ "en", "1:32am", "01:32" ],
            [ "en", "17:50", "17:50" ],
            [ "en", "5:50 PM", "17:50" ],
            [ "en", "PM 5:50", "17:50" ],
            [ "en", "5 pm", "17:00" ],
            [ "en", "12 AM", "00:00" ],
            [ "en", "12:30 a.m.", "00:30" ],
            [ "en", "2:30", "02:30" ],
            [ "en", " 0:05 ", "00:05" ],
            [ "de", "17:50", "17:50" ],
            [ "de", "5:50 PM", "17:50" ],
            [ "da", "14.05", "14:05" ],
            [ "da", "14:05", "14:05" ],
            [ "es", "2:30 p. m.", "14:30" ],
            [ "ko", "오후 2:05", "14:05" ],
            [ "tw", "下午2:05", "14:05" ],
            [ "fa", "۱۴:۰۵", "14:05" ],
            [ "ar", "\u{200F}٢:٠٥ م", "14:05" ]
        ];
        for (const [ id, text, expected ] of cases) {
            setLocale(id);
            expect(parseTimeText(text, getDateTextFormat()), `${id}: ${text}`).toBe(expected);
        }
    });

    it("rejects what is not a time", () => {
        setLocale("en");
        const texts = [
            "", "   ", "14", "1432", "24:00", "2:60", "2:3", "14:30 PM", "0 AM", "13 PM",
            "2:30 PM PM", "PM", "AM PM", "2:30 5", "14:30:15", "14.05", "12/17/2026 14:30",
            "\u{E001} 2:30", "2:30 \u{E002}"
        ];
        for (const text of texts) {
            expect(parseTimeText(text, getDateTextFormat()), text).toBeNull();
        }
    });
});

describe("time values", () => {
    it("reads the time of a value, dropping seconds", () => {
        expect(readTimeValue("14:30")).toBe("14:30");
        expect(readTimeValue("14:30:15")).toBe("14:30");
        expect(readTimeValue("14:30:15.123")).toBe("14:30");
        for (const value of [ "24:00", "14:60", "2:30", "14:30Z", "14:30+02:00",
            "2026-12-17T14:30", "", null, undefined ]) {
            expect(readTimeValue(value), String(value)).toBeUndefined();
        }
    });

    it("fills in the whole day for a limit that is missing or not a time", () => {
        expect(getTimeValueLimits()).toEqual({ min: 0, max: 1439 });
        expect(getTimeValueLimits("09:30", "17:00:59")).toEqual({ min: 570, max: 1020 });
        expect(getTimeValueLimits("24:00", "noon")).toEqual({ min: 0, max: 1439 });
    });
});

describe("date values", () => {
    it("splits and joins values, dropping seconds", () => {
        expect(splitDateValue("2026-12-17")).toEqual({ date: "2026-12-17", time: undefined });
        expect(splitDateValue("2026-12-17T14:30")).toEqual({ date: "2026-12-17", time: "14:30" });
        expect(splitDateValue("2026-12-17T14:30:15"))
            .toEqual({ date: "2026-12-17", time: "14:30" });
        expect(splitDateValue("2026-12-17T14:30:15.123"))
            .toEqual({ date: "2026-12-17", time: "14:30" });
        for (const value of [ "2026-12-17Z", "2026-12-17T14:30+2", "2026-02-30T14:30Z", "2026-02-30",
            "2026-12-17T24:00", "0999-12-31", "17.12.2026", "", null, undefined ]) {
            expect(splitDateValue(value), String(value))
                .toEqual({ date: undefined, time: undefined });
        }
        expect(joinDateValue({ date: "2026-12-17", time: "14:30" })).toBe("2026-12-17T14:30");
        expect(joinDateValue({ date: "2026-12-17", time: undefined })).toBe("2026-12-17");
        expect(joinDateValue({ date: undefined, time: "14:30" })).toBeUndefined();
    });

    it("gives a time without a date today, and keeps the date of any other", () => {
        vi.useFakeTimers({ toFake: [ "Date" ], now: new Date(2026, 11, 17, 23, 59) });
        onTestFinished(() => { vi.useRealTimers(); });
        expect(withTime({}, "14:30")).toEqual({ date: "2026-12-17", time: "14:30" });
        expect(withTime({ date: undefined, time: "09:00" }, undefined))
            .toEqual({ date: undefined, time: undefined });
        for (const time of [ "14:30", undefined ]) {
            expect(withTime({ date: "2026-12-20", time: "09:00" }, time))
                .toEqual({ date: "2026-12-20", time });
        }
    });

    it("reads a value with an offset in the local zone", () => {
        withTimeZone("Europe/Bucharest", () => {
            expect(splitDateValue("2026-12-17T14:30:15Z")).toEqual({ date: "2026-12-17", time: "16:30" });
            expect(splitDateValue("2026-12-17T14:30+02:00")).toEqual({ date: "2026-12-17", time: "14:30" });
            expect(splitDateValue("2026-12-17T18:30-0500")).toEqual({ date: "2026-12-18", time: "01:30" });
        });
    });

    it("gives the moment of a value, in the local zone without an offset", () => {
        withTimeZone("Europe/Bucharest", () => {
            expect(getDateValueTimestamp("2026-12-17T14:30:15-05:00")).toBe(Date.UTC(2026, 11, 17, 19, 30, 15));
            expect(getDateValueTimestamp("2026-12-17T14:30:15-0500")).toBe(Date.UTC(2026, 11, 17, 19, 30, 15));
            expect(getDateValueTimestamp("2026-12-17T14:30")).toBe(Date.UTC(2026, 11, 17, 12, 30));
            expect(getDateValueTimestamp("2026-12-17")).toBe(Date.UTC(2026, 11, 16, 22));
        });
        for (const value of [ "2026-02-30T10:00Z", "2026-12-17T10:00:75", "lately", "", null, undefined ]) {
            expect(getDateValueTimestamp(value), String(value)).toBeUndefined();
        }
    });

    it("fills in the default limits for a limit that is missing or not a value", () => {
        expect(getDateValueLimits()).toEqual({ min: "1000-01-01", max: "9999-12-31" });
        expect(getDateValueLimits("0999-12-31", "2026-13-01"))
            .toEqual({ min: "1000-01-01", max: "9999-12-31" });
        expect(getDateValueLimits("2026-12-01", "2026-12-31T18:00:00"))
            .toEqual({ min: "2026-12-01", max: "2026-12-31T18:00" });
    });

    it("narrows limits by the other end of a range, which takes in its whole day", () => {
        const limits = { min: "2026-12-17T14:30", max: "2026-12-31" };
        expect(narrowLimits(limits, {})).toEqual(limits);
        expect(narrowLimits(limits, { min: "2026-12-17" })).toEqual(limits);
        expect(narrowLimits(limits, { min: "2026-12-17T16:00" }))
            .toEqual({ min: "2026-12-17T16:00", max: "2026-12-31" });
        expect(narrowLimits(limits, { min: "2026-12-18", max: "2026-12-31T18:00" }))
            .toEqual({ min: "2026-12-18", max: "2026-12-31T18:00" });
        expect(narrowLimits(limits, { max: "2027-01-05", min: "not a value" })).toEqual(limits);
    });

    it("applies a limit with a time only to a value with a time", () => {
        const limits = { min: "2026-12-17T14:30", max: "2026-12-31T18:00" };
        expect(getLimitProblem("2026-12-16", undefined, limits)).toBe("before_min");
        expect(getLimitProblem("2026-12-17", undefined, limits)).toBeUndefined();
        expect(getLimitProblem("2026-12-17", "14:29", limits)).toBe("before_min");
        expect(getLimitProblem("2026-12-17", "14:30", limits)).toBeUndefined();
        expect(getLimitProblem("2026-12-31", "18:00", limits)).toBeUndefined();
        expect(getLimitProblem("2026-12-31", "18:01", limits)).toBe("after_max");
        expect(getLimitProblem("2026-12-31", undefined, limits)).toBeUndefined();
        expect(getLimitProblem("2027-01-01", undefined, limits)).toBe("after_max");

        const days = { min: "2026-12-17", max: "2026-12-31" };
        expect(getLimitProblem("2026-12-17", "00:00", days)).toBeUndefined();
        expect(getLimitProblem("2026-12-31", "23:59", days)).toBeUndefined();
    });

    it("gives the times that the limits allow on a day, and moves a time into them", () => {
        const from = { min: "2026-12-17T14:30", max: "9999-12-31" };
        expect(getTimeLimitsOfDay("2026-12-16", from)).toBeNull();
        expect(getTimeLimitsOfDay("2026-12-17", from)).toEqual({ min: 870, max: 1439 });
        expect(getTimeLimitsOfDay("2026-12-18", from)).toEqual({ min: 0, max: 1439 });

        const until = { min: "1000-01-01", max: "2026-12-31T18:00" };
        expect(getTimeLimitsOfDay("2026-12-31", until)).toEqual({ min: 0, max: 1080 });
        expect(getTimeLimitsOfDay("2027-01-01", until)).toBeNull();

        const oneDay = { min: "2026-12-17T09:00", max: "2026-12-17T17:00" };
        expect(getTimeLimitsOfDay("2026-12-17", oneDay)).toEqual({ min: 540, max: 1020 });
        const oneMinute = { min: "2026-12-17T00:00", max: "2026-12-17T00:00" };
        expect(getTimeLimitsOfDay("2026-12-17", oneMinute)).toEqual({ min: 0, max: 0 });
        const wholeDay = { min: "2026-12-17", max: "2026-12-17" };
        expect(getTimeLimitsOfDay("2026-12-17", wholeDay)).toEqual({ min: 0, max: 1439 });
        const reversed = { min: "2026-12-17T18:00", max: "2026-12-17T09:00" };
        expect(getTimeLimitsOfDay("2026-12-17", reversed)).toBeNull();

        expect(limitTime("2026-12-17", "09:00", from)).toBe("14:30");
        expect(limitTime("2026-12-17", "15:00", from)).toBe("15:00");
        expect(limitTime("2026-12-18", "09:00", from)).toBe("09:00");
        expect(limitTime("2026-12-31", "23:00", until)).toBe("18:00");
        expect(limitTime("2026-12-16", "09:00", from)).toBe("09:00");
    });
});

/**
 * Formats every day of `years` in every locale and reads it back, and with each of `TIMES` the
 * days that `isTimed` accepts. Returns the texts that did not read back.
 */
function roundTrip(years: number[], isTimed: (day: string) => boolean) {
    const failures: string[] = [];
    for (const id of LOCALE_IDS) {
        setLocale(id);
        const format = getDateTextFormat();
        for (const year of years) {
            for (let time = Date.UTC(year, 0, 1); new Date(time).getUTCFullYear() === year;
                time += 86400000) {
                const day = new Date(time).toISOString().slice(0, 10);
                const text = formatDateText(day);
                if (!isReading(parseDateText(text, format), day)) failures.push(`${id}: ${text}`);
                if (!isTimed(day)) continue;
                for (const timeOfDay of TIMES) {
                    const timed = formatDateText(day, timeOfDay);
                    const reading = parseDateText(timed, format, { hasTime: true });
                    if (!isReading(reading, day, timeOfDay)) failures.push(`${id}: ${timed}`);
                }
            }
        }
    }
    return failures;
}

function read(id: string, text: string, hasTime = false) {
    setLocale(id);
    return parseDateText(text, getDateTextFormat(), { hasTime });
}

function date(value: string) {
    return { date: value, time: undefined };
}

/** The parts of a format: the type of each part, or the text of a literal. */
function parts(...types: string[]): Intl.DateTimeFormatPart[] {
    const isPart = (type: string) => /^[a-z]+$/i.test(type);
    return types.map((type) => isPart(type)
        ? { type: type as Intl.DateTimeFormatPartTypes, value: "1" }
        : { type: "literal", value: type });
}

function isReading(result: ReturnType<typeof parseDateText>, day: string, time?: string) {
    return !!result && !("problem" in result) && result.date === day && result.time === time;
}

function setLocale(id: string) {
    options.set("formattingLocale", id);
    options.set("locale", "en");
}

/** A formatter on the Gregorian calendar in UTC, with the fallback that the app uses. */
function createFormatter(id: string, formatOptions: Intl.DateTimeFormatOptions) {
    const gregorian = { ...formatOptions, calendar: "gregory", timeZone: "UTC" };
    try {
        return new Intl.DateTimeFormat(normalizeLocale(id), gregorian);
    } catch {
        return new Intl.DateTimeFormat(undefined, gregorian);
    }
}
