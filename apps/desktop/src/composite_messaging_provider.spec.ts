import type { WebSocketMessage } from "@triliumnext/commons";
import type { ClientMessageHandler } from "@triliumnext/core";
import type WebSocketMessagingProvider from "@triliumnext/server/src/services/ws_messaging_provider.js";
import type express from "express";
import type { Server as HttpServer } from "http";
import { describe, expect, it, vi } from "vitest";

import CompositeMessagingProvider from "./composite_messaging_provider.js";
import type IpcMessagingProvider from "./ipc_messaging_provider.js";

/** Minimal stand-in for one leg of the composite that records interactions and
 *  lets the test drive the registered client-message handler. */
function makeFakeLeg() {
    let handler: ClientMessageHandler | undefined;
    return {
        setClientMessageHandler: vi.fn((h: ClientMessageHandler) => { handler = h; }),
        sendMessageToAllClients: vi.fn(),
        sendMessageByUser: vi.fn(),
        sendMessageToUserClients: vi.fn(),
        sendMessageToClient: vi.fn(() => true),
        getClientCount: vi.fn(() => 0),
        getUserClientCount: vi.fn((_userId: string | undefined) => 0),
        dispose: vi.fn(),
        attachToHttpServer: vi.fn(),
        disconnectAllClients: vi.fn(),
        disconnectUserClients: vi.fn(),
        disconnectSessionClients: vi.fn(),
        /** Simulate an inbound message arriving on this transport. */
        emit(id: string, message: unknown) { void handler?.(id, message); }
    };
}

const MESSAGE = { type: "ping" } as unknown as WebSocketMessage;

function build() {
    const ipc = makeFakeLeg();
    const ws = makeFakeLeg();
    const composite = new CompositeMessagingProvider(
        ipc as unknown as IpcMessagingProvider,
        ws as unknown as WebSocketMessagingProvider
    );
    return { ipc, ws, composite };
}

describe("CompositeMessagingProvider", () => {
    it("namespaces inbound client IDs per transport", () => {
        const { ipc, ws, composite } = build();
        const received: Array<[string, unknown]> = [];
        composite.setClientMessageHandler((id, msg) => { received.push([id, msg]); });

        ipc.emit("5", MESSAGE);
        ws.emit("abc123", MESSAGE);

        expect(received).toEqual([
            ["ipc:5", MESSAGE],
            ["ws:abc123", MESSAGE]
        ]);
    });

    it("broadcasts to both transports", () => {
        const { ipc, ws, composite } = build();
        composite.sendMessageToAllClients(MESSAGE);

        expect(ipc.sendMessageToAllClients).toHaveBeenCalledWith(MESSAGE);
        expect(ws.sendMessageToAllClients).toHaveBeenCalledWith(MESSAGE);
    });

    it("sends the renderer the message without a user, and lets the WebSocket leg ask for each user", () => {
        const { ipc, ws, composite } = build();
        const getMessage = vi.fn(() => MESSAGE);
        composite.sendMessageByUser(getMessage);

        expect(getMessage.mock.calls).toEqual([ [ undefined ] ]);
        expect(ipc.sendMessageToAllClients).toHaveBeenCalledWith(MESSAGE);
        expect(ws.sendMessageByUser).toHaveBeenCalledWith(getMessage);
    });

    it("sends a user's message only to browser clients, and one without a user to the renderer too", () => {
        const { ipc, ws, composite } = build();

        composite.sendMessageToUserClients("alice", MESSAGE);
        expect(ws.sendMessageToUserClients.mock.calls).toEqual([ [ "alice", MESSAGE ] ]);
        expect(ipc.sendMessageToAllClients).not.toHaveBeenCalled();

        composite.sendMessageToUserClients(undefined, MESSAGE);
        expect(ws.sendMessageToUserClients).toHaveBeenLastCalledWith(undefined, MESSAGE);
        expect(ipc.sendMessageToAllClients).toHaveBeenCalledWith(MESSAGE);
    });

    it("routes a per-client reply back over the transport it arrived on", () => {
        const { ipc, ws, composite } = build();

        expect(composite.sendMessageToClient("ipc:5", MESSAGE)).toBe(true);
        expect(ipc.sendMessageToClient).toHaveBeenCalledWith("5", MESSAGE);
        expect(ws.sendMessageToClient).not.toHaveBeenCalled();

        expect(composite.sendMessageToClient("ws:abc123", MESSAGE)).toBe(true);
        expect(ws.sendMessageToClient).toHaveBeenCalledWith("abc123", MESSAGE);
    });

    it("returns false for an unroutable client ID without touching either leg", () => {
        const { ipc, ws, composite } = build();

        expect(composite.sendMessageToClient("bogus", MESSAGE)).toBe(false);
        expect(ipc.sendMessageToClient).not.toHaveBeenCalled();
        expect(ws.sendMessageToClient).not.toHaveBeenCalled();
    });

    it("sums client counts and disposes both legs", () => {
        const { ipc, ws, composite } = build();
        ipc.getClientCount.mockReturnValue(2);
        ws.getClientCount.mockReturnValue(3);

        expect(composite.getClientCount()).toBe(5);

        composite.dispose();
        expect(ipc.dispose).toHaveBeenCalled();
        expect(ws.dispose).toHaveBeenCalled();
    });

    it("counts the renderer only among the clients without a user", () => {
        const { ipc, ws, composite } = build();
        ipc.getClientCount.mockReturnValue(2);
        ws.getUserClientCount.mockImplementation((userId) => userId === "alice" ? 3 : 4);

        expect(composite.getUserClientCount("alice")).toBe(3);
        expect(composite.getUserClientCount(undefined)).toBe(6);
    });

    it("attaches only the WebSocket leg to the HTTP server", () => {
        const { ipc, ws, composite } = build();
        const httpServer = {} as unknown as HttpServer;
        const sessionParser = (() => {}) as unknown as express.RequestHandler;
        const isValidCsrfToken = () => true;

        composite.attachToHttpServer(httpServer, sessionParser, isValidCsrfToken);

        expect(ws.attachToHttpServer)
            .toHaveBeenCalledWith(httpServer, sessionParser, isValidCsrfToken);
        expect(ipc.attachToHttpServer).not.toHaveBeenCalled();
    });

    it("disconnects only the WebSocket leg's clients", () => {
        const { ipc, ws, composite } = build();

        composite.disconnectAllClients("restarting");
        composite.disconnectUserClients("user1", "deleted", "kept-session");
        composite.disconnectSessionClients("ended-session", "logged out");

        expect(ws.disconnectAllClients).toHaveBeenCalledWith("restarting");
        expect(ipc.disconnectAllClients).not.toHaveBeenCalled();
        expect(ws.disconnectUserClients).toHaveBeenCalledWith("user1", "deleted", "kept-session");
        expect(ipc.disconnectUserClients).not.toHaveBeenCalled();
        expect(ws.disconnectSessionClients).toHaveBeenCalledWith("ended-session", "logged out");
        expect(ipc.disconnectSessionClients).not.toHaveBeenCalled();
    });
});
