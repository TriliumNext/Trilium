import type { WebSocketMessage } from "@triliumnext/commons";
import type {
    ReminderNextRequest,
    ReminderNextTimes
} from "@triliumnext/commons/src/lib/reminders/api.js";

import options from "./options.js";
import server from "./server.js";
import { subscribeToMessages, unsubscribeToMessage } from "./ws.js";

type TimeCallback = (timeMs: number | null) => void;

/** How long a client with a sync server waits for its first sync before it writes its zone. */
const FIRST_SYNC_WAIT_MS = 60_000;

/** The notes asked for since the last request, each with the callbacks that wait for its time. */
let askedNotes = new Map<string, TimeCallback[]>();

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

/**
 * The next time at which a reminder of the note notifies, in milliseconds, or `null` when none
 * does. The notes asked for in one task share one request.
 */
export function getNextReminderTime(noteId: string): Promise<number | null> {
    return new Promise((resolve) => {
        if (askedNotes.size === 0) {
            setTimeout(requestNextTimes);
        }
        askedNotes.set(noteId, [ ...(askedNotes.get(noteId) ?? []), resolve ]);
    });
}

/** Requests the next times of the notes asked for, and calls their callbacks with them. */
async function requestNextTimes() {
    const callbacksByNote = askedNotes;
    askedNotes = new Map();
    const request: ReminderNextRequest = { noteIds: [ ...callbacksByNote.keys() ] };
    let times: ReminderNextTimes = {};
    try {
        times = await server.postWithSilentErrors<ReminderNextTimes>("reminders/next", request);
    } catch {
        // A failed request gives every note `null`.
    }

    for (const [ noteId, callbacks ] of callbacksByNote) {
        const time = times[noteId];
        const timeMs = time === undefined ? null : Date.parse(time.replace(" ", "T"));
        for (const callback of callbacks) {
            callback(timeMs);
        }
    }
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
