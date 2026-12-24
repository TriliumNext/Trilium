import type {
    NotificationChannelConfig, NotificationChannelListResponse, NotificationChannelResponse,
    NotificationChannelReview, NotificationChannelSwitchResponse, NotificationDeliveryClaimResponse
} from "@triliumnext/commons";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import becca from "../../../becca/becca.js";
import { CoreApiTester } from "../../../test/api_tester.js";
import { clearTables } from "../../../test/notification_fixtures.js";
import {
    type Connection, CONNECTIONS, UserConnections
} from "../../../test/user_connections.js";
import * as cls from "../../context.js";
import noteService from "../../notes.js";
import { getSql } from "../../sql/index.js";
import userService from "../../user_service.js";
import { getNotificationForwarder, getNotificationService } from "../index.js";
import type { NotificationProducer } from "../service.js";
import { hashTemplate } from "./body_template.js";
import { checkManageable } from "./catalog.js";
import { getActivation, getDefinition, writeDefinition } from "./records.js";
import { clearChannelTypes, registerChannelType } from "./registry.js";
import type { ChannelSendRequest, NotificationChannelType } from "./types.js";

/** Standalone has no users, so every channel is for its one user. */
const isBrowserRuntime = typeof self !== "undefined";

const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records", "notification_deliveries"
];
const BUILT_IN: NotificationProducer = { kind: "built-in", name: "trilium:spec" };
const SETTINGS = { graceTime: 0, protectedNotes: "none" };
const URL = "/api/notification-channels";

let sends: ChannelSendRequest[] = [];
const SPEC_TYPE: NotificationChannelType = {
    type: "spechook",
    title: "Spec hook",
    icon: "bx bx-test-tube",
    isAvailable: () => true,
    checkConfig: (value) => value as NotificationChannelConfig,
    getAddressState: () => ({
        configurationId: "conf1", templateHash: hashTemplate(undefined), changedAt: ""
    }),
    send: async (request) => {
        sends.push(request);
    }
};

const users = new UserConnections();
const { userIds } = users;
const as = users.as.bind(users);

describe.skipIf(isBrowserRuntime)("the users of notification channels", () => {
    let api: CoreApiTester;
    let noteIds: string[] = [];

    beforeAll(() => {
        users.open("channel");
        api = CoreApiTester.build();
    });

    beforeEach(async () => {
        vi.useFakeTimers({ now: Date.UTC(2026, 10, 27, 12) });
        users.connected = [ ...CONNECTIONS ];
        cls.initAsSystem(() => getSql().transactional(() => clearTables(TABLES)));
        becca.notifications = {};
        becca.notificationMarks = {};
        becca.notificationPrivateTexts = {};
        becca.notificationChannelRecords = {};
        sends = [];
        clearChannelTypes();
        registerChannelType(SPEC_TYPE);
        await cls.initAsSystem(() => getNotificationForwarder().start());
        await vi.advanceTimersByTimeAsync(5000);
        users.forgetMessages();
    });

    afterEach(() => {
        getNotificationForwarder().stop();
        getNotificationService().stop();
        cls.initAsSystem(() => {
            for (const noteId of noteIds) {
                becca.allNotes[noteId]?.deleteNote();
            }
        });
        noteIds = [];
        clearChannelTypes();
        vi.useRealTimers();
    });

    afterAll(() => users.close());

    const sessionOf = (name: Connection) => name === "window"
        ? {}
        : { session: { userId: userIds[name] } };

    /** The note of a script channel that a user owns. */
    function createScript(name: Connection, env: "frontend" | "backend" = "frontend") {
        const note = cls.initAsSystem(() => getSql().transactional(() => {
            const { note: created } = noteService.createNewNote({
                ownerId: userIds[name], parentNoteId: "root", title: `Script of ${name}`, type: "code",
                mime: `application/javascript;env=${env}`, content: "return 1;"
            });
            created.setLabel("notificationChannel");
            return created;
        }));
        noteIds.push(note.noteId);
        return note.noteId;
    }

    /** A built-in channel that an admin creates, with an address. */
    async function createBuiltIn(name: Connection, title: string) {
        const { status, body } = await api.post<NotificationChannelResponse>(URL,
            { body: { type: "spechook", title, config: {} }, ...sessionOf(name) });
        expect(status).toBe(200);
        const { channelId } = body.channel;
        cls.initAsSystem(() => {
            const definition = getDefinition(channelId);
            if (definition) {
                writeDefinition(channelId, { ...definition, configurationId: "conf1" });
            }
        });
        return channelId;
    }

    async function enable(name: Connection, channelId: string) {
        const { body: review } = await api.get<NotificationChannelReview>(
            `${URL}/${channelId}/review`, sessionOf(name));
        return await api.post<NotificationChannelSwitchResponse>(`${URL}/${channelId}/enable`,
            { body: { revision: review.revision, ...SETTINGS }, ...sessionOf(name) });
    }

    const list = async (name: Connection) =>
        (await api.get<NotificationChannelListResponse>(URL, sessionOf(name))).body;
    const channelIdsOf = async (name: Connection) =>
        (await list(name)).channels.map(({ channelId }) => channelId);

    /** Raises a notification that channels forward, for a user or for the admins. */
    async function raise(title: string, name?: Connection) {
        cls.initAsSystem(() => getNotificationService().create(
            { title, attentionLevel: "high" }, BUILT_IN,
            { recipientId: name ? userIds[name] : null }));
        await vi.advanceTimersByTimeAsync(5000);
    }

    /** The titles that the built-in channels sent, in the order of their channels. */
    const sentBy = (channelId: string) => sends.filter((send) => send.channelId === channelId)
        .map(({ payload }) => payload.title);

    it("forwards to a channel only what is for its user", async () => {
        const ofPrimary = await createBuiltIn("primary", "Of the primary admin");
        const ofAdmin = await createBuiltIn("admin", "Of the admin");
        expect((await enable("primary", ofPrimary)).status).toBe(200);
        expect((await enable("admin", ofAdmin)).status).toBe(200);

        await raise("Alice's", "alice");
        await raise("Primary's", "primary");
        await raise("Admin's", "admin");
        await raise("The instance's");
        expect(sentBy(ofPrimary)).toEqual([ "Primary's", "The instance's" ]);
        expect(sentBy(ofAdmin)).toEqual([ "Admin's", "The instance's" ]);
    });

    it("sends after a pause only what is for the user of the channel", async () => {
        const channelId = await createBuiltIn("primary", "Of the primary admin");
        await enable("primary", channelId);
        await getNotificationForwarder().pauseFor("restore");
        await raise("Alice's", "alice");
        await raise("Primary's", "primary");
        expect(sends).toEqual([]);

        await cls.initAsSystem(() => getNotificationForwarder().resume(true));
        await vi.advanceTimersByTimeAsync(5000);
        expect(sentBy(channelId)).toEqual([ "Primary's" ]);
        expect(getSql().getColumn("SELECT status FROM notification_deliveries")).toEqual([ "sent" ]);
    });

    it("forwards nothing for a user who was deleted", async () => {
        const memberId = userIds.admin;
        userIds.admin = cls.initAsSystem(() =>
            userService.createUser("channel-leaver", null, true));
        const channelId = await createBuiltIn("admin", "Of the leaver");
        await enable("admin", channelId);
        cls.initAsSystem(() => userService.deleteUser(userIds.admin ?? ""));
        userIds.admin = memberId;

        await raise("Primary's", "primary");
        await raise("The instance's");
        expect(sends).toEqual([]);
        // The same once the primary admin is the only user left.
        const alone = vi.spyOn(userService, "hasSeveralUsers").mockReturnValue(false);
        await raise("The only user's");
        alone.mockRestore();
        expect(sends).toEqual([]);
        // The primary admin can remove what is left.
        expect(await channelIdsOf("primary")).toEqual([ channelId ]);
        expect(await channelIdsOf("admin")).toEqual([]);
        expect((await api.delete(`${URL}/${channelId}`, sessionOf("primary"))).status).toBe(204);
    });

    it("forwards through a channel synced from another instance, whose creator is unknown here", async () => {
        const channelId = await createBuiltIn("primary", "Of another instance");
        cls.initAsSystem(() => {
            const definition = getDefinition(channelId);
            if (definition) {
                writeDefinition(channelId, { ...definition, userId: "adminOfAnotherInstance" });
            }
        });
        await enable("primary", channelId);
        const alone = vi.spyOn(userService, "hasSeveralUsers").mockReturnValue(false);
        onTestFinished(() => alone.mockRestore());
        await raise("The only user's");
        expect(sentBy(channelId)).toEqual([ "The only user's" ]);
    });

    it("forwards nothing through the built-in channels of an admin who became a member", async () => {
        const channelId = await createBuiltIn("admin", "Of the former admin");
        await enable("admin", channelId);
        cls.initAsSystem(() => userService.updateUser(userIds.admin ?? "", { isAdmin: false }));
        onTestFinished(() => cls.initAsSystem(() =>
            userService.updateUser(userIds.admin ?? "", { isAdmin: true })));

        await raise("Admin's", "admin");
        expect(sends).toEqual([]);
        expect(await channelIdsOf("admin")).toEqual([]);
        expect((await api.post(`${URL}/${channelId}/test`, { body: {}, ...sessionOf("admin") }))
            .status).toBe(404);
        // The primary admin can remove what is left.
        expect(await channelIdsOf("primary")).toEqual([ channelId ]);
        expect((await api.delete(`${URL}/${channelId}`, sessionOf("primary"))).status).toBe(204);
    });

    it("runs the script of a deleted user for nobody", async () => {
        const memberId = userIds.alice;
        userIds.alice = cls.initAsSystem(() =>
            userService.createUser("channel-script-leaver", null, false));
        const [ frontend, backend ] = [ createScript("alice"), createScript("alice", "backend") ];
        expect((await enable("alice", frontend)).status).toBe(200);
        cls.initAsSystem(() => userService.deleteUser(userIds.alice ?? ""));
        userIds.alice = memberId;

        const setMembersAdmin = (isAdmin: boolean) => cls.initAsSystem(() => {
            for (const name of [ "alice", "bob" ] as const) {
                userService.updateUser(userIds[name] ?? "", { isAdmin });
            }
        });
        onTestFinished(() => setMembersAdmin(false));
        // The Becca refuses a deleted user only while there are members, so also without any.
        for (const hasOnlyAdmins of [ false, true ]) {
            setMembersAdmin(hasOnlyAdmins);
            const { channels } = await list("primary");
            expect(channels.map(({ channelId }) => channelId).sort()).toEqual([ frontend, backend ].sort());
            for (const { channelId, isNotRunnable } of channels) {
                expect(isNotRunnable).toBe(true);
                expect((await enable("primary", channelId)).status).not.toBe(200);
                const test = await api.post(`${URL}/${channelId}/test`, { body: {}, ...sessionOf("primary") });
                expect(JSON.stringify(test.body)).not.toContain("return 1;");
            }
        }
    });

    it("lets the primary admin and the instance alone clear what is left of a channel that is gone", async () => {
        const channelId = createScript("alice");
        await enable("alice", channelId);
        cls.initAsSystem(() => getSql().transactional(() => becca.allNotes[channelId]?.deleteNote()));
        const isActivated = () => cls.initAsSystem(() => !!getActivation(channelId)?.activationId);
        const disable = (name: Connection) => api.delete(`${URL}/${channelId}/enable`, sessionOf(name));
        expect(() => cls.initAsSystem(() => checkManageable(channelId))).not.toThrow();
        await disable("alice");
        await disable("admin");
        expect(isActivated()).toBe(true);
        await disable("primary");
        expect(isActivated()).toBe(false);
    });

    it("keeps a built-in channel whose ID a note takes, and switches off no unknown one", async () => {
        const channelId = await createBuiltIn("primary", "Of the primary admin");
        await enable("primary", channelId);
        cls.initAsSystem(() => getSql().transactional(() => {
            noteService.createNewNote({
                noteId: channelId, ownerId: userIds.alice, parentNoteId: "root", title: "Shadow", type: "code",
                mime: "application/javascript;env=frontend", content: "return 1;"
            }).note.setLabel("notificationChannel");
        }));
        noteIds.push(channelId);

        expect(await channelIdsOf("alice")).toEqual([]);
        expect((await list("primary")).channels).toMatchObject([ { channelId, kind: "built-in" } ]);
        await raise("Primary's", "primary");
        expect(sentBy(channelId)).toEqual([ "Primary's" ]);

        const countRecords = () => getSql().getValue("SELECT COUNT(*) FROM notification_channel_records");
        const before = countRecords();
        for (const name of [ "alice", "primary" ] as const) {
            expect((await api.delete(`${URL}/unknownChannel/enable`, sessionOf(name))).status).toBe(404);
        }
        expect(countRecords()).toBe(before);
    });

    it("announces a delivery to the browsers of the channel's user, who alone can run it",
        async () => {
            const channelId = createScript("alice");
            expect((await enable("alice", channelId)).body).toMatchObject(
                { channel: { state: "enabled" } });
            await raise("Bob's", "bob");
            await raise("Alice's", "alice");

            const [ message, ...others ] = users.messages("alice", "notification-forward");
            expect(message?.channelId).toBe(channelId);
            expect(others).toEqual([]);
            for (const name of [ "bob", "admin", "primary", "window" ] as const) {
                expect(users.messages(name, "notification-forward"), name).toEqual([]);
            }

            const { deliveryKey } = message;
            const claim = async (name: Connection) =>
                (await api.post<NotificationDeliveryClaimResponse>(`${URL}/deliveries/claim`,
                    { body: { deliveryKey, profileId: name }, ...sessionOf(name) })).body;
            const report = async (name: Connection) =>
                (await api.post(`${URL}/deliveries/result`, {
                    body: { deliveryKey, profileId: "alice", durationMs: 1 }, ...sessionOf(name)
                })).status;
            expect(await claim("bob")).toEqual({ granted: false });
            expect(await claim("window")).toEqual({ granted: false });
            expect(await claim("alice")).toMatchObject(
                { granted: true, payload: { title: "Alice's" } });
            expect(await report("bob")).toBe(404);
            expect(await report("alice")).toBe(204);
        });

    it("skips a frontend delivery while no client of the channel's user is connected",
        async () => {
            const channelId = createScript("alice");
            await enable("alice", channelId);
            users.connected = [ "bob", "primary", "window" ];
            await raise("Alice's", "alice");
            expect(getSql().getColumn("SELECT reason FROM notification_deliveries"))
                .toEqual([ "no-client" ]);
        });

    it("lists and changes only the channels of the user", async () => {
        const ofAlice = createScript("alice");
        const ofPrimary = await createBuiltIn("window", "Of the primary admin");
        expect(cls.initAsSystem(() => getDefinition(ofPrimary)?.userId)).toBe(userIds.primary);
        expect(await channelIdsOf("alice")).toEqual([ ofAlice ]);
        expect(await channelIdsOf("bob")).toEqual([]);
        expect(await channelIdsOf("admin")).toEqual([]);
        expect(await channelIdsOf("primary")).toEqual([ ofPrimary ]);
        expect(await channelIdsOf("window")).toEqual([ ofPrimary ]);

        await enable("alice", ofAlice);
        for (const [ name, channelId ] of [ [ "admin", ofAlice ], [ "bob", ofAlice ],
            [ "window", ofAlice ], [ "admin", ofPrimary ], [ "alice", ofPrimary ] ] as const) {
            const options = { body: {}, ...sessionOf(name) };
            const answers = [
                await api.get(`${URL}/${channelId}/review`, options),
                await api.post(`${URL}/${channelId}/enable`,
                    { ...options, body: { revision: "r", ...SETTINGS } }),
                await api.delete(`${URL}/${channelId}/enable`, options),
                await api.patch(`${URL}/${channelId}/settings`, options),
                await api.get(`${URL}/${channelId}/config-widget`, options),
                await api.post(`${URL}/${channelId}/test`, options)
            ];
            expect(answers.map(({ status }) => status), `${name} on ${channelId}`)
                .toEqual([ 404, 404, 404, 404, 404, 404 ]);
        }
        expect((await list("alice")).channels[0]?.state).toBe("enabled");
        // Another admin finds no channel to edit or delete.
        expect((await api.patch(`${URL}/${ofPrimary}`, { body: {}, ...sessionOf("admin") }))
            .status).toBe(404);
        expect((await api.delete(`${URL}/${ofPrimary}`, sessionOf("admin"))).status).toBe(404);
        expect(await channelIdsOf("primary")).toEqual([ ofPrimary ]);
    });

    it("leaves the built-in channels and the state of forwarding to admins", async () => {
        const session = sessionOf("alice");
        const { types, forwarding } = await list("alice");
        expect({ types, pause: forwarding.pause }).toEqual({ types: [], pause: null });
        expect((await list("admin")).types.map(({ type }) => type)).toContain("spechook");

        const refused = await Promise.all([
            api.post(URL, { body: { type: "spechook", title: "Hook", config: {} }, ...session }),
            api.patch(`${URL}/abc`, { body: {}, ...session }),
            api.delete(`${URL}/abc`, session),
            api.post(`${URL}/resume`, { body: { sendDue: true }, ...session })
        ]);
        expect(refused.map(({ status }) => status)).toEqual([ 403, 403, 403, 403 ]);
    });

    it("never runs the backend script of a member", async () => {
        const channelId = createScript("alice", "backend");
        expect((await list("alice")).channels)
            .toMatchObject([ { channelId, isNotRunnable: true } ]);
        expect((await enable("alice", channelId)).status).not.toBe(200);
    });

    it("tells the user of a channel when it stops", async () => {
        const channelId = createScript("alice");
        await enable("alice", channelId);
        as("alice", () => getSql().transactional(() =>
            becca.getNoteOrThrow(channelId).setContent("return 2;")));
        await vi.advanceTimersByTimeAsync(5000);

        const noticesOf = (name: Connection) =>
            as(name, () => getNotificationService().list()).map(({ link }) => link);
        expect(noticesOf("alice")).toEqual([ `#root/${channelId}` ]);
        expect(noticesOf("primary")).toEqual([]);
    });
});
