import {
    isRightToLeftLanguage, normalizeLocale, resolveContentLanguage as resolveLanguage
} from "@triliumnext/commons/src/lib/i18n.js";

import { t } from "../services/i18n";
import options from "../services/options";
import type { DateTextSource } from "./date_text";
import type { MeasurementSystem } from "./units";

type DateTimeStyle = "full" | "long" | "medium" | "short" | "none" | undefined;

/** A date whose parts differ from each other: December 7, 2026, 14:05 in UTC. */
const SAMPLE_DATE = Date.UTC(2026, 11, 7, 14, 5);

/** The translation keys of the letters of each part in the placeholder of a date field. */
const PLACEHOLDER_KEYS: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {
    day: "date_input.format_day",
    month: "date_input.format_month",
    year: "date_input.format_year",
    hour: "date_input.format_hour",
    minute: "date_input.format_minute",
    dayPeriod: "date_input.format_day_period"
};

/** Seconds-per-unit multipliers offered by the settings time-scale dropdowns. */
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86400;

/**
 * Formats a duration held as a settings pair — a total in `seconds` plus the seconds-per-unit
 * `timeScale` the user picked (1 / 60 / 3600 / 86400) — into a localized, pluralized phrase such as
 * "7 days" or "12 hours".
 *
 * The value is reported in the unit the user actually chose rather than being re-derived from the
 * raw seconds, so it always matches what the settings page shows. A fuzzy humanizer would instead
 * collapse distinct windows (both 30 and 45 days become "a month") — misleading for a setting that
 * governs when data is destroyed.
 *
 * @returns `null` when the duration is unknown. Options load asynchronously, so `useTriliumOptionInt`
 *          yields `NaN` until the fetch resolves; returning `null` (rather than a string) makes callers
 *          drop the whole phrase instead of rendering "NaN days" — or an empty gap — inside a sentence.
 */
export function formatDuration(seconds: number, timeScale: number): string | null {
    if (!Number.isFinite(seconds) || seconds < 0) {
        return null;
    }

    // A NaN/absent scale fails this comparison and falls back to days.
    const scale = timeScale > 0 ? timeScale : SECONDS_PER_DAY;
    const count = Math.round(seconds / scale);

    switch (scale) {
        case 1:
            return t("time_interval.seconds", { count });
        case SECONDS_PER_MINUTE:
            return t("time_interval.minutes", { count });
        case SECONDS_PER_HOUR:
            return t("time_interval.hours", { count });
        case SECONDS_PER_DAY:
            return t("time_interval.days", { count });
        default:
            // An unrecognized scale can't name a unit, so report the window in days.
            return t("time_interval.days", { count: Math.round(seconds / SECONDS_PER_DAY) });
    }
}

/** Where a date is formatted: in the browser's zone without one. */
export interface DateZoneOptions {
    /** An IANA zone, such as the reminder zone, in which the instant is shown. */
    timeZone?: string;
}

/**
 * Formats the given date and time to a string based on the current locale.
 */
export function formatDateTime(
    date: string | Date | number | null | undefined, dateStyle: DateTimeStyle = "medium",
    timeStyle: DateTimeStyle = "medium", { timeZone }: DateZoneOptions = {}
) {
    if (!date) {
        return "";
    }

    const locale = getFormattingLocale();
    const parsedDate = parseDate(date);

    if (timeStyle !== "none" && dateStyle !== "none") {
        // Format the date and time
        return getDateTimeFormatter(locale, `${dateStyle}-${timeStyle}`,
            { dateStyle, timeStyle, timeZone }).format(parsedDate);
    } else if (timeStyle === "none" && dateStyle !== "none") {
        // Format only the date. Equivalent to parsedDate.toLocaleDateString(locale, { dateStyle }):
        // an explicit dateStyle suppresses the year/month/day defaults that method would apply.
        return getDateTimeFormatter(locale, `date-${dateStyle}`, { dateStyle, timeZone })
            .format(parsedDate);
    } else if (dateStyle === "none" && timeStyle !== "none") {
        // Format only the time; likewise equivalent to parsedDate.toLocaleTimeString(locale, { timeStyle }).
        return getDateTimeFormatter(locale, `time-${timeStyle}`, { timeStyle, timeZone })
            .format(parsedDate);
    }

    throw new Error("Incorrect state.");
}

/**
 * Formats the given date with all-numeric components and a four-digit year, e.g. "31.01.2026" in
 * German or "01/31/2026" in US English. The locale still decides field order and separators.
 *
 * The `dateStyle` presets cannot express this. They map to each locale's CLDR patterns, which are
 * authored per locale: "short" drops to a two-digit year in some locales (`31.01.26` in German) but
 * not others (`31/01/2026` in French), and "medium" spells the month out in some (`Jan 31, 2026`)
 * while staying numeric in others. Prefer this where a compact, unambiguous and locale-consistent
 * date matters, such as a table column, and `formatDateTime()` for prose.
 *
 * @param withTime also renders the time, for values that carry one.
 */
export function formatDateNumeric(
    date: string | Date | number | null | undefined, withTime = false,
    { timeZone }: DateZoneOptions = {}
) {
    if (!date) {
        return "";
    }

    const locale = getFormattingLocale();
    const parsedDate = parseDate(date);
    const variant = withTime ? "numeric-with-time" : "numeric";
    return getDateTimeFormatter(locale, variant,
        { ...getNumericOptions(locale, withTime), timeZone }).format(parsedDate);
}

/**
 * The text of the value of a date field, in the format of `formatDateNumeric()`: `date` as
 * `YYYY-MM-DD`, with `time` as `HH:mm`. It formats in UTC, so a time that a clock change skips
 * keeps its hour.
 */
export function formatDateText(date: string, time?: string) {
    const [ year, month, day ] = date.split("-").map(Number);
    const [ hour, minute ] = (time ?? "00:00").split(":").map(Number);
    return getUtcNumericFormatter(getFormattingLocale(), !!time)
        .format(Date.UTC(year, month - 1, day, hour, minute));
}

/**
 * The text of the value of a time field, `HH:mm`, written as `formatDateText()` writes a time. It
 * formats in UTC, as `formatDateText()` does.
 */
export function formatTimeText(time: string) {
    const [ hour, minute ] = time.split(":").map(Number);
    return getUtcTimeFormatter(getFormattingLocale()).format(Date.UTC(2000, 0, 1, hour, minute));
}

/** The full date of a day, `YYYY-MM-DD`, with its weekday, as a screen reader names the day. */
export function formatDayName(date: string) {
    const [ year, month, day ] = date.split("-").map(Number);
    return getDateTimeFormatter(getFormattingLocale(), "utc-date-full", {
        dateStyle: "full", timeZone: "UTC"
    }).format(Date.UTC(year, month - 1, day));
}

/** The short weekday of a day, `YYYY-MM-DD`, such as `Mon`. */
export function formatWeekdayName(date: string) {
    const [ year, month, day ] = date.split("-").map(Number);
    return getDateTimeFormatter(getFormattingLocale(), "utc-weekday-short", {
        weekday: "short", timeZone: "UTC"
    }).format(Date.UTC(year, month - 1, day));
}

/**
 * The short month and day of a day, `YYYY-MM-DD`, such as `Dec 28`, or with `withYear`
 * `Dec 28, 2027`. The time of `YYYY-MM-DDTHH:mm` follows, as in `Dec 28, 2027, 02:30 PM`, the
 * format of the dates in the stored text of a reminder's card.
 */
export function formatShortDate(date: string, withYear = false) {
    const [ day, time ] = date.split("T");
    const [ year, month, dayOfMonth ] = day.split("-").map(Number);
    const [ hour, minute ] = (time ?? "00:00").split(":").map(Number);
    const variant = `utc-short-date${withYear ? "-year" : ""}${time ? "-time" : ""}`;
    return getDateTimeFormatter(getFormattingLocale(), variant, {
        month: "short",
        day: "numeric",
        year: withYear ? "numeric" : undefined,
        ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
        timeZone: "UTC"
    }).format(Date.UTC(year, month - 1, dayOfMonth, hour, minute));
}

/**
 * A date with its short weekday, such as `Thu, Dec 3`, for `YYYY-MM-DD`, and with its time, such as
 * `Thu, Dec 3, 9:00 AM`, for `YYYY-MM-DDTHH:mm`. The year shows when it is not the one of `today`,
 * `YYYY-MM-DD`. It formats in UTC, as `formatDateText()` does.
 */
export function formatDateWithWeekday(date: string, today: string) {
    const [ day, time ] = date.split("T");
    const [ year, month, dayOfMonth ] = day.split("-").map(Number);
    const [ hour, minute ] = (time ?? "00:00").split(":").map(Number);
    const hasYear = !today.startsWith(day.slice(0, 5));
    const locale = getFormattingLocale();
    const variant = `utc-weekday-date${hasYear ? "-year" : ""}${time ? "-time" : ""}`;
    return getDateTimeFormatter(locale, variant, {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: hasYear ? "numeric" : undefined,
        ...(time ? getTimeOptions(locale) : {}),
        timeZone: "UTC"
    }).format(Date.UTC(year, month - 1, dayOfMonth, hour, minute));
}

/** The name of a month, `YYYY-MM`, with its year, such as "December 2026". */
export function formatMonthName(date: string) {
    const [ year, month ] = date.split("-").map(Number);
    return getDateTimeFormatter(getFormattingLocale(), "utc-month-year", {
        month: "long", year: "numeric", timeZone: "UTC"
    }).format(Date.UTC(year, month - 1));
}

/** A year, `YYYY`, in the format of the formatting locale, such as "2026" or "2026年". */
export function formatYearName(year: string) {
    return getDateTimeFormatter(getFormattingLocale(), "utc-year", {
        year: "numeric", timeZone: "UTC"
    }).format(Date.UTC(Number(year), 0));
}

/**
 * The placeholder of a date field, as `DD.MM.YYYY`, or with `hasTime` as `DD.MM.YYYY, HH:mm`:
 * the parts in the order and with the separators of the formatting locale, in the letters of
 * the UI language.
 */
export function getDatePlaceholder(hasTime = false) {
    return getPlaceholder(getUtcNumericFormatter(getFormattingLocale(), hasTime));
}

/** The placeholder of a time field, as `HH:mm`, built as `getDatePlaceholder()` builds its time. */
export function getTimePlaceholder() {
    return getPlaceholder(getUtcTimeFormatter(getFormattingLocale()));
}

/**
 * What `Intl` formats in the formatting locale, from which `getDateTextFormat()` builds the parser
 * of typed dates. The month names also come from the UI language and from English. The same
 * locales give the same object.
 */
export function getDateTextSource(): DateTextSource {
    const locale = getFormattingLocale();
    const uiLocale = normalizeLocale(options.get("locale") || navigator.language);
    const cacheKey = `${locale}|${uiLocale}`;
    let source = dateTextSourceCache.get(cacheKey);
    if (!source) {
        source = readDateTextSource(locale, [ locale, uiLocale, "en" ]);
        dateTextSourceCache.set(cacheKey, source);
    }
    return source;
}

/** Whether the formatting locale writes times on a 12-hour clock, with AM and PM. */
export function isTwelveHourClock() {
    return is12HourLocale(getFormattingLocale());
}

/** The names of the two halves of the day, such as AM and PM, in the formatting locale. */
export function getDayPeriodNames(): [ string, string ] {
    const formatter = getDateTimeFormatter(getFormattingLocale(), "hour-h12", {
        hour: "numeric", hourCycle: "h12"
    });
    const getName = (hour: number, fallback: string) => formatter
        .formatToParts(new Date(2000, 0, 1, hour))
        .find((part) => part.type === "dayPeriod")?.value ?? fallback;
    return [ getName(0, "AM"), getName(12, "PM") ];
}

/**
 * Formatters are memoized because building one costs roughly thirty times what using one does --
 * `Intl.DateTimeFormat` resolves and parses the locale's CLDR data in its constructor, then formats
 * in microseconds. A dialog formatting a single date never noticed; a collection view formatting one
 * per row repeated that construction for every row of every redraw, measured at 158ms per 949-card
 * board redraw against 4.8ms once cached (see `formatters.bench.ts`).
 *
 * `variant` names the option set, and the locale is part of the key, so changing the formatting
 * locale starts filling fresh entries rather than serving stale ones. That bounds the map at the
 * selectable locales times the handful of variants the callers above ask for. A `timeZone` is part
 * of the key too, and the callers pass at most the reminder zone and UTC.
 */
const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();

/** Memoized per locale: the hour cycle is a property of the locale, never of the date being shown. */
const twelveHourLocaleCache = new Map<string, boolean>();

/** Memoized per formatting locale and UI language, which only change with a restart. */
const dateTextSourceCache = new Map<string, DateTextSource>();

/**
 * Every formatter is on the Gregorian calendar, also for the default locale that an unusable one
 * falls back to. Day notes, the calendar collection and the date pickers are all Gregorian, so a
 * formatted date names the same day they do. The locale keeps its own digits, as Persian does.
 */
function getDateTimeFormatter(locale: string, variant: string, formatOptions: Intl.DateTimeFormatOptions) {
    const cacheKey = `${locale}|${variant}|${formatOptions.timeZone ?? ""}`;

    let formatter = dateTimeFormatterCache.get(cacheKey);
    if (!formatter) {
        const gregorianOptions = { ...formatOptions, calendar: "gregory" };
        try {
            formatter = new Intl.DateTimeFormat(locale, gregorianOptions);
        } catch {
            // An unusable locale (e.g. the dev-only "en_rtl", which normalizes to the invalid
            // "en-rtl") makes the constructor throw; fall back to the environment default. Whether
            // it throws depends only on the locale, so the fallback caches under the same key.
            formatter = new Intl.DateTimeFormat(undefined, gregorianOptions);
        }

        dateTimeFormatterCache.set(cacheKey, formatter);
    }

    return formatter;
}

/** The options of a numeric date with a year of four digits, and of its time with `withTime`. */
function getNumericOptions(locale: string, withTime: boolean): Intl.DateTimeFormatOptions {
    const formatOptions: Intl.DateTimeFormatOptions = {
        year: "numeric", month: "2-digit", day: "2-digit"
    };
    return withTime ? { ...formatOptions, ...getTimeOptions(locale) } : formatOptions;
}

/** The options of the hour and the minutes of a time. */
function getTimeOptions(locale: string): Intl.DateTimeFormatOptions {
    // Pad the hour the way the locale's own short time pattern does: a 24-hour locale writes
    // "02:05", a 12-hour one "2:05 AM". Either fixed choice is wrong somewhere, and `timeStyle`
    // -- which would get both right -- cannot be combined with explicit date components.
    return { hour: is12HourLocale(locale) ? "numeric" : "2-digit", minute: "2-digit" };
}

/** The formatter of `formatDateNumeric()` in UTC, for dates made with `Date.UTC()`. */
function getUtcNumericFormatter(locale: string, withTime: boolean) {
    return getDateTimeFormatter(locale, withTime ? "utc-numeric-with-time" : "utc-numeric", {
        ...getNumericOptions(locale, withTime), timeZone: "UTC"
    });
}

/** The formatter of the time that `getUtcNumericFormatter()` writes, alone. */
function getUtcTimeFormatter(locale: string) {
    return getDateTimeFormatter(locale, "utc-time", { ...getTimeOptions(locale), timeZone: "UTC" });
}

/**
 * What `formatter` writes for {@link SAMPLE_DATE}, with each part of the date and the time in the
 * letters of the UI language.
 */
function getPlaceholder(formatter: Intl.DateTimeFormat) {
    return formatter.formatToParts(SAMPLE_DATE).map((part) => {
        const key = PLACEHOLDER_KEYS[part.type];
        return key ? t(key) : part.value;
    }).join("");
}

/**
 * What `Intl` formats in `locale`, for `getDateTextSource()`. The month names, and the words
 * of long dates, come from each of `nameLocales`.
 */
function readDateTextSource(locale: string, nameLocales: string[]): DateTextSource {
    const monthNames: string[][] = Array.from({ length: 12 }, () => []);
    const dateWords: string[] = [];
    for (const nameLocale of new Set(nameLocales)) {
        for (const style of [ "long", "short" ] as const) {
            const alone = getDateTimeFormatter(nameLocale, `utc-month-${style}`, {
                month: style, timeZone: "UTC"
            });
            const inDate = getDateTimeFormatter(nameLocale, `utc-day-month-${style}-year`, {
                day: "numeric", month: style, year: "numeric", timeZone: "UTC"
            });
            for (const [ month, names ] of monthNames.entries()) {
                const date = Date.UTC(2000, month, 15);
                names.push(alone.format(date));
                for (const { type, value } of inDate.formatToParts(date)) {
                    if (type === "month") names.push(value);
                    // A word between spaces, such as `de`. This leaves out the marks of CJK dates.
                    if (type === "literal" && /^\s/.test(value) && /\p{L}/u.test(value)) {
                        dateWords.push(value);
                    }
                }
            }
        }
    }

    return {
        dateParts: getUtcNumericFormatter(locale, false).formatToParts(SAMPLE_DATE),
        dateTimeParts: getUtcNumericFormatter(locale, true).formatToParts(SAMPLE_DATE),
        dayPeriodNames: getDayPeriodNames(),
        monthNames,
        dateWords
    };
}

function is12HourLocale(locale: string) {
    let is12Hour = twelveHourLocaleCache.get(locale);
    if (is12Hour === undefined) {
        // Shares the formatter cache, so the probe costs a construction once per locale rather than
        // one on every formatDateNumeric() call that asks for a time.
        is12Hour = isTwelveHourCycle(getDateTimeFormatter(locale, "hour-numeric", { hour: "numeric" }));
        twelveHourLocaleCache.set(locale, is12Hour);
    }

    return is12Hour;
}

function isTwelveHourCycle(formatter: Intl.DateTimeFormat) {
    const { hourCycle } = formatter.resolvedOptions();
    return hourCycle === "h11" || hourCycle === "h12";
}

function getFormattingLocale() {
    return normalizeLocale(options.get("formattingLocale") || options.get("locale") || navigator.language);
}

function parseDate(date: string | Date | number): Date {
    if (typeof date === "string" || typeof date === "number") {
        const dateOnlyMatch = typeof date === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
        if (dateOnlyMatch) {
            // A date-only string ("YYYY-MM-DD") is parsed as UTC midnight by the Date
            // constructor, so it rolls back to the previous day when displayed in a
            // negative UTC offset (e.g. the Recent Changes date headers). Treat it as a
            // local calendar date so the same day is shown regardless of timezone.
            const [ , year, month, day ] = dateOnlyMatch;
            return new Date(Number(year), Number(month) - 1, Number(day));
        }

        // Parse the given string as a date
        return new Date(date);
    } else if (date instanceof Date) {
        // The given date is already a Date instance or a number
        return date;
    }

    // Invalid type
    throw new TypeError(`Invalid type for the "date" argument.`);
}

/**
 * The language a note is written in.
 *
 * A note carries its own language as a `#language` label, set from the status bar's language switcher, but
 * the label is opt-in and the picker that sets it stays empty until content languages are enabled —
 * so in practice almost no note has one. The `defaultContentLanguage` option answers for all of
 * them, and an empty value there means "follow the application's language" rather than "none".
 *
 * Callers should route the raw label through this rather than reading it directly, so that what the
 * setting promises to affect — text direction, typographic quotes — actually follows it everywhere.
 */
export function resolveContentLanguage(noteLanguage: string | null | undefined): string | null {
    return resolveLanguage(noteLanguage, options.get("defaultContentLanguage"), options.get("locale"));
}

/** Whether a note's resolved language is written right-to-left. */
export function isContentRightToLeft(noteLanguage: string | null | undefined): boolean {
    return isRightToLeftLanguage(resolveContentLanguage(noteLanguage));
}

/**
 * Whether distances should be shown in miles or in kilometres, for consumers such as the geo map's
 * scale bar.
 *
 * `Intl` exposes no measurement system (the locale-info proposal dropped it), so the locale's region
 * is matched against the short list of countries that still state road distances in miles. A locale
 * carrying no region is maximized first, which is what makes Trilium's plain `en` -- listed as
 * "English (United States)" -- resolve to `US`; `en-GB` is a separate entry and resolves to `GB`.
 */
export function getMeasurementSystem(): MeasurementSystem {
    // An explicitly chosen formatting locale wins. Failing that the browser's locale is preferred
    // over what getFormattingLocale() would settle on (the UI language), because the UI language
    // says nothing about where the user is -- an English UI is common well outside the US.
    for (const candidate of [ options.get("formattingLocale"), navigator.language, getFormattingLocale() ]) {
        const region = candidate && getRegion(candidate);
        if (region) {
            return IMPERIAL_REGIONS.has(region) ? "imperial" : "metric";
        }
    }

    return "metric";
}

/** Regions that state road distances in miles rather than kilometres. */
const IMPERIAL_REGIONS = new Set([ "US", "GB", "LR", "MM" ]);

function getRegion(locale: string) {
    try {
        return new Intl.Locale(normalizeLocale(locale)).maximize().region;
    } catch (e) {
        // An unusable locale (e.g. the dev-only "en_rtl") makes the constructor throw; the caller
        // then falls through to the browser's own locale.
        return undefined;
    }
}
