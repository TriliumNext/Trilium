/**
 * @module
 *
 * The list of reminders of the backend (`POST /api/reminders/list`): a page of entries with their
 * notes loaded into froca, and the time until the clock alone can change the page. A request can
 * wait minutes for the build of the index, so the load sends the same body again after a while
 * and takes the first answer of any of its requests.
 */

import {
    REMINDER_API_ERROR_CODES,
    type ReminderListEntry,
    type ReminderListPage,
    type ReminderListRequest,
    type ReminderListStatus
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { readRefusalCode } from "@triliumnext/commons/src/lib/utils.js";

import appContext from "../components/app_context.js";
import froca from "./froca.js";
import server from "./server.js";

/** The longest wait of one request on its transport. */
export const LIST_TIMEOUT_MS = 5 * 60_000;
/** How long a load waits for an answer before it sends the same body again. */
export const LIST_WAIT_MS = 4 * 60_000;
/** The most requests of one load. */
export const LIST_REQUESTS = 4;
/** The longest delay that `setTimeout()` keeps. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** An entry of the list, with its times in milliseconds. */
export interface ReminderListItem
    extends Omit<ReminderListEntry, "time" | "snoozedUntil" | "otherEdge"> {
    timeMs: number;
    snoozedUntilMs: number | null;
    otherEdge: { id: string; timeMs: number; status: ReminderListStatus } | null;
}

/** A page of the list, with its times in milliseconds. */
export interface ReminderListPageInfo
    extends Omit<ReminderListPage, "entries" | "anchor" | "validUntil" | "evaluatedAt"> {
    entries: ReminderListItem[];
    anchorMs: number;
    /** The anchor as the page wrote it, which a page in the other direction takes. */
    anchor: string;
    validUntilMs: number | null;
    evaluatedAtMs: number;
    /** `performance.now()` when the answer came, before its notes were loaded into froca. */
    receivedAtMs: number;
    /** The subtree that the load resolved; a load in the other direction takes it. */
    ancestorNoteId: string;
}

const SILENCE = {
    silentBadRequest: true, silentNotFound: true, silentConflict: true,
    silentInternalServerError: true
};

/**
 * Reads one page of the list, and loads the notes of its entries into froca. A note that the
 * backend deleted meanwhile makes it ask for the same page once more.
 *
 * @throws Error the code of a refusal, `timeout` without an answer, `notes-changed` for a note
 *     missing twice, or the reason of an abort of `signal`.
 */
export async function loadReminderList(
    request: ReminderListRequest, signal?: AbortSignal
): Promise<ReminderListPageInfo> {
    const ancestorNoteId = resolveSubtree(request);
    const body: ReminderListRequest = { ...request, ancestorNoteId };
    let answer = await requestPage(body, signal);
    if (!await hasEveryNote(answer.page)) {
        answer = await requestPage({ ...body, anchor: answer.page.anchor }, signal);
        if (!await hasEveryNote(answer.page)) {
            throw new Error("notes-changed");
        }
    }
    return toPageInfo(answer.page, answer.receivedAtMs, ancestorNoteId);
}

/**
 * Counts the entries that the list has in a day (`YYYY-MM-DD`), month (`YYYY-MM`) or year
 * (`YYYY`), in every status and in the subtree of the active tab.
 */
export async function countReminders(period: string, signal?: AbortSignal) {
    const { counts } = await loadReminderList({ period, statuses: [] }, signal);
    return counts.upcoming + counts.overdue + counts.dismissed + counts.off;
}

/**
 * The time until the page's `validUntil` on the backend: from `evaluatedAtMs` to `validUntilMs`,
 * less the time since the answer came, from 0 to `MAX_TIMER_DELAY_MS`; `null` without one.
 */
export function getRefreshDelay(page: ReminderListPageInfo): number | null {
    if (page.validUntilMs === null) {
        return null;
    }
    const sinceAnswerMs = performance.now() - page.receivedAtMs;
    const delayMs = page.validUntilMs - page.evaluatedAtMs - sinceAnswerMs;
    return Math.min(MAX_TIMER_DELAY_MS, Math.max(0, delayMs));
}

/** The subtree of a load: the request's, else the whole tree or the hoisted note of the tab. */
function resolveSubtree(request: ReminderListRequest) {
    if (request.ancestorNoteId !== undefined) {
        return request.ancestorNoteId;
    }
    if (request.ignoreHoistedNote) {
        return "root";
    }
    return appContext.tabManager?.getActiveContext()?.hoistedNoteId ?? "root";
}

/**
 * Sends the body, and again `LIST_WAIT_MS` after each request without an answer, up to
 * `LIST_REQUESTS` requests, and settles at the first answer of any of them. A failure of the
 * transport rejects only while no other request is out.
 */
function requestPage(
    body: ReminderListRequest, signal?: AbortSignal
): Promise<{ page: ReminderListPage; receivedAtMs: number }> {
    return new Promise((resolve, reject) => {
        let isSettled = false;
        let pending = 0;
        let sent = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const settle = (outcome: () => void) => {
            if (isSettled) {
                return;
            }
            isSettled = true;
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            outcome();
        };
        const onAbort = () => settle(() => reject(signal?.reason));
        const send = () => {
            sent++;
            pending++;
            server.postWithTimeout<ReminderListPage>("reminders/list", LIST_TIMEOUT_MS, body,
                undefined, SILENCE)
                .then((page) => settle(() => resolve({ page, receivedAtMs: performance.now() })))
                .catch((error: unknown) => {
                    pending--;
                    if (isRouteAnswer(error)) {
                        settle(() => reject(new Error(
                            readRefusalCode(error, REMINDER_API_ERROR_CODES, "internal"))));
                    } else if (pending === 0) {
                        settle(() => reject(error instanceof Error
                            ? error
                            : new Error(String(error))));
                    }
                });
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (sent < LIST_REQUESTS) {
                    send();
                } else {
                    settle(() => reject(new Error("timeout")));
                }
            }, LIST_WAIT_MS);
        };

        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        signal?.addEventListener("abort", onAbort);
        send();
    });
}

/** Whether a rejection is an answer of the route: a body with a code or a message. */
function isRouteAnswer(error: unknown) {
    if (typeof error !== "string") {
        return false;
    }
    try {
        const body = JSON.parse(error) as unknown;
        return typeof body === "object" && body !== null && ("code" in body || "message" in body);
    } catch {
        return false;
    }
}

/** Loads the notes of a page into froca; `false` when the backend no longer has one of them. */
async function hasEveryNote(page: ReminderListPage) {
    const noteIds = [ ...new Set(page.entries.map(({ noteId }) => noteId)) ];
    const notes = await froca.getNotes(noteIds, true);
    const found = new Set(notes.map(({ noteId }) => noteId));
    return noteIds.every((noteId) => found.has(noteId));
}

function toPageInfo(
    page: ReminderListPage, receivedAtMs: number, ancestorNoteId: string
): ReminderListPageInfo {
    const { entries, anchor, validUntil, evaluatedAt, ...rest } = page;
    return {
        ...rest,
        entries: entries.map(toItem),
        anchor,
        anchorMs: parseUtcTime(anchor),
        validUntilMs: validUntil === undefined ? null : parseUtcTime(validUntil),
        evaluatedAtMs: parseUtcTime(evaluatedAt),
        receivedAtMs,
        ancestorNoteId
    };
}

function toItem(entry: ReminderListEntry): ReminderListItem {
    const { time, snoozedUntil, otherEdge, ...rest } = entry;
    return {
        ...rest,
        timeMs: parseUtcTime(time),
        snoozedUntilMs: snoozedUntil === undefined ? null : parseUtcTime(snoozedUntil),
        otherEdge: otherEdge
            ? { id: otherEdge.id, timeMs: parseUtcTime(otherEdge.time), status: otherEdge.status }
            : null
    };
}

/** A time of the list, such as `2027-03-16 07:00:00.000Z`, in milliseconds. */
function parseUtcTime(time: string) {
    return Date.parse(time.replace(" ", "T"));
}
