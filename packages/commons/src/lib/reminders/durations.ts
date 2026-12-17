/**
 * @module
 *
 * The durations of reminders (design 4.4): one or more pairs of a whole number and a unit, `m`,
 * `h` or `d`, each unit once and in any order. A day is a calendar day, so a duration keeps its
 * days apart from its minutes.
 */

import { MINUTES_PER_DAY } from "./local_time.js";

export interface ReminderDuration {
    days: number;
    /** The hours and the minutes, in minutes. */
    minutes: number;
}

/** A lead time can be zero; a snooze lasts at least a minute. */
export type ReminderDurationKind = "lead" | "snooze";

/** When a notification about the start or the end comes: a lead time, or `off` for none. */
export type ReminderNotice = "off" | ReminderDuration;

/** The longest duration of either kind, in days. */
export const REMINDER_DURATION_MAX_DAYS = 366;

const MAX_MINUTES = REMINDER_DURATION_MAX_DAYS * MINUTES_PER_DAY;
const DIGIT_0 = 48;
const DIGIT_9 = 57;

/**
 * Reads a duration such as `1d`, `24h30m` or `24h 30m`. Returns `null` for a text that is not a
 * duration, and for one outside the limits of its kind.
 */
export function parseReminderDuration(
    text: string, kind: ReminderDurationKind
): ReminderDuration | null {
    const value = text.trim();
    const units = new Set<string>();
    let days = 0;
    let minutes = 0;
    let index = 0;

    if (value === "") {
        return null;
    }

    while (index < value.length) {
        const numberStart = index;
        let amount = 0;
        while (index < value.length && isDigit(value.charCodeAt(index))) {
            amount = amount * 10 + value.charCodeAt(index) - DIGIT_0;
            // Stops a long run of digits before it loses precision.
            if (amount > MAX_MINUTES) {
                return null;
            }
            index++;
        }

        const unit = value.charAt(index).toLowerCase();
        if (index === numberStart || units.has(unit)) {
            return null;
        }
        if (unit === "d") {
            days = amount;
        } else if (unit === "h") {
            minutes += amount * 60;
        } else if (unit === "m") {
            minutes += amount;
        } else {
            return null;
        }
        units.add(unit);
        index++;

        while (value.charAt(index) === " ") {
            index++;
        }
    }

    const total = days * MINUTES_PER_DAY + minutes;
    if (total > MAX_MINUTES || (kind === "snooze" && total < 1)) {
        return null;
    }
    return { days, minutes };
}

/**
 * Reads a notice: `on`, a lead time of zero, `off`, or a lead time. Letters in any case, trimmed.
 * Returns `null` for any other text.
 */
export function parseReminderNotice(text: string): ReminderNotice | null {
    const value = text.trim().toLowerCase();
    if (value === "on") {
        return { days: 0, minutes: 0 };
    }
    return value === "off" ? "off" : parseReminderDuration(value, "lead");
}

/** Reads the value of a notice label of the longhand, where an empty value is `on`. */
export function parseNoticeLabel(text: string): ReminderNotice | null {
    return text.trim() === "" ? { days: 0, minutes: 0 } : parseReminderNotice(text);
}

/** Writes a duration as days and minutes: `0m`, `1d`, `90m`, `1d30m`. */
export function formatReminderDuration({ days, minutes }: ReminderDuration): string {
    if (days === 0 && minutes === 0) {
        return "0m";
    }
    return `${days > 0 ? `${days}d` : ""}${minutes > 0 ? `${minutes}m` : ""}`;
}

/** A whole number of minutes as a duration: each 1,440 minutes are a calendar day. */
export function minutesToReminderDuration(total: number): ReminderDuration {
    return { days: Math.floor(total / MINUTES_PER_DAY), minutes: total % MINUTES_PER_DAY };
}

/** The length of a duration in minutes, with 1,440 minutes for each day. */
export function reminderDurationToMinutes({ days, minutes }: ReminderDuration): number {
    return days * MINUTES_PER_DAY + minutes;
}

function isDigit(code: number) {
    return code >= DIGIT_0 && code <= DIGIT_9;
}
