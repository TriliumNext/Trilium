import { describe, expect, it } from "vitest";

import { getReminderZone, isKnownTimeZone, ReminderZone } from "./zone.js";

describe("ReminderZone", () => {
    it("counts a time in the gap of a spring change later by the length of the gap", () => {
        const bucharest = new ReminderZone("Europe/Bucharest");
        const inGap = bucharest.toInstant(localMinutes("2026-03-29T03:30"));
        expect(new Date(inGap).toISOString()).toBe("2026-03-29T01:30:00.000Z");
        expect(bucharest.toLocalMinutes(inGap)).toBe(localMinutes("2026-03-29T04:30"));

        const lordHowe = new ReminderZone("Australia/Lord_Howe");
        const inHalfHourGap = lordHowe.toInstant(localMinutes("2026-10-04T02:15"));
        expect(lordHowe.toLocalMinutes(inHalfHourGap)).toBe(localMinutes("2026-10-04T02:45"));
    });

    it("counts a day that the zone skipped as the day after it", () => {
        const apia = new ReminderZone("Pacific/Apia");
        expect(apia.toInstant(localMinutes("2011-12-30T09:00")))
            .toBe(apia.toInstant(localMinutes("2011-12-31T09:00")));
        expect(new Date(apia.toInstant(localMinutes("2011-12-29T09:00"))).toISOString())
            .toBe("2011-12-29T19:00:00.000Z");
    });

    it("counts a time that exists twice the first time", () => {
        const bucharest = new ReminderZone("Europe/Bucharest");
        expect(new Date(bucharest.toInstant(localMinutes("2026-10-25T03:30"))).toISOString())
            .toBe("2026-10-25T00:30:00.000Z");
    });

    it("converts times on both sides of a change with one store of offsets, in any order", () => {
        const before = { local: "2026-03-29T02:30", instant: "2026-03-29T00:30:00.000Z" };
        const after = { local: "2026-03-29T05:30", instant: "2026-03-29T02:30:00.000Z" };
        for (const order of [ [ before, after ], [ after, before ] ]) {
            const zone = new ReminderZone("Europe/Bucharest");
            for (const { local, instant } of [ ...order, ...order ]) {
                expect(new Date(zone.toInstant(localMinutes(local))).toISOString()).toBe(instant);
                expect(zone.toLocalMinutes(Date.parse(instant))).toBe(localMinutes(local));
            }
        }
        // A day without a change keeps one offset for all its instants.
        const zone = new ReminderZone("Europe/Bucharest");
        expect(zone.getOffsetMs(Date.parse("2026-12-14T00:00:00Z"))).toBe(2 * 60 * 60 * 1000);
        expect(zone.getOffsetMs(Date.parse("2026-12-14T23:59:00Z"))).toBe(2 * 60 * 60 * 1000);
    });

    it("knows only the zones of the runtime, and keeps one zone per name", () => {
        expect(isKnownTimeZone("Europe/Bucharest")).toBe(true);
        expect(isKnownTimeZone("UTC")).toBe(true);
        expect(isKnownTimeZone("")).toBe(false);
        expect(isKnownTimeZone("Mars/Olympus_Mons")).toBe(false);
        expect(getReminderZone("Europe/Bucharest")).toBe(getReminderZone("Europe/Bucharest"));
        expect(getReminderZone("Mars/Olympus_Mons")).toBeNull();
    });
});

/** A local time as minutes since 1970 on the wall clock. */
function localMinutes(text: string) {
    return Date.parse(`${text}:00Z`) / 60_000;
}
