import { cls, getLog, notifications, reminders } from "@triliumnext/core";
import { findReminders } from "@triliumnext/core/src/services/reminders/api.js";
import ReminderComparisonExp from "@triliumnext/core/src/services/search/expressions/reminder_comparison.js";
import type { Application } from "express";
import supertest from "supertest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import { createNote, login } from "./utils.js";

let app: Application;
let token: string;
let dentistId: string;
let dailyId: string;

describe("etapi/reminders", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        // `buildApp()` starts the channel forwarder, which raises notices of its own.
        vi.spyOn(notifications.getNotificationForwarder(), "start").mockResolvedValue();
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        token = await login(app);
        reminders.getReminderService()?.stop();
        reminders.setReminderService(null);

        // A program creates a reminder by writing its label.
        dentistId = await createReminderNote("2031-03-16 14:30 notifyInAdvance=30m | Dentist");
        dailyId = await createReminderNote("2031-03-10 09:00 RRULE:FREQ=DAILY");
    });

    afterEach(() => {
        config.General.readOnly = false;
        vi.restoreAllMocks();
    });

    it("finds the reminders with an occurrence in the range, as the method does", async () => {
        const response = await query({ range: "2031-03-16" }).expect(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        const ours = ofOurNotes(response.body.results);
        expect(ours).toEqual([
            { noteId: dailyId, definition: `reminder:${dailyId}@2031-03-10 09:00 RRULE:FREQ=DAILY`,
                startDate: "2031-03-10", startTime: "09:00", recurrence: "RRULE:FREQ=DAILY",
                occurrence: { date: "2031-03-16", time: "09:00", notifyDate: "2031-03-16",
                    notifyTime: "09:00", isDismissed: false } },
            { noteId: dentistId,
                definition: `reminder:${dentistId}@2031-03-16 14:30 notifyInAdvance=30m | Dentist`,
                startDate: "2031-03-16", startTime: "14:30", description: "Dentist",
                notifyInAdvanceMinutes: 30, occurrence: { date: "2031-03-16", time: "14:30",
                    notifyDate: "2031-03-16", notifyTime: "14:00", isDismissed: false } }
        ]);

        const params = { range: "2031-03-15 -> 2031-03-20", includeDismissed: "true",
            includeAdvanceNotification: "false", startsAfter: "2031-03-16", orderBy: "title",
            orderDirection: "desc", limit: "5", ancestorNoteId: "root", ancestorDepth: "eq1" };
        const ordered = await query(params).expect(200);
        expect(ordered.body.results).toEqual(cls.init(() => findReminders(params.range, {
            includeDismissed: true, includeAdvanceNotification: false, startsAfter: "2031-03-16",
            orderBy: "title", orderDirection: "desc", limit: 5, ancestorNoteId: "root",
            ancestorDepth: "eq1" })));
        expect(ofOurNotes(ordered.body.results).map(({ occurrence }) => occurrence?.date))
            .toEqual([ "2031-03-17" ]);
    });

    it("refuses a range that is missing or does not read, and a wrong parameter", async () => {
        const cases: [ Record<string, string>, string ][] = [
            [ {}, "REMINDER_RANGE_MANDATORY" ],
            [ { range: " " }, "REMINDER_RANGE_MANDATORY" ],
            [ { range: "someday" }, "REMINDER_RANGE_INVALID" ],
            [ { range: "2031-03-20 -> 2031-03-15" }, "REMINDER_RANGE_INVALID" ],
            [ { range: "TODAY", startsAfter: "TODAY -> TODAY+1" }, "REMINDER_RANGE_INVALID" ],
            [ { range: "TODAY", includeDismissed: "yes" }, "SEARCH_PARAM_VALIDATION_ERROR" ],
            [ { range: "TODAY", orderDirection: "up" }, "SEARCH_PARAM_VALIDATION_ERROR" ],
            [ { range: "TODAY", limit: "many" }, "SEARCH_PARAM_VALIDATION_ERROR" ],
            [ { range: "TODAY", limit: "-1" }, "SEARCH_PARAM_VALIDATION_ERROR" ]
        ];
        for (const [ params, code ] of cases) {
            const response = await query(params).expect(400);
            expect(response.body, JSON.stringify(params)).toMatchObject({ status: 400, code });
        }
        await supertest(app).get("/etapi/reminders?range=TODAY").expect(401);
    });

    it("answers an error that is not a refusal of the query as a failure of the server", async () => {
        vi.spyOn(ReminderComparisonExp.prototype, "execute").mockImplementation(() => {
            throw new Error("The search failed");
        });
        vi.spyOn(getLog(), "error").mockImplementation(() => {});

        const response = await query({ range: "TODAY" }).expect(500);
        expect(response.body).toMatchObject({ code: "GENERIC", message: "The search failed" });
    });

    it("serves a token without a notification flag, and a read-only database", async () => {
        vi.spyOn(etapiTokenService, "getPermissions").mockReturnValue(new Set());
        config.General.readOnly = true;
        const response = await query({ range: "2031-03-16" }).expect(200);
        expect(ofOurNotes(response.body.results)).toHaveLength(2);
    });
});

/** A note with a `#reminder` label, written through the attribute route of ETAPI. */
async function createReminderNote(value: string) {
    const noteId = await createNote(app, token);
    await supertest(app)
        .post("/etapi/attributes")
        .auth("etapi", token, { type: "basic" })
        .send({ noteId, type: "label", name: "reminder", value })
        .expect(201);
    return noteId;
}

function query(params: Record<string, string>) {
    return supertest(app)
        .get("/etapi/reminders")
        .query(params)
        .auth("etapi", token, { type: "basic" });
}

/** The results about the notes of this spec, in their order. */
function ofOurNotes(results: { noteId: string; occurrence?: { date: string } }[]) {
    return results.filter(({ noteId }) => noteId === dentistId || noteId === dailyId);
}
