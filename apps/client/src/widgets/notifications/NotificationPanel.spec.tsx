import type { NotificationCounts, TriliumNotification } from "@triliumnext/commons";
import type { RefObject } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const alerts = vi.hoisted(() => ({ playSound: vi.fn() }));

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("react-i18next", () => ({
    Trans: ({ i18nKey, components }: {
        i18nKey: string; components: Record<string, preact.VNode>
    }) => (
        <span data-i18n-key={i18nKey}>{Object.values(components)}</span>
    )
}));
vi.mock("../../services/notification_alerts", () => ({ playSound: alerts.playSound }));

import appContext from "../../components/app_context";
import notificationStore from "../../services/notifications";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { DropdownHandle } from "../react/Dropdown";
import NotificationPanel, { SeenTracker } from "./NotificationPanel";

/** A fake of the browser's observer, which a spec tells the cards that are in view. */
class FakeIntersectionObserver {

    static current: FakeIntersectionObserver | null = null;
    readonly observed = new Set<Element>();

    constructor(
        private readonly callback: IntersectionObserverCallback,
        readonly options: IntersectionObserverInit
    ) {
        FakeIntersectionObserver.current = this;
    }

    observe(element: Element) {
        this.observed.add(element);
    }

    disconnect() {
        this.observed.clear();
    }

    /** Reports the observed cards with these notification IDs as fully in view. */
    show(...notificationIds: string[]) {
        for (const notificationId of notificationIds) {
            this.report(notificationId);
        }
    }

    /** Reports the observed card with this notification ID, in full view unless `entry` differs. */
    report(
        notificationId: string,
        entry: Partial<Record<keyof IntersectionObserverEntry, unknown>> = {}
    ) {
        const target = [ ...this.observed ].find((element) =>
            (element as HTMLElement).dataset.notificationId === notificationId);
        if (!target) {
            throw new Error(`The card ${notificationId} is not observed`);
        }
        this.callback([ {
            target, isIntersecting: true, intersectionRatio: 1,
            intersectionRect: { height: 100 }, rootBounds: { height: 400 }, ...entry
        } as unknown as IntersectionObserverEntry ], this as unknown as IntersectionObserver);
    }

}

function makeNotifications(count: number, overrides: Partial<TriliumNotification> = {}) {
    return Array.from({ length: count }, (_, index): TriliumNotification => ({
        notificationId: `panelHash000${index.toString(36).padStart(9, "0")}`,
        id: `panel-${index}`,
        raisedAt: "2026-11-27 10:00:00.000Z",
        updatedAt: "2026-11-27 10:00:00.000Z",
        revision: "r",
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        state: "read",
        producer: "trilium:test",
        title: `Notification ${index}`,
        ...overrides
    }));
}

function counts(overrides: Partial<NotificationCounts> = {}): NotificationCounts {
    return { total: 0, pending: 0, unread: 0, live: 0, dailyBudgetReached: [], ...overrides };
}

function setStore(notifications: TriliumNotification[], isLoaded = true, storeCounts = counts()) {
    notificationStore.notifications.value = notifications;
    notificationStore.isLoaded.value = isLoaded;
    notificationStore.counts.value = storeCounts;
}

async function renderPanel(dropdownRef: RefObject<DropdownHandle | null> = { current: null }) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(<NotificationPanel dropdownRef={dropdownRef} />);
    });
    if (!container) {
        throw new Error("The panel was not rendered");
    }
    return container;
}

beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.spyOn(notificationStore, "whenLoaded").mockResolvedValue();
});

afterEach(() => {
    setStore([], false, counts());
    notificationStore.transients.value = [];
    notificationStore.actionHandlers.value = new Map();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("NotificationPanel", () => {
    it("draws 50 cards at a time, down to the last one", async () => {
        setStore(makeNotifications(120));
        const panel = await renderPanel();
        const cards = () => panel.querySelectorAll(".notification-card");
        const showMore = () => panel.querySelector<HTMLButtonElement>(".notification-panel-more");

        expect(cards()).toHaveLength(50);
        await act(async () => showMore()?.click());
        expect(cards()).toHaveLength(100);
        await act(async () => showMore()?.click());
        expect(cards()).toHaveLength(120);
        expect(showMore()).toBeNull();
        // Opening the panel tries a load that failed again.
        expect(notificationStore.whenLoaded).toHaveBeenCalled();
    });

    it("resolves the oldest of 101 persistent notifications through its action", async () => {
        const action = { id: "resolve", caption: "Resolve" };
        const persistent = makeNotifications(101,
            { type: "persistent", handler: "spec:resolve", actions: [ action ] });
        setStore(persistent);
        const dismiss = vi.spyOn(notificationStore, "dismiss").mockResolvedValue();
        notificationStore.registerActionHandler("spec:resolve", () => ({ dismiss: true }));
        const panel = await renderPanel();
        for (let click = 0; click < 2; click++) {
            await act(async () => panel.querySelector<HTMLButtonElement>(
                ".notification-panel-more")?.click());
        }

        const oldest = persistent[100];
        const card = panel.querySelector(`[data-notification-id="${oldest.notificationId}"]`);
        const button = card?.querySelector<HTMLButtonElement>(".notification-card-actions button");
        expect(button?.textContent?.trim()).toBe("Resolve");
        await act(async () => button?.click());
        await vi.waitFor(() => expect(dismiss)
            .toHaveBeenCalledExactlyOnceWith({ id: oldest.id, raisedAt: oldest.raisedAt }));
    });

    it("pins the transient notifications above the cards", async () => {
        notificationStore.transients.value = [ {
            id: "spec-transient", type: "transient", producer: "trilium:test",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Importing", progress: 0.5
        } ];
        setStore(makeNotifications(1));
        const panel = await renderPanel();
        const pinned = panel.querySelector(".notification-panel-transients");
        const list = panel.querySelector(".notification-panel-list");
        expect(pinned?.querySelector(".notification-card.is-transient .notification-card-title")
            ?.textContent).toBe("Importing");
        expect(list?.querySelector(".is-transient")).toBeNull();
        expect(list && pinned?.compareDocumentPosition(list))
            .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(pinned?.classList.contains("is-alone")).toBe(false);

        // An operation alone is no empty panel, and draws no delimiter under it.
        setStore([]);
        const alone = await renderPanel();
        const alonePinned = alone.querySelector(".notification-panel-transients");
        expect(alonePinned).not.toBeNull();
        expect(alonePinned?.classList.contains("is-alone")).toBe(true);
        expect(alone.querySelector(".no-items")).toBeNull();
    });

    it("shows a spinner until it loads, then says that it holds none under a bell", async () => {
        setStore([], false);
        const loading = await renderPanel();
        expect(loading.querySelector(".notification-panel-loading .bx-spin")).not.toBeNull();
        expect(loading.querySelector(".no-items")).toBeNull();

        setStore([], true);
        const empty = await renderPanel();
        expect(empty.querySelector(".no-items")?.textContent).toBe("notifications.empty");

        // A click on the bell shakes it and plays the sound of notifications.
        const bell = empty.querySelector(".no-items > svg.bell-icon");
        if (!bell) {
            throw new Error("The bell was not drawn");
        }
        expect(bell.classList).not.toContain("is-shaking");
        await act(async () => {
            bell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        expect(bell.classList).toContain("is-shaking");
        expect(alerts.playSound).toHaveBeenCalledOnce();
    });

    it("marks all as read, clears all, and turns the sound and the toasts off", async () => {
        const markAllAsRead = vi.spyOn(notificationStore, "markAllAsRead").mockResolvedValue();
        const clearAll = vi.spyOn(notificationStore, "clearAll").mockResolvedValue();
        const save = vi.spyOn(options, "save").mockResolvedValue();
        setStore([ ...makeNotifications(1, { state: "seen" }) ]);
        const panel = await renderPanel();
        const [ markAll, clear ] = panel.querySelectorAll<HTMLButtonElement>(
            ".notification-panel-header button.icon-action");

        expect(markAll.className).toContain("bx-check-double");
        await act(async () => markAll.click());
        await act(async () => clear.click());
        expect(markAllAsRead).toHaveBeenCalledOnce();
        expect(clearAll).toHaveBeenCalledOnce();

        const toggle = panel.querySelector<HTMLInputElement>(".notification-panel-header input");
        await act(async () => {
            toggle?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(save).toHaveBeenCalledWith("notificationsSilent", "true");
    });

    it("disables the actions that have nothing to act on", async () => {
        setStore(makeNotifications(2, { type: "persistent" }));
        const panel = await renderPanel();
        const [ markAll, clear ] = panel.querySelectorAll<HTMLButtonElement>(
            ".notification-panel-header button.icon-action");
        expect(markAll.disabled).toBe(true);
        expect(clear.disabled).toBe(true);
    });

    it("says when the device takes no new ones, and which producers are dropped", async () => {
        const script = buildNote({ title: "Flooding script" });
        setStore(makeNotifications(1), true, counts({
            live: 1000,
            dailyBudgetReached: [ `script:${script.noteId}`, "client", "etapi:aBcD1234EfGh" ]
        }));
        const panel = await renderPanel();
        const notices = [ ...panel.querySelectorAll(".notification-panel-notices .alert") ];

        expect(notices).toHaveLength(4);
        expect(notices[0].textContent).toBe("notifications.limit-reached");
        expect(notices[1].querySelector("[data-i18n-key]")?.getAttribute("data-i18n-key"))
            .toBe("notifications.daily-budget-script");
        await vi.waitFor(() => expect(notices[1].querySelector("a")?.textContent)
            .toContain("Flooding script"));
        expect(notices[2].textContent).toBe("notifications.daily-budget-client");
        expect(notices[3].textContent).toBe("notifications.daily-budget-etapi");

        setStore(makeNotifications(1), true, counts({ live: 999 }));
        const calm = await renderPanel();
        expect(calm.querySelector(".notification-panel-notices")).toBeNull();
    });

    it("marks the pending cards seen that stay in view for a second", async () => {
        vi.useFakeTimers();
        const markSeen = vi.spyOn(notificationStore, "markSeen").mockImplementation(() => {});
        const notifications = [
            ...makeNotifications(3, { state: "pending" }),
            ...makeNotifications(1)
                .map((read) => ({ ...read, notificationId: "panelHashRead00000001" }))
        ];
        setStore(notifications);
        await renderPanel();
        const observer = FakeIntersectionObserver.current;
        const [ first, second ] = notifications;

        // Only the pending cards are watched, in the list that scrolls.
        expect(observer?.observed.size).toBe(3);
        expect((observer?.options.root as HTMLElement).classList)
            .toContain("notification-panel-list");

        observer?.show(first.notificationId, second.notificationId);
        await vi.advanceTimersByTimeAsync(750);
        expect(markSeen).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(500);
        expect(markSeen).toHaveBeenCalledOnce();
        expect(markSeen).toHaveBeenCalledWith([ first, second ]);
    });

    it("counts a card in view once half of it shows, or once it fills half the list", async () => {
        vi.useFakeTimers();
        const markSeen = vi.spyOn(notificationStore, "markSeen").mockImplementation(() => {});
        const notifications = makeNotifications(4, { state: "pending" });
        const [ tall, short, unbounded, gone ] = notifications;
        setStore(notifications);
        await renderPanel();
        const observer = FakeIntersectionObserver.current;

        // A third of each card shows: 250 pixels of a list 400 high, 100 pixels, and 250 pixels
        // of a list whose height the browser does not give.
        observer?.report(tall.notificationId,
            { intersectionRatio: 0.3, intersectionRect: { height: 250 } });
        observer?.report(short.notificationId, { intersectionRatio: 0.3 });
        observer?.report(unbounded.notificationId,
            { intersectionRatio: 0.3, intersectionRect: { height: 250 }, rootBounds: null });
        // A card that leaves the view before a second has passed does not count, even as the list
        // closes to no height.
        observer?.show(gone.notificationId);
        await vi.advanceTimersByTimeAsync(500);
        observer?.report(gone.notificationId, {
            isIntersecting: false, intersectionRatio: 0,
            intersectionRect: { height: 0 }, rootBounds: { height: 0 }
        });
        await vi.advanceTimersByTimeAsync(1000);

        expect(markSeen).toHaveBeenCalledExactlyOnceWith([ tall ]);
    });

    it("counts the second only while the page is visible and has the focus", async () => {
        vi.useFakeTimers();
        const markSeen = vi.spyOn(notificationStore, "markSeen").mockImplementation(() => {});
        const [ pending ] = makeNotifications(1, { state: "pending" });
        setStore([ pending ]);
        await renderPanel();
        const hasFocus = vi.mocked(document.hasFocus);
        const visibility = vi.spyOn(document, "visibilityState", "get");

        hasFocus.mockReturnValue(false);
        window.dispatchEvent(new Event("blur"));
        FakeIntersectionObserver.current?.show(pending.notificationId);
        await vi.advanceTimersByTimeAsync(2000);
        hasFocus.mockReturnValue(true);
        window.dispatchEvent(new Event("focus"));
        await vi.advanceTimersByTimeAsync(500);
        visibility.mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(2000);
        expect(markSeen).not.toHaveBeenCalled();

        // The count starts again as the page shows.
        visibility.mockReturnValue("visible");
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(750);
        expect(markSeen).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(500);
        expect(markSeen).toHaveBeenCalledExactlyOnceWith([ pending ]);
    });

    it("draws the times of the cards again every minute", async () => {
        vi.useFakeTimers({ now: Date.UTC(2026, 10, 27, 10, 5, 0) });
        setStore(makeNotifications(1));
        const panel = await renderPanel();
        const time = () => panel.querySelector(".notification-card-time")?.textContent;

        expect(time()).toBe("5 minutes ago");
        await act(async () => {
            await vi.advanceTimersByTimeAsync(60_000);
        });
        expect(time()).toBe("6 minutes ago");
    });

    it("closes once a card has opened its note", async () => {
        const note = buildNote({ title: "Dentist" });
        vi.spyOn(notificationStore, "markRead").mockImplementation(() => {});
        const openTab = vi.fn(async () => {});
        const { tabManager } = appContext;
        appContext.tabManager = {
            getNoteContexts: () => [], openTabWithNoteWithHoisting: openTab
        } as never;
        const dropdown = { show: vi.fn(), hide: vi.fn(), toggle: vi.fn() };
        try {
            setStore(makeNotifications(1, { noteId: note.noteId }));
            const panel = await renderPanel({ current: dropdown });
            await act(async () => panel.querySelector<HTMLElement>(".notification-card-main")
                ?.click());

            await vi.waitFor(() => expect(dropdown.hide).toHaveBeenCalledOnce());
            expect(openTab).toHaveBeenCalledWith(note.noteId,
                expect.objectContaining({ activate: true }));
        } finally {
            appContext.tabManager = tabManager;
        }
    });
});

describe("SeenTracker", () => {
    it("reports a card after a second in view while the page has the user's attention", () => {
        const onSeen = vi.fn();
        const tracker = new SeenTracker(onSeen, true);

        tracker.setInView("a", true, 0);
        tracker.setInView("b", true, 0);
        tracker.setInView("b", false, 500);
        // A second report of a card in view keeps its first time.
        tracker.setInView("a", true, 900);
        tracker.check(999);
        expect(onSeen).not.toHaveBeenCalled();
        tracker.check(1000);
        expect(onSeen).toHaveBeenCalledWith([ "a" ]);

        // A reported card is not reported again.
        tracker.check(5000);
        expect(onSeen).toHaveBeenCalledOnce();
    });

    it("counts again once the page has the focus back, and forgets other cards", () => {
        const onSeen = vi.fn();
        const tracker = new SeenTracker(onSeen, false);

        tracker.setInView("a", true, 0);
        tracker.setInView("b", true, 0);
        tracker.check(2000);
        expect(onSeen).not.toHaveBeenCalled();

        tracker.setAttentive(true, 2000);
        tracker.setAttentive(true, 2500);
        tracker.setAttentive(false, 2900);
        // Nothing counts while the page is hidden or without the focus.
        tracker.check(3500);
        tracker.setAttentive(true, 3600);
        tracker.check(4599);
        expect(onSeen).not.toHaveBeenCalled();

        tracker.retain(new Set([ "a" ]));
        tracker.check(4600);
        expect(onSeen).toHaveBeenCalledWith([ "a" ]);
    });
});
