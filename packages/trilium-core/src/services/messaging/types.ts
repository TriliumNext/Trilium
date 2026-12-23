import type { EntityChange, WebSocketMessage } from "@triliumnext/commons";

/**
 * Handler function for incoming messages from clients.
 */
export type MessageHandler = (message: WebSocketMessage) => void | Promise<void>;

/**
 * Represents a connected client that can receive messages.
 */
export interface MessageClient {
    /** Unique identifier for this client */
    readonly id: string;
    /** Send a message to this specific client */
    send(message: WebSocketMessage): void;
    /** Check if the client is still connected */
    isConnected(): boolean;
}

/**
 * Provider interface for server-to-client messaging.
 *
 * This abstraction allows different transport mechanisms:
 * - WebSocket for traditional server environments
 * - Worker postMessage for browser environments
 * - Mock implementations for testing
 */
/**
 * Handler for incoming client messages. Receives the client ID and the raw parsed message.
 * The message is typed as `any` because clients may send message types (e.g. "log-error",
 * "log-info") that aren't part of the server's WebSocketMessage union.
 */
export type ClientMessageHandler = (clientId: string, message: any) => void | Promise<void>;

export interface MessagingProvider {
    /**
     * Send a message to all connected clients.
     * This is the primary method used by core services like TaskContext.
     */
    sendMessageToAllClients(message: WebSocketMessage): void;

    /**
     * Send a message to a specific client by ID.
     * Returns false if the client is not found or disconnected.
     */
    sendMessageToClient(clientId: string, message: WebSocketMessage): boolean;

    /**
     * Register a handler for incoming client messages.
     */
    setClientMessageHandler(handler: ClientMessageHandler): void;

    /**
     * Subscribe to incoming messages from clients.
     * Returns an unsubscribe function.
     */
    onMessage?(handler: MessageHandler): () => void;

    /**
     * Sends a message only to the connections of a user, or with `undefined` to those without one, as
     * in {@link sendMessageByUser}. Not all transports support per-user routing (e.g. IPC has a
     * single renderer), so this is optional.
     */
    sendMessageToUserClients?(userId: string | undefined, message: WebSocketMessage): void;

    /**
     * Sends each connection the message for its user. `getMessage` runs once per user, and once with
     * `undefined` for the connections without one, which belong to an instance without authentication
     * or to the desktop app.
     */
    sendMessageByUser?(getMessage: (userId: string | undefined) => WebSocketMessage): void;

    /** The user of a connection, for a transport whose connections belong to users. */
    getClientUserId?(clientId: string): string | undefined;

    /** Registers a handler that runs when a connection closes. */
    onClientDisconnected?(handler: (clientId: string) => void): void;

    /**
     * Get the number of connected clients.
     */
    getClientCount?(): number;

    /** The connected clients of a user, or with `undefined` those without one. */
    getUserClientCount?(userId: string | undefined): number;

    /**
     * Called when the provider should clean up resources.
     */
    dispose?(): void;
}

/**
 * Extended interface for server-side messaging with entity change support.
 * This is used by the WebSocket implementation to handle entity sync.
 */
export interface ServerMessagingProvider extends MessagingProvider {
    /**
     * Send entity changes to all clients (for frontend-update messages).
     */
    sendEntityChangesToAllClients(entityChanges: EntityChange[]): void;

    /**
     * Set the last synced push ID for sync status messages.
     */
    setLastSyncedPush(entityChangeId: number): void;

    /**
     * Notify clients that sync pull is in progress.
     */
    syncPullInProgress(): void;

    /**
     * Notify clients that sync push is in progress.
     */
    syncPushInProgress(): void;

    /**
     * Notify clients that sync has finished.
     */
    syncFinished(): void;

    /**
     * Notify clients that sync has failed.
     */
    syncFailed(): void;

    /**
     * Request all clients to reload their frontend.
     */
    reloadFrontend(reason: string): void;
}
