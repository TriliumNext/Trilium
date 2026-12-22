import {
    formatLocalDate, MINUTES_PER_DAY, parseExistingDate, parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence, getOccurrenceAfter, parseSimpleRule
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";

import { parseRecurrence, serializeRecurrence } from "../calendar/recurrence_model";

/** Where a repeating task goes once it is done. */
export interface NextOccurrence {
    /** The new due date, `YYYY-MM-DD`. */
    date: string;
    /** The number of days from the old date to the new one. */
    days: number;
    /** The new `#taskRecurrence`, with one repetition less where the rule counts them. */
    recurrence: string;
}

/**
 * The next occurrence of a task due at `due` that repeats by the rule `recurrence`: the first one
 * after both its date and `today`, so that an overdue task skips the dates it missed. Returns
 * `null` after the last one, and for a rule or a date that cannot be read.
 *
 * @param today the current day on the user's clock, `YYYY-MM-DD`.
 */
export function planNextOccurrence(
    recurrence: string | null | undefined, due: { date: string; time?: string }, today: string
): NextOccurrence | null {
    const rule = parseSimpleRule(recurrence ?? "");
    const day = parseExistingDate(due.date);
    const currentDay = parseExistingDate(today);
    if (!recurrence || !rule || day === null || currentDay === null) return null;

    const start = day * MINUTES_PER_DAY + (parseLocalTime(due.time ?? "") ?? 0);
    const endOfDay = (Math.max(day, currentDay) + 1) * MINUTES_PER_DAY - 1;
    const next = getOccurrenceAfter(rule, start, endOfDay);
    // `COUNT` counts the completions that are left, whatever dates were missed between them.
    const isLast = rule.count !== null ? rule.count <= 1 : next > getLastOccurrence(rule, start);
    if (isLast) return null;

    const nextDay = Math.floor(next / MINUTES_PER_DAY);
    return { date: formatLocalDate(nextDay), days: nextDay - day, recurrence: countDown(recurrence) };
}

/** Whether `value` is a rule that a task can repeat by. */
export function isTaskRecurrence(value: string | null | undefined): boolean {
    return !!value && !!parseSimpleRule(value);
}

/** `recurrence` with one repetition less, or as it is without a number of repetitions. */
function countDown(recurrence: string): string {
    const model = parseRecurrence(recurrence);
    if (model.kind !== "simple" || model.rule.ends.type !== "count") return recurrence;

    const ends = { type: "count" as const, count: model.rule.ends.count - 1 };
    return serializeRecurrence({ kind: "simple", rule: { ...model.rule, ends } }) ?? recurrence;
}
