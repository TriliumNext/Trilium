/**
 * @module
 *
 * The feed of a backend for its core channels: the stored view and the other inputs of a feed, each
 * read by its own rule, and the wakes that tell the listeners what changed. The watcher arms
 * nothing while no listener is subscribed, and a read without a listener still reads each input.
 */
import {
    getEtapiTokenIdOfProducer,
    NOTIFICATION_LIVE_LIMIT,
    type NotificationFeed,
    type NotificationFeedChange,
    type NotificationFeedDiff,
    type NotificationFeedLimits,
    type ShownNotification,
    type TransientNotification,
    type TriliumNotification
} from "@triliumnext/commons";
import {
    diffNotificationFeeds,
    freezeNotification,
    isSameNotification,
    summarizeFeed,
    toPublicNotification
} from "@triliumnext/commons/src/lib/notification_core_channels.js";

import * as cls from "../context.js";
import { getLog } from "../log.js";
import { getNotificationErrorCode } from "./model.js";
import { canReadNotification, getReader, runAsPrimaryAdmin } from "./recipients.js";
import type NotificationService from "./service.js";
import type { ViewStamp } from "./service.js";

/** The time from the first change of a burst to the wake of the listeners. */
const WAKE_DELAY_MS = 100;
/** The longest wait of the timer. A moment further ahead is checked again then. */
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;

/** What the watcher reads of the notification service. */
export type FeedService = Pick<NotificationService,
    "getViewStamp" | "list" | "subscribeToChanges" | "getStoredCount" | "listTransients"
    | "subscribeToTransientChanges" | "getDailyBudgets">;

export interface FeedWatcherDependencies {
    getService(): FeedService;
    /** Whether the instance is silent. */
    isSilent(): boolean;
    /** The name of an ETAPI token, or `null`. */
    getEtapiTokenName(etapiTokenId: string): string | null;
    /** Subscribes for good to the entity events that change Silent or the name of a token. */
    subscribeToEntityEvents(listener: () => void): void;
}

/** One reading of both clocks, which a wake and the deadlines of a listener share. */
export interface ClockSample {
    nowMs: number;
    monotonicMs: number;
}

/** The stored view as it was read last, with the stamp of that read. */
interface KeptView {
    stamp: ViewStamp;
    notifications: readonly TriliumNotification[];
    isFull: boolean;
}

interface DailyBudgets {
    reached: readonly string[];
    nextChangeMs: number | null;
}

interface Subscription {
    listener: (change: NotificationFeedChange) => void;
    /** The feed of the last change that the listener got, or the latest feed at its start. */
    seen: NotificationFeed;
}

const EMPTY_FEED: NotificationFeed = Object.freeze({
    notifications: Object.freeze([]),
    transients: Object.freeze([]),
    pendingCount: 0,
    unreadCount: 0,
    progress: -1,
    hasIndeterminateProgress: false,
    isComplete: true,
    limits: Object.freeze({ isFull: false, dailyBudgetReached: Object.freeze([]) }),
    isSilent: false
});

export default class FeedWatcher {

    private kept: KeptView | null = null;
    /** The stamp of the view that the listeners got last. A wake is due outside its span. */
    private wakeStamp: ViewStamp | null = null;
    /** Whether the last read of the view in a wake threw. The span then wakes no one. */
    private isViewReadFailing = false;
    /** The feed that the last read built. */
    private latestFeed = EMPTY_FEED;
    private transients = EMPTY_FEED.transients;
    private dailyBudgets: DailyBudgets = { reached: [], nextChangeMs: null };
    private isSilent = false;
    /** The last name read of each ETAPI token among the producers of the view. */
    private tokenNames = new Map<string, string | null>();
    /** The notification with the name of its token, by the object of the view. */
    private readonly named = new WeakMap<TriliumNotification, TriliumNotification>();
    private readonly subscriptions = new Set<Subscription>();
    private unsubscribers: (() => void)[] = [];
    private isSubscribedToEntityEvents = false;
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** When the burst of changes of the view ends, on the monotonic clock. */
    private burstEndsAt: number | null = null;
    /** Whether an input other than the view changed since the last wake. */
    private isInputChanged = false;
    private isDelivering = false;

    constructor(private readonly dependencies: FeedWatcherDependencies) {}

    /**
     * The feed at `nowMs`. The stored view is read again when its stamp shows a change, every other
     * input at each read. A read never calls a listener.
     *
     * @throws what the read of the stored view throws. Another input that fails keeps its value.
     */
    getFeed({ nowMs }: { nowMs: number }): NotificationFeed {
        return cls.initAsSystem(() => this.buildFeed(this.readView(nowMs), nowMs));
    }

    /**
     * The stored view of every user at `nowMs`, without the names of tokens.
     *
     * @throws what its read throws.
     */
    getView({ nowMs }: { nowMs: number }): readonly TriliumNotification[] {
        return cls.initAsSystem(() => this.readView(nowMs).notifications);
    }

    /**
     * Calls the listener at each wake while it is subscribed, with the difference to the feed that
     * it saw last, also an empty one. The first listener starts the watcher, the last one stops it.
     *
     * @returns a function that ends the subscription.
     */
    subscribe(listener: (change: NotificationFeedChange) => void): () => void {
        const subscription: Subscription = { listener, seen: this.latestFeed };
        this.subscriptions.add(subscription);
        if (this.subscriptions.size === 1) {
            this.start();
        }
        return () => {
            if (this.subscriptions.delete(subscription) && this.subscriptions.size === 0) {
                this.stop();
            }
        };
    }

    /**
     * Runs a wake of the stored view that is due at the sample, at once, and consumes it: a burst
     * whose 100 ms ended by the monotonic clock, or a wall clock outside the span of the view that
     * the listeners got last.
     */
    wakeIfDue(sample: ClockSample) {
        if (this.subscriptions.size === 0 || this.isDelivering || !this.isViewWakeDue(sample)) {
            return;
        }
        this.wake(sample.nowMs, true);
        this.arm();
    }

    /** Drops the kept read of the view, for a spec that deleted rows without an entity change. */
    dropKeptView() {
        this.kept = null;
    }

    private start() {
        const service = this.dependencies.getService();
        this.unsubscribers = [
            service.subscribeToChanges(() => this.onViewChange()),
            service.subscribeToTransientChanges(() => this.onInputChange())
        ];
        if (!this.isSubscribedToEntityEvents) {
            this.isSubscribedToEntityEvents = true;
            this.dependencies.subscribeToEntityEvents(() => this.onInputChange());
        }
        this.wakeStamp = this.kept?.stamp ?? null;
        this.arm();
    }

    private stop() {
        for (const unsubscribe of this.unsubscribers) {
            unsubscribe();
        }
        this.unsubscribers = [];
        this.burstEndsAt = null;
        this.isInputChanged = false;
        this.clearTimer();
    }

    /** Sets the wake for 100 ms after the first change of a burst. */
    private onViewChange() {
        if (this.burstEndsAt === null) {
            this.burstEndsAt = performance.now() + WAKE_DELAY_MS;
            this.arm();
        }
    }

    /** Sets a wake for a change of the transient notifications, of Silent or of a token. */
    private onInputChange() {
        if (this.subscriptions.size > 0 && !this.isInputChanged) {
            this.isInputChanged = true;
            this.arm();
        }
    }

    /** Sets the one timer for the next wake: an input, a burst, a moment of the view, a budget. */
    private arm() {
        this.clearTimer();
        if (this.subscriptions.size === 0) {
            return;
        }

        const nowMs = Date.now();
        const delays: number[] = [];
        if (this.isInputChanged) {
            delays.push(0);
        }
        if (this.burstEndsAt !== null) {
            delays.push(this.burstEndsAt - performance.now());
        }
        const momentMs = this.wakeStamp?.validUntilMs ?? null;
        if (momentMs !== null && !this.isViewReadFailing) {
            delays.push(momentMs - nowMs);
        }
        if (this.dailyBudgets.nextChangeMs !== null) {
            delays.push(this.dailyBudgets.nextChangeMs - nowMs);
        }
        if (delays.length > 0) {
            const delayMs = Math.min(Math.max(0, Math.ceil(Math.min(...delays))), MAX_TIMER_MS);
            this.timer = setTimeout(() => this.onTimer(), delayMs);
        }
    }

    /** Wakes the listeners for what is due: the view first, as any timer checks it. */
    private onTimer() {
        this.timer = null;
        const sample = { nowMs: Date.now(), monotonicMs: performance.now() };
        const isViewDue = this.isViewWakeDue(sample);
        const budgetMs = this.dailyBudgets.nextChangeMs;
        if (isViewDue || this.isInputChanged || (budgetMs !== null && sample.nowMs >= budgetMs)) {
            this.wake(sample.nowMs, isViewDue);
        }
        this.arm();
    }

    private isViewWakeDue({ nowMs, monotonicMs }: ClockSample) {
        const isBurstEnded = this.burstEndsAt !== null && monotonicMs >= this.burstEndsAt;
        const isSpanLeft = this.wakeStamp !== null && !this.isViewReadFailing
            && !isWithinSpan(this.wakeStamp, nowMs);
        return isBurstEnded || isSpanLeft;
    }

    /**
     * Reads the feed and gives each listener its change. A read of the view that throws gives
     * `failed`, a wake of the view, and keeps what each listener saw.
     */
    private wake(nowMs: number, isViewWake: boolean) {
        if (isViewWake) {
            this.burstEndsAt = null;
        }
        this.isInputChanged = false;

        let feed: NotificationFeed;
        try {
            feed = cls.initAsSystem(() => {
                const view = this.readView(nowMs);
                this.wakeStamp = view.stamp;
                return this.buildFeed(view, nowMs);
            });
        } catch (error) {
            this.isViewReadFailing = true;
            this.deliver(() => ({
                feed: this.latestFeed, cause: "failed", isViewWake: true, notifications: [],
                transients: [], areHandlersChanged: false, error
            }));
            return;
        }

        const diffs = new Map<NotificationFeed, NotificationFeedDiff>();
        this.deliver((seen) => {
            let diff = diffs.get(seen);
            if (!diff) {
                diff = diffNotificationFeeds(seen, feed);
                diffs.set(seen, diff);
            }
            return { feed, cause: "live", isViewWake, ...diff, areHandlersChanged: false };
        });
    }

    /** Calls each listener in order. One that an earlier listener unsubscribed is skipped. */
    private deliver(makeChange: (seen: NotificationFeed) => NotificationFeedChange) {
        this.isDelivering = true;
        try {
            for (const subscription of [ ...this.subscriptions ]) {
                if (this.subscriptions.has(subscription)) {
                    const change = makeChange(subscription.seen);
                    if (change.cause !== "failed") {
                        subscription.seen = change.feed;
                    }
                    subscription.listener(change);
                }
            }
        } finally {
            this.isDelivering = false;
        }
    }

    /**
     * The kept read of the view, read again when the stamp has another `seq` or the clock left its
     * span. A read that throws keeps the old read, whose stale stamp makes the next read try again.
     */
    private readView(nowMs: number): KeptView {
        const service = this.dependencies.getService();
        const stamp = service.getViewStamp({ nowMs });
        const kept = this.kept;
        if (kept && kept.stamp.seq === stamp.seq && isWithinSpan(kept.stamp, nowMs)) {
            return kept;
        }

        const read = service.list(undefined,
            { isPublicOnly: true, isTokenNameOmitted: true, nowMs });
        this.kept = {
            stamp,
            notifications: reuseObjects(kept?.notifications ?? [], read,
                ({ notificationId }) => notificationId),
            isFull: service.getStoredCount() >= NOTIFICATION_LIVE_LIMIT
        };
        this.isViewReadFailing = false;
        // Listeners that subscribed before the first read take the span of this one.
        this.wakeStamp ??= stamp;
        this.arm();
        return this.kept;
    }

    /**
     * The feed of the read view and of the other inputs, the latest feed where nothing changed.
     * With several users it is the feed of the primary admin, whose computer runs the backend.
     */
    private buildFeed(view: KeptView, nowMs: number): NotificationFeed {
        return runAsPrimaryAdmin(() => this.buildFeedOfReader(view, nowMs));
    }

    private buildFeedOfReader(view: KeptView, nowMs: number): NotificationFeed {
        const reader = getReader();
        const service = this.dependencies.getService();
        this.transients = this.readInput("transients", this.transients, () =>
            reuseObjects(this.transients, service.listTransients().map(toPublicNotification),
                ({ id }) => id));
        this.dailyBudgets = this.readInput("budgets", this.dailyBudgets,
            () => service.getDailyBudgets({ nowMs }));
        this.isSilent = this.readInput("silent", this.isSilent, () => this.dependencies.isSilent());
        const notifications = this.addTokenNames(reader
            ? view.notifications.filter(({ notificationId }) =>
                canReadNotification(notificationId, reader))
            : view.notifications);
        const { transients, isSilent, latestFeed } = this;

        const limits = keepLimits(latestFeed.limits,
            { isFull: view.isFull, dailyBudgetReached: this.dailyBudgets.reached });
        const feed: NotificationFeed = {
            notifications, transients, ...summarizeFeed({ notifications, transients }),
            isComplete: true, limits, isSilent
        };
        this.latestFeed = isSameFeed(latestFeed, feed) ? latestFeed : Object.freeze(feed);
        return this.latestFeed;
    }

    /** The view with the name of each notification's token, read once per token at each read. */
    private addTokenNames(notifications: readonly TriliumNotification[]) {
        const names = new Map<string, string | null>();
        for (const { producer } of notifications) {
            const tokenId = getEtapiTokenIdOfProducer(producer);
            if (tokenId !== null && !names.has(tokenId)) {
                const last = this.tokenNames.get(tokenId) ?? null;
                names.set(tokenId, this.readInput("token-name", last,
                    () => this.dependencies.getEtapiTokenName(tokenId)));
            }
        }
        this.tokenNames = names;

        const named = notifications.map((notification) => {
            const tokenId = getEtapiTokenIdOfProducer(notification.producer);
            const name = tokenId === null ? null : names.get(tokenId) ?? null;
            if (name === null) {
                return notification;
            }
            let copy = this.named.get(notification);
            if (copy?.etapiTokenName !== name) {
                copy = freezeNotification({ ...notification, etapiTokenName: name });
                this.named.set(notification, copy);
            }
            return copy;
        });
        const isUnnamed = named.every((notification, index) =>
            notification === notifications[index]);
        return keepArray(this.latestFeed.notifications, isUnnamed ? notifications : named);
    }

    /** Reads an input other than the view. One that throws keeps its last value, and is logged. */
    private readInput<T>(name: string, last: T, read: () => T): T {
        try {
            return read();
        } catch (e) {
            const code = getNotificationErrorCode(e);
            getLog().error(`Notification feed input ${name} failed: ${code}.`);
            return last;
        }
    }

    private clearTimer() {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }

}

/** Whether the wall clock is within the span of a stamp. */
function isWithinSpan(stamp: ViewStamp, nowMs: number) {
    return nowMs >= stamp.validFromMs
        && (stamp.validUntilMs === null || nowMs < stamp.validUntilMs);
}

/**
 * The notifications of a read, frozen, with the object of the previous read wherever the fields
 * are the same, and the previous array where every object is.
 */
function reuseObjects<T extends ShownNotification>(
    previous: readonly T[],
    read: T[],
    keyOf: (notification: T) => string
): readonly T[] {
    const previousByKey = new Map(previous.map((before) => [ keyOf(before), before ]));
    const reused = read.map((notification) => {
        const before = previousByKey.get(keyOf(notification));
        return before && isSameNotification(before, notification)
            ? before
            : freezeNotification(notification);
    });
    return keepArray(previous, reused);
}

/** The previous array where the next one has the same objects in the same order. */
function keepArray<T>(previous: readonly T[], next: readonly T[]): readonly T[] {
    const isKept = previous.length === next.length
        && next.every((item, index) => item === previous[index]);
    return isKept ? previous : Object.freeze(next);
}

function keepLimits(previous: NotificationFeedLimits, next: NotificationFeedLimits) {
    const isKept = previous.isFull === next.isFull
        && previous.dailyBudgetReached.length === next.dailyBudgetReached.length
        && next.dailyBudgetReached.every((producer, index) =>
            producer === previous.dailyBudgetReached[index]);
    return isKept ? previous : Object.freeze({
        isFull: next.isFull, dailyBudgetReached: Object.freeze([ ...next.dailyBudgetReached ])
    });
}

function isSameFeed(a: NotificationFeed, b: NotificationFeed) {
    return (Object.keys(b) as (keyof NotificationFeed)[]).every((key) => a[key] === b[key]);
}
