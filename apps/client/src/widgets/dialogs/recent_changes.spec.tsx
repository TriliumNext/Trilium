import type { RecentChangeRow } from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import { groupByDate, toTimelineGroups } from "./recent_changes";

describe("the timeline of recent changes", () => {
    it("puts a day where it first appears, with headers and keys that differ", () => {
        // Changes at 00:30, 00:15 and 00:00 UTC on December 20, made at +0200, -0500 and +0200.
        const groups = toTimelineGroups(groupByDate([
            change("a", "2026-12-20 02:30:00.000+0200"),
            change("b", "2026-12-19 19:15:00.000-0500"),
            change("c", "2026-12-20 02:00:00.000+0200")
        ]));
        expect(groups.map((group) => group.key)).toEqual([ "2026-12-20", "2026-12-19" ]);
        expect(groups.map((group) => group.items.map((item) => item.data.change.noteId)))
            .toEqual([ [ "a", "c" ], [ "b" ] ]);
        const keys = groups.flatMap((group) => group.items.map((item) => item.key));
        expect(new Set(keys).size).toBe(3);
    });

    it("keys apart two changes of a note at the same date", () => {
        const date = "2026-12-20 10:00:00.000+0200";
        const [ group ] = toTimelineGroups(groupByDate([ change("a", date), change("a", date) ]));
        expect(group.items.map((item) => item.key)).toEqual([ `a:${date}`, `a:${date}:1` ]);
        expect(group.items[0].timeTitle).toBe(date);
    });

    it("marks the row of a deleted note, which has no path to open", () => {
        const [ group ] = toTimelineGroups(groupByDate([
            { ...change("a", "2026-12-20 10:00:00.000+0200"), current_isDeleted: true }
        ]));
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
