import type {
    AlertPresentation, NotificationAlert, NotificationRow, WebSocketMessage
} from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BEtapiToken from "../../becca/entities/betapi_token.js";
import BNotification from "../../becca/entities/bnotification.js";
import type BNote from "../../becca/entities/bnote.js";
import { clearTables, codeOf } from "../../test/notification_fixtures.js";
import * as cls from "../context.js";
import { addDeviceRecordEntries, readDeviceRecord } from "../device_records.js";
import entityChangesService from "../entity_changes.js";
import { getLog } from "../log.js";
import noteService from "../notes.js";
import optionService from "../options.js";
import protectedSessionService from "../protected_session.js";
import { getSql } from "../sql/index.js";
import syncUpdateService, { getLastSyncedBatchTime } from "../sync_update.js";
import TaskContext from "../task_context.js";
import { newEntityId, randomString } from "../utils/index.js";
import {
    type BackendAlertOffer, BackendNotificationHost, type BackendNotificationPort
} from "./core_channels.js";
import {
    getNotificationService, raiseStartupRepairNotice, raiseWrongCodeNotice
} from "./index.js";
import { formatUtcDateTime, getMarkId, getNotificationId, NotificationError } from "./model.js";
import {
    deriveKey,
    NOTIFICATION_KEY_LABEL,
    NOTIFICATION_MAC_LABEL,
    sealPrivateText
} from "./protected_text.js";
import NotificationService, {
    type CreateOptions,
    isEtapiTokenId,
    type NotificationProducer,
    type NotificationStore,
    RaiseBudgets
} from "./service.js";
import * as store from "./store.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const AT = formatUtcDateTime(NOW);
const DATA_KEY = Uint8Array.from({ length: 16 }, (_, index) => 100 + index);
const OTHER_DATA_KEY = Uint8Array.from({ length: 16 }, (_, index) => 200 + index);
const CLIENT: NotificationProducer = { kind: "client", sessionId: "session-a" };
const FRONTEND_SCRIPT: NotificationProducer = {
    kind: "client", sessionId: "session-a", scriptNoteId: "spec0front"
};
const SCRIPT: NotificationProducer = { kind: "script", noteId: "spec0script" };
const BUILT_IN: NotificationProducer = { kind: "built-in", name: "trilium:spec" };
const ETAPI_A: NotificationProducer = { kind: "etapi", tokenId: "specTokenAaa" };
const ETAPI_B: NotificationProducer = { kind: "etapi", tokenId: "specTokenBbb" };
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records"
];

let service: NotificationService;
let sent: WebSocketMessage[];
let disabledCategories: string[];
/** The clients that the transport counts. */
let clients: number;
/** How often the service told the forwarder of a release. */
let releases: number;

beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    clearNotifications();
    sent = [];
    disabledCategories = [];
    clients = 1;
    releases = 0;
    service = makeService();
});

/** A service on the spec's database whose store functions can be replaced. */
function makeService(overrides: Partial<NotificationStore> = {}) {
    return new NotificationService({
        store: { ...store, ...overrides },
        transport: { send: (message) => sent.push(message), getClientCount: () => clients },
        settings: { isCategoryOff: (category) => disabledCategories.includes(category) },
        getLastSyncedBatchTime,
        onReleased: () => {
            releases++;
        }
    });
}

/** A service whose store counts how often the timer of rows dated ahead is armed. */
function makeCountingService() {
    const counter = { armings: 0 };
    const counted = makeService({
        getEarliestTimeAhead: (nowMs?: number) => {
            counter.armings++;
            return store.getEarliestTimeAhead(nowMs);
        }
    });
    return { counted, counter };
}

afterEach(() => {
    service.stop();
    getNotificationService().stop();
    protectedSessionService.resetDataKey();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

function clearNotifications() {
    cls.init(() => getSql().transactional(() => {
        clearTables(TABLES);
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
}

function create(input: Record<string, unknown>, producer: NotificationProducer = CLIENT) {
    return cls.init(() => service.create({ title: "Title", ...input }, producer));
}

function createStored(input: Record<string, unknown>, producer: NotificationProducer = CLIENT) {
    const { notification } = create(input, producer);
    if (!notification) {
        throw new Error("Nothing was stored.");
    }
    return notification;
}

function update(id: string, patch: unknown, expected?: string, producer = CLIENT) {
    return cls.init(() => service.update(id, patch, producer, expected));
}

function getById(id: string) {
    return cls.init(() => service.getById(id));
}

/** A row of `notifications` as the database stores it. */
function rowOf(id: string, timeMs: number, overrides: Record<string, unknown> = {}) {
    const at = formatUtcDateTime(timeMs);
    const row: Record<string, unknown> = {
        id,
        raisedAt: at,
        tag: null,
        noteId: null,
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        isSensitive: 0,
        producer: "client",
        content: JSON.stringify({ v: 1, title: "Stored title" }),
        utcDateCreated: at,
        utcDateModified: at,
        ...overrides
    };
    return { ...row, notificationId: getNotificationId(id, timeMs) };
}

/** Stores a generation without the rules of a raise, as sync stores what it brings. */
function storeRow(id: string, timeMs: number, overrides: Partial<NotificationRow> = {}) {
    const row = { ...rowOf(id, timeMs), isSensitive: false, ...overrides } as NotificationRow;
    return cls.init(() => new BNotification(row).save());
}

/** Applies a change of another instance through `updateEntities()`, as a push or a pull does. */
function syncIn(entityName: string, entityId: string, row: Record<string, unknown>) {
    const utcDateChanged = String(row.utcDateModified ?? row.utcDateCreated);
    cls.init(() => getSql().transactional(() => syncUpdateService.updateEntities([ {
        entityChange: {
            entityName, entityId, hash: randomString(10), isErased: false, isSynced: true,
            utcDateChanged, changeId: randomString(12), componentId: null, instanceId: "peer"
        },
        entity: row
    } ], "peer")));
}

function syncInMark(notificationId: string, kind: "seen" | "read" | "sensitive") {
    syncIn("notification_marks", getMarkId(notificationId, kind), {
        markId: getMarkId(notificationId, kind), notificationId, kind,
        utcDateCreated: formatUtcDateTime(Date.now())
    });
}

function createNote(title: string, isProtected = false): BNote {
    return cls.init(() => noteService.createNewNote({
        parentNoteId: "root", title, content: "<p>Body</p>", type: "text", isProtected
    }).note);
}

function protect(note: BNote) {
    cls.init(() => noteService.protectNoteRecursively(note, true, false,
        new TaskContext("spec-protect", "protectNotes", { protect: true })));
}

function alerts() {
    return sent.flatMap((message) =>
        message.type === "notification-alert" ? [ message.notificationId ] : []);
}

/** The alert messages that the clients got, with their fields. */
function alertMessages() {
    return sent.filter(({ type }) => type === "notification-alert");
}

/**
 * A host of core channels over the service of the spec, to which the service offers its alerts.
 * `present()` registers a channel that presents alerts, and gives its port.
 */
function makeAlertHost() {
    const host = new BackendNotificationHost({
        getService: () => service,
        isSilent: () => false,
        isSoundOn: () => true,
        getEtapiTokenName: () => null,
        subscribeToEntityEvents: () => {}
    });
    service.setAlertHost(host);
    return {
        present(
            id: string,
            alertRank: number,
            present: (alert: NotificationAlert, offer: BackendAlertOffer) => void
        ) {
            const ports: BackendNotificationPort[] = [];
            host.register({
                id, actor: "user", text: "public", alertRank,
                connect: (port) => {
                    ports.push(port);
                },
                presentAlert: present
            });
            return ports[0];
        }
    };
}

function countOf(type: WebSocketMessage["type"]) {
    return sent.filter((message) => message.type === type).length;
}

function storedRow(notificationId: string) {
    return getSql().getRowOrNull<{ isSensitive: number; content: string }>(
        "SELECT isSensitive, content FROM notifications WHERE notificationId = ?",
        [ notificationId ]);
}

/** The stored entity of a generation. */
function entityOf({ notificationId }: { notificationId: string }) {
    const notification = store.getNotification(notificationId);
    if (!notification) {
        throw new Error("Nothing is stored.");
    }
    return notification;
}

describe("create", () => {
    it.each([
        [ "a new generation", () => {}, "new", true ],
        [ "the same generation again", (id: string) => create({ id, raisedAt: AT }), "stored",
            true ],
        [ "a dismissed generation", (id: string) => dismiss(id, NOW), "erased", false ],
        [ "a generation older than a stored one",
            (id: string) => create({ id, raisedAt: formatUtcDateTime(NOW + 1) }), "late", false ],
        [ "a generation older than a dismissed one", (id: string) => dismiss(id, NOW + 1),
            "erased", false ],
        [ "a category that is off", () => disabledCategories.push("general"), "categoryOff",
            false ]
    ])("decides %s", (_label, setUp, outcome, isStored) => {
        const id = "spec:outcome";
        setUp(id);
        const result = create({ id, raisedAt: AT });
        expect(result.outcome).toBe(outcome);
        expect(!!result.notification).toBe(isStored);
        expect(!!store.getNotification(getNotificationId(id, NOW))).toBe(isStored);
    });

    function dismiss(id: string, timeMs: number) {
        const notification = createStored({ id, raisedAt: formatUtcDateTime(timeMs) });
        cls.init(() => service.dismiss([ notification ], "user"));
    }

    it("generates an ID, and dates a raise without a time after the newest of its ID", () => {
        const first = createStored({});
        expect(first.id).toMatch(/^[A-Za-z0-9]{16}$/);
        expect(first.raisedAt).toBe(AT);
        expect(createStored({}).id).not.toBe(first.id);

        const again = createStored({ id: first.id });
        expect(again.raisedAt).toBe(formatUtcDateTime(NOW + 1));
        expect(store.getNotification(first.notificationId)).toBeNull();
    });

    it("writes the producer and keeps the built-in names for built-in producers", () => {
        expect(createStored({ id: "spec:client" }).producer).toBe("client");
        expect(createStored({ id: "spec:script" }, SCRIPT).producer).toBe("script:spec0script");
        expect(createStored({ id: "spec:frontend" }, FRONTEND_SCRIPT).producer)
            .toBe("script:spec0front");
        const builtIn = createStored(
            { id: "trilium:spec:a", tag: "trilium:spec", handler: "trilium:spec" }, BUILT_IN);
        expect(builtIn).toMatchObject({ producer: "trilium:spec", tag: "trilium:spec" });

        for (const producer of [ CLIENT, SCRIPT ]) {
            expect(codeOf(() => create({ id: "trilium:x" }, producer))).toBe("reserved-name");
            expect(codeOf(() => create({ tag: "trilium:x" }, producer))).toBe("reserved-name");
            expect(codeOf(() => create({ handler: "trilium:x" }, producer)))
                .toBe("reserved-name");
            expect(codeOf(() => update("trilium:spec:a", { title: "x" }, undefined, producer)))
                .toBe("reserved-name");
        }
        expect(update("trilium:spec:a", { title: "Changed" }, undefined, BUILT_IN).title)
            .toBe("Changed");
    });

    it("gives the view of a notification, without the fields it does not have", () => {
        const notification = createStored({
            id: "spec:view", description: "Description", icon: "bx bx-bell", tag: "spec:tag",
            attentionLevel: "high", type: "persistent", progress: 0.5,
            actions: [ { id: "done", caption: "Done" } ], handler: "spec:handler"
        });
        expect(notification).toEqual({
            notificationId: getNotificationId("spec:view", NOW),
            id: "spec:view",
            raisedAt: AT,
            updatedAt: AT,
            revision: expect.any(String),
            category: "general",
            type: "persistent",
            attentionLevel: "high",
            state: "pending",
            producer: "client",
            tag: "spec:tag",
            title: "Title",
            description: "Description",
            icon: "bx bx-bell",
            progress: 0.5,
            actions: [ { id: "done", caption: "Done" } ],
            handler: "spec:handler"
        });
        expect(cls.init(() => service.getByTag("spec:tag"))).toEqual([ notification ]);
    });

    it("refuses as internal a raise that the store does not store or cannot date", () => {
        service = makeService({ raise: () => ({ outcome: "new", notification: null }) });
        expect(codeOf(() => create({ id: "spec:lost", raisedAt: AT, attentionLevel: "high" })))
            .toBe("internal");
        service = makeService({ getDefaultRaisedAt: () => "not a date" });
        expect(codeOf(() => create({ id: "spec:undated", attentionLevel: "high" })))
            .toBe("internal");

        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([]);
        expect(store.getStoredNotifications()).toEqual([]);
    });
});

describe("update", () => {
    it("rewrites the current generation, after its stored date, and checks the revision", () => {
        const notification = createStored({ id: "spec:update", description: "Old" });
        vi.advanceTimersByTime(SECOND);

        const updated = update("spec:update", { title: "New", description: "" },
            notification.revision);
        expect(updated).toMatchObject({ title: "New", updatedAt: formatUtcDateTime(NOW + SECOND) });
        expect(updated.description).toBeUndefined();
        expect(updated.revision).not.toBe(notification.revision);

        expect(codeOf(() => update("spec:update", { title: "Stale" }, notification.revision)))
            .toBe("stale-revision");
        expect(codeOf(() => update("spec:missing", { title: "x" }))).toBe("not-found");
        expect(codeOf(() => update("spec:update", { title: "a\nb" }))).toBe("invalid-input");
        expect(codeOf(() => update("spec:update", {}, 12 as never))).toBe("invalid-input");
        expect(getById("spec:update")?.title).toBe("New");
    });

    it("sets and clears the progress label and the actions, kept private when sensitive", () => {
        const actions = [ { id: "open", caption: "Open" } ];
        createStored({ id: "spec:update:fields" });
        expect(update("spec:update:fields", { progressLabel: "Rows", actions }))
            .toMatchObject({ progressLabel: "Rows", actions });
        expect(update("spec:update:fields", { progressLabel: "" }).progressLabel).toBeUndefined();

        protectedSessionService.setDataKey(DATA_KEY);
        createStored({ id: "spec:update:sensitive", sensitive: true });
        const patched = update("spec:update:sensitive", { progressLabel: "Rows", actions });
        expect(patched.progressLabel).toBeUndefined();
        expect(patched.actions).toEqual([ { id: "open", caption: "" } ]);
    });

    it("patches a stored row whose content does not parse from an empty content", () => {
        const row = storeRow("spec:update:unparsed", NOW, { content: "{" });
        expect(update("spec:update:unparsed", { icon: "bx bx-bell" }))
            .toMatchObject({ icon: "bx bx-bell" });
        expect(JSON.parse(storedRow(row.notificationId)?.content ?? "null"))
            .toEqual({ v: 1, icon: "bx bx-bell" });
    });
});

describe("state and dismissal", () => {
    it("marks generations, and never lowers a state", () => {
        const notification = createStored({ id: "spec:state" });
        cls.init(() => service.setState([ notification ], "read"));
        cls.init(() => service.setState([ notification ], "seen"));
        expect(getById("spec:state")?.state).toBe("read");
        expect(codeOf(() => service.setState([ notification ], "pending"))).toBe("invalid-input");
        expect(codeOf(() => service.setState(Array(501).fill(notification), "seen")))
            .toBe("invalid-input");
    });

    it("leaves a persistent notification to a dismissal by the user, and erases the rest", () => {
        const persistent = createStored({ id: "spec:persistent", type: "persistent" });
        const standard = createStored({ id: "spec:standard" });

        expect(cls.init(() => service.dismiss([ persistent, standard ], "user")))
            .toEqual({ refused: 1 });
        expect(getById("spec:standard")).toBeNull();
        expect(getById("spec:persistent")).not.toBeNull();
        expect(codeOf(() => service.dismiss([ persistent ], "other"))).toBe("invalid-input");

        cls.init(() => service.dismiss([ persistent ], "force"));
        expect(getById("spec:persistent")).toBeNull();
        expect(store.isErased(persistent.notificationId)).toBe(true);

        createStored({ id: "spec:by-id" });
        cls.init(() => service.dismissById("spec:by-id"));
        expect(getById("spec:by-id")).toBeNull();
        expect(codeOf(() => service.dismissById("a b"))).toBe("invalid-input");
    });
});

describe("the producer", () => {
    it("stays the raise's through updates, a patch that names one and the same raise again", () => {
        const raised = createStored({ id: "spec:sealed", raisedAt: AT }, FRONTEND_SCRIPT);
        vi.advanceTimersByTime(SECOND);
        update("spec:sealed", { title: "By a handler" }, raised.revision, SCRIPT);
        update("spec:sealed", { description: "By a client" });
        update("spec:sealed", { title: "Named", producer: "trilium:spec" }, undefined, BUILT_IN);
        expect(create({ id: "spec:sealed", raisedAt: AT }, SCRIPT).notification?.producer)
            .toBe("script:spec0front");

        expect(getById("spec:sealed")).toMatchObject({
            title: "Named", description: "By a client", producer: "script:spec0front"
        });
        expect(getSql().getValue("SELECT producer FROM notifications WHERE id = ?",
            [ "spec:sealed" ])).toBe("script:spec0front");
    });
});

describe("what the result of a handler applies to", () => {
    it("leaves a generation raised again, and drops an update once the content changed", () => {
        const given = createStored({ id: "spec:handler" });
        vi.advanceTimersByTime(MINUTE);
        const again = createStored({ id: "spec:handler" });
        expect(again.notificationId).not.toBe(given.notificationId);

        // The dismissal of the generation that the handler was given leaves the newer one.
        cls.init(() => service.dismiss([ given ], "handler"));
        expect(getById("spec:handler")?.notificationId).toBe(again.notificationId);

        update("spec:handler", { description: "Edited elsewhere" });
        expect(codeOf(() => update("spec:handler", { description: "From the handler" },
            again.revision))).toBe("stale-revision");
        expect(getById("spec:handler")?.description).toBe("Edited elsewhere");
    });

    it("drops an update once the private text alone changed, and keeps the newer one", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const given = createStored({ id: "spec:handler:private", title: "A reminder is due",
            protectedDescription: "First plan" });
        const contentBefore = storedRow(given.notificationId)?.content;
        vi.advanceTimersByTime(SECOND);

        update("spec:handler:private", { protectedDescription: "Second plan" });
        expect(storedRow(given.notificationId)?.content).toBe(contentBefore);
        expect(codeOf(() => update("spec:handler:private",
            { protectedDescription: "From the handler" }, given.revision))).toBe("stale-revision");
        expect(getById("spec:handler:private")?.protectedDescription).toBe("Second plan");
    });
});

describe("transient notifications", () => {
    it("are on the first page with their counter, and a client's end after a minute", () => {
        const token = service.putTransient("spec-client", { title: "Import" }, CLIENT);
        service.putTransient("spec-front", { title: "Front" }, FRONTEND_SCRIPT);
        service.putTransient("spec-script", { title: "Script" }, SCRIPT);
        // A replacement keeps the producer of the creation.
        expect(service.putTransient("spec-client", { title: "Import", progress: 0.5 },
            FRONTEND_SCRIPT, token)).toBe(token);

        const first = service.getPage();
        expect(first.transients?.map(({ id, producer }) => [ id, producer ])).toEqual([
            [ "spec-client", "client" ], [ "spec-front", "script:spec0front" ],
            [ "spec-script", "script:spec0script" ]
        ]);
        expect(first.transientSeq).toBe(0);
        vi.advanceTimersByTime(300);
        expect(service.getPage().transientSeq).toBe(1);
        expect(countOf("transient-notifications")).toBe(1);

        vi.advanceTimersByTime(MINUTE);
        expect(service.getPage().transients?.map(({ id }) => id)).toEqual([ "spec-script" ]);
        expect(codeOf(() => service.dismissTransient("spec-script", token))).toBe("not-owner");
    });

    it("tell their listeners beside each message, of a change and of an expiry", () => {
        const logError = vi.spyOn(getLog(), "error");
        const listener = vi.fn(() => expect(countOf("transient-notifications")).toBe(
            listener.mock.calls.length));
        const unsubscribe = service.subscribeToTransientChanges(listener);
        service.subscribeToTransientChanges(() => {
            throw new Error("specListenerFailure");
        });
        service.putTransient("spec-client", { title: "Import" }, CLIENT);
        expect(service.listTransients()).toEqual(service.getPage().transients);
        expect(listener).not.toHaveBeenCalled();

        vi.advanceTimersByTime(300);
        expect(listener).toHaveBeenCalledOnce();
        expect(logError).toHaveBeenCalledExactlyOnceWith(
            "A listener of transient notification changes failed: internal.");
        // The client's notification expires a minute later.
        vi.advanceTimersByTime(MINUTE);
        expect(listener).toHaveBeenCalledTimes(2);
        expect(service.listTransients()).toEqual([]);

        unsubscribe();
        service.putTransient("spec-script", { title: "Script" }, SCRIPT);
        vi.advanceTimersByTime(300);
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it("of an ETAPI request end a minute after their last change", () => {
        const owner = service.putTransient("spec-etapi", { title: "Backup" }, ETAPI_A);
        service.putTransient("spec-none", { title: "Without a token" }, { kind: "etapi" });
        service.putTransient("spec-script", { title: "Script" }, SCRIPT);

        vi.advanceTimersByTime(40 * SECOND);
        service.putTransient("spec-etapi", { title: "Backup", progress: 0.5 }, ETAPI_A, owner);
        vi.advanceTimersByTime(20 * SECOND);
        expect(service.getPage().transients?.map(({ id }) => id))
            .toEqual([ "spec-etapi", "spec-script" ]);
        vi.advanceTimersByTime(40 * SECOND);
        expect(service.getPage().transients?.map(({ id }) => id)).toEqual([ "spec-script" ]);
    });

    it("of an ETAPI token give the current name of the token", () => {
        const token = cls.init(() =>
            new BEtapiToken({ name: "Photo import", tokenHash: "spec-hash" }).save());
        const tokenId = token.etapiTokenId ?? "";
        const owner = service.putTransient("spec-named", { title: "Import" },
            { kind: "etapi", tokenId });
        service.putTransient("spec-unknown", { title: "Import" }, ETAPI_A);
        service.putTransient("spec-none", { title: "Import" }, { kind: "etapi" });
        expect(service.getPage().transients?.map(({ producer, etapiTokenName }) =>
            [ producer, etapiTokenName ])).toEqual([
            [ `etapi:${tokenId}`, "Photo import" ], [ "etapi:specTokenAaa", undefined ],
            [ "etapi", undefined ]
        ]);

        vi.advanceTimersByTime(0);
        cls.init(() => {
            token.name = "Nightly import";
            token.save();
        });
        service.putTransient("spec-named", { title: "Import", progress: 0.5 },
            { kind: "etapi", tokenId }, owner);
        vi.advanceTimersByTime(300);
        const messages = sent.filter(({ type }) => type === "transient-notifications");
        expect(messages).toHaveLength(2);
        expect(messages[1]).toMatchObject({
            changed: [ { id: "spec-named", etapiTokenName: "Nightly import" } ]
        });
    });

    it("count the limit of 10 per session of a client", () => {
        const other: NotificationProducer = { kind: "client", sessionId: "session-b" };
        for (let index = 0; index < 10; index++) {
            service.putTransient(`spec-a-${index}`, { title: "A" }, CLIENT);
        }
        expect(codeOf(() => service.putTransient("spec-a-10", { title: "A" }, CLIENT)))
            .toBe("transient-limit");
        expect(codeOf(() => service.putTransient("spec-a-11", { title: "A" }, FRONTEND_SCRIPT)))
            .toBe("transient-limit");
        expect(codeOf(() => service.putTransient("spec-b", { title: "B" }, other))).toBeNull();
        expect(codeOf(() => service.putTransient("trilium:spec", { title: "B" }, other)))
            .toBe("reserved-name");
        expect(codeOf(() => service.putTransient("trilium:spec", { title: "B" }, BUILT_IN)))
            .toBeNull();
    });

    it("become sensitive when their note is protected", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const local = getNotificationService();
        const note = createNote("Protected here");
        local.putTransient("spec-here", {
            noteId: note.noteId, title: "Import", progress: 0.5, progressLabel: "Rows"
        }, SCRIPT);
        protect(note);
        expect(local.getPage().transients?.[0]).toMatchObject({
            id: "spec-here", sensitive: true, protectedTitle: "Import"
        });

        protectedSessionService.resetDataKey();
        expect(local.getPage().transients?.[0]).toEqual({
            id: "spec-here", type: "transient", producer: "script:spec0script", createdAt: AT,
            noteId: note.noteId, progress: 0.5, sensitive: true
        });
    });

    it("become sensitive when sync brings the protection of their note", () => {
        service.start();
        const note = createNote("Protected elsewhere");
        service.putTransient("spec-elsewhere", { noteId: note.noteId, title: "Export" }, SCRIPT);
        vi.advanceTimersByTime(300);
        const noteRow = getSql().getRow<Record<string, unknown>>(
            "SELECT * FROM notes WHERE noteId = ?", [ note.noteId ]);
        syncIn("notes", note.noteId, {
            ...noteRow, isProtected: 1, utcDateModified: formatUtcDateTime(NOW + SECOND)
        });
        vi.advanceTimersByTime(300);

        const messages = sent.filter(({ type }) => type === "transient-notifications");
        expect(messages).toHaveLength(2);
        expect(messages[1]).toMatchObject({
            changed: [ { id: "spec-elsewhere", sensitive: true } ]
        });
        expect(JSON.stringify(messages[1])).not.toContain("Export");
        expect(service.getPage().transients?.[0]?.title).toBeUndefined();
    });
});

describe("the list in pages", () => {
    it("pages the view newest first, with the counts on the first page", () => {
        cls.init(() => getSql().transactional(() => {
            for (let index = 0; index < 450; index++) {
                storeRow(`spec:page:${index}`, NOW - index * SECOND, { type: "persistent" });
            }
        }));
        const read = createStored({ id: "spec:page:read", raisedAt: formatUtcDateTime(NOW - DAY) });
        const seen = createStored({ id: "spec:page:seen", raisedAt: formatUtcDateTime(NOW - DAY) });
        cls.init(() => service.setState([ read ], "read"));
        cls.init(() => service.setState([ seen ], "seen"));

        const first = service.getPage();
        expect(first.notifications).toHaveLength(200);
        expect(first.notifications[0].id).toBe("spec:page:0");
        expect(first.next).toBe(first.notifications[199].notificationId);
        expect(first.changeId).toBe(store.getMaxEntityChangeId());
        expect(first.counts).toEqual({
            total: 452, pending: 450, unread: 451, live: 452, dailyBudgetReached: []
        });

        const second = service.getPage(first.next);
        expect(second.notifications[0].id).toBe("spec:page:200");
        expect(second.counts).toBeUndefined();
        const third = service.getPage(second.next);
        const lastIds = third.notifications.map(({ id }) => id).slice(-3);
        expect(lastIds[0]).toBe("spec:page:449");
        expect(lastIds.slice(1).sort()).toEqual([ "spec:page:read", "spec:page:seen" ]);
        expect(third.notifications).toHaveLength(52);
        expect(third.next).toBeUndefined();
        expect(codeOf(() => service.getPage("not a key"))).toBe("invalid-input");
    });
});

describe("the limit on what an instance admits", () => {
    function fill(count: number) {
        cls.init(() => getSql().transactional(() => {
            for (let index = 0; index < count; index++) {
                storeRow(`spec:fill:${index}`, NOW - DAY - index, { type: "persistent" });
            }
        }));
    }

    it("refuses a raise of a script or a client from 800, and of a built-in from 1,020", () => {
        const logError = vi.spyOn(getLog(), "error");
        fill(799);
        const last = createStored({ id: "spec:limit:last" });

        expect(codeOf(() => create({ id: "spec:limit:client" }))).toBe("full");
        expect(codeOf(() => create({ id: "spec:limit:script" }, SCRIPT))).toBe("full");
        expect(create({ id: "spec:limit:last", raisedAt: last.raisedAt }).outcome).toBe("stored");
        expect(create({ id: "trilium:spec:built-in" }, BUILT_IN).outcome).toBe("new");
        expect(countOf("toast")).toBe(1);
        expect(logError).toHaveBeenCalledTimes(1);

        // The last 20 rows are free for the notices of Trilium itself.
        fill(1000);
        expect(create({ id: "trilium:spec:notice" }, BUILT_IN).outcome).toBe("new");
        fill(1020);
        expect(codeOf(() => create({ id: "trilium:spec:refused" }, BUILT_IN))).toBe("full");
        cls.init(() => service.dismissById("spec:fill:0"));
        expect(codeOf(() => create({ id: "trilium:spec:refused" }, BUILT_IN))).toBe("full");
        expect(store.getStoredNotifications()).toHaveLength(1022);
    });

    it("logs a queued built-in raise that meets the limit by its code", () => {
        const logError = vi.spyOn(getLog(), "error");
        for (let index = 0; index < 30; index++) {
            create({ id: `trilium:spec:${index}` }, BUILT_IN);
        }
        expect(create({ id: "trilium:spec:queued" }, BUILT_IN).outcome).toBe("queued");
        fill(990);

        vi.advanceTimersByTime(MINUTE);
        expect(getById("trilium:spec:queued")).toBeNull();
        expect(logError).toHaveBeenCalledWith("Notification task queued-raise failed: full.");
    });
});

describe("budgets", () => {
    it("counts 30 a minute per producer, 120 for those not built in, and 500 a day", () => {
        const budgets = new RaiseBudgets();
        const drawMany = (key: string, count: number, isBuiltIn = false, atMs = NOW) => {
            for (let index = 0; index < count; index++) {
                budgets.draw(key, key.split(":")[0], isBuiltIn, atMs);
            }
        };

        drawMany("client:a", 30);
        expect(budgets.check("client:a", false, NOW)).toBe("budget");
        expect(budgets.check("client:a", false, NOW + MINUTE)).toBeNull();
        drawMany("client:b", 30);
        drawMany("script:c", 30);
        drawMany("script:d", 29);
        expect(budgets.check("script:e", false, NOW)).toBeNull();
        drawMany("script:d", 1);
        expect(budgets.check("script:e", false, NOW)).toBe("budget");
        expect(budgets.check("trilium:x", true, NOW)).toBeNull();
        drawMany("trilium:x", 30, true);
        expect(budgets.check("trilium:x", true, NOW)).toBe("budget");
        expect(budgets.getWait("trilium:x", NOW + 10 * SECOND)).toBe(50 * SECOND);

        for (let minute = 1; minute < 17; minute++) {
            drawMany("script:c", 30, false, NOW + minute * MINUTE);
        }
        expect(budgets.check("script:c", false, NOW + 17 * MINUTE)).toBe("daily-budget");
        expect(budgets.getDailyBudgetReached(NOW + 17 * MINUTE)).toEqual([ "script" ]);
        expect(budgets.check("script:c", false, NOW + DAY + MINUTE)).toBeNull();
        expect(budgets.getWait("trilium:y", NOW)).toBe(0);

        // A draw forgets the producers whose draws have all left the day.
        budgets.draw("script:f", "script", false, NOW + DAY + 17 * MINUTE);
        expect([ ...getDayDraws(budgets).keys() ]).toEqual([ "script:f" ]);
    });

    it("gives the moment at which the first producer at its daily budget gets a raise back", () => {
        const budgets = new RaiseBudgets();
        expect(budgets.getDailyBudgetChangeMs(NOW)).toBeNull();
        // 500 raises of each of two producers, one a minute apart, the later one in reverse order.
        for (let index = 0; index < 500; index++) {
            budgets.draw("script:a", "script:a", false, NOW + index * SECOND);
            budgets.draw("client:b", "client", false, NOW + MINUTE + (499 - index) * SECOND);
        }
        budgets.draw("script:c", "script:c", false, NOW);
        const atMs = NOW + 600 * SECOND;
        expect(budgets.getDailyBudgetChangeMs(atMs)).toBe(NOW + DAY);
        expect(budgets.getDailyBudgetChangeMs(NOW + DAY)).toBe(NOW + MINUTE + DAY);
        expect(budgets.getDailyBudgetReached(NOW + DAY)).toEqual([ "client" ]);
        expect(budgets.getDailyBudgetChangeMs(NOW + MINUTE + DAY)).toBeNull();

        // The service gives both from its own budgets.
        const ofService = (service as unknown as { budgets: RaiseBudgets }).budgets;
        for (let index = 0; index < 500; index++) {
            ofService.draw("script:spec0script", "script:spec0script", false, NOW - index);
        }
        expect(service.getDailyBudgets()).toEqual({
            reached: [ "script:spec0script" ], nextChangeMs: NOW - 499 + DAY
        });
        expect(service.getDailyBudgets({ nowMs: NOW + DAY })).toEqual({
            reached: [], nextChangeMs: null
        });
    });

    it("drops a raise over the budget, with one log line and one toast a minute", () => {
        const logError = vi.spyOn(getLog(), "error");
        // The frontend scripts of a session draw from its budget, whichever note they name.
        const named = (index: number): NotificationProducer =>
            ({ kind: "client", sessionId: "session-a", scriptNoteId: `spec0front${index}` });
        for (let index = 0; index < 30; index++) {
            create({ id: `spec:budget:${index}` }, named(index));
        }

        expect(codeOf(() => create({ id: "spec:budget:over" }, named(30)))).toBe("budget");
        expect(codeOf(() => create({ id: "spec:budget:over2" }))).toBe("budget");
        expect(codeOf(() => update("spec:budget:0", { title: "x" }))).toBe("budget");
        expect(countOf("toast")).toBe(1);
        expect(logError).toHaveBeenCalledExactlyOnceWith(
            "Dropped notifications of client over its budget. Code: budget.");
        expect(create({ id: "spec:other-session" }, { kind: "client", sessionId: "b" }).outcome)
            .toBe("new");

        // Without sessions, as in standalone, the frontend scripts share one budget.
        const solo = (index: number): NotificationProducer =>
            ({ kind: "client", scriptNoteId: `spec0solo${index}` });
        for (let index = 0; index < 30; index++) {
            create({ id: `spec:solo:${index}` }, solo(index));
        }
        expect(codeOf(() => create({ id: "spec:solo:over" }, solo(30)))).toBe("budget");

        vi.advanceTimersByTime(MINUTE);
        expect(create({ id: "spec:budget:later" }).outcome).toBe("new");
    });

    it("queues a built-in raise over its budget, and writes it once the budget allows", () => {
        for (let index = 0; index < 30; index++) {
            create({ id: `trilium:spec:${index}` }, BUILT_IN);
        }
        expect(create({ id: "trilium:spec:queued-1" }, BUILT_IN).outcome).toBe("queued");
        expect(create({ id: "trilium:spec:queued-2" }, BUILT_IN).outcome).toBe("queued");
        expect(getById("trilium:spec:queued-1")).toBeNull();

        vi.advanceTimersByTime(MINUTE);
        const first = getById("trilium:spec:queued-1");
        const second = getById("trilium:spec:queued-2");
        expect(first && second && first.raisedAt <= second.raisedAt).toBe(true);
    });

    it("refuses a built-in raise over its budget without queuing it, when asked to", () => {
        const refuse: CreateOptions = { whenOverBudget: "refuse" };
        for (let index = 0; index < 30; index++) {
            create({ id: `trilium:spec:${index}` }, BUILT_IN);
        }
        expect(cls.init(() => service.create(
            { id: "trilium:spec:refused", title: "Title" }, BUILT_IN, refuse)))
            .toEqual({ outcome: "overBudget", notification: null });
        expect(create({ id: "trilium:spec:queued" }, BUILT_IN).outcome).toBe("queued");

        // A producer that is not built in is refused as before.
        for (let index = 0; index < 30; index++) {
            create({ id: `spec:script:${index}` }, SCRIPT);
        }
        expect(codeOf(() => cls.init(() => service.create(
            { id: "spec:script:over", title: "Title" }, SCRIPT, refuse)))).toBe("budget");

        vi.advanceTimersByTime(MINUTE);
        expect(getById("trilium:spec:refused")).toBeNull();
        expect(getById("trilium:spec:queued")).not.toBeNull();
    });

    it("says which budget a raise would exceed, without drawing from it", () => {
        for (let index = 0; index < 29; index++) {
            create({ id: `trilium:spec:${index}` }, BUILT_IN);
        }
        expect(service.checkBudget(BUILT_IN)).toBeNull();
        expect(service.checkBudget(BUILT_IN, { nowMs: Date.now() })).toBeNull();
        expect(create({ id: "trilium:spec:29" }, BUILT_IN).outcome).toBe("new");
        expect(service.checkBudget(BUILT_IN)).toBe("budget");
        expect(service.checkBudget(BUILT_IN, { nowMs: Date.now() + MINUTE })).toBeNull();
        expect(service.checkBudget(SCRIPT)).toBeNull();
    });

    it("counts the raises left in the minute budget, and the wait for more of them", () => {
        const startMs = Date.now();
        expect(service.getBudgetLeft(BUILT_IN, startMs)).toBe(30);
        expect(service.getBudgetWait(BUILT_IN, startMs, 2)).toBe(0);
        create({ id: "trilium:spec:first" }, BUILT_IN);
        vi.advanceTimersByTime(10 * SECOND);
        for (let index = 0; index < 28; index++) {
            create({ id: `trilium:spec:${index}` }, BUILT_IN);
        }
        const nowMs = Date.now();
        expect(service.getBudgetLeft(BUILT_IN, nowMs)).toBe(1);
        expect(service.getBudgetWait(BUILT_IN, nowMs, 1)).toBe(0);
        // Two are left once the first raise is a minute old, three once the second is.
        expect(service.getBudgetWait(BUILT_IN, nowMs, 2)).toBe(50 * SECOND);
        expect(service.getBudgetLeft(BUILT_IN, nowMs + 50 * SECOND)).toBe(2);
        expect(service.getBudgetWait(BUILT_IN, nowMs, 3)).toBe(MINUTE);

        create({ id: "trilium:spec:last" }, BUILT_IN);
        expect(service.getBudgetLeft(BUILT_IN, nowMs)).toBe(0);
        expect(service.getBudgetWait(BUILT_IN, nowMs, 1)).toBe(50 * SECOND);
        expect(service.getBudgetLeft(BUILT_IN, nowMs + MINUTE)).toBe(30);

        // A raise from before the clock was set back counts, and comes first in the list.
        const budgets = new RaiseBudgets();
        for (const atMs of [ NOW + DAY, NOW, ...Array(28).fill(NOW + 30 * SECOND) ]) {
            budgets.draw("trilium:x", "trilium:x", true, atMs);
        }
        expect(budgets.getLeft("trilium:x", NOW + MINUTE)).toBe(1);
        expect(budgets.getWait("trilium:x", NOW + MINUTE, 2)).toBe(30 * SECOND);
    });

    it("writes the queued raises in their order, each once its producer's budget allows", () => {
        const other: NotificationProducer = { kind: "built-in", name: "trilium:other" };
        for (let index = 0; index < 30; index++) {
            create({ id: `trilium:spec:${index}` }, BUILT_IN);
        }
        expect(create({ id: "trilium:spec:queued" }, BUILT_IN).outcome).toBe("queued");
        vi.advanceTimersByTime(30 * SECOND);
        for (let index = 0; index < 30; index++) {
            create({ id: `trilium:other:${index}` }, other);
        }
        expect(create({ id: "trilium:other:queued" }, other).outcome).toBe("queued");

        vi.advanceTimersByTime(30 * SECOND);
        expect(getById("trilium:spec:queued")).not.toBeNull();
        expect(getById("trilium:other:queued")).toBeNull();
        vi.advanceTimersByTime(30 * SECOND);
        expect(getById("trilium:other:queued")).not.toBeNull();
    });
});

describe("alerts", () => {
    it("alerts once for a fresh pending raise of level medium or high, after its write", () => {
        const notification = createStored({ id: "spec:alert", attentionLevel: "high" });
        expect(alerts()).toEqual([]);
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ notification.notificationId ]);

        create({ id: "spec:alert", raisedAt: notification.raisedAt });
        create({ id: "spec:alert:low", attentionLevel: "low" });
        create({ id: "spec:alert:old", raisedAt: formatUtcDateTime(NOW - 11 * MINUTE) });
        const read = createStored({ id: "spec:alert:read" });
        cls.init(() => service.setState([ read ], "read"));
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ notification.notificationId ]);
    });

    it("alerts for a synced generation once the instance has settled, if still pending", () => {
        service.start();
        const row = rowOf("spec:synced", NOW);
        syncIn("notifications", row.notificationId, row);
        vi.advanceTimersByTime(9 * SECOND);
        expect(alerts()).toEqual([]);
        vi.advanceTimersByTime(2 * SECOND);
        expect(alerts()).toEqual([ row.notificationId ]);

        syncIn("notifications", row.notificationId,
            { ...row, utcDateModified: formatUtcDateTime(Date.now()) });
        vi.advanceTimersByTime(MINUTE);
        expect(alerts()).toEqual([ row.notificationId ]);
    });

    it("sends no alert between the two requests of a push, the row first and its mark next", () => {
        service.start();
        const row = rowOf("spec:split", NOW);
        syncIn("notifications", row.notificationId, row);
        vi.advanceTimersByTime(5 * SECOND);
        syncInMark(row.notificationId, "read");
        vi.advanceTimersByTime(MINUTE);
        expect(alerts()).toEqual([]);
    });

    it("waits for a settled instance two minutes at most", () => {
        service.start();
        const row = rowOf("spec:busy", NOW);
        syncIn("notifications", row.notificationId, row);
        for (let step = 0; step < 23; step++) {
            vi.advanceTimersByTime(5 * SECOND);
            const other = rowOf(`spec:busy:${step}`, NOW - HOUR, { attentionLevel: "low" });
            syncIn("notifications", other.notificationId, other);
        }
        expect(alerts()).toEqual([]);
        vi.advanceTimersByTime(6 * SECOND);
        expect(alerts()).toEqual([ row.notificationId ]);
    });
});

describe("the gate of a producer", () => {
    it("holds the alerts of its generations until a release within ten minutes", () => {
        const held = new Set([ "trilium:spec:held", "trilium:spec:late" ]);
        const told: string[] = [];
        service.registerProducerGate("trilium:spec", {
            isHeld: ({ id }) => held.has(id),
            onAlerted: ({ notificationId }) => told.push(notificationId)
        });
        const first = createStored({ id: "trilium:spec:held", attentionLevel: "high" }, BUILT_IN);
        const late = createStored({ id: "trilium:spec:late", attentionLevel: "high" }, BUILT_IN);
        const free = createStored({ id: "trilium:spec:free", attentionLevel: "high" }, BUILT_IN);
        const other = createStored({ id: "spec:other", attentionLevel: "high" });
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ free.notificationId, other.notificationId ]);
        expect([ first, free, other ].map((view) => service.isHeld(entityOf(view))))
            .toEqual([ true, false, false ]);

        held.clear();
        vi.advanceTimersByTime(9 * MINUTE);
        service.releaseHeld([ first.notificationId ]);
        expect(releases).toBe(1);
        vi.advanceTimersByTime(0);
        // An alerted generation is not alerted again, and one past ten minutes not at all.
        service.releaseHeld([ first.notificationId ]);
        vi.advanceTimersByTime(2 * MINUTE);
        service.releaseHeld([ late.notificationId ]);
        vi.advanceTimersByTime(0);
        expect(alerts())
            .toEqual([ free.notificationId, other.notificationId, first.notificationId ]);
        expect(told).toEqual([ free.notificationId, first.notificationId ]);
    });

    it("alerts nothing that its producer announced, and tells it of alerts that clients got",
        () => {
            const told: string[] = [];
            service.registerProducerGate("trilium:spec", {
                isHeld: () => false,
                isAnnounced: ({ id }) => id === "trilium:spec:announced",
                onAlerted: ({ notificationId }) => told.push(notificationId)
            });
            createStored({ id: "trilium:spec:announced", attentionLevel: "high" }, BUILT_IN);
            clients = 0;
            const unseen = createStored(
                { id: "trilium:spec:unseen", attentionLevel: "high" }, BUILT_IN);
            vi.advanceTimersByTime(0);
            clients = 1;
            const seen = createStored(
                { id: "trilium:spec:seen", attentionLevel: "high" }, BUILT_IN);
            vi.advanceTimersByTime(0);

            expect(alerts()).toEqual([ unseen.notificationId, seen.notificationId ]);
            expect(told).toEqual([ seen.notificationId ]);
        });

    it("keeps its gate across a stop, and needs neither isAnnounced nor onAlerted", () => {
        service.registerProducerGate("trilium:spec", { isHeld: ({ id }) => id.endsWith(":held") });
        service.start();
        service.stop();
        const held = createStored({ id: "trilium:spec:held", attentionLevel: "high" }, BUILT_IN);
        const free = createStored({ id: "trilium:spec:free", attentionLevel: "high" }, BUILT_IN);
        vi.advanceTimersByTime(0);

        expect(alerts()).toEqual([ free.notificationId ]);
        expect(service.isHeld(entityOf(held))).toBe(true);
    });

    it("queues the alert of a release also without a forwarder to wake", () => {
        const bare = new NotificationService({
            store,
            transport: { send: (message) => sent.push(message) },
            settings: { isCategoryOff: () => false },
            getLastSyncedBatchTime
        });
        let isHolding = true;
        bare.registerProducerGate("trilium:spec", { isHeld: () => isHolding });
        const { notification } = cls.init(() => bare.create(
            { id: "trilium:spec:bare", title: "Title", attentionLevel: "high" }, BUILT_IN));
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([]);

        isHolding = false;
        bare.releaseHeld([ notification?.notificationId ?? "" ]);
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ notification?.notificationId ]);
        bare.stop();
    });

    it("logs a gate that fails as it is told of an alert, by its code", () => {
        const logError = vi.spyOn(getLog(), "error");
        service.registerProducerGate("trilium:spec", {
            isHeld: () => false,
            onAlerted: () => {
                throw new TypeError("Recognizable failure");
            }
        });
        const notification = createStored(
            { id: "trilium:spec:failing", attentionLevel: "high" }, BUILT_IN);
        vi.advanceTimersByTime(0);

        expect(alerts()).toEqual([ notification.notificationId ]);
        expect(logError).toHaveBeenCalledWith("Notification task alert failed: internal.");
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Recognizable");
    });
});

describe("alerts offered to the core channels of the backend", () => {
    it("go to the clients with what the channels claimed, and as today without a claim", () => {
        const today = createStored({ id: "spec:alert:today" });
        vi.advanceTimersByTime(0);
        expect(service.hasAlertPresenter()).toBe(false);
        let claim: AlertPresentation | null = null;
        const offered: NotificationAlert[] = [];
        makeAlertHost().present("spec:device", 100, (alert, offer) => {
            offered.push(alert);
            if (claim) {
                offer.claim(claim);
            }
        });
        expect(service.hasAlertPresenter()).toBe(true);
        const declined = createStored({ id: "spec:alert:declined" });
        vi.advanceTimersByTime(0);
        claim = { isSounded: true };
        const sounded = createStored({ id: "spec:alert:sounded" });
        vi.advanceTimersByTime(0);
        claim = { isShown: true };
        const shown = createStored({ id: "spec:alert:shown", attentionLevel: "high" });
        vi.advanceTimersByTime(0);

        expect(alertMessages()).toEqual([
            { type: "notification-alert", notificationId: today.notificationId },
            { type: "notification-alert", notificationId: declined.notificationId },
            { type: "notification-alert", notificationId: sounded.notificationId,
                claimed: { isShown: false, isSounded: true } },
            { type: "notification-alert", notificationId: shown.notificationId,
                claimed: { isShown: true, isSounded: false } }
        ]);
        expect(offered.map(({ key }) => key)).toEqual([ declined, sounded, shown ]
            .map(({ notificationId }) => notificationId));
        expect(offered[0]).toMatchObject({
            kind: "notification", isSilent: false, isSoundOn: true,
            notification: { id: "spec:alert:declined", state: "pending" }
        });
    });

    it("give the channels the public text alone, also in a protected session", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const offered: NotificationAlert[] = [];
        makeAlertHost().present("spec:device", 100, (alert) => {
            offered.push(alert);
        });
        const stored = createStored({
            id: "spec:alert:private", title: undefined, protectedTitle: "specPrivateTitle",
            protectedDescription: "specPrivateDescription"
        });
        vi.advanceTimersByTime(0);

        expect(getById("spec:alert:private")).toMatchObject({ protectedTitle: "specPrivateTitle" });
        expect(offered).toEqual([ expect.objectContaining({ key: stored.notificationId }) ]);
        expect(JSON.stringify(offered)).not.toContain("specPrivate");
    });

    it("read the generation before each turn, and end the offer once it is read, dismissed or "
        + "replaced", () => {
        const turns: string[] = [];
        const changed = new Set<string>();
        const host = makeAlertHost();
        host.present("spec:changer", 10, (alert) => {
            turns.push(`changer ${alert.key}`);
            if (alert.kind !== "notification" || changed.has(alert.notification.id)) {
                return;
            }
            const { id } = alert.notification;
            changed.add(id);
            if (id === "spec:alert:read") {
                cls.init(() => service.setState([ alert.notification ], "read"));
            } else if (id === "spec:alert:dismissed") {
                cls.init(() => service.dismiss([ alert.notification ], "user"));
            } else {
                create({ id, raisedAt: formatUtcDateTime(NOW + SECOND) });
            }
        });
        host.present("spec:after", 0, (alert) => {
            turns.push(`after ${alert.key}`);
        });
        const read = createStored({ id: "spec:alert:read" });
        const dismissed = createStored({ id: "spec:alert:dismissed" });
        const replaced = createStored({ id: "spec:alert:replaced" });
        vi.advanceTimersByTime(0);
        // The newer generation alerts by itself, at the next flush.
        vi.advanceTimersByTime(1);

        const newer = getNotificationId("spec:alert:replaced", NOW + SECOND);
        expect(turns).toEqual([
            ...[ read, dismissed, replaced ]
                .map(({ notificationId }) => `changer ${notificationId}`),
            `changer ${newer}`, `after ${newer}`
        ]);
    });

    it("keep the gate's record pending during a claim to show, and send the alert again after "
        + "its release", () => {
        const told: string[] = [];
        service.registerProducerGate("trilium:spec", {
            isHeld: () => false,
            onAlerted: ({ id }) => told.push(`alerted ${id}`),
            onAlertPending: ({ id }) => told.push(`pending ${id}`),
            onAlertDropped: ({ id }) => told.push(`dropped ${id}`)
        });
        const port = makeAlertHost().present("spec:device", 100, (_alert, offer) => {
            offer.claim({ isShown: true });
        });
        // A claim keeps the record pending also while no client is connected.
        clients = 0;
        const confirmed = createStored(
            { id: "trilium:spec:confirmed", attentionLevel: "high" }, BUILT_IN);
        vi.advanceTimersByTime(0);
        expect(told).toEqual([ "pending trilium:spec:confirmed" ]);
        expect(port.confirmAlert(confirmed.notificationId)).toBe(true);

        clients = 1;
        const released = createStored(
            { id: "trilium:spec:released", attentionLevel: "high" }, BUILT_IN);
        vi.advanceTimersByTime(0);
        expect(port.releaseAlert(released.notificationId)).toBe(true);
        const expired = createStored({ id: "trilium:spec:expired", attentionLevel: "high" },
            BUILT_IN);
        vi.advanceTimersByTime(10 * SECOND);

        expect(told).toEqual([
            "pending trilium:spec:confirmed", "alerted trilium:spec:confirmed",
            "pending trilium:spec:released", "dropped trilium:spec:released",
            "pending trilium:spec:expired", "dropped trilium:spec:expired"
        ]);
        const claimed = { isShown: true, isSounded: false };
        const again = { claimed: { isSounded: true }, isReoffer: true };
        expect(alertMessages()).toEqual([
            { type: "notification-alert", notificationId: confirmed.notificationId, claimed },
            { type: "notification-alert", notificationId: released.notificationId, claimed },
            { type: "notification-alert", notificationId: released.notificationId, ...again },
            { type: "notification-alert", notificationId: expired.notificationId, claimed },
            { type: "notification-alert", notificationId: expired.notificationId, ...again }
        ]);
    });

    it("go out without a claim when the offer or a channel fails, logged by a code", () => {
        const logError = vi.spyOn(getLog(), "error");
        service.setAlertHost({
            offerAlert: () => {
                throw new TypeError("Recognizable failure");
            },
            hasAlertPresenter: () => true
        });
        const failed = createStored({ id: "spec:alert:failed" });
        vi.advanceTimersByTime(0);
        makeAlertHost().present("spec:thrower", 100, () => {
            throw new TypeError("Recognizable failure");
        });
        const thrown = createStored({ id: "spec:alert:thrown" });
        vi.advanceTimersByTime(0);

        expect(alertMessages()).toEqual([
            { type: "notification-alert", notificationId: failed.notificationId },
            { type: "notification-alert", notificationId: thrown.notificationId }
        ]);
        expect(logError.mock.calls).toEqual([
            [ "Notification task alert-offer failed: internal." ],
            [ "The core notification channel spec:thrower failed to present an alert: internal." ]
        ]);
    });
});

describe("sensitive notifications", () => {
    it("keeps the text of a sensitive raise private: moved in a session, else dropped", () => {
        const dropped = createStored(
            { id: "spec:sens:closed", description: "Real", sensitive: true });
        expect(dropped).toMatchObject({ sensitive: true });
        expect(dropped.title).toBeUndefined();
        expect(dropped.description).toBeUndefined();
        expect(store.hasMark(dropped.notificationId, "sensitive")).toBe(true);
        expect(store.getPrivateText(dropped.notificationId)).toBeNull();

        protectedSessionService.setDataKey(DATA_KEY);
        const moved = createStored({ id: "spec:sens:open", description: "Real", sensitive: true,
            progressLabel: "Label", actions: [ { id: "a", caption: "Caption" } ] });
        expect(moved).toMatchObject({
            sensitive: true, protectedTitle: "Title", protectedDescription: "Real",
            actions: [ { id: "a", caption: "" } ]
        });
        expect(moved.title).toBeUndefined();
        expect(moved.progressLabel).toBeUndefined();
        expect(storedRow(moved.notificationId)?.isSensitive).toBe(1);
        expect(storedRow(moved.notificationId)?.content).not.toContain("Real");

        protectedSessionService.resetDataKey();
        expect(getById("spec:sens:open")?.protectedTitle).toBeUndefined();
    });

    it("stores the root text that comes with private text as public text", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const notification = createStored({ id: "spec:sens:explicit", title: "A reminder is due",
            protectedTitle: "Call the bank", protectedDescription: "At noon" });
        expect(notification).toMatchObject({
            sensitive: true, title: "A reminder is due", protectedTitle: "Call the bank",
            protectedDescription: "At noon"
        });
        expect(storedRow(notification.notificationId)?.content).not.toContain("bank");
    });

    it("clears only the private text with the empty root text of a patch", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        createStored({ id: "spec:sens:clear", title: "A reminder is due",
            description: "Open the app", protectedTitle: "Call the bank",
            protectedDescription: "At noon" });

        const { title, description, protectedTitle, protectedDescription } =
            update("spec:sens:clear", { title: "", description: "" });
        expect({ title, description, protectedTitle, protectedDescription }).toEqual({
            title: "A reminder is due", description: "Open the app",
            protectedTitle: undefined, protectedDescription: undefined
        });
    });

    it("takes a notification about a protected note, or one it lacks, as sensitive", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const note = createNote("Secret note", true);
        protectedSessionService.resetDataKey();

        const aboutProtected = createStored({ id: "spec:sens:note", noteId: note.noteId,
            title: "About the secret" });
        expect(aboutProtected.sensitive).toBe(true);
        expect(aboutProtected.title).toBeUndefined();
        const aboutMissing = createStored({ id: "spec:sens:missing", link: "#root/missing0note" });
        expect(aboutMissing.sensitive).toBe(true);
        expect(createStored({ id: "spec:sens:plain", link: "#root" }).sensitive).toBeUndefined();
    });

    it("adds the private text to a stored generation that has none that opens", () => {
        const input = { id: "spec:sens:late", raisedAt: AT, sensitive: true, title: "Real title" };
        create(input);
        const notificationId = getNotificationId("spec:sens:late", NOW);
        expect(store.getPrivateText(notificationId)).toBeNull();

        protectedSessionService.setDataKey(DATA_KEY);
        expect(create(input).notification?.protectedTitle).toBe("Real title");
        expect(create({ ...input, title: "Other title" }).notification?.protectedTitle)
            .toBe("Real title");

        // A field sealed under another key counts as absent and is written again.
        cls.init(() => store.writePrivateText(notificationId, sealPrivateText({
            encryptionKey: deriveKey(OTHER_DATA_KEY, NOTIFICATION_KEY_LABEL),
            macKey: deriveKey(OTHER_DATA_KEY, NOTIFICATION_MAC_LABEL)
        }, notificationId, { title: "Planted" })));
        expect(getById("spec:sens:late")?.protectedTitle).toBeUndefined();
        expect(create({ ...input, title: "Raised again" }).notification?.protectedTitle)
            .toBe("Raised again");
    });

    it("makes a plain notification sensitive through a patch, never plain again", () => {
        createStored({ id: "spec:sens:patch", description: "Plain description" });
        protectedSessionService.setDataKey(DATA_KEY);

        const patched = update("spec:sens:patch", { sensitive: true });
        expect(patched).toMatchObject({
            sensitive: true, protectedTitle: "Title", protectedDescription: "Plain description"
        });
        expect(patched.title).toBeUndefined();

        expect(update("spec:sens:patch", { title: "New private title", sensitive: false }))
            .toMatchObject({ sensitive: true, protectedTitle: "New private title" });
        expect(update("spec:sens:patch", { protectedDescription: "" }).protectedDescription)
            .toBeUndefined();

        protectedSessionService.resetDataKey();
        const withoutSession = update("spec:sens:patch", { protectedTitle: "Not stored" });
        expect(withoutSession.protectedTitle).toBeUndefined();
        protectedSessionService.setDataKey(DATA_KEY);
        expect(getById("spec:sens:patch")?.protectedTitle).toBe("New private title");
    });

    it("moves the text of a note's notifications to their private text at protection", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const note = createNote("Plain note");
        const notification = createStored({ id: "spec:sens:protect", noteId: note.noteId,
            title: "About the plain note", description: "Details" });
        expect(notification.sensitive).toBeUndefined();

        protect(note);
        expect(getById("spec:sens:protect")).toMatchObject({
            sensitive: true, protectedTitle: "About the plain note", protectedDescription: "Details"
        });
        expect(storedRow(notification.notificationId)?.content).not.toContain("Details");
        expect(store.hasMark(notification.notificationId, "sensitive")).toBe(true);
    });

    it("leaves a sensitive one at protection, and drops the text without a session", () => {
        const note = createNote("Note to protect");
        const untitled = createStored(
            { id: "spec:about:untitled", noteId: note.noteId, title: "" });
        const unparsed = storeRow("spec:about:unparsed", NOW,
            { noteId: note.noteId, content: "{" });
        protectedSessionService.setDataKey(DATA_KEY);
        const sealed = createStored({ id: "spec:about:sealed", noteId: note.noteId,
            protectedTitle: "Sealed" });
        const sealedBefore = [
            storedRow(sealed.notificationId), store.getPrivateText(sealed.notificationId)?.content
        ];

        cls.init(() => service.protectNotificationsAbout(note.noteId));
        expect([
            storedRow(sealed.notificationId), store.getPrivateText(sealed.notificationId)?.content
        ]).toEqual(sealedBefore);
        const empty = { isSensitive: 1, content: JSON.stringify({ v: 1 }) };
        expect(storedRow(untitled.notificationId)).toEqual(empty);
        expect(store.getPrivateText(untitled.notificationId)).toBeNull();
        expect(storedRow(unparsed.notificationId)).toEqual(empty);

        protectedSessionService.resetDataKey();
        const other = createNote("Other note");
        const closed = createStored({ id: "spec:about:closed", noteId: other.noteId,
            title: "Dropped" });
        cls.init(() => service.protectNotificationsAbout(other.noteId));
        expect(storedRow(closed.notificationId)).toEqual(empty);
        expect(store.getPrivateText(closed.notificationId)).toBeNull();
        expect(store.hasMark(closed.notificationId, "sensitive")).toBe(true);
    });

    it("refuses a private text over 8 KiB before anything is written", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        createStored({ id: "spec:sens:size", protectedDescription: "d".repeat(4000) });
        expect(codeOf(() => update("spec:sens:size", { protectedTitle: "t".repeat(5000) })))
            .toBe("too-large");
        expect(getById("spec:sens:size")?.protectedTitle).toBeUndefined();
    });
});

describe("versions that meet the fact that they are sensitive", () => {
    it("drops the text of a synced plain version where the mark or the protection is held", () => {
        service.start();
        protectedSessionService.setDataKey(DATA_KEY);
        const note = createNote("Secret note", true);

        const aboutNote = rowOf("spec:arrive:note", NOW, { noteId: note.noteId });
        syncIn("notifications", aboutNote.notificationId, aboutNote);
        expect(storedRow(aboutNote.notificationId)).toMatchObject({ isSensitive: 1 });
        expect(store.getPrivateText(aboutNote.notificationId)).toBeNull();

        const marked = rowOf("spec:arrive:mark", NOW);
        syncInMark(marked.notificationId, "sensitive");
        syncIn("notifications", marked.notificationId, marked);
        expect(storedRow(marked.notificationId)?.content).not.toContain("Stored title");

        const flagged = rowOf("spec:arrive:flag", NOW, { isSensitive: 1 });
        syncIn("notifications", flagged.notificationId, flagged);
        expect(store.hasMark(flagged.notificationId, "sensitive")).toBe(true);
        expect(storedRow(flagged.notificationId)?.content).toContain("Stored title");

        const later = storeRow("spec:arrive:later-mark", NOW);
        syncInMark(later.notificationId, "sensitive");
        expect(storedRow(later.notificationId)?.content).not.toContain("Stored title");
    });

    it.each([
        [ "row", "mark", "protection" ], [ "row", "protection", "mark" ],
        [ "mark", "row", "protection" ], [ "mark", "protection", "row" ],
        [ "protection", "row", "mark" ], [ "protection", "mark", "row" ]
    ] as const)("ends flagged and without text when the %s, %s and %s arrive in that order",
        (...order) => {
            service.start();
            const note = createNote("Note protected elsewhere");
            const noteRow = getSql().getRow<Record<string, unknown>>(
                "SELECT * FROM notes WHERE noteId = ?", [ note.noteId ]);
            const id = `spec:order:${order.join("-")}`;
            const row = rowOf(id, NOW, {
                noteId: note.noteId, content: JSON.stringify({ v: 1, title: "Order title" })
            });
            const arrive = {
                row: () => syncIn("notifications", row.notificationId, row),
                mark: () => syncInMark(row.notificationId, "sensitive"),
                protection: () => syncIn("notes", note.noteId, {
                    ...noteRow, isProtected: 1, utcDateModified: formatUtcDateTime(NOW + SECOND)
                })
            };

            for (const [ index, step ] of order.entries()) {
                arrive[step]();
                const isFactHeld = order.slice(0, index + 1).some((each) => each !== "row");
                const shown = getById(id);
                if (shown && isFactHeld) {
                    expect(shown.title, step).toBeUndefined();
                }
            }
            expect(storedRow(row.notificationId)).toMatchObject({ isSensitive: 1 });
            expect(storedRow(row.notificationId)?.content).not.toContain("Order title");
            expect(store.hasMark(row.notificationId, "sensitive")).toBe(true);
        });

    it("logs a synced row whose content does not parse by its key, without its text", () => {
        service.start();
        const logError = vi.spyOn(getLog(), "error");
        const row = rowOf("spec:unparsed", NOW, { content: "{\"v\":1,\"title\":\"Unparsed title" });
        syncIn("notifications", row.notificationId, row);

        expect(store.getNotification(row.notificationId)).toBeNull();
        expect(logError).toHaveBeenCalledWith(expect.stringContaining("invalid-content"));
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Unparsed title");
    });

    it("drops the text of the notifications of a note whose protection sync brings", () => {
        service.start();
        const note = createNote("Note protected elsewhere");
        const notification = storeRow("spec:arrive:protection", NOW, { noteId: note.noteId });
        const noteRow = getSql().getRow<Record<string, unknown>>(
            "SELECT * FROM notes WHERE noteId = ?", [ note.noteId ]);
        syncIn("notes", note.noteId, {
            ...noteRow, isProtected: 1, utcDateModified: formatUtcDateTime(NOW + SECOND)
        });
        expect(storedRow(notification.notificationId)).toMatchObject({ isSensitive: 1 });
        expect(store.hasMark(notification.notificationId, "sensitive")).toBe(true);
    });

    it("shows nothing of a plain version beside the mark when the rewrite fails", () => {
        service = makeService({
            rewrite: () => {
                throw new NotificationError("internal");
            }
        });
        service.start();
        const logError = vi.spyOn(getLog(), "error");
        const row = rowOf("spec:arrive:failed", NOW,
            { content: JSON.stringify({ v: 1, title: "Recognizable title" }) });
        syncInMark(row.notificationId, "sensitive");
        syncIn("notifications", row.notificationId, row);

        expect(storedRow(row.notificationId)?.content).toContain("Recognizable title");
        const shown = getById("spec:arrive:failed");
        expect(shown?.sensitive).toBe(true);
        expect(shown?.title).toBeUndefined();
        expect(JSON.stringify(service.getPage())).not.toContain("Recognizable title");
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Recognizable title");
        expect(logError).toHaveBeenCalledWith(expect.stringContaining(": internal."));
    });

    it("rewrites what was left at housekeeping, and erases notifications of deleted notes", () => {
        service.start();
        const plain = storeRow("spec:house:plain", NOW);
        cls.init(() => store.writeMark(plain.notificationId, "sensitive"));
        const flagged = storeRow("spec:house:flagged", NOW, { isSensitive: true });
        const unparsed = storeRow("spec:house:unparsed", NOW, { content: "{" });
        cls.init(() => store.writeMark(unparsed.notificationId, "sensitive"));
        cls.init(() => service.runHousekeeping());
        expect(storedRow(plain.notificationId)).toMatchObject({ isSensitive: 1 });
        expect(store.hasMark(flagged.notificationId, "sensitive")).toBe(true);
        expect(storedRow(unparsed.notificationId))
            .toEqual({ isSensitive: 1, content: JSON.stringify({ v: 1 }) });

        const note = createNote("Note to delete");
        const about = createStored({ id: "spec:house:deleted", noteId: note.noteId });
        cls.init(() => note.deleteNote());
        expect(store.isErased(about.notificationId)).toBe(true);
    });
});

describe("rows dated ahead", () => {
    it("acts when a generation dated ahead comes within the hour, and not before", () => {
        storeRow("spec:ahead", NOW + 2 * DAY, { attentionLevel: "high" });
        const { counted, counter } = makeCountingService();
        service = counted;
        service.start();

        vi.advanceTimersByTime(2 * DAY - HOUR - SECOND);
        expect(countOf("notifications-due")).toBe(0);
        expect(getById("spec:ahead")).toBeNull();
        expect(counter.armings).toBeLessThanOrEqual(3);

        vi.advanceTimersByTime(SECOND);
        expect(countOf("notifications-due")).toBe(1);
        expect(getById("spec:ahead")?.raisedAt).toBe(formatUtcDateTime(NOW + 2 * DAY));
        vi.advanceTimersByTime(SECOND);
        expect(alerts()).toEqual([ getNotificationId("spec:ahead", NOW + 2 * DAY) ]);
    });

    it("erases what an erasure dated ahead covers once its time has come", () => {
        const shown = createStored({ id: "spec:covered", raisedAt: formatUtcDateTime(NOW - HOUR) });
        const ahead = storeRow("spec:covered", NOW + DAY);
        cls.init(() => store.eraseNotifications([ ahead.notificationId ]));
        service.start();
        expect(getById("spec:covered")?.notificationId).toBe(shown.notificationId);

        vi.advanceTimersByTime(DAY - HOUR);
        expect(countOf("notifications-due")).toBe(1);
        expect(getById("spec:covered")).toBeNull();
        expect(store.isErased(shown.notificationId)).toBe(true);
    });

    it("wakes once a day for a row a month ahead, and handles rows a second apart together", () => {
        storeRow("spec:month", NOW + 30 * DAY);
        cls.init(() => getSql().transactional(() => {
            for (let index = 0; index < 100; index++) {
                storeRow(`spec:second:${index}`, NOW + DAY + index * SECOND);
            }
        }));
        const { counted, counter } = makeCountingService();
        service = counted;
        service.start();

        vi.advanceTimersByTime(DAY - HOUR + 3 * MINUTE);
        expect(countOf("notifications-due")).toBeGreaterThanOrEqual(1);
        expect(countOf("notifications-due")).toBeLessThanOrEqual(3);
        expect(service.getPage().counts?.total).toBe(100);

        sent = [];
        vi.advanceTimersByTime(28 * DAY);
        expect(countOf("notifications-due")).toBe(0);
        expect(counter.armings).toBeLessThan(40);
        vi.advanceTimersByTime(DAY);
        expect(countOf("notifications-due")).toBe(1);
    });

    it("arms its one timer again for a row that sync brings ahead of the armed one", () => {
        storeRow("spec:ahead:far", NOW + 2 * DAY);
        service.start();
        const timerCount = vi.getTimerCount();
        const near = rowOf("spec:ahead:near", NOW + 3 * HOUR);
        syncIn("notifications", near.notificationId, near);
        vi.advanceTimersByTime(11 * SECOND);
        expect(vi.getTimerCount()).toBe(timerCount);

        vi.advanceTimersByTime(2 * HOUR - 11 * SECOND);
        expect(countOf("notifications-due")).toBe(1);
        expect(getById("spec:ahead:near")?.notificationId).toBe(near.notificationId);
    });
});

describe("start and housekeeping", () => {
    it("starts once, with housekeeping at once and every hour", () => {
        const runHousekeeping = vi.fn(store.runHousekeeping);
        service = makeService({ runHousekeeping });
        service.start();
        service.start();
        expect(runHousekeeping).toHaveBeenCalledOnce();
        vi.advanceTimersByTime(HOUR);
        expect(runHousekeeping).toHaveBeenCalledTimes(2);
    });

    it("runs housekeeping once sync settles after it deleted a note, and not for others", () => {
        const runHousekeeping = vi.fn(store.runHousekeeping);
        service = makeService({ runHousekeeping });
        service.start();
        const note = createNote("Deleted elsewhere");
        const about = createStored({ id: "spec:settle:about", noteId: note.noteId });
        const { attributeId } = cls.init(() => note.addLabel("specLabel"));
        const attributeRow = getSql().getRow<Record<string, unknown>>(
            "SELECT * FROM attributes WHERE attributeId = ?", [ attributeId ]);
        const noteRow = getSql().getRow<Record<string, unknown>>(
            "SELECT * FROM notes WHERE noteId = ?", [ note.noteId ]);
        const later = formatUtcDateTime(NOW + SECOND);

        syncIn("attributes", attributeId,
            { ...attributeRow, isDeleted: 1, utcDateModified: later });
        vi.advanceTimersByTime(11 * SECOND);
        expect(runHousekeeping).toHaveBeenCalledOnce();

        syncIn("notes", note.noteId, { ...noteRow, isDeleted: 1, utcDateModified: later });
        expect(store.isErased(about.notificationId)).toBe(false);
        vi.advanceTimersByTime(11 * SECOND);
        expect(runHousekeeping).toHaveBeenCalledTimes(2);
        expect(store.isErased(about.notificationId)).toBe(true);
    });

    it("logs a timer task or a listener that fails unexpectedly as internal", () => {
        const fail = () => {
            throw new TypeError("Recognizable failure");
        };
        service = makeService({ runHousekeeping: fail, rewrite: fail });
        const logError = vi.spyOn(getLog(), "error");
        service.start();
        const row = rowOf("spec:failing", NOW);
        syncInMark(row.notificationId, "sensitive");
        syncIn("notifications", row.notificationId, row);

        expect(logError).toHaveBeenCalledWith("Notification task housekeeping failed: internal.");
        expect(logError).toHaveBeenCalledWith(
            `A notification listener failed for notifications "${row.notificationId}": internal.`);
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Recognizable");
    });
});

describe("what clients receive", () => {
    it("attaches a generation as the view gives it, a mark as its row, and a private text", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const notification = createStored({ id: "spec:client", protectedTitle: "Private" });
        const markId = getMarkId(notification.notificationId, "sensitive");

        expect(service.getClientEntity("notifications", notification.notificationId))
            .toEqual(notification);
        expect(service.getClientEntity("notification_marks", markId)).toMatchObject({
            markId, notificationId: notification.notificationId, kind: "sensitive"
        });
        expect(service.getClientEntity("notification_private_texts", notification.notificationId))
            .toEqual({
                notificationId: notification.notificationId, revision: notification.revision,
                protectedTitle: "Private"
            });

        protectedSessionService.resetDataKey();
        expect(service.getClientEntity("notification_private_texts", notification.notificationId))
            .toEqual({ notificationId: notification.notificationId,
                revision: notification.revision });
        expect(service.getClientEntity("notification_channel_records", "abcd")).toBeNull();
        expect(service.getClientEntity("notification_channel_records",
            notification.notificationId)).toBeNull();
        expect(service.getClientEntity("notification_marks",
            getMarkId(notification.notificationId, "read"))).toBeNull();
        const ahead = storeRow("spec:client:ahead", NOW + DAY);
        expect(service.getClientEntity("notifications", ahead.notificationId)).toBeNull();
    });
});

describe("the notices of the security records", () => {
    afterEach(() => {
        cls.init(() => optionService.setOption("startupRepairRecord", ""));
    });

    it("names what a start put back, and the record stays when the notice is erased", () => {
        cls.init(() => addDeviceRecordEntries("startupRepairRecord",
            [ "mfaMethod", "syncServerHost" ]));
        const notice = cls.init(() =>
            getNotificationService().getById("trilium:security:startup-repair"));
        expect(notice).toMatchObject({
            attentionLevel: "high", producer: "trilium:security", category: "security",
            link: "#root/_hidden/_options/_optionsPassword"
        });
        expect(notice?.description).toContain("mfaMethod, syncServerHost");

        cls.init(() => getNotificationService().dismissById("trilium:security:startup-repair"));
        expect(readDeviceRecord("startupRepairRecord").map(({ name }) => name))
            .toEqual([ "mfaMethod", "syncServerHost" ]);
    });

    it("names wrong codes at most once an hour", () => {
        const noticeOf = () => cls.init(() =>
            getNotificationService().getById("trilium:security:wrong-codes"));
        cls.init(() => raiseWrongCodeNotice(5));
        const first = noticeOf();
        expect(first?.description).toContain("5");

        vi.advanceTimersByTime(30 * MINUTE);
        cls.init(() => raiseWrongCodeNotice(6));
        expect(noticeOf()?.raisedAt).toBe(first?.raisedAt);
        cls.init(() => getNotificationService().dismissById("trilium:security:wrong-codes"));
        cls.init(() => raiseWrongCodeNotice(7));
        expect(noticeOf()).toBeNull();

        vi.advanceTimersByTime(30 * MINUTE);
        cls.init(() => raiseWrongCodeNotice(8));
        expect(noticeOf()?.description).toContain("8");
    });

    it("logs a notice that cannot be raised by its code", () => {
        const logError = vi.spyOn(getLog(), "error");
        vi.spyOn(getNotificationService(), "create")
            .mockImplementationOnce(() => {
                throw new NotificationError("full");
            })
            .mockImplementationOnce(() => {
                throw new TypeError("Recognizable failure");
            });
        cls.init(() => raiseWrongCodeNotice(5));
        cls.init(() => raiseStartupRepairNotice([ "mfaMethod" ]));

        expect(logError).toHaveBeenCalledWith(
            "Could not raise the notice trilium:security:wrong-codes: full.");
        expect(logError).toHaveBeenCalledWith(
            "Could not raise the notice trilium:security:startup-repair: internal.");
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Recognizable");
    });
});

describe("the producer of an ETAPI request", () => {
    function makeToken(name: unknown) {
        return cls.init(() =>
            new BEtapiToken({ name: name as string, tokenHash: "spec-hash" }).save());
    }

    it("stores the token as the producer, and counts the budget of each token", () => {
        expect(createStored({ id: "spec:etapi:a" }, ETAPI_A).producer).toBe("etapi:specTokenAaa");
        expect(createStored({ id: "spec:etapi:none" }, { kind: "etapi" }).producer)
            .toBe("etapi");
        expect(codeOf(() => create({ id: "trilium:spec:etapi" }, ETAPI_A)))
            .toBe("reserved-name");

        for (let index = 1; index < 30; index++) {
            create({ id: `spec:etapi:budget:${index}` }, ETAPI_A);
        }
        expect(codeOf(() => create({ id: "spec:etapi:over" }, ETAPI_A))).toBe("budget");
        expect(create({ id: "spec:etapi:b" }, ETAPI_B).outcome).toBe("new");
    });

    it("takes a token ID as a producer while the producer passes the row check", () => {
        expect(isEtapiTokenId(newEntityId())).toBe(true);
        expect(isEtapiTokenId("a".repeat(94))).toBe(true);
        for (const id of [ "a b", "a".repeat(95), "", 12, undefined ]) {
            expect(isEtapiTokenId(id), String(id)).toBe(false);
        }
    });

    it("gives the current name of the token, also once it is deleted", () => {
        const token = makeToken("Backup job");
        const tokenId = token.etapiTokenId ?? "";
        const producer: NotificationProducer = { kind: "etapi", tokenId };
        expect(createStored({ id: "spec:name" }, producer).etapiTokenName).toBe("Backup job");

        cls.init(() => {
            token.name = "Nightly backup";
            token.save();
        });
        expect(getById("spec:name")?.etapiTokenName).toBe("Nightly backup");
        cls.init(() => token.markAsDeletedSimple());
        expect(becca.getEtapiToken(tokenId)).toBeNull();
        expect(getById("spec:name")?.etapiTokenName).toBe("Nightly backup");

        // Neither a token that this instance never had nor a request without one has a name.
        expect(createStored({ id: "spec:name:unknown" }, ETAPI_A)).not.toHaveProperty(
            "etapiTokenName");
        expect(createStored({ id: "spec:name:none" }, { kind: "etapi" })).not.toHaveProperty(
            "etapiTokenName");
        expect(createStored({ id: "spec:name:script" }, SCRIPT)).not.toHaveProperty(
            "etapiTokenName");
    });

    it("leaves the name out of a list that omits it, without reading the token", () => {
        const token = makeToken("Backup job");
        const getEtapiTokenName = vi.fn(store.getEtapiTokenName);
        const counted = makeService({ getEtapiTokenName });
        cls.init(() => counted.create({ id: "spec:omitted", title: "Title" },
            { kind: "etapi", tokenId: token.etapiTokenId ?? "" }));
        getEtapiTokenName.mockClear();

        const [ omitted ] = cls.init(() => counted.list(undefined, { isTokenNameOmitted: true }));
        expect(omitted).toMatchObject({ id: "spec:omitted" });
        expect(omitted).not.toHaveProperty("etapiTokenName");
        expect(getEtapiTokenName).not.toHaveBeenCalled();
        expect(cls.init(() => counted.list())[0].etapiTokenName).toBe("Backup job");
        expect(counted.getStoredCount()).toBe(1);
    });

    it("gives a name only as a line of text of 200 characters at most", () => {
        // Sync checks no row of a token, so Becca contains the row as a peer sent it.
        const tokenOf = (etapiTokenId: string, name: unknown): NotificationProducer => {
            new BEtapiToken({ etapiTokenId, name: name as string, tokenHash: "spec-hash" });
            return { kind: "etapi", tokenId: etapiTokenId };
        };
        expect(createStored({ id: "spec:name:number" }, tokenOf("specNumber01", 5)))
            .not.toHaveProperty("etapiTokenName");
        expect(createStored({ id: "spec:name:lines" }, tokenOf("specLines001", "a\nb")))
            .not.toHaveProperty("etapiTokenName");
        expect(createStored({ id: "spec:name:empty" }, tokenOf("specEmpty001", "")))
            .not.toHaveProperty("etapiTokenName");
        expect(createStored({ id: "spec:name:long" }, tokenOf("specLong0001", "n".repeat(10_000)))
            .etapiTokenName).toBe("n".repeat(200));
    });
});

describe("a raise of a stored generation", () => {
    function createWith(
        input: Record<string, unknown>,
        producer: NotificationProducer,
        options?: CreateOptions
    ) {
        return cls.init(() => service.create({ title: "Title", ...input }, producer, options));
    }

    it("is answered before its checks with whenStored: return, and writes nothing", () => {
        const input = { id: "spec:return", raisedAt: AT };
        const stored = createStored(input, ETAPI_A);
        const changeId = store.getMaxEntityChangeId();
        for (let index = 0; index < 40; index++) {
            expect(createWith(input, ETAPI_A, { whenStored: "return" }))
                .toEqual({ outcome: "stored", notification: stored });
        }
        expect(store.getMaxEntityChangeId()).toBe(changeId);
        // The forty calls drew nothing from the budget: the token raises 29 more in this minute.
        for (let index = 1; index < 30; index++) {
            expect(create({ id: `spec:return:${index}` }, ETAPI_A).outcome).toBe("new");
        }
        expect(codeOf(() => create(input, ETAPI_A))).toBe("budget");
        expect(createWith(input, ETAPI_A, { whenStored: "return" }).outcome).toBe("stored");

        disabledCategories.push("general");
        expect(createWith(input, ETAPI_A, { whenStored: "return" }).outcome).toBe("stored");
        expect(createWith(input, ETAPI_B).outcome).toBe("categoryOff");
        disabledCategories.length = 0;

        cls.init(() => getSql().transactional(() => {
            for (let index = 0; index < 800; index++) {
                storeRow(`spec:return:fill:${index}`, NOW - DAY - index, { type: "persistent" });
            }
        }));
        const filled = store.getMaxEntityChangeId();
        expect(createWith(input, ETAPI_A, { whenStored: "return" }).outcome).toBe("stored");
        expect(codeOf(() => createWith({ id: "spec:return:full" }, ETAPI_B))).toBe("full");
        expect(store.getMaxEntityChangeId()).toBe(filled);
        expect(getById("spec:return")).toEqual(stored);
    });

    it("writes for the producer of the row alone, and takes its sensitivity from the row", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        const secret = createNote("Secret note", true);
        protectedSessionService.resetDataKey();
        const input = { id: "spec:again", raisedAt: AT, title: "Original", description: "Plain" };
        const stored = createStored(input, ETAPI_A);
        const content = storedRow(stored.notificationId)?.content;

        for (const isSessionOpen of [ false, true ]) {
            if (isSessionOpen) {
                protectedSessionService.setDataKey(DATA_KEY);
            }
            for (const producer of [ SCRIPT, ETAPI_B, ETAPI_A ]) {
                const again = create({ ...input, title: "Planted", noteId: secret.noteId,
                    sensitive: true }, producer);
                expect(again.outcome).toBe("stored");
                expect(again.notification).toMatchObject({
                    title: "Original", description: "Plain", producer: "etapi:specTokenAaa"
                });
                expect(again.notification?.sensitive).toBeUndefined();
            }
            expect(storedRow(stored.notificationId)).toEqual({ isSensitive: 0, content });
            expect(store.getMarkKinds(stored.notificationId)).toEqual([]);
            expect(store.getPrivateText(stored.notificationId)).toBeNull();
        }

        // The same producer still fills the private text that a sensitive generation lacks.
        protectedSessionService.resetDataKey();
        const sensitive = { id: "spec:again:sensitive", raisedAt: AT, sensitive: true,
            title: "Real title" };
        create(sensitive, ETAPI_A);
        protectedSessionService.setDataKey(DATA_KEY);
        expect(create(sensitive, SCRIPT).notification?.protectedTitle).toBeUndefined();
        expect(create(sensitive, ETAPI_A).notification?.protectedTitle).toBe("Real title");
    });

    it("erases what sync left of another producer when the producer of the newer raises", () => {
        const older = storeRow("spec:two", NOW - 2 * MINUTE, { producer: "script:spec0peer" });
        const newer = storeRow("spec:two", NOW - MINUTE, { producer: "etapi:specTokenAaa" });
        expect(getById("spec:two")?.notificationId).toBe(newer.notificationId);

        const raised = createStored({ id: "spec:two" }, ETAPI_A);
        expect(store.isErased(older.notificationId)).toBe(true);
        expect(store.isErased(newer.notificationId)).toBe(true);
        expect(getById("spec:two")?.notificationId).toBe(raised.notificationId);

        // Housekeeping erases such a hidden generation in the same way.
        const hidden = storeRow("spec:two:house", NOW - 2 * MINUTE,
            { producer: "script:spec0peer" });
        const shown = storeRow("spec:two:house", NOW - MINUTE,
            { producer: "etapi:specTokenAaa" });
        cls.init(() => service.runHousekeeping());
        expect(store.isErased(hidden.notificationId)).toBe(true);
        expect(getById("spec:two:house")?.notificationId).toBe(shown.notificationId);
    });

    it("refuses the IDs . and .. from every producer, and a row of one still works", () => {
        for (const producer of [ CLIENT, SCRIPT, BUILT_IN, ETAPI_A ]) {
            for (const id of [ ".", ".." ]) {
                expect(codeOf(() => create({ id }, producer)), id).toBe("invalid-input");
                expect(codeOf(() => service.putTransient(id, { title: "T" }, producer)), id)
                    .toBe("invalid-input");
            }
        }

        const dot = storeRow(".", NOW);
        const dots = storeRow("..", NOW);
        expect(getById(".")?.notificationId).toBe(dot.notificationId);
        expect(update(".", { title: "Changed" }).title).toBe("Changed");
        cls.init(() => service.setState([ { id: ".", raisedAt: AT } ], "read"));
        expect(getById(".")?.state).toBe("read");
        cls.init(() => service.dismissById("."));
        expect(getById(".")).toBeNull();
        cls.init(() => service.dismiss([ { id: "..", raisedAt: AT } ], "user"));
        expect(store.isErased(dots.notificationId)).toBe(true);
    });
});

describe("views without the private text", () => {
    it("open no private text for a reader that asks for the public text alone", () => {
        const getPrivateText = vi.fn(store.getPrivateText);
        service = makeService({ getPrivateText });
        protectedSessionService.setDataKey(DATA_KEY);
        const publicOnly = { isPublicOnly: true };

        const created = cls.init(() => service.create({ id: "spec:public", title: "Public",
            protectedTitle: "Private title", protectedDescription: "Private description" },
        SCRIPT, publicOnly)).notification;
        expect(created).toMatchObject({ title: "Public", sensitive: true });
        expect(created).not.toHaveProperty("protectedTitle");
        expect(created).not.toHaveProperty("protectedDescription");

        getPrivateText.mockClear();
        const read = [ cls.init(() => service.getById("spec:public", publicOnly)),
            ...cls.init(() => service.list(undefined, publicOnly)) ];
        expect(read).toHaveLength(2);
        for (const view of read) {
            expect(view).not.toHaveProperty("protectedTitle");
            expect(view).not.toHaveProperty("protectedDescription");
        }
        expect(getPrivateText).not.toHaveBeenCalled();

        // A patch of the title keeps the private description, which a read with the keys gives.
        const updated = cls.init(() => service.update("spec:public", { title: "New title" },
            SCRIPT, undefined, publicOnly));
        expect(updated).not.toHaveProperty("protectedTitle");
        expect(updated).not.toHaveProperty("protectedDescription");
        expect(getById("spec:public")).toMatchObject({
            title: "Public", protectedTitle: "New title",
            protectedDescription: "Private description"
        });
    });
});

describe("the list and what acts on a selection", () => {
    function list(filter?: unknown) {
        return cls.init(() => service.list(filter)).map(({ id }) => id);
    }

    function stateOf(id: string) {
        return getById(id)?.state;
    }

    it("lists the view newest first, selected by tag, category and state", () => {
        const at = (secondsAgo: number) => formatUtcDateTime(NOW - secondsAgo * SECOND);
        createStored({ id: "spec:list:a", tag: "spec:x", raisedAt: at(4) });
        const b = createStored({ id: "spec:list:b", tag: "spec:x", category: "reminder",
            raisedAt: at(3) });
        const c = createStored({ id: "spec:list:c", tag: "spec:y", category: "reminder",
            raisedAt: at(2) });
        createStored({ id: "spec:list:d", category: "security", raisedAt: at(1) });
        cls.init(() => service.setState([ b ], "seen"));
        cls.init(() => service.setState([ c ], "read"));

        expect(list()).toEqual([ "spec:list:d", "spec:list:c", "spec:list:b", "spec:list:a" ]);
        expect(list({ tag: "spec:x" })).toEqual([ "spec:list:b", "spec:list:a" ]);
        expect(list({ category: "reminder" })).toEqual([ "spec:list:c", "spec:list:b" ]);
        expect(list({ state: "pending" })).toEqual([ "spec:list:d", "spec:list:a" ]);
        expect(list({ tag: "spec:x", category: "reminder", state: "seen" }))
            .toEqual([ "spec:list:b" ]);
        expect(list({ tag: "spec:x", state: "read" })).toEqual([]);
        expect(cls.init(() => service.getByTag("spec:x")))
            .toEqual(cls.init(() => service.list({ tag: "spec:x" })));

        expect(codeOf(() => service.list({ state: "unread" }))).toBe("invalid-input");
        expect(codeOf(() => service.getByTag(undefined))).toBe("invalid-input");
    });

    it("marks what a filter selects within a reach, and counts it", () => {
        const tag = "spec:mark";
        const mark = (filter: unknown, state: unknown, reach?: object) =>
            cls.init(() => service.markMatching(filter, state, reach));
        createStored({ id: "spec:mark:own", tag }, ETAPI_A);
        createStored({ id: "spec:mark:other", tag }, SCRIPT);
        createStored({ id: "trilium:spec:mark", tag }, BUILT_IN);
        createStored({ id: "spec:mark:built-in", tag }, BUILT_IN);
        createStored({ id: "spec:mark:untagged" }, ETAPI_A);

        expect(mark({ tag }, "seen", { producer: "etapi:specTokenAaa" })).toBe(1);
        expect(stateOf("spec:mark:own")).toBe("seen");
        expect(stateOf("spec:mark:other")).toBe("pending");

        expect(mark({ tag }, "read", { isBuiltInKept: true })).toBe(2);
        expect([ "spec:mark:own", "spec:mark:other" ].map(stateOf)).toEqual([ "read", "read" ]);
        expect([ "trilium:spec:mark", "spec:mark:built-in" ].map(stateOf))
            .toEqual([ "pending", "pending" ]);

        // What a selection finds marked counts too, and a mark is never lowered.
        expect(mark({ tag, state: "read" }, "seen")).toBe(2);
        expect(stateOf("spec:mark:own")).toBe("read");
        expect(mark({ tag }, "seen")).toBe(4);
        expect(stateOf("trilium:spec:mark")).toBe("seen");
        expect(stateOf("spec:mark:untagged")).toBe("pending");

        expect(codeOf(() => service.markMatching({ tag }, "pending"))).toBe("invalid-input");
        expect(codeOf(() => service.markMatching({ tag: "a b" }, "seen"))).toBe("invalid-input");
    });

    it("clears the standard notifications of a selection within a reach, and counts the rest",
        () => {
            const tag = "spec:clear";
            const clear = (filter: unknown, reach?: object) =>
                cls.init(() => service.dismissMatching(filter, reach));
            createStored({ id: "spec:clear:own", tag }, ETAPI_A);
            createStored({ id: "spec:clear:own:kept", tag, type: "persistent" }, ETAPI_A);
            createStored({ id: "spec:clear:other", tag }, SCRIPT);
            createStored({ id: "trilium:spec:clear", tag }, BUILT_IN);
            createStored({ id: "spec:clear:built-in", tag }, BUILT_IN);
            createStored({ id: "spec:clear:untagged" }, ETAPI_A);

            expect(clear({ tag }, { producer: "etapi:specTokenAaa" }))
                .toEqual({ dismissed: 1, kept: 1 });
            expect(getById("spec:clear:own")).toBeNull();
            expect(list({ tag })).toEqual(expect.arrayContaining([
                "spec:clear:own:kept", "spec:clear:other", "trilium:spec:clear"
            ]));

            expect(clear({ tag }, { isBuiltInKept: true })).toEqual({ dismissed: 1, kept: 3 });
            expect(getById("spec:clear:other")).toBeNull();
            expect(clear({ tag })).toEqual({ dismissed: 2, kept: 1 });
            expect(list({ tag })).toEqual([ "spec:clear:own:kept" ]);
            expect(getById("spec:clear:untagged")).not.toBeNull();
            expect(codeOf(() => service.dismissMatching({ category: "other" })))
                .toBe("invalid-input");
        });

    it("clears more notifications than a request of refs names", () => {
        cls.init(() => getSql().transactional(() => {
            for (let index = 0; index < 501; index++) {
                storeRow(`spec:clear:many:${index}`, NOW - index, {
                    tag: "spec:many", attentionLevel: "high"
                });
            }
        }));
        cls.init(() => service.runHousekeeping());
        expect(list({ tag: "spec:many" })).toHaveLength(501);

        expect(cls.init(() => service.dismissMatching({ tag: "spec:many" })))
            .toEqual({ dismissed: 501, kept: 0 });
        expect(list({ tag: "spec:many" })).toEqual([]);
    });
});

describe("the moment of a request", () => {
    it("finds the generation of the moment that a caller passes", () => {
        const shown = createStored({ id: "spec:moment",
            raisedAt: formatUtcDateTime(NOW - MINUTE) }, ETAPI_A);
        const ahead = storeRow("spec:moment", NOW + HOUR + 1, { producer: "script:spec0peer" });
        const options = { nowMs: Date.now() };
        vi.advanceTimersByTime(2);
        // The generation of the peer comes within the hour between the moment and now.
        expect(getById("spec:moment")?.notificationId).toBe(ahead.notificationId);

        expect(cls.init(() => service.getById("spec:moment", options))?.notificationId)
            .toBe(shown.notificationId);
        expect(cls.init(() => service.update("spec:moment", { title: "Changed" }, ETAPI_A,
            undefined, options)).notificationId).toBe(shown.notificationId);
        const raised = cls.init(() => service.create({ id: "spec:moment", title: "Again" },
            ETAPI_A, options));
        expect(raised.outcome).toBe("new");
        expect(raised.notification?.raisedAt).toBe(formatUtcDateTime(options.nowMs));
        cls.init(() => service.dismissById("spec:moment", options));

        expect(store.isErased(shown.notificationId)).toBe(true);
        expect(getById("spec:moment")?.notificationId).toBe(ahead.notificationId);
        expect(storedRow(ahead.notificationId)?.content).toContain("Stored title");
    });
});

describe("changes of the view", () => {
    /** Writes entity changes that no reader of the view looks at. */
    function writeOtherChanges(count: number) {
        cls.init(() => getSql().transactional(() => {
            for (let index = 0; index < count; index++) {
                entityChangesService.putEntityChange({
                    entityName: "spec_changes", entityId: `spec-${index}`, hash: "spec",
                    isErased: false, utcDateChanged: AT, isSynced: false
                });
            }
        }));
    }

    afterEach(() => {
        cls.init(() => getSql().execute("DELETE FROM entity_changes WHERE entityName = ?",
            [ "spec_changes" ]));
    });

    it("calls a listener after a change of what the view depends on, until it ends", () => {
        const named = createNote("Named note");
        const linked = createNote("Linked note");
        const unnamed = createNote("Unnamed note");
        const listener = vi.fn();
        const unsubscribe = service.subscribeToChanges(listener);
        const notifyChanged = () => {
            service.notifyChanged();
            const count = listener.mock.calls.length;
            listener.mockClear();
            return count;
        };
        expect(notifyChanged()).toBe(0);

        const notification = createStored({ id: "spec:listen", noteId: named.noteId });
        createStored({ id: "spec:listen:link", link: `#root/${linked.noteId}` });
        expect(notifyChanged()).toBe(1);
        expect(notifyChanged()).toBe(0);

        cls.init(() => service.setState([ notification ], "seen"));
        expect(notifyChanged()).toBe(1);
        cls.init(() => store.writePrivateText(notification.notificationId,
            sealPrivateText({
                encryptionKey: deriveKey(DATA_KEY, NOTIFICATION_KEY_LABEL),
                macKey: deriveKey(DATA_KEY, NOTIFICATION_MAC_LABEL)
            }, notification.notificationId, { title: "Private" })));
        expect(notifyChanged()).toBe(1);

        for (const note of [ named, linked ]) {
            cls.init(() => {
                note.title = `${note.title} renamed`;
                note.save();
            });
            expect(notifyChanged(), note.title).toBe(1);
        }
        cls.init(() => {
            unnamed.title = "Renamed";
            unnamed.save();
        });
        writeOtherChanges(3);
        expect(notifyChanged()).toBe(0);

        // A deletion of a named note that sync brings, and a notification that sync brings.
        const noteRow = getSql().getRow<Record<string, unknown>>(
            "SELECT * FROM notes WHERE noteId = ?", [ named.noteId ]);
        syncIn("notes", named.noteId, {
            ...noteRow, isDeleted: 1, utcDateModified: formatUtcDateTime(NOW + SECOND)
        });
        expect(notifyChanged()).toBe(1);
        const row = rowOf("spec:listen:synced", NOW);
        syncIn("notifications", row.notificationId, row);
        expect(notifyChanged()).toBe(1);

        unsubscribe();
        createStored({ id: "spec:listen:ended" });
        expect(notifyChanged()).toBe(0);
    });

    it("grows seq at the commit of a change, and only for what the view depends on", () => {
        const getChangesSince = vi.fn(store.getChangesSince);
        service = makeService({ getChangesSince });
        const unnamed = createNote("Unnamed note");
        const first = service.getViewStamp().seq;

        createStored({ id: "spec:seq" });
        expect(service.getViewStamp().seq).toBe(first + 1);
        expect(service.getViewStamp().seq).toBe(first + 1);
        cls.init(() => {
            unnamed.title = "Saved again";
            unnamed.save();
        });
        writeOtherChanges(990);
        expect(service.getViewStamp().seq).toBe(first + 1);
        expect(getChangesSince).toHaveBeenCalled();

        // More changes than one look reads grow it unread.
        getChangesSince.mockClear();
        writeOtherChanges(1001);
        expect(service.getViewStamp().seq).toBe(first + 2);
        expect(getChangesSince).not.toHaveBeenCalled();
    });

    it("calls every listener, and logs one that fails by its code alone", () => {
        const logError = vi.spyOn(getLog(), "error");
        const failing = vi.fn(() => {
            throw new TypeError("Recognizable failure");
        });
        const listener = vi.fn();
        service.subscribeToChanges(failing);
        service.subscribeToChanges(listener);
        createStored({ id: "spec:listen:failing" });
        service.notifyChanged();

        expect(failing).toHaveBeenCalledOnce();
        expect(listener).toHaveBeenCalledOnce();
        expect(logError).toHaveBeenCalledWith(
            "A listener of notification changes failed: internal.");
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Recognizable");
    });

    it("calls the listeners for a growth that a stamp found first", () => {
        const listener = vi.fn();
        service.subscribeToChanges(listener);
        createStored({ id: "spec:stamp:first" });
        service.getViewStamp();
        service.notifyChanged();
        service.notifyChanged();
        expect(listener).toHaveBeenCalledOnce();
    });

    it("holds until the next generation or erasure dated ahead comes within the hour", () => {
        expect(service.getViewStamp()).toEqual({
            seq: expect.any(Number), validFromMs: NOW, validUntilMs: null
        });

        storeRow("spec:span:a", NOW + 2 * HOUR);
        storeRow("spec:span:b", NOW + 2 * HOUR + SECOND);
        const erased = storeRow("spec:span:erased", NOW + 3 * HOUR);
        cls.init(() => store.eraseNotifications([ erased.notificationId ]));
        expect(service.getViewStamp().validUntilMs).toBe(NOW + HOUR);

        vi.setSystemTime(NOW + HOUR);
        expect(service.getViewStamp()).toMatchObject({
            validFromMs: NOW + HOUR, validUntilMs: NOW + HOUR + SECOND
        });
        vi.setSystemTime(NOW + HOUR + SECOND);
        expect(service.getViewStamp().validUntilMs).toBe(NOW + 2 * HOUR);
        vi.setSystemTime(NOW + 2 * HOUR);
        expect(service.getViewStamp().validUntilMs).toBeNull();

        // A clock that goes back dates the generations ahead again.
        vi.setSystemTime(NOW);
        expect(service.getViewStamp())
            .toMatchObject({ validFromMs: NOW, validUntilMs: NOW + HOUR });
        expect(service.getViewStamp({ nowMs: NOW + HOUR + 500 }).validUntilMs)
            .toBe(NOW + HOUR + SECOND);
    });
});

/** The draws of the daily budgets, by the key of their producer. */
function getDayDraws(budgets: RaiseBudgets) {
    return (budgets as unknown as { dayDraws: Map<string, unknown> }).dayDraws;
}
