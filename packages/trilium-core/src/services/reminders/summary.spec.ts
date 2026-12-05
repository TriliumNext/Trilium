import {
    type NotificationAttentionLevel,
    type NotificationCategory,
    REMINDER_PRODUCER_NAME,
    type WebSocketMessage
} from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import { getContext } from "../context.js";
import { formatUtcDateTime, getNotificationId } from "../notifications/model.js";
import NotificationService, { type NotificationProducer } from "../notifications/service.js";
import * as store from "../notifications/store.js";
import { getSql } from "../sql/index.js";
import { REMINDER_PRODUCER } from "./payload.js";
import ReminderAnnouncements from "./summary.js";

/** 09:00 in UTC. */
const NOW = Date.UTC(2026, 11, 14, 9, 0, 0);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const SCRIPT: NotificationProducer = { kind: "script", noteId: "root" };

let notifications: NotificationService;
let announcements: ReminderAnnouncements;
let sent: WebSocketMessage[];
/** The IDs whose cards the gate holds. */
let held: Set<string>;
/** The record as the database keeps it. */
let record: Set<string>;
let isRecordFailing: boolean;
let isCategoryOff: boolean;

beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: [ "Date", "setTimeout", "clearTimeout" ] });
    getContext().init(() => getSql().transactional(() => {
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    sent = [];
    held = new Set();
    record = new Set();
    isRecordFailing = false;
    isCategoryOff = false;
    startInstance();
});

afterEach(() => {
    notifications.stop();
    vi.useRealTimers();
});

describe("the summary of reminders", () => {
    it("counts the shown, pending, high reminders that no gate holds, however old", () => {
        const counted = [
            raise("trilium:reminders:old", NOW - 30 * DAY),
            raise("trilium:reminders:fresh", NOW),
            // The view shows a generation up to an hour ahead, as a clock ahead raises it.
            raise("trilium:reminders:ahead", NOW + 30 * MINUTE),
            raise("spec-script-reminder", NOW - DAY, { producer: SCRIPT })
        ];
        raise("trilium:reminders:held", NOW - DAY);
        held.add("trilium:reminders:held");
        const seen = raise("trilium:reminders:seen", NOW - DAY);
        getContext().init(() => store.writeMark(seen, "seen", NOW));
        raise("trilium:reminders:low", NOW - DAY, { attentionLevel: "low" });
        raise("trilium:reminders:general", NOW - DAY, { category: "general" });

        expect(announce()).toBe(4);
        expect(summaries()).toEqual([
            { type: "reminder-summary", id: expect.stringMatching(/^\w{16}$/u), count: 4 }
        ]);
        expect(record).toEqual(new Set(counted));
        // The summary writes no mark: seen and read stay the user's.
        expect(counted.filter((notificationId) => store.hasMark(notificationId, "seen")
            || store.hasMark(notificationId, "read"))).toEqual([]);
    });

    it("announces each generation once, also across a restart", () => {
        raise("trilium:reminders:a", NOW - DAY);
        expect(announce()).toBe(1);
        expect(announce()).toBe(0);

        startInstance();
        expect(announce()).toBe(0);
        raise("trilium:reminders:b", NOW - DAY);
        expect(announce()).toBe(1);
        expect(summaries().map(({ count }) => count)).toEqual([ 1, 1 ]);
    });

    it("counts a held card once it is released", () => {
        raise("trilium:reminders:a", NOW - DAY);
        held.add("trilium:reminders:a");
        expect(announce()).toBe(0);

        held.delete("trilium:reminders:a");
        expect(announce()).toBe(1);
    });

    it("cuts the record to the stored generations at each write", () => {
        record = new Set([ "trilium:reminders:gone:0mxmxahs0" ]);
        startInstance();
        expect(announcements.has("trilium:reminders:gone:0mxmxahs0")).toBe(true);

        const stored = raise("trilium:reminders:a", NOW - DAY);
        getContext().init(() => announcements.add([ stored ]));
        expect(record).toEqual(new Set([ stored ]));
    });

    it("sends nothing when the record cannot be written, and announces the cards later", () => {
        const card = raise("trilium:reminders:a", NOW - DAY);
        isRecordFailing = true;
        expect(() => announce()).toThrow("The disk is full.");
        expect(announcements.has(card)).toBe(false);
        expect(summaries()).toEqual([]);

        isRecordFailing = false;
        expect(announce()).toBe(1);
    });

    it("announces nothing while the category is off, and the cards once it is on again", () => {
        const card = raise("trilium:reminders:a", NOW - DAY);
        isCategoryOff = true;
        expect(announce()).toBe(0);
        expect(announcements.has(card)).toBe(false);
        expect(summaries()).toEqual([]);

        isCategoryOff = false;
        expect(announce()).toBe(1);
    });
});

describe("an alert and a summary", () => {
    it("announce a card once: a summary between its release and its alert takes the alert's place",
        () => {
            held.add("trilium:reminders:a");
            const card = raise("trilium:reminders:a", NOW);
            vi.advanceTimersByTime(0);
            expect(alerts()).toEqual([]);

            held.delete("trilium:reminders:a");
            getContext().init(() => notifications.releaseHeld([ card ]));
            expect(announce()).toBe(1);
            vi.advanceTimersByTime(0);
            expect(alerts()).toEqual([]);
        });

    it("announce a card once: no summary counts a card that alerted, after its ten minutes and "
        + "after a restart", () => {
        const card = raise("trilium:reminders:a", NOW);
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ card ]);
        expect(record).toEqual(new Set([ card ]));

        vi.setSystemTime(NOW + 15 * MINUTE);
        expect(announce()).toBe(0);
        startInstance();
        expect(announce()).toBe(0);
        expect(summaries()).toEqual([]);
    });

    it("give nothing for a card that alerted, then a restart within its ten minutes, then its "
        + "release", () => {
        const card = raise("trilium:reminders:a", NOW);
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ card ]);

        // A restart forgets the alerts of the notification service, and holds every card.
        startInstance();
        held.add("trilium:reminders:a");
        vi.setSystemTime(NOW + 5 * MINUTE);
        held.delete("trilium:reminders:a");
        getContext().init(() => notifications.releaseHeld([ card ]));
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ card ]);
        expect(announce()).toBe(0);
    });
});

/**
 * Builds the services of an instance with an empty memory: a notification service, whose gate holds
 * the cards that `held` names, and the record read from the database.
 */
function startInstance() {
    notifications?.stop();
    notifications = new NotificationService({
        store,
        transport: { send: (message) => sent.push(message), getClientCount: () => 1 },
        settings: { isCategoryOff: () => false },
        getLastSyncedBatchTime: () => 0
    });
    announcements = new ReminderAnnouncements({
        notifications,
        isCategoryOff: () => isCategoryOff,
        readAnnounced: () => new Set(record),
        writeAnnounced: (notificationIds) => {
            if (isRecordFailing) {
                throw new Error("The disk is full.");
            }
            record = new Set(notificationIds);
        },
        sendToClients: (message) => sent.push(message)
    });
    announcements.load();
    notifications.registerProducerGate(REMINDER_PRODUCER_NAME, {
        isHeld: ({ id }) => held.has(id),
        isAnnounced: ({ notificationId }) => announcements.has(notificationId),
        onAlerted: ({ notificationId }) => announcements.add([ notificationId ])
    });
}

/** Raises a high, persistent reminder, and returns its notification ID. */
function raise(id: string, raisedAtMs: number, {
    producer = REMINDER_PRODUCER,
    category = "reminder",
    attentionLevel = "high"
}: {
    producer?: NotificationProducer;
    category?: NotificationCategory;
    attentionLevel?: NotificationAttentionLevel;
} = {}) {
    getContext().init(() => notifications.create({
        id, raisedAt: formatUtcDateTime(raisedAtMs), category, type: "persistent",
        attentionLevel, title: "Spec"
    }, producer));
    return getNotificationId(id, raisedAtMs);
}

function announce() {
    return getContext().init(() => announcements.announce(Date.now()));
}

function summaries() {
    return sent.flatMap((message) => message.type === "reminder-summary" ? [ message ] : []);
}

function alerts() {
    return sent.flatMap((message) =>
        message.type === "notification-alert" ? [ message.notificationId ] : []);
}
