/**
 * @module
 *
 * A request of the main process that one window answers over IPC, such as the picture of an icon.
 * Only the window that was asked can answer, once, and only for a limited time.
 */
import type { BrowserWindow } from "electron";

/** The value that a window answered with, or `null` when no answer came in time. */
export type WindowAnswer = { value: unknown } | null;

interface PendingRequest {
    webContentsId: number;
    resolve: (answer: WindowAnswer) => void;
    timer: ReturnType<typeof setTimeout>;
}

/** The requests of one kind. */
export class WindowRequests<Request extends { requestId: string }> {

    /** The requests that wait, by their ID. */
    private readonly pending = new Map<string, PendingRequest>();
    private count = 0;

    constructor(
        /** The IPC channel that the requests go out on. */
        private readonly channel: string,
        private readonly waitMs: number
    ) {}

    /**
     * Asks one of the windows: the first one on screen, since a hidden window can leave the request
     * unanswered, else the first one. Without a window, the answer is `{ value: null }`.
     */
    ask(windows: BrowserWindow[], request: Omit<Request, "requestId">): Promise<WindowAnswer> {
        const window = windows.find((shown) => shown.isVisible() && !shown.isMinimized())
            ?? windows.at(0);
        if (!window) {
            return Promise.resolve({ value: null });
        }

        const { webContents } = window;
        this.count++;
        const requestId = `${this.channel}-${this.count}`;
        return new Promise((resolve) => {
            this.pending.set(requestId, {
                webContentsId: webContents.id,
                resolve,
                timer: setTimeout(() => this.settle(requestId, null), this.waitMs)
            });
            webContents.send(this.channel, { requestId, ...request });
        });
    }

    /** Takes the answer to a request, from the window that was asked only. */
    receive(webContentsId: number, requestId: unknown, value: unknown) {
        if (typeof requestId === "string"
            && this.pending.get(requestId)?.webContentsId === webContentsId) {
            this.settle(requestId, { value });
        }
    }

    /** Ends the requests that wait, as if their window answered `null`. */
    dispose() {
        for (const requestId of [ ...this.pending.keys() ]) {
            this.settle(requestId, { value: null });
        }
    }

    private settle(requestId: string, answer: WindowAnswer) {
        const pending = this.pending.get(requestId);
        clearTimeout(pending?.timer);
        this.pending.delete(requestId);
        pending?.resolve(answer);
    }

}
