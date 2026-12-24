import type { WebSocketMessage } from "@triliumnext/commons";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import becca from "../becca/becca.js";
import * as cls from "./context.js";
import { getLog } from "./log.js";
import { initMessaging } from "./messaging/index.js";
import { getNotificationService } from "./notifications/index.js";
import { NotificationError } from "./notifications/model.js";
import type { ClientMessageHandler } from "./messaging/types.js";
import protectedSessionService from "./protected_session.js";
import { getSql } from "./sql/index.js";
import sqlInit from "./sql_init.js";
import userService from "./user_service.js";
import dateUtils from "./utils/date.js";
import { randomString } from "./utils/index.js";
import ws from "./ws.js";

const sentAll: WebSocketMessage[] = [];
const sentToClient: Array<{ clientId: string; message: WebSocketMessage }> = [];
let clientHandler: ClientMessageHandler | undefined;

const fakeProvider = {
    sendMessageToAllClients: vi.fn((message: WebSocketMessage) => {
        sentAll.push(message);
    }),
    sendMessageToClient: vi.fn((clientId: string, message: WebSocketMessage) => {
        sentToClient.push({ clientId, message });
        return true;
    }),
    setClientMessageHandler: vi.fn((handler: ClientMessageHandler) => {
        clientHandler = handler;
    })
};

function insertEntityChange(entityName: string, entityId: string, isErased = 0): number {
    return cls.init(() => {
        getSql().execute(
            `INSERT INTO entity_changes (entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
             VALUES (?, ?, 'hash', ?, ?, 'NA', 'inst', 1, ?)`,
            [entityName, entityId, isErased, randomString(12), dateUtils.utcNowDateTime()]
        );
        return getSql().getValue<number>("SELECT last_insert_rowid()") ?? 0;
    });
}

function existingEntityChangeId(entityName: string, entityId: string): number {
    const id = getSql().getValue<number>(
        "SELECT id FROM entity_changes WHERE entityName = ? AND entityId = ?",
        [entityName, entityId]
    );
    if (id == null) throw new Error(`no entity_change for ${entityName}/${entityId}`);
    return id;
}

// All entity-change ids we drive through buildFrontendUpdateMessage.
const ecIds: number[] = [];

describe("ws service (real DB)", () => {
    beforeAll(() => {
        const now = dateUtils.utcNowDateTime();
        const blobId = getSql().getValue<string>("SELECT blobId FROM blobs LIMIT 1");

        cls.init(() => {
            // Protected + plain note rows that becca does not know about (inserted via raw SQL).
            getSql().execute(
                `INSERT INTO notes (noteId, title, isProtected, type, mime, isDeleted, dateCreated, dateModified, utcDateCreated, utcDateModified)
                 VALUES ('wsProtNote', 'secret', 1, 'text', 'text/html', 0, ?, ?, ?, ?)`,
                [now, now, now, now]
            );
            getSql().execute(
                `INSERT INTO notes (noteId, title, isProtected, type, mime, isDeleted, dateCreated, dateModified, utcDateCreated, utcDateModified)
                 VALUES ('wsPlainNote', 'plain', 0, 'text', 'text/html', 0, ?, ?, ?, ?)`,
                [now, now, now, now]
            );
            // Attachments need a matching blob for the JOIN to return a row. They are
            // marked deleted so becca.getAttachment() (which filters isDeleted=0) misses
            // them, forcing the DB-fallback path in fillInAdditionalProperties (whose
            // query has no isDeleted filter).
            getSql().execute(
                `INSERT INTO attachments (attachmentId, ownerId, role, mime, title, isProtected, position, blobId, dateModified, utcDateModified, isDeleted)
                 VALUES ('wsProtAtt', 'root', 'file', 'text/plain', 'secret', 1, 0, ?, ?, ?, 1)`,
                [blobId, now, now]
            );
            getSql().execute(
                `INSERT INTO attachments (attachmentId, ownerId, role, mime, title, isProtected, position, blobId, dateModified, utcDateModified, isDeleted)
                 VALUES ('wsPlainAtt', 'root', 'file', 'text/plain', 'plain', 0, 0, ?, ?, ?, 1)`,
                [blobId, now, now]
            );
        });

        // becca-hit changes (reuse the existing fixture rows).
        const branchId = becca.getNote("root")?.getChildBranches()[0]?.branchId ?? "root_root";
        const attrEC = getSql().getRow<{ id: number; entityId: string }>(
            `SELECT ec.id, ec.entityId FROM entity_changes ec
             JOIN attributes a ON a.attributeId = ec.entityId
             WHERE ec.entityName = 'attributes' AND a.isDeleted = 0 LIMIT 1`
        );

        ecIds.push(
            existingEntityChangeId("notes", "root"), // becca-hit note
            existingEntityChangeId("branches", branchId), // becca-hit branch
            existingEntityChangeId("options", "theme"), // becca-hit option
            attrEC.id, // becca-hit attribute
            insertEntityChange("notes", "wsProtNote"), // miss -> protected note row
            insertEntityChange("notes", "wsPlainNote"), // miss -> plain note row
            insertEntityChange("notes", "wsMissingNote"), // miss -> no row
            insertEntityChange("branches", "wsFakeBranch"), // miss
            insertEntityChange("attributes", "wsFakeAttr"), // miss
            insertEntityChange("options", "wsFakeOption"), // miss
            insertEntityChange("attachments", "wsProtAtt"), // miss -> protected attachment row
            insertEntityChange("attachments", "wsPlainAtt"), // miss -> plain attachment row
            insertEntityChange("revisions", "wsRev"), // revisions: only sets noteId
            existingEntityChangeId("note_reordering", "root"), // becca-hit parent with children
            insertEntityChange("note_reordering", "wsFakeParent"), // miss parent
            insertEntityChange("notes", "wsErasedNote", 1) // erased -> early return in fillIn
        );
    });

    afterEach(() => vi.restoreAllMocks());

    it("broadcasts are no-ops before init() wires a provider", () => {
        const lengthBefore = sentAll.length;
        ws.syncFinished();
        cls.init(() => ws.sendTransactionEntityChangesToAllClients());
        const getMessage = vi.fn((): WebSocketMessage => ({ type: "toast", message: "nobody" }));
        ws.sendMessageToEachUser(getMessage);
        expect(getMessage).not.toHaveBeenCalled();
        expect(sentAll.length).toBe(lengthBefore);
    });

    it("init() registers a client message handler routing each message type", async () => {
        initMessaging(fakeProvider);
        ws.init();
        expect(fakeProvider.setClientMessageHandler).toHaveBeenCalled();
        expect(clientHandler).toBeTypeOf("function");

        const handler = clientHandler;
        if (!handler) throw new Error("handler not registered");

        await handler("client-1", { type: "log-error", error: "e", stack: "s" });
        await handler("client-1", { type: "log-info", info: "i" });
        await handler("client-1", { type: "ping" });
        await handler("client-1", { type: "totally-unknown" });
        await handler("client-1", { type: "collab-join", noteId: "root", memberId: "m", kind: "text" });

        const lines: string[] = [];
        const log = getLog();
        const spies = [ vi.spyOn(log, "info"), vi.spyOn(log, "error") ];
        for (const spy of spies) {
            spy.mockImplementation((line) => void lines.push(String(line)));
        }
        const several = vi.spyOn(userService, "hasSeveralUsers").mockReturnValue(true);
        onTestFinished(() => {
            for (const spy of [ ...spies, several ]) {
                spy.mockRestore();
            }
            Reflect.deleteProperty(fakeProvider, "getClientUserId");
        });
        Object.assign(fakeProvider, { getClientUserId: () => "alice" });
        await handler("client-1", { type: "log-error", error: "bad\n12:00 Forged\u001b[31m", stack: "Error\n    at x\r\n12:00 Forged" });
        await handler("client-1", { type: "log-info", info: { a: "\n" } });
        await handler("client-1", { type: "log-info", info: "x".repeat(50_000) });
        await handler("client-1", [ "\n12:00 Forged" ]);
        await handler("client-1", null);
        // A client's text starts no line of the log.
        expect(lines[0]).toBe("JS Error of user 'alice': bad\n    12:00 Forged[U+001B][31m\r\n"
            + "Stack: Error\n    at x\n    12:00 Forged");
        expect(lines[1]).toBe(`JS Info of user 'alice': {"a":"\\n"}`);
        expect(lines[2].length).toBeLessThan(11_000);
        expect(lines.slice(3)).toEqual([
            `Unrecognized message of user 'alice': ["\\n12:00 Forged"]`, "Unrecognized message of user 'alice': null"
        ]);

        expect(sentToClient).toContainEqual({ clientId: "client-1", message: { type: "ping", protectedSessionAvailable: false } });
        // This provider does not know the user of a connection, so it carries no sessions.
        expect(sentToClient).toContainEqual({
            clientId: "client-1", message: { type: "collab-denied", noteId: "root", memberId: "m" }
        });
    });

    it("ping replies report the live protected-session state", async () => {
        const handler = clientHandler;
        if (!handler) throw new Error("handler not registered");

        protectedSessionService.setDataKey(new Uint8Array([1, 2, 3]));
        try {
            await handler("client-2", { type: "ping" });
        } finally {
            protectedSessionService.resetDataKey();
        }

        expect(sentToClient).toContainEqual({ clientId: "client-2", message: { type: "ping", protectedSessionAvailable: true } });
    });

    it("sync status helpers broadcast the matching message types with lastSyncedPush", () => {
        ws.setLastSyncedPush(42);
        ws.syncPushInProgress();
        ws.syncPullInProgress();
        ws.syncFinished();
        ws.syncFailed();
        ws.syncHashCheckFailed(["blobs/9"]);
        ws.reloadFrontend("because");
        ws.reloadFroca("repaired");

        const types = sentAll.map((m) => m.type);
        expect(types).toEqual(expect.arrayContaining([
            "sync-push-in-progress",
            "sync-pull-in-progress",
            "sync-finished",
            "sync-failed",
            "sync-hash-check-failed",
            "reload-frontend"
        ]));
        const pull = sentAll.find((m) => m.type === "sync-pull-in-progress");
        expect(pull).toMatchObject({ lastSyncedPush: 42 });

        ws.syncPullInProgress({ pulled: 3, total: 10 });
        expect(sentAll.at(-1)).toEqual({
            type: "sync-pull-in-progress", lastSyncedPush: 42, progress: { pulled: 3, total: 10 }
        });
        expect(sentAll.find((m) => m.type === "sync-hash-check-failed")).toMatchObject({ sectors: ["blobs/9"] });
        expect(sentAll.find((m) => m.type === "reload-froca")).toEqual({ type: "reload-froca", reason: "repaired" });
    });

    it("sends a ping frontend-update when there are no pending entity changes", () => {
        const before = sentAll.length;
        cls.init(() => ws.sendTransactionEntityChangesToAllClients());
        expect(sentAll[sentAll.length - 1]).toEqual({ type: "ping", protectedSessionAvailable: false });
        expect(sentAll.length).toBe(before + 1);
    });

    it("builds a frontend-update message filling in properties for every entity type", () => {
        cls.init(() => {
            cls.set("entityChangeIds", [...ecIds]);
            ws.sendTransactionEntityChangesToAllClients();
        });

        const message = sentAll[sentAll.length - 1];
        expect(message.type).toBe("frontend-update");
        if (message.type !== "frontend-update") throw new Error("expected frontend-update");

        const changes = message.data.entityChanges;
        // Every entity type should have been processed.
        const byName = new Map<string, unknown>();
        for (const c of changes) byName.set(c.entityName, c);
        expect(byName.has("notes")).toBe(true);
        expect(byName.has("branches")).toBe(true);
        expect(byName.has("attributes")).toBe(true);
        expect(byName.has("options")).toBe(true);
        expect(byName.has("attachments")).toBe(true);
        expect(byName.has("note_reordering")).toBe(true);

        // becca-hit note got its full pojo (title present).
        const rootChange = changes.find((c) => c.entityName === "notes" && c.entityId === "root");
        expect(rootChange?.entity).toMatchObject({ noteId: "root" });

        // note_reordering for root carries the child branch positions map.
        const reorder = changes.find((c) => c.entityName === "note_reordering" && c.entityId === "root");
        expect(reorder?.positions).toBeTypeOf("object");
    });

    it("decrypts empty protected titles, keeps found attachments and passes other entities through", () => {
        const now = dateUtils.utcNowDateTime();
        const blobId = getSql().getValue<string>("SELECT blobId FROM blobs LIMIT 1");
        cls.init(() => {
            getSql().execute(
                `INSERT INTO notes (noteId, title, isProtected, type, mime, isDeleted, dateCreated, dateModified, utcDateCreated, utcDateModified)
                 VALUES ('wsUntitledProt', '', 1, 'text', 'text/html', 0, ?, ?, ?, ?)`,
                [ now, now, now, now ]
            );
            getSql().execute(
                `INSERT INTO attachments (attachmentId, ownerId, role, mime, title, isProtected, position, blobId, dateModified, utcDateModified, isDeleted)
                 VALUES (?, 'root', 'file', 'text/plain', ?, ?, 0, ?, ?, ?, ?)`,
                [ "wsUntitledAtt", "", 1, blobId, now, now, 1 ]
            );
            getSql().execute(
                `INSERT INTO attachments (attachmentId, ownerId, role, mime, title, isProtected, position, blobId, dateModified, utcDateModified, isDeleted)
                 VALUES (?, 'root', 'file', 'text/plain', ?, ?, 0, ?, ?, ?, ?)`,
                [ "wsLiveAtt", "live", 0, blobId, now, now, 0 ]
            );
        });
        const decrypt = vi.spyOn(protectedSessionService, "decryptString").mockReturnValue("decrypted");
        vi.spyOn(becca, "getBranchFromChildAndParent").mockReturnValue(null);
        const ids = [
            insertEntityChange("notes", "wsUntitledProt"),
            insertEntityChange("attachments", "wsUntitledAtt"),
            insertEntityChange("attachments", "wsLiveAtt"),
            insertEntityChange("etapi_tokens", "wsToken"),
            existingEntityChangeId("note_reordering", "root")
        ];

        cls.init(() => {
            cls.set("entityChangeIds", ids);
            ws.sendTransactionEntityChangesToAllClients();
        });

        const message = sentAll[sentAll.length - 1];
        if (message.type !== "frontend-update") throw new Error("expected frontend-update");
        const change = (entityId: string) => message.data.entityChanges.find((c) => c.entityId === entityId);
        expect(decrypt.mock.calls).toEqual([ [ "" ], [ "" ] ]);
        expect(change("wsUntitledProt")?.entity).toMatchObject({ title: "decrypted" });
        expect(change("wsUntitledAtt")?.entity).toMatchObject({ title: "decrypted" });
        expect(change("wsLiveAtt")?.entity).toMatchObject({ attachmentId: "wsLiveAtt", title: "live" });
        expect(change("wsToken")?.entity).toBeUndefined();
        expect(message.data.entityChanges.find((c) => c.entityName === "note_reordering")?.positions).toEqual({});
    });

    it("neither builds nor sends a frontend-update while the database is not initialized", () => {
        // No page holding froca loads before the first sync has converged.
        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
        const getManyRows = vi.spyOn(getSql(), "getManyRows");

        const before = sentAll.length;
        cls.init(() => {
            cls.set("entityChangeIds", [ ecIds[0] ]);
            ws.sendTransactionEntityChangesToAllClients();
            expect(cls.getAndClearEntityChangeIds()).toEqual([]);
        });
        expect(getManyRows).not.toHaveBeenCalled();
        expect(sentAll.length).toBe(before);
    });

    it("swallows errors thrown while filling in a single entity change", () => {
        vi.spyOn(protectedSessionService, "decryptString").mockImplementation(() => {
            throw new Error("decrypt failed");
        });
        const protId = existingEntityChangeId("notes", "wsProtNote");

        const before = sentAll.length;
        expect(() =>
            cls.init(() => {
                cls.set("entityChangeIds", [protId]);
                ws.sendTransactionEntityChangesToAllClients();
            })
        ).not.toThrow();
        // The message is still sent despite the per-entity error.
        expect(sentAll.length).toBe(before + 1);
    });

    it("tells the notification service of a transaction with entity changes", () => {
        const notifyChanged = vi.spyOn(getNotificationService(), "notifyChanged");
        const ids = [ insertEntityChange("notifications", "wsSyncedNotification"), ecIds[0] ];
        cls.init(() => {
            cls.set("entityChangeIds", ids);
            ws.sendTransactionEntityChangesToAllClients();
        });
        expect(notifyChanged).toHaveBeenCalledOnce();

        cls.init(() => ws.sendTransactionEntityChangesToAllClients());
        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
        cls.init(() => {
            cls.set("entityChangeIds", ids);
            ws.sendTransactionEntityChangesToAllClients();
        });
        expect(notifyChanged).toHaveBeenCalledOnce();
    });

    it("sends the update when a notification row or a listener fails, and logs only codes",
        () => {
            const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
            const service = getNotificationService();
            vi.spyOn(service, "getClientEntity")
                .mockImplementationOnce(() => {
                    throw new NotificationError("invalid-row");
                })
                .mockImplementationOnce(() => {
                    throw new Error("specRowFault");
                });
            vi.spyOn(service, "notifyChanged")
                .mockImplementationOnce(() => {
                    throw new NotificationError("invalid-row");
                })
                .mockImplementationOnce(() => {
                    throw new Error("specListenerFault");
                });
            const ids = [
                insertEntityChange("notifications", "wsBrokenNotification"),
                insertEntityChange("notification_marks", "wsBrokenMark")
            ];

            const before = sentAll.length;
            for (const entityChangeIds of [ ids, [ ecIds[0] ] ]) {
                cls.init(() => {
                    cls.set("entityChangeIds", entityChangeIds);
                    ws.sendTransactionEntityChangesToAllClients();
                });
            }
            expect(sentAll.length).toBe(before + 2);
            const message = sentAll[before];
            if (message.type !== "frontend-update") throw new Error("expected frontend-update");
            expect(message.data.entityChanges.map((c) => [ c.entityId, c.entity ])).toEqual([
                [ "wsBrokenNotification", undefined ], [ "wsBrokenMark", undefined ]
            ]);

            const lines = error.mock.calls.map(([ line ]) => String(line));
            expect(lines.map((line) => /: ([a-z-]+)\.$/.exec(line)?.[1]))
                .toEqual([ "invalid-row", "internal", "invalid-row", "internal" ]);
            expect(lines.join("\n")).not.toMatch(/specRowFault|specListenerFault/);
        });

    it("does not send when the entity changes query yields no rows", () => {
        const sql = getSql();
        vi.spyOn(sql, "getManyRows").mockReturnValueOnce(undefined as never);

        const before = sentAll.length;
        cls.init(() => {
            cls.set("entityChangeIds", [ecIds[0]]);
            ws.sendTransactionEntityChangesToAllClients();
        });
        expect(sentAll.length).toBe(before);
    });

    it("sends a message meant for admins to each of them, but to no other user", () => {
        const sendMessageToUserClients = vi.fn();
        const provider = Object.assign(fakeProvider, { sendMessageToUserClients });
        onTestFinished(() => { Reflect.deleteProperty(provider, "sendMessageToUserClients"); });
        const message: WebSocketMessage = { type: "toast", message: "for admins" };

        ws.sendMessageToAdmins(message);
        expect(sentAll).toContain(message);
        expect(sendMessageToUserClients).not.toHaveBeenCalled();

        const [ primaryAdminId, adminId, memberId ] = cls.initAsSystem(() => [
            userService.getAdminUserId(),
            userService.createUser("ws-second-admin-spec", null, true),
            userService.createUser("ws-not-admin-spec", null, false)
        ]);
        onTestFinished(() => cls.initAsSystem(() => {
            userService.deleteUser(adminId);
            userService.deleteUser(memberId);
        }));
        sentAll.length = 0;
        ws.sendMessageToAdmins(message);
        expect(sentAll).not.toContain(message);
        // The connections without a user have the access of the primary admin.
        expect(new Set(sendMessageToUserClients.mock.calls.map(([ userId ]) => userId)))
            .toEqual(new Set([ primaryAdminId, adminId, undefined ]));

        // A transport without users, such as the desktop app's, has one client.
        Reflect.deleteProperty(provider, "sendMessageToUserClients");
        ws.sendMessageToAdmins(message);
        expect(sentAll).toContain(message);
    });

    it("builds one message for everyone, in a system scope, while there is a single user", () => {
        const message: WebSocketMessage = { type: "toast", message: "for each user" };
        const getMessage = vi.fn(() => {
            expect(cls.isSystem()).toBe(true);
            return message;
        });
        ws.sendMessageToEachUser(getMessage);
        expect(getMessage).toHaveBeenCalledTimes(1);
        expect(sentAll.filter((sent) => sent === message)).toHaveLength(1);
    });

    it("sends a message meant for one user to everyone only while there is a single user", () => {
        const sendMessageToUserClients = vi.fn();
        const provider = Object.assign(fakeProvider, { sendMessageToUserClients });
        onTestFinished(() => { Reflect.deleteProperty(provider, "sendMessageToUserClients"); });
        const message: WebSocketMessage = { type: "toast", message: "for one user" };
        const isBroadcast = () => sentAll.includes(message);

        ws.sendMessageToUser("someone", message);
        expect(isBroadcast()).toBe(true);
        expect(sendMessageToUserClients).not.toHaveBeenCalled();

        const memberId = cls.initAsSystem(() => userService.createUser("ws-recipient-spec", null, false));
        onTestFinished(() => cls.initAsSystem(() => userService.deleteUser(memberId)));
        sentAll.length = 0;
        ws.sendMessageToUser(memberId, message);
        // Without a user, it goes to the primary admin, and to the connections without a user, which
        // have the same access.
        ws.sendMessageToUser(undefined, message);
        expect(isBroadcast()).toBe(false);
        expect(sendMessageToUserClients.mock.calls)
            .toEqual([
                [ memberId, message ],
                [ cls.initAsSystem(() => userService.getAdminUserId()), message ],
                [ undefined, message ]
            ]);

        // A transport without users, such as the desktop app's, has one client.
        Reflect.deleteProperty(provider, "sendMessageToUserClients");
        ws.sendMessageToUser(memberId, message);
        expect(isBroadcast()).toBe(true);
    });
});
