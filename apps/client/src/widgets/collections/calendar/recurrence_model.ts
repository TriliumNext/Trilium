/**
 * The recurrence of an event as the editor understands it, translated to and from the RRULE string
 * the `#recurrence` label stores (see event_builder.ts, which hands that string to FullCalendar).
 *
 * The editor models the everyday rules — "every day", "every 2 weeks on Mon and Fri, 10 times" —
 * and steps aside for everything else: a rule using any RRULE feature beyond them (BYMONTHDAY,
 * BYSETPOS, nth-weekday BYDAY, EXDATE lines, …) parses as {@link CustomRecurrence}, shown and
 * edited as the raw string, so a hand-written rule is never silently rewritten into less than it
 * said. Which rules are simple is decided by `parseSimpleRule()` of commons, which the reminder
 * service shares.
 */

import {
    formatLocalDate,
    MINUTES_PER_DAY
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    type Frequency,
    parseSimpleRule,
    type SimpleRule,
    WEEKDAY_CODES,
    type WeekdayCode
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";

/** A rule the structured fields can say in full. */
export interface SimpleRecurrence {
    frequency: Frequency;
    /** Every how many days/weeks/months/years; `1` for every one. */
    interval: number;
    /** Weekly only: the days the event falls on. Empty, the day of the start date carries it. */
    weekdays: WeekdayCode[];
    ends: RecurrenceEnd;
}

/**
 * When the repetition stops. An `until` whose date has not been picked yet is the empty string:
 * the choice of ending is made before the date naming it, and until the date arrives the rule is
 * stored as never ending.
 */
export type RecurrenceEnd =
    | { type: "never" }
    | { type: "until"; date: string }
    | { type: "count"; count: number };

/** A rule beyond the structured fields, kept as the string the label holds. */
export interface CustomRecurrence {
    kind: "custom";
    value: string;
}

export type ParsedRecurrence =
    | { kind: "none" }
    | { kind: "simple"; rule: SimpleRecurrence }
    | CustomRecurrence;

/**
 * Reads the `#recurrence` label into what the editor can edit. Never throws: whatever cannot be
 * carried by the structured fields — including a string that is not an RRULE at all — comes back
 * as custom, leaving the raw field to show exactly what the note holds.
 */
export function parseRecurrence(value: string | null | undefined): ParsedRecurrence {
    const trimmed = value?.trim();
    if (!trimmed) {
        return { kind: "none" };
    }

    const rule = parseSimpleRule(trimmed);
    return rule ? { kind: "simple", rule: toEditorRule(rule) } : { kind: "custom", value: trimmed };
}

/**
 * Writes the editor's state back to what the label should hold: an RRULE string, or `null` for a
 * value the label should not exist for — no repetition, or a custom field emptied out.
 */
export function serializeRecurrence(parsed: ParsedRecurrence): string | null {
    switch (parsed.kind) {
        case "none":
            return null;
        case "custom":
            return parsed.value.trim() || null;
        case "simple":
            return serializeSimpleRule(parsed.rule);
    }
}

/** The one RRULE line of a simple rule, spelling out only what differs from the defaults. */
function serializeSimpleRule({ frequency, interval, weekdays, ends }: SimpleRecurrence): string {
    const parts = [ `FREQ=${frequency}` ];

    if (interval > 1) {
        parts.push(`INTERVAL=${interval}`);
    }

    if (frequency === "WEEKLY" && weekdays.length > 0) {
        // In the week's own order, however the days were picked.
        const ordered = WEEKDAY_CODES.filter((code) => weekdays.includes(code));
        parts.push(`BYDAY=${ordered.join(",")}`);
    }

    if (ends.type === "until" && ends.date) {
        // The end of the picked day rather than its midnight, so "until June 5th" keeps June 5th.
        // Local time, like the DTSTART that `buildEvent()` writes: RFC 5545 requires the two to
        // match, and FullCalendar reads the whole rule as UTC when UNTIL is in UTC.
        parts.push(`UNTIL=${ends.date.replaceAll("-", "")}T235959`);
    } else if (ends.type === "count") {
        parts.push(`COUNT=${ends.count}`);
    }

    return `RRULE:${parts.join(";")}`;
}

/** The shared rule in the editor's model, which keeps only the date of `UNTIL`. */
function toEditorRule(
    { frequency, interval, weekdays, until, count }: SimpleRule
): SimpleRecurrence {
    let ends: RecurrenceEnd = { type: "never" };
    if (until !== null) {
        ends = { type: "until", date: formatLocalDate(Math.floor(until / MINUTES_PER_DAY)) };
    } else if (count !== null) {
        ends = { type: "count", count };
    }
    return { frequency, interval, weekdays, ends };
}
