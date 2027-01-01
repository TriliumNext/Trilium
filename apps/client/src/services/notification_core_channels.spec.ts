import type {
    AlertOffer, AlertPresentation, ElectronApi, NotificationAlert, NotificationCounts,
    NotificationListResponse, NotificationRendition, TransientNotification, TriliumNotification,
    WebSocketMessage
} from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EntityChange } from "../server_types.js";

const ws = vi.hoisted(() => ({
    messageHandlers: [] as ((message: WebSocketMessage) => void)[],
    waitForMaxKnownEntityChangeId: vi.fn(async () => {}),
    logError: vi.fn()
}));
const toasts = vi.hoisted(() => ({
    showPersistent: vi.fn(), closePersistent: vi.fn(), showError: vi.fn()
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
        subscribeToReconnect: () => {},
        logError: ws.logError
    };
});
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));
vi.mock("./notification_channels.js", () => ({ runForwardedDelivery: vi.fn() }));
vi.mock("./toast.js", () => ({ default: toasts }));

import "../widgets/notifications/panel_channel.js";

import appContext from "../components/app_context.js";
import {
    CoreChannelHost, type FrontendFeedChange, type FrontendNotificationChannel,
    type FrontendNotificationPort, getCoreChannels, registerCoreChannel, startCoreChannels
} from "./notification_core_channels.js";
import notificationStore, { NotificationStore } from "./notifications.js";
import options from "./options.js";
import server from "./server.js";

const BASE_MS = Date.UTC(2026, 11, 7, 10, 0, 0);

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

function countsOf(view: TriliumNotification[], overrides: Partial<NotificationCounts> = {}) {
    return {
        total: view.length,
        pending: view.filter(({ state }) => state === "pending").length,
        unread: view.filter(({ state }) => state !== "read").length,
        live: view.length,
        dailyBudgetReached: [],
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

interface ServeOptions {
    counts?: NotificationCounts;
    /** The transient notifications of the first page. Without them, the page has no list. */
    transients?: TransientNotification[];
    isHeld?: boolean;
}

/** Serves the view in pages of 200, which wait for `release()` when held. */
function serve(view: TriliumNotification[], options: ServeOptions = {}) {
    const { counts = countsOf(view), transients, isHeld = false } = options;
    const held: (() => void)[] = [];
    const get = vi.fn(async (url: string): Promise<NotificationListResponse> => {
        const after = new URLSearchParams(url.split("?")[1] ?? "").get("after");
        const index = view.findIndex(({ notificationId }) => notificationId === after);
        const start = after ? index + 1 : 0;
        const notifications = view.slice(start, start + 200);
        const page: NotificationListResponse = { notifications, changeId: 1 };
        if (start + notifications.length < view.length) {
            page.next = notifications.at(-1)?.notificationId;
        }
        if (!after) {
            page.counts = counts;
        }
        if (!after && transients) {
            Object.assign(page, { transients, transientSeq: 0 });
        }
        if (isHeld) {
            await new Promise<void>((resolve) => held.push(resolve));
        }
        return page;
    });
    server.getWithSilentErrors = get as typeof server.getWithSilentErrors;
    return { get, release: () => held.shift()?.(), waiting: () => held.length };
}

/** A host over a new store that has loaded the view. */
async function createHost(view: TriliumNotification[], serveOptions: ServeOptions = {}) {
    serve(view, serveOptions);
    const store = new NotificationStore();
    const host = new CoreChannelHost(store);
    store.start();
    host.start();
    await store.whenLoaded();
    return { store, host };
}

/** Registers a channel that records its changes, and gives its port. */
function connect(
    host: CoreChannelHost,
    channel: Partial<FrontendNotificationChannel> & { id: string }
) {
    const connected: { port?: FrontendNotificationPort } = {};
    const changes: FrontendFeedChange[] = [];
    const remove = host.register({
        actor: "user",
        text: "session",
        connect(port) {
            connected.port = port;
            port.subscribe((change) => changes.push(change));
        },
        ...channel
    });
    if (!connected.port) {
        throw new Error("The channel was not connected.");
    }
    return { port: connected.port, changes, remove };
}

/** Sends a message of the backend to every subscriber, as the socket does. */
function receive(message: WebSocketMessage) {
    for (const handler of [ ...ws.messageHandlers ]) {
        handler(message);
    }
}

beforeEach(() => {
    ws.messageHandlers.length = 0;
    ws.logError.mockClear();
    server.postWithSilentErrors = vi.fn(async () => ({ refused: 0 })) as
        typeof server.postWithSilentErrors;
    options.set("notificationsSilent", "false");
    options.set("notificationSoundEnabled", "true");
});

afterEach(() => {
    delete window.electronApi;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** Makes this window a window of the desktop application. */
function openAsDesktopWindow() {
    window.electronApi = {} as unknown as ElectronApi;
}

describe("the feeds of a window", () => {
    it("give each channel the text of its scope, and tell it of each change by ID", async () => {
        const plain = makeNotification("plain", 1);
        const sensitive = makeNotification("sensitive", 2, {
            title: undefined, sensitive: true, protectedTitle: "Bank", protectedDescription: "Call"
        });
        const replaced = makeNotification("replaced", 3);
        const gone = makeNotification("gone", 4);
        const { store, host } = await createHost([ gone, replaced, sensitive, plain ]);
        const panel = connect(host, { id: "spec:panel" });
        const device = connect(host, { id: "spec:device", text: "public" });

        const sessionFeed = panel.port.getFeed();
        const publicFeed = device.port.getFeed();
        expect(sessionFeed.notifications.find(({ id }) => id === "sensitive"))
            .toMatchObject({ protectedTitle: "Bank", protectedDescription: "Call" });
        const publicCopy = publicFeed.notifications.find(({ id }) => id === "sensitive");
        expect(publicCopy).not.toHaveProperty("protectedTitle");
        expect(publicCopy).not.toHaveProperty("protectedDescription");
        expect(Object.isFrozen(publicCopy)).toBe(true);
        expect(Object.isFrozen(publicFeed.notifications)).toBe(true);
        // A notification without private text is the same object in both scopes.
        expect(publicFeed.notifications.find(({ id }) => id === "plain"))
            .toBe(sessionFeed.notifications.find(({ id }) => id === "plain"));
        expect(sessionFeed).toMatchObject({
            pendingCount: 4, unreadCount: 4, progress: -1, isComplete: true, isSilent: false,
            limits: { isFull: false, dailyBudgetReached: [] }
        });

        const fresh = makeNotification("fresh", 5);
        const raisedAgain = makeNotification("replaced", 6);
        store.applyEntityChanges([
            rowChange(fresh, 2), rowChange(raisedAgain, 3), erasure(replaced, 4), erasure(gone, 5),
            rowChange({ ...sensitive, revision: "r2", protectedTitle: "Bank at 10" }, 6)
        ]);
        expect(panel.changes).toHaveLength(1);
        const [ change ] = panel.changes;
        expect(change)
            .toMatchObject({ cause: "live", isViewWake: true, areHandlersChanged: false });
        expect(change.notifications.map(({ kind }) => kind).sort())
            .toEqual([ "added", "removed", "replaced", "updated" ]);
        const [ publicChange ] = device.changes;
        const updated = publicChange.notifications.find(({ kind }) => kind === "updated");
        expect(updated?.kind === "updated" && updated.current).toMatchObject({ revision: "r2" });
        expect(updated?.kind === "updated" && updated.current).not.toHaveProperty("protectedTitle");
    });

    it("keep the object of every notification whose fields did not change, across a reload",
        async () => {
            const first = makeNotification("first", 1);
            const second = makeNotification("second", 2);
            const { store, host } = await createHost([ second, first ]);
            const panel = connect(host, { id: "spec:panel" });
            const before = panel.port.getFeed();

            serve([ { ...second }, { ...first } ]);
            await store.reload();
            const [ reload ] = panel.changes;
            expect(reload).toMatchObject({
                cause: "load", isViewWake: true, notifications: [], transients: []
            });
            expect(reload.feed.notifications).toBe(before.notifications);

            serve([ { ...second, title: "Retitled", revision: "r2" }, { ...first } ]);
            await store.reload();
            expect(panel.changes[1].notifications).toEqual([ expect.objectContaining({
                kind: "updated", previous: second,
                current: expect.objectContaining({ title: "Retitled" })
            }) ]);
            expect(panel.changes[1].feed.notifications[1]).toBe(before.notifications[1]);
        });

    it("count from the first page until the view is whole, and follow the other inputs",
        async () => {
            const view = Array.from({ length: 250 },
                (_, index) => makeNotification(`n${index}`, 250 - index));
            const pages = serve(view, {
                counts: countsOf(view, { live: 1000, dailyBudgetReached: [ "client" ] }),
                transients: [ {
                    id: "import", type: "transient", producer: "client", progress: 0.5,
                    createdAt: "2026-12-07 10:00:00.000Z", title: "Importing"
                } ],
                isHeld: true
            });
            const store = new NotificationStore();
            const host = new CoreChannelHost(store);
            const panel = connect(host, { id: "spec:panel" });
            store.start();
            await vi.waitFor(() => expect(pages.waiting()).toBe(1));
            pages.release();
            await vi.waitFor(() => expect(panel.port.getFeed().notifications).toHaveLength(200));
            expect(panel.port.getFeed()).toMatchObject({
                isComplete: false, pendingCount: 250, unreadCount: 250, progress: 0.5,
                limits: { isFull: true, dailyBudgetReached: [ "client" ] }
            });
            expect(panel.changes.every(({ cause }) => cause === "load")).toBe(true);
            await vi.waitFor(() => expect(pages.waiting()).toBe(1));
            pages.release();
            await store.whenLoaded();
            expect(panel.port.getFeed()).toMatchObject({ isComplete: true, pendingCount: 250 });

            const changes = panel.changes.length;
            options.set("notificationsSilent", "true");
            expect(panel.changes[changes]).toMatchObject({
                cause: "live", isViewWake: false, notifications: [], transients: [],
                feed: { isSilent: true }
            });

            const withActions = makeNotification("acting", 300,
                { handler: "spec:handler", actions: [ { id: "go", caption: "Go" } ] });
            store.applyEntityChanges([ rowChange(withActions, 2) ]);
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            expect(panel.port.getActions(withActions)).toEqual([]);
            expect(warn).toHaveBeenCalledExactlyOnceWith(
                "Notification action handler spec:handler not registered");
            store.registerActionHandler("spec:handler", () => {});
            expect(panel.changes.at(-1))
                .toMatchObject({ areHandlersChanged: true, isViewWake: false });
            expect(panel.port.getActions(withActions)).toBe(withActions.actions);
            expect(panel.port.hasHandler(withActions)).toBe(true);
            expect(panel.port.hasDefaultAction(withActions)).toBe(true);
        });

    it("give a change of the cause failed with the error, and keep the feed", async () => {
        const shown = makeNotification("shown", 1);
        const { store, host } = await createHost([ shown ]);
        const panel = connect(host, { id: "spec:panel" });
        const before = panel.port.getFeed();

        const failure = JSON.stringify({ code: "not-initialized" });
        server.getWithSilentErrors = vi.fn(async () => {
            throw failure;
        }) as typeof server.getWithSilentErrors;
        await store.reload();
        expect(panel.changes).toEqual([ {
            feed: before, cause: "failed", isViewWake: true, notifications: [], transients: [],
            areHandlersChanged: false, areRenderHooksChanged: false, error: failure
        } ]);
        expect(panel.changes[0].feed).toBe(before);
    });

    it("show the transient notifications of both scopes, which are never replaced", async () => {
        const { store, host } = await createHost([], { transients: [] });
        const panel = connect(host, { id: "spec:panel" });
        receive({
            type: "transient-notifications", seq: 1, removed: [],
            changed: [ {
                id: "shared", type: "transient", producer: "client",
                createdAt: "2026-12-07 10:00:00.000Z", title: "Shared"
            } ]
        });
        store.createTransientNotification({ title: "Own" }, { scope: "window" });
        await vi.waitFor(() => expect(panel.port.getFeed().transients).toHaveLength(2));
        expect(panel.port.getFeed().transients.map(({ title }) => title)).toContain("Own");
        expect(panel.changes.flatMap(({ transients }) => transients.map(({ kind }) => kind)))
            .toEqual([ "added", "added" ]);
        expect(panel.changes.every(({ isViewWake }) => !isViewWake)).toBe(true);
    });
});

describe("the ports of a window", () => {
    it("refuse a second channel with a registered ID, and remove a channel and its listener",
        async () => {
            const { store, host } = await createHost([]);
            const disconnect = vi.fn();
            const panel = connect(host, { id: "spec:panel" });
            const failing = host.register({
                id: "spec:failing", actor: "user", text: "session",
                connect(port) {
                    port.subscribe(() => {
                        throw new Error("The listener broke.");
                    });
                    return disconnect;
                }
            });
            host.register({
                id: "spec:broken", actor: "user", text: "public",
                connect() {
                    throw new Error("The channel broke.");
                }
            });
            expect(() => connect(host, { id: "spec:panel" })).toThrow(/spec:panel/);
            expect(ws.logError).toHaveBeenCalledWith(
                "A core notification channel failed: spec:broken, connect, internal.");

            store.applyEntityChanges([ rowChange(makeNotification("a", 1), 2) ]);
            expect(panel.changes).toHaveLength(1);
            expect(ws.logError).toHaveBeenLastCalledWith(
                "A core notification channel failed: spec:failing, listener, internal.");

            failing();
            failing();
            expect(disconnect).toHaveBeenCalledOnce();
            expect(host.getChannels().map(({ id }) => id)).toEqual([ "spec:panel", "spec:broken" ]);
            ws.logError.mockClear();
            store.applyEntityChanges([ rowChange(makeNotification("b", 2), 3) ]);
            expect(ws.logError).not.toHaveBeenCalled();
            panel.remove();
            expect(host.getChannels().map(({ id }) => id)).toEqual([ "spec:broken" ]);
        });

    it("say once why the buttons of a notification stay hidden, and what a click opens",
        async () => {
            const { host } = await createHost([]);
            const { port } = connect(host, { id: "spec:panel" });
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            const actions = [ { id: "go", caption: "Go" } ];
            const withoutHandler = makeNotification("no-handler", 1, { actions });
            expect(port.getActions(withoutHandler)).toEqual([]);
            expect(port.getActions(withoutHandler)).toEqual([]);
            expect(warn).toHaveBeenCalledExactlyOnceWith("Notification actions are available "
                + "only when the \"handler\" property is specified");
            // A built-in handler that another producer names gets no explanation.
            port.getActions(makeNotification("foreign", 1, { actions, handler: "trilium:x" }));
            expect(warn).toHaveBeenCalledOnce();
            expect(port.getActions(makeNotification("none", 1))).toEqual([]);

            const transient: TransientNotification = {
                id: "progress", type: "transient", producer: "client",
                createdAt: "2026-12-07 10:00:00.000Z", title: "Import", actions
            };
            expect(port.getActions(transient)).toEqual([]);
            expect(port.getActions({ ...transient, title: "Changed" })).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(2);
            expect(port.hasDefaultAction(transient)).toBe(false);
            expect(port.hasDefaultAction({ ...transient, noteId: "noteAbc1" })).toBe(true);
            expect(port.hasDefaultAction(makeNotification("l", 1, { link: "#root/noteAbc1" })))
                .toBe(true);
        });

    it("start once, and end a subscription that a channel ends", async () => {
        const { store, host } = await createHost([]);
        const handlers = ws.messageHandlers.length;
        host.start();
        expect(ws.messageHandlers).toHaveLength(handlers);

        const { port } = connect(host, { id: "spec:panel" });
        const listener = vi.fn();
        const unsubscribe = port.subscribe(listener);
        store.applyEntityChanges([ rowChange(makeNotification("a", 1), 2) ]);
        unsubscribe();
        store.applyEntityChanges([ rowChange(makeNotification("b", 2), 3) ]);
        expect(listener).toHaveBeenCalledOnce();
        // The host of the app has the channel of the panel, which this spec loads.
        expect(getCoreChannels().map(({ id }) => id)).toContain("trilium:panel");
    });

    it("apply a call made inside a listener after the listener returned", async () => {
        const shown = makeNotification("shown", 1);
        const { store, host } = await createHost([ shown ]);
        const states: string[] = [];
        const reader = connect(host, { id: "spec:reader" });
        const connected: { port?: FrontendNotificationPort } = {};
        host.register({
            id: "spec:marker", actor: "user", text: "session",
            connect(port) {
                connected.port = port;
                port.subscribe((change) => {
                    states.push(change.feed.notifications[0].state);
                    if (change.feed.notifications[0].state === "pending") {
                        void port.setState(change.feed.notifications, "seen");
                        states.push(port.getFeed().notifications[0].state);
                    }
                });
            }
        });

        store.applyEntityChanges([ rowChange({ ...shown, title: "Retitled", revision: "r2" }, 2) ]);
        expect(states).toEqual([ "pending", "pending", "seen" ]);
        expect(reader.changes.map(({ feed }) => feed.notifications[0].state))
            .toEqual([ "pending", "seen" ]);
    });

    it("mark, dismiss and select through the store, by the refs that a surface passes",
        async () => {
            vi.useFakeTimers();
            const standard = makeNotification("standard", 3);
            const persistent = makeNotification("persistent", 2, { type: "persistent" });
            const other = makeNotification("other", 1, { tag: "build" });
            const { store, host } = await createHost([ standard, persistent, other ]);
            const { port } = connect(host, { id: "spec:panel" });
            const post = vi.fn(async (_url: string, body: { refs: { id: string }[] }) =>
                ({ refused: body.refs.filter(({ id }) => id === "persistent").length }));
            server.postWithSilentErrors = post as typeof server.postWithSilentErrors;

            await port.setState(new Set([ standard, other ]), "seen");
            expect(port.getFeed().notifications.map(({ state }) => state))
                .toEqual([ "seen", "pending", "seen" ]);
            expect(post).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(500);
            expect(post).toHaveBeenCalledExactlyOnceWith("notifications/state", {
                refs: [ standard, other ].map(({ id, raisedAt }) => ({ id, raisedAt })),
                state: "seen"
            });

            expect(await port.dismiss([ standard, persistent ], "user")).toEqual({ refused: 1 });
            expect(port.getFeed().notifications.map(({ id }) => id))
                .toEqual([ "persistent", "other" ]);
            expect(await port.markMatching({ tag: "build" }, "read")).toBe(1);
            expect(store.notifications.value.find(({ id }) => id === "other")?.state).toBe("read");
            serve([ persistent ]);
            expect(await port.dismissMatching({})).toEqual({ dismissed: 1, kept: 1 });
        });

    it("lose the warning of a full instance after a dismissal that frees room", async () => {
        const view = [ makeNotification("a", 2), makeNotification("b", 1) ];
        const { host } = await createHost(view, { counts: countsOf(view, { live: 1000 }) });
        const { port } = connect(host, { id: "spec:panel" });
        expect(port.getFeed().limits.isFull).toBe(true);

        serve([], { counts: countsOf([], { live: 998 }) });
        await port.dismissMatching({});
        expect(port.getFeed().limits.isFull).toBe(false);
    });

    it("press by the scope of the channel with the pressed button, and refuse a generation "
        + "replaced or dismissed", async () => {
            const actions = [
                { id: "apply", caption: "Apply all" }, { id: "apply", caption: "Apply one" }
            ];
            const shown = makeNotification("acting", 1, {
                handler: "spec:handler", actions, sensitive: true, protectedTitle: "Bank"
            });
            const { store, host } = await createHost([ shown ]);
            const handler = vi.fn();
            store.registerActionHandler("spec:handler", handler);
            const panel = connect(host, { id: "spec:panel" });
            const device = connect(host, { id: "spec:device", text: "public" });
            const button = document.createElement("button");

            expect(await panel.port.invoke(shown, { index: 1, id: "apply" },
                { actionButton: button })).toEqual({ outcome: "handled", result: undefined });
            expect(handler).toHaveBeenLastCalledWith(
                { action: actions[1], notification: shown, actionButton: button });
            // A program's ref, in the public scope, gives the handler the public copy.
            const ref = { id: shown.id, raisedAt: shown.raisedAt };
            expect(await device.port.invoke(ref, { index: 0, id: "apply", revision: "r1" }))
                .toEqual({ outcome: "handled", result: undefined });
            expect(handler.mock.lastCall?.[0].notification).not.toHaveProperty("protectedTitle");
            expect(handler.mock.lastCall?.[0].actionButton).toBeUndefined();
            expect(await device.port.invoke(ref, { index: 0, id: "apply" }))
                .toEqual({ outcome: "stale" });

            store.applyEntityChanges([ rowChange(makeNotification("acting", 2), 2) ]);
            expect(await panel.port.invoke(shown, null)).toEqual({ outcome: "stale" });
            store.applyEntityChanges([ erasure(makeNotification("acting", 2), 3) ]);
            expect(await panel.port.invoke(shown, null)).toEqual({ outcome: "not-found" });
            expect(handler).toHaveBeenCalledTimes(2);
        });

    it("look a ref up once the view is whole, and a transient notification up by its ID",
        async () => {
            const view = Array.from({ length: 201 },
                (_, index) => makeNotification(`p${index}`, 201 - index));
            const oldest = view[200];
            const pages = serve(view, { isHeld: true });
            const store = new NotificationStore();
            const host = new CoreChannelHost(store);
            const { port } = connect(host, { id: "spec:panel" });
            store.start();
            await vi.waitFor(() => expect(pages.waiting()).toBe(1));
            pages.release();

            const pressing = port.invoke({ id: oldest.id, raisedAt: oldest.raisedAt }, null);
            await vi.waitFor(() => expect(pages.waiting()).toBe(1));
            pages.release();
            expect(await pressing).toEqual({ outcome: "no-handler" });

            const handler = vi.fn(() => ({ dismiss: true }) as const);
            store.registerActionHandler("spec:handler", handler);
            const handle = store.createTransientNotification({
                title: "Index", handler: "spec:handler",
                actions: [ { id: "stop", caption: "Stop" } ]
            }, { scope: "window" });
            await vi.waitFor(() => expect(port.getFeed().transients).toHaveLength(1));
            const [ transient ] = port.getFeed().transients;
            expect(await port.invoke(transient, { index: 0, id: "stop" }))
                .toEqual({ outcome: "handled", result: { dismiss: true } });
            expect(store.getOwnTransient(handle.id)).toBeUndefined();
            expect(await port.invoke(transient, null)).toEqual({ outcome: "not-found" });
        });

    it("describe and render a notification in the text scope of the channel", async () => {
        const secrets = [ "private title", "private description" ];
        const sensitive = makeNotification("sensitive", 1, {
            title: undefined, sensitive: true, handler: "spec:handler",
            protectedTitle: secrets[0], protectedDescription: secrets[1]
        });
        const { store, host } = await createHost([ sensitive ]);
        const panel = connect(host, { id: "spec:panel" });
        const device = connect(host, { id: "spec:device", text: "public" });
        const [ inSession ] = panel.port.getFeed().notifications;
        const base: NotificationRendition = { title: "Base", icon: "bx bx-bell" };

        expect(await panel.port.describe(inSession))
            .toMatchObject({ title: secrets[0], isClickable: false, actions: [] });
        expect(await device.port.describe(inSession)).toMatchObject({
            title: "notifications.category-title.general", isPrivateTextHidden: true
        });
        expect(await panel.port.render(inSession, base)).toEqual(base);

        // The hooks of the host's store see what the scope of the channel allows, although both
        // ports get the object with the private text.
        const seen: unknown[] = [];
        store.registerRenderHook({
            name: "spec:copy", filter: { handler: "spec:handler" },
            render: ({ notification, scope }) => {
                seen.push(notification);
                const { protectedTitle, protectedDescription } = notification;
                return { icon: `bx ${scope}`, title: protectedTitle ?? "Nothing private",
                    progressLabel: protectedDescription };
            }
        });
        store.registerRenderHook({
            name: "spec:live", filter: { handler: "spec:handler" }, isLiveOnly: true,
            render: () => ({ title: "Lost" })
        });
        const inPublic = [
            await device.port.describe(inSession), await device.port.render(inSession, base)
        ];
        expect(inPublic).toEqual([
            expect.objectContaining({ title: "Nothing private", icon: "bx public" }),
            { title: "Nothing private", icon: "bx public" }
        ]);
        for (const secret of secrets) {
            expect(JSON.stringify([ inPublic, seen ])).not.toContain(secret);
        }
        expect(await panel.port.describe(inSession))
            .toMatchObject({ title: secrets[0], icon: "bx session" });
        expect(await panel.port.render(inSession, base)).toEqual(
            { title: secrets[0], icon: "bx session", progressLabel: secrets[1] });
    });

    it("save Silent, and log a refusal", async () => {
        const { host } = await createHost([]);
        const panel = connect(host, { id: "spec:panel" });
        const save = vi.spyOn(options, "save").mockResolvedValue();
        await panel.port.setSilent(true);
        expect(save).toHaveBeenCalledWith("notificationsSilent", "true");
        save.mockRejectedValueOnce(JSON.stringify({ code: "internal" }));
        await panel.port.setSilent(false);
        expect(ws.logError).toHaveBeenCalledWith(
            "A notification request failed: silent, internal.");
        expect(await panel.port.whenComplete()).toBeUndefined();
    });

    it("tell when a render hook registers or goes, and give the filters of a system surface",
        async () => {
            const { store, host } = await createHost([]);
            const { port, changes } = connect(host, { id: "spec:companion", text: "public" });
            expect(port.getRenderHookFilters()).toEqual([]);
            const filter = { handler: "spec:handler" };
            const remove = store.registerRenderHook(
                { name: "spec:one", filter, render: () => null });
            store.registerRenderHook({ name: "spec:two", filter, render: () => null });
            store.registerRenderHook(
                { name: "spec:live", filter: { tag: "a" }, isLiveOnly: true, render: () => null });
            expect(port.getRenderHookFilters()).toEqual([ filter ]);

            store.registerActionHandler("spec:handler", () => {});
            remove();
            expect(changes.map(({ areRenderHooksChanged, areHandlersChanged, isViewWake }) =>
                [ areRenderHooksChanged, areHandlersChanged, isViewWake ])).toEqual([
                [ true, false, false ], [ true, false, false ], [ true, false, false ],
                [ false, true, false ], [ true, false, false ]
            ]);
        });

    it("name the handlers that the window has registered", async () => {
        const { store, host } = await createHost([]);
        const { port } = connect(host, { id: "spec:companion", text: "public" });
        expect(port.getHandlerNames()).toEqual([]);
        store.registerActionHandler("spec:handler", () => {});
        store.registerActionHandler("trilium:reminders", () => {});
        expect(port.getHandlerNames()).toEqual([ "spec:handler", "trilium:reminders" ]);
    });
});

describe("the alerts of a window", () => {
    /** A channel that presents alerts as `present` does, and records what it was offered. */
    function presenter(
        host: CoreChannelHost,
        id: string,
        alertRank: number,
        present: (alert: NotificationAlert, offer: AlertOffer) => void | Promise<void>,
        text: "public" | "session" = "session"
    ) {
        const offers: { alert: NotificationAlert; earlier: AlertPresentation }[] = [];
        connect(host, {
            id, alertRank, text,
            presentAlert(alert, offer) {
                offers.push({ alert, earlier: offer.earlier });
                return present(alert, offer);
            }
        });
        return offers;
    }

    it("offer an alert by rank, each channel told what the earlier ones claimed", async () => {
        vi.useFakeTimers();
        const sensitive = makeNotification("sensitive", 1, {
            sensitive: true, title: undefined, protectedTitle: "Bank"
        });
        const { host } = await createHost([ sensitive ]);
        const displays: string[] = [];
        const late: boolean[] = [];
        const order: string[] = [];
        // Registered first, ranked last of the channels that present.
        const panel = presenter(host, "spec:panel", 0, (_alert, offer) => {
            order.push("panel");
            offer.claim({ isShown: !offer.earlier.isShown, isSounded: true });
        });
        const thrower = presenter(host, "spec:thrower", 50, () => {
            order.push("thrower");
            throw new Error("The surface broke.");
        });
        const slow = presenter(host, "spec:slow", 50, async (_alert, offer) => {
            order.push("slow");
            await new Promise((resolve) => setTimeout(resolve, 2000));
            late.push(offer.claim({ isShown: true }), offer.signal.aborted);
        });
        const device = presenter(host, "spec:device", 100, async (_alert, offer) => {
            order.push("device");
            offer.claim({ isShown: true });
            // The display follows the claim, and the next turn does not wait for it.
            await new Promise((resolve) => setTimeout(resolve, 5000));
            displays.push("device");
            throw new Error("The display failed.");
        }, "public");

        receive({ type: "notification-alert", notificationId: sensitive.notificationId });
        await vi.advanceTimersByTimeAsync(0);
        expect(order).toEqual([ "device", "thrower", "slow" ]);
        await vi.advanceTimersByTimeAsync(1000);
        expect(order).toEqual([ "device", "thrower", "slow", "panel" ]);

        expect(device[0].alert).toMatchObject({
            kind: "notification", key: sensitive.notificationId, isSilent: false, isSoundOn: true
        });
        expect(device[0].alert.kind === "notification" && device[0].alert.notification)
            .not.toHaveProperty("protectedTitle");
        expect(panel[0].alert.kind === "notification" && panel[0].alert.notification)
            .toMatchObject({ protectedTitle: "Bank" });
        expect(device[0].earlier).toEqual({});
        expect(thrower[0].earlier).toEqual({ isShown: true, isSounded: false });
        expect(slow[0].earlier).toEqual({ isShown: true, isSounded: false });
        expect(panel[0].earlier).toEqual({ isShown: true, isSounded: false });

        await vi.advanceTimersByTimeAsync(5000);
        expect(late).toEqual([ false, true ]);
        expect(displays).toEqual([ "device" ]);
        expect(ws.logError.mock.calls.map(([ line ]) => line)).toEqual([
            "A core notification channel failed: spec:thrower, alert, internal.",
            "A core notification channel failed: spec:device, alert, internal."
        ]);
    });

    it("merge the claims of the earlier channels for each next one", async () => {
        const shown = makeNotification("shown", 1);
        const { host } = await createHost([ shown ]);
        presenter(host, "spec:shows", 100, (_alert, offer) => {
            offer.claim({ isShown: true });
        });
        presenter(host, "spec:sounds", 50, (_alert, offer) => {
            offer.claim({ isSounded: true });
        });
        const last = presenter(host, "spec:last", 0, () => {});

        receive({ type: "notification-alert", notificationId: shown.notificationId });
        await vi.waitFor(() => expect(last).toHaveLength(1));
        expect(last[0].earlier).toEqual({ isShown: true, isSounded: true });
    });

    it("wait for the generation, drop one no longer pending, and offer the summary", async () => {
        vi.useFakeTimers();
        const { store, host } = await createHost([]);
        const offers = presenter(host, "spec:panel", 0, (_alert, offer) => {
            offer.claim({});
        });
        options.set("notificationsSilent", "true");
        options.set("notificationSoundEnabled", "false");

        const late = makeNotification("late", 1);
        receive({ type: "notification-alert", notificationId: late.notificationId });
        await vi.advanceTimersByTimeAsync(4000);
        store.applyEntityChanges([ rowChange(late, 2) ]);
        await vi.advanceTimersByTimeAsync(0);
        expect(offers.map(({ alert }) => alert))
            .toEqual([ expect.objectContaining({ isSilent: true, isSoundOn: false }) ]);

        const seen = makeNotification("seen", 2, { state: "seen" });
        store.applyEntityChanges([ rowChange(seen, 3) ]);
        receive({ type: "notification-alert", notificationId: seen.notificationId });
        receive({ type: "notification-alert", notificationId: "neverArrives00000000a" });
        await vi.advanceTimersByTimeAsync(5000);
        expect(offers).toHaveLength(1);

        receive({ type: "reminder-summary", id: "summary1", count: 3 });
        await vi.advanceTimersByTimeAsync(0);
        expect(offers[1].alert).toEqual({
            kind: "summary", category: "reminder", count: 3, key: "summary1",
            isSilent: true, isSoundOn: false
        });
    });

    it("skip a channel removed during the offer, and rank one without a rank as 0", async () => {
        const shown = makeNotification("shown", 1);
        const { host } = await createHost([ shown ]);
        const order: string[] = [];
        const record = (id: string) => () => {
            order.push(id);
        };
        presenter(host, "spec:remover", 20, () => {
            order.push("spec:remover");
            removeLater();
        });
        presenter(host, "spec:ranked", 10, record("spec:ranked"));
        const removeLater = connect(host, {
            id: "spec:later", alertRank: 5, presentAlert: record("spec:later")
        }).remove;
        connect(host, { id: "spec:unranked", presentAlert: record("spec:unranked") });
        const below = presenter(host, "spec:below", -1, record("spec:below"));

        receive({ type: "notification-alert", notificationId: shown.notificationId });
        await vi.waitFor(() => expect(below).toHaveLength(1));
        expect(order).toEqual([ "spec:remover", "spec:ranked", "spec:unranked", "spec:below" ]);
    });

    it("end the offer at a turn whose generation left the feed or was read", async () => {
        vi.useFakeTimers();
        const shown = makeNotification("shown", 1);
        const { store, host } = await createHost([ shown ]);
        const low = presenter(host, "spec:low", 0, () => {});
        presenter(host, "spec:high", 10, async () => {
            store.setState([ shown ], "read");
        });

        receive({ type: "notification-alert", notificationId: shown.notificationId });
        await vi.advanceTimersByTimeAsync(1000);
        expect(low).toEqual([]);
    });

    it("show one system notification for two windows, and a toast only where it came late",
        async () => {
            vi.useFakeTimers();
            const shown = makeNotification("shown", 1);
            /** An arbiter of the device: it decides once per key, and displays at a claim. */
            const arbiter = {
                decided: new Set<string>(),
                displayed: [] as string[],
                ask(key: string, delayMs: number) {
                    this.decided.add(key);
                    return new Promise<AlertPresentation>((resolve) =>
                        setTimeout(() => resolve({ isShown: true }), delayMs));
                },
                accept(key: string) {
                    if (!this.displayed.includes(key)) {
                        this.displayed.push(key);
                    }
                }
            };
            const toasts: string[] = [];
            /** A window with a system surface whose arbiter answers after `delayMs`. */
            const openWindow = async (name: string, delayMs: number) => {
                const { host } = await createHost([ shown ]);
                presenter(host, `spec:panel:${name}`, 0, (_alert, offer) => {
                    const isShown = !offer.earlier.isShown;
                    if (offer.claim({ isShown }) && isShown) {
                        toasts.push(name);
                    }
                });
                presenter(host, `spec:system:${name}`, 100, async (alert, offer) => {
                    const answer = await arbiter.ask(alert.key, delayMs);
                    if (offer.claim(answer)) {
                        arbiter.accept(alert.key);
                    }
                }, "public");
            };
            const alertOn = async (key: string) => {
                receive({ type: "notification-alert", notificationId: key });
                await vi.advanceTimersByTimeAsync(3000);
            };

            await openWindow("a", 100);
            await openWindow("b", 200);
            await alertOn(shown.notificationId);
            expect(arbiter.displayed).toEqual([ shown.notificationId ]);
            expect(toasts).toEqual([]);

            ws.messageHandlers.length = 0;
            await openWindow("c", 100);
            await openWindow("d", 2000);
            await alertOn(shown.notificationId);
            expect(toasts).toEqual([ "d" ]);

            ws.messageHandlers.length = 0;
            arbiter.displayed.length = 0;
            await openWindow("e", 2000);
            await openWindow("f", 3000);
            await alertOn(shown.notificationId);
            expect(arbiter.displayed).toEqual([]);
            expect(toasts).toEqual([ "d", "e", "f" ]);
        });

    it("start from the claims of the backend in a desktop window, and from nothing in a browser",
        async () => {
            const first = makeNotification("first", 1);
            const second = makeNotification("second", 2);
            const { host } = await createHost([ first, second ]);
            const device = presenter(host, "spec:device", 100, () => {});
            const panel = presenter(host, "spec:panel", 0, () => {});
            const startOf = (key: string) =>
                device.find(({ alert }) => alert.key === key)?.earlier;

            openAsDesktopWindow();
            receive({ type: "notification-alert", notificationId: first.notificationId,
                claimed: { isShown: true } });
            receive({ type: "reminder-summary", id: "summary1", count: 2,
                claimed: { isSounded: true } });
            receive({ type: "reminder-summary", id: "summary2", count: 2 });
            await vi.waitFor(() => expect(panel).toHaveLength(3));
            delete window.electronApi;
            receive({ type: "notification-alert", notificationId: second.notificationId,
                claimed: { isShown: true } });
            await vi.waitFor(() => expect(panel).toHaveLength(4));

            expect(startOf(first.notificationId)).toEqual({ isShown: true, isSounded: false });
            expect(startOf("summary1")).toEqual({ isShown: false, isSounded: true });
            expect(startOf("summary2")).toEqual({});
            expect(startOf(second.notificationId)).toEqual({});
            // The channels after the first one start from the claims too.
            expect(panel.find(({ alert }) => alert.key === first.notificationId)?.earlier)
                .toEqual({ isShown: true, isSounded: false });
        });

    it("offer an alert again in a desktop window, and in a browser only one that it did not get",
        async () => {
            vi.useFakeTimers();
            const got = makeNotification("got", 1);
            const missed = makeNotification("missed", 2);
            const { host } = await createHost([ got, missed ]);
            const offers = presenter(host, "spec:panel", 0, () => {});
            const keysOf = (from: number) => offers.slice(from).map(({ alert }) => alert.key)
                .sort();
            const again = { claimed: { isSounded: true }, isReoffer: true };

            receive({ type: "notification-alert", notificationId: got.notificationId,
                claimed: { isShown: true } });
            receive({ type: "reminder-summary", id: "summary1", count: 1,
                claimed: { isShown: true } });
            await vi.advanceTimersByTimeAsync(0);
            expect(keysOf(0)).toEqual([ got.notificationId, "summary1" ].sort());

            // A browser drops what it got before, and presents what it missed as a first offer.
            receive({ type: "notification-alert", notificationId: got.notificationId, ...again });
            receive({ type: "reminder-summary", id: "summary1", count: 1, ...again });
            receive({ type: "notification-alert", notificationId: missed.notificationId,
                ...again });
            receive({ type: "reminder-summary", id: "summary2", count: 1, ...again });
            await vi.advanceTimersByTimeAsync(0);
            expect(keysOf(2)).toEqual([ missed.notificationId, "summary2" ].sort());
            expect(offers.map(({ earlier }) => earlier)).toEqual([ {}, {}, {}, {} ]);

            // After ten minutes, the key is forgotten.
            await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
            receive({ type: "reminder-summary", id: "summary1", count: 1, ...again });
            await vi.advanceTimersByTimeAsync(0);
            expect(keysOf(4)).toEqual([ "summary1" ]);

            // A desktop window offers each alert again, after the sound of the first offer.
            openAsDesktopWindow();
            receive({ type: "reminder-summary", id: "summary2", count: 1, ...again });
            await vi.advanceTimersByTimeAsync(0);
            expect(offers.slice(5).map(({ alert, earlier }) => [ alert.key, earlier ]))
                .toEqual([ [ "summary2", { isShown: false, isSounded: true } ] ]);
        });

    it("offer an alert again in a browser when its first offer found no pending generation",
        async () => {
            vi.useFakeTimers();
            const { store, host } = await createHost([]);
            const offers = presenter(host, "spec:panel", 0, () => {});
            const late = makeNotification("late", 1);

            receive({ type: "notification-alert", notificationId: late.notificationId });
            await vi.advanceTimersByTimeAsync(5000);
            expect(offers).toEqual([]);
            store.applyEntityChanges([ rowChange(late, 2) ]);
            receive({ type: "notification-alert", notificationId: late.notificationId,
                claimed: { isSounded: true }, isReoffer: true });
            await vi.advanceTimersByTimeAsync(0);
            expect(offers.map(({ alert }) => alert.key)).toEqual([ late.notificationId ]);
        });
});

describe("the panel channel", () => {
    it("shows no toast for an alert that a channel of a higher rank claimed", async () => {
        const claimed = makeNotification("claimed", 1);
        serve([ claimed ]);
        options.set("notificationSoundEnabled", "false");
        notificationStore.start();
        startCoreChannels();
        await notificationStore.whenLoaded();
        const offered: string[] = [];
        const remove = registerCoreChannel({
            id: "spec:system", actor: "user", text: "public", alertRank: 100,
            connect() {},
            presentAlert(alert, offer) {
                offered.push(alert.key);
                if (alert.key === claimed.notificationId) {
                    offer.claim({ isShown: true });
                }
            }
        });

        receive({ type: "notification-alert", notificationId: claimed.notificationId });
        await vi.waitFor(() => expect(offered).toEqual([ claimed.notificationId ]));
        const declined = makeNotification("declined", 2);
        notificationStore.applyEntityChanges([ rowChange(declined, 2) ]);
        receive({ type: "notification-alert", notificationId: declined.notificationId });
        await vi.waitFor(() => expect(toasts.showPersistent).toHaveBeenCalledOnce());
        expect(toasts.showPersistent.mock.calls[0][0])
            .toMatchObject({ id: `notification-${declined.notificationId}` });

        // In a desktop window, the panel shows no toast for an alert that the backend claimed,
        // and shows it at the second offer.
        openAsDesktopWindow();
        const afterPanel: string[] = [];
        const removeAfterPanel = registerCoreChannel({
            id: "spec:after-panel", actor: "user", text: "public", alertRank: -1,
            connect() {},
            presentAlert(alert) {
                afterPanel.push(alert.key);
            }
        });
        const native = makeNotification("native", 3);
        notificationStore.applyEntityChanges([ rowChange(native, 3) ]);
        receive({ type: "notification-alert", notificationId: native.notificationId,
            claimed: { isShown: true } });
        await vi.waitFor(() => expect(afterPanel).toEqual([ native.notificationId ]));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(toasts.showPersistent).toHaveBeenCalledOnce();

        receive({ type: "notification-alert", notificationId: native.notificationId,
            claimed: { isSounded: true }, isReoffer: true });
        await vi.waitFor(() => expect(toasts.showPersistent).toHaveBeenCalledTimes(2));
        expect(toasts.showPersistent.mock.calls[1][0])
            .toMatchObject({ id: `notification-${native.notificationId}` });
        removeAfterPanel();
        remove();
    });
});

describe("the default action", () => {
    it("opens the note of a click without a handler through the port", async () => {
        const shown = makeNotification("linked", 1, { noteId: "noteAbc1" });
        const { host } = await createHost([ shown ]);
        const { port } = connect(host, { id: "spec:panel" });
        const openTab = vi.fn(async () => {});
        const { tabManager } = appContext;
        appContext.tabManager = {
            getNoteContexts: () => [], openTabWithNoteWithHoisting: openTab
        } as never;
        try {
            expect(port.hasDefaultAction(shown)).toBe(true);
            expect(await port.invoke(shown, null)).toEqual({ outcome: "opened" });
            expect(openTab).toHaveBeenCalledWith("noteAbc1",
                expect.objectContaining({ activate: true }));
            expect(port.getFeed().notifications[0].state).toBe("read");
        } finally {
            appContext.tabManager = tabManager;
        }
    });
});
