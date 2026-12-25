import {
    formatLocalDate, MINUTES_PER_DAY, parseExistingDate, parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence, getOccurrenceAfter, parseSimpleRule, withCountedStart
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";

import { parseRecurrence, serializeRecurrence } from "../calendar/recurrence_model";

/** Where a repeating task goes once one of its dates is done or skipped, or its series ends. */
export interface NextOccurrence {
    /** The new due date, `YYYY-MM-DD`. */
    date: string;
    /** The number of days from the old date to the new one. */
    days: number;
    /** The new `#taskRecurrence`. A completion uses up one repetition of a rule that counts. */
    recurrence: string;
}

/**
 * The next occurrence of a task due at `due` that repeats by the rule `recurrence`: the first one
 * after both its date and `today`, so that an overdue task skips the dates it missed. Returns
 * `null` after the last one, and for a rule or a date that cannot be read.
 *
 * @param today the current day, `YYYY-MM-DD`.
 * @param isSkip whether the date is skipped and not completed, which uses up no repetition.
 */
export function planNextOccurrence(
    recurrence: string | null | undefined, due: { date: string; time?: string }, today: string,
    isSkip = false
): NextOccurrence | null {
    const rule = parseSimpleRule(recurrence ?? "");
    const day = parseExistingDate(due.date);
    const currentDay = parseExistingDate(today);
    if (!recurrence || !rule || day === null || currentDay === null) return null;

    const start = getStart(day, due.time);
    const endOfDay = (Math.max(day, currentDay) + 1) * MINUTES_PER_DAY - 1;
    const next = getOccurrenceAfter(rule, start, endOfDay);
    // `COUNT` counts the completions that are left, whatever dates were missed between them.
    const isLast = rule.count !== null
        ? !isSkip && rule.count <= 1
        : next > getLastOccurrence(rule, start);
    if (isLast) return null;

    const nextDay = Math.floor(next / MINUTES_PER_DAY);
    return {
        date: formatLocalDate(nextDay),
        days: nextDay - day,
        recurrence: isSkip ? recurrence : countDown(recurrence)
    };
}

/**
 * The last occurrence of a task due at `due` that repeats by the rule `recurrence`, as the
 * reminders count it: the due date is one, whatever the rule. Returns `null` for a rule without an
 * end, and for a rule or a date that cannot be read.
 */
export function findLastOccurrence(
    recurrence: string | null | undefined, due: { date: string; time?: string }
): NextOccurrence | null {
    const rule = parseSimpleRule(recurrence ?? "");
    const day = parseExistingDate(due.date);
    if (!recurrence || !rule || day === null) return null;

    const last = getLastOccurrence(withCountedStart(rule), getStart(day, due.time));
    if (last === Infinity) return null;

    const lastDay = Math.floor(last / MINUTES_PER_DAY);
    return { date: formatLocalDate(lastDay), days: lastDay - day, recurrence };
}

/** Whether `value` is a rule that a task can repeat by. */
export function isTaskRecurrence(value: string | null | undefined): boolean {
    return !!value && !!parseSimpleRule(value);
}

/** The local time of a due date in minutes, at midnight without a time that reads. */
function getStart(day: number, time = "") {
    return day * MINUTES_PER_DAY + (parseLocalTime(time) ?? 0);
}

/** `recurrence` with one repetition less, or as it is without a number of repetitions. */
function countDown(recurrence: string): string {
    const model = parseRecurrence(recurrence);
    if (model.kind !== "simple" || model.rule.ends.type !== "count") return recurrence;

    const ends = { type: "count" as const, count: model.rule.ends.count - 1 };
    return serializeRecurrence({ kind: "simple", rule: { ...model.rule, ends } }) ?? recurrence;
}
