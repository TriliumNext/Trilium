import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ wallClockReads: 0 }));

vi.mock("@triliumnext/commons/src/lib/reminders/local_time.js", async (importOriginal) => {
    const original = await importOriginal<
        typeof import("@triliumnext/commons/src/lib/reminders/local_time.js")>();
    return {
        ...original,
        getWallClockNow: (zone: string, nowMs?: number) => {
            mocks.wallClockReads++;
            return original.getWallClockNow(zone, nowMs);
        }
    };
});

vi.mock("../../../utils/formatters", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../../utils/formatters")>();
    return { ...original, formatDateTime: vi.fn(original.formatDateTime) };
});

import type { ReminderListItem } from "../../../services/reminder_list";
import options from "../../../services/options";
import { listItem } from "../../../test/reminder_list_fixtures";
import { withTimeZone } from "../../../test/time_zone";
import { formatDateTime } from "../../../utils/formatters";
import type { TimelineGroup, TimelineGrouping } from "../../react/Timeline";
import {
    buildReminderGroups, findNowIndex, getReminderDotClass, isNowBelow, NOW_KEY,
    type ReminderGroupsOptions, type ReminderRow, WallClockCache
} from "./timeline_model";

const ZONE = "Europe/Bucharest";
const ENDS = { hasMoreBefore: false, hasMoreAfter: false };

describe("buildReminderGroups", () => {
    it("puts Now after the entries at or before the clock, where loaded entries reach it", () => {
        const entries = [ listItem("a", "2027-03-16T08:00"), listItem("b", "2027-03-16T09:00"),
            listItem("c", "2027-03-16T09:00"), listItem("d", "2027-03-16T10:00") ];
        const order = (now: string, ends = ENDS) => keysOf(build(entries, at(now), ends));
        expect(order("2027-03-16T08:59:59.999")).toEqual([ "a", NOW_KEY, "b", "c", "d" ]);
        // Entries are due at their own time, so Now passes them at their tick.
        expect(order("2027-03-16T09:00")).toEqual([ "a", "b", "c", NOW_KEY, "d" ]);
        expect(order("2027-03-16T09:00:00.001")).toEqual([ "a", "b", "c", NOW_KEY, "d" ]);

        expect(order("2027-03-16T07:00")).toEqual([ NOW_KEY, "a", "b", "c", "d" ]);
        expect(order("2027-03-16T11:00")).toEqual([ "a", "b", "c", "d", NOW_KEY ]);
        // More entries beyond the clock's end of the load leave the clock out of reach.
        expect(order("2027-03-16T07:00", { hasMoreBefore: true, hasMoreAfter: false }))
            .toEqual([ "a", "b", "c", "d" ]);
        expect(order("2027-03-16T11:00", { hasMoreBefore: false, hasMoreAfter: true }))
            .toEqual([ "a", "b", "c", "d" ]);
        expect(order("2027-03-16T09:30", { hasMoreBefore: true, hasMoreAfter: true }))
            .toEqual([ "a", "b", "c", NOW_KEY, "d" ]);
        expect(findNowIndex([], at("2027-03-16T09:30"), ENDS)).toBe(0);
        expect(findNowIndex([], at("2027-03-16T09:30"),
            { hasMoreBefore: true, hasMoreAfter: false })).toBeNull();
    });

    it("groups by the wall clock of the reminder zone, one group per period", () => {
        options.set("formattingLocale", "en-US");
        // 23:30 on 15 March and 00:30 on 16 March in Bucharest.
        const midnight = [ listItem("a", "2027-03-15T21:30"), listItem("b", "2027-03-15T22:30") ];
        expect(summarize(build(midnight, at("2027-03-15T20:00"), ENDS))).toEqual([
            [ "2027-03-15", "Monday, March 15, 2027", [ NOW_KEY, "a" ] ],
            [ "2027-03-16", "Tuesday, March 16, 2027", [ "b" ] ]
        ]);
        // The hour from 03:00 to 04:00 comes twice at the end of daylight saving time.
        const back = [ listItem("a", "2027-10-31T00:30"), listItem("b", "2027-10-31T01:30") ];
        const groups = build(back, at("2027-10-31T02:00"), ENDS);
        expect(summarize(groups)).toEqual([
            [ "2027-10-31", "Sunday, October 31, 2027", [ "a", "b", NOW_KEY ] ]
        ]);
        expect(groups[0].items.map((item) => plain(item.time))).toEqual([ "3:30 AM", "3:30 AM",
            "4:00 AM" ]);

        // A day that comes back joins its group, where it first appears.
        const texts = [ "2027-04-04T00:30", "2027-04-03T23:30", "2027-04-04T00:10" ];
        const comeBack = [ listItem("a", "2027-04-04T03:30"), listItem("b", "2027-04-04T03:40"),
            listItem("c", "2027-04-04T03:50") ];
        const byWallClock = buildReminderGroups(comeBack, at("2027-04-04T02:00"), {
            zone: "UTC", grouping: "day", hasMoreBefore: true, hasMoreAfter: true,
            getWallClock: (timeMs) => texts[comeBack.findIndex((entry) => entry.timeMs === timeMs)]
        });
        expect(summarize(byWallClock).map(([ key, , keys ]) => [ key, keys ])).toEqual([
            [ "2027-04-04", [ "a", "c" ] ],
            [ "2027-04-03", [ "b" ] ]
        ]);
    });

    it("moves an entry that a snooze takes across the end of a month, with its times", () => {
        options.set("formattingLocale", "en-US");
        const before = listItem("a", "2027-03-31T20:00");
        const after = listItem("a", "2027-03-31T21:30", { snoozedUntilMs: at("2027-03-31T21:30") });
        const show = (entry: ReminderListItem) => build([ entry ], at("2027-03-31T19:00"),
            { hasMoreBefore: true, hasMoreAfter: true }, "month").map(({ key, items }) => [
            key, items.map((item) => [ shortKey(item.key), plain(item.time),
                plain(item.timeTitle), item.dotClass ]) ]);
        expect(show(before)).toEqual([ [ "2027-03", [
            [ "a", "03/31/2027, 11:00 PM", "Wednesday, March 31, 2027 at 11:00 PM",
                "reminder-dot-upcoming" ]
        ] ] ]);
        expect(show(after)).toEqual([ [ "2027-04", [
            [ "a", "04/01/2027, 12:30 AM", "Thursday, April 1, 2027 at 12:30 AM",
                "reminder-dot-snoozed" ]
        ] ] ]);
    });

    it("writes the time of an item for each grouping in the reminder zone, also at a time that "
        + "the browser's clock skips", () => {
        options.set("formattingLocale", "en-US");
        withTimeZone("Europe/Bucharest", () => {
            expect(new Date(2027, 2, 28, 3, 30).getHours()).toBe(4);
            const entry = listItem("a", "2027-03-28T03:30");
            const cache = new WallClockCache();
            for (const [ grouping, time ] of [ [ "day", "3:30 AM" ],
                [ "month", "03/28/2027, 3:30 AM" ], [ "year", "03/28/2027, 3:30 AM" ] ] as const) {
                const [ group ] = buildReminderGroups([ entry ], at("2027-03-28T01:00"), {
                    zone: "UTC", grouping, hasMoreBefore: false, hasMoreAfter: true,
                    getWallClock: (timeMs) => cache.get("UTC", timeMs)
                });
                expect(group.key, grouping).toBe("2027-03-28".substring(0,
                    { day: 10, month: 7, year: 4 }[grouping]));
                const item = group.items.find(({ key }) => key === entry.id);
                expect(plain(item?.time), grouping).toBe(time);
                expect(plain(item?.timeTitle), grouping).toBe("Sunday, March 28, 2027 at 3:30 AM");
            }
            const now = buildReminderGroups([ entry ], at("2027-03-28T03:10"), {
                zone: "UTC", grouping: "day", ...ENDS,
                getWallClock: (timeMs) => cache.get("UTC", timeMs)
            })[0].items[0];
            expect([ now.key, plain(now.time), now.dotClass, now.className ])
                .toEqual([ NOW_KEY, "3:10 AM", "reminder-dot-now", "reminder-list-now" ]);
        });
    });

    it("writes the times of an entry when its row reads them", () => {
        options.set("formattingLocale", "en-US");
        const entries = Array.from({ length: 50 }, (_, index) =>
            listItem(`e${index}`, `2027-03-16T08:${String(index).padStart(2, "0")}`));
        const format = vi.mocked(formatDateTime);
        format.mockClear();
        const [ { items } ] = build(entries, at("2027-03-16T07:00"), ENDS);
        expect(items).toHaveLength(51);
        // The label of the group is the one text that every load needs.
        expect(format).toHaveBeenCalledTimes(1);
        expect([ items[1].time, items[1].timeTitle ].map(plain))
            .toEqual([ "10:00 AM", "Tuesday, March 16, 2027 at 10:00 AM" ]);
        expect(format).toHaveBeenCalledTimes(3);
    });

    it("marks the entry that a jump went to", () => {
        const entries = [ listItem("a", "2027-03-16T08:00"), listItem("b", "2027-03-16T10:00") ];
        const cache = new WallClockCache();
        const groups = buildReminderGroups(entries, at("2027-03-16T09:00"), {
            zone: ZONE, grouping: "day", ...ENDS, targetId: entries[1].id,
            getWallClock: (timeMs) => cache.get(ZONE, timeMs)
        });
        expect(groups[0].items.map((item) => [ shortKey(item.key), item.className ])).toEqual([
            [ "a", undefined ], [ NOW_KEY, "reminder-list-now" ],
            [ "b", "reminder-list-entry-target" ]
        ]);
    });

    it("names the status of each entry in the class of its dot", () => {
        const dot = (overrides: Partial<ReminderListItem>) =>
            getReminderDotClass(listItem("a", "2027-03-16T09:00", overrides));
        expect([ dot({}), dot({ status: "overdue" }), dot({ status: "dismissed" }),
            dot({ status: "off" }), dot({ snoozedUntilMs: at("2027-03-16T09:00") }),
            dot({ status: "overdue", snoozedUntilMs: at("2027-03-16T09:00") }) ]).toEqual([
            "reminder-dot-upcoming", "reminder-dot-overdue", "reminder-dot-dismissed",
            "reminder-dot-off", "reminder-dot-snoozed", "reminder-dot-overdue"
        ]);
    });
});

describe("isNowBelow", () => {
    it("places Now by the items in view, or by the loaded entries where Now is not among them",
        () => {
            const entries = [ listItem("a", "2027-03-16T08:00"),
                listItem("b", "2027-03-16T10:00") ];
            const range = (firstItem: number, lastItem: number) =>
                ({ firstItem, lastItem, itemCount: 3, reachableCount: 3 });
            const now = at("2027-03-16T09:00");
            expect(isNowBelow(1, range(2, 2), entries, now)).toBe(false);
            expect(isNowBelow(1, range(0, 0), entries, now)).toBe(true);
            expect(isNowBelow(1, null, entries, now)).toBe(false);

            // Every loaded entry after the clock, as after a jump into the future.
            expect(isNowBelow(-1, range(0, 1), entries, at("2027-03-16T07:00"))).toBe(false);
            // Every loaded entry at or before the clock.
            expect(isNowBelow(-1, range(0, 1), entries, at("2027-03-16T11:00"))).toBe(true);
            expect(isNowBelow(-1, range(0, 1), entries, at("2027-03-16T08:00"))).toBe(true);
            expect(isNowBelow(-1, null, [], now)).toBe(false);
        });
});

describe("WallClockCache", () => {
    it("reads each time once, forgets the times it no longer needs, and all of them for a new zone",
        () => {
            const cache = new WallClockCache();
            mocks.wallClockReads = 0;
            const time = at("2027-03-15T22:30");
            expect(cache.get(ZONE, time)).toBe("2027-03-16T00:30");
            expect(cache.get(ZONE, time)).toBe("2027-03-16T00:30");
            expect(mocks.wallClockReads).toBe(1);

            cache.retain([]);
            expect(cache.get(ZONE, time)).toBe("2027-03-16T00:30");
            expect(mocks.wallClockReads).toBe(2);
            cache.retain([ time ]);
            expect(cache.get(ZONE, time)).toBe("2027-03-16T00:30");
            expect(mocks.wallClockReads).toBe(2);

            expect(cache.get("UTC", time)).toBe("2027-03-15T22:30");
            expect(cache.get(ZONE, time)).toBe("2027-03-16T00:30");
            expect(mocks.wallClockReads).toBe(4);
        });
});

function build(
    entries: ReminderListItem[], nowMs: number, ends: Pick<ReminderGroupsOptions,
        "hasMoreBefore" | "hasMoreAfter">, grouping: TimelineGrouping = "day"
) {
    const cache = new WallClockCache();
    return buildReminderGroups(entries, nowMs, {
        zone: ZONE, grouping, ...ends, getWallClock: (timeMs) => cache.get(ZONE, timeMs)
    });
}

function keysOf(groups: TimelineGroup<ReminderRow>[]) {
    return groups.flatMap(({ items }) => items.map(({ key }) => shortKey(key)));
}

function summarize(groups: TimelineGroup<ReminderRow>[]) {
    return groups.map(({ key, label, items }) => [ key, label,
        items.map((item) => shortKey(item.key)) ]);
}

/** The name of an entry's ID from `listItem()`, or the key of Now. */
function shortKey(key: string) {
    return key === NOW_KEY ? key : key.replace("trilium:reminders:", "").replace(/0+$/, "");
}

/** A UTC time such as `2027-03-16T09:00` in milliseconds. */
function at(time: string) {
    return Date.parse(`${time}Z`);
}

/** A formatted text with each space as a plain one, as ICU writes a narrow one before AM. */
function plain(text: string | undefined) {
    return text?.replace(/\s/g, " ");
}
