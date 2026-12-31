/**
 * @module
 *
 * The groups of the list of reminders: an item per entry, keyed by its notification ID, under the
 * days, months or years of the reminder zone, and the item _Now_ where the loaded entries reach
 * the clock.
 */

import {
    formatLocalDateTime, getWallClockNow
} from "@triliumnext/commons/src/lib/reminders/local_time.js";

import type { ReminderListItem } from "../../../services/reminder_list";
import { formatDateTime } from "../../../utils/formatters";
import {
    formatTimelineGroupLabel, formatTimelineTime, getTimelineGroupKey, groupTimelineItems,
    type TimelineGroup, type TimelineGrouping, type TimelineItem, type TimelineRange
} from "../../react/Timeline";

/** The key of the item _Now_, which no notification ID can be. */
export const NOW_KEY = "now";

/** What a row of the list draws: an entry, or _Now_ at the time of the page's clock. */
export type ReminderRow =
    | { kind: "entry"; entry: ReminderListItem }
    | { kind: "now"; timeMs: number };

/** Whether entries before the first loaded one, or after the last one, are not loaded yet. */
export interface LoadedEnds {
    hasMoreBefore: boolean;
    hasMoreAfter: boolean;
}

export interface ReminderGroupsOptions extends LoadedEnds {
    /** The reminder zone, in which the times are written and grouped. */
    zone: string;
    grouping: TimelineGrouping;
    /** The wall clock of the zone at an instant, as `formatLocalDateTime()` writes it. */
    getWallClock(timeMs: number): string;
    /** The entry that a jump went to, which shows the hover band for a moment. */
    targetId?: string | null;
}

/**
 * The groups of the timeline: the entries in their order, with _Now_ after those at or before
 * `nowMs` where the loaded entries reach the clock, each period of the zone in one group.
 */
export function buildReminderGroups(
    entries: readonly ReminderListItem[], nowMs: number, options: ReminderGroupsOptions
): TimelineGroup<ReminderRow>[] {
    const items = entries.map((entry) => toEntryItem(entry, options));
    const nowIndex = findNowIndex(entries, nowMs, options);
    if (nowIndex !== null) {
        items.splice(nowIndex, 0, toNowItem(nowMs, options));
    }
    const { grouping, getWallClock } = options;
    return groupTimelineItems(items,
        ({ data }) => getTimelineGroupKey(getWallClock(getRowTime(data)), grouping),
        (key) => formatTimelineGroupLabel(key, grouping));
}

/**
 * Where _Now_ goes among the entries, which are in their order: after those at or before `nowMs`.
 * `null` where the loaded entries do not reach the clock on both sides, each side with an entry
 * or with no more entries, as around a jump far from the clock.
 */
export function findNowIndex(
    entries: readonly ReminderListItem[], nowMs: number, { hasMoreBefore, hasMoreAfter }: LoadedEnds
): number | null {
    const after = entries.findIndex(({ timeMs }) => timeMs > nowMs);
    const index = after < 0 ? entries.length : after;
    const isReachedBefore = index > 0 || !hasMoreBefore;
    const isReachedAfter = index < entries.length || !hasMoreAfter;
    return isReachedBefore && isReachedAfter ? index : null;
}

/**
 * Whether _Now_ is below the items in view. `nowIndex` is its place among the items, or -1 where
 * the loaded entries do not reach the clock: _Now_ is then below when they are all at or before it.
 */
export function isNowBelow(
    nowIndex: number, range: TimelineRange | null, entries: readonly ReminderListItem[],
    nowMs: number
) {
    if (nowIndex >= 0) {
        return !!range && nowIndex > range.lastItem;
    }
    return entries.length > 0 && entries[0].timeMs <= nowMs;
}

/** The class of the dot of an entry: its status, and `snoozed` for a snooze that is its time. */
export function getReminderDotClass({ status, snoozedUntilMs }: ReminderListItem) {
    return status === "upcoming" && snoozedUntilMs !== null
        ? "reminder-dot-snoozed"
        : `reminder-dot-${status}`;
}

/**
 * The wall clocks of the reminder zone at the times of the list, each read once, as a reading
 * builds a formatter. A new zone forgets every time.
 */
export class WallClockCache {

    private zone = "";
    private readonly texts = new Map<number, string>();

    get(zone: string, timeMs: number) {
        if (zone !== this.zone) {
            this.zone = zone;
            this.texts.clear();
        }
        let text = this.texts.get(timeMs);
        if (text === undefined) {
            text = formatLocalDateTime(getWallClockNow(zone, timeMs), true);
            this.texts.set(timeMs, text);
        }
        return text;
    }

    /** Forgets the times that are not among `timesMs`, as those of entries no longer loaded. */
    retain(timesMs: Iterable<number>) {
        const kept = new Set(timesMs);
        for (const timeMs of this.texts.keys()) {
            if (!kept.has(timeMs)) {
                this.texts.delete(timeMs);
            }
        }
    }

}

/** A row of the list. It formats its time when the row is drawn, as few of many rows are. */
class ReminderRowItem implements TimelineItem<ReminderRow> {

    constructor(
        readonly key: string, readonly data: ReminderRow, readonly dotClass: string,
        readonly className: string | undefined, private readonly options: ReminderGroupsOptions
    ) {}

    /** The time column, in the reminder zone. */
    get time() {
        const { zone, grouping } = this.options;
        return formatTimelineTime(getRowTime(this.data), grouping, { timeZone: zone });
    }

    /** The full date and the time. */
    get timeTitle() {
        return formatDateTime(getRowTime(this.data), "full", "short",
            { timeZone: this.options.zone });
    }

}

function toEntryItem(entry: ReminderListItem, options: ReminderGroupsOptions) {
    return new ReminderRowItem(entry.id, { kind: "entry", entry }, getReminderDotClass(entry),
        entry.id === options.targetId ? "reminder-list-entry-target" : undefined, options);
}

function toNowItem(nowMs: number, options: ReminderGroupsOptions) {
    return new ReminderRowItem(NOW_KEY, { kind: "now", timeMs: nowMs }, "reminder-dot-now",
        "reminder-list-now", options);
}

function getRowTime(row: ReminderRow) {
    return row.kind === "entry" ? row.entry.timeMs : row.timeMs;
}
