import {
    cls, consistency_checks, getSql, initMessaging, note_service as noteService, notifications, ws
} from "@triliumnext/core";
import { formatUtcDateTime } from "@triliumnext/core/src/services/notifications/model.js";
import * as store from "@triliumnext/core/src/services/notifications/store.js";
import protectedSessionService from "@triliumnext/core/src/services/protected_session.js";
import type { Application } from "express";
import supertest from "supertest";
import {
    afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi
} from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import {
    createProtectedNote, DATA_KEY, HOUR, peerRow, spyOnOutput, syncInDeletedNote, syncInRow,
    syncInRows
} from "./notification_utils.js";
import { createNote, login } from "./utils.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

let app: Application;
let tokenA: string;
let tokenB: string;
let page: { agent: ReturnType<typeof supertest.agent>; csrfToken: string };
let commitHook: MockInstance<() => void>;

describe("etapi/notifications, the long poll", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        // `buildApp()` starts the channel forwarder, which raises notices of its own in between.
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        // `buildApp()` schedules the consistency checks, which block the event loop for a few
        // hundred milliseconds in the middle of the timed answers.
        vi.spyOn(consistency_checks, "startConsistencyChecks").mockImplementation(() => {});
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        tokenA = await login(app);
        tokenB = await login(app);
        page = await loginPage();

        // `ws` tells the notification listeners of a commit only once it has a messaging provider.
        initMessaging({
            sendMessageToAllClients: () => {},
            sendMessageToClient: () => true,
            setClientMessageHandler: () => {}
        });
        ws.init();
        // The work that follows the start of the app blocks the event loop for a few seconds too.
        await waitForQuietEventLoop();
    }, MINUTE);

    beforeEach(() => {
        // A stopped service keeps no budget and starts no timer of sync or housekeeping.
        notifications.getNotificationService().stop();
        // The commit hook of `core_init.ts`, which the spec setup leaves empty.
        const { params } = getSql() as unknown as { params: { onTransactionCommit(): void } };
        commitHook = vi.spyOn(params, "onTransactionCommit").mockImplementation(() => {
            void import("@triliumnext/core").then(({ ws: wsService }) => {
                wsService.sendTransactionEntityChangesToAllClients();
            });
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        protectedSessionService.resetDataKey();
        notifications.getNotificationService().stop();
    });

    it("answers a waiting request within a second of a raise, a raise by a page and a mark, "
        + "and with 204 at the end of its wait", async () => {
        const tag = "spec-raise";
        let { version } = (await list(tokenA, `?tag=${tag}`).expect(200)).body;
        const changes = [
            () => raise(tokenA, { id: "spec-raise-etapi", title: "Via ETAPI", tag }),
            () => page.agent.post("/api/notifications").set("x-csrf-token", page.csrfToken)
                .send({ id: "spec-raise-page", title: "Via a page", tag }).expect(200),
            () => supertest(app).patch("/etapi/notifications/spec-raise-etapi")
                .auth("etapi", tokenA, { type: "basic" }).send({ state: "seen" }).expect(200)
        ];
        for (const change of changes) {
            const waiting = timed(list(tokenA, `?tag=${tag}&version=${version}&wait=5`));
            await sleep(250);
            await change();
            const changedAt = performance.now();
            const { res, at } = await waiting;
            expect(res.status).toBe(200);
            expect(at - changedAt).toBeLessThan(SECOND);
            expect(res.body).toEqual((await list(tokenA, `?tag=${tag}`).expect(200)).body);
            expect(res.body.version).not.toBe(version);
            version = res.body.version;
        }
        expect(ids((await list(tokenA, `?tag=${tag}`)))).toEqual([
            "spec-raise-page", "spec-raise-etapi"
        ]);

        const { res, sentAt, at } = await timed(
            list(tokenA, `?tag=${tag}&version=${version}&wait=1`));
        expect(res.status).toBe(204);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).toBe("");
        expect(at - sentAt).toBeGreaterThanOrEqual(SECOND);
    });

    it("answers a version without wait at once, and takes an empty version as none", async () => {
        const tag = "spec-version";
        await raise(tokenA, { id: "spec-version", title: "Version", tag });
        const listed = await list(tokenA, `?tag=${tag}`).expect(200);

        const unchanged = await list(tokenA, `?tag=${tag}&version=${listed.body.version}`)
            .expect(204);
        expect(unchanged.headers["cache-control"]).toBe("no-store");
        for (const query of [ "&version=", "&version=&wait=5", "&wait=5", "&version=specOther",
            "&version=specOther&wait=5" ]) {
            const { res, sentAt, at } = await timed(list(tokenA, `?tag=${tag}${query}`));
            expect(res.status, query).toBe(200);
            expect(res.body).toEqual(listed.body);
            expect(at - sentAt).toBeLessThan(SECOND);
        }

        const refusals: [ string, string ][] = [
            [ "&version=a&wait=0", "wait" ], [ "&version=a&wait=61", "wait" ],
            [ "&version=a&wait=1.5", "wait" ], [ "&version=a&wait=+5", "wait" ],
            [ "&version=a&wait=", "wait" ], [ "&version=a&wait=5&wait=5", "wait" ],
            [ "&version=a&version=b", "version" ]
        ];
        for (const [ query, property ] of refusals) {
            const refused = await list(tokenA, `?tag=${tag}${query}`).expect(400);
            expect(refused.body.code, query).toBe("PROPERTY_VALIDATION_ERROR");
            expect(refused.body.message).toContain(`'${property}'`);
        }
    });

    it("answers no waiting request for a change outside its selection, the rename of a token or "
        + "a protected session that opens", async () => {
        const tag = "spec-quiet";
        const noteId = createProtectedNote();
        await raise(tokenA, { id: "spec-quiet-plain", title: "Plain", tag });
        await raise(tokenA, {
            id: "spec-quiet-sensitive", noteId, title: "specPrivateTitle", tag
        });
        protectedSessionService.resetDataKey();
        const listed = await list(tokenA, `?tag=${tag}`).expect(200);
        const listCalls = vi.spyOn(notifications.getNotificationService(), "list");

        const waiting = timed(list(tokenA, `?tag=${tag}&version=${listed.body.version}&wait=2`));
        await sleep(250);
        await raise(tokenA, { id: "spec-quiet-other", title: "Other", tag: "spec-quiet-other" });
        cls.init(() => etapiTokenService.renameToken(tokenA.split("_")[0], "specRenamed"));
        protectedSessionService.setDataKey(DATA_KEY);

        const { res, sentAt, at } = await waiting;
        expect(res.status).toBe(204);
        expect(at - sentAt).toBeGreaterThanOrEqual(2 * SECOND);
        const fresh = await list(tokenA, `?tag=${tag}`).expect(200);
        expect(fresh.body).toEqual(listed.body);
        expect(JSON.stringify(fresh.body)).not.toContain("specPrivate");
        expect(listCalls).toHaveBeenCalled();
        for (const args of listCalls.mock.calls) {
            expect(args[1]).toMatchObject({ isPublicOnly: true });
        }
    });

    it("answers a waiting request when sync deletes the note of a notification", async () => {
        const tag = "spec-deleted";
        const noteId = cls.init(() => noteService.createNewNote({
            parentNoteId: "root", title: "Synced", content: "<p>Synced</p>", type: "text"
        }).note.noteId);
        await raise(tokenA, { id: "spec-deleted", noteId, title: "specNoteTitle", tag });
        const listed = await list(tokenA, `?tag=${tag}`).expect(200);
        expect(listed.body.notifications).toMatchObject([ { title: "specNoteTitle" } ]);

        const query = `?tag=${tag}&version=${listed.body.version}&wait=5`;
        const waiting = timed(list(tokenA, query));
        await sleep(250);
        const deletedAt = performance.now();
        syncInDeletedNote(noteId);
        const arriving = await list(tokenA, query).expect(200);
        const { res, at } = await waiting;
        expect(res.status).toBe(200);
        expect(at - deletedAt).toBeLessThan(SECOND);
        expect(res.body.notifications).toMatchObject([ { id: "spec-deleted", sensitive: true } ]);
        expect(JSON.stringify(res.body)).not.toContain("specNoteTitle");

        const fresh = await list(tokenA, `?tag=${tag}`).expect(200);
        expect(res.body).toEqual(fresh.body);
        expect(arriving.body).toEqual(fresh.body);
    });

    it("compares an arrival between a commit and the call of the listener with the new list",
        async () => {
            const tag = "spec-held";
            await raise(tokenA, { id: "spec-held-a", title: "A", tag });
            const { version } = (await list(tokenA, `?tag=${tag}`).expect(200)).body;
            const query = `?tag=${tag}&version=${version}&wait=5`;
            const waiting = timed(list(tokenA, query));
            await sleep(250);

            let release = () => {};
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            commitHook.mockImplementation(() => {
                void gate.then(() => import("@triliumnext/core")).then(({ ws: wsService }) => {
                    wsService.sendTransactionEntityChangesToAllClients();
                });
            });
            await raise(tokenA, { id: "spec-held-b", title: "B", tag });
            const arriving = await list(tokenA, query).expect(200);
            const fresh = await list(tokenA, `?tag=${tag}`).expect(200);
            expect(ids(fresh)).toEqual([ "spec-held-b", "spec-held-a" ]);
            expect(arriving.body).toEqual(fresh.body);

            let isAnswered = false;
            void waiting.then(() => {
                isAnswered = true;
            });
            await sleep(500);
            expect(isAnswered).toBe(false);
            const releasedAt = performance.now();
            release();
            const { res, at } = await waiting;
            expect(res.status).toBe(200);
            expect(at - releasedAt).toBeLessThan(SECOND);
            expect(res.body).toEqual(fresh.body);
        });

    it("answers as a fresh GET after the wall clock goes back, for a generation and an erasure",
        async () => {
            const tag = "spec-clock";
            const nowMs = Date.now();
            // A generation, and an erasure of a later generation, that came within the hour three
            // seconds ago.
            syncInRow({ ...peerRow("spec-clock-recent", nowMs + HOUR - 3 * SECOND, "client",
                "Recent"), tag });
            await raise(tokenA, {
                id: "spec-clock-erased", title: "Older", tag,
                raisedAt: formatUtcDateTime(nowMs - 10 * MINUTE)
            });
            syncInRow({ ...peerRow("spec-clock-erased", nowMs + HOUR - 3 * SECOND, "client",
                "Later"), tag });
            await supertest(app).delete("/etapi/notifications/spec-clock-erased")
                .auth("etapi", tokenA, { type: "basic" }).expect(204);
            const listed = await list(tokenA, `?tag=${tag}`).expect(200);
            expect(ids(listed)).toEqual([ "spec-clock-recent" ]);

            const query = `?tag=${tag}&version=${listed.body.version}&wait=2`;
            const waiting = timed(list(tokenA, query));
            await sleep(250);
            const realNow = Date.now;
            vi.spyOn(Date, "now").mockImplementation(() => realNow.call(Date) - MINUTE);

            const arriving = await list(tokenA, query).expect(200);
            const fresh = await list(tokenA, `?tag=${tag}`).expect(200);
            expect(ids(fresh)).toEqual([ "spec-clock-erased" ]);
            expect(arriving.body).toEqual(fresh.body);
            const { res } = await waiting;
            expect(res.status).toBe(200);
            expect(res.body).toEqual(fresh.body);
        });

    it("answers at each moment of the view, a second apart", async () => {
        const tag = "spec-moments";
        const nowMs = Date.now();
        syncInRows([
            { ...peerRow("spec-moments-a", nowMs + HOUR + 1500, "client", "A"), tag },
            { ...peerRow("spec-moments-b", nowMs + HOUR + 2500, "client", "B"), tag }
        ]);
        const listed = await list(tokenA, `?tag=${tag}`).expect(200);
        expect(ids(listed)).toEqual([]);

        const first = await list(tokenA, `?tag=${tag}&version=${listed.body.version}&wait=5`);
        expect(ids(first)).toEqual([ "spec-moments-a" ]);
        expect(Date.now() - nowMs - 1500).toBeGreaterThanOrEqual(0);
        expect(Date.now() - nowMs - 1500).toBeLessThan(SECOND);

        const second = await list(tokenA, `?tag=${tag}&version=${first.body.version}&wait=5`);
        expect(ids(second)).toEqual([ "spec-moments-b", "spec-moments-a" ]);
        expect(Date.now() - nowMs - 2500).toBeGreaterThanOrEqual(0);
        expect(Date.now() - nowMs - 2500).toBeLessThan(SECOND);

        const arriving = await list(tokenA, `?tag=${tag}&version=${first.body.version}&wait=5`)
            .expect(200);
        const fresh = await list(tokenA, `?tag=${tag}`).expect(200);
        expect(second.body).toEqual(fresh.body);
        expect(arriving.body).toEqual(fresh.body);
    });

    it("answers at the moment of an erasure dated ahead", async () => {
        const tag = "spec-erasure";
        const nowMs = Date.now();
        await raise(tokenA, {
            id: "spec-erasure", title: "Older", tag,
            raisedAt: formatUtcDateTime(nowMs - 10 * MINUTE)
        });
        const later = { ...peerRow("spec-erasure", nowMs + HOUR + 1500, "client", "Later"), tag };
        syncInRow(later);
        cls.init(() => store.eraseNotifications([ later.notificationId ]));
        const listed = await list(tokenA, `?tag=${tag}`).expect(200);
        expect(ids(listed)).toEqual([ "spec-erasure" ]);

        const answer = await list(tokenA, `?tag=${tag}&version=${listed.body.version}&wait=5`);
        expect(ids(answer)).toEqual([]);
        expect(Date.now() - nowMs - 1500).toBeGreaterThanOrEqual(0);
        expect(Date.now() - nowMs - 1500).toBeLessThan(SECOND);
        expect(answer.body).toEqual((await list(tokenA, `?tag=${tag}`).expect(200)).body);
    });

    it("reads no list for saves of a note that no notification names", async () => {
        const tag = "spec-saves";
        await raise(tokenA, { id: "spec-saves", title: "Saves", tag });
        const noteId = await createNote(app, tokenA);
        const { version } = (await list(tokenA, `?tag=${tag}`).expect(200)).body;
        // An arrival with another version brings the kept list up to date.
        await list(tokenA, `?tag=${tag}&version=specOther&wait=5`).expect(200);
        const listCalls = vi.spyOn(notifications.getNotificationService(), "list");
        const save = (title: string) => supertest(app).patch(`/etapi/notes/${noteId}`)
            .auth("etapi", tokenA, { type: "basic" }).send({ title }).expect(200);

        const first = timed(list(tokenA, `?tag=${tag}&version=${version}&wait=2`));
        await sleep(250);
        await save("specSaved");
        const second = timed(list(tokenA, `?tag=${tag}&version=${version}&wait=2`));
        await sleep(250);
        await save("specSavedAgain");
        expect((await first).res.status).toBe(204);
        expect((await second).res.status).toBe(204);
        expect(listCalls).not.toHaveBeenCalled();
    });

    it("refuses a waiting request whose token was deleted or lost the read flag", async () => {
        const tag = "spec-access";
        const tokenC = await login(app);
        const { version } = (await list(tokenC, `?tag=${tag}`).expect(200)).body;
        const query = `?tag=${tag}&version=${version}`;

        // At the next wake.
        const deleted = timed(list(tokenC, `${query}&wait=5`));
        const unflagged = timed(list(tokenB, `${query}&wait=5`));
        await sleep(250);
        cls.init(() => etapiTokenService.deleteToken(tokenC.split("_")[0]));
        const permissions = vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:write" ]));
        await raise(tokenA, { id: "spec-access-other", title: "Other", tag: "spec-access-other" });
        const changedAt = performance.now();
        const answers = await Promise.all([ deleted, unflagged ]);
        expect(answers.map(({ res }) => [ res.status, res.body.code ])).toEqual([
            [ 401, "NOT_AUTHENTICATED" ], [ 403, "PERMISSION_DENIED" ]
        ]);
        for (const { res, at } of answers) {
            expect(at - changedAt).toBeLessThan(SECOND);
            expect(res.body).not.toHaveProperty("notifications");
        }

        // At the deadline.
        permissions.mockRestore();
        const late = timed(list(tokenB, `${query}&wait=1`));
        await sleep(250);
        vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:write" ]));
        const { res, sentAt, at } = await late;
        expect([ res.status, res.body.code ]).toEqual([ 403, "PERMISSION_DENIED" ]);
        expect(at - sentAt).toBeGreaterThanOrEqual(SECOND);
    });

    it("refuses the eleventh waiting request of a token with 429 and Retry-After", async () => {
        const tag = "spec-bound";
        const { version } = (await list(tokenB, `?tag=${tag}`).expect(200)).body;
        const query = `?tag=${tag}&version=${version}&wait=2`;
        const waiting = Array.from({ length: 10 }, () => timed(list(tokenB, query)));
        await sleep(400);
        const output = spyOnOutput();

        const refused = await list(tokenB, query).expect(429);
        expect(refused.body.code).toBe("NOTIFICATION_WAIT_LIMIT");
        expect(refused.headers["retry-after"]).toBe("2");
        expect(output.info.mock.calls.map(([ line ]) => String(line))).toContain(
            "GET /etapi/notifications refused with 429 NOTIFICATION_WAIT_LIMIT");
        expect(output.consoleWarn).not.toHaveBeenCalled();

        // Another token still waits.
        expect((await list(tokenA, `?tag=${tag}&version=${version}&wait=1`)).status).toBe(204);
        for (const { res } of await Promise.all(waiting)) {
            expect(res.status).toBe(204);
        }
    });
});

/** Raises a notification through ETAPI, which must answer 201. */
async function raise(token: string, body: object) {
    await supertest(app).post("/etapi/notifications").auth("etapi", token, { type: "basic" })
        .send(body).expect(201);
}

function list(token: string, query = "") {
    return supertest(app).get(`/etapi/notifications${query}`)
        .auth("etapi", token, { type: "basic" });
}

/** Sends a request, and gives its answer with the times it was sent and answered. */
async function timed(request: supertest.Test) {
    const sentAt = performance.now();
    const res = await request;
    return { res, sentAt, at: performance.now() };
}

function ids(answer: supertest.Response): string[] {
    return answer.body.notifications.map(({ id }: { id: string }) => id);
}

/** Logs in as a page does: a session cookie, and the CSRF token of the page. */
async function loginPage() {
    const agent = supertest.agent(app);
    await agent.post("/login").send({ password: "demo1234" }).expect(302);
    const boot = await agent.get("/bootstrap").expect(200);
    return { agent, csrfToken: String(boot.body.csrfToken) };
}

function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolves once the event loop ran a second without a pause over 50 ms, or after 15 seconds. */
async function waitForQuietEventLoop() {
    const startMs = performance.now();
    let quietSinceMs = startMs;
    let lastMs = startMs;
    while (lastMs - quietSinceMs < SECOND && lastMs - startMs < 15 * SECOND) {
        await sleep(10);
        const nowMs = performance.now();
        if (nowMs - lastMs > 50) {
            quietSinceMs = nowMs;
        }
        lastMs = nowMs;
    }
}
