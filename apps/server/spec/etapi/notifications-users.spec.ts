import type { TriliumNotification } from "@triliumnext/commons";
import {
    becca, cls, getSql, initMessaging, notifications, options, reminders, user_homes,
    user_service, ws
} from "@triliumnext/core";
import { deleteReminderNotes } from "@triliumnext/core/src/test/notification_fixtures.js";
import type { Application } from "express";
import supertest from "supertest";
import {
    afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi
} from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import sql from "../../src/services/sql.js";
import { BUILT_IN, clearNotifications, raiseReminderCard } from "./notification_utils.js";
import { login } from "./utils.js";

const WRITTEN = Date.UTC(2026, 11, 14, 4);
const NOW = Date.UTC(2026, 11, 14, 9, 20);

let app: Application;
/** The token of the primary admin, and that of a member. */
let adminToken: string;
let memberToken: string;
let memberId: string;

describe("etapi/notifications of several users", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        adminToken = await login(app);
        reminders.getReminderService()?.stop();
        reminders.setReminderService(null);
        initMessaging({
            sendMessageToAllClients: () => {},
            sendMessageToClient: () => true,
            setClientMessageHandler: () => {}
        });
        ws.init();
        memberId = cls.initAsSystem(() => {
            const userId = user_service.createUser("etapi-notified", null, false);
            user_homes.ensureUserNotes(userId, "etapi-notified");
            return userId;
        });
        memberToken = cls.initAsUser(memberId, () =>
            etapiTokenService.createToken("Of the member").authToken);
        // A new token has neither flag of notifications.
        vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:read", "notifications:write" ]));
    });

    beforeEach(() => {
        vi.useFakeTimers({ now: NOW, toFake: [ "Date" ] });
        notifications.getNotificationService().stop();
        cls.initAsSystem(() => {
            clearNotifications();
            sql.transactional(() => {
                deleteReminderNotes();
                options.setOption("reminderTimeZone", "Etc/UTC");
            });
        });
    });

    afterEach(() => vi.useRealTimers());

    afterAll(() => cls.initAsSystem(() => user_service.deleteUser(memberId)));

    const raise = (token: string, id: string) => supertest(app).post("/etapi/notifications")
        .auth("etapi", token).send({ id, title: `Title of ${id}` }).expect(201);
    const list = (token: string, query = "") =>
        supertest(app).get(`/etapi/notifications${query}`).auth("etapi", token);
    const idsOf = ({ body }: { body: { notifications: TriliumNotification[] } }) =>
        body.notifications.map(({ id }) => id);

    it("shows and changes only what is for the owner of the token", async () => {
        await raise(adminToken, "of-admin");
        await raise(memberToken, "of-member");
        expect(idsOf(await list(adminToken).expect(200))).toEqual([ "of-admin" ]);
        expect(idsOf(await list(memberToken).expect(200))).toEqual([ "of-member" ]);

        await supertest(app).get("/etapi/notifications/of-admin").auth("etapi", memberToken)
            .expect(404);
        await supertest(app).delete("/etapi/notifications/of-admin").auth("etapi", memberToken);
        await supertest(app).delete("/etapi/notifications?all=true").auth("etapi", memberToken)
            .expect(200);
        expect(idsOf(await list(adminToken).expect(200))).toEqual([ "of-admin" ]);
    });

    it("wakes a request that waits only for a change of the owner's notifications", async () => {
        const { version } = (await list(memberToken).expect(200)).body;
        // The commit hook of `core_init.ts`, which the spec setup leaves empty.
        const { params } = getSql() as unknown as { params: { onTransactionCommit(): void } };
        const commitHook = vi.spyOn(params, "onTransactionCommit").mockImplementation(() => {
            setImmediate(() => ws.sendTransactionEntityChangesToAllClients());
        });
        let answered = false;
        const waiting = list(memberToken, `?version=${encodeURIComponent(version)}&wait=20`)
            .then((response) => {
                answered = true;
                return response;
            });
        await new Promise((resolve) => setTimeout(resolve, 200));
        await raise(adminToken, "of-admin");
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(answered).toBe(false);
        const raisedAt = performance.now();
        await raise(memberToken, "of-member");
        expect(idsOf(await waiting)).toEqual([ "of-member" ]);
        expect(performance.now() - raisedAt).toBeLessThan(5000);
        commitHook.mockRestore();
    });

    it("answers a request that waits with the rights that its user has by then", async () => {
        const { params } = getSql() as unknown as { params: { onTransactionCommit(): void } };
        const commitHook = vi.spyOn(params, "onTransactionCommit").mockImplementation(() => {
            setImmediate(() => ws.sendTransactionEntityChangesToAllClients());
        });
        const formerId = cls.initAsSystem(() => user_service.createUser("etapi-former", null, true));
        onTestFinished(() => {
            commitHook.mockRestore();
            cls.initAsSystem(() => user_service.deleteUser(formerId));
        });
        const formerToken = cls.initAsUser(formerId, () =>
            etapiTokenService.createToken("Of the former admin").authToken);
        const raiseForAdmins = (id: string) => cls.initAsSystem(() => sql.transactional(() =>
            notifications.getNotificationService().create({ id, title: id }, BUILT_IN)));

        raiseForAdmins("trilium:before");
        const { body } = await list(formerToken).expect(200);
        expect(idsOf({ body })).toEqual([ "trilium:before" ]);

        const waiting = list(formerToken, `?version=${encodeURIComponent(body.version)}&wait=20`)
            .then((response) => response);
        await new Promise((resolve) => setTimeout(resolve, 200));
        cls.initAsSystem(() => user_service.updateUser(formerId, { isAdmin: false }));
        raiseForAdmins("trilium:after");
        expect(idsOf(await waiting)).toEqual([]);
        expect(idsOf(await list(adminToken).expect(200)))
            .toEqual([ "trilium:after", "trilium:before" ]);
    });

    it("answers a reminder only for the owner of its note", async () => {
        const { note, card } = cls.initAsUser(memberId, () => raiseReminderCard(
            "2026-12-14 09:00", { writtenAtMs: WRITTEN, nowMs: NOW, zone: "Etc/UTC" }));
        expect(becca.allNotes[note.noteId]?.ownerId).toBe(memberId);

        const dismiss = (token: string) => supertest(app)
            .post(`/etapi/notifications/${card.id}/dismiss`)
            .auth("etapi", token).send({ raisedAt: card.raisedAt });
        const read = (token: string) => supertest(app)
            .get(`/etapi/notifications/${card.id}/reminder`).auth("etapi", token);
        await read(adminToken).expect(404);
        await dismiss(adminToken).expect(404);
        await read(memberToken).expect(200);
        await dismiss(memberToken).expect(200);
    });
});
