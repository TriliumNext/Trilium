import type { WebSocketMessage } from "@triliumnext/commons";
import { notifications, ws } from "@triliumnext/core";
import type { Application } from "express";
import supertest from "supertest";
import {
    afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi
} from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import { BUILT_IN, loginPage, setReadOnly, storePeerToken } from "./notification_utils.js";
import { login } from "./utils.js";

const SECOND = 1000;

type TransientMessage = Extract<WebSocketMessage, { type: "transient-notifications" }>;

let app: Application;
/** A token named "Photo import", and one with the default name. */
let tokenA: string;
let tokenB: string;
/** The producer of the first token: `etapi:<etapiTokenId>`. */
let producerA: string;
let page: Awaited<ReturnType<typeof loginPage>>;
let sent: MockInstance<(message: WebSocketMessage) => void>;

describe("etapi/transient-notifications", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        // `buildApp()` starts the channel forwarder, which raises notices of its own in between.
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        tokenA = await loginAs("Photo import");
        tokenB = await login(app);
        producerA = `etapi:${tokenA.split("_")[0]}`;
        page = await loginPage(app);
    });

    beforeEach(() => {
        // `stop()` ends every transient notification.
        notifications.getNotificationService().stop();
        sent = vi.spyOn(ws, "sendMessageToAllClients");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        notifications.getNotificationService().stop();
    });

    it("shows a transient notification in the windows of the server, and a PUT changes it",
        async () => {
            await put(tokenA, "spec-import",
                { title: "Importing photos", progress: 0.4, progressLabel: "40 of 100" })
                .expect(204);
            const shown = {
                id: "spec-import", type: "transient", producer: producerA,
                createdAt: expect.any(String), title: "Importing photos", progress: 0.4,
                progressLabel: "40 of 100", etapiTokenName: "Photo import"
            };
            await vi.waitFor(() => expect(getMessages()).toEqual([ {
                type: "transient-notifications", seq: expect.any(Number), changed: [ shown ],
                removed: []
            } ]));

            await put(tokenA, "spec-import",
                { title: "Importing photos", progress: 0.8, progressLabel: "80 of 100" })
                .expect(204);
            const changed = { ...shown, progress: 0.8, progressLabel: "80 of 100" };
            await vi.waitFor(() => expect(getMessages()).toHaveLength(2));
            expect(getMessages()[1]).toMatchObject({ changed: [ changed ], removed: [] });

            // A page that loads the list gets it as well.
            const loaded = await page.agent.get("/api/notifications").expect(200);
            expect(loaded.body.transients).toEqual([ changed ]);
        });

    it("keeps 5 of the 20 for Trilium when two tokens and a page show 15", async () => {
        for (let index = 0; index < 7; index++) {
            await put(tokenA, `spec-a-${index}`, { title: "A" }).expect(204);
            await put(tokenB, `spec-b-${index}`, { title: "B" }).expect(204);
        }
        await putFromPage("spec-page", {}).expect(200);

        for (const [ token, id ] of [ [ tokenA, "spec-a-7" ], [ tokenB, "spec-b-7" ] ] as const) {
            const refused = await put(token, id, { title: "One more" }).expect(409);
            expect(refused.body.code, id).toBe("NOTIFICATION_TRANSIENT_LIMIT");
        }
        const refusedPage = await putFromPage("spec-page-2", {}).expect(409);
        expect(refusedPage.body).toEqual({ code: "transient-limit" });

        const service = notifications.getNotificationService();
        for (let index = 0; index < 5; index++) {
            service.putTransient(`trilium:spec-${index}`, { title: "Trilium" }, BUILT_IN);
        }
        expect(getListedIds()).toHaveLength(20);
    });

    it("ends a transient notification a minute after its last PUT, and at once with a DELETE",
        async () => {
            const startMs = Date.now();
            let clockMs = startMs;
            vi.spyOn(Date, "now").mockImplementation(() => clockMs);
            await put(tokenA, "spec-expiry", { title: "Backup" }).expect(204);
            clockMs = startMs + 40 * SECOND;
            await put(tokenA, "spec-expiry", { title: "Backup", progress: 0.5 }).expect(204);
            clockMs = startMs + 100 * SECOND - 1;
            expect(getListedIds()).toEqual([ "spec-expiry" ]);
            clockMs = startMs + 100 * SECOND;
            expect(getListedIds()).toEqual([]);

            await put(tokenA, "spec-ended", { title: "Ended" }).expect(204);
            await remove(tokenA, "spec-ended").expect(204);
            expect(getListedIds()).toEqual([]);
            await remove(tokenA, "spec-ended").expect(204);
        });

    it("lets only the token that showed a transient notification change or end it", async () => {
        await put(tokenA, "spec-owned", { title: "Mine" }).expect(204);
        for (const request of [ put(tokenB, "spec-owned", { title: "Theirs" }),
            remove(tokenB, "spec-owned") ]) {
            expect((await request.expect(409)).body.code).toBe("NOTIFICATION_NOT_OWNER");
        }
        // A page has no owner token of a token's notification.
        for (const token of [ undefined, "x".repeat(32) ]) {
            const refused = await putFromPage("spec-owned", { token }).expect(409);
            expect(refused.body).toEqual({ code: "not-owner" });
        }
        const ended = await page.agent.delete("/api/notifications/transient/spec-owned")
            .set("x-csrf-token", page.csrfToken).send({ token: "x".repeat(32) }).expect(409);
        expect(ended.body).toEqual({ code: "not-owner" });
        expect(getListed().find(({ id }) => id === "spec-owned")?.title).toBe("Mine");

        // A token has none of a page's notification either.
        await putFromPage("spec-page", {}).expect(200);
        for (const request of [ put(tokenA, "spec-page", { title: "Mine now" }),
            remove(tokenA, "spec-page") ]) {
            expect((await request.expect(409)).body.code).toBe("NOTIFICATION_NOT_OWNER");
        }

        await put(tokenA, "spec-owned", { title: "Still mine" }).expect(204);
        await remove(tokenA, "spec-owned").expect(204);
        expect(getListedIds()).toEqual([ "spec-page" ]);
    });

    it("needs the write flag, and refuses a token whose ID cannot name a producer", async () => {
        const permissions = vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:read" ]));
        for (const request of [ put(tokenA, "spec-flag", { title: "Flag" }),
            remove(tokenA, "spec-flag") ]) {
            expect((await request.expect(403)).body.code).toBe("PERMISSION_DENIED");
        }
        permissions.mockReturnValue(new Set([ "notifications:write" ]));
        await put(tokenA, "spec-flag", { title: "Flag" }).expect(204);
        permissions.mockRestore();

        const peerToken = storePeerToken("spec token a", "secretA");
        for (const request of [ put(peerToken, "spec-peer", { title: "Peer" }),
            remove(peerToken, "spec-flag") ]) {
            expect((await request.expect(403)).body.code).toBe("PERMISSION_DENIED");
        }
        expect(getListedIds()).toEqual([ "spec-flag" ]);
    });

    it("shows and ends transient notifications on a read-only database", async () => {
        setReadOnly(true);
        try {
            await put(tokenA, "spec-read-only", { title: "Read-only" }).expect(204);
            expect(getListedIds()).toEqual([ "spec-read-only" ]);
            await remove(tokenA, "spec-read-only").expect(204);
            expect(getListedIds()).toEqual([]);
        } finally {
            setReadOnly(false);
        }
    });

    it("refuses the eleventh of a token, a body over 2 KiB and wrong properties by their codes",
        async () => {
            for (let index = 0; index < 10; index++) {
                await put(tokenA, `spec-limit-${index}`, { title: "A" }).expect(204);
            }
            const eleventh = await put(tokenA, "spec-limit-10", { title: "A" }).expect(409);
            expect(eleventh.body.code).toBe("NOTIFICATION_TRANSIENT_LIMIT");
            await put(tokenB, "spec-note", { noteId: "root", progress: -1 }).expect(204);

            const large = await put(tokenB, "spec-large",
                { title: "T", description: "d".repeat(2048) }).expect(400);
            expect(large.body.code).toBe("NOTIFICATION_TOO_LARGE");
            const reserved = await put(tokenB, "trilium:spec", { title: "T" }).expect(400);
            expect(reserved.body.code).toBe("NOTIFICATION_RESERVED_NAME");

            for (const [ property, value ] of [
                [ "protectedTitle", "Secret" ], [ "protectedDescription", "Secret" ],
                [ "sensitive", true ]
            ] as const) {
                const refused = await put(tokenB, "spec-private",
                    { title: "T", [property]: value }).expect(400);
                expect(refused.body).toMatchObject({
                    code: "PROPERTY_NOT_ALLOWED",
                    message: `Property '${property}' is not allowed for this method.`
                });
            }
            for (const [ property, value ] of [
                [ "noteId", "specNoNote01" ], [ "noteId", "constructor" ], [ "progress", 2 ],
                [ "title", "a\nb" ]
            ] as const) {
                const refused = await put(tokenB, "spec-wrong",
                    { title: "T", [property]: value }).expect(400);
                expect(refused.body.code, `${property} ${value}`)
                    .toBe("PROPERTY_VALIDATION_ERROR");
                expect(refused.body.message).toContain(`'${property}'`);
            }
            expect(getListedIds()).toHaveLength(11);
            expect(getListedIds()).toContain("spec-note");
        });
});

/** A token with a name, as `POST /etapi/auth/login` gives it. */
async function loginAs(tokenName: string) {
    const response = await supertest(app).post("/etapi/auth/login")
        .send({ password: "demo1234", tokenName }).expect(201);
    return String(response.body.authToken);
}

function put(token: string, id: string, body: object) {
    return supertest(app).put(`/etapi/transient-notifications/${id}`)
        .auth("etapi", token, { type: "basic" }).send(body);
}

function remove(token: string, id: string) {
    return supertest(app).delete(`/etapi/transient-notifications/${id}`)
        .auth("etapi", token, { type: "basic" });
}

/** Shows or changes a transient notification through the internal route of a page. */
function putFromPage(id: string, body: { token?: string }) {
    return page.agent.put(`/api/notifications/transient/${id}`)
        .set("x-csrf-token", page.csrfToken).send({ notification: { title: "Page" }, ...body });
}

/** The transient notifications as a page gets them with the list. */
function getListed() {
    return notifications.getNotificationService().getPage().transients ?? [];
}

function getListedIds() {
    return getListed().map(({ id }) => id);
}

/** The messages of transient notifications that the windows of the server got. */
function getMessages() {
    return sent.mock.calls.map(([ message ]) => message)
        .filter((message): message is TransientMessage =>
            message.type === "transient-notifications");
}
