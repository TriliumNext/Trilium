import { cls, getLog, user_service } from "@triliumnext/core";
import { createHmac } from "crypto";
import express from "express";
import type { SessionData } from "express-session";
import supertest from "supertest";
import { describe, expect, it, vi } from "vitest";

import sessionSecret from "../services/session_secret.js";
import sql from "../services/sql.js";
import sessionParser, { revokeUserSessions, sessionStore, SQLiteSessionStore } from "./session_parser.js";

const store = new SQLiteSessionStore();

function get(sid: string) {
    return new Promise<SessionData | null | undefined>((resolve, reject) =>
        store.get(sid, (err, session) => (err ? reject(err) : resolve(session))));
}

function set(sid: string, session: SessionData) {
    return new Promise<void>((resolve, reject) =>
        cls.init(() => store.set(sid, session, err => (err ? reject(err) : resolve()))));
}

function destroy(sid: string) {
    return new Promise<void>((resolve, reject) =>
        cls.init(() => store.destroy(sid, err => (err ? reject(err) : resolve()))));
}

function touch(sid: string, session: SessionData) {
    return new Promise<void>((resolve, reject) =>
        cls.init(() => store.touch(sid, session, err => (err ? reject(err) : resolve()))));
}

const baseSession = (expires?: Date) => ({
    cookie: expires ? { expires } : {},
    loggedIn: true,
    sessionKind: "interactive",
    userId: user_service.getAdminUserId()
}) as unknown as SessionData;

describe("SQLiteSessionStore", () => {
    it("stores, reads and removes a session", async () => {
        await set("sess-1", baseSession());
        expect((await get("sess-1"))?.loggedIn).toBe(true);
        expect(store.getSessionExpiry("sess-1")).toBeInstanceOf(Date);

        await destroy("sess-1");
        expect(await get("sess-1")).toBeNull();
    });

    it("returns null for an unknown session and its expiry", async () => {
        expect(await get("does-not-exist")).toBeNull();
        expect(store.getSessionExpiry("does-not-exist")).toBeNull();
    });

    it("uses the cookie expiry when one is provided", async () => {
        const expires = new Date(Date.now() + 5 * 60 * 1000);
        await set("sess-2", baseSession(expires));
        expect(store.getSessionExpiry("sess-2")?.getTime()).toBe(expires.getTime());
    });

    it("touch renews a non-persistent session but leaves a persistent one untouched", async () => {
        await set("sess-3", baseSession());
        const before = store.getSessionExpiry("sess-3")?.getTime() ?? 0;
        expect(before).toBeGreaterThan(0);
        // No cookie.expires → touch pushes the expiry forward.
        await touch("sess-3", baseSession());
        expect(store.getSessionExpiry("sess-3")?.getTime() ?? 0).toBeGreaterThanOrEqual(before);

        // cookie.expires present → touch is a no-op (early return).
        await touch("sess-3", baseSession(new Date(Date.now() + 60_000)));
        expect(store.getSessionExpiry("sess-3")).toBeInstanceOf(Date);
    });
});

describe("sessionParser with a session revoked during a request", () => {
    it("does not bring the session back, while a new and a regenerated one are stored", async () => {
        const app = express();
        app.use(sessionParser);
        const userId = user_service.getAdminUserId();
        const logIn = (req: express.Request) => Object.assign(req.session, { loggedIn: true, sessionKind: "interactive", userId });
        app.get("/login", (req, res) => {
            logIn(req);
            res.json({ id: req.sessionID });
        });
        app.get("/regenerate", (req, res) => {
            req.session.regenerate(() => {
                logIn(req);
                // Saved twice, as by a route that saves the session itself.
                req.session.save(() => {
                    req.session.ssoError = "wrong_account";
                    res.json({ id: req.sessionID });
                });
            });
        });
        app.get("/modify", (req, res) => {
            req.session.ssoError = "wrong_account";
            res.json({ id: req.sessionID });
        });
        app.get("/revoke", (req, res) => {
            cls.init(() => revokeUserSessions(userId, "spec"));
            req.session.ssoError = "not_enrolled";
            res.json({ id: req.sessionID });
        });
        const ask = async (url: string, cookie = "") => {
            const res = await supertest(app).get(url).set("Cookie", cookie).expect(200);
            return { id: res.body.id as string, cookie: res.headers["set-cookie"]?.[0].split(";")[0] };
        };
        const stored = (id: string) => sql.getValue<string>("SELECT data FROM sessions WHERE id = ?", [ id ]);

        const first = await ask("/login");
        expect(stored(first.id)).toContain(userId);
        const second = await ask("/regenerate", first.cookie);
        expect(second.id).not.toBe(first.id);
        expect(stored(first.id)).toBeFalsy();
        expect(stored(second.id)).toContain("wrong_account");

        const third = await ask("/login");
        await ask("/modify", third.cookie);
        expect(stored(third.id)).toContain("wrong_account");
        await ask("/revoke", third.cookie);
        expect(stored(third.id)).toBeFalsy();
        expect(sessionStore.getSessionExpiry(third.id)).toBeNull();
    });
});

describe("sessionParser with several session cookies", () => {
    const app = express();
    app.use(sessionParser);
    app.get("/", (req, res) => {
        res.json({ sessionID: req.sessionID, loggedIn: req.session.loggedIn ?? false });
    });

    function signed(sid: string) {
        const signature = createHmac("sha256", sessionSecret).update(sid).digest("base64").replace(/=+$/, "");
        return encodeURIComponent(`s:${sid}.${signature}`);
    }

    function request(cookie: string) {
        return supertest(app).get("/").set("Cookie", cookie);
    }

    it("uses the logged-in session when a stale cookie comes first", async () => {
        await set("live-session", baseSession());
        const warn = vi.spyOn(getLog(), "warn");

        const res = await request(`trilium.sid=${signed("stale-session")}; other=1; trilium.sid=${signed("live-session")}`);
        expect(res.body).toEqual({ sessionID: "live-session", loggedIn: true });
        expect(warn).toHaveBeenCalledOnce();
        expect(String(warn.mock.calls[0][0])).toContain(`2 "trilium.sid" cookies`);

        await request(`trilium.sid=${signed("stale-session")}; trilium.sid=${signed("live-session")}`);
        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });

    it("keeps the cookie of an interactive session over one of a sync session", async () => {
        await set("sync-session", { ...baseSession(), sessionKind: "sync" } as SessionData);
        await set("person-session", baseSession());

        const res = await request(
            `trilium.sid=${signed("sync-session")}; trilium.sid=${signed("person-session")}`
        );
        expect(res.body).toEqual({ sessionID: "person-session", loggedIn: true });
    });

    it("never picks a session whose cookie signature does not verify", async () => {
        await set("forged-session", baseSession());
        const forged = encodeURIComponent("s:forged-session.invalid-signature");

        const res = await request(`trilium.sid=${signed("stale-session")}; trilium.sid=${forged}`);
        expect(res.body.loggedIn).toBe(false);
        expect(res.body.sessionID).not.toBe("forged-session");
    });

    it("passes over undecodable, unsigned and unreadable session cookies", async () => {
        await set("corrupt-session", baseSession());
        cls.init(() => sql.execute(
            /*sql*/`UPDATE sessions SET data = 'not json' WHERE id = ?`, [ "corrupt-session" ]
        ));
        await set("kept-session", baseSession());

        const res = await request([
            "trilium.sid=%E0%A4%A",
            "trilium.sid=unsigned-session",
            `trilium.sid=${signed("corrupt-session")}`,
            `trilium.sid=${signed("kept-session")}`
        ].join("; "));
        expect(res.body).toEqual({ sessionID: "kept-session", loggedIn: true });
    });
});
