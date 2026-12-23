import { cls, ForbiddenError, getLog } from "@triliumnext/core";
import express, { type Application } from "express";
import supertest from "supertest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getStateAttributeId } from "@triliumnext/core/src/services/reminders/identity.js";
import { parseReminderState, writeState } from "@triliumnext/core/src/services/reminders/state.js";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import sql from "../../src/services/sql.js";
import { createNote, login } from "./utils.js";

type EtapiUtils = typeof import("../../src/etapi/etapi_utils.js").default;

let app: Application;
let specApp: Application;
let token: string;

/** The flags of `getPermissions()`, which a spec takes away with a spy. */
const BOTH_FLAGS = [ "notifications:read", "notifications:write" ] as const;

beforeAll(async () => {
    // The setting is read when the ETAPI module loads.
    config.General.noAuthentication = false;
    const eu = (await import("../../src/etapi/etapi_utils.js")).default;
    const buildApp = (await import("../../src/app.js")).default;
    app = await buildApp();
    token = await login(app);
    specApp = buildSpecApp(eu);
});

describe("etapi/permissions", () => {

    afterEach(() => {
        vi.restoreAllMocks();
        cls.init(() => sql.execute("DELETE FROM options WHERE name = 'specRefusalProbe'"));
    });

    it("gives an error of the services its status, but leaves a refused access alone", async () => {
        const eu = (await import("../../src/etapi/etapi_utils.js")).default;
        const refusal = new ForbiddenError("No access");
        expect(eu.wrapError(refusal, 500)).toBe(refusal);
        for (const thrown of [ new Error("Broken"), "Broken" ]) {
            expect(eu.wrapError(thrown, 400)).toMatchObject({ statusCode: 400, message: "Broken" });
        }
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

describe("etapi/the labels of reminders", () => {
    const STATE = "k3Jd82LmQp0x 2026-12-16 dismissed 2026-12-16T07:00:00.000Z "
        + "2026-12-16T07:20:04.512Z";

    afterEach(() => vi.restoreAllMocks());

    const post = (body: object) => supertest(app).post("/etapi/attributes")
        .auth("etapi", token, { type: "basic" }).send(body);
    const patch = (attributeId: string, body: object) => supertest(app)
        .patch(`/etapi/attributes/${attributeId}`).auth("etapi", token, { type: "basic" })
        .send(body);
    const remove = (attributeId: string) => supertest(app)
        .delete(`/etapi/attributes/${attributeId}`).auth("etapi", token, { type: "basic" });
    const valueOf = (attributeId: string) => sql.getRow(
        "SELECT value, isDeleted FROM attributes WHERE attributeId = ?", [ attributeId ]);

    it("need notifications:write to be created, changed or deleted, unlike other labels",
        async () => {
        const noteId = await createNote(app, token);
        const getPermissions = vi.spyOn(etapiTokenService, "getPermissions")
            .mockReturnValue(new Set([ "notifications:read" ]));

        for (const name of [ "reminder", "child:notificationGroup", "reminder:snooze",
            "reminder:notifyBeforeStart", "reminder:notifyBeforeEnd", "reminder:priority" ]) {
            const refused = await post({ noteId, type: "label", name, value: "1d" }).expect(403);
            expect(refused.body).toMatchObject({ code: "PERMISSION_DENIED" });
        }
        await post({ noteId, type: "label", name: "plain", value: "x" }).expect(201);
        await post({ noteId, type: "relation", name: "reminder", value: noteId }).expect(201);

        getPermissions.mockReturnValue(new Set(BOTH_FLAGS));
        const created = await post({ noteId, type: "label", name: "reminder", value: "2026-12-16" })
            .expect(201);
        const attributeId = created.body.attributeId as string;

        getPermissions.mockReturnValue(new Set());
        await patch(attributeId, { value: "off" }).expect(403);
        await remove(attributeId).expect(403);
        expect(valueOf(attributeId)).toEqual({ value: "2026-12-16", isDeleted: 0 });

        getPermissions.mockReturnValue(new Set(BOTH_FLAGS));
        await patch(attributeId, { value: "off" }).expect(200);
        await remove(attributeId).expect(204);
        expect(valueOf(attributeId)).toEqual({ value: "off", isDeleted: 1 });
    });

    it("refuse a label of the reminder service to every token", async () => {
        const noteId = await createNote(app, token);
        const state = parseReminderState(STATE);
        if (!state) {
            throw new Error("The state of the spec does not parse.");
        }
        cls.init(() => writeState(noteId, state));
        const stateId = getStateAttributeId(noteId, state.key);

        const refusals = [
            await post({ noteId, type: "label", name: "reminder:state", value: STATE }).expect(400),
            await post({ noteId, type: "label", name: "child:reminder:mark", value: "x" })
                .expect(400),
            await patch(stateId, { value: "x" }).expect(400),
            await remove(stateId).expect(400)
        ];

        expect(refusals.map((res) => res.body.code))
            .toEqual(refusals.map(() => "ATTRIBUTE_RESERVED_NAME"));
        expect(valueOf(stateId)).toEqual({ value: STATE, isDeleted: 0 });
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
