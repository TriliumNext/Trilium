import type {
    NotificationFeedChange, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getLog } from "../log.js";
import FeedWatcher, { type FeedService } from "./feed_watcher.js";

/** A notification of the fake view, shown from `fromMs` of the wall clock on. */
interface FakeEntry {
    notification: TriliumNotification;
    fromMs?: number;
}

type FakeInput = "transients" | "budgets" | "silent" | "token-name";

const START = Date.UTC(2026, 11, 7, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

let nextId = 0;

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the reads of the feed", () => {
    it("read the view once per stamp, keep its objects, and read every other input each time",
        () => {
            const { watcher, service, inputs, commit } = createWatcher();
            const first = notification();
            const second = notification();
            commit([ { notification: first }, { notification: second } ]);
            const feed = watcher.getFeed({ nowMs: START });
            expect(feed.notifications).toEqual([ first, second ]);
            expect(service.list).toHaveBeenCalledExactlyOnceWith(undefined,
                { isPublicOnly: true, isTokenNameOmitted: true, nowMs: START });
            expect([ feed, feed.notifications, feed.notifications[0], feed.limits ]
                .every((value) => Object.isFrozen(value))).toBe(true);
            expect(watcher.getFeed({ nowMs: START })).toBe(feed);
            expect(watcher.getView({ nowMs: START })).toBe(feed.notifications);
            expect(service.list).toHaveBeenCalledOnce();
            expect(service.listTransients).toHaveBeenCalledTimes(2);

            // Another input alone keeps the array of the view, and gives the public text alone.
            inputs.transients = [ transient({ sensitive: true, protectedTitle: "Secret" }) ];
            const withTransient = watcher.getFeed({ nowMs: START });
            expect(withTransient.notifications).toBe(feed.notifications);
            expect(withTransient.transients).toEqual([ transient({ sensitive: true }) ]);
            expect(withTransient.transients[0]).not.toHaveProperty("protectedTitle");

            // A changed notification gets a new object, and the other one keeps its own.
            const retitled = { ...second, title: "Retitled" };
            commit([ { notification: first }, { notification: retitled } ]);
            const changed = watcher.getFeed({ nowMs: START });
            expect(changed.notifications[0]).toBe(feed.notifications[0]);
            expect(changed.notifications[1]).toEqual(retitled);
            expect(changed.transients).toBe(withTransient.transients);
            // A read that finds the same fields keeps the whole array.
            commit([ { notification: first }, { notification: retitled } ]);
            expect(watcher.getView({ nowMs: START })).toBe(changed.notifications);
            expect(service.list).toHaveBeenCalledTimes(3);
        });

    it("add the name of each token once per read, and give a renamed token's notifications new "
        + "objects", () => {
        const { watcher, service, inputs, getEtapiTokenName, commit } = createWatcher();
        inputs.tokenNames.set("tokenA", "Backup job");
        const ofA = notification({ producer: "etapi:tokenA" });
        const alsoOfA = notification({ producer: "etapi:tokenA" });
        const ofB = notification({ producer: "etapi:tokenB" });
        const ofClient = notification({ producer: "client" });
        commit([ ofA, alsoOfA, ofB, ofClient ].map((shown) => ({ notification: shown })));

        const feed = watcher.getFeed({ nowMs: START });
        expect(feed.notifications).toEqual([
            { ...ofA, etapiTokenName: "Backup job" }, { ...alsoOfA, etapiTokenName: "Backup job" },
            ofB, ofClient
        ]);
        expect(getEtapiTokenName.mock.calls).toEqual([ [ "tokenA" ], [ "tokenB" ] ]);
        const view = watcher.getView({ nowMs: START });
        expect(view.map(({ etapiTokenName }) => etapiTokenName)).toEqual(Array(4).fill(undefined));
        expect(feed.notifications.slice(2)).toEqual(view.slice(2));
        expect(feed.notifications[2]).toBe(view[2]);

        inputs.tokenNames.set("tokenA", "Nightly backup");
        const renamed = watcher.getFeed({ nowMs: START });
        expect(renamed.notifications[0]).toEqual({ ...ofA, etapiTokenName: "Nightly backup" });
        expect(renamed.notifications[0]).not.toBe(feed.notifications[0]);
        expect(renamed.notifications[2]).toBe(feed.notifications[2]);
        expect(watcher.getFeed({ nowMs: START }).notifications).toBe(renamed.notifications);
        expect(service.list).toHaveBeenCalledOnce();
    });

    it("read the view again after it was dropped, and for a full instance give the limit",
        () => {
            const { watcher, service, inputs, commit } = createWatcher();
            commit(Array.from({ length: 1000 }, () => ({ notification: notification() })));
            inputs.budgets = { reached: [ "client" ], nextChangeMs: null };
            const feed = watcher.getFeed({ nowMs: START });
            expect(feed.limits).toEqual({ isFull: true, dailyBudgetReached: [ "client" ] });

            watcher.dropKeptView();
            const again = watcher.getFeed({ nowMs: START });
            expect(service.list).toHaveBeenCalledTimes(2);
            expect(again).toEqual(feed);
            inputs.budgets = { reached: [ "script:spec" ], nextChangeMs: null };
            expect(watcher.getFeed({ nowMs: START }).limits)
                .toEqual({ isFull: true, dailyBudgetReached: [ "script:spec" ] });
            commit([]);
            expect(watcher.getFeed({ nowMs: START }).limits)
                .toEqual({ isFull: false, dailyBudgetReached: [ "script:spec" ] });
        });

    it("keep the last value of an input that fails, log it by a code, and fail no read", () => {
        const { watcher, inputs, commit } = createWatcher();
        inputs.tokenNames.set("tokenA", "Backup");
        inputs.transients = [ transient() ];
        inputs.budgets = { reached: [ "client" ], nextChangeMs: null };
        inputs.isSilent = true;
        const shown = notification({ producer: "etapi:tokenA" });
        commit([ { notification: shown } ]);
        const feed = watcher.getFeed({ nowMs: START });
        const errors = vi.spyOn(getLog(), "error");

        for (const input of [ "transients", "budgets", "silent", "token-name" ] as const) {
            inputs.failing.add(input);
        }
        inputs.transients = [];
        inputs.budgets = { reached: [], nextChangeMs: null };
        inputs.isSilent = false;
        inputs.tokenNames.set("tokenA", "Renamed");
        expect(watcher.getFeed({ nowMs: START })).toBe(feed);
        expect(watcher.getView({ nowMs: START })).toEqual([ shown ]);
        expect(errors.mock.calls.map(([ line ]) => String(line))).toEqual([
            "Notification feed input transients failed: internal.",
            "Notification feed input budgets failed: internal.",
            "Notification feed input silent failed: internal.",
            "Notification feed input token-name failed: internal."
        ]);

        // A token whose first read fails has no name until a read succeeds.
        const ofB = notification({ producer: "etapi:tokenB" });
        commit([ { notification: ofB } ]);
        expect(watcher.getFeed({ nowMs: START }).notifications).toEqual([ ofB ]);
    });
});

describe("the wakes", () => {
    it("tell a listener 100 ms after the first change of a burst, also of no difference",
        async () => {
            const { watcher, service, commit } = createWatcher();
            const first = notification();
            commit([ { notification: first } ]);
            watcher.getFeed({ nowMs: START });
            const { changes } = listen(watcher);

            const second = notification();
            commit([ { notification: second }, { notification: first } ]);
            await vi.advanceTimersByTimeAsync(10);
            commit([ { notification: second }, { notification: first } ]);
            await vi.advanceTimersByTimeAsync(89);
            expect(changes).toEqual([]);
            await vi.advanceTimersByTimeAsync(1);
            expect(changes).toHaveLength(1);
            expect(changes[0]).toMatchObject({
                cause: "live", isViewWake: true, transients: [], areHandlersChanged: false
            });
            expect(changes[0].notifications).toEqual([ { kind: "added", current: second } ]);
            expect(service.list).toHaveBeenCalledTimes(2);

            commit([ { notification: second }, { notification: first } ]);
            await vi.advanceTimersByTimeAsync(100);
            expect(changes[1])
                .toMatchObject({ isViewWake: true, notifications: [], transients: [] });
            expect(changes[1].feed).toBe(changes[0].feed);
        });

    it("tell a listener at the moment of a row dated ahead, and a read of a route tells no one",
        async () => {
            const { watcher, service, commit } = createWatcher();
            const shown = notification();
            const ahead = notification();
            commit([
                { notification: ahead, fromMs: START + 2 * SECOND }, { notification: shown }
            ]);
            watcher.getFeed({ nowMs: START });
            const { changes } = listen(watcher);

            await vi.advanceTimersByTimeAsync(2 * SECOND - 1);
            expect(changes).toEqual([]);
            await vi.advanceTimersByTimeAsync(1);
            expect(changes).toHaveLength(1);
            expect(changes[0]).toMatchObject({ isViewWake: true });
            expect(changes[0].notifications).toEqual([ { kind: "added", current: ahead } ]);

            const reads = service.list.mock.calls.length;
            expect(watcher.getView({ nowMs: START - MINUTE })).toEqual([ shown ]);
            expect(watcher.getFeed({ nowMs: START - MINUTE }).notifications).toEqual([ shown ]);
            expect(service.list).toHaveBeenCalledTimes(reads + 1);
            expect(changes).toHaveLength(1);
        });

    it("tell a listener of a moment that a read of a route passed first", async () => {
        const { watcher, commit } = createWatcher();
        const first = notification();
        const second = notification();
        commit([
            { notification: second, fromMs: START + 30 * SECOND },
            { notification: first, fromMs: START + 10 * SECOND }
        ]);
        watcher.getFeed({ nowMs: START });
        const { changes } = listen(watcher);

        vi.setSystemTime(START + 20 * SECOND);
        expect(watcher.getView({ nowMs: Date.now() })).toEqual([ first ]);
        expect(changes).toEqual([]);
        watcher.wakeIfDue({ nowMs: Date.now(), monotonicMs: performance.now() });
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ isViewWake: true });
        expect(changes[0].notifications).toEqual([ { kind: "added", current: first } ]);

        vi.setSystemTime(START + 40 * SECOND);
        expect(watcher.getView({ nowMs: Date.now() })).toEqual([ second, first ]);
        expect(changes).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(0);
        expect(changes).toHaveLength(2);
        expect(changes[1].notifications).toEqual([ { kind: "added", current: second } ]);
    });

    it("tell a listener of transient notifications, Silent, tokens and budgets as no wake of the "
        + "view, with the array of the view kept", async () => {
        const { watcher, inputs, commit, changeTransients, emitEntityEvent } = createWatcher();
        inputs.tokenNames.set("tokenA", "Backup");
        const shown = notification({ producer: "etapi:tokenA" });
        commit([ { notification: shown } ]);
        const feed = watcher.getFeed({ nowMs: START });
        const { changes, unsubscribe } = listen(watcher);

        inputs.transients = [ transient() ];
        changeTransients();
        changeTransients();
        await vi.advanceTimersByTimeAsync(0);
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ isViewWake: false, notifications: [] });
        expect(changes[0].transients).toEqual([ { kind: "added", current: transient() } ]);
        expect(changes[0].feed.notifications).toBe(feed.notifications);

        inputs.isSilent = true;
        emitEntityEvent();
        await vi.advanceTimersByTimeAsync(0);
        expect(changes[1]).toMatchObject({ isViewWake: false, notifications: [], transients: [] });
        expect(changes[1].feed).toMatchObject({ isSilent: true });
        expect(changes[1].feed.notifications).toBe(feed.notifications);

        inputs.tokenNames.set("tokenA", "Nightly");
        emitEntityEvent();
        await vi.advanceTimersByTimeAsync(0);
        expect(changes[2].isViewWake).toBe(false);
        expect(changes[2].notifications).toEqual([ {
            kind: "updated", current: { ...shown, etapiTokenName: "Nightly" },
            previous: feed.notifications[0]
        } ]);

        // A budget that a raise turning a day old frees.
        inputs.budgets = { reached: [ "script:spec" ], nextChangeMs: START + 5 * SECOND };
        changeTransients();
        await vi.advanceTimersByTimeAsync(0);
        expect(changes[3].feed.limits.dailyBudgetReached).toEqual([ "script:spec" ]);
        inputs.budgets = { reached: [], nextChangeMs: null };
        await vi.advanceTimersByTimeAsync(5 * SECOND - 1);
        expect(changes).toHaveLength(4);
        await vi.advanceTimersByTimeAsync(1);
        expect(changes[4]).toMatchObject({ isViewWake: false, notifications: [], transients: [] });
        expect(changes[4].feed.limits.dailyBudgetReached).toEqual([]);

        // A transient notification that ends with nobody subscribed is gone at the next read.
        unsubscribe();
        inputs.transients = [];
        expect(watcher.getFeed({ nowMs: Date.now() }).transients).toEqual([]);
    });

    it("give every listener `failed` with the error of a read of the view, and log nothing",
        async () => {
            const { watcher, service, commit } = createWatcher();
            const shown = notification();
            const ahead = notification();
            commit([
                { notification: shown }, { notification: ahead, fromMs: START + 10 * SECOND }
            ]);
            const feed = watcher.getFeed({ nowMs: START });
            const first = listen(watcher);
            const second = listen(watcher);
            const errors = vi.spyOn(getLog(), "error");
            const failure = new Error("specSecretMessage");

            service.list.mockImplementationOnce(() => {
                throw failure;
            });
            const added = notification();
            commit([ { notification: added }, { notification: shown },
                { notification: ahead, fromMs: START + 10 * SECOND } ]);
            await vi.advanceTimersByTimeAsync(100);
            for (const { changes } of [ first, second ]) {
                expect(changes).toEqual([ {
                    feed, cause: "failed", isViewWake: true, notifications: [], transients: [],
                    areHandlersChanged: false, error: failure
                } ]);
            }
            expect(errors).not.toHaveBeenCalled();

            // The moment of the old read wakes no one; the next change reads again.
            await vi.advanceTimersByTimeAsync(10 * SECOND);
            expect(first.changes).toHaveLength(1);
            commit([ { notification: added }, { notification: shown },
                { notification: ahead, fromMs: START + 10 * SECOND } ]);
            await vi.advanceTimersByTimeAsync(100);
            expect(first.changes[1].notifications.map(({ kind }) => kind))
                .toEqual([ "added", "added" ]);
            expect(second.changes[1].notifications).toEqual(first.changes[1].notifications);
        });

    it("give each listener the difference to the feed that it saw last", async () => {
        const { watcher, commit } = createWatcher();
        const first = notification();
        commit([ { notification: first } ]);
        watcher.getFeed({ nowMs: START });
        const early = listen(watcher);
        const second = notification();
        commit([ { notification: second }, { notification: first } ]);
        await vi.advanceTimersByTimeAsync(100);

        const third = notification();
        commit([ { notification: third }, { notification: second }, { notification: first } ]);
        watcher.getFeed({ nowMs: Date.now() });
        const late = listen(watcher);
        const fourth = notification();
        commit([ { notification: fourth }, { notification: third }, { notification: second },
            { notification: first } ]);
        await vi.advanceTimersByTimeAsync(100);
        expect(early.changes[1].notifications).toEqual([
            { kind: "added", current: fourth }, { kind: "added", current: third }
        ]);
        expect(late.changes).toEqual([ expect.objectContaining({
            notifications: [ { kind: "added", current: fourth } ]
        }) ]);
    });
});

describe("wakeIfDue", () => {
    it("runs a burst that ended, once, and leaves nothing for the timer", async () => {
        const { watcher, service, commit } = createWatcher();
        const shown = notification();
        commit([ { notification: shown } ]);
        watcher.getFeed({ nowMs: START });
        const { changes } = listen(watcher);
        const t0 = performance.now();

        commit([ { notification: notification() }, { notification: shown } ]);
        watcher.wakeIfDue({ nowMs: Date.now(), monotonicMs: t0 + 99 });
        expect(changes).toEqual([]);
        watcher.wakeIfDue({ nowMs: Date.now(), monotonicMs: t0 + 100 });
        expect(changes).toHaveLength(1);
        expect(changes[0].isViewWake).toBe(true);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(changes).toHaveLength(1);
        expect(service.list).toHaveBeenCalledTimes(2);
    });

    it("runs a wake for a clock past the span, once, and none without a listener", async () => {
        const { watcher, service, commit } = createWatcher();
        const shown = notification();
        const ahead = notification();
        commit([ { notification: ahead, fromMs: START + 10 * SECOND }, { notification: shown } ]);
        watcher.getFeed({ nowMs: START });
        watcher.wakeIfDue({ nowMs: START + 20 * SECOND, monotonicMs: performance.now() });
        expect(service.list).toHaveBeenCalledOnce();

        const { changes } = listen(watcher);
        vi.setSystemTime(START + 20 * SECOND);
        watcher.wakeIfDue({ nowMs: Date.now(), monotonicMs: performance.now() });
        expect(changes).toHaveLength(1);
        expect(changes[0].notifications).toEqual([ { kind: "added", current: ahead } ]);
        await vi.advanceTimersByTimeAsync(10 * SECOND);
        expect(changes).toHaveLength(1);
    });

    it("runs no wake inside a listener, which the next timer runs", async () => {
        const { watcher, commit } = createWatcher();
        const shown = notification();
        commit([ { notification: shown } ]);
        watcher.getFeed({ nowMs: START });
        const changes: NotificationFeedChange[] = [];
        watcher.subscribe((change) => {
            changes.push(change);
            if (changes.length === 1) {
                commit([ { notification: notification() }, { notification: shown } ]);
                watcher.wakeIfDue({ nowMs: Date.now(), monotonicMs: performance.now() + SECOND });
            }
        });

        commit([ { notification: notification() }, { notification: shown } ]);
        await vi.advanceTimersByTimeAsync(100);
        expect(changes).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(100);
        expect(changes).toHaveLength(2);
    });
});

describe("the subscriptions", () => {
    it("arm nothing without a listener, and stop with the last one", async () => {
        const { watcher, viewListeners, transientListeners, subscribeToEntityEvents, commit,
            emitEntityEvent } = createWatcher();
        commit([ { notification: notification() } ]);
        watcher.getFeed({ nowMs: START });
        expect(vi.getTimerCount()).toBe(0);

        const first = listen(watcher);
        const second = listen(watcher);
        expect(viewListeners.size).toBe(1);
        expect(transientListeners.size).toBe(1);
        first.unsubscribe();
        first.unsubscribe();
        expect(viewListeners.size).toBe(1);
        second.unsubscribe();
        expect(viewListeners.size).toBe(0);
        expect(transientListeners.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);

        // The entity events stay subscribed, and wake no one without a listener.
        emitEntityEvent();
        commit([ { notification: notification() } ]);
        expect(vi.getTimerCount()).toBe(0);
        listen(watcher);
        expect(subscribeToEntityEvents).toHaveBeenCalledOnce();
    });

    it("skip a listener that an earlier one unsubscribed during the wake", async () => {
        const { watcher, commit } = createWatcher();
        commit([ { notification: notification() } ]);
        watcher.getFeed({ nowMs: START });
        const unsubscribers: (() => void)[] = [];
        watcher.subscribe(() => unsubscribers[0]());
        const skipped = vi.fn();
        unsubscribers.push(watcher.subscribe(skipped));

        commit([ { notification: notification() } ]);
        await vi.advanceTimersByTimeAsync(100);
        expect(skipped).not.toHaveBeenCalled();
    });

    it("check a moment more than a day ahead again after a day", async () => {
        const { watcher, commit } = createWatcher();
        commit([ { notification: notification(), fromMs: START + 3 * DAY } ]);
        watcher.getFeed({ nowMs: START });
        const { changes } = listen(watcher);

        await vi.advanceTimersByTimeAsync(DAY);
        expect(changes).toEqual([]);
        expect(vi.getTimerCount()).toBe(1);
    });
});

/** A watcher over a fake service, whose view a test sets with `commit()`. */
function createWatcher() {
    let entries: FakeEntry[] = [];
    let seq = 1;
    const viewListeners = new Set<() => void>();
    const transientListeners = new Set<() => void>();
    const entityListeners: (() => void)[] = [];
    const inputs = {
        transients: [] as TransientNotification[],
        budgets: { reached: [] as string[], nextChangeMs: null as number | null },
        isSilent: false,
        tokenNames: new Map<string, string>(),
        failing: new Set<FakeInput>()
    };
    const failIf = (input: FakeInput) => {
        if (inputs.failing.has(input)) {
            throw new Error("specSecretInput");
        }
    };
    const service = {
        getViewStamp: vi.fn(({ nowMs = Date.now() }: { nowMs?: number } = {}) => {
            const ahead = entries.map(({ fromMs }) => fromMs ?? -Infinity)
                .filter((fromMs) => fromMs > nowMs);
            return {
                seq, validFromMs: nowMs, validUntilMs: ahead.length > 0 ? Math.min(...ahead) : null
            };
        }),
        // Each read gives new objects, as the service does.
        list: vi.fn((_filter?: unknown, { nowMs = Date.now() }: { nowMs?: number } = {}) =>
            entries.filter(({ fromMs }) => (fromMs ?? -Infinity) <= nowMs)
                .map(({ notification: shown }) => ({ ...shown }))),
        subscribeToChanges: vi.fn((listener: () => void) => {
            viewListeners.add(listener);
            return () => viewListeners.delete(listener);
        }),
        getStoredCount: () => entries.length,
        listTransients: vi.fn(() => {
            failIf("transients");
            return inputs.transients.map((shown) => ({ ...shown }));
        }),
        subscribeToTransientChanges: (listener: () => void) => {
            transientListeners.add(listener);
            return () => transientListeners.delete(listener);
        },
        getDailyBudgets: () => {
            failIf("budgets");
            return { ...inputs.budgets, reached: [ ...inputs.budgets.reached ] };
        }
    };
    const getEtapiTokenName = vi.fn((tokenId: string) => {
        failIf("token-name");
        return inputs.tokenNames.get(tokenId) ?? null;
    });
    const subscribeToEntityEvents = vi.fn((listener: () => void) => {
        entityListeners.push(listener);
    });
    const watcher = new FeedWatcher({
        getService: () => service as unknown as FeedService,
        isSilent: () => {
            failIf("silent");
            return inputs.isSilent;
        },
        getEtapiTokenName,
        subscribeToEntityEvents
    });
    return {
        watcher, service, inputs, viewListeners, transientListeners, getEtapiTokenName,
        subscribeToEntityEvents,
        /** Sets the view as a committed change does, and calls the listeners of the service. */
        commit(next: FakeEntry[]) {
            entries = next;
            seq++;
            for (const listener of [ ...viewListeners ]) {
                listener();
            }
        },
        changeTransients() {
            for (const listener of [ ...transientListeners ]) {
                listener();
            }
        },
        emitEntityEvent() {
            for (const listener of entityListeners) {
                listener();
            }
        }
    };
}

function listen(watcher: FeedWatcher) {
    const changes: NotificationFeedChange[] = [];
    const unsubscribe = watcher.subscribe((change) => changes.push(change));
    return { changes, unsubscribe };
}

function notification(fields: Partial<TriliumNotification> = {}): TriliumNotification {
    const id = `spec-${nextId++}`;
    return {
        notificationId: `key-${id}`, id, raisedAt: "2026-12-07 12:00:00.000Z",
        updatedAt: "2026-12-07 12:00:00.000Z", revision: "spec", category: "general",
        type: "standard", attentionLevel: "medium", state: "pending", producer: "client",
        title: id, ...fields
    };
}

function transient(fields: Partial<TransientNotification> = {}): TransientNotification {
    return {
        id: "spec-transient", type: "transient", producer: "client",
        createdAt: "2026-12-07 12:00:00.000Z", title: "Importing", ...fields
    };
}
