import { dayjs } from "@triliumnext/commons";
import express, { type Application, type Request as ExpressRequest, type Response as ExpressResponse } from "express";
import { SessionData } from "express-session";
import supertest, { type Response } from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
    cls,
    date_utils,
    events,
    initMessaging,
    options,
    password as passwordService,
    user_service
} from "@triliumnext/core";
import { refreshAuth } from "../services/auth.js";
import config from "../services/config.js";
import { markAsInternalElectronRequest } from "../services/electron_request.js";
import etapiTokens from "../services/etapi_tokens.js";
import openID from "../services/open_id.js";
import totp from "../services/totp.js";
import loginRoute, { createLoginRateLimiter } from "./login.js";
import { revokeUserSessions, type SQLiteSessionStore } from "./session_parser.js";

const desktop = vi.hoisted(() => ({ isElectron: false }));
vi.mock("../services/utils.js", async (orig) => ({
    ...await orig<typeof import("../services/utils.js")>(),
    get isElectron() { return desktop.isElectron; }
}));

let app: Application;
let sessionStore: SQLiteSessionStore;
let CLEAN_UP_INTERVAL: number;

describe("createLoginRateLimiter", () => {
    it("counts failed attempts and stops answering past the limit", async () => {
        const { app, handled } = buildRateLimitedApp((_req, res) => {
            res.status(401).json({ success: false });
        });

        const statuses = await sendRepeatedly(app, 12);

        expect(handled()).toBe(10); // the configured max
        expect(statuses).toEqual([ ...Array(10).fill(401), 429, 429 ]);
    });

    it("refunds every response below 400, which is why a refusal must not be one", async () => {
        // A route answering a refused credential with 200 has its hit handed straight back by
        // `skipSuccessfulRequests`, and the limit is never reached. Guards the contract
        // `createLoginRateLimiter` documents.
        const { app, handled } = buildRateLimitedApp((_req, res) => {
            res.status(200).json({ authenticated: false });
        });

        const statuses = await sendRepeatedly(app, 12);

        expect(handled()).toBe(12);
        expect(statuses).toEqual(Array(12).fill(200));
    });
});

describe("set-password handlers", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        desktop.isElectron = false;
    });

    function setPasswordWith(body: Record<string, unknown>, opts: { internal?: boolean } = {}) {
        const req = { body } as ExpressRequest;
        if (opts.internal) {
            markAsInternalElectronRequest(req);
        }
        const res = { redirect: vi.fn() };
        const result = loginRoute.setPassword(req, res as unknown as ExpressResponse);
        return { result, res };
    }

    it("redirects GET /set-password to the SPA root", () => {
        const res = { redirect: vi.fn() };
        loginRoute.setPasswordPage({} as ExpressRequest, res as unknown as ExpressResponse);
        expect(res.redirect).toHaveBeenCalledWith(".");
    });

    it("refuses to overwrite a password that is already set", async () => {
        vi.spyOn(passwordService, "isPasswordSet").mockReturnValue(true);
        const setPassword = vi.spyOn(passwordService, "setPassword");

        const { result, res } = setPasswordWith({ password1: "new-pass", password2: "new-pass" });

        await expect(result).rejects.toThrow("Password has been already set");
        expect(setPassword).not.toHaveBeenCalled();
        expect(res.redirect).not.toHaveBeenCalled();
    });

    it("rejects mismatched or too-short passwords without storing them", async () => {
        vi.spyOn(passwordService, "isPasswordSet").mockReturnValue(false);
        const setPassword = vi.spyOn(passwordService, "setPassword");

        await expect(setPasswordWith({ password1: "abcd", password2: "abce" }).result)
            .rejects.toThrow("Entered passwords don't match.");
        // Surrounding whitespace is trimmed before the length check.
        await expect(setPasswordWith({ password1: " abc ", password2: "abc" }).result)
            .rejects.toThrow("Password must be at least 4 characters long.");
        expect(setPassword).not.toHaveBeenCalled();
    });

    it("refuses a desktop password sent over the network, but not from the desktop app", async () => {
        desktop.isElectron = true;
        vi.spyOn(passwordService, "isPasswordSet").mockReturnValue(false);
        const setPassword = vi.spyOn(passwordService, "setPassword").mockResolvedValue({ success: true });

        const network = setPasswordWith({ password1: "secret", password2: "secret" });
        await expect(network.result).rejects.toMatchObject({ statusCode: 403 });
        expect(network.res.redirect).not.toHaveBeenCalled();
        expect(setPassword).not.toHaveBeenCalled();

        const renderer = setPasswordWith({ password1: "secret", password2: "secret" }, { internal: true });
        await renderer.result;
        expect(setPassword).toHaveBeenCalledWith("secret");
        expect(renderer.res.redirect).toHaveBeenCalledWith("login");
    });

    it("stores the trimmed password and redirects to the login page", async () => {
        vi.spyOn(passwordService, "isPasswordSet").mockReturnValue(false);
        const setPassword = vi.spyOn(passwordService, "setPassword").mockResolvedValue({ success: true });

        const { result, res } = setPasswordWith({ password1: "  secret  ", password2: "secret" });
        await result;

        expect(setPassword).toHaveBeenCalledWith("secret");
        expect(res.redirect).toHaveBeenCalledWith("login");
    });

    it("answers 400 to a password the data key refuses, which the limiter counts", async () => {
        vi.spyOn(passwordService, "isPasswordSet").mockReturnValue(false);
        vi.spyOn(passwordService, "setPassword").mockResolvedValue({
            success: false, message: "Enter the password it had.", code: "password-not-restored"
        });

        const { result, res } = setPasswordWith({ password1: "a-visitor", password2: "a-visitor" });

        await expect(result).rejects.toMatchObject({ statusCode: 400 });
        expect(res.redirect).not.toHaveBeenCalled();
    });
});

describe("login with OpenID enabled", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("hands the login to the OIDC provider without checking a password or logging the session in", async () => {
        vi.spyOn(openID, "isOpenIDEnabled").mockReturnValue(true);
        const oidcLogin = vi.fn().mockResolvedValue(undefined);
        const regenerate = vi.fn();
        const session: Record<string, unknown> = { regenerate };
        const res = { oidc: { login: oidcLogin }, status: vi.fn(), redirect: vi.fn() };

        await loginRoute.login(
            { body: { password: "demo1234" }, session } as unknown as ExpressRequest,
            res as unknown as ExpressResponse
        );

        expect(oidcLogin).toHaveBeenCalledWith({ returnTo: "/" });
        expect(regenerate).not.toHaveBeenCalled();
        expect(session.loggedIn).toBeUndefined();
        expect(res.status).not.toHaveBeenCalled();
        expect(res.redirect).not.toHaveBeenCalled();
    });
});

describe("Login Route test", () => {

    beforeAll(async () => {
        vi.useFakeTimers();
        const buildApp = (await import("../app.js")).default;
        app = await buildApp();
        ({ sessionStore, CLEAN_UP_INTERVAL } = (await import("./session_parser.js")));
    });

    afterAll(() => {
        vi.useRealTimers();
    });

    it("redirects GET /login to the SPA root with the login marker, since login is served client-side", async () => {
        const res = await supertest(app)
            .get("/login")
            .expect(302);

        expect(res.headers.location).toBe("./?login");
    });

    it("refuses a login or a password sent by the page of another site, which would choose the account", async () => {
        const body = { password: "demo1234", password1: "demo1234", password2: "demo1234", token: "none" };
        for (const url of [ "/login", "/set-password", "/api/setup-account", "/api/setup-account/check" ]) {
            for (const site of [ "cross-site", "same-site" ]) {
                const res = await supertest(app).post(url).set("Sec-Fetch-Site", site).send(body);
                expect.soft(res.status, `${url} ${site}`).toBe(403);
                expect.soft(res.headers["set-cookie"], url).toBeUndefined();
            }
        }
        await supertest(app).post("/login").set("Sec-Fetch-Site", "same-origin").send(body).expect(302);
    });

    it("returns a 401 status, when login fails with wrong password", async () => {

        await supertest(app)
            .post("/login")
            .send({ password: "fakePassword" })
            .expect(401);

    });

    it("returns a 401 status, when the password field is missing or not a string", async () => {
        for (const body of [{}, { password: ["a"] }]) {
            await supertest(app)
                .post("/login")
                .send(body)
                .expect(401);
        }
    });

    it("signs the admin in without a username only while no other user has a password", async () => {
        const adminUsername = cls.init(() => user_service.getUserById(user_service.getAdminUserId())?.username);
        expect(adminUsername).toBeTruthy();

        await supertest(app).post("/login").send({ password: "demo1234" }).expect(302);

        vi.spyOn(user_service, "hasUsersWithOwnPassword").mockReturnValue(true);
        try {
            for (const username of [ undefined, "", "  " ]) {
                const res = await supertest(app).post("/login").send({ username, password: "demo1234" }).expect(401);
                expect(res.body).toEqual({ success: false, factor: "password" });
            }
            await supertest(app).post("/login").send({ username: adminUsername, password: "demo1234" }).expect(302);
        } finally {
            vi.restoreAllMocks();
        }
    });

    it("rejects a TOTP token that is not a string without verifying it", async () => {
        vi.spyOn(totp, "isTotpEnabled").mockReturnValue(true);
        vi.spyOn(totp, "getTotpSecret").mockReturnValue("JBSWY3DPEHPK3PXP");
        const verifyTOTP = vi.spyOn(totp, "verifyTOTP");

        try {
            const res = await supertest(app)
                .post("/login")
                .send({ password: "demo1234", totpToken: ["123456"] })
                .expect(401);

            expect(res.body).toEqual({ success: false, factor: "totp" });
            expect(verifyTOTP).not.toHaveBeenCalled();
        } finally {
            vi.restoreAllMocks();
        }
    });

    it("says why a second factor was refused besides a wrong code", async () => {
        vi.spyOn(totp, "isTotpEnabled").mockReturnValue(true);
        const secret = vi.spyOn(totp, "getTotpSecret").mockReturnValue(null);

        try {
            const unreadable = await supertest(app)
                .post("/login")
                .send({ password: "demo1234", totpToken: "123456" })
                .expect(401);
            expect(unreadable.body).toEqual({
                success: false,
                factor: "totp",
                reason: "unreadable"
            });

            secret.mockReturnValue("JBSWY3DPEHPK3PXP");
            const wrongCodes = { count: 5, lastAt: date_utils.utcNowDateTime() };
            cls.init(() => options.setOption("totpWrongCodeCount", JSON.stringify(wrongCodes)));
            const waiting = await supertest(app)
                .post("/login")
                .send({ password: "demo1234", totpToken: "123456" })
                .expect(401);
            expect(waiting.body).toMatchObject({ success: false, factor: "totp", reason: "wait" });
            expect(waiting.body.waitUntil).toBeGreaterThan(Date.now());
        } finally {
            vi.restoreAllMocks();
            cls.init(() => options.setOption("totpWrongCodeCount", ""));
        }
    });

    describe("login stays reachable with redirectBareDomain enabled (#10552)", () => {
        // The fixture DB contains a #shareRoot note (y0AFOwgOgkWO), so enabling
        // redirectBareDomain arms the bare-domain → share redirect in checkAuth.
        // The login screen is served by the SPA at the root, so an explicit login
        // request must still be able to reach it — otherwise the share redirect
        // locks the owner out of their own instance.
        let originalNoAuthentication: boolean;

        beforeAll(() => {
            // The spec data dir's config.ini enables noAuthentication, which makes
            // checkAuth wave every request through and would mask the redirect
            // behavior under test.
            originalNoAuthentication = config.General.noAuthentication;
            config.General.noAuthentication = false;
            refreshAuth();
            cls.init(() => options.setOption("redirectBareDomain", "true"));
        });

        afterAll(() => {
            config.General.noAuthentication = originalNoAuthentication;
            refreshAuth();
            cls.init(() => options.setOption("redirectBareDomain", "false"));
        });

        it("still redirects the bare domain itself to the share page", async () => {
            const res = await supertest(app).get("/").expect(302);
            expect(res.headers.location).toBe("share");
        });

        it("GET /login ends on the login screen, not the share page", async () => {
            const { res, path } = await followRedirects(app, "/login");

            expect(path).not.toMatch(/^\/share/);
            expect(res.status).toBe(200);
        });

        it("GET /login/ (trailing slash) ends on the login screen, not a redirect loop", async () => {
            const { res, path } = await followRedirects(app, "/login/");

            expect(path).not.toMatch(/^\/share/);
            expect(res.status).toBe(200);
        });

        it("serves the bootstrap payload to a logged-out client instead of redirecting it to share", async () => {
            // The SPA's login screen is driven by the bootstrap `loggedIn: false`
            // payload; if /bootstrap gets bounced to the share page, the login
            // screen can never render even when the SPA itself is served.
            const res = await supertest(app).get("/bootstrap").expect(200);
            expect(res.body.loggedIn).toBe(false);
        });
    });

    describe("Login when 'Remember Me' is ticked", async () => {
        // TriliumNextTODO: make setting cookieMaxAge via env variable work
        // => process.env.TRILIUM_SESSION_COOKIEMAXAGE
        // the custom cookieMaxAge is currently hardocded in the test data dir's config.ini

        let res: Response;
        let setCookieHeader: string;
        let expectedExpiresDate: string;

        beforeAll(async () => {
            const CUSTOM_MAX_AGE_SECONDS = 86400;

            expectedExpiresDate = dayjs().utc().add(CUSTOM_MAX_AGE_SECONDS, "seconds").toDate().toUTCString();
            res = await supertest(app)
                .post("/login")
                .send({ password: "demo1234", rememberMe: 1 })
                .expect(302);
            setCookieHeader = res.headers["set-cookie"][0];
        });

        it("sets correct Expires for the cookie", async () => {
            // match for e.g. "Expires=Wed, 07 May 2025 07:02:59 GMT;"
            const expiresCookieRegExp = /Expires=(?<date>[\w\s,:]+)/;
            const expiresCookieMatch = setCookieHeader.match(expiresCookieRegExp);
            const actualExpiresDate = new Date(expiresCookieMatch?.groups?.date || "").toUTCString();

            expect(actualExpiresDate).to.not.eql("Invalid Date");

            // ignore the seconds in the comparison, just to avoid flakiness in tests,
            // if for some reason execution is slow between calculation of expected and actual
            expect(actualExpiresDate.slice(0,23)).toBe(expectedExpiresDate.slice(0,23));
        });

        it("sets the correct sesssion data", async () => {
            // Check the session is stored in the database.
            const { session, expiry } = await getSessionFromCookie(setCookieHeader);
            expect(session!).toBeTruthy();
            expect(session!.cookie.expires).toBeTruthy();
            expect(new Date(session!.cookie.expires!).toUTCString().substring(0, 23))
                .toBe(expectedExpiresDate.substring(0, 23));
            expect(session!.loggedIn).toBe(true);
            expect(expiry).toStrictEqual(new Date(session!.cookie.expires!));
        });

        it("doesn't renew the session on subsequent requests", async () => {
            const { expiry: originalExpiry } = await getSessionFromCookie(setCookieHeader);

            // Simulate user waiting half the period before the session expires.
            vi.setSystemTime(originalExpiry!.getTime() - (originalExpiry!.getTime() - Date.now()) / 2);

            // Make a request to renew the session.
            await supertest(app)
                .get("/")
                .set("Cookie", setCookieHeader)
                .expect(200);

            // Check the session is still valid and has not been renewed.
            const { session, expiry } = await getSessionFromCookie(setCookieHeader);
            expect(session).toBeTruthy();
            expect(expiry!.getTime()).toStrictEqual(originalExpiry!.getTime());
        });

        it("cleans up expired sessions", async () => {
            let { session, expiry } = await getSessionFromCookie(setCookieHeader);
            expect(session).toBeTruthy();
            expect(expiry).toBeTruthy();

            vi.setSystemTime(expiry!);
            cls.init(() => vi.advanceTimersByTime(CLEAN_UP_INTERVAL));
            ({ session } = await getSessionFromCookie(setCookieHeader));
            expect(session).toBeFalsy();
        });
    });

    describe("Login when 'Remember Me' is not ticked", async () => {
        let res: Response;
        let setCookieHeader: string;

        beforeAll(async () => {
            res = await supertest(app)
                .post("/login")
                .send({ password: "demo1234" })
                .expect(302);

            setCookieHeader = res.headers["set-cookie"][0];
        });

        it("does not set Expires", async () => {
            // match for e.g. "Expires=Wed, 07 May 2025 07:02:59 GMT;"
            expect(setCookieHeader).not.toMatch(/Expires=(?<date>[\w\s,:]+)/);
        });

        it("stores the session in the database", async () => {
            const { session, expiry } = await getSessionFromCookie(setCookieHeader);
            expect(session!).toBeTruthy();
            expect(session!.cookie.expires).toBeUndefined();
            expect(session!.loggedIn).toBe(true);

            const expectedExpirationDate = dayjs().utc().add(1, "day").toDate();
            expect(expiry?.getTime()).toBeGreaterThan(new Date().getTime());
            expect(expiry?.getTime()).toBeLessThanOrEqual(expectedExpirationDate.getTime());
        });

        it("renews the session on subsequent requests", async () => {
            const { expiry: originalExpiry } = await getSessionFromCookie(setCookieHeader);

            // Simulate user waiting half the period before the session expires.
            vi.setSystemTime(originalExpiry!.getTime() - (originalExpiry!.getTime() - Date.now()) / 2);

            // Make a request to renew the session.
            await supertest(app)
                .get("/")
                .set("Cookie", setCookieHeader)
                .expect(200);

            // Check the session is still valid and has been renewed.
            const { session, expiry } = await getSessionFromCookie(setCookieHeader);
            expect(session).toBeTruthy();
            expect(expiry!.getTime()).toBeGreaterThan(originalExpiry!.getTime());
        });

        it("keeps session up to 24 hours", async () => {
            // Simulate user waiting 23 hours.
            vi.setSystemTime(dayjs().add(23, "hours").toDate());
            vi.advanceTimersByTime(CLEAN_UP_INTERVAL);

            // Check the session is still valid.
            const { session } = await getSessionFromCookie(setCookieHeader);
            expect(session).toBeTruthy();
        });

        it("cleans up expired sessions", async () => {
            let { session, expiry } = await getSessionFromCookie(setCookieHeader);
            expect(session).toBeTruthy();
            expect(expiry).toBeTruthy();

            vi.setSystemTime(expiry!);
            vi.advanceTimersByTime(CLEAN_UP_INTERVAL);
            ({ session } = await getSessionFromCookie(setCookieHeader));
            expect(session).toBeFalsy();
        });
    });

    describe("Password change revokes sessions", () => {
        let originalHash: string;
        const disconnectAllClients = vi.fn();
        const disconnectUserClients = vi.fn();
        const disconnectSessionClients = vi.fn();

        beforeAll(() => {
            originalHash = cls.init(() => options.getOption("passwordVerificationHash"));
            initMessaging({
                attachToHttpServer() {},
                disconnectAllClients,
                disconnectUserClients,
                disconnectSessionClients,
                sendMessageToAllClients() {},
                sendMessageToClient: () => false,
                setClientMessageHandler() {}
            } as Parameters<typeof initMessaging>[0]);
        });

        afterEach(() => {
            cls.init(() => options.setOption("passwordVerificationHash", originalHash));
            disconnectAllClients.mockClear();
        });

        async function logIn() {
            const res = await supertest(app)
                .post("/login")
                .send({ password: "demo1234" })
                .expect(302);
            const cookie = res.headers["set-cookie"][0];
            expect((await getSessionFromCookie(cookie)).session?.loggedIn).toBe(true);
            return cookie;
        }

        it("signs a member in with their own password, and logs out only that member on revocation", async () => {
            // Signs the admin in first: once a member has a password, the admin needs a username too.
            const adminCookie = await logIn();
            const username = `login-member-${Date.now()}`;
            const userId = cls.init(() => user_service.createUser(username, null, false));
            try {
                const { token } = cls.init(() => user_service.createSetupLink(userId));
                expect(await cls.init(() => user_service.completeSetup(token, "member1234"))).toBe(true);

                await supertest(app).post("/login").send({ username, password: ["member1234"] }).expect(401);
                const res = await supertest(app).post("/login").send({ username, password: "member1234" }).expect(302);
                const memberCookie = res.headers["set-cookie"][0];
                expect((await getSessionFromCookie(memberCookie)).session?.userId).toBe(userId);

                cls.init(() => revokeUserSessions(userId, "spec"));

                expect((await getSessionFromCookie(memberCookie)).session).toBeFalsy();
                expect((await getSessionFromCookie(adminCookie)).session?.loggedIn).toBe(true);
                expect(disconnectUserClients).toHaveBeenCalledWith(userId, "spec", undefined);
            } finally {
                cls.init(() => user_service.deleteUser(userId));
            }
        });

        it("closes the WebSocket connections of a session that logs out", async () => {
            const agent = supertest.agent(app);
            const res = await agent.post("/login").send({ password: "demo1234" }).expect(302);
            const sessionId = decodeURIComponent(res.headers["set-cookie"][0].split(";")[0].split("=")[1]).slice(2).split(".")[0];
            const { csrfToken } = (await agent.get("/bootstrap").expect(200)).body;
            expect(disconnectSessionClients).not.toHaveBeenCalled();

            await agent.post("/logout").set("x-csrf-token", csrfToken).expect(302);

            expect(disconnectSessionClients).toHaveBeenCalledExactlyOnceWith(sessionId, "logged out");
        });

        it("revokes the ETAPI tokens of the primary admin too, but only beside other users", () => {
            const createToken = () => cls.initAsSystem(() => etapiTokens.createToken("spec")).authToken;
            const changeHash = (hash: string) => cls.initAsSystem(() => options.setOption("passwordVerificationHash", hash));

            const token = createToken();
            changeHash("changed-alone");
            expect(etapiTokens.isValidAuthHeader(token)).toBe(true);

            const userId = cls.initAsSystem(() => user_service.createUser(`login-tokens-${Date.now()}`, null, false));
            try {
                const memberToken = cls.initAsUser(userId, () => etapiTokens.createToken("spec")).authToken;
                changeHash("changed-beside-others");
                expect(etapiTokens.isValidAuthHeader(token)).toBe(false);
                expect(etapiTokens.isValidAuthHeader(memberToken)).toBe(true);
            } finally {
                cls.initAsSystem(() => user_service.deleteUser(userId));
            }
        });

        it("keeps sessions when an unrelated option changes", async () => {
            const cookie = await logIn();
            cls.init(() => options.setOption("redirectBareDomain", "false"));
            expect((await getSessionFromCookie(cookie)).session?.loggedIn).toBe(true);
            expect(disconnectAllClients).not.toHaveBeenCalled();
        });

        it("removes every session when the password changes on this instance", async () => {
            const first = await logIn();
            const second = await logIn();

            cls.init(() => options.setOption("passwordVerificationHash", "changed-locally"));

            expect((await getSessionFromCookie(first)).session).toBeFalsy();
            expect((await getSessionFromCookie(second)).session).toBeFalsy();
            expect(disconnectAllClients).toHaveBeenCalled();
        });

        it("removes every session when a password change arrives by sync", async () => {
            const cookie = await logIn();

            cls.init(() => events.emit(events.ENTITY_CHANGE_SYNCED, {
                entityName: "options",
                entityRow: { name: "passwordVerificationHash", value: "changed-remotely", isSynced: 1 }
            }));

            expect((await getSessionFromCookie(cookie)).session).toBeFalsy();
            expect(disconnectAllClients).toHaveBeenCalled();
        });
    });
}, 100_000);

// Runs last: it spends the budget of failed logins, which the apps of this file share.
describe("password checks of a signed-in session", () => {
    it("limit how often the password can be guessed", async () => {
        const { default: buildApp } = await import("../app.js");
        const agent = supertest.agent(await buildApp());
        await agent.post("/login").send({ password: "demo1234" }).expect(302);
        const { csrfToken } = (await agent.get("/bootstrap").expect(200)).body;
        const guess = async () => {
            const statuses: number[] = [];
            for (const [ url, body ] of [
                [ "/api/login/protected", { password: "a guess" } ],
                [ "/api/password/change", { current_password: "a guess", new_password: "new12345" } ]
            ] as const) {
                statuses.push((await agent.post(url).set("x-csrf-token", csrfToken).send(body)).status);
            }
            return statuses;
        };

        // The logins refused by the specs above count too, so only the end is certain.
        expect(await guess()).toEqual([ 400, 400 ]);
        for (let i = 0; i < 5; i++) {
            await guess();
        }
        expect(await guess()).toEqual([ 429, 429 ]);
    });
});

const MAX_REDIRECT_HOPS = 5;

/**
 * Follows 3xx redirects the way a browser would, resolving relative `Location`
 * headers (".", "share", …) against the current URL. Stops after
 * {@link MAX_REDIRECT_HOPS} hops so redirect loops surface as a final 3xx
 * response instead of hanging the test.
 */
async function followRedirects(app: Application, startPath: string) {
    let url = new URL(startPath, "http://localhost");
    let res = await supertest(app).get(url.pathname + url.search);

    for (let hop = 0; hop < MAX_REDIRECT_HOPS && res.status >= 300 && res.status < 400; hop++) {
        const location = res.headers.location;
        if (!location) {
            break;
        }

        url = new URL(location, url);
        res = await supertest(app).get(url.pathname + url.search);
    }

    return { res, path: url.pathname };
}

async function getSessionFromCookie(setCookieHeader: string) {
    // Extract the session ID from the cookie.
    const sessionIdMatch = setCookieHeader.match(/trilium.sid=(?<sessionId>[^;]+)/)?.[1];
    expect(sessionIdMatch).toBeTruthy();

    // Check the session is stored in the database.
    const sessionId = decodeURIComponent(sessionIdMatch!).slice(2).split(".")[0];
    return {
        session: await getSessionFromStore(sessionId),
        expiry: sessionStore.getSessionExpiry(sessionId)
    };
}

function getSessionFromStore(sessionId: string) {
    return new Promise<SessionData | null | undefined>((resolve, reject) => {
        sessionStore.get(sessionId, (err, session) => {
            if (err) {
                reject(err);
            } else {
                resolve(session);
            }
        });
    });
}

/** An app whose only route counts how many requests made it past the limiter. */
function buildRateLimitedApp(handler: express.RequestHandler) {
    let handled = 0;

    const app = express();
    app.post("/login", createLoginRateLimiter(), (req, res, next) => {
        handled++;
        handler(req, res, next);
    });

    return { app, handled: () => handled };
}

async function sendRepeatedly(app: Application, count: number) {
    const statuses: number[] = [];

    // Sequentially: the limiter's budget is spent in request order, which is what's asserted.
    for (let i = 0; i < count; i++) {
        statuses.push((await supertest(app).post("/login")).status);
    }

    return statuses;
}
