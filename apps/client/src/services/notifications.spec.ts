import type {
    NotificationCounts, NotificationListResponse, NotificationRenderContext,
    NotificationRenderFilter, NotificationRenderHook, TransientNotification,
    TransientNotificationPutRequest, TriliumNotification, WebSocketMessage
} from "@triliumnext/commons";
import { NOTIFICATION_SCRIPT_HEADER } from "@triliumnext/commons/src/lib/notifications.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EntityChange } from "../server_types.js";

const ws = vi.hoisted(() => ({
    messageHandlers: [] as ((message: WebSocketMessage) => void)[],
    reconnectListeners: [] as (() => void)[],
    waitForMaxKnownEntityChangeId: vi.fn(async () => {}),
    logError: vi.fn()
}));
const channels = vi.hoisted(() => ({
    runForwardedDelivery: vi.fn(async (_message: unknown) => {})
}));

vi.mock("./ws.js", () => {
    const subscribeToMessages = (handler: (message: WebSocketMessage) => void) => {
        ws.messageHandlers.push(handler);
    };
    return {
        default: {
            subscribeToMessages,
            waitForMaxKnownEntityChangeId: ws.waitForMaxKnownEntityChangeId
        },
        subscribeToMessages,
        subscribeToReconnect: (listener: () => void) => ws.reconnectListeners.push(listener),
        logError: ws.logError
    };
});
vi.mock("./notification_channels.js", () => channels);

import froca from "./froca.js";
import {
    NotificationRequestError, NotificationStore, NotificationView, type StorePublication
} from "./notifications.js";
import server from "./server.js";

const BASE_MS = Date.UTC(2026, 10, 27, 10, 0, 0);

/** A notification as the backend's view gives it, raised `minutes` after a fixed time. */
function makeNotification(
    id: string,
    minutes: number,
    overrides: Partial<TriliumNotification> = {}
): TriliumNotification {
    const timeMs = BASE_MS + minutes * 60_000;
    const raisedAt = new Date(timeMs).toISOString().replace("T", " ");
    return {
        notificationId: id.replace(/[^A-Za-z0-9]/g, "").padEnd(12, "x").slice(0, 12)
            + timeMs.toString(36).padStart(9, "0"),
        id,
        raisedAt,
        updatedAt: raisedAt,
        revision: "r1",
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        state: "pending",
        producer: "trilium:test",
        title: `Title of ${id}`,
        ...overrides
    };
}

function rowChange(notification: TriliumNotification, id: number): EntityChange {
    return {
        id, entityName: "notifications", entityId: notification.notificationId, hash: "h",
        isSynced: true, isErased: false, entity: notification as never
    };
}

function erasure(notification: TriliumNotification, id: number): EntityChange {
    return {
        id, entityName: "notifications", entityId: notification.notificationId, hash: "h",
        isSynced: true, isErased: true
    };
}

function markChange(
    notification: TriliumNotification,
    kind: "seen" | "read" | "sensitive",
    id: number
): EntityChange {
    const { notificationId } = notification;
    return {
        id, entityName: "notification_marks", entityId: `${notificationId}${kind[0]}`, hash: "h",
        isSynced: true, isErased: false,
        entity: { markId: `${notificationId}x`, notificationId, kind, utcDateCreated: "" } as never
    };
}

function countsOf(view: TriliumNotification[]): NotificationCounts {
    return {
        total: view.length,
        pending: view.filter(({ state }) => state === "pending").length,
        unread: view.filter(({ state }) => state !== "read").length,
        live: view.length,
        dailyBudgetReached: []
    };
}

/**
 * Returns the pages of a view, newest first, as the route does. A page waits for `release()` when
 * `isHeld` is set, so a spec can deliver changes between two pages.
 */
function servePages(view: TriliumNotification[], changeId: number, isHeld = false) {
    const held: (() => void)[] = [];
    const get = vi.fn(async (url: string) => {
        const after = new URLSearchParams(url.split("?")[1] ?? "").get("after");
        const index = view.findIndex(({ notificationId }) => notificationId === after);
        const start = after ? index + 1 : 0;
        const notifications = view.slice(start, start + 200);
        const page: NotificationListResponse = { notifications, changeId };
        if (start + notifications.length < view.length) {
            page.next = notifications.at(-1)?.notificationId;
        }
        if (!after) {
            page.counts = countsOf(view);
        }
        if (isHeld) {
            await new Promise<void>((resolve) => held.push(resolve));
        }
        return page;
    });
    server.getWithSilentErrors = get as typeof server.getWithSilentErrors;
    return {
        get,
        /** Lets the oldest page that waits go. */
        release: () => held.shift()?.(),
        get waiting() {
            return held.length;
        }
    };
}

/** Lets the promises that the store awaits settle. */
async function settle() {
    for (let round = 0; round < 5; round++) {
        await Promise.resolve();
    }
}

function newestFirst(view: TriliumNotification[]) {
    return [ ...view ].sort((a, b) => (a.raisedAt < b.raisedAt ? 1 : -1));
}

beforeEach(() => {
    ws.messageHandlers.length = 0;
    ws.reconnectListeners.length = 0;
    ws.logError.mockClear();
    server.postWithSilentErrors = vi.fn(async () => ({})) as typeof server.postWithSilentErrors;
});

/** The publications of a store, which a spec reads after the steps that it takes. */
function recordPublications(store: NotificationStore) {
    const publications: StorePublication[] = [];
    store.subscribe((publication) => publications.push(publication));
    return publications;
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("NotificationView", () => {
    it("shows the newest generation of each ID, newest first", () => {
        const view = new NotificationView();
        const older = makeNotification("reminder", 1);
        const newer = makeNotification("reminder", 2, { title: "Again" });
        const other = makeNotification("other", 3);

        view.put(older);
        view.put(other);
        view.put(newer);
        // A late replay of the older generation changes nothing.
        view.put(older);

        expect(view.toArray()).toEqual([ other, newer ]);
        expect(view.getCurrent("reminder")).toBe(newer);
        expect(view.get(older.notificationId)).toBeUndefined();

        view.delete(newer.notificationId);
        expect(view.getCurrent("reminder")).toBeUndefined();
        expect(view.toArray()).toEqual([ other ]);
    });

    it("raises states, takes private texts, and hides public text with a sensitive mark", () => {
        const view = new NotificationView();
        const notification = makeNotification("about-note", 1, {
            description: "Plain", progressLabel: "Half", link: "#root/abc?block=xyz",
            actions: [
                { id: "open", caption: "Open", icon: "bx bx-link" }, { id: "go", caption: "Go" }
            ]
        });
        view.put(notification);

        view.applyMark(notification.notificationId, "read");
        view.applyMark(notification.notificationId, "seen");
        expect(view.get(notification.notificationId)?.state).toBe("read");

        view.applyPrivateText({
            notificationId: notification.notificationId, revision: "r2", protectedTitle: "Secret"
        });
        expect(view.get(notification.notificationId)).toMatchObject({
            revision: "r2", protectedTitle: "Secret"
        });
        view.applyPrivateText({ notificationId: notification.notificationId, revision: "r3" });
        expect(view.get(notification.notificationId)?.protectedTitle).toBeUndefined();

        view.applyMark(notification.notificationId, "sensitive");
        const hidden = view.get(notification.notificationId);
        expect(hidden).toMatchObject({ sensitive: true, link: "#root/abc", state: "read" });
        expect(hidden?.title).toBeUndefined();
        expect(hidden?.description).toBeUndefined();
        expect(hidden?.progressLabel).toBeUndefined();
        expect(hidden?.actions).toEqual([
            { id: "open", caption: "", icon: "bx bx-link" }, { id: "go", caption: "" }
        ]);
        // Each change makes a new object, which a component compares by reference.
        expect(hidden).not.toBe(notification);

        // Changes for a notification that the view does not hold change nothing.
        view.applyMark("missing", "read");
        view.applyPrivateText({ notificationId: "missing", revision: "r" });
        expect(view.toArray()).toHaveLength(1);
    });

    it("freezes every object it holds, with its actions", () => {
        const view = new NotificationView();
        const notification = makeNotification("frozen", 1, {
            producer: "script:spec0front", actions: [ { id: "go", caption: "Go" } ]
        });
        view.put(notification);
        view.applyMark(notification.notificationId, "seen");
        view.applyPrivateText({ notificationId: notification.notificationId, revision: "r2" });

        const held = view.getCurrent("frozen");
        const actions = held?.actions;
        if (!held || !actions) {
            throw new Error("The view holds no notification with actions.");
        }
        expect(() => {
            held.producer = "script:spec0other";
        }).toThrow(TypeError);
        expect(() => actions.push({ id: "more", caption: "More" })).toThrow(TypeError);
        expect(() => {
            actions[0].caption = "Changed";
        }).toThrow(TypeError);
        expect(held).toMatchObject({
            producer: "script:spec0front", state: "seen", revision: "r2",
            actions: [ { id: "go", caption: "Go" } ]
        });

        view.applyMark(notification.notificationId, "sensitive");
        const hidden = view.getCurrent("frozen");
        expect(hidden?.sensitive).toBe(true);
        expect(Object.isFrozen(hidden)).toBe(true);
        expect(Object.isFrozen(hidden?.actions?.[0])).toBe(true);
    });

    it("applies the changes of the four tables", () => {
        const view = new NotificationView();
        const notification = makeNotification("change", 1);
        view.applyChange(rowChange(notification, 1));
        view.applyChange(markChange(notification, "seen", 2));
        view.applyChange({
            id: 3, entityName: "notification_private_texts", entityId: notification.notificationId,
            hash: "h", isSynced: true, isErased: false,
            entity: { notificationId: notification.notificationId, revision: "r9" } as never
        });
        view.applyChange({
            id: 4, entityName: "notification_channel_records", entityId: "record", hash: "h",
            isSynced: true, isErased: false
        });
        expect(view.toArray()).toEqual([ { ...notification, state: "seen", revision: "r9" } ]);

        // A row that the backend's view does not show arrives without it.
        view.applyChange({ ...rowChange(notification, 5), entity: undefined });
        expect(view.toArray()).toEqual([]);
        view.applyChange(rowChange(notification, 6));
        view.applyChange(erasure(notification, 7));
        expect(view.toArray()).toEqual([]);
    });

    it("keeps the object of a notification already sensitive, and takes a private description",
        () => {
            const view = new NotificationView();
            const notification = makeNotification("plain", 1, { description: "Plain" });
            view.put(notification);

            view.applyMark(notification.notificationId, "sensitive");
            const hidden = view.get(notification.notificationId);
            expect(hidden).toMatchObject({ sensitive: true });
            expect(hidden).not.toHaveProperty("description");
            expect(hidden).not.toHaveProperty("actions");
            // A second sensitive mark changes nothing, so a component keeps what it rendered.
            view.applyMark(notification.notificationId, "sensitive");
            expect(view.get(notification.notificationId)).toBe(hidden);

            view.applyPrivateText({
                notificationId: notification.notificationId, revision: "r2",
                protectedDescription: "Secret"
            });
            expect(view.get(notification.notificationId)).toMatchObject({
                revision: "r2", sensitive: true, protectedDescription: "Secret"
            });
            expect(view.get(notification.notificationId)).not.toHaveProperty("protectedTitle");
        });

    it("orders the notifications raised at once by notificationId, whichever comes first", () => {
        const first = makeNotification("same-a", 5);
        const second = makeNotification("same-b", 5);
        for (const order of [ [ first, second ], [ second, first ] ]) {
            const view = new NotificationView();
            for (const notification of order) {
                view.put(notification);
            }
            expect(view.toArray()).toEqual([ second, first ]);
        }
    });
});

describe("NotificationStore", () => {
    it("pages down to the oldest of 1,200, with the badge right after the first page", async () => {
        const view = newestFirst(Array.from({ length: 1200 }, (_, index) =>
            makeNotification(`n${index}`, index, { state: index % 3 === 0 ? "read" : "pending" })));
        const pages = servePages(view, 50, true);
        const store = new NotificationStore();

        const publications = recordPublications(store);
        const loading = store.reload();
        await vi.waitFor(() => expect(pages.waiting).toBe(1));
        pages.release();
        await vi.waitFor(() => expect(store.notifications.value).toHaveLength(200));
        expect(store.isLoaded.value).toBe(false);
        expect(store.counts.value).toMatchObject({ pending: 800, unread: 800 });

        const oldest = store.getById("n0");
        for (let page = 2; page <= 6; page++) {
            await vi.waitFor(() => expect(pages.waiting).toBe(1));
            pages.release();
        }
        await loading;

        expect(await oldest).toMatchObject({ id: "n0", state: "read" });
        expect(store.notifications.value).toHaveLength(1200);
        expect(store.notifications.value[0].id).toBe("n1199");
        expect(store.isLoaded.value).toBe(true);
        expect(pages.get).toHaveBeenCalledTimes(6);
        expect(pages.get).toHaveBeenLastCalledWith(
            `notifications?after=${encodeURIComponent(view[999].notificationId)}`);
        // The first load publishes each page and then its end, each as a load of the view.
        expect(publications).toHaveLength(7);
        expect(publications.every(({ cause, isView }) => cause === "load" && isView)).toBe(true);
    });

    it("keeps what a change told it over a page that was made before the change", async () => {
        const erased = makeNotification("erased", 1);
        const marked = makeNotification("marked", 2);
        const updated = makeNotification("updated", 3);
        const fresh = makeNotification("fresh", 4);
        const first = Array.from({ length: 200 },
            (_, index) => makeNotification(`f${index}`, 100 + index));
        const view = newestFirst([ ...first, erased, marked, updated ]);
        const pages = servePages(view, 20, true);
        const store = new NotificationStore();
        store.start();

        const loading = store.whenLoaded();
        await vi.waitFor(() => expect(pages.waiting).toBe(1));
        pages.release();
        await vi.waitFor(() => expect(pages.waiting).toBe(1));
        // The second page reflects the changes up to 20; these come after it.
        store.applyEntityChanges([
            erasure(erased, 21),
            markChange(marked, "seen", 22),
            rowChange({ ...updated, title: "Newer", revision: "r2" }, 23),
            rowChange(fresh, 24),
            // Older than the page, which already includes it.
            markChange(updated, "read", 19)
        ]);
        pages.release();
        await loading;

        const shown = store.notifications.value;
        expect(shown.find(({ id }) => id === "erased")).toBeUndefined();
        expect(shown.find(({ id }) => id === "marked")?.state).toBe("seen");
        expect(shown.find(({ id }) => id === "updated")).toMatchObject({
            title: "Newer", revision: "r2", state: "pending"
        });
        expect(shown.find(({ id }) => id === "fresh")).toBe(fresh);
        expect(shown).toHaveLength(203);
    });

    it("applies a change during a reload to the pages that the reload already has", async () => {
        const view = newestFirst(Array.from({ length: 201 },
            (_, index) => makeNotification(`p${index}`, index)));
        const [ newest ] = view;
        const oldest = view[200];
        servePages(view, 20);
        const store = new NotificationStore();
        store.start();
        await store.whenLoaded();

        const pages = servePages(view, 20, true);
        const loading = store.reload();
        await vi.waitFor(() => expect(pages.waiting).toBe(1));
        pages.release();
        await vi.waitFor(() => expect(pages.waiting).toBe(1));
        // The first page is in the next view. A change without an ID is newer than any page.
        store.applyEntityChanges([
            erasure(newest, 21), { ...markChange(oldest, "seen", 22), id: undefined }
        ]);
        expect(store.notifications.value).toHaveLength(200);
        pages.release();
        await loading;

        const shown = store.notifications.value;
        expect(shown).toHaveLength(200);
        expect(shown.find(({ id }) => id === newest.id)).toBeUndefined();
        expect(shown.find(({ id }) => id === oldest.id)?.state).toBe("seen");
    });

    it("shows the newest of two generations of one ID, whichever comes first", async () => {
        const older = makeNotification("update-available", 1);
        const newer = makeNotification("update-available", 2, { title: "Version 2" });
        servePages([ older ], 5);
        const store = new NotificationStore();
        store.start();
        await store.whenLoaded();

        store.applyEntityChanges([ rowChange(newer, 6), erasure(older, 7) ]);
        expect(store.notifications.value).toEqual([ newer ]);
        // A replay of the older one arrives late from another device.
        store.applyEntityChanges([ rowChange(older, 8) ]);
        expect(store.notifications.value).toEqual([ newer ]);
        expect(await store.getById("update-available")).toBe(newer);
    });

    it("loads again at notifications-due, a reconnect and a protected session", async () => {
        // Scenario 29: the clock crosses the hour before a generation dated ahead and an erasure
        // dated ahead that covers a shown one, with the panel open.
        const covered = makeNotification("covered", 1);
        const kept = makeNotification("kept", 2, { state: "seen" });
        const due = makeNotification("due", 90, { attentionLevel: "high" });
        servePages([ kept, covered ], 5);
        const store = new NotificationStore();
        store.start();
        await store.whenLoaded();
        const publications = recordPublications(store);

        const older = Array.from({ length: 200 },
            (_, index) => makeNotification(`older${index}`, -index, { state: "read" }));
        const reloaded = servePages([ due, kept, ...older ], 9, true);
        for (const handler of ws.messageHandlers) {
            handler({ type: "notifications-due" });
        }
        await vi.waitFor(() => expect(reloaded.waiting).toBe(1));
        reloaded.release();
        await vi.waitFor(() => expect(reloaded.waiting).toBe(1));
        // The view shown so far stays until the last page is in.
        expect(store.notifications.value).toEqual([ kept, covered ]);
        reloaded.release();
        await store.whenLoaded();
        expect(store.notifications.value.slice(0, 2)).toEqual([ due, kept ]);
        expect(store.notifications.value).toHaveLength(202);
        // A later load swaps the view once, in one publication.
        expect(publications).toEqual([ { cause: "load", isView: true } ]);

        servePages([ due ], 10);
        for (const listener of ws.reconnectListeners) {
            listener();
        }
        await store.whenLoaded();
        expect(store.notifications.value).toEqual([ due ]);
        const afterLogin = servePages([ due, kept ], 11);
        for (const handler of ws.messageHandlers) {
            handler({ type: "protectedSessionLogin" });
        }
        await store.whenLoaded();
        expect(afterLogin.get).toHaveBeenCalledOnce();
        expect(store.notifications.value).toEqual([ due, kept ]);
    });

    it("loads again when the ETAPI token of a notification or a transient one changes",
        async () => {
            const stored = makeNotification("stored", 1,
                { producer: "etapi:tokenA", etapiTokenName: "Old A" });
            const transient: TransientNotification = {
                id: "transient", type: "transient", producer: "etapi:tokenB",
                createdAt: "2026-11-27 10:00:00.000Z", title: "Transient",
                etapiTokenName: "Old B"
            };
            let page: NotificationListResponse = {
                notifications: [ stored ], changeId: 5, counts: countsOf([ stored ]),
                transients: [ transient ], transientSeq: 1
            };
            const get = vi.fn(async () => page);
            server.getWithSilentErrors = get as typeof server.getWithSilentErrors;
            const store = new NotificationStore();
            store.start();
            await store.whenLoaded();
            expect(get).toHaveBeenCalledOnce();

            store.applyEtapiTokenChanges([ "tokenC" ]);
            expect(get).toHaveBeenCalledOnce();

            page = { ...page, notifications: [ { ...stored, etapiTokenName: "New A" } ] };
            store.applyEtapiTokenChanges([ "tokenA" ]);
            await store.whenLoaded();
            expect(store.notifications.value.map(({ etapiTokenName }) => etapiTokenName))
                .toEqual([ "New A" ]);

            page = { ...page, transients: [ { ...transient, etapiTokenName: "New B" } ] };
            store.applyEtapiTokenChanges([ "tokenB" ]);
            await store.whenLoaded();
            expect(store.transients.value.map(({ etapiTokenName }) => etapiTokenName))
                .toEqual([ "New B" ]);
            expect(get).toHaveBeenCalledTimes(3);
        });

    it("sends seen and read marks in batches of the generations that were shown", async () => {
        vi.useFakeTimers();
        const view = Array.from({ length: 250 },
            (_, index) => makeNotification(`s${index}`, index));
        servePages(newestFirst(view), 1);
        const store = new NotificationStore();
        const loading = store.reload();
        await vi.runAllTimersAsync();
        await loading;
        const post = vi.fn(async (_url: string, _body: { refs: unknown[] }) => ({}));
        server.postWithSilentErrors = post as typeof server.postWithSilentErrors;

        const [ first, second, third ] = store.notifications.value;
        store.setState([ first, second ], "seen");
        store.setState([ second ], "read");
        // A bare ref names the generation that the view shows.
        store.setState([ { id: third.id, raisedAt: third.raisedAt } ], "seen");
        // The view shows them before the request ends.
        expect(store.notifications.value.slice(0, 3).map(({ state }) => state))
            .toEqual([ "seen", "read", "seen" ]);
        expect(post).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(500);
        expect(post).toHaveBeenCalledTimes(2);
        expect(post).toHaveBeenCalledWith("notifications/state", {
            refs: [ first, third ].map(({ id, raisedAt }) => ({ id, raisedAt })), state: "seen"
        });
        expect(post).toHaveBeenCalledWith("notifications/state", {
            refs: [ { id: second.id, raisedAt: second.raisedAt } ], state: "read"
        });

        // Marking all as read sends pages of 200, without the one already read, at once.
        post.mockClear();
        expect(await store.markSelection({}, "read")).toBe(250);
        expect(post.mock.calls.map(([ , body ]) => body.refs.length)).toEqual([ 200, 49 ]);
        expect(store.notifications.value.every(({ state }) => state === "read")).toBe(true);

        // A ref of a generation that the store does not have is sent, and shows nothing.
        post.mockClear();
        const unknown = { id: "elsewhere", raisedAt: first.raisedAt };
        store.setState([ unknown ], "read");
        await store.flushStates();
        expect(post).toHaveBeenCalledExactlyOnceWith("notifications/state",
            { refs: [ unknown ], state: "read" });
    });

    it("marks a selection by its filter and reach, and keeps the built-in ones for a reach",
        async () => {
            const tagged = makeNotification("tagged", 3, { tag: "build", producer: "client" });
            const other = makeNotification("other", 2, { producer: "script:spec0front" });
            const builtIn = makeNotification("trilium:notice", 1, { tag: "build" });
            servePages([ tagged, other, builtIn ], 1);
            const store = new NotificationStore();
            await store.whenLoaded();
            const post = vi.fn(async (_url: string, _body: { refs: unknown[] }) => ({}));
            server.postWithSilentErrors = post as typeof server.postWithSilentErrors;

            expect(await store.markSelection({ tag: "build" }, "seen", { isBuiltInKept: true }))
                .toBe(1);
            expect(post).toHaveBeenCalledExactlyOnceWith("notifications/state",
                { refs: [ { id: tagged.id, raisedAt: tagged.raisedAt } ], state: "seen" });
            expect(await store.markSelection({}, "read", { producer: "script:spec0front" }))
                .toBe(1);
            expect(post).toHaveBeenLastCalledWith("notifications/state",
                { refs: [ { id: other.id, raisedAt: other.raisedAt } ], state: "read" });

            // A dismissal under the same reach leaves the built-in one, which it counts as kept.
            expect(await store.dismissSelection({ tag: "build" }, { isBuiltInKept: true }))
                .toEqual({ dismissed: 1, kept: 1 });
            expect(post).toHaveBeenLastCalledWith("notifications/dismiss",
                { refs: [ { id: tagged.id, raisedAt: tagged.raisedAt } ], reason: "user" });
        });

    it("takes back the marks it showed when the backend refuses them", async () => {
        servePages([ makeNotification("refused", 1) ], 1);
        const store = new NotificationStore();
        await store.whenLoaded();
        server.postWithSilentErrors = vi.fn(async () => {
            throw JSON.stringify({ code: "invalid-input" });
        }) as typeof server.postWithSilentErrors;

        store.setState(store.notifications.value, "read");
        expect(store.notifications.value[0].state).toBe("read");
        await store.flushStates();

        expect(store.notifications.value[0].state).toBe("pending");
        expect(ws.logError).toHaveBeenCalledWith(
            "A notification request failed: state, invalid-input.");
    });

    it("sends nothing for marks that the notifications already have", async () => {
        vi.useFakeTimers();
        const read = makeNotification("read", 2, { state: "read" });
        const seen = makeNotification("seen", 1, { state: "seen" });
        const pages = servePages([ read, seen ], 1);
        const store = new NotificationStore();
        await store.whenLoaded();
        const shown = store.notifications.value;

        store.setState(shown, "seen");
        store.setState([ read ], "read");
        expect(store.notifications.value).toBe(shown);
        expect(vi.getTimerCount()).toBe(0);
        await store.flushStates();
        expect(server.postWithSilentErrors).not.toHaveBeenCalled();
        expect(pages.get).toHaveBeenCalledOnce();
    });

    it("keeps the marks it showed over a late page until their changes are in", async () => {
        vi.useFakeTimers();
        const before = makeNotification("before", 2);
        const during = makeNotification("during", 1);
        servePages([ before, during ], 1);
        const store = new NotificationStore();
        await store.whenLoaded();
        const states = () => store.notifications.value.map(({ state }) => state);

        // One mark comes just before a load and one during it, both after its page was made.
        store.setState([ before ], "seen");
        const pages = servePages([ before, during ], 1, true);
        const loading = store.reload();
        store.setState([ during ], "read");
        pages.release();
        await loading;
        expect(states()).toEqual([ "seen", "read" ]);

        // While their changes come in, the marks stay, and so does one raised since.
        let confirm = () => {};
        ws.waitForMaxKnownEntityChangeId.mockImplementationOnce(() => new Promise<void>(
            (resolve) => {
                confirm = resolve;
            }));
        await store.flushStates();
        store.setState(store.notifications.value, "read");
        servePages([ before, during ], 1);
        await store.reload();
        expect(states()).toEqual([ "read", "read" ]);

        confirm();
        await settle();
        await store.reload();
        expect(states()).toEqual([ "read", "pending" ]);

        await store.flushStates();
        await settle();
        await store.reload();
        expect(states()).toEqual([ "pending", "pending" ]);
    });

    it("clears every standard notification and loads the view again", async () => {
        const standard = makeNotification("standard", 2);
        const persistent = makeNotification("persistent", 1, { type: "persistent" });
        const pages = servePages([ standard, persistent ], 1);
        const store = new NotificationStore();
        await store.whenLoaded();
        const post = vi.fn(async () => ({ refused: 0 }));
        server.postWithSilentErrors = post as typeof server.postWithSilentErrors;

        const clearing = store.dismissSelection({});
        const reloaded = servePages([ persistent ], 3);
        expect(await clearing).toEqual({ dismissed: 1, kept: 1 });

        expect(post).toHaveBeenCalledWith("notifications/dismiss", {
            refs: [ { id: standard.id, raisedAt: standard.raisedAt } ], reason: "user"
        });
        expect(store.notifications.value).toEqual([ persistent ]);
        expect(pages.get).toHaveBeenCalledTimes(1);
        expect(reloaded.get).toHaveBeenCalledOnce();

        post.mockClear();
        expect(await store.dismissSelection({})).toEqual({ dismissed: 0, kept: 1 });
        expect(post).not.toHaveBeenCalled();
        expect(reloaded.get).toHaveBeenCalledOnce();
    });

    it("puts back what the backend refused to dismiss, logs the refusal and rejects by its code",
        async () => {
            const standard = makeNotification("standard", 2);
            const other = makeNotification("other", 1);
            servePages([ standard, other ], 1);
            const store = new NotificationStore();
            await store.whenLoaded();
            server.postWithSilentErrors = vi.fn(async () => {
                throw JSON.stringify({ code: "not-found" });
            }) as typeof server.postWithSilentErrors;
            const refusal = "A notification request failed: dismiss, not-found.";

            const reloaded = servePages([ standard, other ], 2);
            const removing = store.dismissRefs([ standard ], "user");
            expect(store.notifications.value).toEqual([ other ]);
            await expect(removing).rejects.toMatchObject({ code: "not-found" });
            expect(ws.logError).toHaveBeenCalledExactlyOnceWith(refusal);
            expect(reloaded.get).toHaveBeenCalledOnce();
            expect(store.notifications.value).toEqual([ standard, other ]);

            const cleared = servePages([ standard, other ], 3);
            await expect(store.dismissSelection({})).rejects
                .toBeInstanceOf(NotificationRequestError);
            expect(ws.logError).toHaveBeenCalledTimes(2);
            expect(ws.logError).toHaveBeenLastCalledWith(refusal);
            expect(cleared.get).toHaveBeenCalledOnce();
            expect(store.notifications.value).toEqual([ standard, other ]);
        });

    it("dismisses refs: a persistent one stays shown for the user, and refusals are summed",
        async () => {
            const standards = Array.from({ length: 500 },
                (_, index) => makeNotification(`d${index}`, index + 10));
            const persistent = makeNotification("persistent", 1, { type: "persistent" });
            servePages(newestFirst([ ...standards, persistent ]), 1);
            const store = new NotificationStore();
            await store.whenLoaded();
            const post = vi.fn(async (_url: string, body: { refs: { id: string }[] }) =>
                ({ refused: body.refs.some(({ id }) => id === "persistent") ? 1 : 0 }));
            server.postWithSilentErrors = post as typeof server.postWithSilentErrors;

            // 501 refs read once from a `Set`, which a later change does not reach.
            const refs = new Set<{ id: string; raisedAt: string }>([ persistent, ...standards ]);
            const dismissing = store.dismissRefs(refs, "user");
            refs.clear();
            expect(store.notifications.value).toEqual([ persistent ]);
            expect(await dismissing).toEqual({ refused: 1 });
            expect(post.mock.calls.map(([ , body ]) => body.refs.length))
                .toEqual([ 200, 200, 101 ]);
            expect(post.mock.calls[0][1]).toMatchObject({ reason: "user" });

            // A ref of a generation that the view does not show changes nothing it shows.
            const shown = store.notifications.value;
            expect(await store.dismissRefs([ { id: "missing", raisedAt: persistent.raisedAt } ],
                "user")).toEqual({ refused: 0 });
            expect(store.notifications.value).toBe(shown);

            // Dismissed anyway, every generation that the view shows leaves it.
            post.mockResolvedValue({ refused: 0 });
            expect(await store.dismissRefs([ { id: "persistent", raisedAt: persistent.raisedAt } ],
                "force")).toEqual({ refused: 0 });
            expect(store.notifications.value).toEqual([]);
            expect(post).toHaveBeenLastCalledWith("notifications/dismiss", {
                refs: [ { id: "persistent", raisedAt: persistent.raisedAt } ], reason: "force"
            });
        });

    it("stops a dismissal at a request that fails, and keeps what the requests before did",
        async () => {
            const view = newestFirst(Array.from({ length: 250 },
                (_, index) => makeNotification(`h${index}`, index)));
            servePages(view, 1);
            const store = new NotificationStore();
            await store.whenLoaded();
            const post = vi.fn(async () => ({ refused: 0 }));
            post.mockResolvedValueOnce({ refused: 0 })
                .mockRejectedValueOnce(JSON.stringify({ code: "invalid-input" }));
            server.postWithSilentErrors = post as typeof server.postWithSilentErrors;

            const kept = view.slice(200);
            const reloaded = servePages(kept, 2);
            await expect(store.dismissRefs(view, "force")).rejects
                .toMatchObject({ code: "invalid-input" });
            expect(post).toHaveBeenCalledTimes(2);
            expect(reloaded.get).toHaveBeenCalledOnce();
            expect(store.notifications.value).toEqual(kept);
        });

    it("waits for the whole view before a selection, and writes nothing when it fails to load",
        async () => {
            vi.useFakeTimers();
            const view = newestFirst(Array.from({ length: 250 },
                (_, index) => makeNotification(`w${index}`, index)));
            const post = vi.fn(async (_url: string, _body: { refs: unknown[] }) =>
                ({ refused: 0 }));
            server.postWithSilentErrors = post as typeof server.postWithSilentErrors;

            // A click while the second page is held acts on both pages, and the marks go at once.
            let pages = servePages(view, 1, true);
            let store = new NotificationStore();
            void store.reload();
            await vi.waitFor(() => expect(pages.waiting).toBe(1));
            pages.release();
            await vi.waitFor(() => expect(pages.waiting).toBe(1));
            const marking = store.markSelection({}, "read");
            await settle();
            expect(post).not.toHaveBeenCalled();
            pages.release();
            expect(await marking).toBe(250);
            expect(post.mock.calls.map(([ , body ]) => body.refs.length)).toEqual([ 200, 50 ]);
            expect(vi.getTimerCount()).toBe(0);

            post.mockClear();
            pages = servePages(view, 1, true);
            store = new NotificationStore();
            void store.reload();
            await vi.waitFor(() => expect(pages.waiting).toBe(1));
            pages.release();
            await vi.waitFor(() => expect(pages.waiting).toBe(1));
            const clearing = store.dismissSelection({});
            const reloaded = servePages([], 2);
            pages.release();
            expect(await clearing).toEqual({ dismissed: 250, kept: 0 });
            expect(post.mock.calls.map(([ , body ]) => body.refs.length)).toEqual([ 200, 50 ]);
            expect(reloaded.get).toHaveBeenCalledOnce();

            // A second page that fails leaves the view partial: both calls write nothing.
            post.mockClear();
            const failing = vi.fn(async (url: string) => {
                if (url.includes("after=")) {
                    throw JSON.stringify({ code: "not-initialized" });
                }
                return {
                    notifications: view.slice(0, 200), changeId: 1, counts: countsOf(view),
                    next: view[199].notificationId
                } satisfies NotificationListResponse;
            });
            server.getWithSilentErrors = failing as typeof server.getWithSilentErrors;
            store = new NotificationStore();
            await expect(store.markSelection({}, "read")).rejects
                .toMatchObject({ code: "not-initialized" });
            await expect(store.dismissSelection({})).rejects
                .toMatchObject({ code: "not-initialized" });
            expect(store.notifications.value).toHaveLength(200);
            expect(post).not.toHaveBeenCalled();
        });

    it("implements the notification API over the routes, by their codes", async () => {
        const tagged = makeNotification("tagged", 2, { tag: "trilium:reminder:abc" });
        const other = makeNotification("other", 1, { tag: "other" });
        servePages([ tagged, other ], 1);
        const store = new NotificationStore();
        await store.whenLoaded();
        expect(await store.getByTag("trilium:reminder:abc")).toEqual([ tagged ]);
        expect(await store.getById("missing")).toBeNull();

        const refusals: Record<string, string> = {};
        const answer = (key: string, body: object) => {
            if (refusals[key]) {
                throw JSON.stringify({ code: refusals[key] });
            }
            return body;
        };
        server.postWithSilentErrors = vi.fn(async (url: string) =>
            answer(url, { notification: tagged })) as typeof server.postWithSilentErrors;
        server.patch = vi.fn(async () =>
            answer("patch", { notification: tagged })) as typeof server.patch;

        expect(await store.create({ title: "New" })).toBe(tagged);
        expect(ws.waitForMaxKnownEntityChangeId).toHaveBeenCalled();
        expect(server.postWithSilentErrors).toHaveBeenLastCalledWith("notifications",
            { title: "New" }, undefined, undefined);
        // A script names its note, which the backend records as the producer.
        expect(await store.create({ title: "Named" }, "spec0front")).toBe(tagged);
        expect(server.postWithSilentErrors).toHaveBeenLastCalledWith("notifications",
            { title: "Named" }, undefined, { [NOTIFICATION_SCRIPT_HEADER]: "spec0front" });
        refusals.notifications = "category-off";
        expect(await store.create({ title: "Off" })).toBeNull();
        refusals.notifications = "budget";
        const refused = store.create({ title: "Many" });
        await expect(refused).rejects.toBeInstanceOf(NotificationRequestError);
        await expect(refused).rejects.toMatchObject({ code: "budget", message: "budget" });

        expect(await store.update("tagged", { title: "Patched" })).toBe(tagged);
        expect(server.patch).toHaveBeenLastCalledWith("notifications/tagged",
            { patch: { title: "Patched" }, expected: undefined }, undefined,
            { silentBadRequest: true, silentNotFound: true, silentConflict: true });
        refusals.patch = "stale-revision";
        expect(await store.update(tagged, { title: "Stale" })).toBeNull();
        expect(server.patch).toHaveBeenLastCalledWith("notifications/tagged",
            { patch: { title: "Stale" }, expected: "r1" }, undefined, expect.anything());
        refusals.patch = "not-found";
        expect(await store.update("gone", {})).toBeNull();
        refusals.patch = "too-large";
        await expect(store.update("tagged", {})).rejects.toMatchObject({ code: "too-large" });

        const post = vi.fn(async () => ({ refused: 0 }));
        server.postWithSilentErrors = post as typeof server.postWithSilentErrors;
        await store.dismiss("tagged");
        await store.dismiss({ id: "other", raisedAt: other.raisedAt });
        await store.dismiss("missing");
        expect(post.mock.calls).toEqual([ tagged, other ].map(({ id, raisedAt }) => [
            "notifications/dismiss", { refs: [ { id, raisedAt } ], reason: "handler" }
        ]));

        // Text that is not a refusal of a notification route has no code of its own.
        server.postWithSilentErrors = vi.fn(async () => {
            throw "rejected by browser";
        }) as typeof server.postWithSilentErrors;
        await expect(store.create({ title: "Offline" }))
            .rejects.toMatchObject({ code: "internal" });
    });

    it("subscribes once, and ignores changes before it starts", () => {
        const store = new NotificationStore();
        store.applyEntityChanges([ rowChange(makeNotification("early", 1), 1) ]);
        expect(store.notifications.value).toEqual([]);

        servePages([], 1);
        store.start();
        store.start();
        expect(ws.messageHandlers).toHaveLength(1);
    });

    it("tells its listeners of each publication, with its cause", async () => {
        const shown = makeNotification("shown", 1);
        server.getWithSilentErrors = vi.fn(async (): Promise<NotificationListResponse> => ({
            notifications: [ shown ], changeId: 1, counts: countsOf([ shown ]),
            transients: [], transientSeq: 0
        })) as typeof server.getWithSilentErrors;
        const store = new NotificationStore();
        store.start();
        await store.whenLoaded();
        const publications = recordPublications(store);
        const remove = store.subscribe(() => {});

        store.applyEntityChanges([ markChange(shown, "seen", 2) ]);
        store.registerActionHandler("spec:handler", () => {});
        ws.messageHandlers[0]({
            type: "transient-notifications", seq: 1, changed: [], removed: [ "gone" ]
        });
        const failure = JSON.stringify({ code: "not-initialized" });
        server.getWithSilentErrors = vi.fn(async () => {
            throw failure;
        }) as typeof server.getWithSilentErrors;
        await store.reload();
        remove();

        expect(publications).toEqual([
            { cause: "live", isView: true },
            { cause: "live", isView: false },
            { cause: "live", isView: false },
            { cause: "failed", isView: true, error: failure }
        ]);
    });

    it("hands an announced delivery to the channel runner, and nothing else", async () => {
        channels.runForwardedDelivery.mockClear();
        servePages([], 1);
        const store = new NotificationStore();
        store.start();
        ws.messageHandlers[0]({ type: "notification-alert", notificationId: "a" });
        ws.messageHandlers[0]({ type: "notifications-due" });
        const forward = {
            type: "notification-forward", deliveryKey: "k1", channelId: "c1"
        } as const;
        ws.messageHandlers[0](forward);

        await vi.waitFor(() => expect(channels.runForwardedDelivery).toHaveBeenCalledOnce());
        expect(channels.runForwardedDelivery).toHaveBeenCalledWith(forward);
    });

    it("logs a failed delivery by its code", async () => {
        servePages([], 1);
        const store = new NotificationStore();
        store.start();
        channels.runForwardedDelivery.mockRejectedValueOnce(JSON.stringify({ code: "not-found" }));
        ws.messageHandlers[0]({ type: "notification-forward", deliveryKey: "k1", channelId: "c1" });

        await vi.waitFor(() => expect(ws.logError).toHaveBeenCalledExactlyOnceWith(
            "A notification request failed: forward, not-found."));
    });

    it("asks for the summary of reminders after its first load and after each reconnect",
        async () => {
            const pages = servePages([], 1, true);
            const post = vi.mocked(server.postWithSilentErrors);
            const store = new NotificationStore();
            store.start();
            await vi.waitFor(() => expect(pages.waiting).toBe(1));
            await settle();
            expect(post).not.toHaveBeenCalled();
            pages.release();
            await store.whenLoaded();
            await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
            expect(post).toHaveBeenCalledWith("reminders/summary");

            // A load for another reason asks for no summary.
            servePages([], 2);
            ws.messageHandlers[0]({ type: "notifications-due" });
            ws.messageHandlers[0]({ type: "protectedSessionLogin" });
            await store.whenLoaded();
            await settle();
            expect(post).toHaveBeenCalledOnce();

            ws.reconnectListeners[0]();
            await store.whenLoaded();
            await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
            expect(post).toHaveBeenLastCalledWith("reminders/summary");
        });

    it("logs a failed request for the summary of reminders", async () => {
        servePages([], 1);
        server.postWithSilentErrors = vi.fn(async () => {
            throw new Error("The backend stopped.");
        }) as typeof server.postWithSilentErrors;
        const store = new NotificationStore();
        store.start();
        await store.whenLoaded();
        await vi.waitFor(() => expect(ws.logError).toHaveBeenCalledExactlyOnceWith(
            "A notification request failed: summary, internal."));
    });

    it("ignores the messages of other features, and the tokens of no notification it shows",
        async () => {
            const pages = servePages([
                makeNotification("builtIn", 2),
                makeNotification("script", 1, { producer: "script:spec0front" })
            ], 1);
            const store = new NotificationStore();
            store.start();
            await store.whenLoaded();

            ws.messageHandlers[0]({ type: "ping" });
            ws.messageHandlers[0]({ type: "protectedSessionLogout" });
            store.applyEtapiTokenChanges([ "tokenA" ]);
            await settle();
            expect(pages.get).toHaveBeenCalledOnce();
        });

    it("waits for a notification to reach it, or gives up", async () => {
        vi.useFakeTimers();
        servePages([], 1);
        const store = new NotificationStore();
        store.start();
        await vi.runAllTimersAsync();
        const notification = makeNotification("later", 1);

        const found = store.waitFor(notification.notificationId, 5000);
        const missing = store.waitFor("never", 5000);
        store.applyEntityChanges([ rowChange(notification, 2) ]);
        expect(await found).toBe(notification);
        expect(await store.waitFor(notification.notificationId, 5000)).toBe(notification);

        await vi.advanceTimersByTimeAsync(5000);
        expect(await missing).toBeNull();

        // One that gives up leaves the others that wait for the same notification.
        const slow = makeNotification("slow", 2);
        const impatient = store.waitFor(slow.notificationId, 1000);
        const patient = store.waitFor(slow.notificationId, 5000);
        await vi.advanceTimersByTimeAsync(1000);
        expect(await impatient).toBeNull();
        store.applyEntityChanges([ rowChange(slow, 3) ]);
        expect(await patient).toBe(slow);
    });

    it("logs a failed load by its code and keeps what it showed", async () => {
        servePages([ makeNotification("shown", 1) ], 1);
        const store = new NotificationStore();
        await store.whenLoaded();

        server.getWithSilentErrors = vi.fn(async () => {
            throw JSON.stringify({ code: "not-initialized" });
        }) as typeof server.getWithSilentErrors;
        await store.reload();

        expect(store.notifications.value.map(({ id }) => id)).toEqual([ "shown" ]);
        expect(ws.logError).toHaveBeenCalledWith(
            "A notification request failed: load, not-initialized.");
    });

    it("drops the failure of a load that a newer load replaced", async () => {
        const shown = makeNotification("shown", 1);
        let fail = (_reason: unknown) => {};
        const get = vi.fn(async (): Promise<NotificationListResponse> => ({
            notifications: [ shown ], changeId: 1, counts: countsOf([ shown ])
        }));
        get.mockImplementationOnce(() => new Promise<NotificationListResponse>(
            (_resolve, reject) => {
                fail = reject;
            }));
        server.getWithSilentErrors = get as typeof server.getWithSilentErrors;
        const store = new NotificationStore();

        const replaced = store.reload();
        await store.reload();
        fail(JSON.stringify({ code: "not-initialized" }));
        await replaced;
        expect(get).toHaveBeenCalledTimes(2);
        expect(ws.logError).not.toHaveBeenCalled();
        expect(store.notifications.value).toEqual([ shown ]);
        expect(store.isLoaded.value).toBe(true);
    });

    it("keeps no counts of an earlier load when the first page has none", async () => {
        const notification = makeNotification("counted", 1);
        servePages([ notification ], 1);
        const store = new NotificationStore();
        await store.whenLoaded();
        expect(store.counts.value).toMatchObject({ pending: 1, unread: 1 });

        server.getWithSilentErrors = vi.fn(async () => ({
            notifications: [ notification ], changeId: 2
        })) as typeof server.getWithSilentErrors;
        await store.reload();
        expect(store.counts.value).toBeNull();
    });
});

describe("render hooks", () => {
    function hookOf(
        name: string,
        overrides: Partial<NotificationRenderHook> = {}
    ): NotificationRenderHook {
        return { name, filter: { handler: name }, render: () => null, ...overrides };
    }

    /** A new store, the names of its hooks, and what it publishes. */
    function createStore() {
        const store = new NotificationStore();
        const publications: StorePublication[] = [];
        store.subscribe((publication) => publications.push(publication));
        return {
            store, publications,
            names: () => store.renderHooks.value.map(({ name }) => name)
        };
    }

    it("keep the order of their registration, and one of a registered name takes its place", () => {
        const { store, publications, names } = createStore();
        const removeFirst = store.registerRenderHook(hookOf("spec:first"));
        const list = store.renderHooks.value;
        store.registerRenderHook(hookOf("spec:second"));
        expect(names()).toEqual([ "spec:first", "spec:second" ]);
        expect(store.renderHooks.value).not.toBe(list);
        expect(publications).toEqual(Array(2).fill({ cause: "live", isView: false }));

        // A hook can be an object of a class, whose `render()` reads its fields.
        const removeLater = store.registerRenderHook(new class implements NotificationRenderHook {

            readonly name = "spec:first";
            readonly filter = { tag: "build" };
            private readonly title = "Later";

            render({ rendition }: NotificationRenderContext) {
                return { title: `${rendition.title}, ${this.title}` };
            }

        }());
        expect(names()).toEqual([ "spec:first", "spec:second" ]);
        const [ first ] = store.renderHooks.value;
        expect(first.filter).toEqual({ tag: "build" });
        const context = { rendition: { title: "Now", icon: "bx" } } as NotificationRenderContext;
        expect(first.render(context)).toEqual({ title: "Now, Later" });

        publications.length = 0;
        removeFirst();
        expect(names()).toEqual([ "spec:first", "spec:second" ]);
        expect(publications).toEqual([]);
        removeLater();
        removeLater();
        expect(names()).toEqual([ "spec:second" ]);
        expect(publications).toEqual([ { cause: "live", isView: false } ]);
    });

    it("keep a copy of their filter, and are refused when a check fails", () => {
        const { store, publications } = createStore();
        const filter: NotificationRenderFilter = { tag: "build" };
        store.registerRenderHook(hookOf("spec:hook", { filter, isLiveOnly: true }));
        filter.tag = "changed";
        const [ registered ] = store.renderHooks.value;
        expect(registered).toMatchObject({ filter: { tag: "build" }, isLiveOnly: true });
        expect(Object.isFrozen(registered.filter)).toBe(true);

        publications.length = 0;
        for (const broken of [
            hookOf("a b"), hookOf("spec:other", { filter: {} }),
            hookOf("spec:other", { render: undefined as never })
        ]) {
            expect(() => store.registerRenderHook(broken))
                .toThrow(new NotificationRequestError("invalid-input"));
        }
        expect(store.renderHooks.value).toEqual([ registered ]);
        expect(publications).toEqual([]);
    });

    it("have fifty distinct filters at most, without those of the hooks that are live only", () => {
        const { store, publications, names } = createStore();
        for (let index = 0; index <= 50; index++) {
            store.registerRenderHook(hookOf(`spec:shared-${index}`, { filter: { tag: "a" } }));
        }
        for (let index = 1; index < 50; index++) {
            store.registerRenderHook(hookOf(`spec:own-${index}`));
        }
        const hooks = store.renderHooks.value;
        publications.length = 0;
        expect(() => store.registerRenderHook(hookOf("spec:last"))).toThrow(/spec:last.* 50 /);
        expect(() => store.registerRenderHook(hookOf("spec:shared-3"))).toThrow(/spec:shared-3/);
        expect(store.renderHooks.value).toBe(hooks);
        expect(publications).toEqual([]);

        store.registerRenderHook(hookOf("spec:own-3", { filter: { handler: "spec:new" } }));
        store.registerRenderHook(hookOf("spec:live", { isLiveOnly: true }));
        expect(names()).toHaveLength(101);
    });
});

describe("transient notifications and handlers", () => {
    function transientOf(id: string, title: string): TransientNotification {
        return {
            id, type: "transient", producer: "client", createdAt: "2026-11-27 10:00:00.000Z", title
        };
    }

    function message(
        seq: number,
        changed: TransientNotification[],
        removed: string[] = []
    ): WebSocketMessage {
        return { type: "transient-notifications", seq, changed, removed };
    }

    function idsOf(store: NotificationStore) {
        return store.transients.value.map(({ id }) => id);
    }

    /**
     * Answers `GET notifications` with `served.list`, or fails while `isDown`. While `isHeld`, an
     * answer waits for its function in `releases`.
     */
    function serveTransients(list: { transients: TransientNotification[]; transientSeq: number }) {
        const served = { list, isDown: false, isHeld: false, releases: [] as (() => void)[] };
        const get = vi.fn(async () => {
            if (served.isDown) {
                throw new Error("The backend is down.");
            }
            const page = { notifications: [], changeId: 1, counts: countsOf([]), ...served.list };
            if (served.isHeld) {
                await new Promise<void>((resolve) => served.releases.push(resolve));
            }
            return page;
        });
        server.getWithSilentErrors = get as typeof server.getWithSilentErrors;
        return { served, get };
    }

    /** Answers the requests of transient handles as the backend does, with the token sent. */
    function serveHandles() {
        const put = vi.fn(async (_url: string, request: TransientNotificationPutRequest) =>
            ({ token: request.token ?? "" }));
        const remove = vi.fn(async () => undefined);
        server.put = put as unknown as typeof server.put;
        server.remove = remove as typeof server.remove;
        return { put, remove };
    }

    it("take the list of the first page, then the messages in order, and the list after a gap",
        async () => {
            let list = { transients: [ transientOf("a", "A") ], transientSeq: 4 };
            const get = vi.fn(async () => ({
                notifications: [], changeId: 1, counts: countsOf([]), ...list
            }));
            server.getWithSilentErrors = get as typeof server.getWithSilentErrors;
            const store = new NotificationStore();
            store.start();
            const send = (sent: WebSocketMessage) => ws.messageHandlers[0](sent);
            // A message that comes before the list waits for it.
            send(message(5, [ transientOf("b", "B") ]));
            await vi.waitFor(() => expect(store.isLoaded.value).toBe(true));
            expect(idsOf(store)).toEqual([ "a", "b" ]);
            expect(store.transients.value.every((transient) => Object.isFrozen(transient)))
                .toBe(true);

            send(message(5, [ transientOf("b", "Older") ]));
            send(message(6, [ transientOf("a", "Changed") ], [ "b" ]));
            expect(store.transients.value.map(({ title }) => title)).toEqual([ "Changed" ]);

            // Message 9 after 6: the list loads, and the message waits for it.
            list = { transients: [ transientOf("c", "C") ], transientSeq: 8 };
            get.mockClear();
            send(message(9, [ transientOf("d", "D") ]));
            expect(get).toHaveBeenCalledWith("notifications");
            await vi.waitFor(() => expect(idsOf(store)).toEqual([ "c", "d" ]));

            // A backend that restarted counts from zero again, which a reconnect takes.
            list = { transients: [], transientSeq: 0 };
            ws.reconnectListeners[0]();
            await vi.waitFor(() => expect(idsOf(store)).toEqual([]));
            send(message(1, [ transientOf("e", "E") ]));
            expect(idsOf(store)).toEqual([ "e" ]);
        });

    it("drop the messages that they held for a backend that restarted", async () => {
        const { served, get } = serveTransients({ transients: [], transientSeq: 4 });
        const store = new NotificationStore();
        store.start();
        await vi.waitFor(() => expect(store.isLoaded.value).toBe(true));
        const send = (sent: WebSocketMessage) => ws.messageHandlers[0](sent);

        // Message 9 after 4 waits for a list, and the request for it fails: the backend is down.
        served.isDown = true;
        send(message(9, [ transientOf("old", "Old") ]));
        await settle();

        served.isDown = false;
        served.isHeld = true;
        served.list = { transients: [], transientSeq: 0 };
        get.mockClear();
        ws.reconnectListeners[0]();
        await vi.waitFor(() => expect(served.releases).toHaveLength(1));
        served.releases[0]();
        await settle();
        send(message(1, [ transientOf("new", "New") ]));
        await settle();
        expect(get).toHaveBeenCalledOnce();
        expect(idsOf(store)).toEqual([ "new" ]);
    });

    it("drop a list that the backend gave before it restarted", async () => {
        const { served } = serveTransients({ transients: [], transientSeq: 4 });
        const store = new NotificationStore();
        store.start();
        await vi.waitFor(() => expect(store.isLoaded.value).toBe(true));
        const send = (sent: WebSocketMessage) => ws.messageHandlers[0](sent);

        // Message 9 after 4: the list of the old backend comes only after the reconnect.
        served.isHeld = true;
        served.list = { transients: [ transientOf("old", "Old") ], transientSeq: 8 };
        send(message(9, [ transientOf("older", "Older") ]));
        await vi.waitFor(() => expect(served.releases).toHaveLength(1));

        served.isHeld = false;
        served.list = { transients: [], transientSeq: 0 };
        ws.reconnectListeners[0]();
        await settle();
        served.releases[0]();
        await settle();
        send(message(1, [ transientOf("new", "New") ]));
        expect(idsOf(store)).toEqual([ "new" ]);
    });

    it("keep the newest 100 messages that wait for the list, and load it again after a gap",
        async () => {
            const { served, get } = serveTransients({ transients: [], transientSeq: 5 });
            const store = new NotificationStore();
            store.start();
            // 101 messages wait for the first list: the oldest, 6, is dropped, which leaves a gap.
            for (let seq = 6; seq <= 106; seq++) {
                ws.messageHandlers[0](message(seq, [ transientOf(`t${seq}`, `T${seq}`) ]));
            }
            served.list = { transients: [ transientOf("listed", "Listed") ], transientSeq: 106 };

            await vi.waitFor(() => expect(idsOf(store)).toEqual([ "listed" ]));
            // The 100 messages after the gap wait for one request of the list.
            expect(get).toHaveBeenCalledTimes(2);
        });

    it("keep waiting for the list of a backend that restarted when an older request fails",
        async () => {
            const { served, get } = serveTransients({ transients: [], transientSeq: 4 });
            const store = new NotificationStore();
            store.start();
            await vi.waitFor(() => expect(store.isLoaded.value).toBe(true));
            const send = (sent: WebSocketMessage) => ws.messageHandlers[0](sent);

            // Message 9 after 4 asks for the list, and that request fails only after a reconnect.
            let fail = () => {};
            get.mockImplementationOnce(() => new Promise<never>((_resolve, reject) => {
                fail = () => reject(new Error("The backend is down."));
            }));
            send(message(9, [ transientOf("old", "Old") ]));
            served.list = { transients: [], transientSeq: 0 };
            ws.reconnectListeners[0]();
            await store.whenLoaded();

            // Message 3 after 0 asks the new backend for its list, while the old request fails.
            served.isHeld = true;
            served.list = { transients: [ transientOf("new", "New") ], transientSeq: 3 };
            send(message(3, [ transientOf("new", "New") ]));
            fail();
            await settle();
            expect(ws.logError).toHaveBeenCalledExactlyOnceWith(
                "A notification request failed: transients, internal.");

            // Message 4 waits for that list, without a request of its own.
            get.mockClear();
            send(message(4, [ transientOf("next", "Next") ]));
            expect(get).not.toHaveBeenCalled();
            served.releases[0]();
            await vi.waitFor(() => expect(idsOf(store)).toEqual([ "new", "next" ]));
        });

    it("send the changes of a handle merged, four a second at most, and keep it alive",
        async () => {
            vi.useFakeTimers();
            const { put, remove } = serveHandles();
            const store = new NotificationStore();

            const handle = store.createTransientNotification(
                { title: "Import", progress: 0 }, { scope: "shared" }, "spec0front");
            const path = `notifications/transient/${handle.id}`;
            expect(handle.id).toMatch(/^[A-Za-z0-9]{16}$/);
            expect(store.getOwnTransient(handle.id)).toBe(handle);
            await vi.advanceTimersByTimeAsync(0);
            const token = put.mock.calls[0]?.[1].token;
            expect(token).toMatch(/^[A-Za-z0-9]{32}$/);
            expect(put).toHaveBeenCalledExactlyOnceWith(path,
                { notification: { title: "Import", progress: 0 }, token }, undefined,
                expect.objectContaining({
                    headers: { [NOTIFICATION_SCRIPT_HEADER]: "spec0front" }
                }));

            for (let step = 1; step <= 10; step++) {
                handle.setProgress(step / 10);
                await vi.advanceTimersByTimeAsync(50);
            }
            expect(put).toHaveBeenCalledTimes(3);
            expect(put).toHaveBeenLastCalledWith(path,
                { notification: { title: "Import", progress: 1 }, token },
                undefined, expect.anything());

            await vi.advanceTimersByTimeAsync(19_999);
            expect(put).toHaveBeenCalledTimes(3);
            // The fake clock runs a zero delay set inside a timer only on a later tick.
            await vi.advanceTimersByTimeAsync(2);
            expect(put).toHaveBeenCalledTimes(4);

            // A dismissal goes out at once, and drops the change that waits.
            handle.setTitle("Changed");
            handle.dismiss();
            await vi.advanceTimersByTimeAsync(1000);
            expect(put).toHaveBeenCalledTimes(4);
            expect(remove).toHaveBeenCalledExactlyOnceWith(path, undefined, { token },
                expect.anything());
            expect(store.getOwnTransient(handle.id)).toBeUndefined();

            const early = store.createTransientNotification({ title: "Short" });
            early.dismiss();
            await vi.advanceTimersByTimeAsync(1000);
            expect(put).toHaveBeenCalledTimes(4);
            expect(remove).toHaveBeenCalledOnce();
        });

    it("keep their notification when the answer to its creation is lost", async () => {
        vi.useFakeTimers();
        const { put, remove } = serveHandles();
        put.mockRejectedValueOnce(new Error("The connection was lost."));
        const handle = new NotificationStore().createTransientNotification({ title: "Import" });
        await vi.advanceTimersByTimeAsync(0);
        const token = put.mock.calls[0]?.[1].token;
        expect(token).toMatch(/^[A-Za-z0-9]{32}$/);

        handle.setProgress(0.5);
        await vi.advanceTimersByTimeAsync(250);
        expect(put).toHaveBeenCalledTimes(2);
        expect(put).toHaveBeenLastCalledWith(`notifications/transient/${handle.id}`,
            { notification: { title: "Import", progress: 0.5 }, token }, undefined,
            expect.anything());
        handle.dismiss();
        await vi.advanceTimersByTimeAsync(0);
        expect(remove).toHaveBeenCalledExactlyOnceWith(`notifications/transient/${handle.id}`,
            undefined, { token }, expect.anything());
    });

    it("log a refused request of a handle by its code, and try again with the next change",
        async () => {
            vi.useFakeTimers();
            const put = vi.fn(async () => {
                throw JSON.stringify({ code: "transient-limit" });
            });
            server.put = put as typeof server.put;
            const handle = new NotificationStore().createTransientNotification({ title: "Full" });
            await vi.advanceTimersByTimeAsync(0);
            expect(ws.logError).toHaveBeenCalledWith(
                "A notification request failed: transient, transient-limit.");

            // A refused creation leaves nothing to keep alive.
            await vi.advanceTimersByTimeAsync(60_000);
            expect(put).toHaveBeenCalledOnce();
            handle.setTitle("Again");
            await vi.advanceTimersByTimeAsync(250);
            expect(put).toHaveBeenCalledTimes(2);
        });

    it("send a change made during a request after it, and end the notification after it",
        async () => {
            vi.useFakeTimers();
            const { put, remove } = serveHandles();
            const answers: (() => void)[] = [];
            put.mockImplementation((_url, request) => new Promise<{ token: string }>(
                (resolve) => {
                    answers.push(() => resolve({ token: request.token ?? "" }));
                }));
            const handle = new NotificationStore().createTransientNotification({ title: "Import" });
            const path = `notifications/transient/${handle.id}`;
            await vi.advanceTimersByTimeAsync(0);
            expect(put).toHaveBeenCalledOnce();
            const token = put.mock.calls[0]?.[1].token;

            // A change during a request goes out once the request is answered.
            handle.setProgress(0.5);
            await vi.advanceTimersByTimeAsync(1000);
            expect(put).toHaveBeenCalledOnce();
            answers.shift()?.();
            await vi.advanceTimersByTimeAsync(10);
            expect(put).toHaveBeenCalledTimes(2);
            expect(put).toHaveBeenLastCalledWith(path,
                { notification: { title: "Import", progress: 0.5 }, token }, undefined,
                expect.anything());

            // A dismissal during a request ends the notification once the request is answered,
            // and the refusal of the end is logged by its code.
            remove.mockRejectedValueOnce(JSON.stringify({ code: "not-owner" }));
            handle.dismiss();
            await vi.advanceTimersByTimeAsync(1000);
            expect(remove).not.toHaveBeenCalled();
            answers.shift()?.();
            await vi.advanceTimersByTimeAsync(10);
            expect(remove).toHaveBeenCalledExactlyOnceWith(path, undefined, { token },
                expect.anything());
            expect(ws.logError).toHaveBeenCalledExactlyOnceWith(
                "A notification request failed: transient, not-owner.");

            // Nothing keeps the ended notification alive.
            await vi.advanceTimersByTimeAsync(60_000);
            expect(put).toHaveBeenCalledTimes(2);
        });

    it("show a handle of the window scope without a request, its changes merged", async () => {
        vi.useFakeTimers({ now: BASE_MS });
        const { put, remove } = serveHandles();
        const store = new NotificationStore();
        const published: number[] = [];
        store.transients.subscribe((transients) => published.push(transients.length));

        const handle = store.createTransientNotification(
            { title: "Index" }, { scope: "window" }, "spec0front");
        handle.setProgress(0);
        expect(handle.id).toMatch(/^[A-Za-z0-9]{16}$/);
        expect(store.getOwnTransient(handle.id)).toBe(handle);
        await settle();
        expect(store.transients.value).toEqual([ {
            id: handle.id, type: "transient", producer: "script:spec0front",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Index", progress: 0
        } ]);
        expect(Object.isFrozen(store.transients.value[0])).toBe(true);

        // The changes of one task show as one, and keep the time of the creation.
        vi.setSystemTime(BASE_MS + 5000);
        handle.setProgress(0.5);
        handle.setProgressLabel("Half");
        handle.setDescription("Second step");
        handle.setIcon("bx bx-run");
        handle.setActions([ { id: "stop", caption: "Stop" } ]);
        await settle();
        expect(store.transients.value).toEqual([ {
            id: handle.id, type: "transient", producer: "script:spec0front",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Index", description: "Second step",
            icon: "bx bx-run", progress: 0.5, progressLabel: "Half",
            actions: [ { id: "stop", caption: "Stop" } ]
        } ]);
        expect(published).toEqual([ 0, 1, 1 ]);

        // A second dismissal and a later setter do nothing.
        handle.dismiss();
        handle.dismiss();
        handle.setTitle("Late");
        await settle();
        expect(store.transients.value).toEqual([]);
        expect(store.getOwnTransient(handle.id)).toBeUndefined();
        expect(published).toEqual([ 0, 1, 1, 0 ]);

        // Without a script, the producer is the client.
        store.createTransientNotification({ title: "Plain" }, { scope: "window" });
        await settle();
        expect(idsOf(store)).toHaveLength(1);
        expect(store.transients.value[0].producer).toBe("client");

        await vi.advanceTimersByTimeAsync(120_000);
        expect(idsOf(store)).toHaveLength(1);
        expect(put).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
    });

    it("keep those of the window scope over the lists and the messages of the backend",
        async () => {
            vi.useFakeTimers({ now: BASE_MS + 60_000, toFake: [ "Date" ] });
            const { served, get } = serveTransients({
                transients: [ transientOf("a", "A") ], transientSeq: 4
            });
            const store = new NotificationStore();
            store.start();
            await vi.waitFor(() => expect(store.isLoaded.value).toBe(true));
            const send = (sent: WebSocketMessage) => ws.messageHandlers[0](sent);

            const handle = store.createTransientNotification({ title: "W" }, { scope: "window" });
            await settle();
            // Oldest first: the backend created "a" a minute earlier, and "z" five minutes later.
            const later = { ...transientOf("z", "Z"), createdAt: "2026-11-27 10:05:00.000Z" };
            send(message(5, [ later ]));
            expect(idsOf(store)).toEqual([ "a", handle.id, "z" ]);

            send(message(6, [], [ "a", "z" ]));
            expect(idsOf(store)).toEqual([ handle.id ]);

            // A backend that restarted has none of its own, and never had this one.
            served.list = { transients: [], transientSeq: 0 };
            get.mockClear();
            ws.reconnectListeners[0]();
            await vi.waitFor(() => expect(get).toHaveBeenCalledOnce());
            await settle();
            expect(idsOf(store)).toEqual([ handle.id ]);
        });

    it("refuse options without a valid scope", () => {
        const store = new NotificationStore();
        for (const options of [ { scope: "tab" }, { scope: null }, "window", null ]) {
            let code: string | undefined;
            try {
                store.createTransientNotification({ title: "Index" }, options as never);
            } catch (e) {
                code = e instanceof NotificationRequestError ? e.code : `thrown: ${e}`;
            }
            expect(code, JSON.stringify(options)).toBe("invalid-input");
        }
        expect(store.transients.value).toEqual([]);
    });

    it("log an input that the window scope refuses by its code, and keep what it showed",
        async () => {
            const refusal = (code: string) =>
                `A transient notification of the window scope was refused: ${code}.`;
            const store = new NotificationStore();
            const handle = store.createTransientNotification(
                { title: "Index" }, { scope: "window" });
            await settle();
            handle.setProgress(5);
            await settle();
            expect(ws.logError).toHaveBeenCalledExactlyOnceWith(refusal("invalid-input"));
            expect(store.transients.value).toEqual([ expect.objectContaining({ title: "Index" }) ]);
            expect(store.transients.value[0]).not.toHaveProperty("progress");

            // The refused value stays in the handle until a setter replaces it.
            handle.setProgressLabel("Soon");
            await settle();
            expect(ws.logError).toHaveBeenCalledTimes(2);
            expect(store.transients.value[0]).not.toHaveProperty("progressLabel");
            handle.setProgress(0.5);
            await settle();
            expect(store.transients.value).toEqual([
                expect.objectContaining({ title: "Index", progress: 0.5, progressLabel: "Soon" })
            ]);

            // The changes of one task are one input: the title alone could not be cleared.
            handle.setTitle("");
            handle.setProtectedTitle("Bank");
            await settle();
            expect(ws.logError).toHaveBeenCalledTimes(2);
            expect(store.transients.value[0]).toEqual(expect.objectContaining({ sensitive: true }));
            expect(store.transients.value[0]).not.toHaveProperty("title");

            handle.setDescription("d".repeat(3000));
            await settle();
            expect(ws.logError).toHaveBeenLastCalledWith(refusal("too-large"));
            expect(store.transients.value[0]).not.toHaveProperty("description");
            handle.dismiss();

            // An input that fails at the creation shows once a change makes it pass.
            ws.logError.mockClear();
            const untitled = store.createTransientNotification(
                { icon: "bx bx-run" }, { scope: "window" });
            await settle();
            expect(ws.logError).toHaveBeenCalledExactlyOnceWith(refusal("invalid-input"));
            expect(store.transients.value).toEqual([]);
            untitled.setTitle("Titled");
            await settle();
            expect(store.transients.value).toEqual([
                expect.objectContaining({ title: "Titled", icon: "bx bx-run" })
            ]);
            untitled.dismiss();

            // A script cannot name a handler of a built-in feature.
            store.createTransientNotification(
                { title: "Sync", handler: "trilium:sync" }, { scope: "window" });
            await settle();
            expect(ws.logError).toHaveBeenLastCalledWith(refusal("reserved-name"));
            expect(ws.logError).toHaveBeenCalledTimes(2);
            expect(store.transients.value).toEqual([]);
        });

    it("show ten of the window scope at most, and the next one once a place is free",
        async () => {
            const store = new NotificationStore();
            const handles = Array.from({ length: 10 }, (_, index) =>
                store.createTransientNotification({ title: `Run ${index}` }, { scope: "window" }));
            await settle();
            expect(store.transients.value).toHaveLength(10);
            expect(ws.logError).not.toHaveBeenCalled();

            const eleventh = store.createTransientNotification(
                { title: "Late" }, { scope: "window" });
            await settle();
            expect(ws.logError).toHaveBeenCalledExactlyOnceWith(
                "A transient notification of the window scope was refused: transient-limit.");
            expect(store.transients.value).toHaveLength(10);
            // One that is shown still changes while the window has its limit.
            handles[0].setTitle("Changed");
            await settle();
            expect(store.transients.value.map(({ title }) => title)).toContain("Changed");

            handles[1].dismiss();
            eleventh.setProgress(0.1);
            await settle();
            expect(store.transients.value).toHaveLength(10);
            expect(store.transients.value)
                .toContainEqual(expect.objectContaining({ title: "Late", progress: 0.1 }));
            expect(ws.logError).toHaveBeenCalledOnce();
        });

    it("keep the text of a sensitive one of the window scope for a protected session",
        async () => {
            const uncheckedGlob = window.glob as { isProtectedSessionAvailable?: boolean };
            serveTransients({ transients: [], transientSeq: 0 });
            const store = new NotificationStore();
            store.start();
            await vi.waitFor(() => expect(store.isLoaded.value).toBe(true));
            // A sensitive one shows no title, so the spec finds each by its handler.
            const withHandler = (handler: string) =>
                store.transients.value.find((transient) => transient.handler === handler);

            store.createTransientNotification({
                title: "Bank", description: "Statement", progressLabel: "Half", sensitive: true,
                handler: "named"
            }, { scope: "window" });
            const withPublicText = store.createTransientNotification({
                title: "Public", protectedTitle: "Secret", handler: "both"
            }, { scope: "window" });
            await settle();
            expect(withHandler("named")).toEqual(expect.objectContaining({ sensitive: true }));
            expect(withHandler("both")).toEqual(expect.objectContaining({
                title: "Public", sensitive: true
            }));
            expect(JSON.stringify(store.transients.value))
                .not.toMatch(/Bank|Statement|Half|Secret/);

            // Nothing makes it plain again: the root text of a later change is private as well.
            withPublicText.setProtectedTitle("");
            withPublicText.setTitle("Plain now");
            await settle();
            expect(withHandler("both")).toEqual(expect.objectContaining({ sensitive: true }));
            expect(withHandler("both")).not.toHaveProperty("title");
            expect(JSON.stringify(store.transients.value)).not.toContain("Plain now");

            // The store reads the session from `glob`, which `ws.ts` sets before the handlers run.
            ws.messageHandlers[0]({ type: "protectedSessionLogin" });
            expect(JSON.stringify(store.transients.value))
                .not.toMatch(/Bank|Statement|Plain now/);

            // The session of the backend opens, whichever window entered the password.
            uncheckedGlob.isProtectedSessionAvailable = true;
            try {
                ws.messageHandlers[0]({ type: "protectedSessionLogin" });
                expect(withHandler("named")).toEqual(expect.objectContaining({
                    sensitive: true, protectedTitle: "Bank", protectedDescription: "Statement"
                }));
                expect(withHandler("named")).not.toHaveProperty("title");
                expect(withHandler("both")).toEqual(expect.objectContaining({
                    sensitive: true, protectedTitle: "Plain now"
                }));

                // With a private text of its own, the root text stays public as written.
                const backup = store.createTransientNotification(
                    { title: "Backup", handler: "own" }, { scope: "window" });
                backup.setProtectedDescription("Of the bank notes");
                await settle();
                expect(withHandler("own")).toEqual(expect.objectContaining({
                    title: "Backup", sensitive: true, protectedDescription: "Of the bank notes"
                }));

                // A page that loads during a protected session shows the private text at once.
                const loadedInSession = new NotificationStore();
                loadedInSession.createTransientNotification(
                    { title: "Bank", sensitive: true }, { scope: "window" });
                await settle();
                expect(loadedInSession.transients.value[0])
                    .toEqual(expect.objectContaining({ sensitive: true, protectedTitle: "Bank" }));
            } finally {
                delete uncheckedGlob.isProtectedSessionAvailable;
            }
        });

    it("wait for the note of one of the window scope, which makes it sensitive when protected",
        async () => {
            const notes: Record<string, { isProtected: boolean } | null> = {
                spec0plain: { isProtected: false }, spec0protected: { isProtected: true },
                spec0missing: null
            };
            let release = () => {};
            const isHeld = new Promise<void>((resolve) => (release = resolve));
            vi.spyOn(froca, "getNote").mockImplementation(async (noteId) => {
                if (noteId === "spec0failing") {
                    throw new Error("The backend is down.");
                }
                await isHeld;
                return notes[noteId] as never;
            });
            const store = new NotificationStore();
            const create = (noteId: string) => store.createTransientNotification(
                { noteId, title: `About ${noteId}` }, { scope: "window" });
            const aboutNote = (noteId: string) =>
                store.transients.value.find((transient) => transient.noteId === noteId);

            const plain = create("spec0plain");
            create("spec0protected");
            create("spec0missing");
            create("spec0failing");
            const dismissed = create("spec0plain");
            // Nothing shows before froca has the note, and a change meanwhile is kept.
            plain.setProgress(0.3);
            dismissed.dismiss();
            await vi.waitFor(() => expect(store.transients.value).toHaveLength(1));
            await settle();
            expect(store.transients.value.map(({ noteId }) => noteId)).toEqual([ "spec0failing" ]);
            expect(froca.getNote).toHaveBeenCalledWith("spec0plain", true);

            release();
            await vi.waitFor(() => expect(store.transients.value).toHaveLength(4));
            await settle();
            expect(store.transients.value).toHaveLength(4);
            expect(aboutNote("spec0plain")).toEqual(expect.objectContaining({
                title: "About spec0plain", progress: 0.3
            }));
            expect(aboutNote("spec0plain")).not.toHaveProperty("sensitive");
            for (const noteId of [ "spec0protected", "spec0missing", "spec0failing" ]) {
                expect(aboutNote(noteId), noteId).toEqual(expect.objectContaining({
                    sensitive: true
                }));
                expect(aboutNote(noteId), noteId).not.toHaveProperty("title");
            }

            // A note ID that fails the check is never asked for.
            create("no note");
            await settle();
            expect(froca.getNote).not.toHaveBeenCalledWith("no note", true);
            expect(ws.logError).toHaveBeenCalledExactlyOnceWith(
                "A transient notification of the window scope was refused: invalid-input.");
        });

    it("register handlers", () => {
        const store = new NotificationStore();
        const handler = vi.fn();
        store.registerActionHandler("spec:handler", handler);
        expect(store.getActionHandler("spec:handler")).toBe(handler);
        expect(store.actionHandlers.value.get("spec:handler")).toBe(handler);
    });
});
