import type { WebSocketMessage } from "@triliumnext/commons";

import options from "./options.js";
import server from "./server.js";
import { subscribeToMessages, unsubscribeToMessage } from "./ws.js";

/** How long a client with a sync server waits for its first sync before it writes its zone. */
const FIRST_SYNC_WAIT_MS = 60_000;

/**
 * Writes the time zone of the browser into `reminderTimeZone` when the option is empty. With a sync
 * server it first waits for a sync to finish, 60 seconds at most, so that a device takes the zone
 * that the others have.
 */
export async function ensureReminderZone() {
    if (options.is("databaseReadonly") || options.get("reminderTimeZone")) {
        return;
    }

    if (options.get("effectiveSyncServerHost")) {
        await waitForSync();
        // `sync-finished` can arrive before `options` holds a zone that the sync brought.
        const stored = await server.get<Record<string, string>>("options");
        if (stored.reminderTimeZone) {
            return;
        }
    }

    await options.save("reminderTimeZone", Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** Resolves when the backend reports a finished sync, or after {@link FIRST_SYNC_WAIT_MS}. */
function waitForSync() {
    return new Promise<void>((resolve) => {
        const finish = () => {
            clearTimeout(timeout);
            unsubscribeToMessage(onMessage);
            resolve();
        };
        const onMessage = (message: WebSocketMessage) => {
            if (message.type === "sync-finished") {
                finish();
            }
        };
        const timeout = setTimeout(finish, FIRST_SYNC_WAIT_MS);
        subscribeToMessages(onMessage);
    });
}
