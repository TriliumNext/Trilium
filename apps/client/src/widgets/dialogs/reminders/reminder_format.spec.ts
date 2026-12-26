import { describe, expect, it, vi } from "vitest";

vi.mock("../../../services/i18n", () => ({
    t: (_key: string, { start, end }: { start: string; end: string }) => `${start} → ${end}`
}));

import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";

import options from "../../../services/options";
import { useTimeZone } from "../../../test/time_zone";
import { describeDates, formatLocalTime } from "./reminder_format";

describe("the dates of a reminder, in a browser in Bucharest", () => {
    useTimeZone("Europe/Bucharest");

    it("writes the wall clock of the reminder as it is, also at a time that the browser skips",
        () => {
            options.set("formattingLocale", "en-US");
            expect(new Date(2027, 2, 28, 3, 30).getHours()).toBe(4);
            expect(plain(formatLocalTime(at("2027-03-28T03:30"), true)))
                .toBe("Mar 28, 2027, 3:30 AM");
            expect(plain(formatLocalTime(at("2027-03-28T03:30"), false))).toBe("Mar 28, 2027");

            const timed = (start: string, end: string | null) => plain(
                describeDates({ start: at(start), end: end ? at(end) : null, isAllDay: false }));
            expect(timed("2027-03-28T03:30", null)).toBe("Mar 28, 2027, 3:30 AM");
            expect(timed("2027-03-28T03:30", "2027-03-28T03:45"))
                .toBe("Mar 28, 2027, 3:30 AM → 3:45 AM");
            expect(timed("2027-03-27T23:30", "2027-03-28T03:15"))
                .toBe("Mar 27, 2027, 11:30 PM → Mar 28, 2027, 3:15 AM");
        });

    it("writes whole days by their last day", () => {
        options.set("formattingLocale", "en-US");
        const allDay = (start: string, end: string | null) => plain(
            describeDates({ start: at(start), end: end ? at(end) : null, isAllDay: true }));
        expect(allDay("2027-03-28", null)).toBe("Mar 28, 2027");
        expect(allDay("2027-03-28", "2027-03-29")).toBe("Mar 28, 2027");
        expect(allDay("2027-03-28", "2027-03-31")).toBe("Mar 28, 2027 → Mar 30, 2027");
    });
});

/** A formatted text with each space as a plain one, as ICU writes a narrow one before AM. */
function plain(text: string) {
    return text.replace(/\s/g, " ");
}

/** A local time in minutes from its text. */
function at(text: string) {
    const localTime = parseLocalDateTime(text);
    if (localTime === null) {
        throw new Error(`Not a local time: ${text}`);
    }
    return localTime;
}
