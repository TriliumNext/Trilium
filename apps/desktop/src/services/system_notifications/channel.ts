/**
 * @module
 *
 * The core channel `trilium:desktop`: the main process shows the alerts of notifications as system
 * notifications, also while every window is hidden. The channel claims an alert in its turn, shows
 * it after the turn, and ends the claim: it confirms it once the system showed the notification,
 * and releases it when the system did not, so that the windows show their toast. It follows the
 * feed: it closes a system notification once its notification is read, removed or replaced, and
 * shows the progress of the feed on the taskbar, also while its option is off. A click or a button
 * goes to a window, which runs it as a press on the card in the panel. A window draws the icons.
 */
import type {
    ActionOutcome, NotificationAlert, NotificationFeed, NotificationFeedChange,
    SystemNotificationFailure, SystemNotificationStatus, SystemNotificationTestOutcome,
    SystemNotificationUnavailableReason, TriliumNotification
} from "@triliumnext/commons";
import { canRunHandler } from "@triliumnext/commons";
import { isToken } from "@triliumnext/commons/src/lib/notification_rules.js";
import { REMINDER_HANDLER } from "@triliumnext/commons/src/lib/notifications.js";
import { becca, cls, events, getLog, notifications, options, sql_init } from "@triliumnext/core";
import type {
    BackendAlertOffer, BackendNotificationChannel, BackendNotificationPort
} from "@triliumnext/core/src/services/notifications/core_channels.js";
import {
    getLinkNoteId, getNotificationErrorCode
} from "@triliumnext/core/src/services/notifications/model.js";
import electron, { type ActivationArguments, type BrowserWindow } from "electron";
import fs from "fs";
import path from "path";

import { isTriliumAppShellUrl } from "../trilium_app_origin.js";
import windowService from "../window.js";
import { NotificationIcons } from "./icons.js";
import {
    getButtons, getButtonsDigest, getCategoryIcons, isProgressFollowed, isSameIcon,
    isSamePresentation, parseToastArguments, type Presentation, type PresentedButton,
    type PresentedNote, presentNotification, presentSummary, presentTest, type ToastActivation,
    toNativeOptions
} from "./presentation.js";
import { NativeNotification } from "./presenter.js";
import { type Press, PressGate, PressRelay } from "./press_relay.js";

export const DESKTOP_CHANNEL_ID = "trilium:desktop";
/** After a display that failed, the channel claims nothing for this long. */
export const PAUSE_MS = 10 * 60 * 1000;
/** The channel claims at most {@link RATE_LIMIT} alerts in this time. */
export const RATE_WINDOW_MS = 10_000;
export const RATE_LIMIT = 5;
/** A notification shows again at most once in this time. */
export const THROTTLE_MS = 3000;
/** The system notifications that the channel keeps at most. The oldest closes beyond them. */
export const RECORD_LIMIT = 20;
/** What the value `default` of the option means. */
const IS_ON_BY_DEFAULT = false;
const MAX_HANDLER_NAMES = 50;
const PRESS_OUTCOMES: ReadonlySet<string> = new Set<ActionOutcome["outcome"]>([
    "opened", "handled", "no-handler", "not-found", "stale", "failed"
]);
/** Every window registers these handlers before its companion reports, so they always count. */
const ALWAYS_PRESENT_HANDLERS: ReadonlySet<string> = new Set([ REMINDER_HANDLER ]);
/** Electron shows a value above 1 as a progress without a known end. Linux shows nothing then. */
const INDETERMINATE_PROGRESS = 2;
/** The folder of the pictures of icons on Windows, in the Electron profile. */
const ICON_FOLDER = "notification-icons";

/** What the channel needs of the relay of presses. */
export type ChannelRelay = Pick<PressRelay,
    "relay" | "hasCompanion" | "hasHandler" | "onHandlersChanged">;

/** What the channel needs of the pictures of icons. */
export type ChannelIcons = Pick<NotificationIcons, "get" | "load">;

/** A claim of `isShown` that the channel made in a turn. */
interface Claim {
    key: string;
    /** When the channel claimed, on the clock of `performance.now()`. */
    claimedAtMs: number;
    /** When the host counts the claim as released, on the same clock. */
    settlesAtMs: number;
    isSilent: boolean;
}

/** The generation of a notification, or `null` for the summary of the reminders. */
type Target = { id: string; raisedAt: string } | null;

/** The system notification of a notification or of the summary, from before its first `show()`. */
interface NotificationRecord {
    key: string;
    port: BackendNotificationPort;
    target: Target;
    /** The handler of the notification, when a window can run it. */
    handler?: string;
    /** The claim of the alert until the first presentation ends it. */
    claim: Claim | null;
    /** The newest presentation that did not fail. */
    presentation: Presentation;
    /** The object that the system shows, with its presentation. */
    current: { object: NativeNotification; presentation: Presentation } | null;
    /** The object of a newer presentation, until the system shows it. */
    next: NativeNotification | null;
    /** The number of presentations so far, which their native IDs count. */
    count: number;
    /** When the last presentation was shown, on the clock of `performance.now()`. */
    shownAtMs: number;
    timer: ReturnType<typeof setTimeout> | undefined;
}

export class DesktopNotificationChannel implements BackendNotificationChannel {

    readonly id = DESKTOP_CHANNEL_ID;
    readonly actor = "user";
    readonly text = "public";
    readonly alertRank = 100;

    private port: BackendNotificationPort | null = null;
    /** The records by their key, oldest first. */
    private readonly records = new Map<string, NotificationRecord>();
    /** The claims of the last {@link RATE_WINDOW_MS}. */
    private readonly recentClaims = new Set<Claim>();
    private pausedUntilMs = -Infinity;
    private failure: SystemNotificationFailure | undefined;
    /** What `electron.Notification.isSupported()` answered, once asked. */
    private isSupported: boolean | undefined;
    /** Whether Electron passes the presses on toasts to {@link onActivation}. */
    private isActivationStarted = false;
    private unsubscribe: (() => void) | null = null;
    /** The value of the progress bar of each window on the taskbar, -1 for none. */
    private taskbarProgress = -1;
    /** Whether a change of the progress alone shows a notification again on this system. */
    private readonly isProgressCompared = isProgressFollowed(process.platform, process.env);
    private testObject: NativeNotification | null = null;
    private isTestRunning = false;
    private testCount = 0;
    private readonly gate = new PressGate();
    /** Whether a window runs the handler of this name, which gives a notification its buttons. */
    private readonly hasHandler = (name: string) =>
        ALWAYS_PRESENT_HANDLERS.has(name) || this.relay.hasHandler(name);

    constructor(
        /** Why this device cannot show system notifications, from the checks before Electron. */
        private readonly unavailableReason: SystemNotificationUnavailableReason | undefined,
        private readonly relay: ChannelRelay,
        private readonly icons: ChannelIcons
    ) {
        relay.onHandlersChanged((changed) =>
            this.guard("handlers", () => this.onHandlersChanged(changed)));
    }

    connect(port: BackendNotificationPort) {
        this.port = port;
        this.checkSupport();
        this.unsubscribe = port.subscribe((change) =>
            this.guard("feed", () => this.followFeed(change)));
        this.guard("progress", () => this.showProgress(port.getFeed()));
        return () => this.stop();
    }

    presentAlert(alert: NotificationAlert, offer: BackendAlertOffer) {
        if (alert.isSilent || offer.earlier.isShown || !this.port || !this.isEnabled()
            || this.isPaused() || this.isRateReached()) {
            return;
        }

        // A hidden window plays no sound, so the system plays it while no window is on screen.
        const isSounded = alert.isSoundOn && !hasWindowOnScreen();
        if (!offer.claim({ isShown: true, isSounded })) {
            return;
        }
        const claim: Claim = {
            key: alert.key,
            claimedAtMs: performance.now(),
            settlesAtMs: offer.settlesAtMs,
            isSilent: !isSounded
        };
        this.recentClaims.add(claim);
        queueMicrotask(() => this.guard("display", () => this.display(alert, claim)));
    }

    /** The state that the settings show. */
    getStatus(): SystemNotificationStatus {
        return {
            unavailableReason: this.getUnavailableReason(this.isOptionOn()),
            isOnByDefault: IS_ON_BY_DEFAULT,
            failure: this.failure
        };
    }

    /** Shows the test notification of the settings, and resolves to how it ended. */
    runTest(): Promise<SystemNotificationTestOutcome> {
        if (this.getUnavailableReason(true)) {
            return Promise.resolve("unavailable");
        }
        if (this.isTestRunning) {
            return Promise.resolve("busy");
        }

        this.isTestRunning = true;
        this.testObject?.close();
        this.testCount++;
        return new Promise((resolve) => {
            const end = (outcome: SystemNotificationTestOutcome) => {
                this.isTestRunning = false;
                resolve(outcome);
            };
            this.testObject = new NativeNotification(toNativeOptions(presentTest(), {
                nativeId: `test.${this.testCount}`, isSilent: true, platform: process.platform
            }), {
                onShown: () => {
                    this.recordSuccess();
                    end("shown");
                },
                onFailed: (failure) => {
                    this.recordFailure(failure);
                    end(failure);
                },
                onClick: () => {},
                onAction: () => {},
                onClose: () => {}
            });
            this.testObject.show();
        });
    }

    /** Follows a change of the option: off closes every system notification. */
    onOptionChanged() {
        if (this.isOptionOn()) {
            this.checkSupport();
            this.prefetchIcons();
        } else {
            this.closeAll();
        }
    }

    /** Loads the icons of the categories while the surface is on, for the first alerts. */
    prefetchIcons() {
        if (!this.isEnabled()) {
            return;
        }
        for (const icon of getCategoryIcons()) {
            void this.icons.load(icon);
        }
    }

    /** Closes every system notification and removes the progress, as the application quits. */
    end() {
        this.stop();
        this.testObject?.close();
        this.gate.dispose();
    }

    /** Sets the progress bar of a window of the application. A window that shows again needs it. */
    showProgressOn(window: BrowserWindow) {
        if (isAppWindow(window)) {
            window.setProgressBar(this.taskbarProgress);
        }
    }

    /**
     * Removes the progress from the last window of the application as it closes: macOS keeps the
     * progress on the Dock without a window.
     */
    removeProgressOnClose(window: BrowserWindow) {
        const isLast = electron.BrowserWindow.getAllWindows()
            .every((other) => other === window || !isAppWindow(other));
        if (isLast) {
            window.setProgressBar(-1);
        }
    }

    /**
     * Shows a claimed alert, after the turn, from a new read of the public view. When the cache
     * lacks the picture of its icon, a window draws it first, and the alert is read again.
     *
     * @param isIconAwaited whether the picture was asked for: the display takes what the cache has.
     */
    private display(alert: NotificationAlert, claim: Claim, isIconAwaited = false) {
        const port = this.port;
        if (!port) {
            return;
        }

        const found = this.isEnabled() ? this.readAlert(port, alert, claim.key) : null;
        if (!found) {
            // Withdrawn: the claim gives its place back, and the channel does not pause.
            port.releaseAlert(claim.key);
            this.recentClaims.delete(claim);
            return;
        }
        const { icon } = found.presentation;
        if (icon && !isIconAwaited && !this.icons.get(icon)) {
            void this.icons.load(icon).then(() =>
                this.guard("display", () => this.display(alert, claim, true)));
            return;
        }
        if (performance.now() >= claim.settlesAtMs) {
            return;
        }

        if (!found.target) {
            for (const record of [ ...this.records.values() ]) {
                if (!record.target) {
                    this.closeRecord(record);
                }
            }
        }
        const record: NotificationRecord = {
            key: claim.key,
            port,
            target: found.target,
            handler: found.handler,
            claim,
            presentation: found.presentation,
            current: null,
            next: null,
            count: 0,
            shownAtMs: 0,
            timer: undefined
        };
        this.addRecord(record);
        this.showPresentation(record, found.presentation, claim.isSilent);
    }

    /** What a claimed alert shows now, or `null` once its generation is gone or not pending. */
    private readAlert(port: BackendNotificationPort, alert: NotificationAlert, key: string) {
        if (alert.kind !== "notification") {
            return readSummary(port, alert.count);
        }

        const notification = port.find(alert.notification.id);
        if (notification?.notificationId !== key || notification.state !== "pending") {
            return null;
        }
        return {
            target: { id: notification.id, raisedAt: notification.raisedAt },
            handler: canRunHandler(notification) ? notification.handler : undefined,
            presentation: this.present(notification)
        };
    }

    /** The presentation of a notification, with the note that it refers to. */
    private present(notification: TriliumNotification) {
        return presentNotification(notification, this.hasHandler, findNote(notification));
    }

    /**
     * Shows a presentation of a record, with the picture of its icon that the cache has. Only the
     * first one can make a sound.
     */
    private showPresentation(
        record: NotificationRecord,
        presentation: Presentation,
        isSilent: boolean
    ) {
        record.count++;
        record.shownAtMs = performance.now();
        record.presentation = presentation;
        const object: NativeNotification = new NativeNotification(toNativeOptions(presentation, {
            nativeId: `${record.key}.${record.count}`,
            isSilent,
            platform: process.platform,
            picture: presentation.icon ? this.icons.get(presentation.icon) : null
        }), {
            onShown: () => this.guard("shown", () => this.onShown(record, object)),
            onFailed: (failure) => this.guard("failed", () => this.onFailed(record, failure)),
            onClick: () => this.guard("click",
                () => this.onPressed(record, object, presentation, null)),
            onAction: (position) => this.guard("action",
                () => this.onPressed(record, object, presentation, position)),
            onClose: (isByUser) => this.guard("close", () => this.onClose(record, isByUser))
        });
        record.next = object;
        object.show();
    }

    /** The system showed a presentation: it ends the claim, and replaces the older one. */
    private onShown(record: NotificationRecord, object: NativeNotification) {
        const { claim } = record;
        if (claim) {
            record.claim = null;
            // False when the claim had ended: the windows showed the toast in its place.
            if (!record.port.confirmAlert(claim.key)) {
                this.deleteRecord(record);
                return;
            }
            this.recordSuccess();
        }
        record.current?.object.close();
        // The object that shows has the newest presentation, with any newer revision.
        record.current = { object, presentation: record.presentation };
        record.next = null;
    }

    private onFailed(record: NotificationRecord, failure: SystemNotificationFailure) {
        record.next = null;
        this.recordFailure(failure);
        if (record.claim) {
            record.port.releaseAlert(record.claim.key);
            record.claim = null;
        }
        // A presentation that replaced another one leaves the older one on screen.
        if (record.current) {
            record.presentation = record.current.presentation;
        } else {
            this.deleteRecord(record);
        }
    }

    /**
     * The system closed the pressed notification, and a window runs the press once. A button runs
     * the action that the pressed object showed, with the revision of its presentation.
     */
    private onPressed(
        record: NotificationRecord,
        object: NativeNotification,
        own: Presentation,
        position: number | null
    ) {
        /* v8 ignore next -- only the object that shows reports a press */
        const presentation = record.current?.object === object ? record.current.presentation : own;
        this.deleteRecord(record);
        this.gate.accept(object.nativeId, position !== null, () =>
            this.relay.relay(toPress(record.target, record.handler, presentation, position)));
    }

    /**
     * A press that Windows passes for a toast: first for a toast of this process, and also for one
     * that an ended process left. A click waits for a button of the same toast, which wins.
     */
    private onActivation({ arguments: args }: ActivationArguments) {
        const activation = parseToastArguments(args);
        if (!activation) {
            this.relay.relay({ target: null });
            return;
        }

        const isButton = activation.position !== null;
        this.gate.accept(activation.nativeId, isButton, () => this.guard("activation",
            () => this.relay.relay(this.resolveActivation(activation))), !isButton);
    }

    /**
     * The press of an activation. A button needs the digest of the buttons that its notification
     * shows now: of the record, or of the generation after a restart. A press on `record.next`,
     * which the system can show before its `show` grace ends, uses the newest presentation.
     */
    private resolveActivation({ nativeId, key, position, digest }: ToastActivation): Press {
        const record = this.records.get(key);
        if (record) {
            const presentation = record.next?.nativeId === nativeId
                ? record.presentation
                : record.current?.presentation ?? record.presentation;
            return toPress(record.target, record.handler, presentation, position, digest);
        }

        const notification = this.port?.getFeed().notifications
            .find(({ notificationId }) => notificationId === key);
        if (!notification) {
            return { target: null };
        }
        return toPress({ id: notification.id, raisedAt: notification.raisedAt },
            canRunHandler(notification) ? notification.handler : undefined,
            { buttons: getButtons(notification), revision: notification.revision },
            position, digest);
    }

    /** The handlers that windows run changed: the buttons of their notifications follow. */
    private onHandlersChanged(changed: Set<string>) {
        this.startActivations();
        for (const record of this.records.values()) {
            if (record.target && record.handler && changed.has(record.handler)) {
                this.scheduleRefresh(record, record.target, 0);
            }
        }
    }

    /** A notification that the user closed counts as seen. One that timed out stays. */
    private onClose(record: NotificationRecord, isByUser: boolean) {
        if (!isByUser) {
            return;
        }

        this.deleteRecord(record);
        if (record.target) {
            record.port.setState([ record.target ], "seen");
        }
    }

    /**
     * Shows the progress of the feed, closes the records whose notification left, and shows the
     * others again if they changed.
     */
    private followFeed({ feed, cause }: NotificationFeedChange) {
        if (cause === "failed") {
            return;
        }

        this.showProgress(feed);
        for (const record of [ ...this.records.values() ]) {
            const { target } = record;
            if (!target) {
                if (!hasPendingReminder(feed)) {
                    this.closeRecord(record);
                }
                continue;
            }

            const notification = feed.notifications.find(({ id }) => id === target.id);
            if (notification?.raisedAt !== target.raisedAt || notification.state === "read") {
                this.closeRecord(record);
                continue;
            }
            const presentation = this.present(notification);
            if (isSamePresentation(record.presentation, presentation, this.isProgressCompared)) {
                takeRevision(record, presentation, this.isProgressCompared);
                continue;
            }
            // A notification that became sensitive closes now: the icon and the title of its note
            // identify it.
            if (presentation.isSensitive
                && (!isSameIcon(record.presentation.icon, presentation.icon)
                    || record.presentation.title !== presentation.title)) {
                this.hide(record);
            }
            this.scheduleRefresh(record, target, 0);
        }
    }

    /** Shows a notification again with its new presentation, at most once in the throttle time. */
    private scheduleRefresh(
        record: NotificationRecord,
        target: NonNullable<Target>,
        delayMs: number
    ) {
        if (record.timer) {
            return;
        }

        const waitMs = Math.max(delayMs, record.shownAtMs + THROTTLE_MS - performance.now());
        record.timer = setTimeout(() => this.guard("refresh", () => {
            record.timer = undefined;
            this.refresh(record, target);
        }), waitMs);
    }

    /**
     * Shows a notification again from a new read of the feed. When the cache lacks the picture of
     * its icon, a window draws it first, and the notification is read again.
     *
     * @param isIconAwaited whether the picture was asked for: the refresh takes what the cache has.
     */
    private refresh(
        record: NotificationRecord,
        target: NonNullable<Target>,
        isIconAwaited = false
    ) {
        // The system has not shown the last presentation yet: try again after the throttle.
        if (record.next) {
            this.scheduleRefresh(record, target, THROTTLE_MS);
            return;
        }

        const notification = record.port.find(target.id);
        if (notification?.raisedAt !== target.raisedAt || notification.state === "read") {
            this.closeRecord(record);
            return;
        }
        const presentation = this.present(notification);
        // After a hide, the replacement shows even when its presentation is the same.
        if (record.current
            && isSamePresentation(record.presentation, presentation, this.isProgressCompared)) {
            takeRevision(record, presentation, this.isProgressCompared);
            return;
        }
        // The host counts the claim as released, and the windows show the toast in its place.
        if (record.claim && performance.now() >= record.claim.settlesAtMs) {
            this.deleteRecord(record);
            return;
        }
        const { icon } = presentation;
        if (icon && !isIconAwaited && !this.icons.get(icon)) {
            void this.icons.load(icon).then(() => this.guard("refresh", () => {
                if (this.records.get(record.key) === record) {
                    this.refresh(record, target, true);
                }
            }));
            return;
        }
        // A replacement that takes over the claim of a revoked object is the first display.
        this.showPresentation(record, presentation, record.claim?.isSilent ?? true);
    }

    /**
     * Closes what a record shows, without the throttle: an object in flight is revoked, and closes
     * at its `show` event. The record keeps its claim, which the next presentation takes over.
     */
    private hide(record: NotificationRecord) {
        record.current?.object.close();
        record.current = null;
        record.next?.close();
        record.next = null;
    }

    private addRecord(record: NotificationRecord) {
        const [ oldest ] = this.records.values();
        if (oldest && this.records.size >= RECORD_LIMIT) {
            this.closeRecord(oldest);
        }
        this.records.set(record.key, record);
    }

    /** Closes a record. A claim that has not ended is withdrawn: the windows show the toast. */
    private closeRecord(record: NotificationRecord) {
        if (record.claim) {
            record.port.releaseAlert(record.claim.key);
            this.recentClaims.delete(record.claim);
            record.claim = null;
        }
        this.deleteRecord(record);
    }

    private deleteRecord(record: NotificationRecord) {
        clearTimeout(record.timer);
        record.current?.object.close();
        record.next?.close();
        this.records.delete(record.key);
    }

    private closeAll() {
        for (const record of [ ...this.records.values() ]) {
            this.closeRecord(record);
        }
    }

    /** Closes every system notification, stops following the feed and removes the progress. */
    private stop() {
        this.closeAll();
        this.port = null;
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.guard("progress", () => this.showProgress(null));
    }

    /**
     * Shows the progress of the feed on the taskbar of each window: the highest known progress,
     * else a progress without a known end.
     *
     * @param feed `null` removes the progress.
     */
    private showProgress(feed: NotificationFeed | null) {
        const progress = feed ? toTaskbarProgress(feed) : -1;
        if (progress === this.taskbarProgress) {
            return;
        }

        this.taskbarProgress = progress;
        for (const window of electron.BrowserWindow.getAllWindows()) {
            this.showProgressOn(window);
        }
    }

    private isEnabled() {
        return this.isOptionOn() && !this.getUnavailableReason(true);
    }

    private isOptionOn() {
        const value = options.getOptionOrNull("systemNotifications");
        return value === "on" || (value !== "off" && IS_ON_BY_DEFAULT);
    }

    /**
     * Why this device cannot show system notifications.
     *
     * @param isSupportChecked asks Electron whether the system has notifications, which writes
     *        a Start menu entry on Windows, so it is asked only while the option is on.
     */
    private getUnavailableReason(isSupportChecked: boolean) {
        if (this.unavailableReason) {
            return this.unavailableReason;
        }
        if (isSupportChecked && this.isSupported === undefined) {
            this.isSupported = electron.Notification.isSupported();
            this.startActivations();
        }
        return this.isSupported === false ? "unsupported" : undefined;
    }

    /**
     * Has Electron pass the presses on toasts to {@link onActivation}, on Windows, once a companion
     * listens. Electron keeps the press of a cold start until then, and the press goes to a window
     * that loaded.
     */
    private startActivations() {
        if (this.isActivationStarted || !this.isSupported || process.platform !== "win32"
            || !this.relay.hasCompanion()) {
            return;
        }

        this.isActivationStarted = true;
        try {
            electron.Notification.handleActivation((details) =>
                this.guard("activation", () => this.onActivation(details)));
        } catch (e) {
            logFailure("activation", e);
        }
    }

    /** Asks Electron for its support outside a turn, while the option is on. */
    private checkSupport() {
        this.getUnavailableReason(this.isOptionOn());
    }

    private isPaused() {
        return performance.now() < this.pausedUntilMs;
    }

    private isRateReached() {
        const nowMs = performance.now();
        for (const claim of this.recentClaims) {
            if (nowMs - claim.claimedAtMs >= RATE_WINDOW_MS) {
                this.recentClaims.delete(claim);
            }
        }
        return this.recentClaims.size >= RATE_LIMIT;
    }

    private recordSuccess() {
        this.failure = undefined;
        this.pausedUntilMs = -Infinity;
    }

    private recordFailure(failure: SystemNotificationFailure) {
        this.failure = failure;
        this.pausedUntilMs = performance.now() + PAUSE_MS;
        getLog().info(`System notifications: the system did not show a notification: ${failure}.`);
    }

    /** Runs a step of the channel in a CLS context, and logs a throw by the step and a code. */
    private guard(step: string, run: () => void) {
        try {
            cls.init(run);
        } catch (e) {
            getLog().error(`System notifications: the step ${step} failed: `
                + `${getNotificationErrorCode(e)}.`);
        }
    }

}

/**
 * Registers the IPC handlers of the system notifications, and the channel `trilium:desktop` once
 * Electron and the database are ready.
 */
export function setupSystemNotifications() {
    const relay = new PressRelay(windowService);
    const icons = new NotificationIcons(relay, process.platform === "win32"
        ? path.join(electron.app.getPath("userData"), ICON_FOLDER)
        : null);
    const channel = new DesktopNotificationChannel(getStaticUnavailableReason(), relay, icons);

    electron.ipcMain.on("notification-surface-state", (event, state: unknown) => {
        try {
            const handlers = readHandlerNames(state);
            const window = electron.BrowserWindow.fromWebContents(event.sender);
            if (handlers && window) {
                relay.report(event.sender, window, handlers);
                channel.prefetchIcons();
            }
        } catch (e) {
            logFailure("notification-surface-state", e);
        }
    });
    electron.ipcMain.on("notification-icon-result",
        (event, requestId: unknown, dataUrl: unknown) => {
            try {
                icons.receive(event.sender.id, requestId, dataUrl);
            } catch (e) {
                logFailure("notification-icon-result", e);
            }
        });
    electron.ipcMain.on("notification-press-start", (event, pressId: unknown) => {
        try {
            if (typeof pressId === "string") {
                relay.start(event.sender.id, pressId);
            }
        } catch (e) {
            logFailure("notification-press-start", e);
        }
    });
    electron.ipcMain.on("notification-press-result",
        (event, pressId: unknown, outcome: unknown) => {
            try {
                if (typeof pressId === "string" && isPressOutcome(outcome)) {
                    relay.settle(event.sender.id, pressId, outcome);
                }
            } catch (e) {
                logFailure("notification-press-result", e);
            }
        });
    electron.ipcMain.handle("notification-surface-status", () => channel.getStatus());
    electron.ipcMain.handle("notification-surface-test", () => channel.runTest());

    electron.app.on("before-quit", () => {
        channel.end();
        relay.dispose();
        icons.dispose();
    });
    electron.app.on("browser-window-created", (_event, window) => {
        // A window gets its taskbar button when it shows, so it gets the progress then.
        window.on("show", () => runLogged("progress", () => channel.showProgressOn(window)));
        // `defaultPrevented` is read after the other `close` listeners, which can cancel the close.
        window.on("close", (event) => queueMicrotask(() => {
            if (!event.defaultPrevented) {
                runLogged("progress", () => channel.removeProgressOnClose(window));
            }
        }));
        // The page's `beforeunload` handler canceled the close, so the progress is set again.
        window.webContents.on("will-prevent-unload", (event) => queueMicrotask(() => {
            if (!event.defaultPrevented) {
                runLogged("progress", () => channel.showProgressOn(window));
            }
        }));
    });
    events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
        if (entityName === "options" && entity.name === "systemNotifications") {
            try {
                channel.onOptionChanged();
            } catch (e) {
                logFailure("option", e);
            }
        }
    });

    void electron.app.whenReady()
        .then(() => sql_init.dbReady)
        .then(() => notifications.registerCoreChannel(channel))
        .catch(() => getLog().error("System notifications: the channel did not start."));
}

/**
 * Why this device cannot show system notifications, from the checks that need no
 * `electron.Notification`. On Windows, Electron writes a Start menu entry at its first use, which a
 * portable build must not leave, and which a build that the installer did not install takes over
 * from the installed one. `TRILIUM_SYSTEM_NOTIFICATIONS=1` skips both checks, for development.
 */
export function getStaticUnavailableReason(
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform
): SystemNotificationUnavailableReason | undefined {
    if (platform === "darwin") {
        return "platform";
    }
    if (env.FLATPAK_ID) {
        return "flatpak";
    }
    if (platform === "win32" && env.TRILIUM_SYSTEM_NOTIFICATIONS !== "1") {
        if (env.TRILIUM_ELECTRON_DATA_DIR) {
            return "portable";
        }
        if (!fs.existsSync(path.resolve(path.dirname(process.execPath), "..", "Update.exe"))) {
            return "not-installed";
        }
    }
    return undefined;
}

/** What a presentation reads of the note that a notification refers to, `null` without one. */
function findNote(
    { noteId, link }: Pick<TriliumNotification, "noteId" | "link">
): PresentedNote | null {
    const referencedId = noteId ?? (link === undefined ? null : getLinkNoteId(link));
    const note = referencedId === null ? null : becca.getNote(referencedId);
    if (!note) {
        return null;
    }
    return {
        icon: note.getIcon(),
        color: note.getLabelValue("color")?.trim() || undefined,
        title: note.title,
        isProtected: !!note.isProtected
    };
}

/**
 * The press of a notification.
 *
 * @param position the place of the pressed button, or `null` for a click.
 * @param digest the digest of the buttons that an activation names. Another digest only focuses
 *        a window.
 */
function toPress(
    target: Target,
    handler: string | undefined,
    { buttons, revision }: Pick<Presentation, "buttons" | "revision">,
    position: number | null,
    digest?: string
): Press {
    if (!target) {
        return { target: null };
    }
    if (position === null) {
        return { target, handler };
    }

    const button: PresentedButton | undefined = buttons[position];
    if (!button || (digest !== undefined && digest !== getButtonsDigest(buttons))) {
        return { target: null };
    }
    return { target, handler, action: { index: button.index, id: button.id, revision } };
}

/**
 * Gives a record the revision of a presentation that shows the same. The shown object takes it
 * too when it shows that presentation, so that its buttons stay current.
 *
 * @param isProgressCompared whether a presentation with another progress shows something else.
 */
function takeRevision(
    record: NotificationRecord,
    presentation: Presentation,
    isProgressCompared: boolean
) {
    const { current } = record;
    if (current && isSamePresentation(current.presentation, presentation, isProgressCompared)) {
        record.current = { object: current.object, presentation };
    }
    record.presentation = presentation;
}

/** The summary of the reminders while one waits. */
function readSummary(port: BackendNotificationPort, count: number) {
    return hasPendingReminder(port.getFeed())
        ? { target: null, handler: undefined, presentation: presentSummary(count) }
        : null;
}

/** Whether a window of the application is on screen: visible and not minimized. */
function hasWindowOnScreen() {
    return electron.BrowserWindow.getAllWindows().some((window) => isAppWindow(window)
        && window.isVisible() && !window.isMinimized());
}

/** Whether a window shows the application, and not another page such as a capture window. */
function isAppWindow(window: BrowserWindow) {
    return !window.isDestroyed() && isTriliumAppShellUrl(window.webContents.getURL());
}

/** The value of a progress bar on the taskbar for the progress of a feed, -1 for none. */
function toTaskbarProgress({
    progress, hasIndeterminateProgress
}: Pick<NotificationFeed, "progress" | "hasIndeterminateProgress">) {
    const percentage = Math.round(progress * 100);
    if (percentage > 0) {
        return percentage / 100;
    }
    return hasIndeterminateProgress ? INDETERMINATE_PROGRESS : -1;
}

/** Whether a reminder above `low` waits, which a summary counts. */
function hasPendingReminder({ notifications }: NotificationFeed) {
    return notifications.some(({ category, state, attentionLevel }) =>
        category === "reminder" && state === "pending" && attentionLevel !== "low");
}

/** The handler names of a report of a window, or `null` for a report of another form. */
function readHandlerNames(state: unknown): string[] | null {
    const handlers: unknown = typeof state === "object" && state !== null
        ? (state as { handlers?: unknown }).handlers
        : undefined;
    return Array.isArray(handlers) && handlers.length <= MAX_HANDLER_NAMES
        && handlers.every(isToken)
        ? handlers
        : null;
}

function isPressOutcome(value: unknown): value is ActionOutcome["outcome"] {
    return typeof value === "string" && PRESS_OUTCOMES.has(value);
}

function logFailure(step: string, error: unknown) {
    getLog().error(`System notifications: ${step} failed: ${getNotificationErrorCode(error)}.`);
}

/** Runs a listener of an Electron event, and logs a throw by the step and a code. */
function runLogged(step: string, run: () => void) {
    try {
        run();
    } catch (e) {
        logFailure(step, e);
    }
}
