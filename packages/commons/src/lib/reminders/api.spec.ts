import { describe, expect, it } from "vitest";

import { formatReminderDefinition, parseReminderDefinition } from "./api.js";

describe("the definition of a reminder", () => {
    it("names the longhand of a note, or its shorthand labels of one value, as it is", () => {
        expect(formatReminderDefinition("aBcDeFgHiJkL", null)).toBe("reminder:aBcDeFgHiJkL");
        expect(formatReminderDefinition("aBcDeFgHiJkL", "2027-03-16 14:30 | Call the dentist"))
            .toBe("reminder:aBcDeFgHiJkL@2027-03-16 14:30 | Call the dentist");

        expect(parseReminderDefinition("reminder:aBcDeFgHiJkL"))
            .toEqual({ noteId: "aBcDeFgHiJkL", value: null });
        // The note ID ends at the first `@`, and the value keeps every character after it.
        const value = " 2027-03-16 | a@b | c \n d ";
        expect(parseReminderDefinition(`reminder:_root_x@${value}`))
            .toEqual({ noteId: "_root_x", value });
        expect(parseReminderDefinition(formatReminderDefinition("n1", "2027-03-16")))
            .toEqual({ noteId: "n1", value: "2027-03-16" });
    });

    it("refuses another form, an empty note ID and a value that is no shorthand", () => {
        for (const text of [ "", "reminder:", "reminder:@2027-03-16", "Reminder:n1",
            "note:n1@2027-03-16", " reminder:n1", "reminder:n1@", "reminder:n1@  ",
            "reminder:n1@off", "reminder:n1@ OFF " ]) {
            expect(parseReminderDefinition(text), text).toBeNull();
        }
    });
});
