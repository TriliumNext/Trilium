import type {
    NotificationFeedLimits, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import { type RefObject, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const alerts = vi.hoisted(() => ({ playSound: vi.fn() }));

vi.mock("../../services/notification_core_channels", () =>
    import("../../test/fake_notification_host"));
// The line of a due card shows its status alone.
vi.mock("../../services/i18n", () => ({
    t: (key: string, options?: { status?: string }) => options?.status ?? key
}));
vi.mock("react-i18next", () => ({
    Trans: ({ i18nKey, components }: {
        i18nKey: string; components: Record<string, preact.VNode>
    }) => (
        <span data-i18n-key={i18nKey}>{Object.values(components)}</span>
    )
}));
vi.mock("../../services/notification_alerts", () => ({ playSound: alerts.playSound }));

import notificationStore from "../../services/notifications";
import options from "../../services/options";
import protectedSessionHolder from "../../services/protected_session_holder";
import { DUE_CARD_HOOK } from "../../services/reminder_cards";
import { buildNote } from "../../test/easy-froca";
import { fakeHost, fakePort } from "../../test/fake_notification_host";
import { renderInto } from "../../test/render";
import type { DropdownHandle } from "../react/Dropdown";
import { PanelPopup } from "../react/DropdownPopups";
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

function limits(overrides: Partial<NotificationFeedLimits> = {}): NotificationFeedLimits {
    return { isFull: false, dailyBudgetReached: [], ...overrides };
}

function setFeed(notifications: TriliumNotification[], isComplete = true, feedLimits = limits()) {
    fakeHost.setFeed({ notifications, isComplete, limits: feedLimits });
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

/** Presses "Clear all", and waits for the frame that shows what it left. */
async function clearAll(panel: HTMLElement) {
    const [ , clear ] = panel.querySelectorAll<HTMLButtonElement>(
        ".notification-panel-header button.icon-action");
    // `act()` would draw the list without the cleared cards after the frame.
    clear.click();
    await new Promise(requestAnimationFrame);
    await act(async () => {});
}

beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
    fakeHost.reset();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("NotificationPanel", () => {
    it("draws 50 cards at a time, down to the last one", async () => {
        setFeed(makeNotifications(120));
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
        expect(fakePort.whenComplete).toHaveBeenCalled();
    });

    it("resolves the oldest of 101 persistent notifications through its action", async () => {
        const action = { id: "resolve", caption: "Resolve" };
        const persistent = makeNotifications(101,
            { type: "persistent", handler: "spec:resolve", actions: [ action ] });
        setFeed(persistent);
        fakeHost.registerHandler("spec:resolve");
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
        expect(fakePort.invoke).toHaveBeenCalledExactlyOnceWith(oldest,
            { index: 0, id: "resolve" }, { actionButton: button });
    });

    it("pins the transient notifications above the cards, whose list fades its edges", async () => {
        fakeHost.setFeed({
            notifications: makeNotifications(1),
            transients: [ {
                id: "spec-transient", type: "transient", producer: "trilium:test",
                createdAt: "2026-11-27 10:00:00.000Z", title: "Importing", progress: 0.5
            } ]
        });
        const panel = await renderPanel();
        const pinned = panel.querySelector(".notification-panel-transients");
        const list = panel.querySelector(".notification-panel-list");
        expect(pinned?.querySelector(".notification-card.is-transient .notification-card-title")
            ?.textContent).toBe("Importing");
        expect(list?.querySelector(".is-transient")).toBeNull();
        expect(list?.classList.contains("scroll-fade-vertical")).toBe(true);
        expect(list && pinned?.compareDocumentPosition(list))
            .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(pinned?.classList.contains("is-alone")).toBe(false);

        // An operation alone is no empty panel, and draws no delimiter under it.
        fakeHost.setFeed({ notifications: [], transients: fakeHost.getFeed().transients });
        const alone = await renderPanel();
        const alonePinned = alone.querySelector(".notification-panel-transients");
        expect(alonePinned).not.toBeNull();
        expect(alonePinned?.classList.contains("is-alone")).toBe(true);
        expect(alone.querySelector(".no-items")).toBeNull();
    });

    it("shows a spinner until it loads, then says that it holds none under a bell", async () => {
        setFeed([], false);
        const loading = await renderPanel();
        expect(loading.querySelector(".notification-panel-loading .bx-spin")).not.toBeNull();
        expect(loading.querySelector(".no-items")).toBeNull();

        setFeed([], true);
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
        setFeed([ ...makeNotifications(1, { state: "seen" }) ]);
        const panel = await renderPanel();
        const [ markAll, clear ] = panel.querySelectorAll<HTMLButtonElement>(
            ".notification-panel-header button.icon-action");

        expect(markAll.className).toContain("bx-check-double");
        await act(async () => markAll.click());
        await act(async () => clear.click());
        expect(fakePort.markMatching).toHaveBeenCalledExactlyOnceWith({}, "read");
        expect(fakePort.dismissMatching).toHaveBeenCalledExactlyOnceWith({});

        // The panel ignores a refusal, which the store reported.
        fakePort.markMatching.mockRejectedValueOnce(new Error("not-initialized"));
        fakePort.dismissMatching.mockRejectedValueOnce(new Error("not-initialized"));
        await act(async () => markAll.click());
        await act(async () => clear.click());

        const toggle = panel.querySelector<HTMLInputElement>(".notification-panel-header input");
        await act(async () => {
            toggle?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(fakePort.setSilent).toHaveBeenCalledExactlyOnceWith(true);
    });

    it("disables the actions that have nothing to act on", async () => {
        setFeed(makeNotifications(2, { type: "persistent" }));
        const panel = await renderPanel();
        const [ markAll, clear ] = panel.querySelectorAll<HTMLButtonElement>(
            ".notification-panel-header button.icon-action");
        expect(markAll.disabled).toBe(true);
        // "Clear all" shakes the persistent notifications, which it cannot clear.
        expect(clear.disabled).toBe(false);

        setFeed([]);
        const [ , emptyClear ] = (await renderPanel()).querySelectorAll<HTMLButtonElement>(
            ".notification-panel-header button.icon-action");
        expect(emptyClear.disabled).toBe(true);
    });

    it("draws a card again only for a change of that card", async () => {
        const drawn = new Set<string>();
        const remove = notificationStore.registerRenderHook({
            name: "spec:count", filter: { handler: "spec:panel" }, isLiveOnly: true,
            render: ({ notification }) => {
                drawn.add(notification.id);
                return null;
            }
        });
        /** The IDs of the cards that a change draws. */
        const draws = async (change: () => void) => {
            drawn.clear();
            await act(async () => change());
            return [ ...drawn ];
        };
        try {
            const [ raised, first, second ] = makeNotifications(3, { handler: "spec:panel" });
            setFeed([ first, second ]);
            const panel = await renderPanel();
            expect([ ...drawn ]).toEqual([ first.id, second.id ]);
            // The backend confirms what the panel shows already.
            expect(await draws(() => setFeed([ first, second ]))).toEqual([]);
            expect(await draws(() => setFeed([ raised, first, second ]))).toEqual([ raised.id ]);
            expect(await draws(() => setFeed([ raised, first, { ...second, state: "pending" } ])))
                .toEqual([ second.id ]);

            const list = panel.querySelector<HTMLElement>(".notification-panel-list");
            if (!list) {
                throw new Error("The list was not drawn");
            }
            Object.defineProperties(list,
                { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
            list.scrollTop = 50;
            expect(await draws(() => list.dispatchEvent(new Event("scroll")))).toEqual([]);
            expect(list.classList).toContain("scroll-fade-start");
        } finally {
            remove();
        }
    });

    it("drops the hint to open a protected session once one opens", async () => {
        const [ notification ] = makeNotifications(1, { sensitive: true });
        setFeed([ notification ]);
        const panel = await renderPanel();
        const description = () =>
            panel.querySelector(".notification-card-description")?.textContent;
        expect(description()).toBe("notifications.enter-protected-session");

        // A notification without private text is the same object after the load of the session.
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockReturnValue(true);
        await act(async () => setFeed([ notification ]));
        expect(description()).toBeUndefined();
    });

    it("shakes only the cards that Clear all leaves in view", async () => {
        const standard = makeNotifications(3);
        const persistent = makeNotifications(8, { type: "persistent" }).slice(3);
        setFeed([ ...standard, ...persistent ]);
        const panel = await renderPanel();
        // A view of 100 px over cards of 40 px.
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
            function (this: HTMLElement) {
                const isList = this.classList.contains("notification-panel-list");
                const index = [ ...this.parentElement?.children ?? [] ].indexOf(this);
                return isList ? new DOMRect(0, 0, 300, 100) : new DOMRect(0, index * 40, 300, 40);
            });
        // The store drops the standard ones before the backend answers.
        fakePort.dismissMatching.mockImplementationOnce(async () => {
            setFeed(persistent);
            return { dismissed: 3, kept: 5 };
        });
        await clearAll(panel);
        expect([ ...panel.querySelectorAll(".notification-card") ]
            .map((card) => card.classList.contains("is-shaking")))
            .toEqual([ true, true, true, false, false ]);
    });

    it("shakes the persistent cards and settles their buttons at each Clear all", async () => {
        const random = vi.spyOn(Math, "random").mockReturnValue(0.2);
        const [ standard, first, second, late ] = makeNotifications(4);
        const [ persistent, otherPersistent, latePersistent ] = [ first, second, late ]
            .map((notification): TriliumNotification => ({
                ...notification, type: "persistent", handler: "spec:answer",
                actions: [ { id: "snooze", caption: "Snooze" } ]
            }));
        setFeed([ standard, persistent, otherPersistent ]);
        fakeHost.registerHandler("spec:answer");
        const panel = await renderPanel();
        const cardOf = ({ notificationId }: TriliumNotification) => {
            const card = panel.querySelector<HTMLElement>(
                `[data-notification-id="${notificationId}"]`);
            if (!card) {
                throw new Error(`The card ${notificationId} was not drawn`);
            }
            return card;
        };
        const isSettling = (notification: TriliumNotification) => cardOf(notification)
            .querySelector(".notification-card-actions")?.classList.contains("is-settling");
        const shaking = () => [ standard, persistent, otherPersistent ]
            .map((notification) => cardOf(notification).classList.contains("is-shaking"));
        const settling = () => [ persistent, otherPersistent ].map(isSettling);
        const delays = () => [ persistent, otherPersistent ].map((notification) =>
            cardOf(notification).style.getPropertyValue("--notification-card-shake-delay"));
        const endAnimation = (element: Element | null, animationName: string) => act(async () => {
            element?.dispatchEvent(new AnimationEvent("animationend", {
                animationName, bubbles: true
            }));
        });

        expect(shaking()).toEqual([ false, false, false ]);
        expect(settling()).toEqual([ false, false ]);
        expect(delays()).toEqual([ "", "" ]);
        await clearAll(panel);
        expect(fakePort.dismissMatching).toHaveBeenCalledExactlyOnceWith({});
        expect(shaking()).toEqual([ false, true, true ]);
        expect(settling()).toEqual([ true, true ]);
        expect(delays()).toEqual([ "30ms", "30ms" ]);

        // The buttons settle and the card shakes, each until its own animation ends.
        const button = cardOf(persistent).querySelector(".notification-card-actions button");
        expect(button?.textContent?.trim()).toBe("Snooze");
        await endAnimation(button, "notification-card-settle");
        expect(settling()).toEqual([ false, true ]);
        expect(shaking()).toEqual([ false, true, true ]);
        random.mockReturnValue(0.6);
        await endAnimation(cardOf(persistent), "notification-card-shake");
        expect(shaking()).toEqual([ false, false, true ]);
        expect(settling()).toEqual([ false, true ]);
        expect(delays()).toEqual([ "", "30ms" ]);

        // The next shake of a card waits for a delay drawn anew.
        await clearAll(panel);
        expect(shaking()).toEqual([ false, true, true ]);
        expect(settling()).toEqual([ true, true ]);
        expect(delays()).toEqual([ "90ms", "30ms" ]);

        // A card drawn after a click does not shake.
        await act(async () => setFeed([ standard, persistent, otherPersistent, latePersistent ]));
        expect(cardOf(latePersistent).classList).not.toContain("is-shaking");
        expect(isSettling(latePersistent)).toBe(false);
    });

    it("says when the device takes no new ones, and which producers are dropped", async () => {
        const script = buildNote({ title: "Flooding script" });
        setFeed(makeNotifications(1), true, limits({
            isFull: true,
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

        setFeed(makeNotifications(1), true, limits());
        const calm = await renderPanel();
        expect(calm.querySelector(".notification-panel-notices")).toBeNull();
    });

    it("marks the pending cards seen that stay in view for a second", async () => {
        vi.useFakeTimers();
        const markSeen = fakePort.setState;
        const notifications = [
            ...makeNotifications(3, { state: "pending" }),
            ...makeNotifications(1)
                .map((read) => ({ ...read, notificationId: "panelHashRead00000001" }))
        ];
        setFeed(notifications);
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
        expect(markSeen).toHaveBeenCalledWith([ first, second ], "seen");
    });

    it("counts a card in view once half of it shows, or once it fills half the list", async () => {
        vi.useFakeTimers();
        const markSeen = fakePort.setState;
        const notifications = makeNotifications(4, { state: "pending" });
        const [ tall, short, unbounded, gone ] = notifications;
        setFeed(notifications);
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

        expect(markSeen).toHaveBeenCalledExactlyOnceWith([ tall ], "seen");
    });

    it("counts the second only while the page is visible and has the focus", async () => {
        vi.useFakeTimers();
        const markSeen = fakePort.setState;
        const [ pending ] = makeNotifications(1, { state: "pending" });
        setFeed([ pending ]);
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
        expect(markSeen).toHaveBeenCalledExactlyOnceWith([ pending ], "seen");
    });

    it("draws the times of the cards and the live render hooks again at each whole minute, also "
        + "after a sleep, until it closes", async () => {
        const startMs = Date.UTC(2026, 10, 27, 10, 5, 20);
        vi.useFakeTimers({ now: startMs });
        const remove = notificationStore.registerRenderHook({
            name: "spec:clock", filter: { handler: "spec:panel" }, isLiveOnly: true,
            render: ({ nowMs }) => ({ title: `After ${nowMs - startMs} ms` })
        });
        try {
            fakeHost.setFeed({
                notifications: makeNotifications(1, { handler: "spec:panel" }),
                transients: [ {
                    id: "spec-transient", type: "transient", producer: "trilium:test",
                    createdAt: "2026-11-27 10:00:00.000Z", handler: "spec:panel"
                } ]
            });
            const panel = await renderPanel();
            const time = () => panel.querySelector(".notification-card-time")?.textContent;
            const titles = () => [ ...panel.querySelectorAll(".notification-card-title") ]
                .map((title) => title.textContent);

            const pass = (ms: number) => act(async () => {
                await vi.advanceTimersByTimeAsync(ms);
            });

            expect(time()).toBe("5 minutes ago");
            expect(titles()).toEqual([ "After 0 ms", "After 0 ms" ]);
            await pass(39_999);
            expect(titles()).toEqual([ "After 0 ms", "After 0 ms" ]);
            await pass(1);
            expect(time()).toBe("6 minutes ago");
            expect(titles()).toEqual([ "After 40000 ms", "After 40000 ms" ]);
            await pass(60_000);
            expect(titles()).toEqual([ "After 100000 ms", "After 100000 ms" ]);

            // The timers of a device that sleeps stand still while its clock goes on.
            vi.setSystemTime(startMs + 425_000);
            expect(titles()).toEqual([ "After 100000 ms", "After 100000 ms" ]);
            await pass(250);
            expect(titles()).toEqual([ "After 425250 ms", "After 425250 ms" ]);
            await pass(34_500);
            expect(titles()).toEqual([ "After 425250 ms", "After 425250 ms" ]);
            await pass(250);
            expect(titles()).toEqual([ "After 460000 ms", "After 460000 ms" ]);

            act(() => render(null, panel));
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            remove();
        }
    });

    it("says that a due date is due in the minute of its deadline", async () => {
        expect(notificationStore.renderHooks.value.map(({ name }) => name))
            .toEqual([ DUE_CARD_HOOK.name ]);
        vi.useFakeTimers({ now: Date.UTC(2026, 10, 27, 10, 5, 20) });
        options.load({ reminderTimeZone: "UTC" });
        setFeed(makeNotifications(1, {
            id: "trilium:reminders:a1", producer: "trilium:reminders",
            handler: "trilium:reminders:due", tag: "trilium:reminders:k3Jd82LmQp0x:20261127T1006"
        }));
        const panel = await renderPanel();
        const status = () => panel.querySelector(".notification-card-description")?.textContent;
        const shown = [ status() ];
        for (const ms of [ 40_000, 60_000 ]) {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(ms);
            });
            shown.push(status());
        }
        expect(shown).toEqual([
            "reminders.due_in_minutes", "reminders.due_now", "reminders.overdue_minutes"
        ]);
    });

    it("gives its host the element that takes the focus", async () => {
        const contentRef: RefObject<HTMLDivElement | null> = { current: null };
        await act(async () => {
            renderInto(<NotificationPanel dropdownRef={{ current: null }} contentRef={contentRef} />);
        });

        expect(contentRef.current).not.toBeNull();
        contentRef.current?.focus();
        expect(document.activeElement).toBe(contentRef.current);
    });

    it("closes once a card has opened its note", async () => {
        const note = buildNote({ title: "Dentist" });
        const dropdown = { show: vi.fn(), hide: vi.fn(), toggle: vi.fn() };
        const [ notification ] = makeNotifications(1, { noteId: note.noteId });
        setFeed([ notification ]);
        const panel = await renderPanel({ current: dropdown });
        const card = () => panel.querySelector<HTMLElement>(".notification-card-main");

        // A press that opened nothing keeps the panel open.
        await act(async () => card()?.click());
        expect(fakePort.invoke).toHaveBeenCalledExactlyOnceWith(notification, null);
        expect(dropdown.hide).not.toHaveBeenCalled();

        fakePort.invoke.mockResolvedValueOnce({ outcome: "opened" });
        await act(async () => card()?.click());
        await vi.waitFor(() => expect(dropdown.hide).toHaveBeenCalledOnce());
    });
});

describe("NotificationPanel with the keyboard", () => {
    const transients: TransientNotification[] = [ {
        id: "spec-transient", type: "transient", producer: "trilium:test",
        createdAt: "2026-11-27 10:00:00.000Z", title: "Importing", progress: 0.5
    } ];
    /** The title of the card that has the focus, or that holds the focused control. */
    const focusedTitle = () => document.activeElement
        ?.closest(".notification-card")
        ?.querySelector(".notification-card-title")?.textContent;
    const cardsOf = (panel: HTMLElement) =>
        [ ...panel.querySelectorAll<HTMLElement>(".notification-card") ];

    it("moves between the operations, the cards and Show more with Up and Down", async () => {
        fakeHost.setFeed({ notifications: makeNotifications(51), transients });
        await act(async () => {
            renderInto(
                <PanelPopup anchor={document.body} className="dropdown-menu">
                    <NotificationPanel dropdownRef={{ current: null }} />
                </PanelPopup>
            );
        });
        const move = (key: string) => {
            document.activeElement?.dispatchEvent(
                new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
            return document.activeElement;
        };

        document.querySelector<HTMLElement>(".notification-panel-header .bx-trash")?.focus();
        move("ArrowDown");
        expect(focusedTitle()).toBe("Importing");
        move("ArrowDown");
        expect(focusedTitle()).toBe("Notification 0");
        move("ArrowDown");
        expect(focusedTitle()).toBe("Notification 1");
        move("ArrowUp");
        move("ArrowUp");
        expect(focusedTitle()).toBe("Importing");
        expect(move("ArrowUp")?.classList).toContain("notification-panel-more");
        move("ArrowUp");
        expect(focusedTitle()).toBe("Notification 49");
    });

    it("moves the focus of a card that goes to the next one, else the one before", async () => {
        const [ first, second, third, fourth ] = makeNotifications(4);
        fakeHost.setFeed({ notifications: [ first, second, third, fourth ], transients });
        const panel = await renderPanel();

        cardsOf(panel)[2].focus();
        expect(focusedTitle()).toBe("Notification 1");
        await act(async () => fakeHost.setFeed({
            notifications: [ first, third, fourth ], transients
        }));
        expect(focusedTitle()).toBe("Notification 2");
        expect(document.activeElement).toBe(cardsOf(panel)[2]);

        await act(async () => fakeHost.setFeed({ notifications: [ first, third ], transients }));
        expect(focusedTitle()).toBe("Notification 2");
        await act(async () => fakeHost.setFeed({ notifications: [ first ], transients }));
        expect(focusedTitle()).toBe("Notification 0");
        // An operation that ends gives the focus to the first card.
        cardsOf(panel)[0].focus();
        expect(focusedTitle()).toBe("Importing");
        await act(async () => fakeHost.setFeed({ notifications: [ first ] }));
        expect(focusedTitle()).toBe("Notification 0");

        // Without cards, the panel itself keeps the focus.
        await act(async () => fakeHost.setFeed({}));
        expect(document.activeElement).toBe(panel.querySelector(".notification-panel-content"));
    });

    it("leaves the focus outside the cards where it is", async () => {
        const [ first, second ] = makeNotifications(2, { state: "seen" });
        setFeed([ first, second ]);
        const panel = await renderPanel();
        const markAll = panel.querySelector<HTMLElement>(".notification-panel-header button");
        markAll?.focus();
        await act(async () => setFeed([ second ]));
        expect(document.activeElement).toBe(markAll);

        markAll?.blur();
        await act(async () => setFeed([]));
        expect(document.activeElement).toBe(document.body);
    });

    it("focuses the first card that Show more adds", async () => {
        setFeed(makeNotifications(120));
        const panel = await renderPanel();
        const showMore = () => panel.querySelector<HTMLButtonElement>(".notification-panel-more");

        for (const title of [ "Notification 50", "Notification 100" ]) {
            showMore()?.focus();
            await act(async () => showMore()?.click());
            expect(focusedTitle()).toBe(title);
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
