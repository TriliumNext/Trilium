import { becca, cls, events, password_encryption, protected_session } from "@triliumnext/core";
import { Application } from "express";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import config from "../../src/services/config.js";
import { createNote, login } from "./utils.js";

let app: Application;
let token: string;

const USER = "etapi";
const SECRET_TITLE = "Zanzibar recovery codes";
const SECRET_CONTENT = "<p>quetzalcoatl seed phrase</p>";
const ATTACHMENT_TITLE = "passport-scan.png";

describe("etapi with the protected session open", () => {
    let parentId: string;
    let protectedId: string;
    let grandchildId: string;
    let linkerId: string;
    let attachmentId: string;

    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        token = await login(app);

        parentId = await createNote(app, token);
        protectedId = await createChild(parentId, "Hello");
        grandchildId = await createChild(protectedId, "Hello");
        const link = `<a class="reference-link" href="#root/${protectedId}">x</a>`;
        linkerId = await createNote(app, token, `<p>${link}</p>`);

        const attachmentResponse = await supertest(app)
            .post("/etapi/attachments")
            .auth(USER, token, { type: "basic" })
            .send({
                ownerId: protectedId,
                role: "file",
                mime: "image/png",
                title: ATTACHMENT_TITLE,
                content: "png"
            })
            .expect(201);
        attachmentId = attachmentResponse.body.attachmentId;

        const dataKey = await password_encryption.getDataKey("demo1234");
        if (!(dataKey instanceof Uint8Array)) {
            throw new Error("Expected a data key from the fixture password.");
        }

        cls.init(() => {
            protected_session.default.setDataKey(dataKey);
            events.emit(events.ENTER_PROTECTED_SESSION);

            const note = becca.getNoteOrThrow(protectedId);
            note.title = SECRET_TITLE;
            note.isProtected = true;
            note.save();
            note.setContent(SECRET_CONTENT);

            for (const attachment of note.getAttachments()) {
                attachment.isProtected = true;
                attachment.save();
            }
        });

        expect(protected_session.default.isProtectedSessionAvailable()).toBe(true);
        expect(becca.getNoteOrThrow(protectedId).title).toStrictEqual(SECRET_TITLE);
    });

    afterAll(() => {
        protected_session.resetDataKey();
    });

    it("masks the protected note title", async () => {
        const response = await get(`/etapi/notes/${protectedId}`);

        expect(response.body.isProtected).toBe(true);
        expect(response.body.title).toStrictEqual("[protected]");
    });

    it("masks protected attachment titles", async () => {
        const list = await get(`/etapi/notes/${protectedId}/attachments`);
        const listed = list.body.find((a: { attachmentId: string }) => (
            a.attachmentId === attachmentId
        ));
        const byId = await get(`/etapi/attachments/${attachmentId}`);

        expect([ listed?.title, byId.body.title ]).toStrictEqual([ "[protected]", "[protected]" ]);
    });

    it("matches no search against the title or content of a protected note", async () => {
        const queries = [
            "zanzibar",
            "zanzibar hello",
            "note.title *=* zanzibar",
            "quetzalcoatl",
            "note.content *=* quetzalcoatl",
            "note.children.title *=* zanzibar",
            "note.children.content *=* quetzalcoatl",
            "note.parents.title *=* zanzibar",
            "note.ancestors.title *=* zanzibar"
        ];

        const fixtureIds = { parentId, protectedId, grandchildId, linkerId };
        const leaks: Record<string, string[]> = {};

        for (const query of queries) {
            const response = await get(`/etapi/notes?search=${encodeURIComponent(query)}`);
            const results: { noteId: string }[] = response.body.results;
            const noteIds = new Set(results.map((note) => note.noteId));
            const leaked = Object.entries(fixtureIds)
                .filter(([ , id ]) => noteIds.has(id))
                .map(([ name ]) => name);

            if (leaked.length > 0 || JSON.stringify(response.body).includes(SECRET_TITLE)) {
                leaks[query] = leaked;
            }
        }

        expect(leaks).toStrictEqual({});
    });
});

async function createChild(parentNoteId: string, title: string) {
    const response = await supertest(app)
        .post("/etapi/create-note")
        .auth(USER, token, { type: "basic" })
        .send({ parentNoteId, title, type: "text", content: "Hi there!" })
        .expect(201);
    return response.body.note.noteId as string;
}

function get(url: string) {
    return supertest(app).get(url).auth(USER, token, { type: "basic" }).expect(200);
}
