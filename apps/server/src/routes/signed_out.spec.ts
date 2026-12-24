import { becca, cls, options, user_homes, user_service } from "@triliumnext/core";
import noteService from "@triliumnext/core/src/services/notes.js";
import type { Application } from "express";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import config from "../services/config.js";
import { refreshAuth } from "../services/auth.js";

let app: Application;
let memberId: string;
const noteIds: Record<"pack" | "css" | "theme", string> = { pack: "", css: "", theme: "" };

/** An instance with a member, asked by a browser that has not signed in. */
describe("requests without a session on an instance with members", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        refreshAuth();
        app = await (await import("../app.js")).default();

        cls.initAsSystem(() => {
            memberId = user_service.createUser("signed-out-member", null, false);
            const home = user_homes.ensureUserHome(memberId, "signed-out-member");
            const create = (title: string, label: string, value: string, content: string) => {
                const { note } = noteService.createNewNote({
                    parentNoteId: home.noteId, ownerId: memberId, title, type: "code",
                    mime: "application/json", content
                });
                note.addLabel(label, value);
                return note;
            };
            const pack = create("Private icon pack", "iconPack", "sospec",
                JSON.stringify({ icons: { box: { glyph: "\uE000", terms: [ "box" ] } } }));
            pack.saveAttachment({ role: "file", mime: "font/woff2", title: "f.woff2", content: "x" });
            const { note: theme } = noteService.createNewNote({
                parentNoteId: "root", title: "Theme", type: "code", mime: "text/css", content: ""
            });
            theme.addLabel("appTheme", "signed-out-theme");
            theme.addLabel("appThemeBase", "next-dark");
            noteIds.pack = pack.noteId;
            noteIds.css = create("Styles", "appCss", "", "").noteId;
            noteIds.theme = theme.noteId;
        });
    });

    afterAll(() => {
        cls.initAsSystem(() => {
            for (const noteId of Object.values(noteIds)) {
                becca.getNote(noteId)?.deleteNote();
            }
            user_service.deleteUser(memberId);
        });
        config.General.noAuthentication = true;
        refreshAuth();
    });

    it("get the login screen in the instance's theme, without the notes of anyone", async () => {
        const previousTheme = options.getOption("theme");
        cls.initAsSystem(() => options.setOption("theme", "signed-out-theme"));
        try {
            const { body } = await supertest(app).get("/bootstrap").expect(200);
            expect(body).toMatchObject({
                loggedIn: false, theme: "signed-out-theme", themeBase: "next-dark", appCssNoteIds: []
            });
            expect(body.login.usernameEnabled).toBeDefined();
            expect(body.iconPacks.map((pack: { prefix: string }) => pack.prefix)).toContain("bx");
            expect(JSON.stringify(body)).not.toMatch(/sospec|Private icon pack/);
        } finally {
            cls.initAsSystem(() => options.setOption("theme", previousTheme));
        }
    });

    it("get the glyphs of the built-in icon packs only", async () => {
        const { text } = await supertest(app).get("/api/icon-packs.css").expect(200);
        expect(text).toContain(".bx");
        expect(text).not.toContain("sospec");
    });

    it("answer a plugin file that does not exist, and the other public routes", async () => {
        const root = Buffer.from("http://localhost/").toString("base64url");
        await supertest(app).get(`/api/plugins/none/resources/none/key/${root}/index.html`).expect(404);
        for (const path of [ "/api/setup/status", "/api/sync/stats", "/api/health-check" ]) {
            await supertest(app).get(path).expect(200);
        }
    });

    it("reach the shared notes through the bare domain", async () => {
        cls.initAsSystem(() => {
            options.setOption("redirectBareDomain", "true");
            becca.getNoteOrThrow(noteIds.css).addLabel("shareRoot");
        });
        try {
            const response = await supertest(app).get("/").expect(302);
            expect(response.headers.location).toBe("share");
        } finally {
            cls.initAsSystem(() => options.setOption("redirectBareDomain", "false"));
        }
    });
});
