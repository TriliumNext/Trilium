import type { RecentChangeRow } from "@triliumnext/commons";
import { render } from "preact";
import { beforeAll, describe, expect, it } from "vitest";

import options from "../../services/options";
import { useTimeZone } from "../../test/time_zone";
import { ErasureItems, toTimelineGroups } from "./recent_changes";

describe("the erasure of deleted notes in the menu", () => {
    it("is offered to everyone but members", () => {
        const originalGlob = window.glob;
        const container = document.createElement("div");
        const countItems = (isAdmin?: boolean) => {
            window.glob = { ...originalGlob, currentUser: isAdmin === undefined ? undefined
                : { userId: "alice", username: "alice", isAdmin, avatarHue: 0 } };
            render(<ErasureItems deletedOnly onErased={() => {}} />, container);
            const count = container.querySelectorAll(".dropdown-item").length;
            render(null, container);
            return count;
        };
        try {
            expect(countItems()).toBe(2);
            expect(countItems(true)).toBe(2);
            expect(countItems(false)).toBe(0);
        } finally {
            window.glob = originalGlob;
        }
    });
});

describe("the timeline of recent changes", () => {
    useTimeZone("America/New_York");
    beforeAll(() => {
        options.set("formattingLocale", "en-US");
    });

    it("groups by the days of the browser's zone, as the times show, with keys that differ", () => {
        // Changes at 00:30, 00:15 and 00:00 UTC on December 20, made at +0200, -0500 and +0200.
        const groups = toTimelineGroups([
            change("a", "2026-12-20 02:30:00.000+0200"),
            change("b", "2026-12-19 19:15:00.000-0500"),
            change("c", "2026-12-20 02:00:00.000+0200")
        ], "day");
        expect(summarize(groups)).toEqual([
            [ "2026-12-19", "Saturday, December 19, 2026", [ "7:30 PM", "7:15 PM", "7:00 PM" ] ]
        ]);
        const keys = groups.flatMap((group) => group.items.map((item) => item.key));
        expect(new Set(keys).size).toBe(3);
    });

    it("groups by the months or years of the browser's zone, with the date beside the time", () => {
        // Changes at 06:00, 00:30 and 00:15 UTC on January 1, made at +0200, +0200 and -0500.
        const rows = [
            change("a", "2027-01-01 08:00:00.000+0200"),
            change("b", "2027-01-01 02:30:00.000+0200"),
            change("c", "2026-12-31 19:15:00.000-0500"),
            change("d", "2026-11-30 10:00:00.000+0200")
        ];
        expect(summarize(toTimelineGroups(rows, "month"))).toEqual([
            [ "2027-01", "January 2027", [ "01/01/2027, 1:00 AM" ] ],
            [ "2026-12", "December 2026", [ "12/31/2026, 7:30 PM", "12/31/2026, 7:15 PM" ] ],
            [ "2026-11", "November 2026", [ "11/30/2026, 3:00 AM" ] ]
        ]);
        expect(summarize(toTimelineGroups(rows, "year"))).toEqual([
            [ "2027", "2027", [ "01/01/2027, 1:00 AM" ] ],
            [ "2026", "2026",
                [ "12/31/2026, 7:30 PM", "12/31/2026, 7:15 PM", "11/30/2026, 3:00 AM" ] ]
        ]);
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

/** The key, the label and the times of each group. */
function summarize(groups: ReturnType<typeof toTimelineGroups>) {
    return groups.map(({ key, label, items }) =>
        [ key, label, items.map(({ time }) => time?.replace(/\s/g, " ")) ]);
}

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
