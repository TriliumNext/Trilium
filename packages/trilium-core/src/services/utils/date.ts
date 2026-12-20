import { dayjs } from "@triliumnext/commons";
import { getContext } from "../context.js";

const LOCAL_DATETIME_FORMAT = "YYYY-MM-DD HH:mm:ss.SSSZZ";
const UTC_DATETIME_FORMAT = "YYYY-MM-DD HH:mm:ssZ";
const DAYS_IN_MONTH = [ 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 ];

function utcNowDateTime() {
    return utcDateTimeStr(new Date());
}

// CLS date time is important in web deployments - server often runs in different time zone than user is located in,
// so we'd prefer client timezone to be used to record local dates. For this reason, requests from clients contain
// "trilium-local-now-datetime" header which is then stored in CLS
function localNowDateTime() {
    return getLocalNowDateTime() || dayjs().format(LOCAL_DATETIME_FORMAT);
}

function localNowDate() {
    const clsDateTime = getLocalNowDateTime();

    if (clsDateTime) {
        return clsDateTime.substr(0, 10);
    } else {
        const date = new Date();

        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }
}

function pad(num: number) {
    return num <= 9 ? `0${num}` : `${num}`;
}

function utcDateStr(date: Date) {
    return date.toISOString().split("T")[0];
}

function utcDateTimeStr(date: Date) {
    return date.toISOString().replace("T", " ");
}

/**
 * @param str - needs to be in the ISO 8601 format "YYYY-MM-DDTHH:MM:SS.sssZ" format as outputted by dateStr().
 *              also is assumed to be GMT time (as indicated by the "Z" at the end), *not* local time
 */
function parseDateTime(str: string) {
    // Date.parse() returns NaN for bad input instead of throwing, so check for it explicitly.
    const time = Date.parse(str);
    if (Number.isNaN(time)) {
        throw new Error(`Can't parse date from '${str}'`);
    }
    return new Date(time);
}

/**
 * The milliseconds of a UTC date time in the fixed form that Becca writes,
 * `YYYY-MM-DD HH:mm:ss.sssZ`, with `separator` between the date and the time. `null` for any
 * other text and for a year before 1000, which the caller reads with `Date.parse()` instead.
 */
function parseFixedUtcDateTime(text: string, separator: " " | "T"): number | null {
    if (text.length !== 24 || text[4] !== "-" || text[7] !== "-" || text[10] !== separator
        || text[13] !== ":" || text[16] !== ":" || text[19] !== "." || text[23] !== "Z") {
        return null;
    }
    const year = readDigits(text, 0, 4);
    const month = readDigits(text, 5, 2);
    const day = readDigits(text, 8, 2);
    const hour = readDigits(text, 11, 2);
    const minute = readDigits(text, 14, 2);
    const second = readDigits(text, 17, 2);
    const ms = readDigits(text, 20, 3);
    const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = month === 2 && isLeapYear ? 29 : DAYS_IN_MONTH[month - 1];
    if (year < 1000 || month < 1 || month > 12 || day < 1 || day > daysInMonth
        || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59
        || ms < 0) {
        return null;
    }
    return Date.UTC(year, month - 1, day, hour, minute, second, ms);
}

/** The number that `count` digits at `from` give, or -1 when one of them is not a digit. */
function readDigits(text: string, from: number, count: number) {
    let value = 0;
    for (let index = from; index < from + count; index++) {
        const digit = text.charCodeAt(index) - 48;
        if (digit < 0 || digit > 9) {
            return -1;
        }
        value = value * 10 + digit;
    }
    return value;
}

function parseLocalDate(str: string) {
    const datePart = str.substr(0, 10);

    // not specifying the timezone and specifying the time means Date.parse() will use the local timezone
    return parseDateTime(`${datePart} 12:00:00.000`);
}

function getDateTimeForFile() {
    return new Date().toISOString().substr(0, 19).replace(/:/g, "");
}

function validateLocalDateTime(str: string | null | undefined) {
    if (!str) {
        return;
    }

    if (!/[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}[+-][0-9]{4}/.test(str)) {
        return `Invalid local date time format in '${str}'. Correct format shoud follow example: '2023-08-21 23:38:51.110+0200'`;
    }

    if (!dayjs(str, LOCAL_DATETIME_FORMAT).isValid()) {
        return `Date '${str}' appears to be in the correct format, but cannot be parsed. It likely represents an invalid date.`;
    }
}

function validateUtcDateTime(str: string | undefined) {
    if (!str) {
        return;
    }

    if (!/[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z/.test(str)) {
        return `Invalid UTC date time format in '${str}'. Correct format shoud follow example: '2023-08-21 23:38:51.110Z'`;
    }

    if (!dayjs(str, UTC_DATETIME_FORMAT).isValid()) {
        return `Date '${str}' appears to be in the correct format, but cannot be parsed. It likely represents an invalid date.`;
    }
}

function getLocalNowDateTime() {
    return getContext().get("localNowDateTime");
}

export default {
    LOCAL_DATETIME_FORMAT,
    UTC_DATETIME_FORMAT,
    utcNowDateTime,
    localNowDateTime,
    localNowDate,

    utcDateStr,
    utcDateTimeStr,
    parseDateTime,
    parseFixedUtcDateTime,
    parseLocalDate,
    getDateTimeForFile,
    validateLocalDateTime,
    validateUtcDateTime
};
