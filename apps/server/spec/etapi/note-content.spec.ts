import { becca } from "@triliumnext/core";
import { Application } from "express";
import { beforeAll, describe, expect, it } from "vitest";
import supertest from "supertest";
import { createNote, login } from "./utils.js";
import config from "../../src/services/config.js";

let app: Application;
let token: string;

const USER = "etapi";
let createdNoteId: string;

describe("etapi/note-content", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);

        createdNoteId = await createNote(app, token);
    });

    it("get content", async () => {
        const response = await getContentResponse();
        expect(response.text).toStrictEqual("Hi there!");
    });

    it("put note content", async () => {
        const text = "Changed content";
        await supertest(app)
            .put(`/etapi/notes/${createdNoteId}/content`)
            .auth(USER, token, { "type": "basic"})
            .set("Content-Type", "text/plain")
            .send(text)
            .expect(204);

        const response = await getContentResponse();
        expect(response.text).toStrictEqual(text);
    });

    it("put note content sent as application/json", async () => {
        const urls = [
            `/etapi/notes/${createdNoteId}/content`,
            `/etapi/notes/${createdNoteId}/content/`,
            `/ETAPI/Notes/${createdNoteId}/Content`,
            `/etapi/notes/${createdNoteId}/content?source=script`
        ];
        for (const [index, url] of urls.entries()) {
            const json = `{"foo":"bar","n":[1,${index}]}`;
            await supertest(app)
                .put(url)
                .auth(USER, token, { "type": "basic"})
                .set("Content-Type", "application/json")
                .send(json)
                .expect(204);

            const response = await getContentResponse();
            expect(response.text).toStrictEqual(json);
        }
    });

    it("refuses note content of an unsupported type", async () => {
        const response = await supertest(app)
            .put(`/etapi/notes/${createdNoteId}/content`)
            .auth(USER, token, { "type": "basic"})
            .set("Content-Type", "application/xml")
            .send("<a/>")
            .expect(400);
        expect(response.body.code).toStrictEqual("UNSUPPORTED_CONTENT_TYPE");

        const untyped = await supertest(app)
            .put(`/etapi/notes/${createdNoteId}/content`)
            .auth(USER, token, { type: "basic" })
            .expect(400);
        expect(untyped.headers["content-type"]).toContain("application/json");
        expect(untyped.body.code).toStrictEqual("UNSUPPORTED_CONTENT_TYPE");
        expect(untyped.body.message).toContain("Content type 'none'");
    });

    it("put note content binary", async () => {
        // First, create a binary note
        const response = await supertest(app)
            .post("/etapi/create-note")
            .auth("etapi", token, { "type": "basic"})
            .send({
                "parentNoteId": "root",
                "title": "Hello",
                "mime": "image/png",
                "type": "image",
                "content": ""
            })
            .expect(201);
        const createdNoteId = response.body.note.noteId;

        // Put binary content
        await supertest(app)
            .put(`/etapi/notes/${createdNoteId}/content`)
            .auth(USER, token, { "type": "basic"})
            .set("Content-Type", "application/octet-stream")
            .set("Content-Transfer-Encoding", "binary")
            .send(Buffer.from("Hello world"))
            .expect(204);
    });

    it("records links on creation and preserves the returned blob and date", async () => {
        const targetId = await createNote(app, token);
        const utcDateModified = "2024-05-06 08:11:12.456Z";
        const icon = "data:image/png;base64,"
            + "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
            + "+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
        const html = `<p><a class="reference-link" href="#root/${targetId}">Target</a></p>`
            + `<img src="${icon}"><span class="link-mention" data-favicon="${icon}"></span>`;

        const markdown = `[Target](#root/${targetId}) [Again](#root/${targetId}) [[missingTarget]]`;

        for (const note of [
            { type: "text", content: html },
            { type: "code", mime: "text/x-markdown", content: markdown }
        ]) {
            const created = await supertest(app)
                .post("/etapi/create-note")
                .auth(USER, token, { type: "basic" })
                .send({ parentNoteId: "root", title: "Linker", ...note, utcDateModified })
                .expect(201);
            const { noteId, blobId } = created.body.note;
            const saved = await supertest(app)
                .get(`/etapi/notes/${noteId}`)
                .auth(USER, token, { type: "basic" })
                .expect(200);

            expect.soft(becca.getNoteOrThrow(noteId).getContent(), note.type).toBe(note.content);
            expect.soft(saved.body, note.type).toMatchObject({
                utcDateModified,
                blobId,
                attributes: [ { type: "relation", name: "internalLink", value: targetId } ]
            });
        }
    });

    it("refuses to read and write a protected note's content", async () => {
        const noteId = await createNote(app, token);
        const note = becca.getNoteOrThrow(noteId);
        note.isProtected = true;
        try {
            const get = await supertest(app)
                .get(`/etapi/notes/${noteId}/content`)
                .auth(USER, token, { "type": "basic"})
                .expect(400);
            expect(get.body.code).toStrictEqual("NOTE_IS_PROTECTED");

            const put = await supertest(app)
                .put(`/etapi/notes/${noteId}/content`)
                .auth(USER, token, { "type": "basic"})
                .set("Content-Type", "text/plain")
                .send("data")
                .expect(400);
            expect(put.body.code).toStrictEqual("NOTE_IS_PROTECTED");
        } finally {
            note.isProtected = false;
        }
    });

    function getContentResponse() {
        return supertest(app)
            .get(`/etapi/notes/${createdNoteId}/content`)
            .auth(USER, token, { "type": "basic"})
            .expect(200);
    }
});
