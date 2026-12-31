import type { ReminderInfo } from "@triliumnext/commons/src/lib/reminders/api.js";
import { cls, getLog, notifications, reminders } from "@triliumnext/core";
import { findReminders } from "@triliumnext/core/src/services/reminders/api.js";
import ReminderComparisonExp from "@triliumnext/core/src/services/search/expressions/reminder_comparison.js";
import type { Application } from "express";
import { load } from "js-yaml";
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
        dentistId = await createReminderNote("2031-03-16 14:30 notifyBeforeStart=30m | Dentist");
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
                notifyBefore: "start", startDate: "2031-03-10", startTime: "09:00", recurrence: "RRULE:FREQ=DAILY",
                occurrence: { date: "2031-03-16", time: "09:00", notifyDate: "2031-03-16",
                    notifyTime: "09:00", isDismissed: false } },
            { noteId: dentistId,
                definition: `reminder:${dentistId}@2031-03-16 14:30 notifyBeforeStart=30m | Dentist`,
                notifyBefore: "start", startDate: "2031-03-16", startTime: "14:30",
                description: "Dentist", notifyBeforeStartMinutes: 30,
                occurrence: { date: "2031-03-16", time: "14:30",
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

    it("gives a reminder of both notifications as two results, with the fields of the schema",
        async () => {
            const value = "2031-04-16 10:00 -> 11:30 notifyBeforeEnd=10m priority=high | Review";
            const reviewId = await createReminderNote(value);
            const response = await query({ range: "2031-04-16" }).expect(200);
            const review = response.body.results.filter(({ noteId }: { noteId: string }) =>
                noteId === reviewId);
            const fields = { noteId: reviewId, definition: `reminder:${reviewId}@${value}`,
                startDate: "2031-04-16", startTime: "10:00", endTime: "11:30",
                description: "Review", notifyBeforeEndMinutes: 10, priority: "high" };
            expect(review).toEqual([
                { ...fields, notifyBefore: "start", occurrence: { date: "2031-04-16",
                    time: "10:00", notifyDate: "2031-04-16", notifyTime: "10:00",
                    isDismissed: false } },
                { ...fields, notifyBefore: "end", occurrence: { date: "2031-04-16",
                    time: "10:00", notifyDate: "2031-04-16", notifyTime: "11:20",
                    isDismissed: false } }
            ]);

            const schemas = await readSchemas();
            for (const result of review) {
                const keys = Object.keys(result);
                expect(keys.filter((key) => !(key in schemas.Reminder.properties))).toEqual([]);
                expect(schemas.Reminder.required.filter((key) => !keys.includes(key))).toEqual([]);
                expect(Object.keys(result.occurrence)
                    .filter((key) => !(key in schemas.ReminderOccurrence.properties))).toEqual([]);
            }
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

    it("finds the due dates that notify, alone or beside the other reminders", async () => {
        const invoiceId = await createReminderNote("2031-05-16 | Invoice", "due");
        const closedId = await createReminderNote("2031-05-16 | Closed", "due");
        const callId = await createReminderNote("2031-05-16 10:00 | Call");
        await addLabel(closedId, "taskState", "done");
        const foundBy = async (params: Record<string, string>) => {
            const response = await query({ range: "2031-05-16", ...params }).expect(200);
            return new Map((response.body.results as ReminderInfo[])
                .filter(({ noteId }) => [ invoiceId, closedId, callId ].includes(noteId))
                .map((result) => [ result.noteId, [ result.class, result.isSuppressed ] ]));
        };
        const due: [ string, unknown[] ][] = [ [ invoiceId, [ "due", undefined ] ],
            [ closedId, [ "due", true ] ] ];
        const other: [ string, unknown[] ][] = [ [ callId, [ undefined, undefined ] ] ];
        expect(await foundBy({})).toEqual(new Map([ ...due, ...other ]));
        expect(await foundBy({ class: "due" })).toEqual(new Map(due));
        expect(await foundBy({ class: "reminder" })).toEqual(new Map(other));

        const { results } = (await query({ range: "2031-05-16", class: "due" })).body;
        const schema = (await readSchemas()).Reminder;
        for (const result of results) {
            expect(Object.keys(schema.properties)).toEqual(
                expect.arrayContaining(Object.keys(result)));
        }
        for (const wrong of [ "task", "Due", "" ]) {
            expect((await query({ range: "TODAY", class: wrong }).expect(400)).body.code, wrong)
                .toBe("SEARCH_PARAM_VALIDATION_ERROR");
        }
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

/** The schemas of the ETAPI document, as the server gives it. */
async function readSchemas() {
    const yaml = (await supertest(app).get("/etapi/etapi.openapi.yaml").expect(200)).text;
    return (load(yaml) as {
        components: { schemas: Record<string, { required: string[];
            properties: Record<string, unknown> }> };
    }).components.schemas;
}

/** A note with a `#reminder` or a `#due` label, written through the attribute route of ETAPI. */
async function createReminderNote(value: string, name = "reminder") {
    const noteId = await createNote(app, token);
    await addLabel(noteId, name, value);
    return noteId;
}

async function addLabel(noteId: string, name: string, value: string) {
    await supertest(app)
        .post("/etapi/attributes")
        .auth("etapi", token, { type: "basic" })
        .send({ noteId, type: "label", name, value })
        .expect(201);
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
