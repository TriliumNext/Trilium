import { notifications } from "@triliumnext/core";
import type { Application } from "express";
import supertest from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import { clearNotifications } from "./notification_utils.js";
import { login } from "./utils.js";

const SECOND = 1000;

let app: Application;
let token: string;

describe("etapi/notifications without authentication", () => {
    beforeAll(async () => {
        // The setting is read when the ETAPI module loads.
        config.General.noAuthentication = true;
        // `buildApp()` starts the channel forwarder, which raises notices of its own in between.
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        token = await login(app);
    });

    beforeEach(() => {
        // `stop()` ends every transient notification and drops the budgets.
        notifications.getNotificationService().stop();
        clearNotifications();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        notifications.getNotificationService().stop();
    });

    it("raises, changes and dismisses notifications as etapi for a request without a token",
        async () => {
            const created = await request("post", "/etapi/notifications")
                .send({ id: "spec-anonymous", title: "Spec" }).expect(201);
            expect(created.body).toMatchObject({ id: "spec-anonymous", producer: "etapi" });

            const changed = await request("patch", "/etapi/notifications/spec-anonymous")
                .send({ title: "Changed", state: "seen" }).expect(200);
            expect(changed.body).toMatchObject({
                title: "Changed", state: "seen", producer: "etapi"
            });
            // A token is another producer.
            const refused = await request("patch", "/etapi/notifications/spec-anonymous", token)
                .send({ title: "Theirs" }).expect(409);
            expect(refused.body.code).toBe("NOTIFICATION_NOT_OWNER");

            await request("delete", "/etapi/notifications/spec-anonymous").expect(204);
            await request("get", "/etapi/notifications/spec-anonymous").expect(404);
        });

    it("lets every request without a token change and end the transient notifications of one",
        async () => {
            const path = "/etapi/transient-notifications/spec-shared";
            await request("put", path).send({ title: "Shared" }).expect(204);
            expect(getTransients()).toMatchObject([
                { id: "spec-shared", producer: "etapi", title: "Shared" }
            ]);

            const refused = await request("put", path, token).send({ title: "Theirs" }).expect(409);
            expect(refused.body.code).toBe("NOTIFICATION_NOT_OWNER");
            await request("put", path).send({ title: "Changed" }).expect(204);
            expect(getTransients()).toMatchObject([ { id: "spec-shared", title: "Changed" } ]);
            await request("delete", path).expect(204);
            expect(getTransients()).toEqual([]);
        });

    it("lets a request without a token wait for another version of the list", async () => {
        await request("post", "/etapi/notifications")
            .send({ id: "spec-waited", title: "Spec", tag: "spec-wait" }).expect(201);
        const listed = await request("get", "/etapi/notifications?tag=spec-wait&version=&wait=1")
            .expect(200);
        expect(listed.body.notifications).toMatchObject([ { id: "spec-waited" } ]);

        const sentAt = performance.now();
        const query = `?tag=spec-wait&version=${listed.body.version}&wait=1`;
        await request("get", `/etapi/notifications${query}`).expect(204);
        expect(performance.now() - sentAt).toBeGreaterThanOrEqual(SECOND);
    });
});

/** A request without credentials, or with the token where one is given. */
function request(method: "get" | "post" | "put" | "patch" | "delete", path: string,
    withToken?: string) {
    const test = supertest(app)[method](path);
    return withToken ? test.auth("etapi", withToken, { type: "basic" }) : test;
}

/** The transient notifications as a page gets them with the list. */
function getTransients() {
    return notifications.getNotificationService().getPage().transients ?? [];
}
