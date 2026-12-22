import type { ActionKeyboardShortcut } from "@triliumnext/commons";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca";
import { ForbiddenError } from "../../errors";
import config from "../../services/config";
import * as cls from "../../services/context";
import hiddenSubtreeService from "../../services/hidden_subtree";
import noteService from "../../services/notes";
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

        for (const session of [ otherAdmin, { userId: userService.getAdminUserId() } ]) {
            expect((await api.get("/api/sql/schema", { session })).status).toBe(200);
            const res = await api.post<{ results: unknown[] }>(`/api/sql/execute/${queryNoteId}`, { session });
            expect(res.body.results).toEqual([ [ { one: 1 } ] ]);
            expect((await api.post("/api/special-notes/sql-console", { session })).status).toBe(200);
        }
    });

    it("refuses a member the backend log, but no admin", async () => {
        expect((await api.get("/api/backend-log", { session: member })).status).toBe(403);
        expect((await api.get("/api/backend-log", { session: otherAdmin })).status).toBe(200);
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
        const messages = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
        try {
            const branchId = cls.initAsSystem(() => becca.getNoteOrThrow("_globalNoteMap").getParentBranches()[0].branchId);
            const res = await api.post("/api/delete-notes", {
                session: member,
                body: { branchIdsToDelete: [ branchId ], taskId: "refused-deletion" }
            });
            expect(res.status).toBe(403);
            expect(res.body).toMatchObject({ reason: "read-only-note" });

            const errors = messages.mock.calls.map(([ message ]) => message).filter((message) => message.type === "taskError");
            expect(errors).toEqual([
                expect.objectContaining({
                    taskId: "refused-deletion",
                    refusal: expect.objectContaining({ reason: "read-only-note" })
                })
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
