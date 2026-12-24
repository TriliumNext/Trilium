import {
    app_info as appInfo, cls, date_utils as dateUtils, options, user_service
} from "@triliumnext/core";
import type { Application, Request } from "express";
import supertest from "supertest";
import { beforeAll, describe, expect, it, vi } from "vitest";

import etapiTokenService from "../../services/etapi_tokens.js";
import sqlInit from "../../services/sql_init.js";
import totpService from "../../services/totp.js";
import utils from "../../services/utils.js";
import loginApiRoute from "./login.js";

function syncReq(body: Record<string, unknown>) {
    const session: Record<string, unknown> = {
        // mimic express-session: regenerate clears the session and invokes the callback
        regenerate(cb: (err?: unknown) => void) {
            regenerateCalled = true;
            for (const key of Object.keys(session)) {
                if (key !== "regenerate") {
                    delete session[key];
                }
            }
            cb();
        }
    };
    return { body, session } as unknown as Request;
}

let regenerateCalled = false;

describe("Login (sync) API", () => {
    it("rejects a timestamp that is out of sync", async () => {
        const stale = dateUtils.utcDateTimeStr(new Date(Date.now() - 10 * 60 * 1000));
        const result = await loginApiRoute.loginSync(syncReq({ timestamp: stale, syncVersion: appInfo.syncVersion }));
        expect(result[0]).toBe(401);
    });

    it("rejects a non-matching sync version", async () => {
        const now = dateUtils.utcNowDateTime();
        const result = await loginApiRoute.loginSync(syncReq({ timestamp: now, syncVersion: appInfo.syncVersion + 1 }));
        expect(result[0]).toBe(400);
        expect((result[1] as { message: string }).message).toContain("Non-matching sync versions");
    });

    it("rejects an incorrect hash", async () => {
        const now = dateUtils.utcNowDateTime();
        const result = await loginApiRoute.loginSync(syncReq({ timestamp: now, syncVersion: appInfo.syncVersion, hash: "wrong" }));
        expect(result[0]).toBe(400);
        expect((result[1] as { message: string }).message).toContain("Sync login credentials are incorrect");
    });

    it("logs in with a correct HMAC of the document secret and regenerates the session", async () => {
        const now = dateUtils.utcNowDateTime();
        const documentSecret = options.getOption("documentSecret");
        const hash = utils.hmac(documentSecret, now);
        const req = syncReq({ timestamp: now, syncVersion: appInfo.syncVersion, hash });
        regenerateCalled = false;
        const result = await loginApiRoute.loginSync(req) as { instanceId: string; maxEntityChangeId: number };
        expect(result.instanceId).toBeTruthy();
        // session must be regenerated (fixation protection) before being marked as logged in
        expect(regenerateCalled).toBe(true);
        expect(req.session.loggedIn).toBe(true);
        expect(req.session.sessionKind).toBe("sync");
    });

    it("refuses to sync when the database has no schema", async () => {
        vi.spyOn(sqlInit, "schemaExists").mockReturnValue(false);
        try {
            const req = syncReq({ timestamp: dateUtils.utcNowDateTime(), syncVersion: appInfo.syncVersion });
            expect(await loginApiRoute.loginSync(req)).toEqual([ 500, { message: "DB schema does not exist, can't sync." } ]);
            expect(req.session.loggedIn).toBeUndefined();
        } finally {
            vi.restoreAllMocks();
        }
    });

    it("does not log the session in when regenerating it fails", async () => {
        const now = dateUtils.utcNowDateTime();
        const hash = utils.hmac(options.getOption("documentSecret"), now);
        const session: Record<string, unknown> = {
            regenerate(cb: (err?: unknown) => void) {
                cb(new Error("store unavailable"));
            }
        };
        const req = { body: { timestamp: now, syncVersion: appInfo.syncVersion, hash }, session } as unknown as Request;

        await expect(loginApiRoute.loginSync(req)).rejects.toThrow("store unavailable");
        expect(session.loggedIn).toBeUndefined();
    });
});

// Integration test that drives the request through the real route registration
// (app.js -> routes.ts). loginSync is async, so it MUST be registered with
// `asyncRoute`; the synchronous `route()` wraps the handler in better-sqlite3's
// `db.transaction()`, which throws "Transaction function cannot return a promise"
// for an async handler. A direct unit call (above) cannot catch that regression.
describe("Login (sync) API (integration)", () => {
    let agent: ReturnType<typeof supertest.agent>;

    beforeAll(async () => {
        const buildApp = (await import("../../app.js")).default;
        const app: Application = await buildApp();
        agent = supertest.agent(app);
    });

    it("logs in over HTTP through the transactional route wrapper", async () => {
        const now = dateUtils.utcNowDateTime();
        const documentSecret = options.getOption("documentSecret");
        const hash = utils.hmac(documentSecret, now);

        const res = await agent
            .post("/api/login/sync")
            .send({ timestamp: now, syncVersion: appInfo.syncVersion, hash })
            .expect(200);

        expect(res.body.instanceId).toBeTruthy();
    });

    it("refuses a sync client while the server has several users, and takes it again after", async () => {
        const logIn = () => {
            const timestamp = dateUtils.utcNowDateTime();
            const hash = utils.hmac(options.getOption("documentSecret"), timestamp);
            return agent.post("/api/login/sync")
                .send({ timestamp, syncVersion: appInfo.syncVersion, hash });
        };
        const credentials = Buffer.from(":demo1234").toString("base64");
        const getSeed = () => agent.get("/api/setup/sync-seed").set("trilium-cred", credentials);

        await logIn().expect(200);
        await agent.get("/api/sync/check").expect(200);
        await getSeed().expect(200);

        const userId = cls.initAsSystem(() => user_service.createUser("sync-off", null, false));
        try {
            // The session from before the user was added is refused too.
            for (const response of [
                await logIn(), await agent.get("/api/sync/check"),
                await agent.put("/api/sync/update").send({ entities: [] }), await getSeed()
            ]) {
                expect.soft(response.status).toBe(403);
                expect.soft(response.text).toContain("several users");
                expect.soft(response.text).not.toContain("documentSecret");
            }
        } finally {
            cls.initAsSystem(() => user_service.deleteUser(userId));
        }

        await logIn().expect(200);
        await agent.get("/api/sync/check").expect(200);
    });
});

describe("Login (token) API", () => {
    it("rejects an incorrect password", async () => {
        const req = { body: { password: "wrongpassword" } } as unknown as Request;
        expect(await loginApiRoute.token(req)).toEqual(
            [401, { message: "Incorrect credential", factor: "password" }]
        );
    });

    it("issues an ETAPI token for the correct password", async () => {
        const req = { body: { password: "demo1234", tokenName: "spec-sender" } } as unknown as Request;
        const result = await cls.init(() => loginApiRoute.token(req)) as { token: string };
        expect(result.token).toBeTruthy();
        expect(etapiTokenService.isValidAuthHeader(result.token)).toBe(true);
        expect(etapiTokenService.getTokens().some(t => t.name === "spec-sender")).toBe(true);
    });

    it("names the token after Trilium Sender when the client sends no name", async () => {
        const req = { body: { password: "demo1234" } } as unknown as Request;
        const result = await cls.init(() => loginApiRoute.token(req)) as { token: string };
        const parsed = etapiTokenService.parseAuthToken(result.token);
        const token = etapiTokenService.getTokens().find(t => t.etapiTokenId === parsed?.etapiTokenId);
        expect(token?.name).toBe("Trilium Sender / Web Clipper");
    });

    it("signs in the user whose username is sent, and the primary admin without one", async () => {
        const createToken = (body: object) =>
            cls.init(() => loginApiRoute.token({ body } as unknown as Request)) as Promise<{ token: string }>;
        const ownerOf = ({ token }: { token: string }) => cls.initAsSystem(() => {
            const etapiToken = etapiTokenService.getTokenByAuthHeader(token);
            return etapiToken && etapiTokenService.getOwner(etapiToken)?.userId;
        });
        const refused = [ 401, { message: "Incorrect credential", factor: "password" } ];

        const adminId = cls.init(() => user_service.getAdminUserId());
        const adminUsername = cls.init(() => user_service.getUserById(adminId)?.username);
        const memberId = cls.initAsSystem(() => user_service.createUser("clipper-member", null, false));
        try {
            const link = cls.initAsSystem(() => user_service.createSetupLink(memberId));
            await cls.initAsSystem(() => user_service.completeSetup(link.token, "member1234"));

            const username = " clipper-member ";
            expect(ownerOf(await createToken({ username, password: "member1234" }))).toBe(memberId);
            // Trilium Sender and earlier versions of the clipper send no username.
            expect(ownerOf(await createToken({ password: "demo1234" }))).toBe(adminId);
            expect(ownerOf(await createToken({ username: adminUsername, password: "demo1234" }))).toBe(adminId);

            for (const body of [
                { username, password: "demo1234" }, { username, password: [ "member1234" ] },
                { password: "member1234" }, { username: "nobody", password: "demo1234" }
            ]) {
                expect(await createToken(body)).toEqual(refused);
            }
        } finally {
            cls.initAsSystem(() => user_service.deleteUser(memberId));
        }
    });

    it("rejects login when TOTP is enabled and the submitted token is wrong", async () => {
        cls.init(() => {
            totpService.setSecret("JBSWY3DPEHPK3PXP"); // stores a secret so TOTP counts as enabled
        });

        const req = { body: { password: "demo1234", totpToken: "000000" } } as unknown as Request;
        expect(await cls.init(() => loginApiRoute.token(req))).toEqual(
            [401, { message: "Incorrect credential", factor: "totp" }]
        );
    });
});
