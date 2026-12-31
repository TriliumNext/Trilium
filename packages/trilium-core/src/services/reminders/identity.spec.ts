import { parseReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import { describe, expect, it } from "vitest";

import { isValidEntityId } from "../utils/index.js";
import {
    getActivationAttributeId,
    getMarkAttributeId,
    getReminderKey,
    getReminderNotificationId,
    getStateAttributeId,
    type ReminderKeyInput
} from "./identity.js";

const BIRTHDAY: ReminderKeyInput = {
    reminderClass: "reminder",
    anchorId: null,
    start: "2026-12-14T09:00",
    recurrence: "RRULE:FREQ=WEEKLY",
    leadTime: { days: 1, minutes: 0 },
    end: null
};

describe("the identity of a reminder", () => {
    it("gives fixed values for fixed inputs", () => {
        const key = getReminderKey(BIRTHDAY);
        expect(key).toBe("Ti1BW4YRgX2k");
        expect(getReminderKey({ ...BIRTHDAY, anchorId: "838489393" })).toBe("uhX87rmcKZQv");

        const notificationId = getReminderNotificationId(
            { noteId: "johnSmith001", key, zone: "Europe/Bucharest", allDayTime: null });
        expect(notificationId).toBe("trilium:reminders:LqsYCpX8a1kYYuwOgOao");
        expect(notificationId).toHaveLength(38);
        expect(getReminderNotificationId(
            { noteId: "johnSmith001", key, zone: "Europe/Bucharest", allDayTime: "09:00" }))
            .toBe("trilium:reminders:9Q0Bszs1Ibp6oKWmpdgj");

        const line = Date.UTC(2026, 11, 13, 7);
        const rowIds = [
            getStateAttributeId("johnSmith001", key),
            getActivationAttributeId("johnSmith001", "longhand", true),
            getMarkAttributeId("johnSmith001", key, "2026-12-14T09:00", line, "read")
        ];
        expect(rowIds).toEqual([
            "GieUiK7DyuJXYuJhvRTp", "yk6TbAwluyhq8PmPaUka", "Y6mu35VnL5ANzPTt21AP"
        ]);
        expect(rowIds.every((rowId) => isValidEntityId(rowId) && rowId.length === 20)).toBe(true);
    });

    it("gives a new key to a new start, rule, lead time or anchor, the old one set back", () => {
        const key = getReminderKey(BIRTHDAY);
        const changed = [
            getReminderKey({ ...BIRTHDAY, start: "2026-12-14T09:30" }),
            getReminderKey({ ...BIRTHDAY, start: "2026-12-14" }),
            getReminderKey({ ...BIRTHDAY, recurrence: "RRULE:FREQ=DAILY" }),
            getReminderKey({ ...BIRTHDAY, recurrence: null }),
            getReminderKey({ ...BIRTHDAY, leadTime: { days: 0, minutes: 1440 } }),
            getReminderKey({ ...BIRTHDAY, anchorId: "838489393" })
        ];
        expect(new Set([ key, ...changed ]).size).toBe(7);
        expect(getReminderKey({ ...BIRTHDAY })).toBe(key);
    });

    it("gives one key to the same values written otherwise", () => {
        const key = getReminderKey(BIRTHDAY);
        expect(getReminderKey({ ...BIRTHDAY, recurrence: "  rrule:freq=weekly " })).toBe(key);
        const [ hour, minutes ] = [ "1h", "60m" ].map((text) => {
            const leadTime = parseReminderDuration(text, "lead") ?? BIRTHDAY.leadTime;
            return getReminderKey({ ...BIRTHDAY, leadTime });
        });
        expect(hour).toBe(minutes);
        expect(hour).not.toBe(key);
        expect(getReminderKey({ ...BIRTHDAY, recurrence: "" }))
            .toBe(getReminderKey({ ...BIRTHDAY, recurrence: null }));
    });

    it("gives the key of a notification about the end fixed values, apart from the start", () => {
        const meeting: ReminderKeyInput = {
            reminderClass: "reminder", anchorId: null, start: "2027-03-16T10:00", recurrence: null,
            leadTime: { days: 0, minutes: 0 }, end: "2027-03-16T11:30"
        };
        expect(getReminderKey(meeting)).toBe("9MjwJ3tk1lDC");
        expect(getReminderKey({ ...BIRTHDAY, end: "2026-12-14T10:00" })).toBe("HTXXopNQJpWE");
        expect(getReminderKey({
            reminderClass: "reminder", anchorId: null, start: "2027-01-01", recurrence: null,
            leadTime: { days: 30, minutes: 0 }, end: "2027-12-31"
        })).toBe("1I1UqiwnmF41");

        // Another end gives another key of the end; the start passes no end and keeps its key.
        expect(getReminderKey({ ...meeting, end: "2027-03-16T12:00" })).not.toBe("9MjwJ3tk1lDC");
        expect(getReminderKey({ ...meeting, end: null })).not.toBe("9MjwJ3tk1lDC");
        expect(getReminderKey({ ...BIRTHDAY, end: null })).toBe("Ti1BW4YRgX2k");
    });

    it("gives fixed attribute IDs to the records of the two edges", () => {
        expect([
            getActivationAttributeId("johnSmith001", "start", true),
            getActivationAttributeId("johnSmith001", "end", false),
            getActivationAttributeId("johnSmith001", "longhand", true)
        ]).toEqual([ "g0GQB3mCVxmMG4buTUK6", "RRTSXXpYXKp8c1FRXOJX", "yk6TbAwluyhq8PmPaUka" ]);
    });

    it("gives the reminders of each class fixed keys and IDs of their own", () => {
        const due: ReminderKeyInput = {
            reminderClass: "due", anchorId: null, start: "2026-12-25", recurrence: null,
            leadTime: { days: 0, minutes: 0 }, end: null
        };
        const rows: [ ReminderKeyInput, string ][] = [
            [ { ...due, reminderClass: "reminder" }, "6VS46iJNkCsQ" ],
            [ due, "gevispsAxOGp" ],
            [ { ...due, leadTime: { days: 1, minutes: 0 } }, "8Sf9WaJ4vZO5" ],
            [ { ...due, start: "2026-12-25T17:00", leadTime: { days: 0, minutes: 120 } },
                "oHXQXYMnGuTo" ],
            [ { ...BIRTHDAY, reminderClass: "due" }, "91bGl4kawp7O" ],
            [ { ...due, start: "2027-03-16T10:00", end: "2027-03-16T11:30" }, "2IMxB35Fcz8K" ]
        ];
        for (const [ input, key ] of rows) {
            expect(getReminderKey(input), JSON.stringify(input)).toBe(key);
        }

        const ids = [ "6VS46iJNkCsQ", "gevispsAxOGp" ].map((key) => getReminderNotificationId({
            noteId: "johnSmith001", key, zone: "Europe/Bucharest", allDayTime: "09:00" }));
        expect(ids).toEqual([
            "trilium:reminders:w8ZtCQuFaSbBuJbFkVEK", "trilium:reminders:wJ2ssVlOgPNxlhhUbODE"
        ]);
        expect(getStateAttributeId("johnSmith001", "gevispsAxOGp")).toBe("pD0ArPblJL17IzBwma9X");
    });

    it("gives fixed attribute IDs to the records of the class due and of a closing", () => {
        const rows: [ string, boolean, string ][] = [
            [ "due:longhand", true, "Qg9mVxj5g8Rc4jWPmtvy" ],
            [ "due:longhand", false, "nuGlYX60jRa3IZYYQl22" ],
            [ "due:start", true, "QOPXWqeSPVKv6945ElX9" ],
            [ "closing-began 2026-12-27T11:00:00.000Z", false, "ksrHkoVgdGlHGNU74Jfs" ],
            [ "closing-ended 2026-12-27T11:00:00.000Z 2026-12-28T11:00:00.000Z", false,
                "YiwQYckRIxVmPpWvy18v" ]
        ];
        for (const [ record, isInheritable, attributeId ] of rows) {
            expect(getActivationAttributeId("johnSmith001", record, isInheritable), record)
                .toBe(attributeId);
        }
    });
});
