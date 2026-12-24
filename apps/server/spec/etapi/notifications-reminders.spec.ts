import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import {
    becca, cls, getSql, initMessaging, notifications, options, reminders, sql_init, ws
} from "@triliumnext/core";
import type BNote from "@triliumnext/core/src/becca/entities/bnote.js";
import { formatUtcDateTime } from "@triliumnext/core/src/services/notifications/model.js";
import { clearProgramAnswers } from "@triliumnext/core/src/services/reminders/answers.js";
import type ReminderService from "@triliumnext/core/src/services/reminders/service.js";
import { deleteReminderNotes } from "@triliumnext/core/src/test/notification_fixtures.js";
import {
    createReminderNote,
    raiseReminderCards
} from "@triliumnext/core/src/test/reminder_cards.js";
import type { Application } from "express";
import supertest from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import sql from "../../src/services/sql.js";
import {
    clearNotifications, peerRow, raiseAs, raiseReminderCard, setReadOnly, syncInRow
} from "./notification_utils.js";
import { login } from "./utils.js";

const ZONE = "Europe/Bucharest";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 06:00 on 14 December in the zone, when the reminders are written. */
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const NOW = DUE + 20 * MINUTE;
const REMINDERS = { kind: "built-in", name: REMINDER_PRODUCER_NAME } as const;

let app: Application;
let token: string;

describe("etapi/notifications, the answers to reminders", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        // `buildApp()` starts the channel forwarder, which raises notices of its own in between.
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        token = await login(app);
        // Stops the reminder service that `buildApp()` starts, whose timer raises and
        // withdraws cards.
        reminders.getReminderService()?.stop();
        reminders.setReminderService(null);
        // The notification listeners get the changes of a commit through `ws`, once it has a
        // messaging provider.
        initMessaging({
            sendMessageToAllClients: () => {},
            sendMessageToClient: () => true,
            setClientMessageHandler: () => {}
        });
        ws.init();
    });

    beforeEach(() => {
        vi.useFakeTimers({ now: NOW, toFake: [ "Date" ] });
        // A stopped service keeps no budget and starts no timer of sync or housekeeping.
        notifications.getNotificationService().stop();
        clearNotifications();
        clearProgramAnswers();
        cls.init(() => sql.transactional(() => {
            deleteReminderNotes();
            options.setOption("reminderTimeZone", ZONE);
            options.setOption("reminderAllDayTime", "09:00");
            options.setOption("notificationDisabledCategories", "[]");
        }));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        notifications.getNotificationService().stop();
    });

    it("reads the reminder of a card, and of no other notification", async () => {
        const { note, card } = raise("2026-12-14 09:00 snooze=5m askForReschedule | Call");
        const read = await getReminder(card.id).expect(200);
        expect(read.headers["cache-control"]).toBe("no-store");
        expect(read.body).toEqual({
            id: card.id, raisedAt: card.raisedAt, noteId: note.noteId, class: "reminder",
            occurrence: "2026-12-14T09:00", isWaiting: true, isHeld: true, snooze: "5m",
            asksForReschedule: true, isEntryDate: false, start: "2026-12-14 09:00",
            notifyBefore: "start", zone: ZONE
        });
        // A service that vouches for the card releases it.
        reminders.setReminderService({ isHeld: () => false } as unknown as ReminderService);
        try {
            expect((await getReminder(card.id).expect(200)).body.isHeld).toBe(false);
        } finally {
            reminders.setReminderService(null);
        }

        raiseAs(REMINDERS, { id: `${REMINDER_PRODUCER_NAME}:more`, title: "More reminders" });
        for (const id of [ "backup", `${REMINDER_PRODUCER_NAME}:unknownReminder00001`,
            `${REMINDER_PRODUCER_NAME}:more` ]) {
            expect((await getReminder(id).expect(404)).body.code, id).toBe("REMINDER_NOT_FOUND");
        }
        vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:write" ]));
        expect((await getReminder(card.id).expect(403)).body.code).toBe("PERMISSION_DENIED");
    });

    it("snoozes a card for the duration given, or for the one that the button suggests",
        async () => {
            const { note, card } = raise("2026-12-14 09:00 snooze=5m | Own");
            const snoozed = await snooze(card.id, { raisedAt: card.raisedAt, duration: "1h" })
                .expect(200);
            expect(snoozed.headers["cache-control"]).toBe("no-store");
            expect(snoozed.body).toEqual({ answer: "snoozed", occurrence: "2026-12-14T09:00",
                until: formatUtcDateTime(NOW + HOUR) });
            expect((await getNotification(card.id).expect(200)).body).toMatchObject({
                raisedAt: formatUtcDateTime(DUE + 1), state: "read" });
            expect(stateOf(note)).toContain(" snoozed ");

            const { card: own } = raise("2026-12-14 09:00 snooze=5m | Suggested");
            expect((await snooze(own.id, { raisedAt: own.raisedAt }).expect(200)).body.until)
                .toBe(formatUtcDateTime(NOW + 5 * MINUTE));
        });

    it("dismisses a card, and moves its reminder to a new date where it asks for one",
        async () => {
            const { note, card } = raise("2026-12-14 09:00 askForReschedule | Move");
            expect((await dismiss(card.id, { raisedAt: card.raisedAt, start: "2026-12-20 10:00" })
                .expect(200)).body).toEqual({ answer: "dismissed",
                occurrence: "2026-12-14T09:00", start: "2026-12-20 10:00" });
            expect(note.getOwnedLabelValue("reminder"))
                .toBe("2026-12-20 10:00 askForReschedule | Move");

            const own = raise("2026-12-14 09:00 askForReschedule | Own start");
            expect((await dismiss(own.card.id, { raisedAt: own.card.raisedAt,
                start: "2026-12-14 09:00" }).expect(200)).body)
                .toEqual({ answer: "dismissed", occurrence: "2026-12-14T09:00" });
            expect(own.note.getOwnedLabelValue("reminder"))
                .toBe("2026-12-14 09:00 askForReschedule | Own start");
            const { card: plain } = raise("2026-12-14 09:00 askForReschedule | Plain");
            expect((await dismiss(plain.id, { raisedAt: plain.raisedAt }).expect(200)).body)
                .toEqual({ answer: "dismissed", occurrence: "2026-12-14T09:00" });

            const refused = [
                [ "2026-12-14 09:00 | No new date", "2026-12-20", 409, "REMINDER_NO_RESCHEDULE" ],
                [ "2026-12-14 09:00 askForReschedule | Passed", "2026-12-14 08:00", 400,
                    "REMINDER_DATE_PASSED" ],
                [ "2026-12-14 09:00 -> 2026-12-15 10:00 askForReschedule | Long",
                    "9999-12-31 09:00", 400, "REMINDER_DATE_UNWRITABLE" ]
            ] as const;
            for (const [ reminder, start, status, code ] of refused) {
                const { card: waiting } = raise(reminder);
                expect((await dismiss(waiting.id, { raisedAt: waiting.raisedAt, start })
                    .expect(status)).body.code).toBe(code);
                expect((await getReminder(waiting.id).expect(200)).body.isWaiting).toBe(true);
            }
        });

    it("offers a new date only on the card scheduled last, of a reminder with both notifications",
        async () => {
            const late = Date.UTC(2026, 11, 14, 9, 40, 0);
            const cases = [
                [ "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=on askForReschedule", "end" ],
                [ "2026-12-14 10:00 -> 11:00 notifyBeforeEnd=2h askForReschedule", "start" ]
            ] as const;
            for (const [ value, asking ] of cases) {
                const note = createReminderNote(value, { writtenAtMs: WRITTEN });
                const cards = raiseReminderCards(note, { zone: ZONE, nowMs: late });
                const edges: string[] = [];
                for (const card of cards) {
                    const read = (await getReminder(card.id).expect(200)).body;
                    edges.push(read.notifyBefore);
                    expect(read.asksForReschedule, `${value}: ${read.notifyBefore}`)
                        .toBe(read.notifyBefore === asking);
                    if (read.notifyBefore !== asking) {
                        const refused = await dismiss(card.id,
                            { raisedAt: card.raisedAt, start: "2026-12-20 10:00" }).expect(409);
                        expect(refused.body.code).toBe("REMINDER_NO_RESCHEDULE");
                    }
                }
                expect(edges.sort()).toEqual([ "end", "start" ]);
            }
        });

    it("takes the generation that the list shows, as the list and the notification do",
        async () => {
            // A generation dated more than an hour ahead hides nothing.
            const { note, card } = raise("2026-12-14 09:00 | Ahead");
            syncInRow({ ...peerRow(card.id, NOW + 2 * HOUR, REMINDER_PRODUCER_NAME, "Ahead"),
                tag: card.tag, noteId: note.noteId, category: "reminder" });
            expect(listedRaisedAt(await list()).get(card.id)).toBe(card.raisedAt);
            expect((await getNotification(card.id).expect(200)).body.raisedAt)
                .toBe(card.raisedAt);
            expect((await getReminder(card.id).expect(200)).body.raisedAt).toBe(card.raisedAt);
            await snooze(card.id, { raisedAt: card.raisedAt }).expect(200);

            // A generation that a newer erasure covers is shown nowhere.
            const late = raise("2026-12-14 09:00 | Late").card;
            syncInRow({ ...peerRow(late.id, DUE + 10 * MINUTE, REMINDER_PRODUCER_NAME, "Newer"),
                tag: late.tag, noteId: late.noteId, category: "reminder" });
            cls.init(() => notifications.getNotificationService().dismiss(
                [ { id: late.id, raisedAt: formatUtcDateTime(DUE + 10 * MINUTE) } ], "handler"));
            expect(listedRaisedAt(await list()).has(late.id)).toBe(false);
            await getNotification(late.id).expect(404);
            expect((await getReminder(late.id).expect(404)).body.code).toBe("REMINDER_NOT_FOUND");
            expect((await snooze(late.id, { raisedAt: late.raisedAt }).expect(404)).body.code)
                .toBe("REMINDER_NOT_FOUND");
        });

    it("answers a card whose entry the list cannot keep, and finds nothing after", async () => {
        const { note, card } = raise("2026-12-14 09:00 | Off");
        cls.init(() => options.setOption("notificationDisabledCategories", "[\"reminder\"]"));
        await snooze(card.id, { raisedAt: card.raisedAt }).expect(200);
        expect(stateOf(note)).toContain(" snoozed ");
        expect((await snooze(card.id, { raisedAt: card.raisedAt }).expect(404)).body.code)
            .toBe("REMINDER_NOT_FOUND");
        await getReminder(card.id).expect(404);
    });

    it("answers a card that sync brought without its handler and its buttons", async () => {
        const { note, card } = raise("2026-12-14 09:00 | Synced");
        const raisedAtMs = DUE + 5 * MINUTE;
        syncInRow({ ...peerRow(card.id, raisedAtMs, REMINDER_PRODUCER_NAME, "Synced"),
            tag: card.tag, noteId: note.noteId, category: "reminder", type: "persistent",
            attentionLevel: "high" });
        const shown = (await getNotification(card.id).expect(200)).body;
        expect(shown).toMatchObject({ raisedAt: formatUtcDateTime(raisedAtMs) });
        expect(shown).not.toHaveProperty("handler");
        expect(shown).not.toHaveProperty("actions");

        expect((await snooze(card.id, { raisedAt: shown.raisedAt }).expect(200)).body)
            .toMatchObject({ answer: "snoozed", occurrence: "2026-12-14T09:00" });
        expect(stateOf(note)).toContain(" snoozed ");
    });

    it("refuses a body of another form before anything is read", async () => {
        const { card } = raise("2026-12-14 09:00 askForReschedule | Bodies");
        const { raisedAt } = card;
        const cases = [
            [ snooze, {}, "PROPERTY_VALIDATION_ERROR",
                "Validation failed on property 'raisedAt': mandatory, but not set." ],
            [ snooze, { raisedAt: "yesterday" }, "PROPERTY_VALIDATION_ERROR",
                "Validation failed on property 'raisedAt': has a wrong type, value or length." ],
            [ snooze, { raisedAt, duration: "0m" }, "PROPERTY_VALIDATION_ERROR",
                "Validation failed on property 'duration': is not a duration from 1m to 366d, "
                + "such as 10m, 1h30m or 2d." ],
            [ dismiss, { raisedAt, start: "tomorrow" }, "PROPERTY_VALIDATION_ERROR",
                "Validation failed on property 'start': is not a date, YYYY-MM-DD, with an "
                + "optional time, HH:mm." ],
            [ snooze, { raisedAt, start: "2026-12-20" }, "PROPERTY_NOT_ALLOWED",
                "Property 'start' is not allowed for this method." ],
            [ dismiss, { raisedAt, duration: "1h" }, "PROPERTY_NOT_ALLOWED",
                "Property 'duration' is not allowed for this method." ],
            [ dismiss, [ raisedAt ], "NOTIFICATION_INVALID_INPUT", undefined ]
        ] as const;
        for (const [ send, body, code, message ] of cases) {
            const refused = await send(card.id, body).expect(400);
            expect(refused.body.code, JSON.stringify(body)).toBe(code);
            if (message) {
                expect(refused.body.message).toBe(message);
            }
        }
        expect((await getReminder(card.id).expect(200)).body.isWaiting).toBe(true);

        // An ID that is no card's is refused before the body is read.
        for (const send of [ snooze, dismiss ]) {
            expect((await send("backup", {}).expect(404)).body.code).toBe("REMINDER_NOT_FOUND");
        }
    });

    it("finds no card waiting after an answer, and no card of another producer", async () => {
        const { card } = raise("2026-12-14 09:00 | Twice");
        await snooze(card.id, { raisedAt: card.raisedAt }).expect(200);
        expect((await snooze(card.id, { raisedAt: card.raisedAt }).expect(409)).body.code)
            .toBe("REMINDER_NOT_WAITING");

        const foreign = `${REMINDER_PRODUCER_NAME}:foreignCard000000001`;
        raiseAs({ kind: "built-in", name: "trilium:other" }, { id: foreign, title: "Other",
            raisedAt: formatUtcDateTime(DUE) });
        await getReminder(foreign).expect(404);
        expect((await dismiss(foreign, { raisedAt: formatUtcDateTime(DUE) }).expect(404)).body
            .code).toBe("REMINDER_NOT_FOUND");
    });

    it("reads the card of a due date, and refuses it once its task is closed", async () => {
        const { note, card } = raise("2026-12-14 | Invoice", "due");
        expect((await getReminder(card.id).expect(200)).body).toMatchObject({ class: "due",
            occurrence: "2026-12-14", isWaiting: true, start: "2026-12-14",
            notifyBefore: "start" });
        expect((await snooze(card.id, { raisedAt: card.raisedAt, duration: "1h" }).expect(200))
            .body.answer).toBe("snoozed");
        expect((await getReminder(card.id).expect(200)).body).toMatchObject({ class: "due",
            isWaiting: false, answer: "snoozed" });

        const closed = raise("2026-12-14 | Closed", "due");
        cls.init(() => closed.note.setLabel("taskState", "done"));
        const read = (await getReminder(closed.card.id).expect(200)).body;
        expect(read).toMatchObject({ class: "due", isWaiting: false });
        expect(read).not.toHaveProperty("answer");
        for (const refused of [ snooze(closed.card.id, { raisedAt: closed.card.raisedAt }),
            dismiss(closed.card.id, { raisedAt: closed.card.raisedAt }) ]) {
            expect((await refused.expect(409)).body.code).toBe("REMINDER_NOT_WAITING");
        }

        // Without its label, the card has no reminder, and no class.
        const gone = raise("2026-12-14 | Gone", "due");
        cls.init(() => gone.note.removeLabel("due"));
        expect((await getReminder(gone.card.id).expect(200)).body.class).toBeNull();
        expect(note.getOwnedLabelValue("due")).toBe("2026-12-14 | Invoice");
    });

    it("needs both notification flags of the token", async () => {
        const { card } = raise("2026-12-14 09:00 | Flags");
        const permissions = vi.spyOn(etapiTokenService, "getPermissions");
        permissions.mockReturnValue(new Set([ "notifications:read" ]));
        expect((await snooze(card.id, { raisedAt: card.raisedAt }).expect(403)).body.code)
            .toBe("PERMISSION_DENIED");
        permissions.mockReturnValue(new Set([ "notifications:write" ]));
        expect((await dismiss(card.id, { raisedAt: card.raisedAt }).expect(404)).body.code)
            .toBe("REMINDER_NOT_FOUND");
        permissions.mockRestore();
        expect((await getReminder(card.id).expect(200)).body.isWaiting).toBe(true);
    });

    it("refuses an answer on a database that is read-only or not initialized", async () => {
        const { card } = raise("2026-12-14 09:00 | Database");
        setReadOnly(true);
        try {
            expect((await snooze(card.id, { raisedAt: card.raisedAt }).expect(409)).body.code)
                .toBe("NOTIFICATION_READ_ONLY");
            await getReminder(card.id).expect(200);
        } finally {
            setReadOnly(false);
        }
        vi.spyOn(sql_init, "isDbInitialized").mockReturnValue(false);
        expect((await dismiss(card.id, { raisedAt: card.raisedAt }).expect(409)).body.code)
            .toBe("NOTIFICATION_NOT_INITIALIZED");
    });

    it("refuses the eleventh answer of programs in a minute", async () => {
        const cards = Array.from({ length: 11 }, (_, index) =>
            raise(`2026-12-14 09:00 | Card ${index}`).card);
        for (const card of cards.slice(0, 10)) {
            await snooze(card.id, { raisedAt: card.raisedAt }).expect(200);
        }
        const over = cards[10];
        expect((await snooze(over.id, { raisedAt: over.raisedAt }).expect(429)).body.code)
            .toBe("REMINDER_BUDGET");
        expect((await getReminder(over.id).expect(200)).body.isWaiting).toBe(true);
    });

    it("wakes a waiting list when an answer replaces a card", async () => {
        const { card } = raise("2026-12-14 09:00 | Waited for");
        const { version } = (await list().expect(200)).body;
        // The commit hook of `core_init.ts`, which the spec setup leaves empty.
        const { params } = getSql() as unknown as { params: { onTransactionCommit(): void } };
        vi.spyOn(params, "onTransactionCommit").mockImplementation(() => {
            void Promise.resolve().then(() => ws.sendTransactionEntityChangesToAllClients());
        });
        const waiting = list(`&version=${version}&wait=5`).then((res) => res);
        await new Promise((resolve) => setTimeout(resolve, 250));
        await snooze(card.id, { raisedAt: card.raisedAt }).expect(200);
        const woken = await waiting;
        expect(woken.status).toBe(200);
        expect(woken.body.version).not.toBe(version);
        expect(listedRaisedAt(woken).get(card.id)).toBe(formatUtcDateTime(DUE + 1));
    });

    it("keeps refusing a mark and an erasure of a card, and names the answers", async () => {
        const { card } = raise("2026-12-14 09:00 | Reserved");
        for (const refused of [
            await supertest(app).patch(`/etapi/notifications/${card.id}`)
                .auth("etapi", token, { type: "basic" }).send({ state: "seen" }).expect(400),
            await supertest(app).delete(`/etapi/notifications/${card.id}`)
                .auth("etapi", token, { type: "basic" }).expect(400)
        ]) {
            expect(refused.body.code).toBe("NOTIFICATION_RESERVED_NAME");
            expect(refused.body.message).toContain("A reminder is answered through the snooze "
                + "and dismiss routes of its notification.");
        }
    });
});

function raise(reminder: string, reminderClass?: "due") {
    return raiseReminderCard(reminder,
        { writtenAtMs: WRITTEN, nowMs: NOW, zone: ZONE, reminderClass });
}

function getReminder(id: string) {
    return supertest(app).get(`/etapi/notifications/${id}/reminder`)
        .auth("etapi", token, { type: "basic" });
}

function getNotification(id: string) {
    return supertest(app).get(`/etapi/notifications/${id}`)
        .auth("etapi", token, { type: "basic" });
}

function snooze(id: string, body: object) {
    return supertest(app).post(`/etapi/notifications/${id}/snooze`)
        .auth("etapi", token, { type: "basic" }).send(body);
}

function dismiss(id: string, body: object) {
    return supertest(app).post(`/etapi/notifications/${id}/dismiss`)
        .auth("etapi", token, { type: "basic" }).send(body);
}

/** The list of the category of reminders, with more of a query. */
function list(query = "") {
    return supertest(app).get(`/etapi/notifications?category=reminder${query}`)
        .auth("etapi", token, { type: "basic" });
}

/** The `raisedAt` of each notification of a list, by its ID. */
function listedRaisedAt(answer: supertest.Response): Map<string, string> {
    return new Map(answer.body.notifications.map(({ id, raisedAt }: { id: string;
        raisedAt: string }) => [ id, raisedAt ]));
}

/** The value of the state label of a note's reminder. */
function stateOf(note: BNote) {
    return cls.init(() => becca.getNoteOrThrow(note.noteId).getOwnedLabelValue("reminder:state"));
}
