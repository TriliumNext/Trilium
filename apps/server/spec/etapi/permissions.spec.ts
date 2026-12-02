import { cls, getLog } from "@triliumnext/core";
import express, { type Application } from "express";
import supertest from "supertest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import sql from "../../src/services/sql.js";
import { login } from "./utils.js";

type EtapiUtils = typeof import("../../src/etapi/etapi_utils.js").default;

let app: Application;
let specApp: Application;
let token: string;

/** The flags of `getPermissions()`, which a spec takes away with a spy. */
const BOTH_FLAGS = [ "notifications:read", "notifications:write" ] as const;

describe("etapi/permissions", () => {
    beforeAll(async () => {
        // The setting is read when the ETAPI module loads.
        config.General.noAuthentication = false;
        const eu = (await import("../../src/etapi/etapi_utils.js")).default;
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        token = await login(app);
        specApp = buildSpecApp(eu);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        cls.init(() => sql.execute("DELETE FROM options WHERE name = 'specRefusalProbe'"));
    });

    it("answers 401 before 403, and 403 to a token without the flag of the route", async () => {
        const getPermissions = vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:write" ]));
        const info = vi.spyOn(getLog(), "info");

        await supertest(specApp).get("/etapi/spec/read").expect(401);
        const denied = await supertest(specApp)
            .get("/etapi/spec/read")
            .auth("etapi", token, { type: "basic" })
            .expect(403);
        expect(denied.body).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
        expect(getPermissions).toHaveBeenCalledWith(
            expect.objectContaining({ etapiTokenId: token.split("_")[0] }));
        expect(linesAbout(info, "/etapi/spec/read"))
            .toEqual([ "GET /etapi/spec/read refused with 403 PERMISSION_DENIED" ]);

        getPermissions.mockReturnValue(new Set(BOTH_FLAGS));
        await supertest(specApp)
            .get("/etapi/spec/read")
            .auth("etapi", token, { type: "basic" })
            .expect(200, { isRead: true });
    });

    it("needs no flag for a route that declares none, as every route that exists", async () => {
        vi.spyOn(etapiTokenService, "getPermissions").mockReturnValue(new Set());

        await supertest(specApp)
            .get("/etapi/spec/open")
            .auth("etapi", token, { type: "basic" })
            .expect(200, { isOpen: true });
        for (const url of [ "/etapi/notes/root", "/etapi/app-info" ]) {
            await supertest(app).get(url).auth("etapi", token, { type: "basic" }).expect(200);
        }
    });

    it("logs a refusal that wrote nothing as one line, without a value it was sent", async () => {
        const info = vi.spyOn(getLog(), "info");
        const logError = vi.spyOn(getLog(), "error");
        const consoleWarn = vi.spyOn(console, "warn");
        const consoleError = vi.spyOn(console, "error");

        const missing = await supertest(app)
            .get("/etapi/notes/specMissingNote")
            .auth("etapi", token, { type: "basic" })
            .expect(404);
        expect(missing.body.code).toBe("NOTE_NOT_FOUND");
        const unknown = await supertest(app)
            .post("/etapi/create-note")
            .auth("etapi", token, { type: "basic" })
            .send({ parentNoteId: "root", title: "T", type: "text", content: "",
                specUnknownProperty: "x" })
            .expect(400);
        expect(unknown.body.code).toBe("PROPERTY_NOT_ALLOWED");

        expect(linesAbout(info, "/etapi/")).toEqual([
            "GET /etapi/notes/:noteId refused with 404 NOTE_NOT_FOUND",
            "POST /etapi/create-note refused with 400 PROPERTY_NOT_ALLOWED"
        ]);
        expect(logError).not.toHaveBeenCalled();
        expect(consoleWarn).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        const written = JSON.stringify([ info.mock.calls, logError.mock.calls ]);
        expect(written).not.toContain("specMissingNote");
        expect(written).not.toContain("specUnknownProperty");
    });

    it("rolls back a refusal that follows a write, and logs a failure with its stack",
        async () => {
            const info = vi.spyOn(getLog(), "info");
            const logError = vi.spyOn(getLog(), "error");
            const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

            const refused = await supertest(specApp)
                .post("/etapi/spec/refuse-after-write")
                .auth("etapi", token, { type: "basic" })
                .expect(400);
            expect(refused.body).toEqual({
                status: 400, code: "SPEC_REFUSED", message: "Refused after a write"
            });
            expect(sql.getValue("SELECT value FROM options WHERE name = 'specRefusalProbe'"))
                .toBeUndefined();
            expect(consoleWarn).toHaveBeenCalledWith("Got error ", expect.anything());
            expect(linesAbout(info, "/etapi/spec/"))
                .toEqual([ "POST /etapi/spec/refuse-after-write refused with 400 SPEC_REFUSED" ]);

            const failed = await supertest(specApp)
                .get("/etapi/spec/fail")
                .auth("etapi", token, { type: "basic" })
                .expect(500);
            expect(failed.body).toMatchObject({ code: "GENERIC", message: "Spec failure" });
            expect(logError).toHaveBeenCalledOnce();
            expect(String(logError.mock.calls[0][0])).toMatch(/Spec failure[\s\S]*\n\s+at /);
        });

    it("fails a route that reads the access of a request that no check of a token passed",
        async () => {
            const logError = vi.spyOn(getLog(), "error");

            const failed = await supertest(specApp).get("/etapi/spec/unchecked").expect(500);
            expect(failed.body).toMatchObject({ status: 500, code: "GENERIC" });
            expect(failed.body).not.toHaveProperty("isRead");
            expect(logError).toHaveBeenCalledOnce();
        });
});

/**
 * Routes on an app of their own: one with a flag, one without, a refusal, a failure, and one
 * without the check of a token.
 */
function buildSpecApp(eu: EtapiUtils) {
    const router = express.Router();
    eu.route(router, "get", "/etapi/spec/read", (_req, res) => {
        res.json({ isRead: true });
    }, { permission: "notifications:read" });
    eu.route(router, "get", "/etapi/spec/open", (_req, res) => {
        res.json({ isOpen: true });
    });
    eu.route(router, "post", "/etapi/spec/refuse-after-write", () => {
        sql.execute(`INSERT INTO options (name, value, isSynced, utcDateModified)
            VALUES ('specRefusalProbe', 'x', 0, '2026-12-01 00:00:00.000Z')`);
        throw new eu.EtapiError(400, "SPEC_REFUSED", "Refused after a write");
    });
    eu.route(router, "get", "/etapi/spec/fail", () => {
        throw new Error("Spec failure");
    });
    eu.NOT_AUTHENTICATED_ROUTE(router, "get", "/etapi/spec/unchecked", [], (_req, res) => {
        res.json({ isRead: eu.getAccess(res).permissions.has("notifications:read") });
    });

    const specApp = express();
    specApp.use(express.json());
    specApp.use(router);
    return specApp;
}

/** The lines that a spy of the log received about a path. */
function linesAbout(spy: { mock: { calls: unknown[][] } }, path: string) {
    return spy.mock.calls.map(([ line ]) => String(line)).filter((line) => line.includes(path));
}
