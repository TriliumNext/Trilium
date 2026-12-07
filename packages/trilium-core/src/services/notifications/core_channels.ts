/**
 * @module
 *
 * The host of the core channels of a backend: the registry, and the port of each channel over the
 * notification service and the feed watcher. A port gives the public text alone, and passes the
 * actor of its channel to each press. Its calls are synchronous and run in the transaction of the
 * caller.
 */
import {
    type ActionOutcome,
    type ActionRef,
    type CoreDismissReason,
    type CoreNotificationChannel,
    type CoreNotificationPort,
    type InvokeOptions,
    NOTIFICATION_MAX_REFS,
    type NotificationClearResult,
    type NotificationDismissResponse,
    type NotificationFeed,
    type NotificationFeedChange,
    type NotificationFilter,
    type NotificationMarkState,
    type NotificationReach,
    type NotificationRef,
    type ShownNotification,
    type TriliumNotification
} from "@triliumnext/commons";

import { getLog } from "../log.js";
import { getSql } from "../sql/index.js";
import { getBackendActions, invokeBackendAction } from "./actions.js";
import FeedWatcher, {
    type ClockSample, type FeedService, type FeedWatcherDependencies
} from "./feed_watcher.js";
import { getNotificationErrorCode } from "./model.js";
import type NotificationService from "./service.js";

/** The port of a channel of a backend host. Every call returns its value at once. */
export interface BackendNotificationPort extends CoreNotificationPort {
    getFeed(options?: { nowMs?: number }): NotificationFeed;
    /** The stored view alone, without the names of tokens, from the kept read of the watcher. */
    getView(options?: { nowMs?: number }): readonly TriliumNotification[];
    /** The current generation of an ID. @throws NotificationError for an ID of another form. */
    find(id: string, options?: { nowMs?: number }): TriliumNotification | null;
    /** Runs a wake of the stored view that is due at the sample, and consumes it. */
    wakeIfDue(sample: ClockSample): void;
    setState(refs: Iterable<NotificationRef>, state: NotificationMarkState): void;
    dismiss(
        refs: Iterable<NotificationRef>,
        reason: CoreDismissReason
    ): NotificationDismissResponse;
    markMatching(
        filter: NotificationFilter,
        state: NotificationMarkState,
        reach?: NotificationReach
    ): number;
    dismissMatching(filter: NotificationFilter, reach?: NotificationReach): NotificationClearResult;
    invoke(
        target: ShownNotification | NotificationRef,
        action: ActionRef | null,
        options?: BackendInvokeOptions
    ): ActionOutcome;
}

export interface BackendInvokeOptions extends InvokeOptions {
    /** The moment of the press, at which the view is read. */
    nowMs?: number;
}

/** What the host reads and writes of the notification service. */
export type HostService = FeedService & Pick<NotificationService,
    "getById" | "setState" | "dismiss" | "markMatching" | "dismissMatching">;

export interface BackendHostDependencies extends FeedWatcherDependencies {
    getService(): HostService;
}

export class BackendNotificationHost {

    readonly watcher: FeedWatcher;
    /** The function that removes each registered channel, by its `id`. */
    private readonly channels = new Map<string, () => void>();

    constructor(private readonly dependencies: BackendHostDependencies) {
        this.watcher = new FeedWatcher(dependencies);
    }

    /**
     * Connects a channel at once.
     *
     * @returns the function that removes it, which ends its subscriptions.
     * @throws Error for a channel whose text scope is not `public`, or whose `id` is taken.
     */
    register(channel: CoreNotificationChannel<BackendNotificationPort>): () => void {
        if (channel.text !== "public") {
            throw new Error(`The core notification channel ${channel.id} asks for private text, `
                + "which a backend never gives.");
        }
        if (this.channels.has(channel.id)) {
            throw new Error(`The core notification channel ${channel.id} is registered already.`);
        }

        const subscriptions = new Set<() => void>();
        const close = () => {
            for (const unsubscribe of [ ...subscriptions ]) {
                unsubscribe();
            }
        };
        let end: void | (() => void);
        try {
            end = channel.connect(this.createPort(channel, subscriptions));
        } catch (e) {
            close();
            throw e;
        }

        const remove = () => {
            if (this.channels.get(channel.id) === remove) {
                this.channels.delete(channel.id);
                close();
                if (typeof end === "function") {
                    end();
                }
            }
        };
        this.channels.set(channel.id, remove);
        return remove;
    }

    /** The port of a channel. `subscriptions` gets the end of each subscription that it makes. */
    private createPort(
        channel: CoreNotificationChannel<BackendNotificationPort>,
        subscriptions: Set<() => void>
    ): BackendNotificationPort {
        const service = () => this.dependencies.getService();
        return {
            getFeed: ({ nowMs = Date.now() } = {}) => this.watcher.getFeed({ nowMs }),
            getView: ({ nowMs = Date.now() } = {}) => this.watcher.getView({ nowMs }),
            find: (id, { nowMs = Date.now() } = {}) =>
                service().getById(id, { isPublicOnly: true, nowMs }),
            subscribe: (listener) => {
                const unsubscribe = this.watcher.subscribe((change) =>
                    runListener(channel.id, listener, change));
                const end = () => {
                    subscriptions.delete(end);
                    unsubscribe();
                };
                subscriptions.add(end);
                return end;
            },
            wakeIfDue: (sample) => this.watcher.wakeIfDue(sample),
            setState: (refs, state) => getSql().transactional(() => {
                for (const batch of toBatches(refs)) {
                    service().setState(batch, state);
                }
            }),
            dismiss: (refs, reason) => getSql().transactional(() => {
                let refused = 0;
                for (const batch of toBatches(refs)) {
                    refused += service().dismiss(batch, reason).refused;
                }
                return { refused };
            }),
            markMatching: (filter, state, reach) => service().markMatching(filter, state, reach),
            dismissMatching: (filter, reach) => service().dismissMatching(filter, reach),
            getActions: (notification) => getBackendActions(notification),
            invoke: (target, action, { input = {}, nowMs = Date.now() } = {}) =>
                invokeBackendAction(target, action, {
                    input, actor: channel.actor, channelId: channel.id, nowMs,
                    find: (id) => service().getById(id, { isPublicOnly: true, nowMs })
                })
        };
    }

}

/**
 * The refs as `{ id, raisedAt }`, read once, in batches of the service's limit: at least one
 * batch, so that a call without refs still checks its other arguments.
 */
function toBatches(refs: Iterable<NotificationRef>) {
    const all = [ ...refs ].map(({ id, raisedAt }) => ({ id, raisedAt }));
    const batches = [ all.slice(0, NOTIFICATION_MAX_REFS) ];
    for (let start = NOTIFICATION_MAX_REFS; start < all.length; start += NOTIFICATION_MAX_REFS) {
        batches.push(all.slice(start, start + NOTIFICATION_MAX_REFS));
    }
    return batches;
}

/** Calls a listener of a channel. One that throws is logged by the channel and a code. */
function runListener(
    channelId: string,
    listener: (change: NotificationFeedChange) => void,
    change: NotificationFeedChange
) {
    try {
        listener(change);
    } catch (e) {
        getLog().error(`The core notification channel ${channelId} failed: `
            + `${getNotificationErrorCode(e)}.`);
    }
}
