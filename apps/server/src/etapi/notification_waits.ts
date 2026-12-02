/**
 * @module
 *
 * The long poll of the notification list. A request with the version of its selection and a time
 * to wait gets an answer when the selection has another version, and 204 when the time ends. One
 * read of the view serves every waiting request until `getViewStamp()` shows a change.
 */
import type { NotificationFilter, TriliumNotification } from "@triliumnext/commons";
import { matchesNotificationFilter } from "@triliumnext/commons/src/lib/notification_rules.js";
import { cls, utils } from "@triliumnext/core";
import { logRouteFailure } from "@triliumnext/core/src/routes/api/notifications.js";
import type NotificationService from "@triliumnext/core/src/services/notifications/service.js";
import type { ViewStamp } from "@triliumnext/core/src/services/notifications/service.js";
import type { Response } from "express";

import eu from "./etapi_utils.js";
import mappers from "./mappers.js";

/** A notification of a list answer: its JSON in the answer, and the hash of that JSON. */
export interface ListEntry {
    /** The fields that `matchesNotificationFilter()` reads. */
    fields: Pick<TriliumNotification, "tag" | "category" | "state">;
    json: string;
    hash: string;
}

/** A request of the list that waits for another version of its selection. */
export interface WaitRequest {
    res: Response;
    filter: NotificationFilter;
    /** The version of the selection that the caller has. */
    version: string;
    waitMs: number;
    /** The token of the request, `null` without one. `TOKEN_WAIT_LIMIT` applies to each token. */
    tokenId: string | null;
    /** The `Authorization` header, which is checked again before the answer. */
    authorization: string | undefined;
}

export interface NotificationWaitsDependencies {
    getService(): Pick<NotificationService, "getViewStamp" | "list" | "subscribeToChanges">;
    /** The refusal of a request with this header that can no longer read the list, or `null`. */
    checkAccess(authorization: string | undefined): Refusal | null;
}

type Refusal = InstanceType<typeof eu.EtapiError>;

interface Waiter extends WaitRequest {
    /** The latest time of the answer, on the monotonic clock. */
    deadline: number;
    onClose(): void;
}

/** The view as it was read last, with the stamp of that read. */
interface KeptList {
    stamp: ViewStamp;
    entries: ListEntry[];
}

/** The entries of a selection, and their version. */
interface Selection {
    entries: ListEntry[];
    version: string;
}

/** The most waiting requests of one token, and of the server. */
const TOKEN_WAIT_LIMIT = 10;
const SERVER_WAIT_LIMIT = 100;
/** The time from the first change of a burst to the comparison of the waiting requests. */
const WAKE_DELAY_MS = 100;

export default class NotificationWaits {

    private readonly dependencies: NotificationWaitsDependencies;
    private readonly waiters = new Set<Waiter>();
    private kept: KeptList | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** When the waiting requests are compared after a change, on the monotonic clock. */
    private wakeAt: number | null = null;
    /** Ends the subscription to the changes of the service, `null` while no request waits. */
    private unsubscribe: (() => void) | null = null;

    constructor(dependencies: NotificationWaitsDependencies) {
        this.dependencies = dependencies;
    }

    /**
     * Answers a request at once when its selection has another version than the one of the
     * request, and keeps it waiting otherwise.
     *
     * @throws EtapiError `NOTIFICATION_WAIT_LIMIT` at a bound, with a `Retry-After` header.
     */
    wait(request: WaitRequest, nowMs: number) {
        const selection = this.select(request.filter, nowMs, new Map());
        if (selection.version !== request.version) {
            sendList(request.res, selection.entries, selection.version);
            return;
        }

        this.checkBounds(request);
        const waiter: Waiter = {
            ...request,
            deadline: performance.now() + request.waitMs,
            onClose: () => {
                this.remove(waiter);
                this.arm();
            }
        };
        request.res.on("close", waiter.onClose);
        this.subscribe();
        this.waiters.add(waiter);
        this.arm();
    }

    private subscribe() {
        this.unsubscribe ??= this.dependencies.getService()
            .subscribeToChanges(() => this.onChange());
    }

    /** Sets the comparison of the waiting requests for 100 ms after the first change of a burst. */
    private onChange() {
        if (this.waiters.size > 0 && this.wakeAt === null) {
            this.wakeAt = performance.now() + WAKE_DELAY_MS;
            this.arm();
        }
    }

    /**
     * Refuses a request when its token or the server has reached its limit of waiting requests.
     * `Retry-After` is the time to the earliest deadline of the full limit, or the later of the
     * two when both are full: a free place of the server does not help a token at its limit.
     */
    private checkBounds(request: WaitRequest) {
        const waiters = [ ...this.waiters ];
        const ofToken = waiters.filter(({ tokenId }) => tokenId === request.tokenId);
        const isTokenFull = ofToken.length >= TOKEN_WAIT_LIMIT;
        const isServerFull = waiters.length >= SERVER_WAIT_LIMIT;
        if (!isTokenFull && !isServerFull) {
            return;
        }

        let freeAt = 0;
        if (isTokenFull) {
            freeAt = getEarliestDeadline(ofToken);
        }
        if (isServerFull) {
            freeAt = Math.max(freeAt, getEarliestDeadline(waiters));
        }
        const seconds = Math.max(1, Math.ceil((freeAt - performance.now()) / 1000));
        request.res.set("Retry-After", String(seconds));
        throw new eu.EtapiError(429, "NOTIFICATION_WAIT_LIMIT",
            "Too many requests are waiting for a change of the notifications. Try again later.");
    }

    /**
     * Sets the one timer for the next wake, moment of the view or deadline. Without a waiting
     * request, it ends the subscription instead.
     */
    private arm() {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        if (this.waiters.size === 0) {
            this.wakeAt = null;
            this.unsubscribe?.();
            this.unsubscribe = null;
            return;
        }

        const monotonicNow = performance.now();
        const delays = [ ...this.waiters ].map(({ deadline }) => deadline - monotonicNow);
        if (this.wakeAt !== null) {
            delays.push(this.wakeAt - monotonicNow);
        }
        const momentMs = this.kept?.stamp.validUntilMs ?? null;
        if (momentMs !== null) {
            delays.push(momentMs - Date.now());
        }
        this.timer = setTimeout(() => this.onTimer(), Math.max(0, Math.ceil(Math.min(...delays))));
    }

    /**
     * Compares every waiting request after a change, and when the wall clock leaves the span of
     * the kept list; otherwise the requests whose deadline came.
     */
    private onTimer() {
        this.timer = null;
        const nowMs = Date.now();
        const monotonicNow = performance.now();
        const isWake = (this.wakeAt !== null && monotonicNow >= this.wakeAt)
            || (this.kept !== null && !isWithinSpan(this.kept.stamp, nowMs));
        if (isWake) {
            this.wakeAt = null;
        }

        const concerned = [ ...this.waiters ]
            .filter(({ deadline }) => isWake || monotonicNow >= deadline);
        this.answer(concerned, nowMs, monotonicNow);
        this.arm();
    }

    /**
     * Answers each request that lost its access, whose selection has another version, or whose
     * deadline came. A read or a check that throws ends the requests left with 500, logged once.
     */
    private answer(concerned: Waiter[], nowMs: number, monotonicNow: number) {
        const selections = new Map<string, Selection>();
        try {
            for (const waiter of concerned) {
                const refusal = this.dependencies.checkAccess(waiter.authorization);
                if (refusal) {
                    this.remove(waiter);
                    eu.sendError(waiter.res, refusal.statusCode, refusal.code, refusal.message);
                    continue;
                }

                const selection = this.select(waiter.filter, nowMs, selections);
                if (selection.version !== waiter.version) {
                    this.remove(waiter);
                    sendList(waiter.res, selection.entries, selection.version);
                } else if (monotonicNow >= waiter.deadline) {
                    this.remove(waiter);
                    sendUnchanged(waiter.res);
                }
            }
        } catch (e) {
            logRouteFailure(e);
            for (const waiter of concerned) {
                if (!waiter.res.headersSent) {
                    this.remove(waiter);
                    eu.sendError(waiter.res, 500, eu.GENERIC_CODE, "internal");
                }
            }
        }
    }

    /** The selection of a filter, cut once for each distinct filter of a comparison. */
    private select(filter: NotificationFilter, nowMs: number, selections: Map<string, Selection>) {
        const key = JSON.stringify([ filter.tag, filter.category, filter.state ]);
        let selection = selections.get(key);
        if (!selection) {
            const entries = this.getKept(nowMs).entries
                .filter(({ fields }) => matchesNotificationFilter(fields, filter));
            selection = { entries, version: getListVersion(entries) };
            selections.set(key, selection);
        }
        return selection;
    }

    /** The kept list, read again when `getViewStamp()` shows a change since the last read. */
    private getKept(nowMs: number): KeptList {
        const service = this.dependencies.getService();
        return cls.init(() => {
            const stamp = service.getViewStamp({ nowMs });
            if (!this.kept || this.kept.stamp.seq !== stamp.seq
                || !isWithinSpan(this.kept.stamp, nowMs)) {
                const view = service.list(undefined, { isPublicOnly: true, nowMs });
                this.kept = { stamp, entries: view.map(toListEntry) };
            }
            return this.kept;
        });
    }

    private remove(waiter: Waiter) {
        this.waiters.delete(waiter);
        waiter.res.off("close", waiter.onClose);
    }

}

/** A notification as JSON of a list answer, with the hash of that JSON. */
export function toListEntry(notification: TriliumNotification): ListEntry {
    const json = JSON.stringify(mappers.mapNotificationToPojo(notification));
    const { tag, category, state } = notification;
    return { fields: { tag, category, state }, json, hash: utils.hashedBlobId(json) };
}

/**
 * The version of a list answer: the hash of the hashes of its notifications, in their order. It
 * changes whenever the answer does, and for nothing else.
 */
export function getListVersion(entries: readonly ListEntry[]) {
    return utils.hashedBlobId(entries.map(({ hash }) => hash).join(""));
}

/** Answers with a list and its `version`. */
export function sendList(
    res: Response,
    entries: readonly ListEntry[],
    version = getListVersion(entries)
) {
    const notificationsJson = entries.map(({ json }) => json).join(",");
    res.set("Cache-Control", "no-store").type("json")
        .send(`{"notifications":[${notificationsJson}],"version":"${version}"}`);
}

/** Answers that the list still has the version of the request. */
export function sendUnchanged(res: Response) {
    res.set("Cache-Control", "no-store").status(204).end();
}

/** Whether the wall clock is within the span of a stamp. */
function isWithinSpan(stamp: ViewStamp, nowMs: number) {
    return nowMs >= stamp.validFromMs
        && (stamp.validUntilMs === null || nowMs < stamp.validUntilMs);
}

function getEarliestDeadline(waiters: Waiter[]) {
    return Math.min(...waiters.map(({ deadline }) => deadline));
}
