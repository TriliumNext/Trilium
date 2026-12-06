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
    anchorId: null,
    start: "2026-12-14T09:00",
    recurrence: "RRULE:FREQ=WEEKLY",
    leadTime: { days: 1, minutes: 0 }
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
});
