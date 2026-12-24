/**
 * @module
 *
 * The identity of a repeating date that moves. The Task List completes a repeating task by moving
 * its due date, and the start of a series is part of the key of its reminders. The label that a
 * class names as `seriesLabel` keeps the start and the rule from before the first move, so that
 * the key and the answers stay. Its value is two forms apart by a space: the identity, and the
 * dates that the last move wrote. A form is `<start> <rule>`, as the key hashes the two.
 */

import type { ReminderClass } from "./classes.js";
import { checkEventDates, type LabelReader, readEventLabels } from "./event_dates.js";
import { formatLocalDateTime, parseLocalDateTime } from "./local_time.js";
import { parseSimpleRule } from "./recurrence_rules.js";

/** The start and the rule that the key of a series hashes in place of its own. */
export interface SeriesIdentity {
    /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    start: string;
    /** The rule line in upper case. */
    rule: string;
}

/** The form of the series that labels give, or `null` without a rule and for dates at fault. */
export function readSeriesForm(read: LabelReader, reminderClass: ReminderClass): string | null {
    const { startDate, startTime, endDate, endTime, recurrence } =
        readEventLabels(read, reminderClass);
    if (!startDate || !recurrence || !parseSimpleRule(recurrence)) {
        return null;
    }
    const checked = checkEventDates({ startDate, startTime, endDate, endTime });
    if ("fault" in checked) {
        return null;
    }
    const { start, isAllDay } = checked.times;
    return `${formatLocalDateTime(start, !isAllDay)} ${recurrence.trim().toUpperCase()}`;
}

/**
 * The identity that the first matching value of a note's own series labels keeps, or `null`. A
 * value matches when its second form is `form`, the one that the labels of the dates give.
 */
export function findSeriesIdentity(
    values: readonly string[], form: string | null
): SeriesIdentity | null {
    for (const value of form === null ? [] : values) {
        const [ start, rule, ...current ] = value.split(" ");
        if (current.join(" ") === form && isForm(start, rule)) {
            return { start, rule };
        }
    }
    return null;
}

/**
 * The value of the series label that a move writes, or `null` where the dates from before the move
 * or those after it give no series.
 *
 * @param values the note's own series labels from before the move, in the order of the walk.
 */
export function planSeriesLabel(
    read: LabelReader, readMoved: LabelReader, values: readonly string[],
    reminderClass: ReminderClass
): string | null {
    const form = readSeriesForm(read, reminderClass);
    const movedForm = readSeriesForm(readMoved, reminderClass);
    if (form === null || movedForm === null) {
        return null;
    }
    const identity = findSeriesIdentity(values, form);
    return `${identity ? `${identity.start} ${identity.rule}` : form} ${movedForm}`;
}

function isForm(start: string, rule: string) {
    return parseLocalDateTime(start) !== null && rule === rule.toUpperCase()
        && parseSimpleRule(rule) !== null;
}
