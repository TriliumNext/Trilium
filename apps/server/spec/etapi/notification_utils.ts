import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    becca, cls, getLog, getSql, note_service as noteService, notifications,
    sync_update as syncUpdateService, utils
} from "@triliumnext/core";
import {
    formatUtcDateTime, getNotificationId
} from "@triliumnext/core/src/services/notifications/model.js";
import type { NotificationProducer } from "@triliumnext/core/src/services/notifications/service.js";
import protectedSessionService from "@triliumnext/core/src/services/protected_session.js";
import {
    createReminderNote, raiseReminderCards
} from "@triliumnext/core/src/test/reminder_cards.js";
import { createHash } from "crypto";
import type { Application } from "express";
import supertest from "supertest";
import { vi } from "vitest";

import config from "../../src/services/config.js";
import sql from "../../src/services/sql.js";

export const HOUR = 60 * 60 * 1000;
export const DATA_KEY = Uint8Array.from({ length: 16 }, (_, index) => 100 + index);
export const BUILT_IN: NotificationProducer = { kind: "built-in", name: "trilium:spec" };

const NOTIFICATION_TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records"
];

export type PeerRow = ReturnType<typeof peerRow>;

/** Raises through the service, as a script or Trilium itself does. */
export function raiseAs(producer: NotificationProducer, input: Record<string, unknown>) {
    return cls.init(() => notifications.getNotificationService().create(input, producer));
}

/** The current generation, with its private text while a protected session is open. */
export function getById(id: string) {
    return cls.init(() => notifications.getNotificationService().getById(id));
}

/**
 * Empties the four notification tables, their entity changes and their maps in Becca, and drops
 * the kept read of the view, which a deletion without an entity change leaves stale.
 */
export function clearNotifications() {
    cls.init(() => sql.transactional(() => {
        for (const table of NOTIFICATION_TABLES) {
            sql.execute(`DELETE FROM ${table}`);
            sql.execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
    notifications.getBackendNotificationHost().watcher.dropKeptView();
}

/**
 * A note with a `#reminder` written at `writtenAtMs`, and the card of its first reminder, raised
 * at `nowMs` as the commit does. Needs a faked `Date`; the clock stays at `nowMs`.
 */
export function raiseReminderCard(
    reminder: string,
    { writtenAtMs, nowMs, zone, reminderClass }: {
        writtenAtMs: number; nowMs: number; zone: string; reminderClass?: ReminderClassName
    }
) {
    const note = createReminderNote(reminder, { writtenAtMs, title: "Reminder", reminderClass });
    const [ card ] = raiseReminderCards(note, { zone, nowMs });
    if (!card) {
        throw new Error("The reminder raised no card.");
    }
    return { note, card };
}

/** A protected note, made in a protected session that stays open. */
export function createProtectedNote() {
    protectedSessionService.setDataKey(DATA_KEY);
    return cls.init(() => noteService.createNewNote({
        parentNoteId: "root", title: "Secret", content: "<p>Secret</p>", type: "text",
        isProtected: true
    }).note.noteId);
}

/** A row of `notifications` as a peer sends it. */
export function peerRow(id: string, timeMs: number, producer: string, title: string) {
    const at = formatUtcDateTime(timeMs);
    return {
        notificationId: getNotificationId(id, timeMs), id, raisedAt: at,
        tag: null as string | null, noteId: null as string | null, category: "general",
        type: "standard",
        attentionLevel: "medium", isSensitive: 0, producer,
        content: JSON.stringify({ v: 1, title }), utcDateCreated: at, utcDateModified: at
    };
}

export function syncInRow(row: PeerRow) {
    syncInRows([ row ]);
}

/** Applies rows of `notifications` of another instance in one pull. */
export function syncInRows(rows: PeerRow[]) {
    syncIn(rows.map((row) => ({
        entityName: "notifications", entityId: row.notificationId, row
    })));
}

/** Applies the deletion of a note as a pull does: the note leaves Becca at once. */
export function syncInDeletedNote(noteId: string) {
    const row = sql.getRow<Record<string, unknown>>("SELECT * FROM notes WHERE noteId = ?",
        [ noteId ]);
    syncIn([ {
        entityName: "notes",
        entityId: noteId,
        row: { ...row, isDeleted: 1, utcDateModified: formatUtcDateTime(Date.now()) }
    } ]);
}

/** A token with an ID that only a peer makes, and the header value that names it. */
export function storePeerToken(etapiTokenId: string, secret: string) {
    const at = formatUtcDateTime(Date.now());
    syncIn([ {
        entityName: "etapi_tokens",
        entityId: etapiTokenId,
        row: {
            etapiTokenId, name: "Peer token", isDeleted: 0, utcDateCreated: at,
            utcDateModified: at, tokenHash: createHash("sha256").update(secret).digest("base64")
        }
    } ]);
    return `${etapiTokenId}_${secret}`;
}

/** Logs in as a page does: a session of the internal API, with its CSRF token. */
export async function loginPage(app: Application) {
    const agent = supertest.agent(app);
    await agent.post("/login").send({ password: "demo1234" }).expect(302);
    const boot = await agent.get("/bootstrap").expect(200);
    return { agent, csrfToken: String(boot.body.csrfToken) };
}

/** Turns read-only mode on or off, as the host does: in the config and in the SQL service. */
export function setReadOnly(isReadOnly: boolean) {
    config.General.readOnly = isReadOnly;
    (getSql() as unknown as { params: { isReadOnly: boolean } }).params.isReadOnly = isReadOnly;
}

/** Spies on the log and the console. `written()` joins everything that they received. */
export function spyOnOutput() {
    const spies = {
        info: vi.spyOn(getLog(), "info"),
        error: vi.spyOn(getLog(), "error"),
        warn: vi.spyOn(getLog(), "warn"),
        log: vi.spyOn(getLog(), "log"),
        consoleWarn: vi.spyOn(console, "warn").mockImplementation(() => {}),
        consoleError: vi.spyOn(console, "error").mockImplementation(() => {})
    };
    const written = () => Object.values(spies)
        .flatMap((spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.flat())
        .map((value) => (value instanceof Error ? `${value.stack}` : JSON.stringify(value)))
        .join("\n");
    return { ...spies, written };
}

/** Applies changes of another instance through `updateEntities()`, as a pull does. */
function syncIn(changes: { entityName: string; entityId: string; row: Record<string, unknown> }[]) {
    cls.init(() => sql.transactional(() => syncUpdateService.updateEntities(
        changes.map(({ entityName, entityId, row }) => ({
            entityChange: {
                entityName, entityId, hash: utils.randomString(10), isErased: false,
                isSynced: true, utcDateChanged: String(row.utcDateModified),
                changeId: utils.randomString(12), componentId: null, instanceId: "peer"
            },
            entity: row
        })), "peer")));
}
