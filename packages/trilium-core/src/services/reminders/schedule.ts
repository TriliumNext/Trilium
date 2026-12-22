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

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import type { ReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { MINUTES_PER_DAY } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getOccurrenceAfter,
    getOccurrenceAtOrBefore,
    isSurelyWithinCount,
    SERIES_END_BOUND,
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
    /** Whether the lead time counts back from the start or from the end. */
    edge: ReminderEdge;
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

/** An occurrence for which a notification comes, with the instant at which it is due. */
export interface NextOccurrence {
    occurrence: number;
    dueMs: number;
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

/**
 * The next occurrence that `getReminderSchedule()` makes current at its own due time, not as the
 * return of a snooze, with that due time: after the latest occurrence due by now and after the
 * answered one. Each candidate is checked by rule 1 at its own due time, and of two occurrences
 * due at one instant the later one counts. `null` when no notification comes.
 */
export function findNextOccurrence(
    definition: ScheduleDefinition, context: ScheduleContext
): NextOccurrence | null {
    const series = new Series(definition, context);
    const { answer, nowMs, effectiveSinceMs } = context;
    let after = Math.max(series.getLatestDue(nowMs) ?? -Infinity,
        answer?.occurrence ?? -Infinity);
    if (isDueAtOwnEnd(definition, context.allDayTime)) {
        // An occurrence due at or before the cut ends at its due time, so rule 1 removes it.
        if (!Number.isFinite(effectiveSinceMs)) {
            return null;
        }
        after = Math.max(after, series.getLatestDue(effectiveSinceMs) ?? -Infinity);
    }

    let candidate = series.getAfter(after);
    while (candidate !== null && candidate < SERIES_END_BOUND) {
        const dueMs = series.getDue(candidate);
        const next = series.getAfter(candidate);
        const isReplaced = next !== null && series.getDue(next) <= dueMs;
        if (!isReplaced && series.getEnd(candidate) > Math.min(effectiveSinceMs, dueMs)) {
            return { occurrence: candidate, dueMs };
        }
        candidate = next;
    }
    return null;
}

/** The end of an occurrence as an instant, or its start for an event without an end. */
export function getEndTime(
    definition: ScheduleDefinition,
    occurrence: number,
    { zone, allDayTime }: Pick<ScheduleContext, "zone" | "allDayTime">
): number {
    return new Series(definition, { zone, allDayTime }).getEnd(occurrence);
}

/**
 * Whether every occurrence is due at its own end on the wall clock: no lead time, and the anchor
 * at the end as `Series.getEnd()` counts it.
 */
function isDueAtOwnEnd(definition: ScheduleDefinition, allDayTime: number) {
    const { start, end, isAllDay, leadTime } = definition;
    if (leadTime.days > 0 || leadTime.minutes > 0) {
        return false;
    }
    /* v8 ignore next -- `applyEndRules()` gives every all-day event an end */
    const lengthToEnd = end === null ? (isAllDay ? allDayTime : 0) : end - start;
    return getAnchorOffset(definition, allDayTime) === lengthToEnd;
}

/**
 * The local minutes from the start of an occurrence to the time that the lead time counts back
 * from: the start, or the end. For a start without a time, it is the all-day time of the first
 * day, or of the last day, the day before the midnight that ends the event.
 */
export function getAnchorOffset(
    definition: Pick<ScheduleDefinition, "start" | "end" | "isAllDay" | "edge">, allDayTime: number
): number {
    const { start, end, isAllDay, edge } = definition;
    if (edge === "start" || end === null) {
        return isAllDay ? allDayTime : 0;
    }
    if (!isAllDay) {
        return end - start;
    }
    const lastDay = Math.floor(end / MINUTES_PER_DAY) - 1;
    return lastDay * MINUTES_PER_DAY - start + allDayTime;
}

/** The instant at which an occurrence of the definition is due, as the schedule raises it. */
export function getDueTime(
    definition: ScheduleDefinition,
    occurrence: number,
    { zone, allDayTime }: Pick<ScheduleContext, "zone" | "allDayTime">
): number {
    return new Series(definition, { zone, allDayTime }).getDue(occurrence);
}

/**
 * Whether an occurrence of the definition overlaps the range, or has an advance time in it: its
 * anchor (the start, or the end for a notification about the end, at `allDayTime` for a start
 * without a time) minus the lead time, on the wall clock. The span of an occurrence excludes its
 * end and lasts at least a minute. Both ends of the range are local times, both included.
 */
export function matchesRange(
    definition: ScheduleDefinition, allDayTime: number, range: { from: number; to: number }
): boolean {
    const query = { byAdvanceTime: true, cutoff: null };
    return findOccurrenceInRange(definition, allDayTime, range, query) !== null;
}

/** The options of a query of the occurrences of a reminder. */
export interface OccurrenceQuery {
    /** Whether an occurrence is also found by its advance time. */
    byAdvanceTime: boolean;
    /** The earliest start that counts, a local time, or `null` for every start. */
    cutoff: number | null;
}

/**
 * The earliest occurrence of the definition whose span overlaps the range, or, with
 * `byAdvanceTime`, whose advance time lies in it, among those that start at or after the cutoff.
 * `null` for none. The spans and the advance times are those of `matchesRange()`.
 */
export function findOccurrenceInRange(
    definition: ScheduleDefinition, allDayTime: number, range: { from: number; to: number },
    { byAdvanceTime, cutoff }: OccurrenceQuery
): number | null {
    const { start, end, leadTime } = definition;
    // All occurrences have the same length, so the starts whose span overlaps the range are those
    // from `from - length + 1` to `to`.
    const length = end === null ? 1 : Math.max(1, end - start);
    let earliest = findFirstStart(definition, range.from - length + 1, range.to, cutoff);

    // A notification at the start lies inside the span; the span excludes the end.
    const isOutsideSpan = definition.edge === "end" || leadTime.days > 0 || leadTime.minutes > 0;
    if (byAdvanceTime && isOutsideSpan) {
        const offset = getAnchorOffset(definition, allDayTime)
            - leadTime.days * MINUTES_PER_DAY - leadTime.minutes;
        const advanced = findFirstStart(definition, range.from - offset, range.to - offset, cutoff);
        if (advanced !== null && (earliest === null || advanced < earliest)) {
            earliest = advanced;
        }
    }
    // A later candidate lies past the end of the series wherever the earlier one does.
    return earliest !== null && isWithinSeries(definition, earliest) ? earliest : null;
}

/**
 * The earliest start of the rule from `first` to `last`, both included, and at or after `cutoff`,
 * without the end of the series.
 */
function findFirstStart(
    { rule, start }: ScheduleDefinition, first: number, last: number, cutoff: number | null
) {
    const from = cutoff === null ? first : Math.max(first, cutoff);
    const occurrence = rule ? getOccurrenceAfter(rule, start, from - 1) : start;
    return occurrence >= from && occurrence <= last ? occurrence : null;
}

/** Whether an occurrence of the rule comes by the end of its series. */
function isWithinSeries(definition: ScheduleDefinition, occurrence: number) {
    const { rule, start } = definition;
    if (!rule) {
        return true;
    }
    if (rule.until !== null) {
        return occurrence <= rule.until;
    }
    // Reading `lastOccurrence` steps through a counted rule, so the bound is tried first.
    return isSurelyWithinCount(rule, start, occurrence) || occurrence <= definition.lastOccurrence;
}

/** The occurrences of a definition, with their due times and their ends. */
class Series {

    private readonly definition: ScheduleDefinition;
    private readonly zone: ReminderZone;
    /** The time of day of a start without a time, which the occurrences of a whole day keep. */
    private readonly timeOfDay: number;
    /** The local minutes from the start of an occurrence to the anchor of its due time. */
    private readonly anchorOffset: number;
    private readonly last: number;

    constructor(
        definition: ScheduleDefinition,
        context: Pick<ScheduleContext, "zone" | "allDayTime">
    ) {
        this.definition = definition;
        this.zone = context.zone;
        this.timeOfDay = definition.isAllDay ? context.allDayTime : 0;
        this.anchorOffset = getAnchorOffset(definition, context.allDayTime);
        this.last = definition.rule ? definition.lastOccurrence : definition.start;
    }

    /** The due time: the days of the lead time taken on the local clock, then its minutes. */
    getDue(occurrence: number): number {
        const { days, minutes } = this.definition.leadTime;
        const localAnchor = occurrence + this.anchorOffset;
        return this.zone.toInstant(localAnchor - days * MINUTES_PER_DAY) - minutes * MS_PER_MINUTE;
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
            + (days + 1) * MINUTES_PER_DAY - this.anchorOffset;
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
