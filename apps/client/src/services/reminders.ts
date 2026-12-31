import type { WebSocketMessage } from "@triliumnext/commons";
import type {
    ReminderStatus,
    ReminderStatuses,
    ReminderStatusInfo,
    ReminderStatusRequest
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { DEFAULT_REMINDER_CLASS } from "@triliumnext/commons/src/lib/reminders/classes.js";

import { formatDateTime } from "../utils/formatters.js";
import options from "./options.js";
import { REMINDER_CLASS_CAPTIONS } from "./reminder_classes.js";
import server from "./server.js";
import { subscribeToMessages, unsubscribeToMessage } from "./ws.js";

/** The status of a note's reminders that the reminder icon of the tree shows. */
export interface NoteReminderStatus {
    status: ReminderStatus;
    /** When the notification of the status is due, with the end of its snooze or its Dismiss. */
    tooltip: string;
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

/** Settles once the calls of the last request have their answers. */
let lastAnswered: Promise<void> = Promise.resolve();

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
 * notes asked for in one task share one request, and the calls of a request get their answers after
 * those of the request before it. Rejects when the request fails.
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
function requestStatuses() {
    const waitersByNote = askedNotes;
    askedNotes = new Map();
    const request: ReminderStatusRequest = { noteIds: [ ...waitersByNote.keys() ] };
    const response = server.postWithSilentErrors<ReminderStatuses>("reminders/status", request);
    lastAnswered = answerWaiters(waitersByNote, response, lastAnswered);
}

/** Gives the waiters the statuses of `response`, or its error, once `earlier` has settled. */
async function answerWaiters(
    waitersByNote: Map<string, StatusWaiter[]>,
    response: Promise<ReminderStatuses>,
    earlier: Promise<void>
) {
    let statuses: ReminderStatuses;
    try {
        statuses = await response;
    } catch (error) {
        await earlier;
        for (const waiter of [ ...waitersByNote.values() ].flat()) {
            waiter.reject(error);
        }
        return;
    }

    await earlier;
    for (const [ noteId, waiters ] of waitersByNote) {
        const status = toNoteStatus(statuses[noteId]);
        for (const waiter of waiters) {
            waiter.resolve(status);
        }
    }
}

/** A status of the route as the icon shows it, or `null` for a note that the route left out. */
function toNoteStatus(info: ReminderStatusInfo | undefined): NoteReminderStatus | null {
    return info ? { status: info.status, tooltip: describeStatus(info) } : null;
}

function describeStatus({ class: reminderClass, status, time, until }: ReminderStatusInfo) {
    const captions = REMINDER_CLASS_CAPTIONS[reminderClass ?? DEFAULT_REMINDER_CLASS.name];
    const times = { time: formatUtcTime(time) };
    if (status === "snoozed" && until !== undefined) {
        return captions.treeTooltipSnoozed({ ...times, until: formatUtcTime(until) });
    }
    return status === "dismissed"
        ? captions.treeTooltipDismissed(times)
        : captions.treeTooltip(times);
}

/** A time of the reminder routes, such as `2026-12-20 08:00:00.000Z`, on the user's clock. */
function formatUtcTime(time: string) {
    return formatDateTime(Date.parse(time.replace(" ", "T")), "medium", "short");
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
