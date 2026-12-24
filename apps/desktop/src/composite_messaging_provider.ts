import type { WebSocketMessage } from "@triliumnext/commons";
import type { ClientMessageHandler, MessagingProvider } from "@triliumnext/core";
import type WebSocketMessagingProvider from "@triliumnext/server/src/services/ws_messaging_provider.js";
import type { CsrfTokenCheck } from "@triliumnext/server/src/services/ws_messaging_provider.js";
import type express from "express";
import type { Server as HttpServer } from "http";

import type IpcMessagingProvider from "./ipc_messaging_provider.js";

// Client IDs are namespaced per transport so a per-client reply is routed back over
// the same transport it arrived on. The IPC provider keys clients by numeric
// webContents id and the WS provider by a random string, so these prefixes are the
// only thing that reliably disambiguates them.
const IPC_PREFIX = "ipc:";
const WS_PREFIX = "ws:";

/**
 * Fans server→client messaging out across BOTH transports the desktop can serve:
 *  - the Electron-IPC channel to the trusted renderer window(s), and
 *  - a WebSocket endpoint on the TCP HTTP listener for browser clients.
 *
 * The WS half exists only when the user has opted into LAN/network access (see
 * `apps/desktop/src/main.ts`); without it the desktop uses `IpcMessagingProvider`
 * alone and no WS port is bound. www.ts hands this provider the `http.Server` via
 * `attachToHttpServer()` (detected through the HttpAttachable capability), which we
 * forward to the wrapped WS provider.
 */
export default class CompositeMessagingProvider implements MessagingProvider {
    constructor(
        private readonly ipc: IpcMessagingProvider,
        private readonly ws: WebSocketMessagingProvider
    ) {}

    attachToHttpServer(
        httpServer: HttpServer,
        sessionParser: express.RequestHandler,
        isValidCsrfToken: CsrfTokenCheck
    ): void {
        this.ws.attachToHttpServer(httpServer, sessionParser, isValidCsrfToken);
    }

    disconnectAllClients(reason: string): void {
        this.ws.disconnectAllClients(reason);
    }

    disconnectUserClients(userId: string, reason: string, keptSessionId?: string): void {
        this.ws.disconnectUserClients(userId, reason, keptSessionId);
    }

    disconnectSessionClients(sessionId: string, reason: string): void {
        this.ws.disconnectSessionClients(sessionId, reason);
    }

    setClientMessageHandler(handler: ClientMessageHandler): void {
        this.ipc.setClientMessageHandler((id, message) => handler(`${IPC_PREFIX}${id}`, message));
        this.ws.setClientMessageHandler((id, message) => handler(`${WS_PREFIX}${id}`, message));
    }

    sendMessageToAllClients(message: WebSocketMessage): void {
        this.ipc.sendMessageToAllClients(message);
        this.ws.sendMessageToAllClients(message);
    }

    sendMessageToUserClients(userId: string | undefined, message: WebSocketMessage): void {
        if (userId === undefined) {
            this.ipc.sendMessageToAllClients(message);
        }
        this.ws.sendMessageToUserClients(userId, message);
    }

    sendMessageByUser(getMessage: (userId: string | undefined) => WebSocketMessage): void {
        this.ipc.sendMessageToAllClients(getMessage(undefined));
        this.ws.sendMessageByUser(getMessage);
    }

    sendMessageToClient(clientId: string, message: WebSocketMessage): boolean {
        if (clientId.startsWith(IPC_PREFIX)) {
            return this.ipc.sendMessageToClient(clientId.slice(IPC_PREFIX.length), message);
        }
        if (clientId.startsWith(WS_PREFIX)) {
            return this.ws.sendMessageToClient(clientId.slice(WS_PREFIX.length), message);
        }
        return false;
    }

    getClientCount(): number {
        // Both concrete legs implement these unconditionally, so no optional-call guard.
        return this.ipc.getClientCount() + this.ws.getClientCount();
    }

    getUserClientCount(userId: string | undefined): number {
        const ofWindows = userId === undefined ? this.ipc.getClientCount() : 0;
        return ofWindows + this.ws.getUserClientCount(userId);
    }

    dispose(): void {
        this.ipc.dispose();
        this.ws.dispose();
    }
}
