import type { ActionKeyboardShortcut, OptionNames } from "@triliumnext/commons";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca";
import { ForbiddenError } from "../../errors";
import config from "../../services/config";
import * as cls from "../../services/context";
import hiddenSubtreeService from "../../services/hidden_subtree";
import noteService from "../../services/notes";
import optionService from "../../services/options";
import userHomes, { getHomeNoteId } from "../../services/user_homes";
import userService from "../../services/user_service";
import ws from "../../services/ws";
import { CoreApiTester } from "../../test/api_tester";

/** Standalone has no users, so every scope there acts for the instance. */
const isBrowserRuntime = typeof self !== "undefined";

describe.skipIf(isBrowserRuntime)("Admin-only tools (core)", () => {
    const originalSqlConsoleEnabled = config.Security.sqlConsoleEnabled;
    let api: CoreApiTester;
    let member: { userId: string };
    let otherAdmin: { userId: string };
    let queryNoteId: string;

    beforeAll(() => {
        config.Security.sqlConsoleEnabled = true;
        api = CoreApiTester.build();
        cls.initAsSystem(() => {
            // The fixture database predates `_resources`.
            hiddenSubtreeService.checkHiddenSubtree();
            member = { userId: userService.createUser("tools-member", null, false) };
            otherAdmin = { userId: userService.createUser("tools-admin", null, true) };
            userHomes.ensureUserNotes(member.userId, "tools-member");
            queryNoteId = noteService.createNewNote({
                parentNoteId: getHomeNoteId(member.userId),
                ownerId: member.userId,
                title: "Query",
                type: "code",
                mime: "text/x-sqlite;schema=trilium",
                content: "SELECT 1 AS one"
            }).note.noteId;
        });
    });

    afterAll(() => {
        config.Security.sqlConsoleEnabled = originalSqlConsoleEnabled;
        cls.initAsSystem(() => {
            userService.deleteUser(member.userId);
            userService.deleteUser(otherAdmin.userId);
        });
    });

    it("refuses a member the SQL console, even on a query of their own, but no admin", async () => {
        const asMember = { session: member };
        expect((await api.get("/api/sql/schema", asMember)).status).toBe(403);
        expect((await api.post(`/api/sql/execute/${queryNoteId}`, asMember)).status).toBe(403);
        expect((await api.post("/api/special-notes/sql-console", asMember)).status).toBe(403);
        expect((await api.post("/api/special-notes/save-sql-console", {
            ...asMember, body: { sqlConsoleNoteId: queryNoteId }
        })).status).toBe(403);

        const adminQueryNoteId = cls.initAsSystem(() => noteService.createNewNote({
            parentNoteId: "root", ownerId: otherAdmin.userId, title: "Admin query", type: "code",
            mime: "text/x-sqlite;schema=trilium", content: "SELECT 1 AS one"
        }).note.noteId);
        for (const session of [ otherAdmin, { userId: userService.getAdminUserId() } ]) {
            expect((await api.get("/api/sql/schema", { session })).status).toBe(200);
            expect(await api.post(`/api/sql/execute/${queryNoteId}`, { session }))
                .toMatchObject({ status: 403, body: { reason: "untrusted-script" } });
            const res = await api.post<{ results: unknown[] }>(`/api/sql/execute/${adminQueryNoteId}`, { session });
            expect(res.body.results).toEqual([ [ { one: 1 } ] ]);
            expect((await api.post("/api/special-notes/sql-console", { session })).status).toBe(200);
        }
    });

    it("refuses a member the backend log, but no admin", async () => {
        expect((await api.get("/api/backend-log", { session: member })).status).toBe(403);
        expect((await api.get("/api/backend-log", { session: otherAdmin })).status).toBe(200);
    });

    it("lets only admins change the settings of the server, and everyone the preferences", async () => {
        const save = (session: { userId: string }, body: Record<string, string>) => api.put("/api/options", { session, body });
        const valueOf = (name: OptionNames) => cls.initAsSystem(() => optionService.getOption(name));
        const original = { erase: valueOf("eraseEntitiesAfterTimeInSeconds"), theme: valueOf("theme") };

        // One refused option refuses the whole request.
        const refused = await save(member, { theme: "next-dark", eraseEntitiesAfterTimeInSeconds: "1" });
        expect(refused.status).toBe(403);
        expect(refused.body).toMatchObject({ reason: "admin-only" });
        expect(valueOf("eraseEntitiesAfterTimeInSeconds")).toBe(original.erase);
        expect(valueOf("theme")).toBe(original.theme);

        for (const name of [ "syncServerHost", "llmProviders", "allowedHtmlTags", "locale", "mcpEnabled", "openaiApiKey" ]) {
            expect.soft((await api.put(`/api/options/${name}/value`, { session: member })).status, name).toBe(403);
        }
        for (const name of [ "theme", "leftPaneWidth", "openNoteContexts", "treeCollapsed", "keyboardShortcutsJumpToNote" ]) {
            const value = name.startsWith("keyboardShortcuts") ? "[\"Ctrl+Alt+7\"]" : "1";
            expect.soft((await save(member, { [name]: value })).status, name).toBe(204);
        }
        expect((await save(otherAdmin, { eraseEntitiesAfterTimeInSeconds: original.erase, theme: original.theme })).status).toBe(204);
    });

    it("hides the credentials among the options from members", async () => {
        const provider = { id: "p", name: "Provider", provider: "openai", apiKey: "secret-key", baseURL: "https://user:secret-key@llm", selectedModels: [] };
        await api.put("/api/options", { session: otherAdmin, body: {
            llmProviders: JSON.stringify([ provider ]),
            syncServerHost: "https://user:secret-key@sync",
            syncProxy: "http://user:secret-key@proxy"
        } });
        try {
            const optionsOf = async (session: { userId: string }) =>
                (await api.get<Record<string, string>>("/api/options", { session })).body;

            const memberOptions = await optionsOf(member);
            expect(JSON.stringify(memberOptions)).not.toContain("secret-key");
            expect(JSON.parse(memberOptions.llmProviders)).toEqual([
                { id: "p", name: "Provider", provider: "openai", apiKey: "", selectedModels: [] }
            ]);
            expect(JSON.parse((await optionsOf(otherAdmin)).llmProviders)).toEqual([ provider ]);

            await api.put("/api/options", { session: otherAdmin, body: { llmProviders: "not JSON secret-key" } });
            expect((await optionsOf(member)).llmProviders).toBe("[]");
        } finally {
            await api.put("/api/options", { session: otherAdmin, body: { llmProviders: "[]", syncServerHost: "", syncProxy: "" } });
        }
    });

    it("refuses a member the backups, the password, sync and the maintenance of the database", async () => {
        const routes: [ "get" | "post" | "delete", string ][] = [
            [ "get", "/api/database/info" ],
            [ "get", "/api/database/backups" ],
            [ "post", "/api/database/backup-database" ],
            [ "get", "/api/database/backup/download" ],
            [ "post", "/api/password/change" ],
            [ "post", "/api/password/reset" ],
            [ "post", "/api/sync/test" ],
            [ "post", "/api/sync/now" ],
            [ "post", "/api/sync/fill-entity-changes" ],
            [ "post", "/api/sync/force-full-sync" ],
            [ "post", "/api/sync/confirm-alone" ],
            [ "post", "/api/notes/erase-deleted-notes-now" ],
            [ "post", "/api/notes/erase-unused-attachments-now" ],
            [ "post", "/api/revisions/erase-all-excess-revisions" ],
            [ "post", "/api/space-usage/cleanup-completed" ],
            [ "post", "/api/setup/boot" ],
            [ "get", "/api/setup/boot" ],
            [ "delete", "/api/setup/boot" ]
        ];
        for (const [ method, url ] of routes) {
            const { status, body } = await api[method]<{ reason?: string }>(url, { session: member, body: {} });
            expect.soft({ status, reason: body?.reason }, `${method} ${url}`)
                .toEqual({ status: 403, reason: "admin-only" });
        }

        // An admin and the instance itself, such as the desktop window, get to the handler.
        for (const session of [ otherAdmin, undefined ]) {
            expect((await api.get("/api/database/info", { session })).status).toBe(200);
            // Only the primary admin signs in with the instance password.
            expect((await api.post("/api/password/reset", { session, body: {} })).status)
                .toBe(session === otherAdmin ? 403 : 400);
            expect((await api.post("/api/notes/erase-deleted-notes-now", { session })).status).toBe(204);
        }
    });

    it("refuses a member the requests that set up an AI provider", async () => {
        for (const url of [ "/api/llm-chat/provider-models", "/api/llm-chat/test-search-provider" ]) {
            expect((await api.post(url, { session: member, body: {} })).status).toBe(403);
            // An admin gets to the check of the request.
            expect((await api.post(url, { session: otherAdmin, body: {} })).status).toBe(400);
        }
    });

    it("refuses a member the upload of the notification sound, which everyone hears", async () => {
        const upload = (session: { userId: string }) => api.post("/api/notifications/sound", {
            session,
            file: { originalname: "sound.mp3", mimetype: "audio/mpeg", buffer: new Uint8Array([ 0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0 ]) }
        });
        expect((await upload(member)).status).toBe(403);
        expect((await upload(otherAdmin)).status).toBe(204);
        expect((await upload(member)).status).toBe(403);
        expect((await api.delete("/api/notifications/sound", { session: member })).status).toBe(403);
        expect((await api.delete("/api/notifications/sound", { session: otherAdmin })).status).toBe(204);
    });

    it("tells a member why a change is refused, and on which note", async () => {
        const adminOnly = await api.get("/api/backend-log", { session: member });
        expect(adminOnly.body).toMatchObject({ reason: "admin-only" });

        const readOnly = await api.put("/api/notes/_globalNoteMap/title", { session: member, body: { title: "renamed" } });
        expect(readOnly.status).toBe(403);
        expect(readOnly.body).toMatchObject({ reason: "read-only-note", noteId: "_globalNoteMap" });

        // A note that the member cannot see is not named.
        expect(cls.init(() => {
            cls.set("userId", member.userId);
            try {
                becca.ensureCanWriteNote("_sqlConsole");
            } catch (e: unknown) {
                return e instanceof ForbiddenError && e.refusal;
            }
        })).toEqual({ reason: "read-only-note", noteId: undefined });
    });

    it("marks a refused deletion as a refusal for the task system too", async () => {
        const messages = vi.spyOn(ws, "sendMessageToUser").mockImplementation(() => {});
        try {
            const branchId = cls.initAsSystem(() => becca.getNoteOrThrow("_globalNoteMap").getParentBranches()[0].branchId);
            const res = await api.post("/api/delete-notes", {
                session: member,
                body: { branchIdsToDelete: [ branchId ], taskId: "refused-deletion" }
            });
            expect(res.status).toBe(403);
            expect(res.body).toMatchObject({ reason: "read-only-note" });

            const errors = messages.mock.calls.filter(([ , message ]) => message.type === "taskError");
            expect(errors).toEqual([
                [ member.userId, expect.objectContaining({
                    taskId: "refused-deletion",
                    refusal: expect.objectContaining({ reason: "read-only-note" })
                }) ]
            ]);
        } finally {
            messages.mockRestore();
        }
    });

    it("leaves the shortcuts of both out of the keyboard actions of a member only", async () => {
        const listOf = async (session: { userId: string }) => {
            const res = await api.get<Partial<ActionKeyboardShortcut>[]>("/api/keyboard-actions", { session });
            return res.body.map((action) => action.actionName);
        };

        const memberActions = await listOf(member);
        expect(memberActions).toContain("jumpToNote");
        expect(memberActions).not.toContain("showSQLConsole");
        expect(memberActions).not.toContain("showBackendLog");
        expect(await listOf(otherAdmin)).toEqual(expect.arrayContaining([ "showSQLConsole", "showBackendLog" ]));
    });
});
