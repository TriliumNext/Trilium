import { describe, expect, it, vi } from "vitest";

// i18next is not initialised here, so have t() echo the key and the interpolated count. That lets the
// tests assert exactly which unit was chosen and what count was computed — the real logic — while
// leaving the plural rendering itself to i18next.
// `getLocaleById` is the real lookup rather than a stub — it is a find over the shared catalog, so
// mocking it would only risk disagreeing with the locales the assertions name.
vi.mock("../services/i18n", async () => {
    const { LOCALES } = await import("@triliumnext/commons");
    return {
        t: (key: string, opts?: { count?: number }) =>
            (opts?.count === undefined ? key : `${key}|${opts.count}`),
        getLocaleById: (id: string | null | undefined) => LOCALES.find((l) => l.id === id) ?? null
    };
});

import { LOCALES } from "@triliumnext/commons/src/lib/i18n.js";

import options from "../services/options";
import { withTimeZone } from "../test/time_zone";
import { getDateTextFormat } from "./date_text";
import {
    formatDateNumeric, formatDateText, formatDateTime, formatDateWithWeekday, formatDayName,
    formatDuration,
    formatMonthName, formatShortDate, formatTimeText, formatWeekdayName, formatYearName,
    getDatePlaceholder, getDayPeriodNames, getMeasurementSystem, getTimePlaceholder,
    isContentRightToLeft, isTwelveHourClock, resolveContentLanguage
} from "./formatters";

describe("formatters", () => {
    it("tolerates incorrect locale", () => {
        options.set("formattingLocale", "cn_TW");

        expect(formatDateTime(new Date())).toBeTruthy();
        expect(formatDateTime(new Date(), "full", "none")).toBeTruthy();
        expect(formatDateTime(new Date(), "none", "full")).toBeTruthy();
    });

    it("falls back to the default locale when the configured locale is invalid", () => {
        // A syntactically invalid locale makes Intl throw, exercising the
        // catch fallback in each of the three formatting branches.
        options.set("formattingLocale", "!!!invalid!!!");

        expect(formatDateTime(new Date())).toBeTruthy();
        expect(formatDateTime(new Date(), "full", "none")).toBeTruthy();
        expect(formatDateTime(new Date(), "none", "full")).toBeTruthy();
    });

    it("returns an empty string for falsy dates", () => {
        expect(formatDateTime(null)).toBe("");
        expect(formatDateTime(undefined)).toBe("");
        // 0 and "" are also falsy and short-circuit before parsing.
        expect(formatDateTime(0)).toBe("");
        expect(formatDateTime("")).toBe("");
    });

    it("parses string and number dates with a valid locale", () => {
        options.set("formattingLocale", "en-US");

        // Valid locale exercises the non-catch (success) Intl paths.
        expect(formatDateTime("2024-01-15T13:30:00Z")).toBeTruthy();
        expect(formatDateTime(Date.UTC(2024, 0, 15))).toBeTruthy();
        // Date-only and time-only success branches.
        expect(formatDateTime(new Date(), "full", "none")).toBeTruthy();
        expect(formatDateTime(new Date(), "none", "full")).toBeTruthy();
    });

    it("renders a date-only string as the same calendar day in any timezone", () => {
        // Regression for #8497: a "YYYY-MM-DD" string was parsed as UTC midnight by the
        // Date constructor, which rolls back to the previous day for negative UTC
        // offsets (e.g. the Recent Changes date headers showed yesterday for a UTC-8
        // user). It must be treated as a local calendar date instead.
        options.set("formattingLocale", "en-US");

        // The date header itself must match the local calendar day, not a UTC shift.
        expect(formatDateTime("2026-01-25", "full", "none")).toBe(new Date(2026, 0, 25).toLocaleDateString("en-US", { dateStyle: "full" }));

        // Timezone-independent guard: a correctly parsed date-only string is *local*
        // midnight in any timezone, so its time renders as 00:00. The buggy UTC parse
        // produced a non-midnight local time in every zone east/west of UTC.
        expect(formatDateTime("2026-01-25", "none", "short")).toBe("12:00 AM");
    });

    it("falls back to the locale option then navigator.language", () => {
        // Empty formattingLocale forces the `|| options.get("locale")` branch.
        options.set("formattingLocale", "");
        options.set("locale", "en-GB");
        expect(formatDateTime(new Date())).toBeTruthy();

        // Both empty forces the `|| navigator.language` branch.
        options.set("locale", "");
        expect(formatDateTime(new Date())).toBeTruthy();
    });

    it("throws a TypeError for an unsupported date type", () => {
        // Truthy but neither string/number nor Date instance.
        expect(() => formatDateTime({ not: "a date" } as unknown as Date)).toThrow(TypeError);
    });

    it("throws on the incorrect state when both styles are none", () => {
        // With both dateStyle and timeStyle "none", every formatting branch is
        // skipped and execution reaches the final guard.
        expect(() => formatDateTime(new Date(), "none", "none")).toThrow("Incorrect state.");
    });

    it("follows a locale change rather than reusing the formatter memoized for the previous one", () => {
        // Formatters are cached to keep collection views from rebuilding one per row. The cache is
        // keyed on locale as well as style precisely so this keeps working: keyed on style alone, it
        // would go on rendering the first locale's pattern after the setting changed.
        const date = new Date(Date.UTC(2026, 0, 25, 13, 30));

        options.set("formattingLocale", "en-US");
        const american = formatDateTime(date, "short", "none");

        options.set("formattingLocale", "de");
        const german = formatDateTime(date, "short", "none");

        // Compared against a formatter built on the spot, so the assertion tracks whatever patterns
        // the environment's ICU actually carries.
        expect(american).toBe(new Intl.DateTimeFormat("en-US", { dateStyle: "short" }).format(date));
        expect(german).toBe(new Intl.DateTimeFormat("de", { dateStyle: "short" }).format(date));
        expect(german).not.toBe(american);

        // Back again: the first entry has to still be right, not overwritten by the second locale.
        options.set("formattingLocale", "en-US");
        expect(formatDateTime(date, "short", "none")).toBe(american);
    });

    describe("formatDateNumeric", () => {
        // Every locale the user can actually pick as a formatting locale, which is the set that
        // declares an electronLocale (see the options page).
        const FORMATTING_LOCALES = LOCALES.filter((locale) => locale.electronLocale);

        it("renders an all-numeric, four-digit-year date in every selectable formatting locale", () => {
            expect(FORMATTING_LOCALES.length).toBeGreaterThan(0);

            for (const locale of FORMATTING_LOCALES) {
                options.set("formattingLocale", locale.id);
                const formatted = formatDateNumeric("2026-01-31");

                // The two things a dateStyle preset could not guarantee across locales: "short"
                // yields a two-digit year in some ("31.01.26" in German), and "medium" spells the
                // month out in others ("Jan 31, 2026" in US English).
                expect(toLatinDigits(formatted), locale.id).toContain("2026");
                expect(formatted, locale.id).not.toMatch(/\p{L}/u);
            }
        });

        it("renders Persian on the Gregorian calendar, in Persian digits", () => {
            // CLDR defaults Persian to the Solar Hijri calendar, where this date is 1404/11/11.
            options.set("formattingLocale", "fa");

            expect(formatDateNumeric("2026-01-31")).toBe("۲۰۲۶/۰۱/۳۱");
            expect(toLatinDigits(formatDateTime("2026-01-31", "long", "none"))).toContain("2026");
        });

        it("formats the reported German case as DD.MM.YYYY", () => {
            options.set("formattingLocale", "de");

            expect(formatDateNumeric("2026-01-31")).toBe("31.01.2026");
            expect(formatDateNumeric("2026-01-31T14:05", true)).toBe("31.01.2026, 14:05");
        });

        it("pads a single-digit hour in 24-hour locales but not in 12-hour ones", () => {
            // A fixed hour option gets one of these wrong: "numeric" renders German as "2:05",
            // "2-digit" renders US English as "02:05 AM".
            options.set("formattingLocale", "de");
            expect(formatDateNumeric("2026-01-31T02:05", true)).toBe("31.01.2026, 02:05");
            expect(formatDateNumeric("2026-01-31T14:05", true)).toBe("31.01.2026, 14:05");

            options.set("formattingLocale", "ja");
            expect(formatDateNumeric("2026-01-31T02:05", true)).toBe("2026/01/31 02:05");

            options.set("formattingLocale", "en");
            // Normalized because ICU 72+ separates the day period with U+202F rather than a space.
            expect(formatDateNumeric("2026-01-31T02:05", true).replace(/\s/g, " ")).toBe("01/31/2026, 2:05 AM");
            expect(formatDateNumeric("2026-01-31T14:05", true).replace(/\s/g, " ")).toBe("01/31/2026, 2:05 PM");
        });

        it("falls back to the default locale when the configured one is unusable", () => {
            // The dev-only "en_rtl" normalizes to "en-rtl", which Intl rejects outright.
            options.set("formattingLocale", "en_rtl");

            expect(formatDateNumeric("2026-01-31")).toContain("2026");
        });

        it("returns an empty string for falsy dates", () => {
            expect(formatDateNumeric(null)).toBe("");
            expect(formatDateNumeric(undefined)).toBe("");
            expect(formatDateNumeric("")).toBe("");
        });
    });

    describe("date fields", () => {
        it("reads the order and the time separator of the formatting locale", () => {
            const cases: [ string, string, boolean, string ][] = [
                [ "en", "month day year", false, ":" ],
                [ "de", "day month year", false, ":" ],
                [ "cs", "day month year", false, ":" ],
                [ "ko", "year month day", false, ":" ],
                [ "fa", "year month day", false, ":" ],
                [ "da", "day month year", false, "." ],
                [ "vi", "day month year", true, ":" ],
                [ "tw", "year month day", false, ":" ]
            ];
            for (const [ locale, order, isTimeFirst, timeSeparator ] of cases) {
                options.set("formattingLocale", locale);
                const format = getDateTextFormat();
                expect({
                    order: format.order.join(" "),
                    isTimeFirst: format.isTimeFirst,
                    timeSeparator: format.timeSeparator
                }, locale).toEqual({ order, isTimeFirst, timeSeparator });
            }
        });

        it("formats on the Gregorian calendar, also when the locale falls back", () => {
            options.set("formattingLocale", "th-TH");
            expect(formatDateText("2026-12-17")).toBe("17/12/2026");

            const constructor = vi.spyOn(Intl, "DateTimeFormat");
            try {
                options.set("formattingLocale", "en_rtl");
                formatDateText("2026-12-17", "14:30");
                expect(constructor).toHaveBeenCalledWith(
                    undefined, expect.objectContaining({ calendar: "gregory", timeZone: "UTC" }));
            } finally {
                constructor.mockRestore();
            }
        });

        it("builds the placeholder from the parts of the formatting locale", () => {
            const cases: [ string, string, string ][] = [
                [ "en", "MM/DD/YYYY", "MM/DD/YYYY, HH:mm AM/PM" ],
                [ "de", "DD.MM.YYYY", "DD.MM.YYYY, HH:mm" ],
                [ "ko", "YYYY. MM. DD.", "YYYY. MM. DD. AM/PM HH:mm" ],
                [ "vi", "DD/MM/YYYY", "HH:mm DD/MM/YYYY" ]
            ];
            for (const [ locale, date, dateTime ] of cases) {
                options.set("formattingLocale", locale);
                expect(toLetters(getDatePlaceholder()), locale).toBe(date);
                expect(toLetters(getDatePlaceholder(true)), locale).toBe(dateTime);
            }
        });

        it("writes a time alone as the date writes it, with the placeholder of that time", () => {
            const cases: [ string, string, string ][] = [
                [ "en", "2:05 AM", "HH:mm AM/PM" ],
                [ "de", "02:05", "HH:mm" ],
                [ "da", "02.05", "HH.mm" ],
                [ "ko", "오전 2:05", "AM/PM HH:mm" ]
            ];
            for (const [ locale, text, placeholder ] of cases) {
                options.set("formattingLocale", locale);
                const time = formatTimeText("02:05");
                expect(time.replace(/\s/g, " "), locale).toBe(text);
                expect(formatDateText("2026-12-17", "02:05"), locale).toContain(time);
                expect(toLetters(getTimePlaceholder()), locale).toBe(placeholder);
            }
        });

        it("formats the full name of a day, also of a day that a zone skips", () => {
            withTimeZone("Pacific/Apia", () => {
                options.set("formattingLocale", "en");
                expect(formatDayName("2011-12-30")).toBe("Friday, December 30, 2011");
            });
        });

        it("formats the short weekday and the short date of a day, also in a zone that skips it", () => {
            withTimeZone("Pacific/Apia", () => {
                options.set("formattingLocale", "en");
                expect(formatWeekdayName("2011-12-30")).toBe("Fri");
                expect(formatShortDate("2011-12-30")).toBe("Dec 30");
                expect(formatShortDate("2011-12-30", true)).toBe("Dec 30, 2011");
                expect(formatShortDate("2011-12-30T14:05").replaceAll(/\s/gu, " "))
                    .toBe("Dec 30, 02:05 PM");
                expect(formatShortDate("2011-12-30T14:05", true).replaceAll(/\s/gu, " "))
                    .toBe("Dec 30, 2011, 02:05 PM");

                options.set("formattingLocale", "de");
                expect(formatWeekdayName("2011-12-30")).toBe("Fr");
                expect(formatShortDate("2011-12-30")).toBe("30. Dez.");
                expect(formatShortDate("2011-12-30T09:05", true)).toBe("30. Dez. 2011, 09:05");
            });
        });

        it("writes a date with its weekday, a time that it has and the year of another year, "
            + "whatever the zone of the machine", () => {
            const today = "2026-12-01";
            const dates = [ "2026-12-03", "2026-12-03T09:00", "2027-01-04", "2027-01-04T21:30",
                // Bucharest skips this hour.
                "2026-03-29T03:30" ];
            const write = (locale: string) => {
                options.set("formattingLocale", locale);
                return dates.map((date) =>
                    formatDateWithWeekday(date, today).replaceAll(/\s/gu, " "));
            };
            for (const zone of [ "Europe/Bucharest", "Pacific/Honolulu", "UTC" ]) {
                withTimeZone(zone, () => {
                    expect(write("en"), zone).toEqual([ "Thu, Dec 3", "Thu, Dec 3, 9:00 AM",
                        "Mon, Jan 4, 2027", "Mon, Jan 4, 2027, 9:30 PM", "Sun, Mar 29, 3:30 AM" ]);
                    expect(write("de"), zone).toEqual([ "Do., 3. Dez.", "Do., 3. Dez., 09:00",
                        "Mo., 4. Jan. 2027", "Mo., 4. Jan. 2027, 21:30", "So., 29. März, 03:30" ]);
                });
            }
        });

        it("names a month with its year, and a year, also in a zone behind UTC", () => {
            const cases: [ string, string, string ][] = [
                [ "en", "December 2026", "2026" ],
                [ "de", "Dezember 2026", "2026" ],
                [ "ja", "2026年12月", "2026年" ],
                [ "fa", "دسامبر ۲۰۲۶", "۲۰۲۶" ]
            ];
            withTimeZone("America/New_York", () => {
                for (const [ locale, month, year ] of cases) {
                    options.set("formattingLocale", locale);
                    expect(formatMonthName("2026-12"), locale).toBe(month);
                    expect(formatYearName("2026"), locale).toBe(year);
                }
            });
        });

        it("formats an instant in a given zone, also at a time the browser's clock skips", () => {
            options.set("formattingLocale", "en-US");
            const instant = Date.UTC(2027, 2, 28, 3, 30);
            const plain = (text: string) => text.replace(/\s/g, " ");
            withTimeZone("Europe/Bucharest", () => {
                expect(new Date(2027, 2, 28, 3, 30).getHours()).toBe(4);
                const utc = { timeZone: "UTC" };
                expect(plain(formatDateTime(instant, "medium", "short", utc)))
                    .toBe("Mar 28, 2027, 3:30 AM");
                expect(formatDateTime(instant, "medium", "none", utc)).toBe("Mar 28, 2027");
                // 00:30 on 28 March in Bucharest.
                expect(formatDateTime(Date.UTC(2027, 2, 27, 22, 30), "medium", "none", utc))
                    .toBe("Mar 27, 2027");
                expect(plain(formatDateTime(instant, "none", "short", utc))).toBe("3:30 AM");
                expect(plain(formatDateNumeric(instant, true, utc))).toBe("03/28/2027, 3:30 AM");
                expect(formatDateNumeric(instant, false, utc)).toBe("03/28/2027");

                const tokyo = { timeZone: "Asia/Tokyo" };
                expect(plain(formatDateTime(instant, "none", "short", tokyo))).toBe("12:30 PM");
                expect(plain(formatDateNumeric(instant, true, tokyo)))
                    .toBe("03/28/2027, 12:30 PM");
            });
        });

        it("formats a time that a clock change skips as it is, unlike a local date", () => {
            options.set("formattingLocale", "de");
            withTimeZone("Europe/Bucharest", () => {
                expect(formatDateText("2026-03-29", "03:30")).toBe("29.03.2026, 03:30");
                expect(new Date(2026, 2, 29, 3, 30).getHours()).toBe(4);
            });
            withTimeZone("Pacific/Apia", () => {
                expect(formatDateText("2011-12-30")).toBe("30.12.2011");
            });
        });
    });

    it("reads the clock and the names of AM and PM from the formatting locale", () => {
        options.set("formattingLocale", "en-US");
        expect(isTwelveHourClock()).toBe(true);
        expect(getDayPeriodNames()).toEqual([ "AM", "PM" ]);

        // A 24-hour locale still names the halves of the day, for a 12-hour clock asked for.
        options.set("formattingLocale", "de");
        expect(isTwelveHourClock()).toBe(false);
        expect(getDayPeriodNames()).toEqual([ "AM", "PM" ]);

        options.set("formattingLocale", "ko");
        expect(isTwelveHourClock()).toBe(true);
        expect(getDayPeriodNames()).toEqual([ "오전", "오후" ]);
    });

    describe("getMeasurementSystem", () => {
        it("picks miles only for the regions that state road distances in them", () => {
            // Trilium lists plain "en" as "English (United States)", so maximizing it yields US;
            // "en-GB" is a separate, equally imperial entry.
            for (const locale of [ "en", "en-GB", "en_US" ]) {
                options.set("formattingLocale", locale);
                expect(getMeasurementSystem(), locale).toBe("imperial");
            }

            // Including the region-less and the underscore/alias forms the options page offers.
            for (const locale of [ "de", "fr", "ro", "es", "cn", "tw", "pt_br", "ja" ]) {
                options.set("formattingLocale", locale);
                expect(getMeasurementSystem(), locale).toBe("metric");
            }
        });

        it("prefers the browser locale over the UI language when set to auto-detect", () => {
            // "Auto" formatting locale plus an English UI: an Australian reads kilometres, so the
            // UI language must not be what decides it.
            options.set("formattingLocale", "");
            options.set("locale", "en");

            withBrowserLocale("en-AU", () => expect(getMeasurementSystem()).toBe("metric"));
            withBrowserLocale("en-US", () => expect(getMeasurementSystem()).toBe("imperial"));

            // An explicitly chosen formatting locale still wins over the browser.
            options.set("formattingLocale", "de");
            withBrowserLocale("en-US", () => expect(getMeasurementSystem()).toBe("metric"));
        });

        it("falls back to the browser locale when the configured one is unusable", () => {
            // The dev-only "en_rtl" normalizes to "en-rtl", which Intl rejects outright.
            options.set("formattingLocale", "en_rtl");

            withBrowserLocale("en-US", () => expect(getMeasurementSystem()).toBe("imperial"));
            withBrowserLocale("fr-FR", () => expect(getMeasurementSystem()).toBe("metric"));
            // No usable locale anywhere, so nothing suggests miles.
            options.set("locale", "!!!invalid!!!");
            withBrowserLocale("!!!invalid!!!", () => expect(getMeasurementSystem()).toBe("metric"));
            options.set("locale", "en");
        });

        function withBrowserLocale(language: string, assert: () => void) {
            const original = Object.getOwnPropertyDescriptor(navigator, "language");
            try {
                Object.defineProperty(navigator, "language", { value: language, configurable: true });
                assert();
            } finally {
                // Absent descriptor means the getter lives on the prototype, so drop the own
                // property added above and let it shine through again.
                if (original) {
                    Object.defineProperty(navigator, "language", original);
                } else {
                    Reflect.deleteProperty(navigator, "language");
                }
            }
        }
    });

    describe("formatDuration", () => {
        it("reports the value in the unit the user picked, for every time scale", () => {
            expect(formatDuration(30, 1)).toBe("time_interval.seconds|30");
            expect(formatDuration(300, 60)).toBe("time_interval.minutes|5");
            expect(formatDuration(43200, 3600)).toBe("time_interval.hours|12");
            // The shipped default: 604800s at a day scale.
            expect(formatDuration(604800, 86400)).toBe("time_interval.days|7");
        });

        it("passes the count through so i18next can pluralize (1 vs many)", () => {
            expect(formatDuration(86400, 86400)).toBe("time_interval.days|1");
            expect(formatDuration(172800, 86400)).toBe("time_interval.days|2");
        });

        it("keeps distinct windows distinguishable, unlike a fuzzy humanizer", () => {
            // dayjs humanize() renders both of these as "a month", which would misreport when a
            // note is actually destroyed. They must stay apart.
            expect(formatDuration(2592000, 86400)).toBe("time_interval.days|30");
            expect(formatDuration(3888000, 86400)).toBe("time_interval.days|45");
        });

        it("falls back to days when the scale is missing or unusable", () => {
            expect(formatDuration(604800, 0)).toBe("time_interval.days|7");
            expect(formatDuration(604800, -1)).toBe("time_interval.days|7");
            // useTriliumOptionInt yields NaN for an option that hasn't loaded; the scale still degrades
            // to days rather than producing a NaN count.
            expect(formatDuration(604800, NaN)).toBe("time_interval.days|7");
        });

        it("returns null when the duration itself is unknown, so callers omit the phrase", () => {
            // Options load asynchronously, so useTriliumOptionInt yields NaN until the fetch resolves.
            // Returning null keeps "NaN days" (or a gap mid-sentence) out of the UI.
            expect(formatDuration(NaN, 86400)).toBeNull();
            expect(formatDuration(undefined as unknown as number, 86400)).toBeNull();
            expect(formatDuration(Infinity, 86400)).toBeNull();
            expect(formatDuration(-1, 86400)).toBeNull();
        });

        it("reports an unrecognized scale in days derived from the raw seconds", () => {
            // 7 is not one of the offered scales, so the unit cannot be named from it.
            expect(formatDuration(604800, 7)).toBe("time_interval.days|7");
        });
    });
});

describe("resolveContentLanguage", () => {
    it("prefers the note's own language over the configured default", () => {
        options.set("defaultContentLanguage", "fr");
        options.set("locale", "ru");

        expect(resolveContentLanguage("de")).toBe("de");
    });

    it("falls back to the default content language, then to the application's language", () => {
        options.set("defaultContentLanguage", "fr");
        options.set("locale", "ru");

        expect(resolveContentLanguage(null)).toBe("fr");
        expect(resolveContentLanguage(undefined)).toBe("fr");
        expect(resolveContentLanguage("")).toBe("fr");

        // An empty default is the "auto" entry, meaning follow the application's language rather
        // than meaning no language at all.
        options.set("defaultContentLanguage", "");
        expect(resolveContentLanguage(null)).toBe("ru");
    });
});

describe("isContentRightToLeft", () => {
    it("follows the note's own language", () => {
        expect(isContentRightToLeft("he")).toBe(true);
        expect(isContentRightToLeft("de")).toBe(false);
    });

    it("applies the default to a note that has no language of its own", () => {
        options.set("defaultContentLanguage", "ar");
        expect(isContentRightToLeft(null)).toBe(true);

        // ...and a note that does have one is not dragged along by it.
        expect(isContentRightToLeft("de")).toBe(false);
    });

    it("treats an unrecognized language as left-to-right", () => {
        options.set("defaultContentLanguage", "not-a-locale");
        expect(isContentRightToLeft(null)).toBe(false);
        expect(isContentRightToLeft("also-not-a-locale")).toBe(false);
    });
});

/** Replaces Eastern Arabic and Persian digits with ASCII ones, so a year matches in any locale. */
function toLatinDigits(text: string) {
    return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g,
        (digit) => String((digit.codePointAt(0) ?? 0) & 0xf));
}

/** The English letters of a placeholder that the mocked `t()` returned as keys. */
function toLetters(placeholder: string) {
    const letters: Record<string, string> = {
        day: "DD", month: "MM", year: "YYYY", hour: "HH", minute: "mm", day_period: "AM/PM"
    };
    return placeholder
        .replace(/date_input\.format_(\w+)/g, (_, part: string) => letters[part])
        .replace(/\s/g, " ");
}
