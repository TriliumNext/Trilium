import type {
    EntityChange, NotificationInput, TriliumNotification, WebSocketMessage
} from "@triliumnext/commons";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import { clearTables, codeOf } from "../../test/notification_fixtures.js";
import {
    type Connection, CONNECTIONS, UserConnections
} from "../../test/user_connections.js";
import * as cls from "../context.js";
import noteService from "../notes.js";
import { getSql } from "../sql/index.js";
import ws from "../ws.js";
import { type BackendNotificationPort } from "./core_channels.js";
import {
    eraseNotificationsOfUser, getNotificationService, registerCoreChannel
} from "./index.js";
import { createScriptNotificationApi } from "./script_api.js";
import type { NotificationProducer } from "./service.js";

/** Standalone has no users, so every notification is for its one client. */
const isBrowserRuntime = typeof self !== "undefined";

const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const CLIENT: NotificationProducer = { kind: "client", sessionId: "recipients-spec" };
const BUILT_IN: NotificationProducer = { kind: "built-in", name: "trilium:spec" };

const users = new UserConnections();
const { userIds } = users;

describe.skipIf(isBrowserRuntime)("the recipients of notifications", () => {
    const service = () => getNotificationService();

    beforeAll(() => {
        users.open("recipient");
    });

    beforeEach(() => {
        vi.useFakeTimers({ now: Date.UTC(2026, 10, 27, 12) });
        users.connected = [ ...CONNECTIONS ];
        clear();
    });

    afterEach(() => {
        service().stop();
        vi.useRealTimers();
    });

    afterAll(() => {
        clear();
        users.close();
    });

    function clear() {
        cls.initAsSystem(() => getSql().transactional(() => clearTables(TABLES)));
        becca.notifications = {};
        becca.notificationMarks = {};
        becca.notificationPrivateTexts = {};
        users.forgetMessages();
    }

    const as = users.as.bind(users);
    const messages = users.messages.bind(users);

    function raise(name: Connection, input: NotificationInput): TriliumNotification {
        const { notification } = as(name, () => service().create(input, CLIENT));
        if (!notification) {
            throw new Error("Nothing was stored.");
        }
        return notification;
    }

    function raiseBuiltIn(id: string, recipientId?: string) {
        return cls.initAsSystem(() => service().create({ id, title: id }, BUILT_IN,
            { recipientId }));
    }

    const titlesOf = (name: Connection) => as(name, () => service().list())
        .map(({ title }) => title).sort();

    it("shows a notification to its recipient, and one for the instance to every admin", () => {
        raise("alice", { title: "Of Alice", tag: "spec" });
        raise("bob", { title: "Of Bob", tag: "spec" });
        raise("primary", { title: "Of the primary admin", tag: "spec" });
        raiseBuiltIn("trilium:spec:instance");
        raiseBuiltIn("trilium:spec:for-bob", userIds.bob);

        expect(titlesOf("alice")).toEqual([ "Of Alice" ]);
        expect(titlesOf("bob")).toEqual([ "Of Bob", "trilium:spec:for-bob" ]);
        expect(titlesOf("admin")).toEqual([ "trilium:spec:instance" ]);
        expect(titlesOf("primary"))
            .toEqual([ "Of the primary admin", "trilium:spec:instance" ]);

        const page = as("alice", () => service().getPage());
        expect(page.notifications.map(({ title }) => title)).toEqual([ "Of Alice" ]);
        expect(page.counts).toMatchObject({ total: 1, pending: 1, unread: 1, live: 1 });
        expect(as("alice", () => service().getByTag("spec"))).toHaveLength(1);
        expect(as("alice", () => service().getById("trilium:spec:for-bob"))).toBeNull();
        // The work of the instance itself, such as the reminder service, reads them all.
        expect(cls.initAsSystem(() => service().list())).toHaveLength(5);
    });

    it("counts the stored notifications of a user, and the more numerous of an admin's two", () => {
        raise("alice", { title: "Of Alice" });
        raise("primary", { title: "Of the primary admin" });
        raiseBuiltIn("trilium:spec:first");
        raiseBuiltIn("trilium:spec:second");
        const countFor = (name: Connection) => as(name, () => service().getStoredCount());
        expect([ "alice", "bob", "primary" ].map((name) => countFor(name as Connection)))
            .toEqual([ 1, 0, 2 ]);
        expect(cls.initAsSystem(() => service().getStoredCount())).toBe(4);
    });

    it("keeps the same ID of two users apart", () => {
        const first = raise("alice", { id: "backup", title: "Alice 1" });
        const raisedAt = first.raisedAt;
        const ofBob = raise("bob", { id: "backup", title: "Bob 1", raisedAt });
        expect(ofBob.notificationId).not.toBe(first.notificationId);
        expect(titlesOf("alice")).toEqual([ "Alice 1" ]);

        vi.setSystemTime(Date.now() + 1000);
        raise("bob", { id: "backup", title: "Bob 2" });
        expect(titlesOf("alice")).toEqual([ "Alice 1" ]);
        expect(titlesOf("bob")).toEqual([ "Bob 2" ]);

        as("bob", () => service().dismissById("backup"));
        expect(titlesOf("alice")).toEqual([ "Alice 1" ]);
        expect(titlesOf("bob")).toEqual([]);
        // What Bob dismissed does not refuse a raise of Alice.
        expect(raise("alice", { id: "backup", title: "Alice 2" }).title).toBe("Alice 2");
    });

    it("lets a user change, mark and dismiss only what they can see", () => {
        const { id, raisedAt } = raise("alice", { id: "alice-only", title: "Of Alice" });
        const ref = { id, raisedAt };
        for (const name of [ "bob", "admin", "primary" ] as const) {
            as(name, () => {
                expect(codeOf(() => service().update(id, { title: "Changed" }, CLIENT)))
                    .toBe("not-found");
                service().setState([ ref ], "read");
                service().dismiss([ ref ], "force");
                service().dismissById(id);
                expect(service().markMatching({}, "read")).toBe(0);
                expect(service().dismissMatching({})).toEqual({ dismissed: 0, kept: 0 });
            });
        }
        expect(as("alice", () => service().getById(id)))
            .toMatchObject({ title: "Of Alice", state: "pending" });

        as("alice", () => service().setState([ ref ], "read"));
        expect(as("alice", () => service().getById(id))).toMatchObject({ state: "read" });
        as("alice", () => service().dismiss([ ref ], "user"));
        expect(titlesOf("alice")).toEqual([]);

        // An admin answers a notice for the instance through its ref as well.
        const notice = raiseBuiltIn("trilium:spec:notice").notification;
        as("admin", () => service().setState(
            [ { id: "trilium:spec:notice", raisedAt: notice?.raisedAt } ], "read"));
        expect(as("primary", () => service().getById("trilium:spec:notice")))
            .toMatchObject({ state: "read" });
    });

    it("sends an alert and the changes only to the clients of the recipient", () => {
        const send = (name: Connection, run: () => void) => as(name, () => {
            getSql().transactional(run);
            ws.sendTransactionEntityChangesToAllClients();
        });
        send("alice", () => {
            const { notification } = service().create({ title: "Of Alice", id: "sent" }, CLIENT);
            service().setState([ { id: "sent", raisedAt: notification?.raisedAt } ], "read");
        });
        vi.runOnlyPendingTimers();

        const entities = (name: Connection) => messages(name, "frontend-update")
            .flatMap(({ data }) => data.entityChanges)
            .filter(({ entity }: EntityChange) => entity)
            .map(({ entityName }: EntityChange) => entityName);
        expect(entities("alice")).toEqual([ "notifications", "notification_marks" ]);
        for (const name of [ "bob", "admin", "primary", "window" ] as const) {
            expect(entities(name), name).toEqual([]);
            expect(users.readAll(name), name).not.toContain("Of Alice");
        }

        users.forgetMessages();
        raise("bob", { title: "Alert of Bob" });
        raiseBuiltIn("trilium:spec:alert");
        vi.runOnlyPendingTimers();
        const alerts = Object.fromEntries(CONNECTIONS.map((name) =>
            [ name, messages(name, "notification-alert").length ]));
        expect(alerts).toEqual({ alice: 0, bob: 1, admin: 1, primary: 1, window: 1 });
    });

    it("counts an alert as seen only when a client of its recipient got it", () => {
        const onAlerted = vi.fn();
        service().registerProducerGate("trilium:spec", { isHeld: () => false, onAlerted });
        users.connected = [ "primary", "window" ];
        raiseBuiltIn("trilium:spec:away", userIds.alice);
        vi.runOnlyPendingTimers();
        expect(onAlerted).not.toHaveBeenCalled();

        users.connected = [ "alice" ];
        raiseBuiltIn("trilium:spec:here", userIds.alice);
        vi.runOnlyPendingTimers();
        expect(onAlerted).toHaveBeenCalledTimes(1);
        service().registerProducerGate("trilium:spec", { isHeld: () => false });
    });

    it("shows a transient notification to its user, with one counter for every client", () => {
        const shown = (name: Connection) => as(name, () => service().listTransients())
            .map(({ title }) => title);
        const token = as("alice", () => service().putTransient("job", { title: "Job of Alice" },
            CLIENT));
        // The same ID is free for another user.
        as("bob", () => service().putTransient("job", { title: "Job of Bob" }, CLIENT));
        const updateToken = cls.initAsSystem(() =>
            service().putTransient("trilium:spec-update", { title: "Update" }, BUILT_IN));
        expect(shown("alice")).toEqual([ "Job of Alice" ]);
        expect(shown("bob")).toEqual([ "Job of Bob" ]);
        expect(shown("admin")).toEqual([ "Update" ]);
        expect(shown("primary")).toEqual([ "Update" ]);

        vi.advanceTimersByTime(300);
        const [ ofAlice ] = messages("alice", "transient-notifications");
        const [ ofBob ] = messages("bob", "transient-notifications");
        const [ ofWindow ] = messages("window", "transient-notifications");
        expect(ofAlice.changed.map(({ title }) => title)).toEqual([ "Job of Alice" ]);
        expect(ofBob.changed.map(({ title }) => title)).toEqual([ "Job of Bob" ]);
        expect(ofWindow.changed.map(({ title }) => title)).toEqual([ "Update" ]);
        expect(ofBob.seq).toBe(ofAlice.seq);

        users.forgetMessages();
        // The token names the notification, whichever scope the end comes from.
        cls.initAsSystem(() => service().dismissTransient("job", token));
        cls.initAsSystem(() => service().dismissTransient("trilium:spec-update", updateToken));
        vi.advanceTimersByTime(300);
        expect(messages("alice", "transient-notifications")[0]?.removed).toEqual([ "job" ]);
        expect(messages("bob", "transient-notifications")[0]?.removed).toEqual([]);
        expect(shown("alice")).toEqual([]);
        expect(shown("bob")).toEqual([ "Job of Bob" ]);
    });

    it("counts the limits of each user on their own", () => {
        const flood = (name: Connection, sessionId: string) => as(name, () => {
            for (let index = 0; index < 30; index++) {
                service().create({ title: `${index}` }, { kind: "client", sessionId });
            }
        });
        for (const sessionId of [ "a", "b", "c", "d" ]) {
            flood("alice", sessionId);
        }
        const raiseFrom = (name: Connection) => codeOf(() => as(name, () =>
            service().create({ title: "One more" }, { kind: "client", sessionId: "e" })));
        // 120 a minute for all the producers of Alice, which leaves Bob his own.
        expect(raiseFrom("alice")).toBe("budget");
        expect(raiseFrom("bob")).toBeNull();
        expect(messages("alice", "toast")).toHaveLength(1);
        expect(messages("bob", "toast")).toHaveLength(0);
        expect(messages("primary", "toast")).toHaveLength(0);
    });

    it("gives what a backend script raises to the user of the script", async () => {
        const script = cls.initAsSystem(() => noteService.createNewNote({
            parentNoteId: "root", title: "Spec script", type: "code", content: "",
            mime: "application/javascript;env=backend",
            ownerId: userIds.primary
        }).note);
        try {
            // A change of Alice runs the event script of the admin.
            await as("alice", async () => {
                const api = createScriptNotificationApi(script.noteId);
                await api.create({ id: "from-script", title: "From the script" });
                expect(await api.getById("from-script"))
                    .toMatchObject({ title: "From the script" });
            });
            expect(titlesOf("alice")).toEqual([]);
            expect(titlesOf("admin")).toEqual([]);
            expect(titlesOf("primary")).toEqual([ "From the script" ]);
        } finally {
            cls.initAsSystem(() => script.deleteNote());
        }
    });

    it("gives a core channel of the backend the notifications of the primary admin", () => {
        const alerts: string[] = [];
        let port: BackendNotificationPort | undefined;
        const remove = registerCoreChannel({
            id: "trilium:recipients-spec",
            actor: "user",
            text: "public",
            connect: (connection) => {
                port = connection;
            },
            presentAlert: (alert) => {
                if (alert.kind === "notification") {
                    alerts.push(alert.notification.title ?? "");
                }
            }
        });
        try {
            const { id, raisedAt } = raise("alice", { id: "of-alice", title: "Of Alice" });
            raise("primary", { title: "Of the primary admin" });
            raiseBuiltIn("trilium:spec:instance");
            vi.runOnlyPendingTimers();
            expect(alerts.sort()).toEqual([ "Of the primary admin", "trilium:spec:instance" ]);
            expect(port?.getFeed().notifications.map(({ title }) => title).sort())
                .toEqual([ "Of the primary admin", "trilium:spec:instance" ]);
            cls.initAsSystem(() => port?.dismiss([ { id, raisedAt } ], "force"));
            expect(titlesOf("alice")).toEqual([ "Of Alice" ]);
        } finally {
            remove();
        }
    });

    it("erases the notifications of a user, and gives those of nobody to the admins", () => {
        raise("alice", { title: "Of Alice" });
        raise("bob", { title: "Of Bob" });
        cls.initAsSystem(() => eraseNotificationsOfUser(userIds.alice ?? ""));
        expect(titlesOf("alice")).toEqual([]);
        expect(titlesOf("bob")).toEqual([ "Of Bob" ]);

        raiseBuiltIn("trilium:spec:unknown-user", "no-such-user");
        expect(titlesOf("admin")).toEqual([ "trilium:spec:unknown-user" ]);
    });
});
