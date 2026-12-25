import { becca, cls, initSearchExecutor, runSearchQuery, search as searchService, type SearchExecutor } from "@triliumnext/core";
import { Application } from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import supertest from "supertest";
import { createNote, login } from "./utils.js";
import config from "../../src/services/config.js";
import { randomUUID } from "crypto";

let app: Application;
let token: string;

const USER = "etapi";
let content: string;

describe("etapi/search", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);

        content = randomUUID();
        await createNote(app, token, content);
    });

    it("finds by content", async () => {
        const response = await supertest(app)
            .get(`/etapi/notes?search=${content}&debug=true`)
            .auth(USER, token, { "type": "basic"})
            .expect(200);
        expect(response.body.results).toHaveLength(1);
    });

    it("does not find by content when fast search is on", async () => {
        const response = await supertest(app)
            .get(`/etapi/notes?search=${content}&debug=true&fastSearch=true`)
            .auth(USER, token, { "type": "basic"})
            .expect(200);
        expect(response.body.results).toHaveLength(0);
    });

    it("attribute = uses strict equality, not word/phrase matching", async () => {
        // Regression for #9422: "#capital=Vienna" must match the note whose label
        // value equals "Vienna" exactly, and must NOT match one whose value merely
        // contains the word "Vienna" (e.g. "Vienna Austria").
        const exactNoteId = await createNoteWithLabel(app, token, "capital", "Vienna");
        await createNoteWithLabel(app, token, "capital", "Vienna Austria");

        const query = encodeURIComponent("#capital=Vienna");
        const response = await supertest(app)
            .get(`/etapi/notes?search=${query}`)
            .auth(USER, token, { "type": "basic"})
            .expect(200);

        const resultIds = response.body.results.map((r: { noteId: string }) => r.noteId);
        expect(resultIds).toStrictEqual([exactNoteId]);
    });

    describe("query parameter handling", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("rejects a missing search query parameter", async () => {
            const response = await supertest(app)
                .get("/etapi/notes")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("SEARCH_QUERY_PARAM_MANDATORY");
        });

        it("accepts string, order and integer parameters", async () => {
            await supertest(app)
                .get("/etapi/notes?search=root&ancestorNoteId=root&orderBy=title&orderDirection=asc&limit=5&includeArchivedNotes=true")
                .auth(USER, token, { "type": "basic"})
                .expect(200);
        });

        it("orders notes by title according to orderDirection", async () => {
            const marker = randomUUID();
            const earlier = `AAA ${marker}`;
            const later = `ZZZ ${marker}`;
            await createTitledNote(app, token, earlier, marker);
            await createTitledNote(app, token, later, marker);

            const titles = async (direction: string) => {
                const response = await supertest(app)
                    .get(`/etapi/notes?search=${marker}&orderBy=title&orderDirection=${direction}`)
                    .auth(USER, token, { "type": "basic"})
                    .expect(200);
                return response.body.results.map((note: { title: string }) => note.title);
            };

            expect(await titles("asc")).toEqual([earlier, later]);
            expect(await titles("desc")).toEqual([later, earlier]);
        });

        it("rejects a non-boolean flag", async () => {
            const response = await supertest(app)
                .get("/etapi/notes?search=root&fastSearch=maybe")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("SEARCH_PARAM_VALIDATION_ERROR");
        });

        it("rejects an invalid order direction", async () => {
            const response = await supertest(app)
                .get("/etapi/notes?search=root&orderDirection=sideways")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("SEARCH_PARAM_VALIDATION_ERROR");
        });

        it("rejects a non-integer limit", async () => {
            const response = await supertest(app)
                .get("/etapi/notes?search=root&limit=lots")
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(response.body.code).toStrictEqual("SEARCH_PARAM_VALIDATION_ERROR");
        });

        it("reports a generic 500 when the search service throws", async () => {
            vi.spyOn(searchService, "findResultsWithQuery").mockImplementation(() => {
                throw new Error("boom");
            });
            const response = await supertest(app)
                .get("/etapi/notes?search=root")
                .auth(USER, token, { "type": "basic"})
                .expect(500);
            expect(response.body.code).toStrictEqual("GENERIC");
        });
    });

    describe("through the search executor", () => {
        const QUERIES = [
            () => `search=${content}`,
            () => `search=${content}&fastSearch=true`,
            () => `search=${encodeURIComponent("#capital=Vienna")}&debug=true`,
            () => "search=root&ancestorNoteId=root&orderBy=title&orderDirection=desc&limit=3",
            () => "search=note&ancestorDepth=lt3&includeArchivedNotes=true&debug=true"
        ];
        const kinds: string[] = [];

        // Stands in for the search replica: the request and the answer cross a structured clone.
        const replicaLike: SearchExecutor = {
            run: async (kind, args) => {
                kinds.push(kind);
                return structuredClone(runSearchQuery(kind, structuredClone(args), { deferScripts: true }));
            }
        };

        beforeAll(() => initSearchExecutor(replicaLike));
        afterAll(() => initSearchExecutor());

        it("answers every query exactly as the in-process search does", async () => {
            for (const query of QUERIES) {
                initSearchExecutor();
                const expected = await search(query());
                initSearchExecutor(replicaLike);
                const actual = await search(query());

                expect(actual.status).toBe(expected.status);
                expect(actual.body).toStrictEqual(expected.body);
            }
            expect(kinds.filter((kind) => kind === "etapiSearch")).toHaveLength(QUERIES.length);
        });

        it("finds a note created just before the search", async () => {
            const title = randomUUID();
            const noteId = await createNote(app, token, title);

            const response = await search(`search=${title}`);

            expect(response.status).toBe(200);
            expect(response.body.results.map((r: { noteId: string }) => r.noteId)).toStrictEqual([ noteId ]);
        });

        it("keeps validating parameters before the search runs", async () => {
            const before = kinds.length;

            expect((await search("search=root&limit=lots")).body.code).toStrictEqual("SEARCH_PARAM_VALIDATION_ERROR");
            expect((await search("search=")).body.code).toStrictEqual("SEARCH_QUERY_PARAM_MANDATORY");
            expect(kinds).toHaveLength(before);
        });
    });

    it("finds no note for a query with a search function that reports an error", async () => {
        const scoped = await createNoteWithLabel(app, token, "reminderScope", "");
        const outside = await createNote(app, token, randomUUID());
        const now = new Date();
        const today = [ now.getFullYear(), now.getMonth() + 1, now.getDate() ]
            .map((part) => String(part).padStart(2, "0")).join("-");
        cls.init(() => becca.getNoteOrThrow(outside).setLabel("reminder", `${today} 23:59`));

        const find = async (query: string) => {
            const response = await supertest(app)
                .get(`/etapi/notes?search=${encodeURIComponent(query)}`)
                .auth(USER, token, { "type": "basic" })
                .expect(200);
            return response.body.results.map((result: { noteId: string }) => result.noteId);
        };
        expect(await find("#reminderScope")).toStrictEqual([ scoped ]);
        expect(await find("note.hasReminderFor(TODAY)")).toContain(outside);
        expect(await find("note.isEditedOn(TODAY)")).toContain(outside);

        for (const query of [
            "#reminderScope and not(note.hasReminderFor(2026-02-30))",
            "#reminderScope and not(note.hasReminderFor(TODAY)",
            "#reminderScope and not(note.isEditedOn(2026-02-30))",
            "#reminderScope or note.isEditedOn(TODAY, TODAY)"
        ]) {
            expect(await find(query), query).toStrictEqual([]);
        }
    });
});

function search(query: string) {
    return supertest(app)
        .get(`/etapi/notes?${query}`)
        .auth(USER, token, { "type": "basic" });
}

async function createTitledNote(app: Application, token: string, title: string, content: string) {
    const response = await supertest(app)
        .post("/etapi/create-note")
        .auth(USER, token, { "type": "basic" })
        .send({
            parentNoteId: "root",
            title,
            type: "text",
            content
        })
        .expect(201);

    return response.body.note.noteId as string;
}

async function createNoteWithLabel(app: Application, token: string, name: string, value: string) {
    const noteId = await createNote(app, token, randomUUID());
    const attributeId = `label${randomUUID().replace(/-/g, "")}`.substring(0, 32);

    await supertest(app)
        .post("/etapi/attributes")
        .auth(USER, token, { "type": "basic" })
        .send({ attributeId, noteId, type: "label", name, value })
        .expect(201);

    return noteId;
}
