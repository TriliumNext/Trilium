import type { WebSocketMessage } from "@triliumnext/commons";
import { getLog, shouldLogMessage, type ClientMessageHandler, type MessagingProvider } from "@triliumnext/core";
import type { IncomingMessage, Server as HttpServer } from "http";
import type express from "express";
import { WebSocket, WebSocketServer } from "ws";

import config from "./config.js";
import { isInteractiveSession } from "./login_session.js";
import { randomString } from "./utils.js";

type SessionParser = (req: IncomingMessage, params: {}, cb: () => void) => void;

/** Whether a token is the page's CSRF token for the request that opened a connection. */
export type CsrfTokenCheck = (req: IncomingMessage, token: unknown) => boolean;

/** The close code of a connection that sent no CSRF token in time, or a wrong one. */
export const CSRF_REFUSED_CLOSE_CODE = 4403;
/** How long a new connection has to send the page's CSRF token. */
const CSRF_TOKEN_DEADLINE_MS = 10 * 1000;

/**
 * A messaging provider that serves clients over the TCP HTTP listener. www.ts passes it the
 * `http.Server`, the session parser and the CSRF token check once it has built them. This module
 * imports neither of the last two: they read the session secret, which needs a started core, and
 * `core_init.ts` loads this module before core starts. www.ts detects this capability via the type
 * guard below rather than a concrete `instanceof`, so a desktop composite that wraps a WS provider
 * qualifies too.
 */
export interface HttpAttachableMessagingProvider extends MessagingProvider {
    attachToHttpServer(
        httpServer: HttpServer,
        sessionParser: express.RequestHandler,
        isValidCsrfToken: CsrfTokenCheck
    ): void;
    /** Asks every client connected over the TCP listener to reload, then closes its connection. */
    disconnectAllClients(reason: string): void;
    /** The same, for the connections of one user, other than those of the session `keptSessionId`. */
    disconnectUserClients(userId: string, reason: string, keptSessionId?: string): void;
    /** The same, for the connections of one session. */
    disconnectSessionClients(sessionId: string, reason: string): void;
}

export function isHttpAttachableMessagingProvider(provider: MessagingProvider): provider is HttpAttachableMessagingProvider {
    return typeof (provider as Partial<HttpAttachableMessagingProvider>).attachToHttpServer === "function";
}

/**
 * WebSocket-based implementation of MessagingProvider.
 *
 * Handles the raw WebSocket transport: server setup, connection management,
 * message serialization, and client tracking.
 *
 * Used directly by the server build, and by the Electron desktop build only when
 * the user has opted into LAN/network access — there it's wrapped in a composite
 * alongside the IPC provider so browser clients get live updates while the trusted
 * renderer keeps talking over IPC. Without that opt-in the desktop binds no WS
 * endpoint. See `apps/desktop/src/composite_messaging_provider.ts`.
 */
interface ClientEntry {
    ws: WebSocket;
    userId?: string;
    sessionId?: string;
}

export default class WebSocketMessagingProvider implements HttpAttachableMessagingProvider {
    private webSocketServer!: WebSocketServer;
    private clientMap = new Map<string, ClientEntry>();
    /** The connections that have not sent their CSRF token yet, which get no messages. */
    private pendingClients = new Map<string, ClientEntry>();
    private clientMessageHandler?: ClientMessageHandler;
    private disconnectHandlers: ((clientId: string) => void)[] = [];

    attachToHttpServer(
        httpServer: HttpServer,
        sessionParser: express.RequestHandler,
        isValidCsrfToken: CsrfTokenCheck
    ) {
        this.webSocketServer = new WebSocketServer({
            verifyClient: (info, done) => {
                sessionParser(info.req as express.Request, {} as express.Response, () => {
                    const allowed = isInteractiveSession((info.req as express.Request).session)
                        || (config.General && config.General.noAuthentication);

                    if (!allowed) {
                        getLog().error("WebSocket connection not allowed: session is not logged in.");
                    }

                    done(allowed);
                });
            },
            server: httpServer
        });

        this.webSocketServer.on("connection", (ws, req) => {
            const id = randomString(10);
            (ws as any).id = id;
            const userId: string | undefined = (req as any).session?.userId;
            let admission: "pending" | "admitted" | "refused" = "pending";
            const entry: ClientEntry = { ws, userId, sessionId: (req as express.Request).sessionID };
            this.pendingClients.set(id, entry);

            // The cookie comes with every page of the site, another port or a sibling subdomain
            // included, so a connection is admitted only once it sends the page's CSRF token.
            const refuse = (reason: string) => {
                admission = "refused";
                getLog().info(`WebSocket connection refused: ${reason}.`);
                ws.close(CSRF_REFUSED_CLOSE_CODE, "CSRF token refused");
            };
            const deadline = setTimeout(
                () => refuse("no CSRF token in time"), CSRF_TOKEN_DEADLINE_MS);

            console.log(`websocket client connected (clientId=${id})`);

            ws.on("error", (error) => {
                // A protocol error on a single connection (e.g. WS_ERR_INVALID_CLOSE_CODE from a
                // malformed close frame sent by a browser going to sleep) emits an "error" event on
                // this socket. Without a listener, Node's EventEmitter rethrows it as an uncaught
                // exception and crashes the whole process. Log and drop the connection instead.
                // https://github.com/TriliumNext/Trilium/issues/9598
                console.error("WebSocket connection error:", error);
                this.removeClient(id);
            });

            ws.on("message", (messageJson) => {
                if (admission === "refused") {
                    return;
                }
                if (admission === "pending") {
                    clearTimeout(deadline);
                    if (!this.pendingClients.delete(id)) {
                        refuse("its session ended");
                    } else if (isValidCsrfToken(req, readCsrfToken(messageJson))) {
                        admission = "admitted";
                        this.clientMap.set(id, entry);
                    } else {
                        refuse("wrong CSRF token");
                    }
                    return;
                }

                void (async () => {
                    try {
                        const message = JSON.parse(messageJson as any);

                        if (this.clientMessageHandler) {
                            await this.clientMessageHandler(id, message);
                        }
                    } catch (e) {
                        // A malformed message (invalid JSON) or a failing handler must not
                        // crash the process via an unhandled rejection on this floating promise.
                        console.error("Failed to process websocket message:", e);
                    }
                })();
            });

            ws.on("close", () => {
                clearTimeout(deadline);
                this.pendingClients.delete(id);
                this.removeClient(id);
            });
        });

        this.webSocketServer.on("error", (error) => {
            // https://github.com/zadam/trilium/issues/3374#issuecomment-1341053765
            console.log(error);
        });
    }

    private removeClient(id: string) {
        if (!this.clientMap.delete(id)) {
            return;
        }
        for (const handler of this.disconnectHandlers) {
            handler(id);
        }
    }

    getClientUserId(clientId: string): string | undefined {
        return this.clientMap.get(clientId)?.userId;
    }

    onClientDisconnected(handler: (clientId: string) => void): void {
        this.disconnectHandlers.push(handler);
    }

    /**
     * Register a handler for incoming client messages.
     */
    setClientMessageHandler(handler: ClientMessageHandler) {
        this.clientMessageHandler = handler;
    }

    sendMessageToAllClients(message: WebSocketMessage): void {
        const jsonStr = JSON.stringify(message);

        if (this.webSocketServer) {
            if (shouldLogMessage(message)) {
                getLog().info(`Sending message to all clients: ${jsonStr}`);
            }

            for (const { ws } of this.clientMap.values()) {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(jsonStr);
                }
            }
        }
    }

    sendMessageToUserClients(userId: string | undefined, message: WebSocketMessage): void {
        const jsonStr = JSON.stringify(message);
        for (const entry of this.clientMap.values()) {
            if (entry.userId === userId && entry.ws.readyState === WebSocket.OPEN) {
                entry.ws.send(jsonStr);
            }
        }
    }

    sendMessageByUser(getMessage: (userId: string | undefined) => WebSocketMessage): void {
        const jsonByUser = new Map<string | undefined, string>();
        // Users with the same access share a message, which is then serialized once.
        const jsonByMessage = new Map<WebSocketMessage, string>();

        for (const { ws, userId } of this.clientMap.values()) {
            if (ws.readyState !== WebSocket.OPEN) {
                continue;
            }

            let jsonStr = jsonByUser.get(userId);
            if (jsonStr === undefined) {
                const message = getMessage(userId);
                jsonStr = jsonByMessage.get(message) ?? JSON.stringify(message);
                jsonByMessage.set(message, jsonStr);
                jsonByUser.set(userId, jsonStr);
            }
            ws.send(jsonStr);
        }
    }

    /**
     * Asks every client to reload, then closes its connection. `verifyClient` checks the session
     * only when a connection opens, so a revoked session keeps receiving messages until then.
     */
    disconnectAllClients(reason: string): void {
        this.pendingClients.clear();
        for (const client of this.webSocketServer?.clients ?? []) {
            this.disconnect(client, reason);
        }
    }

    /** Like {@link disconnectAllClients}, for the connections of one user. */
    disconnectUserClients(userId: string, reason: string, keptSessionId?: string): void {
        for (const [ id, entry ] of [ ...this.pendingClients, ...this.clientMap ]) {
            if (entry.userId !== userId || (keptSessionId && entry.sessionId === keptSessionId)) continue;
            this.pendingClients.delete(id);
            this.disconnect(entry.ws, reason);
        }
    }

    disconnectSessionClients(sessionId: string, reason: string): void {
        for (const [ id, entry ] of [ ...this.pendingClients, ...this.clientMap ]) {
            if (entry.sessionId === sessionId) {
                this.pendingClients.delete(id);
                this.disconnect(entry.ws, reason);
            }
        }
    }

    private disconnect(ws: WebSocket, reason: string) {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "reload-frontend", reason } satisfies WebSocketMessage));
        }
        ws.close();
    }

    sendMessageToClient(clientId: string, message: WebSocketMessage): boolean {
        const entry = this.clientMap.get(clientId);
        if (!entry || entry.ws.readyState !== WebSocket.OPEN) {
            return false;
        }

        entry.ws.send(JSON.stringify(message));
        return true;
    }

    getClientCount(): number {
        return this.clientMap.size;
    }

    getUserClientCount(userId: string | undefined): number {
        return [ ...this.clientMap.values() ].filter((client) => client.userId === userId).length;
    }

    dispose(): void {
        this.webSocketServer?.close();
        this.clientMap.clear();
    }
}

/** The token of a connection's first message, `{ type: "csrf-token", token }`. */
function readCsrfToken(messageJson: unknown): unknown {
    try {
        const message = JSON.parse(String(messageJson));
        return message?.type === "csrf-token" ? message.token : undefined;
    } catch {
        return undefined;
    }
}
