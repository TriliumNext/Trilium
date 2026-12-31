import { becca, cls, notifications, options, sql_init } from "@triliumnext/core";
import {
    formatUtcDateTime, NotificationError
} from "@triliumnext/core/src/services/notifications/model.js";
import protectedSessionService from "@triliumnext/core/src/services/protected_session.js";
import { once } from "events";
import type { Application } from "express";
import { type AddressInfo, connect } from "net";
import supertest from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import sql from "../../src/services/sql.js";
import {
    BUILT_IN, clearNotifications, createProtectedNote, DATA_KEY, getById, HOUR, peerRow, raiseAs,
    setReadOnly, spyOnOutput, storePeerToken, syncInRow
} from "./notification_utils.js";
import { login } from "./utils.js";

let app: Application;
let tokenA: string;
let tokenB: string;
/** The producers of the two tokens: `etapi:<etapiTokenId>`. */
let producerA: string;
let producerB: string;

describe("etapi/notifications", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        // `buildApp()` starts the channel forwarder, which raises notices of its own in between.
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        tokenA = await login(app);
        tokenB = await login(app);
        producerA = `etapi:${tokenA.split("_")[0]}`;
        producerB = `etapi:${tokenB.split("_")[0]}`;
    });

    beforeEach(() => {
        // A stopped service keeps no budget and starts no timer of sync or housekeeping.
        notifications.getNotificationService().stop();
        clearNotifications();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        protectedSessionService.resetDataKey();
        notifications.getNotificationService().stop();
        cls.init(() => options.setOption("notificationDisabledCategories", "[]"));
    });

    it("raises a notification as its token, and answers a raise sent again with the stored one",
        async () => {
            const raisedAt = formatUtcDateTime(Date.now() - 60_000);
            const body = { id: "spec-raise", tag: "spec", title: "Spec title", raisedAt };

            const created = await post(tokenA, body).expect(201);
            expect(created.headers["cache-control"]).toBe("no-store");
            expect(created.body).toEqual({
                id: "spec-raise", raisedAt, updatedAt: raisedAt, state: "pending",
                type: "standard", category: "general", attentionLevel: "medium",
                producer: producerA, tag: "spec", title: "Spec title"
            });

            // At once, then with the budget of the token used up and with its category off.
            await expectStoredAnswer(tokenA, body, created.body);
            for (let index = 0; index < 29; index++) {
                await post(tokenA, { id: `spec-budget-${index}`, title: "Spec" }).expect(201);
            }
            const overBudget = await post(tokenA, { id: "spec-budget-29", title: "Spec" })
                .expect(429);
            expect(overBudget.body.code).toBe("NOTIFICATION_BUDGET");
            await expectStoredAnswer(tokenA, body, created.body);

            cls.init(() => options.setOption("notificationDisabledCategories", "[\"general\"]"));
            await expectStoredAnswer(tokenA, body, created.body);
            const off = await post(tokenB, { id: "spec-off", title: "Spec" }).expect(409);
            expect(off.body.code).toBe("NOTIFICATION_CATEGORY_OFF");
        });

    it("gives no private text, and keeps it through a raise sent again and a change", async () => {
        const noteId = createProtectedNote();
        protectedSessionService.resetDataKey();
        const raisedAt = formatUtcDateTime(Date.now() - 60_000);
        const body = {
            id: "spec-private", noteId, title: "specPrivateTitle",
            description: "specPrivateDescription", raisedAt
        };

        const service = notifications.getNotificationService();
        const viewCalls = [
            vi.spyOn(service, "create"), vi.spyOn(service, "update"), vi.spyOn(service, "getById")
        ];
        const created = await post(tokenA, body).expect(201);
        expect(created.body).toMatchObject({ id: "spec-private", noteId, sensitive: true });

        // During a protected session, a raise sent again writes no private text.
        protectedSessionService.setDataKey(DATA_KEY);
        await expectStoredAnswer(tokenA, body, created.body);
        expect(sql.getValue("SELECT COUNT(*) FROM notification_private_texts")).toBe(0);

        const raised = await post(tokenA, { ...body, id: "spec-private-2", raisedAt: undefined })
            .expect(201);
        const read = await get(tokenA, "spec-private-2").expect(200);
        const changed = await patch(tokenA, "spec-private-2", { title: "specPrivateNewTitle" })
            .expect(200);
        for (const answer of [ created.body, raised.body, read.body, changed.body ]) {
            expect(answer.sensitive).toBe(true);
            expect(JSON.stringify(answer)).not.toContain("specPrivate");
        }
        // Every call of the service by a route asks for a view without the private text.
        for (const spy of viewCalls) {
            expect(spy).toHaveBeenCalled();
            for (const args of spy.mock.calls) {
                expect(args.at(-1)).toMatchObject({ isPublicOnly: true });
            }
        }
        expect(getById("spec-private-2")).toMatchObject({
            protectedTitle: "specPrivateNewTitle", protectedDescription: "specPrivateDescription"
        });
    });

    it("answers a raise that stores nothing with its reason", async () => {
        const raisedAt = formatUtcDateTime(Date.now() - 60_000);
        await post(tokenA, { id: "spec-gone", title: "Spec", raisedAt }).expect(201);
        await remove(tokenA, "spec-gone").expect(204);
        const dismissed = await post(tokenA, { id: "spec-gone", title: "Spec", raisedAt })
            .expect(409);
        expect(dismissed.body.code).toBe("NOTIFICATION_DISMISSED");

        await post(tokenA, { id: "spec-late", title: "Spec", raisedAt }).expect(201);
        const older = formatUtcDateTime(Date.now() - 120_000);
        const late = await post(tokenA, { id: "spec-late", title: "Spec", raisedAt: older })
            .expect(409);
        expect(late.body.code).toBe("NOTIFICATION_SUPERSEDED");
    });

    it("raises a notification whose link names a note of this instance", async () => {
        const created = await post(tokenA, { id: "spec-link", link: "#root" }).expect(201);
        expect(created.body).toMatchObject({ id: "spec-link", link: "#root" });
        expect(getById("spec-link")).toMatchObject({ link: "#root" });
    });

    it("leaves another token's notification as it is when a raise repeats its id and raisedAt",
        async () => {
            const noteId = createProtectedNote();
            const raisedAt = formatUtcDateTime(Date.now() - 60_000);
            const created = await post(tokenB, { id: "spec-owned", title: "Spec B", raisedAt })
                .expect(201);
            await patch(tokenB, "spec-owned", { state: "seen" }).expect(200);
            const before = getStoredState("spec-owned");

            const answer = await post(tokenA,
                { id: "spec-owned", raisedAt, noteId, title: "Spec A" }).expect(200);
            expect(answer.body).toEqual({ ...created.body, state: "seen" });
            expect(getStoredState("spec-owned")).toEqual(before);
        });

    it("refuses a property by its name, and logs no value that it was sent", async () => {
        const output = spyOnOutput();
        const refusals: [ object | string, string, string ][] = [
            [ { title: "specLoggedTitle", "specLogged\nProperty": 1 }, "PROPERTY_NOT_ALLOWED",
                "specLogged\nProperty" ],
            [ { title: "specLoggedTitle", protectedTitle: "specLoggedTitle" },
                "PROPERTY_NOT_ALLOWED", "protectedTitle" ],
            [ { title: "specLoggedTitle", sensitive: true }, "PROPERTY_NOT_ALLOWED",
                "sensitive" ],
            [ { title: "specLoggedTitle", constructor: 1 }, "PROPERTY_NOT_ALLOWED",
                "constructor" ],
            [ "{\"title\": \"specLoggedTitle\", \"__proto__\": 1}", "PROPERTY_NOT_ALLOWED",
                "__proto__" ],
            [ { title: 5 }, "PROPERTY_VALIDATION_ERROR", "title" ],
            [ { id: ".", title: "specLoggedTitle" }, "PROPERTY_VALIDATION_ERROR", "id" ],
            [ { noteId: "specLoggedNote" }, "PROPERTY_VALIDATION_ERROR", "noteId" ],
            [ { noteId: "constructor" }, "PROPERTY_VALIDATION_ERROR", "noteId" ],
            [ { noteId: "__proto__" }, "PROPERTY_VALIDATION_ERROR", "noteId" ],
            [ { link: "#root/specLoggedNote" }, "PROPERTY_VALIDATION_ERROR", "link" ]
        ];

        for (const [ body, code, property ] of refusals) {
            const request = typeof body === "string"
                ? post(tokenA, body).set("Content-Type", "application/json")
                : post(tokenA, body);
            const refused = await request.expect(400);
            expect(refused.body.code).toBe(code);
            expect(refused.body.message).toContain(`'${property}'`);
        }
        const text = await post(tokenA, "specLoggedText").set("Content-Type", "text/plain")
            .expect(400);
        expect(text.body.code).toBe("NOTIFICATION_INVALID_INPUT");

        const lines = output.info.mock.calls.map(([ line ]) => String(line))
            .filter((line) => line.includes("/etapi/notifications"));
        expect(lines).toHaveLength(refusals.length + 1);
        for (const line of lines) {
            expect(line).toMatch(/^POST \/etapi\/notifications refused with 400 [A-Z_]+$/);
        }
        expect(output.written()).not.toContain("specLogged");
        expect(output.consoleWarn).not.toHaveBeenCalled();
        expect(output.consoleError).not.toHaveBeenCalled();
    });

    it("answers 500 with a fixed message for a fault of SQLite, and stores nothing", async () => {
        const output = spyOnOutput();
        sql.execute(`CREATE TEMP TRIGGER spec_abort BEFORE INSERT ON notifications
            BEGIN SELECT RAISE(ABORT, 'spec abort'); END`);
        try {
            const failed = await post(tokenA, { id: "specFaultId", title: "specFaultTitle" })
                .expect(500);
            expect(failed.body).toEqual({ status: 500, code: "GENERIC", message: "internal" });
        } finally {
            sql.execute("DROP TRIGGER spec_abort");
        }

        expect(sql.getValue("SELECT COUNT(*) FROM notifications")).toBe(0);
        expect(sql.getValue("SELECT COUNT(*) FROM entity_changes WHERE entityName LIKE 'notif%'"))
            .toBe(0);
        const moduleLine = output.error.mock.calls.map(([ line ]) => String(line))
            .find((line) => line.startsWith("A notification route failed"));
        expect(moduleLine).toMatch(/^A notification route failed: internal\.\n\s+at /);
        expect(moduleLine).not.toContain("spec abort");
        expect(output.consoleError).toHaveBeenCalledWith(
            expect.stringMatching(/^Error executing query: INSERT INTO notifications /));
        expect(output.consoleWarn).toHaveBeenCalledWith("Got error ",
            expect.objectContaining({ message: "spec abort" }));
        expect(output.written()).not.toContain("specFault");
    });

    it("answers 500 with a fixed message for a refusal that ETAPI has no message for",
        async () => {
            await post(tokenA, { id: "spec-unmapped", title: "Before" }).expect(201);
            const output = spyOnOutput();
            vi.spyOn(notifications.getNotificationService(), "update").mockImplementation(() => {
                throw new NotificationError("invalid-row");
            });

            const failed = await patch(tokenA, "spec-unmapped", { title: "After" }).expect(500);
            expect(failed.body).toEqual({ status: 500, code: "GENERIC", message: "internal" });
            expect(output.error.mock.calls.map(([ line ]) => String(line))).toContainEqual(
                expect.stringMatching(/^A notification route failed: internal\.\n\s+at /));
            expect(getById("spec-unmapped")).toMatchObject({ title: "Before" });
        });

    it("changes the text of the token's own notification, and marks it", async () => {
        await post(tokenA, { id: "spec-patch", title: "Before" }).expect(201);

        const changed = await patch(tokenA, "spec-patch", { title: "After", progress: 0.5 })
            .expect(200);
        expect(changed.headers["cache-control"]).toBe("no-store");
        expect(changed.body).toMatchObject({ title: "After", progress: 0.5, state: "pending" });
        const seen = await patch(tokenA, "spec-patch", { state: "seen" }).expect(200);
        expect(seen.body.state).toBe("seen");
        const both = await patch(tokenA, "spec-patch", { description: "Both", state: "read" })
            .expect(200);
        expect(both.body).toMatchObject({ title: "After", description: "Both", state: "read" });
        const kept = await patch(tokenA, "spec-patch", { state: "seen" }).expect(200);
        expect(kept.body.state).toBe("read");
        expect((await patch(tokenA, "spec-patch", {}).expect(200)).body).toEqual(both.body);
        const read = await get(tokenA, "spec-patch").expect(200);
        expect(read.headers["cache-control"]).toBe("no-store");
        expect(read.body).toEqual(both.body);

        const pending = await patch(tokenA, "spec-patch", { state: "pending" }).expect(400);
        expect(pending.body.code).toBe("PROPERTY_VALIDATION_ERROR");
        expect(pending.body.message).toContain("'state'");
        const unknown = await patch(tokenA, "spec-patch", { constructor: 1 }).expect(400);
        expect(unknown.body.code).toBe("PROPERTY_NOT_ALLOWED");
        for (const request of [ patch(tokenA, "spec-missing", { state: "seen" }),
            get(tokenA, "spec-missing") ]) {
            expect((await request.expect(404)).body.code).toBe("NOTIFICATION_NOT_FOUND");
        }
        expect((await get(tokenA, "spec%20id").expect(400)).body.code)
            .toBe("NOTIFICATION_INVALID_INPUT");
    });

    it("changes the text only of what the token raised, and marks any notification", async () => {
        await post(tokenB, { id: "spec-other", title: "Spec B" }).expect(201);
        raiseAs({ kind: "script", noteId: "specScript01" }, { id: "spec-script", title: "Script" });

        for (const id of [ "spec-other", "spec-script" ]) {
            for (const body of [ { title: "Spec A" }, { title: "Spec A", state: "read" } ]) {
                const refused = await patch(tokenA, id, body).expect(409);
                expect(refused.body.code).toBe("NOTIFICATION_NOT_OWNER");
            }
            const marked = await patch(tokenA, id, { state: "seen" }).expect(200);
            expect(marked.body.state).toBe("seen");
            expect(marked.body.title).not.toBe("Spec A");
        }
    });

    it("leaves the notifications of Trilium itself as they are", async () => {
        raiseAs(BUILT_IN, { id: "trilium:spec:notice", title: "Notice", category: "security" });
        raiseAs(BUILT_IN, { id: "spec-built-in", title: "Built in" });

        for (const id of [ "trilium:spec:notice", "trilium:spec:absent", "spec-built-in" ]) {
            for (const request of [ patch(tokenA, id, { state: "read" }),
                patch(tokenA, id, { title: "Spec" }), remove(tokenA, id) ]) {
                expect((await request.expect(400)).body.code)
                    .toBe("NOTIFICATION_RESERVED_NAME");
            }
        }
        const notice = await get(tokenA, "trilium:spec:notice").expect(200);
        expect(notice.body).toMatchObject({
            producer: "trilium:spec", state: "pending", title: "Notice"
        });
        expect(getById("spec-built-in")).toMatchObject({ state: "pending", title: "Built in" });
    });

    it("dismisses a notification, a persistent one too, and answers 204 again", async () => {
        await post(tokenA, { id: "spec-persistent", type: "persistent", title: "Spec" })
            .expect(201);
        await remove(tokenA, "spec-persistent").expect(204);
        await remove(tokenA, "spec-persistent").expect(204);
        await get(tokenA, "spec-persistent").expect(404);
    });

    it("acts only on what the token raised when it lacks the read flag", async () => {
        await post(tokenB, { id: "spec-b", title: "Spec B" }).expect(201);
        vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:write" ]));

        const created = await post(tokenA, { id: "spec-a", title: "Spec A" }).expect(201);
        const changed = await patch(tokenA, "spec-a", { title: "Changed", state: "seen" })
            .expect(200);
        expect([ created.text, changed.text ]).toEqual([ "", "" ]);
        expect((await get(tokenA, "spec-a").expect(403)).body.code).toBe("PERMISSION_DENIED");

        const absent = await patch(tokenA, "spec-b", { state: "read" }).expect(404);
        expect(absent.body.code).toBe("NOTIFICATION_NOT_FOUND");
        await remove(tokenA, "spec-b").expect(204);
        const over = await post(tokenA, { id: "spec-b", title: "Over" }).expect(409);
        expect(over.body.code).toBe("NOTIFICATION_NOT_OWNER");
        expect(getById("spec-b")).toMatchObject({
            title: "Spec B", state: "pending", producer: producerB
        });

        for (const request of [ patch(tokenA, "trilium:spec:any", { state: "seen" }),
            remove(tokenA, "trilium:spec:any"),
            post(tokenA, { id: "trilium:spec:any", title: "T" }) ]) {
            expect((await request.expect(400)).body.code).toBe("NOTIFICATION_RESERVED_NAME");
        }
        expect(getById("spec-a")).toMatchObject({
            title: "Changed", state: "seen", producer: producerA
        });
    });

    it("refuses every write of a token whose ID cannot name a producer, and lets it read",
        async () => {
            await post(tokenA, { id: "spec-read", title: "Spec" }).expect(201);

            for (const peerToken of [ storePeerToken("spec token a", "secretA"),
                storePeerToken("spec token b", "secretB") ]) {
                for (const request of [ post(peerToken, { title: "Spec" }),
                    patch(peerToken, "spec-read", { title: "Peer", state: "seen" }),
                    remove(peerToken, "spec-read") ]) {
                    expect((await request.expect(403)).body.code).toBe("PERMISSION_DENIED");
                }
                await get(peerToken, "spec-read").expect(200);
            }
            expect(sql.getColumn("SELECT producer FROM notifications")).toEqual([ producerA ]);
            expect(getById("spec-read")).toMatchObject({ title: "Spec", state: "pending" });
        });

    it("refuses a raise of a token without the read flag over a newer generation that sync left",
        async () => {
            const nowMs = Date.now();
            await post(tokenA,
                { id: "spec-two", title: "Older", raisedAt: formatUtcDateTime(nowMs - 10_000) })
                .expect(201);
            syncInRow(peerRow("spec-two", nowMs - 5_000, producerB, "Newer"));
            vi.spyOn(etapiTokenService, "getPermissions")
                .mockReturnValue(new Set([ "notifications:write" ]));

            const refused = await post(tokenA, { id: "spec-two", title: "Again" }).expect(409);
            expect(refused.body.code).toBe("NOTIFICATION_NOT_OWNER");
            expect(getStored("spec-two")).toHaveLength(2);
            await post(tokenB, { id: "spec-two", title: "Again" }).expect(201);
            expect(getStored("spec-two")).toEqual([
                { producer: producerB, content: JSON.stringify({ v: 1, title: "Again" }) }
            ]);
        });

    it("acts on the generation that the route checked, also when another one comes due",
        async () => {
            const startMs = Date.now();
            let clockMs = startMs;
            vi.spyOn(Date, "now").mockImplementation(() => clockMs);
            await post(tokenA, { id: "spec-moment", title: "Checked" }).expect(201);
            const ahead = peerRow("spec-moment", startMs + HOUR + 1, producerB, "Ahead");
            syncInRow(ahead);
            // The generation dated ahead comes within the hour after the route has checked.
            const service = notifications.getNotificationService();
            const getByIdNow = service.getById.bind(service);
            vi.spyOn(service, "getById").mockImplementation((id, viewOptions) => {
                const notification = getByIdNow(id, viewOptions);
                clockMs += 2;
                return notification;
            });

            const changed = await patch(tokenA, "spec-moment", { title: "Changed" }).expect(200);
            expect(changed.body).toMatchObject({
                title: "Changed", raisedAt: formatUtcDateTime(startMs)
            });
            expect(getStored("spec-moment")).toEqual([
                { producer: producerB, content: ahead.content },
                { producer: producerA, content: JSON.stringify({ v: 1, title: "Changed" }) }
            ]);

            vi.spyOn(etapiTokenService, "getPermissions")
                .mockReturnValue(new Set([ "notifications:write" ]));
            clockMs = startMs;
            await remove(tokenA, "spec-moment").expect(204);
            expect(getStored("spec-moment")).toEqual([
                { producer: producerB, content: ahead.content }
            ]);

            clockMs = startMs;
            await post(tokenA, { id: "spec-moment", title: "Again" }).expect(201);
            expect(getStored("spec-moment")).toEqual([
                { producer: producerB, content: ahead.content },
                { producer: producerA, content: JSON.stringify({ v: 1, title: "Again" }) }
            ]);
        });

    it("refuses every write on a read-only database, and still reads", async () => {
        await post(tokenA, { id: "spec-ro", title: "Spec" }).expect(201);
        const output = spyOnOutput();

        setReadOnly(true);
        try {
            for (const request of [
                post(tokenA, { id: "spec-ro-new", title: "specReadOnlyTitle" }),
                patch(tokenA, "spec-ro", { title: "specReadOnlyTitle", state: "read" }),
                remove(tokenA, "spec-ro")
            ]) {
                expect((await request.expect(409)).body.code).toBe("NOTIFICATION_READ_ONLY");
            }
            const read = await get(tokenA, "spec-ro").expect(200);
            expect(read.body).toMatchObject({ title: "Spec", state: "pending" });
        } finally {
            setReadOnly(false);
        }

        expect(Object.values(becca.notifications).map(({ id }) => id)).toEqual([ "spec-ro" ]);
        expect(getById("spec-ro")).toMatchObject({ title: "Spec", state: "pending" });
        expect(output.written()).not.toContain("specReadOnly");
    });

    it("refuses every request until the database is initialized, and stores nothing",
        async () => {
            vi.spyOn(sql_init, "isDbInitialized").mockReturnValue(false);

            for (const request of [
                post(tokenA, { id: "spec-uninitialized", title: "Spec" }),
                supertest(app).get("/etapi/notifications").auth("etapi", tokenA, { type: "basic" }),
                get(tokenA, "spec-uninitialized"),
                patch(tokenA, "spec-uninitialized", { state: "read" }),
                remove(tokenA, "spec-uninitialized")
            ]) {
                expect((await request.expect(409)).body.code).toBe("NOTIFICATION_NOT_INITIALIZED");
            }
            expect(sql.getValue("SELECT COUNT(*) FROM notifications")).toBe(0);
        });

    it("answers the ID . only to a request sent as it is", async () => {
        syncInRow(peerRow(".", Date.now() - 60_000, "client", "Dot"));
        const server = app.listen(0);
        try {
            await once(server, "listening");
            const { port } = server.address() as AddressInfo;
            const asIs = await getAsIs(port, "/etapi/notifications/.", tokenA);
            expect(asIs).toMatch(/^HTTP\/1\.1 200 /);
            expect(asIs).toContain("\"id\":\".\"");

            // A client resolves the segment, so the request reaches the collection.
            const resolved = await fetch(`http://127.0.0.1:${port}/etapi/notifications/.`, {
                method: "POST",
                headers: { "Authorization": tokenA, "Content-Type": "application/json" },
                body: JSON.stringify({ title: "Via fetch" })
            });
            expect(resolved.status).toBe(201);
            expect((await resolved.json()).id).toMatch(/^[A-Za-z0-9]{16}$/);
        } finally {
            server.closeAllConnections();
            server.close();
        }
    });

    it("writes every change with the component ID of ETAPI", async () => {
        let changeId = getMaxChangeId();
        await post(tokenA, { id: "spec-component", title: "Spec" }).expect(201);
        await patch(tokenA, "spec-component", { title: "Changed", state: "read" }).expect(200);
        expect(getChangesSince(changeId))
            .toEqual(new Set([ "notifications etapi", "notification_marks etapi" ]));

        // An erasure deletes the entity changes of the marks that it erases with the notification.
        changeId = getMaxChangeId();
        await remove(tokenA, "spec-component").expect(204);
        expect(getChangesSince(changeId)).toEqual(new Set([ "notifications etapi" ]));
    });
});

function post(token: string, body: object | string) {
    return supertest(app).post("/etapi/notifications").auth("etapi", token, { type: "basic" })
        .send(body);
}

function get(token: string, id: string) {
    return supertest(app).get(`/etapi/notifications/${id}`)
        .auth("etapi", token, { type: "basic" });
}

function patch(token: string, id: string, body: object) {
    return supertest(app).patch(`/etapi/notifications/${id}`)
        .auth("etapi", token, { type: "basic" }).send(body);
}

function remove(token: string, id: string) {
    return supertest(app).delete(`/etapi/notifications/${id}`)
        .auth("etapi", token, { type: "basic" });
}

/** A raise sent again: 200 with the stored notification, and no entity change. */
async function expectStoredAnswer(token: string, body: object, stored: object) {
    const changeId = getMaxChangeId();
    const answer = await post(token, body).expect(200);
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(answer.body).toEqual(stored);
    expect(getMaxChangeId()).toBe(changeId);
}

/** The stored generations of an ID, newest first. */
function getStored(id: string) {
    return sql.getRows("SELECT producer, content FROM notifications WHERE id = ? "
        + "ORDER BY notificationId DESC", [ id ]);
}

/** The rows of a notification, its marks, its private text, and the newest entity change. */
function getStoredState(id: string) {
    return {
        rows: sql.getRows("SELECT * FROM notifications WHERE id = ?", [ id ]),
        marks: sql.getColumn("SELECT kind FROM notification_marks ORDER BY kind"),
        privateTexts: sql.getValue("SELECT COUNT(*) FROM notification_private_texts"),
        changeId: getMaxChangeId()
    };
}

function getMaxChangeId() {
    return sql.getValue<number>("SELECT MAX(id) FROM entity_changes");
}

/** The entity names and component IDs of the entity changes after one, as `<name> <component>`. */
function getChangesSince(changeId: number) {
    return new Set(sql.getColumn<string>("SELECT entityName || ' ' || componentId "
        + "FROM entity_changes WHERE id > ?", [ changeId ]));
}

/** Sends a `GET` whose path no client resolves first, as `curl --path-as-is` does. */
function getAsIs(port: number, path: string, token: string) {
    return new Promise<string>((resolve, reject) => {
        let response = "";
        // The server ends the connection after its answer.
        const socket = connect(port, "127.0.0.1", () => {
            socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`
                + `Authorization: ${token}\r\nConnection: close\r\n\r\n`);
        });
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => {
            response += chunk;
        });
        socket.on("end", () => resolve(response));
        socket.on("error", reject);
    });
}
