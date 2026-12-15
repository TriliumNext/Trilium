import type { WebSocketMessage } from "@triliumnext/commons";
import type {
    ReminderStatus,
    ReminderStatuses,
    ReminderStatusInfo,
    ReminderStatusRequest
} from "@triliumnext/commons/src/lib/reminders/api.js";

import options from "./options.js";
import server from "./server.js";
import { subscribeToMessages, unsubscribeToMessage } from "./ws.js";

/** The status of a note's reminders that the reminder icon of the tree shows. */
export interface NoteReminderStatus {
    status: ReminderStatus;
    /** When the notification of the status is due: the next one, or the one that came. */
    timeMs: number;
    /** When its snooze ends; `null` for every status but `snoozed`. */
    untilMs: number | null;
}

/** The callbacks of one call of `getReminderStatus()`. */
interface StatusWaiter {
    resolve(status: NoteReminderStatus | null): void;
    reject(error: unknown): void;
}

/** How long a client with a sync server waits for its first sync before it writes its zone. */
const FIRST_SYNC_WAIT_MS = 60_000;

/** The notes asked for since the last request, each with the calls that wait for its status. */
let askedNotes = new Map<string, StatusWaiter[]>();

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
 * The status of the note's reminders, or `null` when none of them notified or ever notifies. The
 * notes asked for in one task share one request. Rejects when the request fails.
 */
export function getReminderStatus(noteId: string): Promise<NoteReminderStatus | null> {
    return new Promise((resolve, reject) => {
        if (askedNotes.size === 0) {
            setTimeout(requestStatuses);
        }
        askedNotes.set(noteId, [ ...(askedNotes.get(noteId) ?? []), { resolve, reject } ]);
    });
}

/** Requests the statuses of the notes asked for, and gives them to the calls that wait. */
async function requestStatuses() {
    const waitersByNote = askedNotes;
    askedNotes = new Map();
    const request: ReminderStatusRequest = { noteIds: [ ...waitersByNote.keys() ] };
    let statuses: ReminderStatuses;
    try {
        statuses = await server.postWithSilentErrors<ReminderStatuses>("reminders/status", request);
    } catch (error) {
        for (const waiter of [ ...waitersByNote.values() ].flat()) {
            waiter.reject(error);
        }
        return;
    }

    for (const [ noteId, waiters ] of waitersByNote) {
        const status = toNoteStatus(statuses[noteId]);
        for (const waiter of waiters) {
            waiter.resolve(status);
        }
    }
}

/** A status of the route with its times in milliseconds, or `null` for a note it left out. */
function toNoteStatus(info: ReminderStatusInfo | undefined): NoteReminderStatus | null {
    if (!info) {
        return null;
    }
    return {
        status: info.status,
        timeMs: parseUtcTime(info.time),
        untilMs: info.until === undefined ? null : parseUtcTime(info.until)
    };
}

/** A time of the reminder routes, such as `2026-12-20 08:00:00.000Z`, in milliseconds. */
function parseUtcTime(time: string) {
    return Date.parse(time.replace(" ", "T"));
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
