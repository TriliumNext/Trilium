/**
 * @module
 *
 * The reminder zone (design 4.3): local times turned into instants and back through
 * `Intl.DateTimeFormat`, with one kept formatter per zone. The offset of a UTC day is kept when
 * the first and the last instant of the day have the same offset; on the day of a change, the
 * formatter gives the offset of each instant. No zone changes twice within one UTC day.
 */

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

const zones = new Map<string, ReminderZone>();

/** A zone of the runtime, such as `Europe/Bucharest`. */
export class ReminderZone {

    private readonly formatter: Intl.DateTimeFormat;
    private readonly dayOffsets = new Map<number, number>();

    /** Throws a `RangeError` for a name that the runtime does not know. */
    constructor(readonly name: string) {
        this.formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: name,
            hourCycle: "h23",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "numeric",
            second: "numeric"
        });
    }

    /** The offset of the zone from UTC at an instant, in milliseconds. */
    getOffsetMs(instantMs: number): number {
        const day = Math.floor(instantMs / MS_PER_DAY);
        const kept = this.dayOffsets.get(day);
        if (kept !== undefined) {
            return kept;
        }

        const first = this.readOffset(day * MS_PER_DAY);
        if (this.readOffset((day + 1) * MS_PER_DAY - 1) !== first) {
            return this.readOffset(instantMs);
        }
        this.dayOffsets.set(day, first);
        return first;
    }

    /**
     * The instant of a local time, given in minutes since 1970 on the wall clock. A time that
     * exists twice counts the first time, and a time in a gap counts later by the length of the
     * gap, as a browser counts both.
     */
    toInstant(localMinutes: number): number {
        const localMs = localMinutes * MS_PER_MINUTE;
        const offsetBefore = this.getOffsetMs(localMs - MS_PER_DAY);
        const offsetAfter = this.getOffsetMs(localMs + MS_PER_DAY);
        const withOffsetBefore = localMs - offsetBefore;
        if (offsetBefore === offsetAfter || this.getOffsetMs(withOffsetBefore) === offsetBefore) {
            return withOffsetBefore;
        }

        const withOffsetAfter = localMs - offsetAfter;
        if (this.getOffsetMs(withOffsetAfter) === offsetAfter) {
            return withOffsetAfter;
        }
        // Neither offset fits a time in a gap, and the offset before the gap moves it later.
        return withOffsetBefore;
    }

    /** The local time of an instant, in minutes since 1970 on the wall clock. */
    toLocalMinutes(instantMs: number): number {
        return Math.floor((instantMs + this.getOffsetMs(instantMs)) / MS_PER_MINUTE);
    }

    private readOffset(instantMs: number): number {
        const parts: Record<string, number> = {};
        for (const part of this.formatter.formatToParts(instantMs)) {
            parts[part.type] = Number(part.value);
        }

        // `setUTCFullYear()` reads a year below 100 as written, where `Date.UTC()` adds 1900.
        const local = new Date(0);
        local.setUTCFullYear(parts.year, parts.month - 1, parts.day);
        local.setUTCHours(parts.hour, parts.minute, parts.second);
        return local.getTime() - Math.floor(instantMs / 1000) * 1000;
    }

}

/** Whether the runtime knows a zone. An empty name is no zone. */
export function isKnownTimeZone(name: string): boolean {
    return getReminderZone(name) !== null;
}

/** The kept zone of a name, or `null` for a name that the runtime does not know. */
export function getReminderZone(name: string): ReminderZone | null {
    if (!name) {
        return null;
    }

    let zone = zones.get(name);
    if (!zone) {
        try {
            zone = new ReminderZone(name);
        } catch {
            return null;
        }
        zones.set(name, zone);
    }
    return zone;
}
