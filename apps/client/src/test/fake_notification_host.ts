/**
 * @module
 *
 * A fake host of core notification channels for the specs of the bell, the panel, the card and the
 * toasts. A spec mocks `services/notification_core_channels` with this module, so that the channel
 * `trilium:panel` connects to a fake port: the spec sets its feed and its handlers, and every call
 * of the port is a spy. Its `getActions()`, `describe()` and the other reads follow the rules of
 * the real host. The render hooks are those of the window's store: a spec registers its own there,
 * and removes them after each case.
 */
import type {
    AlertPresentation, NotificationAlert, NotificationFeed, NotificationFeedLimits,
    NotificationRendition, ShownNotification, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import {
    canRunHandler, diffNotificationFeeds, summarizeFeed
} from "@triliumnext/commons/src/lib/notification_core_channels.js";
import {
    getRenderFilters
} from "@triliumnext/commons/src/lib/notification_render_hooks.js";
import { type Mock, vi } from "vitest";

import type {
    FrontendFeedChange, FrontendNotificationChannel, FrontendNotificationPort
} from "../services/notification_core_channels.js";
import { describeNotification, renderNotification } from "../services/notification_display.js";
import notificationStore from "../services/notifications.js";

/** The fields of a feed that a spec sets. The counts follow the lists unless it gives them. */
export interface FakeFeedInput {
    notifications?: readonly TriliumNotification[];
    transients?: readonly TransientNotification[];
    isComplete?: boolean;
    pendingCount?: number;
    unreadCount?: number;
    limits?: NotificationFeedLimits;
    isSilent?: boolean;
}

const channels: FrontendNotificationChannel[] = [];
const handlers = new Set<string>();
const listeners = new Set<(change: FrontendFeedChange) => void>();
let feed = makeFeed({});

/** The fake port. Each member is a spy with the behavior of the real host. */
export const fakePort = createPort();

/**
 * Connects a channel to the fake port, as the real host does at the registration. A second
 * registration of an ID replaces the first, for a spec that loads the modules again.
 */
export function registerCoreChannel(channel: FrontendNotificationChannel) {
    const index = channels.findIndex(({ id }) => id === channel.id);
    if (index !== -1) {
        channels.splice(index, 1);
    }
    channels.push(channel);
    channel.connect(fakePort);
    return () => {
        channels.splice(channels.indexOf(channel), 1);
    };
}

export function getCoreChannels() {
    return [ ...channels ];
}

export function startCoreChannels() {}

/** What a spec uses to drive the fake host. */
export const fakeHost = {
    /** Sets the feed, and tells the listeners as a wake of the host does. */
    setFeed(input: FakeFeedInput, change: Partial<FrontendFeedChange> = {}) {
        const previous = feed;
        feed = makeFeed(input);
        notify(previous, change);
    },

    /** The feed of the port now. */
    getFeed() {
        return feed;
    },

    /** Registers a window handler by its name, which the port then runs for a notification. */
    registerHandler(name: string) {
        handlers.add(name);
        notify(feed, { areHandlersChanged: true });
    },

    /**
     * Offers an alert to each channel that presents alerts, highest rank first, as the real host
     * does, with an offer that takes every claim. Resolves once every channel's display is done.
     *
     * @returns what each channel claimed, in its order.
     */
    async offer(alert: NotificationAlert, earlier: AlertPresentation = {}) {
        const claims: (AlertPresentation | null)[] = [];
        for (const channel of [ ...channels ].sort((a, b) =>
            (b.alertRank ?? 0) - (a.alertRank ?? 0))) {
            let claimed: AlertPresentation | null = null;
            const controller = new AbortController();
            await channel.presentAlert?.(alert, {
                earlier,
                signal: controller.signal,
                claim: (presentation) => {
                    claimed = presentation;
                    return true;
                }
            });
            claims.push(claimed);
        }
        return claims;
    },

    /** Empties the feed, forgets the handlers, and resets the spies to the fake's behavior. */
    reset() {
        handlers.clear();
        for (const member of Object.values(fakePort) as Mock[]) {
            member.mockReset();
        }
        fakeHost.setFeed({}, { areHandlersChanged: true });
    }
};

function createPort() {
    return {
        getFeed: vi.fn(() => feed),
        subscribe: vi.fn((listener: (change: FrontendFeedChange) => void) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }),
        setState: vi.fn(async () => {}),
        dismiss: vi.fn(async () => ({ refused: 0 })),
        markMatching: vi.fn(async () => 0),
        dismissMatching: vi.fn(async () => ({ dismissed: 0, kept: 0 })),
        getActions: vi.fn((notification: ShownNotification) =>
            (hasHandler(notification) ? notification.actions ?? [] : [])),
        invoke: vi.fn(async (): ReturnType<FrontendNotificationPort["invoke"]> =>
            ({ outcome: "no-handler" })),
        whenComplete: vi.fn(async () => {}),
        describe: vi.fn((notification: ShownNotification) => describeNotification(notification, {
            scope: "session",
            actions: fakePort.getActions(notification),
            isClickable: fakePort.hasDefaultAction(notification)
        })),
        hasDefaultAction: vi.fn((notification: ShownNotification) => hasHandler(notification)
            || !!notification.noteId
            || (notification.type !== "transient" && !!notification.link)),
        hasHandler: vi.fn(hasHandler),
        setSilent: vi.fn(async () => {}),
        getHandlerNames: vi.fn(() => [ ...handlers ]),
        render: vi.fn(async (notification: ShownNotification, base: NotificationRendition) =>
            renderNotification(notification, base,
                { scope: "public", isLive: false, nowMs: Date.now() })),
        getRenderHookFilters: vi.fn(() => getRenderFilters(notificationStore.renderHooks.value))
    } satisfies FrontendNotificationPort;
}

function hasHandler(notification: ShownNotification) {
    return !!notification.handler && handlers.has(notification.handler)
        && canRunHandler(notification);
}

function notify(previous: NotificationFeed, change: Partial<FrontendFeedChange>) {
    const full: FrontendFeedChange = {
        feed, cause: "live", isViewWake: true, ...diffNotificationFeeds(previous, feed),
        areHandlersChanged: false, areRenderHooksChanged: false, ...change
    };
    for (const listener of [ ...listeners ]) {
        listener(full);
    }
}

function makeFeed(input: FakeFeedInput): NotificationFeed {
    const notifications = input.notifications ?? [];
    const transients = input.transients ?? [];
    const summary = summarizeFeed({ notifications, transients });
    return Object.freeze({
        ...summary,
        notifications,
        transients,
        pendingCount: input.pendingCount ?? summary.pendingCount,
        unreadCount: input.unreadCount ?? summary.unreadCount,
        isComplete: input.isComplete ?? true,
        limits: input.limits ?? { isFull: false, dailyBudgetReached: [] },
        isSilent: input.isSilent ?? false
    });
}
