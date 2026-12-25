import "./NotificationPanel.css";

import type { NotificationFeedLimits, TriliumNotification } from "@triliumnext/commons";
import { isEtapiNotificationProducer } from "@triliumnext/commons/src/lib/notifications.js";
import clsx from "clsx";
import { type ComponentChild, type ComponentChildren, RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { playSound } from "../../services/notification_alerts";
import type { FrontendNotificationPort } from "../../services/notification_core_channels";
import { registerReminderCardHooks } from "../../services/reminder_cards";
import ActionButton from "../react/ActionButton";
import Alert from "../react/Alert";
import Button from "../react/Button";
import type { DropdownHandle } from "../react/Dropdown";
import FormToggle from "../react/FormToggle";
import { useLostFocus, useSyncedRef } from "../react/hooks/dom";
import {
    useNotificationPort, useNotifications, useNotificationSilent, useTransientNotifications
} from "../react/hooks/notifications";
import LoadingSpinner from "../react/LoadingSpinner";
import NoItems from "../react/NoItems";
import { useScrollFade } from "../react/scroll_fade";
import BellIcon from "./BellIcon";
import NotificationCard, {
    focusCard, renderScriptProducerText, TransientNotificationCard
} from "./NotificationCard";

/** The cards drawn at first, and added by each click on "Show more". */
const CARDS_PER_STEP = 50;
const MS_PER_MINUTE = 60_000;
const MINUTE_CHECK_INTERVAL_MS = 250;
/** A card counts as seen once it has been in view this long. */
const SEEN_AFTER_MS = 1000;
const SEEN_CHECK_INTERVAL_MS = 250;
const VISIBILITY_THRESHOLDS = Array.from({ length: 11 }, (_, index) => index / 10);

// The hooks are live only, so nothing but the cards of the panel runs them.
registerReminderCardHooks();

interface NotificationPanelProps {
    /** The dropdown of the panel, which closes once a card has opened its note. */
    dropdownRef: RefObject<DropdownHandle | null>;
    /** Set to the element that the host focuses to move the focus into the panel. */
    contentRef?: RefObject<HTMLDivElement | null>;
}

/**
 * The panel of the bell: "Mark all as read", "Clear all" and "Silent", the notices of the limits,
 * the transient notifications pinned above the list, and the cards, newest first, 50 at a time.
 * "Clear all" shakes the persistent cards in view, which it does not clear. The dropdown moves the
 * focus between the cards and "Show more" with Up and Down, as they are `data-list-item` elements.
 */
export default function NotificationPanel({
    dropdownRef, contentRef: externalContentRef
}: NotificationPanelProps) {
    const { notifications, limits, isLoaded } = useNotifications();
    const transients = useTransientNotifications();
    const port = useNotificationPort();
    const nowMs = useMinuteClock();
    const [ shownCount, setShownCount ] = useState(CARDS_PER_STEP);
    /** How often each card shook, by its notification ID. */
    const [ shakes, setShakes ] = useState<ReadonlyMap<string, number>>(() => new Map());
    const contentRef = useSyncedRef(externalContentRef);
    const listRef = useRef<HTMLDivElement>(null);
    const hidePanel = useCallback(() => dropdownRef.current?.hide(), [ dropdownRef ]);
    useSeenTracking(listRef, notifications, port);
    // A load that failed is tried again when the panel opens.
    useEffect(() => void port.whenComplete(), []);
    // When the focused item goes away, the item in its place takes the focus, else the last one,
    // else the panel.
    useLostFocus(getFocusedItemIndex(contentRef.current), (index) => {
        const items = getListItems(contentRef.current);
        const item = items[index] ?? items.at(-1);
        if (item) {
            focusCard(item);
        } else {
            contentRef.current?.focus();
        }
    });

    /** Shakes the cards in view in the next frame, whose list lacks those that were cleared. */
    const shakeCards = () => void requestAnimationFrame(() => {
        // The panel can close before the frame.
        const inView = listRef.current ? getCardsInView(listRef.current) : [];
        setShakes((counts) => {
            const next = new Map(counts);
            for (const notificationId of inView) {
                next.set(notificationId, (counts.get(notificationId) ?? 0) + 1);
            }
            return next;
        });
    });

    return (
        <div ref={contentRef} className="notification-panel-content" tabIndex={-1}>
            <PanelHeader notifications={notifications} port={port} onClear={shakeCards} />
            <PanelNotices limits={limits} />
            {transients.length > 0 && (
                <div className={clsx("notification-panel-transients",
                    notifications.length === 0 && "is-alone")}>
                    {transients.map((transient) => (
                        <TransientNotificationCard
                            key={transient.id}
                            notification={transient}
                            nowMs={nowMs}
                        />
                    ))}
                </div>
            )}
            <CardList listRef={listRef}>
                {notifications.slice(0, shownCount).map((notification) => (
                    <NotificationCard
                        key={notification.notificationId}
                        notification={notification}
                        nowMs={nowMs}
                        shakes={notification.type === "persistent"
                            ? shakes.get(notification.notificationId)
                            : undefined}
                        onOpened={hidePanel}
                    />
                ))}
                {notifications.length > shownCount && (
                    // The key replaces a pressed button, so the first new card gets the focus.
                    <Button
                        key={`more-${shownCount}`}
                        data-list-item=""
                        className="notification-panel-more"
                        text={t("notifications.show-more")}
                        onClick={() => setShownCount((count) => count + CARDS_PER_STEP)}
                    />
                )}
                {notifications.length === 0 && !isLoaded && (
                    <div className="notification-panel-loading"><LoadingSpinner /></div>
                )}
                {notifications.length === 0 && isLoaded && transients.length === 0 && (
                    <NoNotifications />
                )}
            </CardList>
        </div>
    );
}

/** The scroller of the cards, whose edges fade. A change of the fade draws no card. */
function CardList({ listRef, children }: {
    listRef: RefObject<HTMLDivElement | null>;
    children: ComponentChildren;
}) {
    const { className, style } = useScrollFade(listRef);
    return (
        <div ref={listRef} className={clsx("notification-panel-list", className)} style={style}>
            {children}
        </div>
    );
}

/** The cards and the "Show more" button, in the order of the panel. */
function getListItems(content: HTMLElement | null) {
    return [ ...content?.querySelectorAll<HTMLElement>("[data-list-item]") ?? [] ];
}

/** The index of the list item that has the focus, itself or in a control, or `undefined`. */
function getFocusedItemIndex(content: HTMLElement | null) {
    const index = getListItems(content)
        .findIndex((item) => item.contains(document.activeElement));
    return index === -1 ? undefined : index;
}

function PanelHeader({ notifications, port, onClear }: {
    notifications: readonly TriliumNotification[];
    port: FrontendNotificationPort;
    /** Called at each click on "Clear all". */
    onClear: () => void;
}) {
    const [ isSilent, setIsSilent ] = useNotificationSilent();
    const hasUnread = notifications.some(({ state }) => state !== "read");

    // The store reports a failure of either button, so the panel ignores the rejection.
    return (
        <div className="notification-panel-header">
            <span className="notification-panel-title">{t("notifications.title")}</span>
            <FormToggle
                currentValue={isSilent}
                onChange={setIsSilent}
                switchOnName={t("notifications.silent")}
                switchOffName={t("notifications.silent")}
                switchOnTooltip={t("notifications.silent-on-tooltip")}
                switchOffTooltip={t("notifications.silent-off-tooltip")}
            />
            <ActionButton
                icon="bx bx-check-double"
                text={t("notifications.mark-all-read")}
                disabled={!hasUnread}
                onClick={() => void port.markMatching({}, "read").catch(() => {})}
            />
            <ActionButton
                icon="bx bx-trash"
                text={t("notifications.clear-all")}
                disabled={notifications.length === 0}
                onClick={() => {
                    onClear();
                    void port.dismissMatching({}).catch(() => {});
                }}
            />
        </div>
    );
}

/** Shows when this instance takes no new notifications, and whose it drops for the day. */
function PanelNotices({ limits }: { limits: NotificationFeedLimits }) {
    if (!limits.isFull && limits.dailyBudgetReached.length === 0) {
        return null;
    }

    return (
        <div className="notification-panel-notices">
            {limits.isFull && <Alert type="warning">{t("notifications.limit-reached")}</Alert>}
            {limits.dailyBudgetReached.map((producer) => (
                <Alert key={producer} type="warning">{renderDailyBudgetNotice(producer)}</Alert>
            ))}
        </div>
    );
}

/** Names a producer whose raises are dropped for the day: a script note, a token, or a client. */
function renderDailyBudgetNotice(producer: string): ComponentChild {
    const scriptText = renderScriptProducerText("notifications.daily-budget-script", producer);
    if (scriptText) {
        return scriptText;
    }
    return isEtapiNotificationProducer(producer)
        ? t("notifications.daily-budget-etapi")
        : t("notifications.daily-budget-client");
}

/**
 * Says that the panel holds no notifications, under a bell that shakes and plays the sound of
 * notifications when clicked.
 */
function NoNotifications() {
    const [ shakes, setShakes ] = useState(0);
    const ring = () => {
        setShakes((count) => count + 1);
        void playSound();
    };

    return (
        <NoItems
            className="notification-panel-empty"
            icon={<BellIcon shakes={shakes} onClick={ring} />}
            text={t("notifications.empty")}
            size="small"
        />
    );
}

/**
 * The time of the first draw, read again at each whole minute of the clock. The hook compares the
 * minute at a short interval, as a timer for the next minute is late after the device slept.
 */
function useMinuteClock() {
    const [ nowMs, setNowMs ] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNowMs((shownMs) => {
            const currentMs = Date.now();
            return getMinute(currentMs) === getMinute(shownMs) ? shownMs : currentMs;
        }), MINUTE_CHECK_INTERVAL_MS);
        return () => clearInterval(timer);
    }, []);
    return nowMs;
}

function getMinute(timeMs: number) {
    return Math.floor(timeMs / MS_PER_MINUTE);
}

/** Marks the pending cards seen that {@link SeenTracker} reports, while the panel is open. */
function useSeenTracking(
    listRef: RefObject<HTMLElement | null>,
    notifications: readonly TriliumNotification[],
    port: FrontendNotificationPort
) {
    const watchRef = useRef<{ tracker: SeenTracker; observer: IntersectionObserver } | null>(null);
    const notificationsRef = useRef(notifications);
    notificationsRef.current = notifications;

    useEffect(() => {
        const list = listRef.current;
        /* v8 ignore if -- the list is always drawn, and Preact sets listRef before effects run */
        if (!list) {
            return;
        }

        const tracker = new SeenTracker((notificationIds) => {
            const ids = new Set(notificationIds);
            void port.setState(notificationsRef.current
                .filter(({ notificationId }) => ids.has(notificationId)), "seen");
        }, isPageAttentive());
        const observer = new IntersectionObserver((entries) => {
            const nowMs = Date.now();
            for (const entry of entries) {
                const notificationId = getCardNotificationId(entry.target);
                tracker.setInView(notificationId, isMostlyInView(entry), nowMs);
            }
        }, { root: list, threshold: VISIBILITY_THRESHOLDS });
        const onAttentionChange = () => tracker.setAttentive(isPageAttentive(), Date.now());
        window.addEventListener("focus", onAttentionChange);
        window.addEventListener("blur", onAttentionChange);
        document.addEventListener("visibilitychange", onAttentionChange);
        const timer = setInterval(() => tracker.check(Date.now()), SEEN_CHECK_INTERVAL_MS);
        watchRef.current = { tracker, observer };

        return () => {
            watchRef.current = null;
            observer.disconnect();
            window.removeEventListener("focus", onAttentionChange);
            window.removeEventListener("blur", onAttentionChange);
            document.removeEventListener("visibilitychange", onAttentionChange);
            clearInterval(timer);
        };
    }, []);

    // After every render, watches the pending cards that are drawn.
    useEffect(() => {
        const watch = watchRef.current;
        const list = listRef.current;
        /* v8 ignore if -- the effect above sets watchRef first; both stay set until unmount */
        if (!watch || !list) {
            return;
        }

        watch.observer.disconnect();
        const pendingIds = new Set<string>();
        for (const card of list.querySelectorAll(".notification-card.is-pending")) {
            watch.observer.observe(card);
            pendingIds.add(getCardNotificationId(card));
        }
        watch.tracker.retain(pendingIds);
    });
}

/**
 * Counts a card as seen after it has been in view for a second while the page is visible and has
 * the focus: an `IntersectionObserver` alone reports a card in a background window as visible.
 */
export class SeenTracker {

    private readonly inView = new Set<string>();
    /** When each card in view began to count: since it came into view, or the page into focus. */
    private readonly countedSince = new Map<string, number>();

    constructor(
        private readonly onSeen: (notificationIds: string[]) => void,
        private isAttentive: boolean
    ) {}

    setInView(notificationId: string, isInView: boolean, nowMs: number) {
        if (!isInView) {
            this.inView.delete(notificationId);
            this.countedSince.delete(notificationId);
        } else if (!this.inView.has(notificationId)) {
            this.inView.add(notificationId);
            if (this.isAttentive) {
                this.countedSince.set(notificationId, nowMs);
            }
        }
    }

    /** Stops the count while the page is hidden or without the focus, and restarts it after. */
    setAttentive(isAttentive: boolean, nowMs: number) {
        if (isAttentive === this.isAttentive) {
            return;
        }

        this.isAttentive = isAttentive;
        this.countedSince.clear();
        if (isAttentive) {
            for (const notificationId of this.inView) {
                this.countedSince.set(notificationId, nowMs);
            }
        }
    }

    /** Forgets the cards that are no longer pending. */
    retain(notificationIds: Set<string>) {
        for (const notificationId of this.inView) {
            if (!notificationIds.has(notificationId)) {
                this.inView.delete(notificationId);
                this.countedSince.delete(notificationId);
            }
        }
    }

    /** Reports the cards that have counted for a second. */
    check(nowMs: number) {
        const seen: string[] = [];
        for (const [ notificationId, sinceMs ] of this.countedSince) {
            if (nowMs - sinceMs >= SEEN_AFTER_MS) {
                seen.push(notificationId);
                this.inView.delete(notificationId);
                this.countedSince.delete(notificationId);
            }
        }
        if (seen.length > 0) {
            this.onSeen(seen);
        }
    }

}

function isPageAttentive() {
    return document.visibilityState === "visible" && document.hasFocus();
}

/** Half of a card in view, or a card taller than the list that fills half of it. */
function isMostlyInView(entry: IntersectionObserverEntry) {
    if (!entry.isIntersecting) {
        return false;
    }
    const rootHeight = entry.rootBounds?.height ?? Infinity;
    return entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= rootHeight / 2;
}

/** The notification IDs of the cards that show in the list, in whole or in part. */
function getCardsInView(list: HTMLElement) {
    const view = list.getBoundingClientRect();
    return [ ...list.querySelectorAll(".notification-card") ].filter((card) => {
        const { top, bottom } = card.getBoundingClientRect();
        return bottom >= view.top && top <= view.bottom;
    }).map(getCardNotificationId);
}

/** The notification ID that `NotificationCard` sets on each card. */
function getCardNotificationId(card: Element) {
    return (card as HTMLElement).dataset.notificationId as string;
}
