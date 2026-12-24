import { cls, getSql, user_service } from "@triliumnext/core";
import type { Application } from "express";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { refreshAuth } from "../../services/auth.js";
import config from "../../services/config.js";
import etapiTokens from "../../services/etapi_tokens.js";

const INSTANCE_PASSWORD = "demo1234";
const MEMBER = { username: "own-password-member", password: "member1234" };
const NEW_PASSWORD = "changed1234";

let app: Application;
let memberId: string;

describe("Changing one's own password", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        refreshAuth();
        app = await (await import("../../app.js")).default();
        const token = cls.initAsSystem(() => {
            memberId = user_service.createUser(MEMBER.username, null, false);
            return user_service.createSetupLink(memberId).token;
        });
        await cls.initAsSystem(() => user_service.completeSetup(token, MEMBER.password));
    });

    afterAll(() => {
        cls.initAsSystem(() => user_service.deleteUser(memberId));
        config.General.noAuthentication = true;
        refreshAuth();
    });

    it("needs the current password and a valid new one", async () => {
        const member = await signIn(MEMBER);
        for (const [ currentPassword, newPassword ] of [
            [ "wrong", NEW_PASSWORD ], [ MEMBER.password, "abc" ], [ [ MEMBER.password ], NEW_PASSWORD ],
            [ MEMBER.password, undefined ]
        ]) {
            const res = await member.changePassword({ currentPassword, newPassword });
            expect.soft(res.status, `${currentPassword} ${newPassword}`).toBe(400);
            expect.soft(res.body.message).toBeTruthy();
        }
        expect((await member.changePassword()).status).toBe(400);

        await supertest(app).post("/api/users/me/password")
            .send({ currentPassword: MEMBER.password, newPassword: NEW_PASSWORD }).expect(401);
        expect(await getLoginStatus(MEMBER.password)).toBe(302);
    });

    it("signs out the other sessions, and stops a setup link from working", async () => {
        const member = await signIn(MEMBER);
        const otherDevice = await signIn(MEMBER);
        const { authToken } = cls.initAsUser(memberId, () => etapiTokens.createToken("spec"));
        const tokenOfAdmin = cls.initAsSystem(() => etapiTokens.createToken("admin"));
        // `createSetupLink()` stops the current password, unlike a link from before it did.
        cls.initAsSystem(() => getSql().execute("UPDATE users SET setupTokenHash = 'hash' WHERE userId = ?", [ memberId ]));

        const { status } = await member.changePassword({ currentPassword: MEMBER.password, newPassword: NEW_PASSWORD });
        expect(status).toBe(204);

        expect(await member.getStatus()).toBe(200);
        expect(await otherDevice.getStatus()).toBe(401);
        // A copy of the cookie that this browser had must not stay signed in.
        await supertest(app).get("/api/options").set("Cookie", member.firstCookie).expect(401);
        expect(etapiTokens.isValidAuthHeader(authToken)).toBe(false);
        expect(etapiTokens.isValidAuthHeader(tokenOfAdmin.authToken)).toBe(true);
        expect(getSql().getValue("SELECT setupTokenHash FROM users WHERE userId = ?", [ memberId ])).toBeNull();
        expect(await getLoginStatus(MEMBER.password)).toBe(401);
        expect(await getLoginStatus(NEW_PASSWORD)).toBe(302);
    });

    it("keeps a browser signed in for as long as it was", async () => {
        const member = await signIn({ username: MEMBER.username, password: NEW_PASSWORD, rememberMe: 1 });
        const { status, headers } = await member.changePassword({ currentPassword: NEW_PASSWORD, newPassword: MEMBER.password });
        expect(status).toBe(204);
        expect(headers["set-cookie"][0]).toMatch(/Expires=/);
    });

    it("leaves the primary admin to the instance password", async () => {
        const username = cls.initAsSystem(() => user_service.getUserById(user_service.getAdminUserId())?.username);
        const admin = await signIn({ username, password: INSTANCE_PASSWORD });
        const res = await admin.changePassword({ currentPassword: INSTANCE_PASSWORD, newPassword: NEW_PASSWORD });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe("The primary admin signs in with the instance password.");
        expect(await admin.getStatus()).toBe(200);
    });
});

async function signIn(credentials: { username?: string; password: string; rememberMe?: number }) {
    const agent = supertest.agent(app);
    const res = await agent.post("/login").send(credentials).expect(302);
    const csrfToken: string = (await agent.get("/bootstrap").expect(200)).body.csrfToken;
    return {
        changePassword: (body?: Record<string, unknown>) =>
            agent.post("/api/users/me/password").set("x-csrf-token", csrfToken).send(body),
        getStatus: async () => (await agent.get("/api/options")).status,
        firstCookie: res.headers["set-cookie"][0].split(";")[0]
    };
}

async function getLoginStatus(password: string) {
    return (await supertest(app).post("/login").send({ username: MEMBER.username, password })).status;
}
