import { cls, user_service } from "@triliumnext/core";
import type { Application } from "express";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { refreshAuth } from "../services/auth.js";
import config from "../services/config.js";

type Method = "get" | "post" | "put" | "patch" | "delete";
type Client = Awaited<ReturnType<typeof signIn>>;

const INSTANCE_PASSWORD = "demo1234";
const MEMBER = { username: "admin-only-member", password: "member1234" };

let app: Application;
let memberId: string;
let member: Client;
let admin: Client;

/** The routes of the server that `adminOnly()` wraps, asked through the real app. */
describe("Admin-only routes (server)", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        refreshAuth();
        app = await (await import("../app.js")).default();
        // Once a member has a password, the admin needs a username too.
        admin = await signIn({ password: INSTANCE_PASSWORD });
        const setupToken = cls.initAsSystem(() => {
            memberId = user_service.createUser(MEMBER.username, null, false);
            return user_service.createSetupLink(memberId).token;
        });
        await cls.initAsSystem(() => user_service.completeSetup(setupToken, MEMBER.password));
        member = await signIn(MEMBER);
    });

    afterAll(() => {
        cls.initAsSystem(() => user_service.deleteUser(memberId));
        config.General.noAuthentication = true;
        refreshAuth();
    });

    it("refuse a member, even one who knows the instance password", async () => {
        const routes: [ Method, string ][] = [
            [ "get", "/api/totp/generate" ],
            [ "post", "/api/totp/verify" ],
            [ "post", "/api/totp/enable" ],
            [ "get", "/api/totp/status" ],
            [ "post", "/api/totp/reset" ],
            [ "put", "/api/totp/method" ],
            [ "get", "/api/oauth/status" ],
            [ "get", "/api/oauth/validate" ],
            [ "post", "/api/oauth/disconnect" ],
            [ "post", "/api/totp_recovery/regenerate" ],
            [ "get", "/api/totp_recovery/enabled" ],
            [ "get", "/api/totp_recovery/used" ],
            [ "get", "/api/sign-in/records" ],
            [ "post", "/api/database/download-token" ],
            [ "get", "/api/keyring/status" ],
            [ "post", "/api/keyring/confirmations" ],
            [ "post", "/api/keyring/confirmations/AAAAAAAAAAAA" ],
            [ "get", "/api/script-secrets" ],
            [ "put", "/api/script-secrets/script/root/secrets/token" ],
            [ "delete", "/api/script-secrets/script/root/secrets/token" ],
            [ "delete", "/api/script-secrets/script/root/approval" ],
            [ "get", "/api/script-secrets/script/root/review" ],
            [ "get", "/api/metrics" ],
            [ "get", "/api/network-addresses" ],
            [ "post", "/api/notes/abc/save-to-tmp-dir" ],
            [ "post", "/api/notes/abc/upload-modified-file" ],
            [ "post", "/api/attachments/abc/save-to-tmp-dir" ],
            [ "post", "/api/attachments/abc/upload-modified-file" ],
            // The type is invalid, so that no copy is made if the request gets past the check.
            [ "post", "/api/database/anonymize/none" ],
            [ "get", "/api/database/anonymized-databases" ],
            [ "get", "/api/database/anonymized/download" ],
            [ "delete", "/api/database/anonymized" ],
            [ "post", "/api/database/vacuum-database" ],
            [ "get", "/api/database/compaction-estimate" ],
            [ "post", "/api/database/find-and-fix-consistency-issues" ],
            [ "get", "/api/database/check-integrity" ],
            [ "post", "/api/ocr/batch-process" ],
            [ "get", "/api/ocr/batch-progress" ],
            [ "get", "/api/database/backup/download" ],
            [ "post", "/api/notification-channels" ],
            [ "patch", "/api/notification-channels/abc" ],
            [ "delete", "/api/notification-channels/abc" ],
            [ "post", "/api/notification-channels/resume" ],
            [ "get", "/api/notification-channels/abc/secret" ],
            [ "put", "/api/notification-channels/abc/secret" ],
            [ "delete", "/api/notification-channels/abc/secret" ],
            [ "get", "/api/notification-channels/email-host" ],
            [ "get", "/api/notification-channels/abc/email" ],
            [ "put", "/api/notification-channels/abc/email" ],
            [ "delete", "/api/notification-channels/abc/email" ],
            [ "post", "/api/notification-channels/abc/email/check" ],
            [ "get", "/api/notification-channels/abc/email/oauth" ],
            [ "post", "/api/notification-channels/abc/email/oauth" ],
            [ "delete", "/api/notification-channels/abc/email/oauth/pending" ],
            [ "delete", "/api/notification-channels/abc/email/oauth" ]
        ];
        for (const [ method, url ] of routes) {
            const { status, body } = await member.ask(method, url);
            expect.soft({ status, reason: body.reason }, `${method} ${url}`)
                .toEqual({ status: 403, reason: "admin-only" });
        }
    });

    it("answer an admin", async () => {
        for (const url of [
            "/api/totp/status", "/api/oauth/status", "/api/sign-in/records", "/api/keyring/status",
            "/api/metrics", "/api/network-addresses",
            "/api/database/anonymized-databases", "/api/database/check-integrity",
            "/api/ocr/batch-progress"
        ]) {
            expect.soft((await admin.ask("get", url)).status, url).toBe(200);
        }
    });

    it("leave a member the requests that every client makes", async () => {
        for (const url of [ "/api/app-info", "/api/system-checks", "/api/options", "/api/tree" ]) {
            expect.soft((await member.ask("get", url)).status, url).toBe(200);
        }
    });

    // Runs last: it spends the budget of failed logins of the whole app.
    it("limit how often the instance password can be guessed once signed in", async () => {
        const guesses: [ Client, string, object ][] = [
            [ member, "/api/login/protected", { password: "a guess" } ],
            [ admin, "/api/password/change", { current_password: "a guess", new_password: "new12345" } ]
        ];
        const guess = async () => {
            const statuses: number[] = [];
            for (const [ client, url, body ] of guesses) {
                statuses.push((await client.ask("post", url, body)).status);
            }
            return statuses;
        };

        // The requests refused by the specs above count too, so only the end is certain.
        expect(await guess()).toEqual([ 400, 400 ]);
        for (let i = 0; i < 5; i++) {
            await guess();
        }
        expect(await guess()).toEqual([ 429, 429 ]);
    });
});

async function signIn(credentials: { username?: string, password: string }) {
    const agent = supertest.agent(app);
    await agent.post("/login").send(credentials).expect(302);
    const csrfToken: string = (await agent.get("/bootstrap").expect(200)).body.csrfToken;
    const instanceCredentials = Buffer.from(`:${INSTANCE_PASSWORD}`).toString("base64");
    return {
        ask: (method: Method, url: string, body: object = {}) => agent[method](url)
            .set("x-csrf-token", csrfToken).set("trilium-cred", instanceCredentials).send(body)
    };
}
