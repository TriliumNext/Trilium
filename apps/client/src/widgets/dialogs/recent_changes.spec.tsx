import type { RecentChangeRow } from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import options from "../../services/options";
import { withTimeZone } from "../../test/time_zone";
import type { TimelineGrouping } from "../react/Timeline";
import { toTimelineGroups } from "./recent_changes";

describe("the timeline of recent changes", () => {
    it("puts a day where it first appears, with headers and keys that differ", () => {
        // Changes at 00:30, 00:15 and 00:00 UTC on December 20, made at +0200, -0500 and +0200.
        const groups = toTimelineGroups([
            change("a", "2026-12-20 02:30:00.000+0200"),
            change("b", "2026-12-19 19:15:00.000-0500"),
            change("c", "2026-12-20 02:00:00.000+0200")
        ], "day");
        expect(groups.map((group) => group.key)).toEqual([ "2026-12-20", "2026-12-19" ]);
        expect(groups.map((group) => group.items.map((item) => item.data.change.noteId)))
            .toEqual([ [ "a", "c" ], [ "b" ] ]);
        const keys = groups.flatMap((group) => group.items.map((item) => item.key));
        expect(new Set(keys).size).toBe(3);
    });

    it("groups by month or year where each first appears, with the date beside the time", () => {
        options.set("formattingLocale", "en-US");
        // Changes at 00:30, 00:15 and 00:00 UTC on January 1, made at +0200, -0500 and +0200.
        const rows = [
            change("a", "2027-01-01 02:30:00.000+0200"),
            change("b", "2026-12-31 19:15:00.000-0500"),
            change("c", "2027-01-01 02:00:00.000+0200"),
            change("d", "2026-11-30 10:00:00.000+0200")
        ];
        const summarize = (grouping: TimelineGrouping) => toTimelineGroups(rows, grouping).map(
            ({ key, label, items }) => [ key, label, items.map((item) => item.data.change.noteId) ]
        );
        expect(summarize("month")).toEqual([
            [ "2027-01", "January 2027", [ "a", "c" ] ],
            [ "2026-12", "December 2026", [ "b" ] ],
            [ "2026-11", "November 2026", [ "d" ] ]
        ]);
        expect(summarize("year")).toEqual([
            [ "2027", "2027", [ "a", "c" ] ],
            [ "2026", "2026", [ "b", "d" ] ]
        ]);

        withTimeZone("Europe/Bucharest", () => {
            const timeOf = (grouping: TimelineGrouping) => toTimelineGroups(rows, grouping)[0]
                .items[0].time?.replace(/\s/g, " ");
            expect(timeOf("day")).toBe("2:30 AM");
            expect(timeOf("year")).toBe("01/01/2027, 2:30 AM");
        });
    });

    it("keys apart two changes of a note at the same date", () => {
        const date = "2026-12-20 10:00:00.000+0200";
        const [ group ] = toTimelineGroups([ change("a", date), change("a", date) ], "day");
        expect(group.items.map((item) => item.key)).toEqual([ `a:${date}`, `a:${date}:1` ]);
        expect(group.items[0].timeTitle).toBe(date);
    });

    it("marks the row of a deleted note, which has no path to open", () => {
        const [ group ] = toTimelineGroups([
            { ...change("a", "2026-12-20 10:00:00.000+0200"), current_isDeleted: true }
        ], "day");
        expect(group.items[0].className).toBe("deleted-note");
        expect(group.items[0].data.notePath).toBeUndefined();
    });
});

function change(noteId: string, date: string): RecentChangeRow {
    return {
        noteId,
        date,
        utcDate: date,
        title: noteId,
        current_title: noteId,
        current_isDeleted: false,
        current_deleteId: "",
        current_isProtected: false
    };
}
