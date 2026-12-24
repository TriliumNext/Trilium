import { app_info, becca, cls, options, user_homes, user_service } from "@triliumnext/core";
import noteService from "@triliumnext/core/src/services/notes.js";
import { getHomeNoteId } from "@triliumnext/core/src/services/user_homes.js";
import permissionService from "@triliumnext/core/src/services/permission_service.js";
import type { Application } from "express";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

import buildApp from "../../src/app.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import { callMcpTool } from "./utils.js";

let app: Application;
const users: Record<"member" | "admin" | "former", string> = { member: "", admin: "", former: "" };
const tokens: Record<"member" | "admin" | "former", string> = { member: "", admin: "", former: "" };
const notes: Record<"own" | "shared" | "hidden" | "hiddenParent" | "deleted", string> =
    { own: "", shared: "", hidden: "", hiddenParent: "", deleted: "" };

/** A token carries the access of the user who created it, on every entry point that takes one. */
describe("etapi/token-scope", () => {
    beforeAll(async () => {
        app = await buildApp();
        cls.initAsSystem(() => {
            for (const name of [ "member", "admin", "former" ] as const) {
                users[name] = user_service.createUser(`token-${name}`, null, name === "admin");
                user_homes.ensureUserNotes(users[name], `token-${name}`);
            }
            const create = (title: string, parentNoteId: string, ownerId: string) => noteService.createNewNote({
                parentNoteId, ownerId, title, type: "text", content: "scopeword"
            }).note;
            const primaryAdminId = user_service.getAdminUserId();
            notes.own = create("Own", getHomeNoteId(users.member), users.member).noteId;
            notes.shared = create("Shared", "root", primaryAdminId).noteId;
            notes.hidden = create("Hidden", "root", primaryAdminId).noteId;
            const deleted = create("Hidden and deleted", "root", primaryAdminId);
            notes.deleted = deleted.noteId;
            deleted.deleteNote();
            permissionService.setUserAccess(notes.shared, users.member, false);
        });
        for (const name of [ "member", "admin", "former" ] as const) {
            tokens[name] = cls.initAsUser(users[name], () =>
                etapiTokenService.createToken(`token of ${name}`).authToken);
        }
        cls.initAsSystem(() => user_service.deleteUser(users.former));
    });

    afterAll(() => {
        cls.initAsSystem(() => {
            for (const noteId of Object.values(notes)) {
                becca.getNote(noteId)?.deleteNote();
            }
            user_service.deleteUser(users.member);
            user_service.deleteUser(users.admin);
        });
    });

    const request = (method: "get" | "post" | "put" | "patch" | "delete", url: string, token: string) =>
        supertest(app)[method](url).set("Authorization", token);

    it("reads and finds only what the user can see", async () => {
        await request("get", `/etapi/notes/${notes.own}`, tokens.member).expect(200);
        await request("get", `/etapi/notes/${notes.shared}/content`, tokens.member).expect(200);
        await request("get", `/etapi/notes/${notes.hidden}`, tokens.member).expect(404);
        await request("get", `/etapi/notes/${notes.hidden}`, tokens.admin).expect(200);

        const search = await request("get", "/etapi/notes?search=scopeword", tokens.member).expect(200);
        const foundIds = search.body.results.map(({ noteId }: { noteId: string }) => noteId);
        expect(foundIds.sort()).toEqual([ notes.own, notes.shared ].sort());
    });

    it("leaves out the attributes that a note inherits from one the user cannot see", async () => {
        const noteId = cls.initAsSystem(() => {
            const create = (title: string, parentNoteId: string) => noteService.createNewNote({
                parentNoteId, ownerId: user_service.getAdminUserId(), title, type: "text", content: ""
            }).note;
            const parent = create("Hidden parent", "root");
            parent.addAttribute("label", "fromHidden", "secret", true);
            const child = create("Shared child", parent.noteId);
            child.addLabel("own");
            permissionService.setUserAccess(child.noteId, users.member, false);
            notes.hiddenParent = parent.noteId;
            return child.noteId;
        });
        const names = async (token: string) => (await request("get", `/etapi/notes/${noteId}`, token).expect(200))
            .body.attributes.map(({ name }: { name: string }) => name).sort();
        expect(await names(tokens.member)).toEqual([ "own" ]);
        expect(await names(tokens.admin)).toEqual([ "fromHidden", "own" ]);
    });

    it("tells only admins where the server keeps its files", async () => {
        const { dataDirectory } = app_info;
        app_info.dataDirectory = "/srv/trilium";
        onTestFinished(() => { app_info.dataDirectory = dataDirectory; });

        const { body: forAdmin } = await request("get", "/etapi/app-info", tokens.admin).expect(200);
        expect(forAdmin.dataDirectory).toBe("/srv/trilium");
        const { body: forMember } = await request("get", "/etapi/app-info", tokens.member).expect(200);
        expect(forMember.appVersion).toBe(app_info.appVersion);
        expect(forMember).not.toHaveProperty("dataDirectory");
    });

    it("connects the web clipper as the user who signs in", async () => {
        const link = cls.initAsSystem(() => user_service.createSetupLink(users.member));
        await cls.initAsSystem(() => user_service.completeSetup(link.token, "member1234"));

        const { body: { token } } = await supertest(app).post("/api/login/token")
            .send({ username: "token-member", password: "member1234" }).expect(200);
        const { body: { noteId } } = await request("post", "/api/clipper/clippings", token)
            .send({ title: "Clip", content: "<p>x</p>", pageUrl: "https://example.com/token-scope" }).expect(200);

        const clipping = cls.initAsSystem(() => becca.getNoteOrThrow(noteId));
        expect(clipping.ownerId).toBe(users.member);
        expect(cls.initAsSystem(() => clipping.getParentNotes().map((parent) => parent.noteId)))
            .toEqual([ getHomeNoteId(users.member) ]);
    });

    it("leaves the notes of others out of the history, deleted ones included", async () => {
        const historyOf = async (token: string, query = "") => {
            const { body } = await request("get", `/etapi/notes/history${query}`, token).expect(200);
            return body.map(({ noteId }: { noteId: string }) => noteId) as string[];
        };
        for (const query of [ "", `?ancestorNoteId=${notes.hidden}` ]) {
            const history = await historyOf(tokens.member, query);
            expect(history).not.toContain(notes.hidden);
            expect(history).not.toContain(notes.deleted);
        }
        expect(await historyOf(tokens.member)).toContain(notes.own);
        expect(await historyOf(tokens.admin)).toEqual(expect.arrayContaining([ notes.hidden, notes.deleted ]));

        await request("post", `/etapi/notes/${notes.deleted}/undelete`, tokens.member).expect(404);
    });

    it("writes only what the user can write, and creates notes for them", async () => {
        const { body } = await request("patch", `/etapi/notes/${notes.shared}`, tokens.member)
            .send({ title: "Renamed" }).expect(403);
        expect(body).toMatchObject({ status: 403, code: "ACCESS_DENIED" });
        expect(cls.initAsSystem(() => becca.getNoteOrThrow(notes.shared).title)).toBe("Shared");
        await request("post", "/etapi/create-note", tokens.member)
            .send({ parentNoteId: notes.shared, title: "x", type: "text", content: "" }).expect(403);
        await request("post", "/etapi/attributes", tokens.member)
            .send({ noteId: notes.shared, type: "label", name: "x", value: "" }).expect(403);

        const created = await request("post", "/etapi/create-note", tokens.member)
            .send({ parentNoteId: "root", title: "From ETAPI", type: "text", content: "" }).expect(201);
        cls.initAsSystem(() => {
            const note = becca.getNoteOrThrow(created.body.note.noteId);
            expect(note.ownerId).toBe(users.member);
            expect(note.getParentNotes().map((parent) => parent.noteId)).toEqual([ getHomeNoteId(users.member) ]);
        });
    });

    it("keeps the backup, the metrics and plugins for the tokens of admins", async () => {
        for (const [ method, url ] of [ [ "put", "/etapi/backup/token-scope" ], [ "get", "/etapi/metrics" ], [ "post", "/etapi/plugins" ] ] as const) {
            await request(method, url, tokens.member).expect(403);
        }
        await request("get", "/etapi/metrics", tokens.admin).expect(200);
    });

    it("gives MCP tools the same access", async () => {
        const previous = options.getOption("mcpEnabled");
        cls.initAsSystem(() => options.setOption("mcpEnabled", "true"));
        try {
            const own = await callMcpTool(app, tokens.member, "get_note", { noteId: notes.own });
            expect(own.body).toMatchObject({ noteId: notes.own });
            expect((await callMcpTool(app, tokens.member, "get_note", { noteId: notes.hidden })).isError).toBe(true);
            expect((await callMcpTool(app, tokens.admin, "get_note", { noteId: notes.hidden })).isError).toBeFalsy();
        } finally {
            cls.initAsSystem(() => options.setOption("mcpEnabled", previous));
        }
    });

    it("makes the notes that Trilium Sender sends the user's own", async () => {
        const { body } = await request("post", "/api/sender/note", tokens.member)
            .set("X-Local-Date", "2026-01-15").send({ title: "Sent", content: "sent" }).expect(200);
        cls.initAsSystem(() => expect(becca.getNoteOrThrow(body.noteId).ownerId).toBe(users.member));
    });

    it("refuses the token of a deleted user", async () => {
        await request("post", "/api/sender/note", tokens.former).send({ title: "Sent", content: "" }).expect(401);
        expect(etapiTokenService.isValidAuthHeader(tokens.former)).toBe(false);
        expect(etapiTokenService.isValidAuthHeader(tokens.member)).toBe(true);
    });
});
