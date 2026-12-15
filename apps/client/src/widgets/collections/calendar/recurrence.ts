/**
 * How often an event repeats in a week, which decides whether `#calendar:hideRoutineEvents` hides
 * it. The editor's model of a rule is in recurrence_model.ts.
 *
 * The startup loads this module through `attr_help.ts`, so it imports nothing.
 */

/**
 * How many days a week a timed event repeats on before `#calendar:hideRoutineEvents` hides it from
 * the views that summarize many days.
 */
export const ROUTINE_OCCURRENCES_PER_WEEK = 4;

/**
 * Returns how many days a week a `#recurrence` falls on, on average, summed over the RRULE lines
 * of a rule set. A daily rule counts its BYDAY days (all seven without them), a weekly one its
 * BYDAY days (one without them), both divided by INTERVAL. A rule repeating within a day counts
 * as `Infinity`, and a monthly or yearly one as `0`.
 */
export function occurrencesPerWeek(recurrence: string | null | undefined): number {
    let total = 0;
    for (const line of recurrence?.split(/\r?\n/) ?? []) {
        const rule = line.trim().replace(/^RRULE:/i, "");
        // Lines such as `EXDATE:…` carry a property name; a bare `FREQ=…` line is an RRULE.
        if (!rule || rule.includes(":")) {
            continue;
        }

        const params = new Map<string, string>();
        for (const part of rule.split(";")) {
            const eq = part.indexOf("=");
            if (eq > 0) {
                params.set(part.substring(0, eq).toUpperCase(), part.substring(eq + 1));
            }
        }

        const interval = parsePositiveInt(params.get("INTERVAL")) ?? 1;
        const byDay = params.get("BYDAY");
        const days = byDay ? byDay.split(",").length : undefined;
        switch (params.get("FREQ")?.toUpperCase()) {
            case "SECONDLY":
            case "MINUTELY":
            case "HOURLY":
                return Infinity;
            case "DAILY":
                total += (days ?? 7) / interval;
                break;
            case "WEEKLY":
                total += (days ?? 1) / interval;
                break;
        }
    }

    return total;
}

function parsePositiveInt(value: string | undefined): number | null {
    if (!value || !/^\d+$/.test(value)) {
        return null;
    }

    const parsed = parseInt(value, 10);
    return parsed >= 1 ? parsed : null;
}
