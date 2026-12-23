/**
 * @module
 *
 * Several users with an open connection each, for the specs of what reaches which user. Standalone
 * has no users, so these specs run on the server alone.
 */
import type { WebSocketMessage } from "@triliumnext/commons";

import * as cls from "../services/context.js";
import { initMessaging, type MessagingProvider } from "../services/messaging/index.js";
import userHomes from "../services/user_homes.js";
import userService from "../services/user_service.js";
import ws from "../services/ws.js";

/** One connection of each user, and one without a user, as the window of the desktop app has. */
export const CONNECTIONS = [ "alice", "bob", "admin", "primary", "window" ] as const;
export type Connection = typeof CONNECTIONS[number];

/** Two members, an admin and the primary admin, and the messages that their clients receive. */
export class UserConnections {

    readonly userIds: Record<Connection, string | undefined> = {
        alice: undefined, bob: undefined, admin: undefined, primary: undefined, window: undefined
    };
    connected: Connection[] = [ ...CONNECTIONS ];
    private received: { name: Connection; message: WebSocketMessage }[] = [];

    /** Creates the users, whose names begin with `prefix`, and connects them. */
    open(prefix: string) {
        const { userIds } = this;
        cls.initAsSystem(() => {
            userIds.alice = userService.createUser(`${prefix}-alice`, null, false);
            userIds.bob = userService.createUser(`${prefix}-bob`, null, false);
            userIds.admin = userService.createUser(`${prefix}-admin`, null, true);
            userIds.primary = userService.getAdminUserId();
            userHomes.ensureUserNotes(userIds.alice, `${prefix}-alice`);
            userHomes.ensureUserNotes(userIds.bob, `${prefix}-bob`);
        });
        initMessaging(this.buildProvider());
        ws.init();
    }

    /** Deletes the users that `open()` created. */
    close() {
        cls.initAsSystem(() => {
            for (const name of [ "alice", "bob", "admin" ] as const) {
                userService.deleteUser(this.getUserId(name));
            }
        });
    }

    forgetMessages() {
        this.received = [];
    }

    /** Runs `run` in a scope of the user of a connection. */
    as<T>(name: Connection, run: () => T): T {
        return cls.initAsUser(this.getUserId(name), run);
    }

    /** The JSON of every message that a connection received. */
    readAll(name: Connection) {
        return JSON.stringify(this.received.filter((entry) => entry.name === name));
    }

    /** The messages of a type that a connection received. */
    messages<K extends WebSocketMessage["type"]>(name: Connection, type: K) {
        return this.received
            .filter((entry) => entry.name === name && entry.message.type === type)
            .map(({ message }) => message) as Extract<WebSocketMessage, { type: K }>[];
    }

    private getUserId(name: Connection) {
        /* v8 ignore next -- only the window has no user, and nothing runs as the window */
        return this.userIds[name] ?? "";
    }

    private buildProvider(): MessagingProvider {
        const { userIds } = this;
        const deliver = (name: Connection, message: WebSocketMessage) =>
            this.received.push({ name, message });
        return {
            /* v8 ignore start -- a message for everyone has specs of its own in ws.spec.ts */
            sendMessageToAllClients: (message) => {
                for (const name of this.connected) {
                    deliver(name, message);
                }
            },
            sendMessageToClient: () => true,
            /* v8 ignore stop */
            sendMessageToUserClients: (userId, message) => {
                for (const name of this.connected) {
                    if (userIds[name] === userId) {
                        deliver(name, message);
                    }
                }
            },
            sendMessageByUser: (getMessage) => {
                for (const name of this.connected) {
                    deliver(name, getMessage(userIds[name]));
                }
            },
            getUserClientCount: (userId) =>
                this.connected.filter((name) => userIds[name] === userId).length,
            getClientCount: () => this.connected.length,
            setClientMessageHandler: () => {}
        };
    }

}
