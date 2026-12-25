/**
 * @module
 *
 * Passes a press on a system notification to one window, which runs it as a press on the card in
 * the panel. The press goes to the window that had the focus last among those whose companion
 * listens, and a window that has the notification's handler comes first. The relay also keeps what
 * the windows report: the handler names, which decide the buttons of a system notification, and the
 * filters of the render hooks. It lets a press through once when the system passes it more than
 * once.
 */
import type {
    ActionOutcome, ActionRef, NotificationRenderFilter, RelayedPress, ShownNotification
} from "@triliumnext/commons";
import {
    matchesRenderFilter
} from "@triliumnext/commons/src/lib/notification_render_hooks.js";
import { getLog } from "@triliumnext/core";
import type { BrowserWindow, WebContents } from "electron";

/** What the relay needs of the window service. */
export interface RelayWindows {
    /** The windows in the order of their focus, the last focused at the end. */
    getAllWindows(): BrowserWindow[];
    getMainWindow(): BrowserWindow | null;
    showAndFocusWindow(window: BrowserWindow): void;
    createMainWindow(): Promise<void>;
}

/** A press on a system notification. */
export interface Press {
    /** The generation pressed, or `null` for a notification that only focuses a window. */
    target: { id: string; raisedAt: string } | null;
    /** The handler of the notification, when a window can run it. */
    handler?: string;
    /** The button that was pressed. Absent for a click. */
    action?: ActionRef;
}

/** A window has this long to report the outcome of a press, from the press on. */
export const PRESS_TIMEOUT_MS = 30_000;
/** The handler names of a window that loads its page again count for this long. */
export const RELOAD_GRACE_MS = 10_000;
/** A press of the same system notification within this time is a copy of the first one. */
export const REPEAT_MS = 2000;
/** A click from an activation waits this long for a button of the same toast, which wins. */
export const CLICK_HOLD_MS = 300;
export const PRESS_CHANNEL = "notification-press";

/** The window of a companion, the names of its handlers and the filters of its render hooks. */
interface Companion {
    window: BrowserWindow;
    handlers: Set<string>;
    renderFilters: NotificationRenderFilter[];
    /** Whether the companion listens. False while the page loads again. */
    isReady: boolean;
    /** Ends the grace of a page that loads again. */
    graceTimer?: ReturnType<typeof setTimeout>;
}

interface PendingPress {
    message: RelayedPress;
    handler?: string;
    /** The `webContents` that runs the press, or `null` while it waits for a companion. */
    sentTo: number | null;
    /** Whether the window of `sentTo` reported that it started to run the press. */
    isStarted: boolean;
    timer: ReturnType<typeof setTimeout>;
}

export class PressRelay {

    /** The companions by the `id` of their `webContents`, also those in their grace. */
    private readonly companions = new Map<number, Companion>();
    /** The `webContents` whose end the relay watches. */
    private readonly watched = new Set<number>();
    private readonly presses = new Map<string, PendingPress>();
    private readonly handlerListeners = new Set<(changed: Set<string>) => void>();
    private pressCount = 0;
    private isOpeningMainWindow = false;

    constructor(private readonly windows: RelayWindows) {}

    /**
     * Records the handlers and the filters of the render hooks of a window. Its first report says
     * that its companion listens.
     */
    report(
        webContents: WebContents,
        window: BrowserWindow,
        handlers: string[],
        renderFilters: NotificationRenderFilter[] = []
    ) {
        this.watch(webContents);
        this.changeHandlers(() => {
            clearTimeout(this.companions.get(webContents.id)?.graceTimer);
            this.companions.set(webContents.id,
                { window, handlers: new Set(handlers), renderFilters, isReady: true });
        });
        this.dispatchWaiting();
    }

    /** Whether the companion of a window listens. */
    hasCompanion() {
        return [ ...this.companions.values() ].some(({ isReady }) => isReady);
    }

    /** Whether a window has reported the handler of this name, or reloads within its grace. */
    hasHandler(name: string) {
        return [ ...this.companions.values() ].some(({ handlers }) => handlers.has(name));
    }

    /** The windows whose companion listens, the last focused first. */
    getCompanionWindows() {
        return this.getWindows()
            .filter((window) => this.companions.get(window.webContents.id)?.isReady);
    }

    /** The windows whose render hooks select the notification, the last focused first. */
    getRenderWindows(notification: ShownNotification) {
        return this.getCompanionWindows().filter((window) =>
            this.companions.get(window.webContents.id)?.renderFilters
                .some((filter) => matchesRenderFilter(notification, filter)));
    }

    /**
     * Calls the listener with the names that start or stop counting, at a report, a close, a reload
     * and at the end of its grace.
     *
     * @returns the function that removes the listener.
     */
    onHandlersChanged(listener: (changed: Set<string>) => void) {
        this.handlerListeners.add(listener);
        return () => {
            this.handlerListeners.delete(listener);
        };
    }

    /** Focuses the window of a press, and passes the press to its companion. */
    relay(press: Press) {
        if (!press.target) {
            const window = this.pickWindow();
            if (window) {
                this.windows.showAndFocusWindow(window);
            } else {
                this.openMainWindow();
            }
            return;
        }

        this.pressCount++;
        const pressId = `press-${this.pressCount}`;
        const pending: PendingPress = {
            message: { pressId, ...press.target, action: press.action ?? null },
            handler: press.handler,
            sentTo: null,
            isStarted: false,
            timer: setTimeout(() => this.expire(pressId), PRESS_TIMEOUT_MS)
        };
        this.presses.set(pressId, pending);
        this.dispatch(pending);
    }

    /** Records that the window of `webContentsId` started to run a press. */
    start(webContentsId: number, pressId: string) {
        const pending = this.presses.get(pressId);
        if (pending?.sentTo === webContentsId) {
            pending.isStarted = true;
        }
    }

    /** Ends a press that the window of `webContentsId` ran. */
    settle(webContentsId: number, pressId: string, outcome: ActionOutcome["outcome"]) {
        const pending = this.presses.get(pressId);
        if (pending?.sentTo !== webContentsId) {
            return;
        }

        clearTimeout(pending.timer);
        this.presses.delete(pressId);
        if (outcome === "failed") {
            getLog().info("System notifications: a press failed in its window.");
        }
    }

    /** Drops every press and every grace. */
    dispose() {
        for (const { timer } of this.presses.values()) {
            clearTimeout(timer);
        }
        this.presses.clear();
        for (const { graceTimer } of this.companions.values()) {
            clearTimeout(graceTimer);
        }
    }

    /** Sends a press to the window that it picks, or focuses a window to wait for its companion. */
    private dispatch(pending: PendingPress) {
        const window = this.pickWindow(pending.handler, pending.message.action !== null);
        if (!window) {
            this.openMainWindow();
            return;
        }

        this.windows.showAndFocusWindow(window);
        const { id } = window.webContents;
        if (this.companions.get(id)?.isReady) {
            pending.sentTo = id;
            window.webContents.send(PRESS_CHANNEL, pending.message);
        }
    }

    private dispatchWaiting() {
        for (const pending of this.presses.values()) {
            if (pending.sentTo === null) {
                this.dispatch(pending);
            }
        }
    }

    /**
     * The window of a press: the last focused one that has the handler, also during the grace of a
     * reload. Else, for a click, the last focused one whose companion listens. Else the last
     * focused one, where a button waits for its handler.
     */
    private pickWindow(handler?: string, isButton = false) {
        const windows = this.getWindows();
        const withHandler = handler === undefined ? undefined : windows.find((window) =>
            this.companions.get(window.webContents.id)?.handlers.has(handler));
        const ready = isButton ? undefined : windows.find((window) =>
            this.companions.get(window.webContents.id)?.isReady);
        return withHandler ?? ready ?? windows[0] ?? null;
    }

    /** The windows, the last focused first, then the main window and those of the companions. */
    private getWindows() {
        const companionWindows = [ ...this.companions.values() ].map(({ window }) => window);
        const windows = [ ...this.windows.getAllWindows() ].reverse();
        for (const window of [ this.windows.getMainWindow(), ...companionWindows ]) {
            if (window && !windows.includes(window)) {
                windows.push(window);
            }
        }
        return windows.filter((window) =>
            !window.isDestroyed() && !window.webContents.isDestroyed());
    }

    private openMainWindow() {
        if (this.isOpeningMainWindow) {
            return;
        }

        this.isOpeningMainWindow = true;
        void this.windows.createMainWindow()
            .catch(() => getLog().error("System notifications: no window opened for a press."))
            .finally(() => {
                this.isOpeningMainWindow = false;
            });
    }

    /** Forgets a companion when its page ends or loads again, and passes on its presses. */
    private watch(webContents: WebContents) {
        if (this.watched.has(webContents.id)) {
            return;
        }

        this.watched.add(webContents.id);
        const forget = () => this.forget(webContents.id);
        webContents.once("destroyed", () => {
            this.watched.delete(webContents.id);
            forget();
        });
        webContents.on("render-process-gone", forget);
        webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
            if (isMainFrame && !isSameDocument) {
                this.startGrace(webContents.id);
            }
        });
    }

    /** A page that loads again keeps its handler names for {@link RELOAD_GRACE_MS}. */
    private startGrace(webContentsId: number) {
        const companion = this.companions.get(webContentsId);
        if (!companion?.isReady) {
            return;
        }

        companion.isReady = false;
        companion.graceTimer = setTimeout(() => this.forget(webContentsId), RELOAD_GRACE_MS);
        this.release(webContentsId);
    }

    private forget(webContentsId: number) {
        this.changeHandlers(() => {
            clearTimeout(this.companions.get(webContentsId)?.graceTimer);
            this.companions.delete(webContentsId);
        });
        this.release(webContentsId);
    }

    /**
     * Passes on the presses that a window got and did not start. Drops those that it started,
     * because their handler can have saved changes already.
     */
    private release(webContentsId: number) {
        for (const [ pressId, pending ] of this.presses) {
            if (pending.sentTo !== webContentsId) {
                continue;
            }
            if (pending.isStarted) {
                clearTimeout(pending.timer);
                this.presses.delete(pressId);
                getLog().info("System notifications: a press ended with its window.");
            } else {
                pending.sentTo = null;
            }
        }
        this.dispatchWaiting();
    }

    /** Runs a change of the companions, and tells the listeners which handler names it changed. */
    private changeHandlers(change: () => void) {
        const before = this.getHandlerNames();
        change();
        const after = this.getHandlerNames();
        const changed = new Set([ ...before, ...after ]
            .filter((name) => before.has(name) !== after.has(name)));
        if (changed.size === 0) {
            return;
        }
        for (const listener of [ ...this.handlerListeners ]) {
            listener(changed);
        }
    }

    private getHandlerNames() {
        return new Set([ ...this.companions.values() ].flatMap(({ handlers }) => [ ...handlers ]));
    }

    private expire(pressId: string) {
        this.presses.delete(pressId);
        getLog().info("System notifications: a press ended without a window: timeout.");
    }

}

/**
 * Lets a press on a system notification through once. Windows passes a press of a button twice,
 * and a press on a toast of an ended process can come as a click and as a press of a button.
 */
export class PressGate {

    /** When a press of each native ID went through, on the clock of `performance.now()`. */
    private readonly pressedAt = new Map<string, number>();
    /** The clicks of activations that wait for a button of the same toast. */
    private readonly heldClicks = new Map<string, ReturnType<typeof setTimeout>>();

    /**
     * Runs the first press of a native ID, and drops the others within {@link REPEAT_MS}. A press
     * of a button takes the place of a click that waits.
     *
     * @param isHeld whether a click waits {@link CLICK_HOLD_MS} for a press of a button first.
     */
    accept(nativeId: string, isButton: boolean, run: () => void, isHeld = false) {
        const nowMs = performance.now();
        for (const [ id, atMs ] of this.pressedAt) {
            if (nowMs - atMs >= REPEAT_MS) {
                this.pressedAt.delete(id);
            }
        }
        if (this.pressedAt.has(nativeId) || (!isButton && this.heldClicks.has(nativeId))) {
            return;
        }

        clearTimeout(this.heldClicks.get(nativeId));
        this.heldClicks.delete(nativeId);
        if (isHeld) {
            this.heldClicks.set(nativeId, setTimeout(() => {
                this.heldClicks.delete(nativeId);
                this.accept(nativeId, isButton, run);
            }, CLICK_HOLD_MS));
            return;
        }
        this.pressedAt.set(nativeId, nowMs);
        run();
    }

    /** Drops the clicks that wait. */
    dispose() {
        for (const timer of this.heldClicks.values()) {
            clearTimeout(timer);
        }
        this.heldClicks.clear();
    }

}
