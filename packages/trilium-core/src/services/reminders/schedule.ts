/**
 * @module
 *
 * Which occurrence of a reminder is due (design 6.1), as one pure function of the definition, the
 * zone, the all-day time, the answer, `effectiveSince` and now:
 *
 * 1. An occurrence is raised only if its end comes after `effectiveSince`, or if a snooze names
 *    it.
 * 2. A state removes occurrences: `dismissed` those up to its own, `snoozed` those before its own,
 *    which is due at `until` instead.
 * 3. The current occurrence is the latest one left whose due time has come. Of two occurrences due
 *    at one instant, where a zone skipped a date, it is the later one (design 4.5).
 * 4. Its `raisedAt` is its due time.
 * 5. The next wake is the earliest due time ahead that can change the current occurrence.
 * 6. A reminder with nothing current and nothing ahead is finished.
 * 7. A finished reminder whose last occurrence has ended is over. A row that gives it again is
 *    dated after that end, so rule 1 removes every occurrence, with the answer or without it.
 */

import type { ReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { MINUTES_PER_DAY } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getOccurrenceAfter,
    getOccurrenceAtOrBefore,
    type SimpleRule
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";

import type { ReminderZone } from "./zone.js";

const MS_PER_MINUTE = 60_000;

/** When a reminder occurs. Local times are minutes since 1970 on the wall clock. */
export interface ScheduleDefinition {
    /** The first start; midnight of its date for a start without a time. */
    start: number;
    isAllDay: boolean;
    /** The end of the first occurrence, or `null`. A whole day ends at the next midnight. */
    end: number | null;
    rule: SimpleRule | null;
    /** The last occurrence, as `getLastOccurrence()` gives it. Unused without a rule. */
    lastOccurrence: number;
    leadTime: ReminderDuration;
}

/** The answer that counts for the reminder, with its occurrence on the local clock. */
export type ScheduleAnswer =
    | { kind: "dismissed"; occurrence: number }
    | { kind: "snoozed"; occurrence: number; untilMs: number };

export interface ScheduleContext {
    zone: ReminderZone;
    /** `reminderAllDayTime`, in minutes after midnight. */
    allDayTime: number;
    answer: ScheduleAnswer | null;
    /** Since when the reminder has applied to its note. A time ahead of now counts as now. */
    effectiveSinceMs: number;
    nowMs: number;
}

export interface ReminderSchedule {
    /** The occurrence to show now, raised at its due time or at the `until` of its snooze. */
    current: { occurrence: number; raisedAtMs: number; isSnoozeReturn: boolean } | null;
    nextWakeMs: number | null;
    isFinished: boolean;
    isOver: boolean;
}

export function getReminderSchedule(
    definition: ScheduleDefinition, context: ScheduleContext
): ReminderSchedule {
    const series = new Series(definition, context);
    const { answer, nowMs } = context;
    const effectiveSinceMs = Math.min(context.effectiveSinceMs, nowMs);
    const latest = series.getLatestDue(nowMs);
    const isRegular = latest !== null
        && (answer === null || latest > answer.occurrence)
        && series.getEnd(latest) > effectiveSinceMs;

    let current: ReminderSchedule["current"] = null;
    if (isRegular) {
        current = { occurrence: latest, raisedAtMs: series.getDue(latest), isSnoozeReturn: false };
    } else if (answer?.kind === "snoozed" && answer.untilMs <= nowMs) {
        current = {
            occurrence: answer.occurrence, raisedAtMs: answer.untilMs, isSnoozeReturn: true
        };
    }

    // Every occurrence after the latest one that is due, and after the answered one, is ahead.
    const next = series.getAfter(Math.max(latest ?? -Infinity, answer?.occurrence ?? -Infinity));
    const wakes = next === null ? [] : [ series.getDue(next) ];
    if (current === null && answer?.kind === "snoozed" && answer.untilMs > nowMs) {
        wakes.push(answer.untilMs);
    }
    const nextWakeMs = wakes.length > 0 ? Math.min(...wakes) : null;
    const isFinished = current === null && nextWakeMs === null;

    return { current, nextWakeMs, isFinished, isOver: isFinished && series.getLastEnd() <= nowMs };
}

/** The occurrences of a definition, with their due times and their ends. */
class Series {

    private readonly definition: ScheduleDefinition;
    private readonly zone: ReminderZone;
    /** The time of day of a start without a time, which the occurrences of a whole day keep. */
    private readonly timeOfDay: number;
    private readonly last: number;

    constructor(definition: ScheduleDefinition, context: ScheduleContext) {
        this.definition = definition;
        this.zone = context.zone;
        this.timeOfDay = definition.isAllDay ? context.allDayTime : 0;
        this.last = definition.rule ? definition.lastOccurrence : definition.start;
    }

    /** The due time: the days of the lead time taken on the local clock, then its minutes. */
    getDue(occurrence: number): number {
        const { days, minutes } = this.definition.leadTime;
        const localStart = occurrence + this.timeOfDay;
        return this.zone.toInstant(localStart - days * MINUTES_PER_DAY) - minutes * MS_PER_MINUTE;
    }

    /** The end of an occurrence as an instant, or its start without an end. */
    getEnd(occurrence: number): number {
        const { start, end } = this.definition;
        const localEnd = end === null ? occurrence + this.timeOfDay : occurrence + end - start;
        return this.zone.toInstant(localEnd);
    }

    /**
     * The end of the last occurrence as an instant: `Infinity` for a series without an end, and
     * `-Infinity` for a rule whose `UNTIL` comes before its first occurrence.
     */
    getLastEnd(): number {
        return Number.isFinite(this.last) ? this.getEnd(this.last) : this.last;
    }

    /** The latest occurrence whose due time has come by `nowMs`, or `null`. */
    getLatestDue(nowMs: number): number | null {
        const { days, minutes } = this.definition.leadTime;
        // A start whose due time has come lies before this bound, which a change of the clock
        // moves by a day at most.
        const bound = this.zone.toLocalMinutes(nowMs + minutes * MS_PER_MINUTE)
            + (days + 1) * MINUTES_PER_DAY - this.timeOfDay;
        let occurrence = this.getAtOrBefore(Math.min(bound, this.last));
        while (occurrence !== null && this.getDue(occurrence) > nowMs) {
            occurrence = this.getAtOrBefore(occurrence - 1);
        }
        return occurrence;
    }

    /** The earliest occurrence after a local time, or `null` past the end of the series. */
    getAfter(time: number): number | null {
        const { rule, start } = this.definition;
        const occurrence = rule ? getOccurrenceAfter(rule, start, time) : start;
        return occurrence > time && occurrence <= this.last ? occurrence : null;
    }

    private getAtOrBefore(time: number): number | null {
        const { rule, start } = this.definition;
        if (rule) {
            return getOccurrenceAtOrBefore(rule, start, time);
        }
        return start <= time ? start : null;
    }

}
