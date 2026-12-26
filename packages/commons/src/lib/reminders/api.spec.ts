import { describe, expect, it } from "vitest";

import {
    formatReminderDefinition, isCoveredByAnswer, parseReminderDefinition, readReminderSearch
} from "./api.js";

describe("readReminderSearch", () => {
    it("reads each word once without case and accents, and refuses a search that is too long",
        () => {
            expect(readReminderSearch("  Café  CAFE\tdentist ")).toEqual([ "cafe", "dentist" ]);
            expect(readReminderSearch("   ")).toEqual([]);
            const ten = Array.from({ length: 10 }, (_, index) => `w${index}`);
            expect(readReminderSearch(ten.join(" "))).toEqual(ten);
            expect(readReminderSearch([ ...ten, "w10" ].join(" "))).toBeNull();
            expect(readReminderSearch(`café cafe ${ten.slice(1).join(" ")}`)).toHaveLength(10);
            const long = "a".repeat(1000);
            expect(readReminderSearch(` ${long} `)).toEqual([ long ]);
            expect(readReminderSearch(`${long}a`)).toBeNull();
        });
});

describe("isCoveredByAnswer", () => {
    it("covers the date of the card, the dates before the next one, or every date", () => {
        const dates = [ "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05" ];
        const covered = (answer: { isClosing: boolean; nextDate?: string }, time = "") => {
            const occurrence = `2026-12-03${time}`;
            return dates.filter((date) =>
                isCoveredByAnswer(`${date}${time}`, { occurrence, ...answer }));
        };
        for (const time of [ "", "T00:00", "T23:59" ]) {
            expect(covered({ isClosing: false }, time)).toEqual([ "2026-12-03" ]);
            expect(covered({ isClosing: true, nextDate: "2026-12-04" }, time))
                .toEqual([ "2026-12-02", "2026-12-03" ]);
            expect(covered({ isClosing: true, nextDate: "2026-12-05" }, time))
                .toEqual([ "2026-12-02", "2026-12-03", "2026-12-04" ]);
            expect(covered({ isClosing: true }, time)).toEqual(dates);
        }
    });
});

describe("the definition of a reminder", () => {
    it("names the longhand of a note, or its shorthand labels of one value, as it is", () => {
        expect(formatReminderDefinition("reminder", "aBcDeFgHiJkL", null))
            .toBe("reminder:aBcDeFgHiJkL");
        expect(formatReminderDefinition(
            "reminder", "aBcDeFgHiJkL", "2027-03-16 14:30 | Call the dentist"))
            .toBe("reminder:aBcDeFgHiJkL@2027-03-16 14:30 | Call the dentist");
        expect(formatReminderDefinition("due", "aBcDeFgHiJkL", null)).toBe("due:aBcDeFgHiJkL");

        expect(parseReminderDefinition("reminder:aBcDeFgHiJkL"))
            .toEqual({ reminderClass: "reminder", noteId: "aBcDeFgHiJkL", value: null });
        expect(parseReminderDefinition("due:aBcDeFgHiJkL"))
            .toEqual({ reminderClass: "due", noteId: "aBcDeFgHiJkL", value: null });
        // The note ID ends at the first `@`, and the value keeps every character after it.
        const value = " 2027-03-16 | a@b:c | d \n e ";
        for (const reminderClass of [ "reminder", "due" ] as const) {
            const text = formatReminderDefinition(reminderClass, "_root_x", value);
            expect(parseReminderDefinition(text), text)
                .toEqual({ reminderClass, noteId: "_root_x", value });
        }
    });

    it("refuses another form, an empty note ID and a value that is no shorthand", () => {
        for (const text of [ "", "reminder:", "reminder:@2027-03-16", "Reminder:n1",
            "note:n1@2027-03-16", " reminder:n1", "reminder:n1@", "reminder:n1@  ",
            "reminder:n1@off", "reminder:n1@ OFF ", "due", "due:", "Due:n1", "due:n1@off",
            "dueDate:n1", ":n1" ]) {
            expect(parseReminderDefinition(text), text).toBeNull();
        }
    });
});
