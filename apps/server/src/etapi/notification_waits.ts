/**
 * @module
 *
 * The long poll of the notification list. A request with the version of its selection and a time
 * to wait gets an answer when the selection has another version, and 204 when the time ends. The
 * port of `trilium:etapi` keeps the read of the view and wakes the requests; each wake of the
 * stored view compares every waiting request, and each deadline keeps a timer of its own.
 */
import type {
    NotificationFeedChange, NotificationFilter, TriliumNotification
} from "@triliumnext/commons";
import { matchesNotificationFilter } from "@triliumnext/commons/src/lib/notification_rules.js";
import { utils } from "@triliumnext/core";
import { logRouteFailure } from "@triliumnext/core/src/routes/api/notifications.js";
import type {
    BackendNotificationPort
} from "@triliumnext/core/src/services/notifications/core_channels.js";
import type { ClockSample } from "@triliumnext/core/src/services/notifications/feed_watcher.js";
import {
    canReadNotification, type Reader
} from "@triliumnext/core/src/services/notifications/recipients.js";
import type { Response } from "express";

import eu from "./etapi_utils.js";
import mappers from "./mappers.js";

/** A notification of a list answer: its JSON in the answer, and the hash of that JSON. */
export interface ListEntry {
    /** The fields that `matchesNotificationFilter()` reads. */
    fields: Pick<TriliumNotification, "notificationId" | "tag" | "category" | "state">;
    json: string;
    hash: string;
}

/** A request of the list that waits for another version of its selection. */
export interface WaitRequest {
    res: Response;
    filter: NotificationFilter;
    /** The user of the token with their current rights, whose notifications the selection takes. */
    getReader(): Reader | null;
    /** The version of the selection that the caller has. */
    version: string;
    waitMs: number;
    /** The token of the request, `null` without one. `TOKEN_WAIT_LIMIT` applies to each token. */
    tokenId: string | null;
    /** The `Authorization` header, which is checked again before the answer. */
    authorization: string | undefined;
}

export interface NotificationWaitsDependencies {
    /** The port of `trilium:etapi`, which the requests read the view through. */
    getPort(): Pick<BackendNotificationPort, "getView" | "subscribe" | "wakeIfDue">;
    /** The refusal of a request with this header that can no longer read the list, or `null`. */
    checkAccess(authorization: string | undefined): Refusal | null;
}

type Refusal = InstanceType<typeof eu.EtapiError>;

interface Waiter extends WaitRequest {
    /** The user of the token, `undefined` while there is a single user. */
    userId: string | undefined;
    /** The latest time of the answer, on the monotonic clock. */
    deadline: number;
    onClose(): void;
}

/** The entries of a selection, and their version. */
interface Selection {
    entries: ListEntry[];
    version: string;
}

/** The most waiting requests of one token, of one user while there are several, and of the server. */
const TOKEN_WAIT_LIMIT = 10;
const USER_WAIT_LIMIT = 20;
const SERVER_WAIT_LIMIT = 100;

/** The entry of each notification object, which a port reuses while its fields stay the same. */
const listEntries = new WeakMap<TriliumNotification, ListEntry>();

export default class NotificationWaits {

    private readonly dependencies: NotificationWaitsDependencies;
    private readonly waiters = new Set<Waiter>();
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** Ends the subscription to the port, `null` while no request waits. */
    private unsubscribe: (() => void) | null = null;
    /** The sample that `onDeadline()` passes to `wakeIfDue()`, which `onChange()` compares at. */
    private sample: ClockSample | null = null;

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
        const view = this.dependencies.getPort().getView({ nowMs });
        const selection = select(request, () => view, new Map());
        if (selection.version !== request.version) {
            sendList(request.res, selection.entries, selection.version);
            return;
        }

        const userId = request.getReader()?.userId;
        this.checkBounds(request, userId);
        const waiter: Waiter = {
            ...request,
            userId,
            deadline: performance.now() + request.waitMs,
            onClose: () => {
                this.remove(waiter);
                this.arm();
            }
        };
        request.res.on("close", waiter.onClose);
        this.unsubscribe ??= this.dependencies.getPort()
            .subscribe((change) => this.onChange(change));
        this.waiters.add(waiter);
        this.arm();
    }

    /**
     * Compares every waiting request at a wake of the stored view, at the clocks of the deadline
     * that asked for it, or else at now. A transient notification, a budget, Silent and the name
     * of a token are in no answer, so their wakes pass by.
     */
    private onChange(change: NotificationFeedChange) {
        if (!change.isViewWake) {
            return;
        }

        const monotonicMs = this.sample?.monotonicMs ?? performance.now();
        const readView = change.cause === "failed"
            ? () => {
                throw change.error;
            }
            : () => this.dependencies.getPort().getView({ nowMs: Date.now() });
        this.answer([ ...this.waiters ], readView, monotonicMs);
        this.arm();
    }

    /**
     * Refuses a request when its token, its user or the server has reached its limit of waiting
     * requests. `Retry-After` is the time to the earliest deadline of the full limit, or the latest
     * of several full ones: a free place of the server does not help a token at its limit.
     */
    private checkBounds(request: WaitRequest, userId: string | undefined) {
        const waiters = [ ...this.waiters ];
        const ofToken = waiters.filter(({ tokenId }) => tokenId === request.tokenId);
        const ofUser = waiters.filter((waiter) => userId !== undefined && waiter.userId === userId);
        const full = [
            { waiting: ofToken, limit: TOKEN_WAIT_LIMIT },
            { waiting: ofUser, limit: USER_WAIT_LIMIT },
            { waiting: waiters, limit: SERVER_WAIT_LIMIT }
        ].filter(({ waiting, limit }) => waiting.length >= limit);
        if (full.length === 0) {
            return;
        }

        const freeAt = Math.max(...full.map(({ waiting }) => getEarliestDeadline(waiting)));
        const seconds = Math.max(1, Math.ceil((freeAt - performance.now()) / 1000));
        request.res.set("Retry-After", String(seconds));
        throw new eu.EtapiError(429, "NOTIFICATION_WAIT_LIMIT",
            "Too many requests are waiting for a change of the notifications. Try again later.");
    }

    /**
     * Sets the timer of the earliest deadline. Without a waiting request, it ends the subscription
     * to the port instead.
     */
    private arm() {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        if (this.waiters.size === 0) {
            this.unsubscribe?.();
            this.unsubscribe = null;
            return;
        }

        const earliestMs = getEarliestDeadline([ ...this.waiters ]);
        this.timer = setTimeout(() => this.onDeadline(),
            Math.max(0, Math.ceil(earliestMs - performance.now())));
    }

    /**
     * Reads both clocks once, runs the wake of the stored view that is due at them, which compares
     * every request, then answers the requests whose deadline came at that same sample.
     */
    private onDeadline() {
        this.timer = null;
        const sample = { nowMs: Date.now(), monotonicMs: performance.now() };
        const port = this.dependencies.getPort();
        this.sample = sample;
        try {
            port.wakeIfDue(sample);
        } finally {
            this.sample = null;
        }

        const due = [ ...this.waiters ].filter(({ deadline }) => sample.monotonicMs >= deadline);
        this.answer(due, () => port.getView({ nowMs: sample.nowMs }), sample.monotonicMs);
        this.arm();
    }

    /**
     * Answers each request that lost its access, whose selection has another version, or whose
     * deadline came. A read or a check that throws ends the requests left with 500, logged once.
     */
    private answer(
        concerned: Waiter[],
        readView: () => readonly TriliumNotification[],
        monotonicMs: number
    ) {
        const selections = new Map<string, Selection>();
        try {
            for (const waiter of concerned) {
                const refusal = this.dependencies.checkAccess(waiter.authorization);
                if (refusal) {
                    this.remove(waiter);
                    eu.sendError(waiter.res, refusal.statusCode, refusal.code, refusal.message);
                    continue;
                }

                const selection = select(waiter, readView, selections);
                if (selection.version !== waiter.version) {
                    this.remove(waiter);
                    sendList(waiter.res, selection.entries, selection.version);
                } else if (monotonicMs >= waiter.deadline) {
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

    private remove(waiter: Waiter) {
        this.waiters.delete(waiter);
        waiter.res.off("close", waiter.onClose);
    }

}

/**
 * A notification as JSON of a list answer, with the hash of that JSON. The entry of an object is
 * computed once, so a view that keeps its objects costs one entry per change.
 */
export function toListEntry(notification: TriliumNotification): ListEntry {
    let entry = listEntries.get(notification);
    if (!entry) {
        const json = JSON.stringify(mappers.mapNotificationToPojo(notification));
        const { notificationId, tag, category, state } = notification;
        entry = { fields: { notificationId, tag, category, state }, json, hash: utils.hashedBlobId(json) };
        listEntries.set(notification, entry);
    }
    return entry;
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

/**
 * The selection of a request, cut once for each distinct user and filter of a comparison. The view
 * is read at the first selection that needs it.
 */
function select(
    { filter, getReader }: Pick<WaitRequest, "filter" | "getReader">,
    readView: () => readonly TriliumNotification[],
    selections: Map<string, Selection>
) {
    const reader = getReader();
    const key = JSON.stringify([ reader?.userId, filter.tag, filter.category, filter.state ]);
    let selection = selections.get(key);
    if (!selection) {
        const entries = readView().map(toListEntry)
            .filter(({ fields }) => matchesNotificationFilter(fields, filter)
                && canReadNotification(fields.notificationId, reader));
        selection = { entries, version: getListVersion(entries) };
        selections.set(key, selection);
    }
    return selection;
}

function getEarliestDeadline(waiters: Waiter[]) {
    return Math.min(...waiters.map(({ deadline }) => deadline));
}
