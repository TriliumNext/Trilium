import { becca, cls, notifications } from "@triliumnext/core";
import { formatUtcDateTime } from "@triliumnext/core/src/services/notifications/model.js";
import protectedSessionService from "@triliumnext/core/src/services/protected_session.js";
import type { Application } from "express";
import supertest from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import {
    BUILT_IN, clearNotifications, createProtectedNote, getById, peerRow, raiseAs, setReadOnly,
    spyOnOutput, storePeerToken, syncInRow, syncInRows
} from "./notification_utils.js";
import { login } from "./utils.js";

const SCRIPT = { kind: "script", noteId: "specScript01" } as const;

let app: Application;
let tokenA: string;
let tokenB: string;

describe("etapi/notifications, the list and many", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        // `buildApp()` starts the channel forwarder, which raises notices of its own in between.
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        tokenA = await login(app);
        tokenB = await login(app);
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
    });

    it("lists the notifications newest first, as the parameters select them", async () => {
        await raise(tokenA, { id: "spec-old", title: "Old", tag: "spec-build", raisedAt: ago(30) });
        await raise(tokenA, {
            id: "spec-reminder", title: "Reminder", tag: "spec-build", category: "reminder",
            raisedAt: ago(20)
        });
        await raise(tokenB, { id: "spec-other", title: "Other", tag: "spec-o", raisedAt: ago(10) });
        await markOne(tokenA, "spec-old", "seen");

        const all = await list(tokenA).expect(200);
        expect(all.headers["cache-control"]).toBe("no-store");
        expect(all.headers["content-type"]).toBe("application/json; charset=utf-8");
        expect(ids(all)).toEqual([ "spec-other", "spec-reminder", "spec-old" ]);
        const one = await supertest(app).get("/etapi/notifications/spec-old")
            .auth("etapi", tokenA, { type: "basic" }).expect(200);
        expect(all.body.notifications[2]).toEqual(one.body);

        const selections: [ string, string[] ][] = [
            [ "?tag=spec-build", [ "spec-reminder", "spec-old" ] ],
            [ "?category=reminder", [ "spec-reminder" ] ],
            [ "?state=seen", [ "spec-old" ] ],
            [ "?tag=spec-build&category=general&state=seen", [ "spec-old" ] ],
            [ "?tag=spec-build&category=reminder&state=seen", [] ]
        ];
        for (const [ query, expected ] of selections) {
            expect(ids(await list(tokenA, query).expect(200))).toEqual(expected);
        }

        const refusals: [ string, string ][] = [
            [ "?tga=spec-build", "PROPERTY_NOT_ALLOWED" ],
            [ "?all=true", "PROPERTY_NOT_ALLOWED" ],
            [ "?category=specOther", "PROPERTY_VALIDATION_ERROR" ],
            [ "?state=new", "PROPERTY_VALIDATION_ERROR" ],
            [ "?tag=", "PROPERTY_VALIDATION_ERROR" ]
        ];
        for (const [ query, code ] of refusals) {
            expect((await list(tokenA, query).expect(400)).body.code).toBe(code);
        }
    });

    it("gives a version that changes with the answer alone", async () => {
        const noteId = createProtectedNote();
        await raise(tokenA, { id: "spec-plain", title: "Plain", raisedAt: ago(20) });
        await raise(tokenA, {
            id: "spec-sensitive", noteId, title: "specPrivateTitle",
            description: "specPrivateDescription", raisedAt: ago(10)
        });
        expect(getById("spec-sensitive")).toMatchObject({ protectedTitle: "specPrivateTitle" });
        const listCalls = vi.spyOn(notifications.getNotificationService(), "list");

        const first = await list(tokenA).expect(200);
        expect(first.body.version).toMatch(/^[A-Za-z0-9]{20}$/);
        expect((await list(tokenA).expect(200)).body).toEqual(first.body);
        for (const notification of first.body.notifications) {
            for (const field of [ "notificationId", "revision", "etapiTokenName",
                "protectedTitle", "protectedDescription" ]) {
                expect(notification).not.toHaveProperty(field);
            }
        }
        expect(JSON.stringify(first.body)).not.toContain("specPrivate");
        expect(listCalls).toHaveBeenCalled();
        for (const args of listCalls.mock.calls) {
            expect(args[1]).toMatchObject({ isPublicOnly: true });
        }

        // The view changes, and the answer does not.
        protectedSessionService.resetDataKey();
        expect((await list(tokenA).expect(200)).body).toEqual(first.body);
        cls.init(() => etapiTokenService.renameToken(tokenA.split("_")[0], "specRenamed"));
        expect(getById("spec-plain")?.etapiTokenName).toBe("specRenamed");
        expect((await list(tokenA).expect(200)).body).toEqual(first.body);

        await markOne(tokenA, "spec-plain", "seen");
        const marked = await list(tokenA).expect(200);
        expect(marked.body.version).toMatch(/^[A-Za-z0-9]{20}$/);
        expect(marked.body.version).not.toBe(first.body.version);
    });

    it("refuses a parameter given twice or named as what every object has, and logs no value",
        async () => {
            const output = spyOnOutput();
            const refusals: [ supertest.Test, string ][] = [
                [ list(tokenA, "?tag=specLoggedA&tag=specLoggedB"), "PROPERTY_VALIDATION_ERROR" ],
                [ list(tokenA, "?category=general&category=general"),
                    "PROPERTY_VALIDATION_ERROR" ],
                [ list(tokenA, "?state=seen&state=seen"), "PROPERTY_VALIDATION_ERROR" ],
                [ mark(tokenA, "?all=true&all=true", { state: "seen" }),
                    "PROPERTY_VALIDATION_ERROR" ],
                [ clear(tokenA, "?all=true&all=true"), "PROPERTY_VALIDATION_ERROR" ],
                [ clear(tokenA, "?tag=specLoggedA&tag=specLoggedA"), "PROPERTY_VALIDATION_ERROR" ],
                [ list(tokenA, "?constructor=specLogged"), "PROPERTY_NOT_ALLOWED" ],
                [ mark(tokenA, "?constructor=specLogged", { state: "seen" }),
                    "PROPERTY_NOT_ALLOWED" ],
                [ clear(tokenA, "?__proto__=specLogged"), "PROPERTY_NOT_ALLOWED" ],
                [ list(tokenA, "?specLoggedName=1"), "PROPERTY_NOT_ALLOWED" ]
            ];
            for (const [ request, code ] of refusals) {
                expect((await request.expect(400)).body.code).toBe(code);
            }

            const lines = output.info.mock.calls.map(([ line ]) => String(line))
                .filter((line) => line.includes("/etapi/notifications"));
            expect(lines).toHaveLength(refusals.length);
            for (const line of lines) {
                expect(line).toMatch(
                    /^(GET|PATCH|DELETE) \/etapi\/notifications refused with 400 [A-Z_]+$/);
            }
            expect(output.written()).not.toContain("specLogged");
            expect(output.consoleWarn).not.toHaveBeenCalled();
            expect(output.consoleError).not.toHaveBeenCalled();
        });

    it("marks its selection and answers their number", async () => {
        await raise(tokenA, { id: "spec-a", title: "A", tag: "spec-mark" });
        await raise(tokenB, { id: "spec-b", title: "B", tag: "spec-mark" });
        raiseAs(SCRIPT, { id: "spec-script", title: "Script", tag: "spec-other" });
        await markOne(tokenA, "spec-a", "read");

        // A notification that is read already stays read, and is counted.
        const seen = await mark(tokenA, "?tag=spec-mark", { state: "seen" }).expect(200);
        expect(seen.body).toEqual({ marked: 2 });
        expect(await getStates()).toEqual({
            "spec-a": "read", "spec-b": "seen", "spec-script": "pending"
        });
        const read = await mark(tokenA, "?state=pending", { state: "read" }).expect(200);
        expect(read.body).toEqual({ marked: 1 });
        expect(await getStates()).toEqual({
            "spec-a": "read", "spec-b": "seen", "spec-script": "read"
        });

        const refusals: [ object, string, string ][] = [
            [ { state: "pending" }, "PROPERTY_VALIDATION_ERROR", "state" ],
            [ {}, "PROPERTY_VALIDATION_ERROR", "state" ],
            [ { state: "read", title: "Spec" }, "PROPERTY_NOT_ALLOWED", "title" ]
        ];
        for (const [ body, code, property ] of refusals) {
            const refused = await mark(tokenA, "?all=true", body).expect(400);
            expect(refused.body.code).toBe(code);
            expect(refused.body.message).toContain(`'${property}'`);
        }
        const text = await mark(tokenA, "?all=true", "read").set("Content-Type", "text/plain")
            .expect(400);
        expect(text.body.code).toBe("NOTIFICATION_INVALID_INPUT");
    });

    it("clears the standard notifications of its selection, and counts the persistent ones",
        async () => {
            await raise(tokenA, { id: "spec-a", title: "A", tag: "spec-clear", raisedAt: ago(50) });
            await raise(tokenA, {
                id: "spec-persistent", title: "P", tag: "spec-clear", type: "persistent",
                raisedAt: ago(40)
            });
            await raise(tokenB, { id: "spec-b", title: "B", tag: "spec-clear", raisedAt: ago(30) });
            raiseAs(SCRIPT, { id: "spec-script", title: "Script", tag: "spec-clear" });
            await raise(tokenA, { id: "spec-kept", title: "K", tag: "spec-other" });

            const cleared = await clear(tokenA, "?tag=spec-clear").expect(200);
            expect(cleared.body).toEqual({ dismissed: 3, kept: 1 });
            expect(ids(await list(tokenA).expect(200))).toEqual([ "spec-kept", "spec-persistent" ]);
            expect((await clear(tokenA, "?tag=spec-clear").expect(200)).body)
                .toEqual({ dismissed: 0, kept: 1 });
        });

    it("leaves the notifications of Trilium itself as they are, and counts them as kept",
        async () => {
            raiseAs(BUILT_IN, { id: "trilium:spec:notice", title: "Notice", category: "security" });
            raiseAs(BUILT_IN, { id: "spec-built-in", title: "Built in", category: "security" });
            await raise(tokenA, { id: "spec-own", title: "Own", category: "security" });

            for (const query of [ "?category=security", "?all=true" ]) {
                const marked = await mark(tokenA, query, { state: "read" }).expect(200);
                expect(marked.body).toEqual({ marked: 1 });
            }
            expect(await getStates()).toEqual({
                "trilium:spec:notice": "pending", "spec-built-in": "pending", "spec-own": "read"
            });

            expect((await clear(tokenA, "?category=security").expect(200)).body)
                .toEqual({ dismissed: 1, kept: 2 });
            expect((await clear(tokenA, "?all=true").expect(200)).body)
                .toEqual({ dismissed: 0, kept: 2 });
            expect(await getStates()).toEqual({
                "trilium:spec:notice": "pending", "spec-built-in": "pending"
            });
        });

    it("refuses a request for many that selects nothing, and takes all=true", async () => {
        await raise(tokenA, { id: "spec-a", title: "A" });

        for (const request of [
            mark(tokenA, "", { state: "read" }), mark(tokenA, "/", { state: "read" }),
            mark(tokenA, "?all=false", { state: "read" }), clear(tokenA, ""), clear(tokenA, "/"),
            clear(tokenA, "/?all=false")
        ]) {
            expect((await request.expect(400)).body.code).toBe("NOTIFICATION_SELECTION_REQUIRED");
        }
        expect(await getStates()).toEqual({ "spec-a": "pending" });

        expect((await mark(tokenA, "?all=true", { state: "read" }).expect(200)).body)
            .toEqual({ marked: 1 });
        expect((await clear(tokenA, "/?all=true").expect(200)).body)
            .toEqual({ dismissed: 1, kept: 0 });
        expect(await getStates()).toEqual({});
    });

    it("acts only on what the token raised when it lacks the read flag", async () => {
        await raise(tokenA, { id: "spec-a", title: "A", tag: "spec-t" });
        await raise(tokenA, { id: "spec-a-p", title: "A", tag: "spec-t", type: "persistent" });
        await raise(tokenB, { id: "spec-b", title: "B", tag: "spec-t" });
        await raise(tokenB, { id: "spec-b-p", title: "B", tag: "spec-t", type: "persistent" });
        raiseAs(SCRIPT, { id: "spec-script", title: "Script", tag: "spec-t" });
        const permissions = vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:write" ]));

        for (const query of [ "", "?tag=spec-t" ]) {
            expect((await list(tokenA, query).expect(403)).body.code).toBe("PERMISSION_DENIED");
        }
        expect((await mark(tokenA, "?tag=spec-t", { state: "read" }).expect(200)).body)
            .toEqual({ marked: 2 });
        expect((await mark(tokenA, "?all=true", { state: "seen" }).expect(200)).body)
            .toEqual({ marked: 2 });
        expect((await clear(tokenA, "?all=true").expect(200)).body)
            .toEqual({ dismissed: 1, kept: 1 });

        permissions.mockRestore();
        expect(await getStates()).toEqual({
            "spec-a-p": "read", "spec-b": "pending", "spec-b-p": "pending",
            "spec-script": "pending"
        });
    });

    it("refuses the writes for many of a token whose ID cannot name a producer, and lets it list",
        async () => {
            await raise(tokenA, { id: "spec-read", title: "Spec" });
            const peerToken = storePeerToken("spec token a", "secretA");

            for (const request of [ mark(peerToken, "?all=true", { state: "read" }),
                clear(peerToken, "?all=true") ]) {
                expect((await request.expect(403)).body.code).toBe("PERMISSION_DENIED");
            }
            const listed = await list(peerToken).expect(200);
            expect(listed.body.notifications)
                .toMatchObject([ { id: "spec-read", state: "pending" } ]);
        });

    it("lists a row with the ID ., and marks and clears it in a selection", async () => {
        syncInRow(peerRow(".", Date.now() - 60_000, "client", "Dot"));
        expect(await getStates()).toEqual({ ".": "pending" });

        expect((await mark(tokenA, "?all=true", { state: "seen" }).expect(200)).body)
            .toEqual({ marked: 1 });
        expect(await getStates()).toEqual({ ".": "seen" });
        expect((await clear(tokenA, "?category=general").expect(200)).body)
            .toEqual({ dismissed: 1, kept: 0 });
        expect(await getStates()).toEqual({});
    });

    it("refuses to mark and clear on a read-only database, and still lists", async () => {
        await raise(tokenA, { id: "spec-ro", title: "Spec" });

        setReadOnly(true);
        try {
            for (const request of [ mark(tokenA, "?all=true", { state: "read" }),
                clear(tokenA, "?all=true") ]) {
                expect((await request.expect(409)).body.code).toBe("NOTIFICATION_READ_ONLY");
            }
            expect(await getStates()).toEqual({ "spec-ro": "pending" });
        } finally {
            setReadOnly(false);
        }

        expect(Object.values(becca.notifications).map(({ id }) => id)).toEqual([ "spec-ro" ]);
        expect(becca.notificationMarks).toEqual({});
        expect(await getStates()).toEqual({ "spec-ro": "pending" });
    });

    it("clears 501 notifications of level high in one request", async () => {
        const nowMs = Date.now();
        syncInRows(Array.from({ length: 501 }, (_, index) => ({
            ...peerRow(`spec-many-${index}`, nowMs - 60_000 - index, "client", "Many"),
            tag: "spec-many", attentionLevel: "high"
        })));
        expect(ids(await list(tokenA, "?tag=spec-many").expect(200))).toHaveLength(501);

        expect((await clear(tokenA, "?tag=spec-many").expect(200)).body)
            .toEqual({ dismissed: 501, kept: 0 });
        expect(ids(await list(tokenA, "?tag=spec-many").expect(200))).toEqual([]);
    });
});

/** Raises a notification through ETAPI, which must answer 201. */
async function raise(token: string, body: object) {
    await supertest(app).post("/etapi/notifications").auth("etapi", token, { type: "basic" })
        .send(body).expect(201);
}

async function markOne(token: string, id: string, state: "seen" | "read") {
    await supertest(app).patch(`/etapi/notifications/${id}`)
        .auth("etapi", token, { type: "basic" }).send({ state }).expect(200);
}

function list(token: string, query = "") {
    return supertest(app).get(`/etapi/notifications${query}`)
        .auth("etapi", token, { type: "basic" });
}

/** A `PATCH` of the collection. `suffix` follows the path: a query, or a slash and a query. */
function mark(token: string, suffix: string, body: object | string) {
    return supertest(app).patch(`/etapi/notifications${suffix}`)
        .auth("etapi", token, { type: "basic" }).send(body);
}

/** A `DELETE` of the collection. `suffix` follows the path: a query, or a slash and a query. */
function clear(token: string, suffix: string) {
    return supertest(app).delete(`/etapi/notifications${suffix}`)
        .auth("etapi", token, { type: "basic" });
}

function ids(answer: supertest.Response): string[] {
    return answer.body.notifications.map(({ id }: { id: string }) => id);
}

/** The state of each listed notification, by its ID, as token A reads them. */
async function getStates() {
    const answer = await list(tokenA).expect(200);
    return Object.fromEntries(answer.body.notifications.map(
        ({ id, state }: { id: string; state: string }) => [ id, state ]));
}

/** A `raisedAt` some seconds ago. */
function ago(seconds: number) {
    return formatUtcDateTime(Date.now() - seconds * 1000);
}
