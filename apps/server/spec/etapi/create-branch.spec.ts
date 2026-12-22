import type { Application } from "express";
import supertest from "supertest";
import { beforeAll, describe, expect, it } from "vitest";

import config from "../../src/services/config.js";
import { login } from "./utils.js";

let app: Application;
let token: string;

describe("etapi/create-branch", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        token = await login(app);
    });

    it("rejects cycles and keeps the original note searchable", async () => {
        const title = "cyclebranchtitle";
        const noteId = await createNote(title);
        const childId = await createNote("child", noteId);

        for (const parentId of [ childId, noteId ]) {
            const response = await createBranch(noteId, parentId).expect(400);
            expect(response.body.message).toContain("would create cycle");
        }

        const search = await supertest(app)
            .get("/etapi/notes")
            .query({ search: title })
            .auth("etapi", token, { type: "basic" })
            .expect(200);
        expect(search.body.results).toContainEqual(expect.objectContaining({ noteId }));
    });

    it("creates a valid clone and updates it on a repeated POST", async () => {
        const noteId = await createNote("source");
        const parentId = await createNote("target");

        const clone = await createBranch(noteId, parentId).expect(201);
        expect(clone.body).toMatchObject({ noteId, parentNoteId: parentId });

        const updated = await createBranch(noteId, parentId, "new prefix").expect(200);
        expect(updated.body).toMatchObject({ branchId: clone.body.branchId, prefix: "new prefix" });
    });
});

async function createNote(title: string, parentNoteId = "root") {
    const response = await supertest(app)
        .post("/etapi/create-note")
        .auth("etapi", token, { type: "basic" })
        .send({ parentNoteId, title, type: "text", content: "" })
        .expect(201);

    return response.body.note.noteId as string;
}

function createBranch(noteId: string, parentNoteId: string, prefix?: string) {
    return supertest(app)
        .post("/etapi/branches")
        .auth("etapi", token, { type: "basic" })
        .send({ noteId, parentNoteId, prefix });
}
