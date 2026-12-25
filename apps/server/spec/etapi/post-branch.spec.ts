import type { Application } from "express";
import supertest from "supertest";
import { beforeAll, describe, expect, it } from "vitest";

import config from "../../src/services/config.js";
import { createNote, login } from "./utils.js";

let app: Application;
let token: string;

describe("etapi/post-branch", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);
    });

    it("refuses to place a note below itself, and changes nothing", async () => {
        const outer = await createNote(app, token);
        const inner = await createNote(app, token);
        const place = (noteId: string, parentNoteId: string) => supertest(app)
            .post("/etapi/branches")
            .auth("etapi", token, { type: "basic" })
            .send({ noteId, parentNoteId });

        expect((await place(inner, outer)).status).toBe(201);
        // A branch that exists is updated.
        expect((await place(inner, outer)).status).toBe(200);

        for (const [ noteId, parentNoteId ] of [ [ outer, inner ], [ outer, outer ] ]) {
            const response = await place(noteId, parentNoteId);
            expect(response.status).toBe(400);
            expect(response.body.message).toContain("cycle");
        }
        const response = await supertest(app)
            .get(`/etapi/notes/${outer}`)
            .auth("etapi", token, { type: "basic" })
            .expect(200);
        expect(response.body.parentNoteIds).toEqual([ "root" ]);
    });
});
