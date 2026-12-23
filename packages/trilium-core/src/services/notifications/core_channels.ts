/**
 * @module
 *
 * The host of the core channels of a backend: the registry, the port of each channel over the
 * notification service and the feed watcher, and the offer of each alert to the channels that
 * present alerts. A port gives the public text alone, and passes the actor of its channel to each
 * press. Its calls are synchronous and run in the transaction of the caller.
 */
import {
    type ActionOutcome,
    type ActionRef,
    type AlertBody,
    type AlertOffer,
    type AlertPresentation,
    type CoreDismissReason,
    type CoreNotificationChannel,
    type CoreNotificationPort,
    type InvokeOptions,
    NOTIFICATION_MAX_REFS,
    type NotificationAlert,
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

import * as cls from "../context.js";
import { getLog } from "../log.js";
import { getSql } from "../sql/index.js";
import { getBackendActions, invokeBackendAction } from "./actions.js";
import FeedWatcher, {
    type ClockSample, type FeedService, type FeedWatcherDependencies
} from "./feed_watcher.js";
import { getNotificationErrorCode } from "./model.js";
import { runAsPrimaryAdmin } from "./recipients.js";
import type NotificationService from "./service.js";

/** The port of a channel of a backend host. Every call returns its value at once. */
export interface BackendNotificationPort extends CoreNotificationPort {
    getFeed(options?: { nowMs?: number }): NotificationFeed;
    /**
     * The stored view alone, without the names of tokens, from the kept read of the watcher. It has
     * the notifications of every user: `canReadNotification()` tells which of them a user sees.
     */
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
    /**
     * Reports that the system showed the alert of the key, whose display the channel claimed.
     *
     * @returns false when the channel has no claim of `isShown` on the key, or the claim ended.
     */
    confirmAlert(key: string): boolean;
    /**
     * Gives back the alert of the key, whose display the channel claimed and did not show.
     *
     * @returns false when the channel has no claim of `isShown` on the key, or the claim ended.
     */
    releaseAlert(key: string): boolean;
}

export interface BackendInvokeOptions extends InvokeOptions {
    /** The moment of the press, at which the view is read. */
    nowMs?: number;
}

/** A core channel of a backend host. */
export interface BackendNotificationChannel
    extends CoreNotificationChannel<BackendNotificationPort> {
    presentAlert?(alert: NotificationAlert, offer: BackendAlertOffer): void | Promise<void>;
}

/** One channel's turn at an alert on a backend host. */
export interface BackendAlertOffer extends AlertOffer {
    /**
     * When the host counts a claim of `isShown` of this offer as released, in the clock of
     * `performance.now()`. The channel shows nothing of the claim after it.
     */
    readonly settlesAtMs: number;
}

/** How the claims of `isShown` of one offer ended. */
export type AlertSettlement =
    /** A channel confirmed its display. */
    | { outcome: "shown" }
    /** Every channel that claimed `isShown` released it, or the time of the claims ran out. */
    | { outcome: "released"; claimed: AlertPresentation };

/** What the host reads and writes of the notification service. */
export type HostService = FeedService & Pick<NotificationService,
    "getById" | "setState" | "dismiss" | "markMatching" | "dismissMatching">;

export interface BackendHostDependencies extends FeedWatcherDependencies {
    getService(): HostService;
    /** Whether sound alerts are on. */
    isSoundOn(): boolean;
}

/** A registered channel, and the function that removes it. */
interface Registration {
    channel: BackendNotificationChannel;
    remove: () => void;
}

/** An offer whose claims of `isShown` have not ended. */
interface PendingOffer {
    /** The channels whose claim of `isShown` has not ended. */
    shownBy: Set<string>;
    onSettled: (settlement: AlertSettlement) => void;
    timer: ReturnType<typeof setTimeout>;
    /** Whether the turns of the offer run. `onSettled` then waits until `offerAlert()` returns. */
    isOffering: boolean;
}

/** A claim of `isShown` with neither a confirmation nor a release counts as released after this. */
const ALERT_CLAIM_MS = 10_000;
/** A turn at an alert that takes longer is logged. */
const SLOW_TURN_MS = 50;

export class BackendNotificationHost {

    readonly watcher: FeedWatcher;
    /** The registered channels by their `id`, in the order of their registration. */
    private readonly registrations = new Map<string, Registration>();
    /** The offers whose claims of `isShown` have not ended, by their key. */
    private readonly pendingOffers = new Map<string, PendingOffer>();

    constructor(private readonly dependencies: BackendHostDependencies) {
        this.watcher = new FeedWatcher(dependencies);
    }

    /**
     * Connects a channel at once.
     *
     * @returns the function that removes it, which ends its subscriptions and releases its claims.
     * @throws Error for a channel whose text scope is not `public`, or whose `id` is taken.
     */
    register(channel: BackendNotificationChannel): () => void {
        if (channel.text !== "public") {
            throw new Error(`The core notification channel ${channel.id} asks for private text, `
                + "which a backend never gives.");
        }
        if (this.registrations.has(channel.id)) {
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

        const registration: Registration = {
            channel,
            remove: () => {
                if (this.registrations.get(channel.id) !== registration) {
                    return;
                }
                this.registrations.delete(channel.id);
                close();
                for (const key of [ ...this.pendingOffers.keys() ]) {
                    this.endClaim(channel.id, key, false);
                }
                if (typeof end === "function") {
                    end();
                }
            }
        };
        this.registrations.set(channel.id, registration);
        return registration.remove;
    }

    /** Whether a registered channel presents alerts. */
    hasAlertPresenter() {
        return this.getPresenters().length > 0;
    }

    /**
     * Gives each channel that presents alerts one synchronous turn, by rank, highest first. When a
     * channel claims `isShown`, `onSettled` runs once, when the claims of `isShown` end, and never
     * before this returns.
     *
     * @param key names the alert; an earlier offer of the key that has not ended is released.
     * @param read reads the alert before each turn. The offer ends when it gives `null`.
     * @returns what the channels claimed, merged; `{}` when no channel claimed.
     */
    offerAlert(
        key: string,
        read: () => AlertBody | null,
        onSettled: (settlement: AlertSettlement) => void
    ): AlertPresentation {
        const presenters = this.getPresenters();
        if (presenters.length === 0) {
            return {};
        }

        this.settle(key, released());
        const isSilent = this.dependencies.isSilent();
        const isSoundOn = this.dependencies.isSoundOn();
        const settlesAtMs = performance.now() + ALERT_CLAIM_MS;
        const pending: PendingOffer = {
            shownBy: new Set(),
            onSettled,
            timer: setTimeout(() => this.settle(key, released()), ALERT_CLAIM_MS),
            isOffering: true
        };
        this.pendingOffers.set(key, pending);
        let claimed: AlertPresentation = {};
        for (const channel of presenters) {
            if (this.registrations.get(channel.id)?.channel !== channel) {
                continue;
            }
            const body = read();
            if (!body) {
                break;
            }
            const claim = this.runTurn(channel, { ...body, key, isSilent, isSoundOn }, claimed,
                settlesAtMs, pending);
            if (claim) {
                claimed = {
                    isShown: !!claimed.isShown || claim.isShown,
                    isSounded: !!claimed.isSounded || claim.isSounded
                };
            }
        }
        if (this.pendingOffers.get(key) === pending && pending.shownBy.size === 0) {
            if (claimed.isShown) {
                // The channels released their claims of `isShown` during the offer.
                this.settle(key, released());
            } else {
                this.pendingOffers.delete(key);
                clearTimeout(pending.timer);
            }
        }
        pending.isOffering = false;
        return claimed;
    }

    /** The registered channels that present alerts, by rank, highest first. */
    private getPresenters() {
        return [ ...this.registrations.values() ]
            .map(({ channel }) => channel)
            .filter(({ presentAlert }) => presentAlert)
            .sort((a, b) => (b.alertRank ?? 0) - (a.alertRank ?? 0));
    }

    /**
     * One channel's turn at an alert. It ends at the claim, or when `presentAlert()` returns or
     * throws. A promise that it returns is not awaited. A claim of `isShown` is added to `pending`.
     *
     * @returns what the channel claimed, or `null`.
     */
    private runTurn(
        channel: BackendNotificationChannel,
        alert: NotificationAlert,
        earlier: AlertPresentation,
        settlesAtMs: number,
        pending: PendingOffer
    ): Required<AlertPresentation> | null {
        const controller = new AbortController();
        let claimed: Required<AlertPresentation> | null = null;
        const offer: BackendAlertOffer = {
            earlier: { ...earlier },
            signal: controller.signal,
            settlesAtMs,
            claim: (presentation) => {
                if (controller.signal.aborted) {
                    return false;
                }
                claimed = { isShown: !!presentation.isShown, isSounded: !!presentation.isSounded };
                if (presentation.isShown) {
                    pending.shownBy.add(channel.id);
                }
                controller.abort();
                return true;
            }
        };

        const startedMs = performance.now();
        try {
            const presented = channel.presentAlert?.(alert, offer);
            if (presented instanceof Promise) {
                presented.catch((e: unknown) => reportAlertFailure(channel.id, e));
            }
        } catch (e) {
            reportAlertFailure(channel.id, e);
        }
        controller.abort();
        const elapsedMs = performance.now() - startedMs;
        if (elapsedMs > SLOW_TURN_MS) {
            getLog().info(`The core notification channel ${channel.id} took `
                + `${Math.round(elapsedMs)} ms to present an alert.`);
        }
        return claimed;
    }

    /** Ends the claim of `isShown` of a channel on a key. False when it has none. */
    private endClaim(channelId: string, key: string, isConfirmed: boolean) {
        const pending = this.pendingOffers.get(key);
        if (!pending?.shownBy.has(channelId)) {
            return false;
        }

        pending.shownBy.delete(channelId);
        if (isConfirmed) {
            this.settle(key, { outcome: "shown" });
        } else if (pending.shownBy.size === 0 && !pending.isOffering) {
            this.settle(key, released());
        }
        return true;
    }

    /**
     * Ends the pending offer of a key, if there is one, and calls its `onSettled`: in a microtask
     * while the turns of the offer run, so that the caller of `offerAlert()` acts on the claims
     * first.
     */
    private settle(key: string, settlement: AlertSettlement) {
        const pending = this.pendingOffers.get(key);
        if (!pending) {
            return;
        }

        this.pendingOffers.delete(key);
        clearTimeout(pending.timer);
        const runSettled = () => {
            try {
                cls.initAsSystem(() => pending.onSettled(settlement));
            } catch (e) {
                getLog().error("An alert of the core notification channels failed to settle: "
                    + `${getNotificationErrorCode(e)}.`);
            }
        };
        if (pending.isOffering) {
            queueMicrotask(runSettled);
        } else {
            runSettled();
        }
    }

    /** The port of a channel. `subscriptions` gets the end of each subscription that it makes. */
    private createPort(
        channel: BackendNotificationChannel,
        subscriptions: Set<() => void>
    ): BackendNotificationPort {
        const service = () => this.dependencies.getService();
        return {
            getFeed: ({ nowMs = Date.now() } = {}) => this.watcher.getFeed({ nowMs }),
            getView: ({ nowMs = Date.now() } = {}) => this.watcher.getView({ nowMs }),
            find: (id, { nowMs = Date.now() } = {}) =>
                runAsPrimaryAdmin(() => service().getById(id, { isPublicOnly: true, nowMs })),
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
            setState: (refs, state) => runAsPrimaryAdmin(() => getSql().transactional(() => {
                for (const batch of toBatches(refs)) {
                    service().setState(batch, state);
                }
            })),
            dismiss: (refs, reason) => runAsPrimaryAdmin(() => getSql().transactional(() => {
                let refused = 0;
                for (const batch of toBatches(refs)) {
                    refused += service().dismiss(batch, reason).refused;
                }
                return { refused };
            })),
            markMatching: (filter, state, reach) =>
                runAsPrimaryAdmin(() => service().markMatching(filter, state, reach)),
            dismissMatching: (filter, reach) =>
                runAsPrimaryAdmin(() => service().dismissMatching(filter, reach)),
            getActions: (notification) => getBackendActions(notification),
            invoke: (target, action, { input = {}, nowMs = Date.now() } = {}) =>
                runAsPrimaryAdmin(() => invokeBackendAction(target, action, {
                    input, actor: channel.actor, channelId: channel.id, nowMs,
                    find: (id) => service().getById(id, { isPublicOnly: true, nowMs })
                })),
            confirmAlert: (key) => this.endClaim(channel.id, key, true),
            releaseAlert: (key) => this.endClaim(channel.id, key, false)
        };
    }

}

/**
 * The end of claims of `isShown` that were released. The second offer never rings: at the first,
 * either the panel rang or a channel claimed the sound.
 */
function released(): AlertSettlement {
    return { outcome: "released", claimed: { isSounded: true } };
}

/** Logs a channel that failed at an alert, by the channel and a code. */
function reportAlertFailure(channelId: string, error: unknown) {
    getLog().error(`The core notification channel ${channelId} failed to present an alert: `
        + `${getNotificationErrorCode(error)}.`);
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
