/**
 * @module
 *
 * What the render hooks of the windows make of a system notification. The hooks run in a window,
 * so the main process sends the base of a notification to a window whose hooks select it, checks
 * the patch that the window answers with, and applies it. Without a valid answer in time, the base
 * shows. No window is asked about a sensitive notification.
 */
import type {
    NotificationRenderRequest, NotificationRendition, TriliumNotification
} from "@triliumnext/commons";
import {
    applyRenderPatch
} from "@triliumnext/commons/src/lib/notification_render_hooks.js";
import { getLog } from "@triliumnext/core";
import { getNotificationErrorCode } from "@triliumnext/core/src/services/notifications/model.js";
import type { BrowserWindow } from "electron";

import { isSensitive, type PresentedNote } from "./presentation.js";
import { type WindowAnswer, WindowRequests } from "./window_requests.js";

/** A window has this long to answer a request for a rendition. */
export const RENDITION_WAIT_MS = 400;
export const RENDER_REQUEST_CHANNEL = "notification-render-request";

/** What the renditions need of the relay of presses. */
export interface RenderWindows {
    /** The windows whose render hooks select the notification, the last focused first. */
    getRenderWindows(notification: TriliumNotification): BrowserWindow[];
}

/** What a window made of a notification, and what the window was asked about. */
export interface WindowRendition {
    notificationId: string;
    revision: string;
    base: NotificationRendition;
    /** The base itself when no hook changed it, or without a valid answer in time. */
    rendition: NotificationRendition;
}

export class NotificationRenditions {

    private readonly requests = new WindowRequests<NotificationRenderRequest>(
        RENDER_REQUEST_CHANNEL, RENDITION_WAIT_MS);

    constructor(private readonly windows: RenderWindows) {}

    /** Whether a window has a render hook for the notification, which is not sensitive. */
    isWanted(notification: TriliumNotification, note: PresentedNote | null) {
        return !isSensitive(notification, note)
            && this.windows.getRenderWindows(notification).length > 0;
    }

    /**
     * Asks a window what its hooks make of the base of a notification. Resolves after
     * {@link RENDITION_WAIT_MS} at most, and never rejects.
     */
    async load(
        notification: TriliumNotification,
        base: NotificationRendition
    ): Promise<WindowRendition> {
        const { notificationId, id, raisedAt, revision } = notification;
        let rendition = base;
        try {
            const windows = this.windows.getRenderWindows(notification);
            rendition = readAnswer(
                await this.requests.ask(windows, { id, raisedAt, revision, base }), base);
        } catch (e) {
            getLog().error("System notifications: the step rendition failed: "
                + `${getNotificationErrorCode(e)}.`);
        }
        return { notificationId, revision, base, rendition };
    }

    /** Takes the answer to a request, from the window that was asked only. */
    receive(webContentsId: number, requestId: unknown, patch: unknown) {
        this.requests.receive(webContentsId, requestId, patch);
    }

    /** Ends the requests that wait, as if no hook changed the base. */
    dispose() {
        this.requests.dispose();
    }

}

/** The rendition of an answer, or the base for one that is missing, `null` or refused. */
function readAnswer(answer: WindowAnswer, base: NotificationRendition) {
    if (answer?.value === null) {
        return base;
    }
    const rendition = answer && applyRenderPatch(base, base, answer.value);
    if (!rendition) {
        getLog().info("System notifications: no rendition of a notification: "
            + `${answer ? "invalid" : "no-answer"}.`);
    }
    return rendition ?? base;
}
