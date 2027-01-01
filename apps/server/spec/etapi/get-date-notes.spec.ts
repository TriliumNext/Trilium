import { cls, date_notes, options } from "@triliumnext/core";
import { Application } from "express";
import supertest from "supertest";
import { beforeAll, describe, expect, it } from "vitest";

import config from "../../src/services/config.js";
import { login } from "./utils.js";

let app: Application;
let token: string;

const USER = "etapi";

describe("etapi/get-date-notes", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);
    });

    it("obtains inbox", async () => {
        await supertest(app)
            .get("/etapi/inbox/2022-01-01")
            .auth(USER, token, { "type": "basic"})
            .expect(200);
    });

    it("rejects an invalid inbox date", async () => {
        const response = await supertest(app)
            .get("/etapi/inbox/not-a-date")
            .auth(USER, token, { "type": "basic"})
            .expect(400);
        expect(response.body.code).toStrictEqual("DATE_INVALID");
    });

    describe("week-first-day", () => {
        it("obtains the week's first day note", async () => {
            await supertest(app)
                .get("/etapi/calendar/week-first-day/2022-01-01")
                .auth(USER, token, { "type": "basic"})
                .expect(200);
        });

        it("detects invalid date", async () => {
            const response = await supertest(app)
                .get("/etapi/calendar/week-first-day/not-a-date")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("DATE_INVALID");
        });
    });

    // Runs before the "weeks" suite below enables week notes, so the lookup misses.
    it("returns 404 for a well-formed week when week notes are disabled", async () => {
        const response = await supertest(app)
            .get("/etapi/calendar/weeks/2022-W01")
            .auth(USER, token, { "type": "basic"})
            .expect(404);
        expect(response.body.code).toStrictEqual("WEEK_NOT_FOUND");
    });

    describe("days", () => {
        it("obtains day from calendar", async () => {
            await supertest(app)
                .get("/etapi/calendar/days/2022-01-01")
                .auth(USER, token, { "type": "basic"})
                .expect(200);
        });

        it("detects invalid date", async () => {
            const response = await supertest(app)
                .get("/etapi/calendar/days/2022-1")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("DATE_INVALID");
        });

        it.each([ "2026-02-31", "2026-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-01-00", "2026-01-01x", "x2026-01-01" ])(
            "rejects the impossible date %s without creating a note", async (date) => {
                const response = await supertest(app)
                    .get(`/etapi/calendar/days/${date}`)
                    .auth(USER, token, { "type": "basic"})
                    .expect(400);
                expect(response.body.code).toStrictEqual("DATE_INVALID");
                expect(await countNotesWithLabel("dateNote", date)).toBe(0);
            });

        it.each([ "1970-01-01", "2024-02-29", "2026-12-31" ])("accepts the valid date %s", async (date) => {
            const response = await supertest(app)
                .get(`/etapi/calendar/days/${date}`)
                .auth(USER, token, { "type": "basic"})
                .expect(200);
            expect(response.body.attributes).toContainEqual(expect.objectContaining({ name: "dateNote", value: date }));
        });
    });

    describe("weeks", () => {
        beforeAll(() => {
            cls.init(() => {
                const rootCalendarNote = date_notes.getRootCalendarNote();
                rootCalendarNote.setLabel("enableWeekNote");
            });
        });

        it("obtains week calendar", async () => {
            await supertest(app)
                .get("/etapi/calendar/weeks/2022-W01")
                .auth(USER, token, { "type": "basic"})
                .expect(200);
        });

        it("detects invalid date", async () => {
            const response = await supertest(app)
                .get("/etapi/calendar/weeks/2022-1")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("WEEK_INVALID");
        });

        // With the default settings (week 1 contains 1 January), 2026 has 52 weeks: its "week 53" is 2027-W01.
        it.each([ "2026-W00", "2026-W53", "2026-W54", "2026-W99", "2026-W01x" ])(
            "rejects the impossible week %s without creating a note", async (week) => {
                const response = await supertest(app)
                    .get(`/etapi/calendar/weeks/${week}`)
                    .auth(USER, token, { "type": "basic"})
                    .expect(400);
                expect(response.body.code).toStrictEqual("WEEK_INVALID");
                expect(await countNotesWithLabel("weekNote", week)).toBe(0);
            });

        it("accepts the last week of the year", async () => {
            await supertest(app)
                .get("/etapi/calendar/weeks/2026-W52")
                .auth(USER, token, { "type": "basic"})
                .expect(200);
        });

        it("follows the week settings for week 53", async () => {
            // ISO 8601 weeks: 2026 has 53 of them, 2025 only 52.
            const previous = cls.init(() => options.getOption("firstWeekOfYear"));
            cls.init(() => options.setOption("firstWeekOfYear", "1"));
            try {
                await supertest(app)
                    .get("/etapi/calendar/weeks/2026-W53")
                    .auth(USER, token, { "type": "basic"})
                    .expect(200);
                const response = await supertest(app)
                    .get("/etapi/calendar/weeks/2025-W53")
                    .auth(USER, token, { "type": "basic"})
                    .expect(400);
                expect(response.body.code).toStrictEqual("WEEK_INVALID");
            } finally {
                cls.init(() => options.setOption("firstWeekOfYear", previous));
            }
        });
    });

    describe("months", () => {
        it("obtains month calendar", async () => {
            await supertest(app)
                .get("/etapi/calendar/months/2022-01")
                .auth(USER, token, { "type": "basic"})
                .expect(200);
        });

        it("detects invalid month", async () => {
            const response = await supertest(app)
                .get("/etapi/calendar/months/2022-1")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("MONTH_INVALID");
        });

        it.each([ "2026-00", "2026-13", "2026-99", "2026-12x", "x2026-12" ])(
            "rejects the impossible month %s without creating a note", async (month) => {
                const response = await supertest(app)
                    .get(`/etapi/calendar/months/${month}`)
                    .auth(USER, token, { "type": "basic"})
                    .expect(400);
                expect(response.body.code).toStrictEqual("MONTH_INVALID");
                expect(await countNotesWithLabel("monthNote", month)).toBe(0);
            });
    });

    describe("years", () => {
        it("obtains year calendar", async () => {
            await supertest(app)
                .get("/etapi/calendar/years/2022")
                .auth(USER, token, { "type": "basic"})
                .expect(200);
        });

        it("detects invalid year", async () => {
            const response = await supertest(app)
                .get("/etapi/calendar/years/202")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("YEAR_INVALID");
        });

        it.each([ "20266", "2026x" ])("rejects the malformed year %s", async (year) => {
            const response = await supertest(app)
                .get(`/etapi/calendar/years/${year}`)
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("YEAR_INVALID");
        });
    });
});

async function countNotesWithLabel(name: string, value: string) {
    const response = await supertest(app)
        .get("/etapi/notes")
        .query({ search: `#${name}="${value}"` })
        .auth(USER, token, { "type": "basic"})
        .expect(200);
    return response.body.results.length as number;
}
