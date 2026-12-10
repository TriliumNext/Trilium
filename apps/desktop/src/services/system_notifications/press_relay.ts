/**
 * @module
 *
 * Passes a press on a system notification to one window, which runs it as a press on the card in
 * the panel. The press goes to the window that had the focus last among those whose companion
 * listens, and a window that has the notification's handler comes first.
 */
import type { ActionOutcome, RelayedPress } from "@triliumnext/commons";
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
}

/** A window has this long to report the outcome of a press, from the press on. */
export const PRESS_TIMEOUT_MS = 30_000;
export const PRESS_CHANNEL = "notification-press";

/** The window of a companion that listens, and the names of its handlers. */
interface Companion {
    window: BrowserWindow;
    handlers: Set<string>;
}

interface PendingPress {
    message: RelayedPress;
    handler?: string;
    /** The `webContents` that runs the press, or `null` while it waits for a companion. */
    sentTo: number | null;
    timer: ReturnType<typeof setTimeout>;
}

export class PressRelay {

    /** The companions that listen, by the `id` of their `webContents`. */
    private readonly companions = new Map<number, Companion>();
    /** The `webContents` whose end the relay watches. */
    private readonly watched = new Set<number>();
    private readonly presses = new Map<string, PendingPress>();
    private pressCount = 0;
    private isOpeningMainWindow = false;

    constructor(private readonly windows: RelayWindows) {}

    /** Records the handlers of a window. Its first report says that its companion listens. */
    report(webContents: WebContents, window: BrowserWindow, handlers: string[]) {
        this.watch(webContents);
        this.companions.set(webContents.id, { window, handlers: new Set(handlers) });
        this.dispatchWaiting();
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
            message: { pressId, ...press.target, action: null },
            handler: press.handler,
            sentTo: null,
            timer: setTimeout(() => this.expire(pressId), PRESS_TIMEOUT_MS)
        };
        this.presses.set(pressId, pending);
        this.dispatch(pending);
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

    /** Drops every press. */
    dispose() {
        for (const { timer } of this.presses.values()) {
            clearTimeout(timer);
        }
        this.presses.clear();
    }

    /** Sends a press to the window that it picks, or focuses a window to wait for its companion. */
    private dispatch(pending: PendingPress) {
        const window = this.pickWindow(pending.handler);
        if (!window) {
            this.openMainWindow();
            return;
        }

        this.windows.showAndFocusWindow(window);
        const { id } = window.webContents;
        if (this.companions.has(id)) {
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
     * The window of a press: the last focused one with a companion that has the handler, else the
     * last focused one with a companion, else the last focused one.
     */
    private pickWindow(handler?: string) {
        const windows = this.getWindows();
        const ready = windows.filter((window) => this.companions.has(window.webContents.id));
        const withHandler = handler === undefined ? undefined : ready.find((window) =>
            this.companions.get(window.webContents.id)?.handlers.has(handler));
        return withHandler ?? ready[0] ?? windows[0] ?? null;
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
                forget();
            }
        });
    }

    private forget(webContentsId: number) {
        this.companions.delete(webContentsId);
        for (const pending of this.presses.values()) {
            if (pending.sentTo === webContentsId) {
                pending.sentTo = null;
            }
        }
        this.dispatchWaiting();
    }

    private expire(pressId: string) {
        this.presses.delete(pressId);
        getLog().info("System notifications: a press ended without a window: timeout.");
    }

}
