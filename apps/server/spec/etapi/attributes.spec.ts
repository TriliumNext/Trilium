import { attributes as attributeService, BAttribute, becca, cls } from "@triliumnext/core";
import { randomUUID } from "crypto";
import type { Application } from "express";
import supertest from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import config from "../../src/services/config.js";
import { createNote, login } from "./utils.js";

let app: Application;
let token: string;

const USER = "etapi";

describe("etapi/attributes", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await import("../../src/app.js")).default;
        app = await buildApp();
        token = await login(app);
    });

    it("rejects an empty attribute name with 400 and allows deleting the note", async () => {
        const noteId = await createNote(app, token, randomUUID());
        const attributeId = `label${randomUUID().replace(/-/g, "")}`.substring(0, 32);

        await supertest(app)
            .post("/etapi/attributes")
            .auth(USER, token, { type: "basic" })
            .send({ attributeId, noteId, type: "label", name: "", value: "x" })
            .expect(400);

        const note = becca.getNoteOrThrow(noteId);
        expect(note.ownedAttributes).toHaveLength(0);

        await supertest(app)
            .delete(`/etapi/notes/${noteId}`)
            .auth(USER, token, { type: "basic" })
            .expect(204);
    });

    it("rejects a whitespace-only attribute name with 400 and allows deleting the note", async () => {
        const noteId = await createNote(app, token, randomUUID());
        const attributeId = `label${randomUUID().replace(/-/g, "")}`.substring(0, 32);

        await supertest(app)
            .post("/etapi/attributes")
            .auth(USER, token, { type: "basic" })
            .send({ attributeId, noteId, type: "label", name: "   ", value: "x" })
            .expect(400);

        const note = becca.getNoteOrThrow(noteId);
        expect(note.ownedAttributes).toHaveLength(0);

        await supertest(app)
            .delete(`/etapi/notes/${noteId}`)
            .auth(USER, token, { type: "basic" })
            .expect(204);
    });

    it("detaches a failed new BAttribute from becca when save throws", async () => {
        const noteId = await createNote(app, token, randomUUID());
        const note = becca.getNoteOrThrow(noteId);
        const indexSizeBefore = becca.attributeIndex["label-"]?.size ?? 0;

        expect(() => {
            cls.init(() => attributeService.createAttribute({
                noteId,
                type: "label",
                name: "",
                value: "x",
            }));
        }).toThrow();

        expect(note.ownedAttributes).toHaveLength(0);
        expect(becca.attributeIndex["label-"]?.size ?? 0).toBe(indexSizeBefore);

        await supertest(app)
            .delete(`/etapi/notes/${noteId}`)
            .auth(USER, token, { type: "basic" })
            .expect(204);
    });

    it("restores becca links when a detached new BAttribute is retried successfully", async () => {
        const noteId = await createNote(app, token, randomUUID());
        const note = becca.getNoteOrThrow(noteId);

        const attr = new BAttribute({
            noteId,
            type: "label",
            name: "",
            value: "x",
            position: 10,
            isInheritable: false,
        });

        expect(() => {
            cls.init(() => attr.save());
        }).toThrow();
        expect(note.ownedAttributes).not.toContain(attr);

        attr.name = "validLabel";
        cls.init(() => attr.save());

        expect(note.ownedAttributes).toContain(attr);
        expect(becca.attributes[attr.attributeId]).toBe(attr);
        expect(becca.attributeIndex["label-validlabel"]?.has(attr)).toBe(true);

        await supertest(app)
            .delete(`/etapi/notes/${noteId}`)
            .auth(USER, token, { type: "basic" })
            .expect(204);
    });

    it("does not detach an existing virtual note attribute when save throws", () => {
        const virtualNote = Object.values(becca.notes)
            .find(note => note.isVirtual && note.ownedAttributes.some(attr => !!attr.attributeId));
        expect(virtualNote).toBeDefined();

        const attr = virtualNote!.ownedAttributes.find(a => !!a.attributeId)!;
        expect(() => {
            cls.init(() => attr.save());
        }).toThrow();

        expect(virtualNote!.ownedAttributes).toContain(attr);
        expect(becca.attributes[attr.attributeId]).toBe(attr);
    });
});
