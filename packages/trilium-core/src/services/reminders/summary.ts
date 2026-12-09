/**
 * @module
 *
 * The summary alert (design 7.5, plan 3.10). The backend counts the reminders that wait and that
 * this instance announced neither by an alert nor by an earlier summary, since only the backend
 * knows which cards are held. A local record keeps what was announced, so that each generation is
 * announced once on an instance, across restarts.
 */

import type { WebSocketMessage } from "@triliumnext/commons";

import type BNotification from "../../becca/entities/bnotification.js";
import { resolveView } from "../notifications/model.js";
import * as store from "../notifications/store.js";
import { randomString } from "../utils/index.js";

const SUMMARY_ID_LENGTH = 16;

export interface SummaryDependencies {
    notifications: { isHeld(notification: BNotification): boolean };
    /** Whether the user turned the category of reminders off. */
    isCategoryOff(): boolean;
    readAnnounced(): Set<string>;
    writeAnnounced(notificationIds: Iterable<string>): void;
    /** Sends a message to every client of this backend. */
    sendToClients(message: WebSocketMessage): void;
}

/** The record of the generations that this instance announced, and the summary that adds to it. */
export default class ReminderAnnouncements {

    private announced = new Set<string>();

    constructor(private readonly deps: SummaryDependencies) {}

    /** Reads the record, as a start does. */
    load() {
        this.announced = this.deps.readAnnounced();
    }

    has(notificationId: string) {
        return this.announced.has(notificationId);
    }

    /**
     * Records generations as announced, and cuts the record to the stored generations. A write
     * that fails changes nothing, so the generations are announced again later.
     */
    add(notificationIds: string[]) {
        const announced = new Set([ ...this.announced, ...notificationIds ]);
        for (const notificationId of announced) {
            if (!store.getNotification(notificationId)) {
                announced.delete(notificationId);
            }
        }
        this.deps.writeAnnounced(announced);
        this.announced = announced;
    }

    /**
     * Records the generations that wait unannounced and sends their count to every client. While
     * the category is off, it records and sends nothing.
     *
     * @returns the number of generations that the summary announced, 0 when it sent nothing.
     */
    announce(nowMs: number) {
        if (this.deps.isCategoryOff()) {
            return 0;
        }
        const notificationIds = this.findUnannounced(nowMs);
        if (notificationIds.length === 0) {
            return 0;
        }
        this.add(notificationIds);
        this.deps.sendToClients({
            type: "reminder-summary",
            id: randomString(SUMMARY_ID_LENGTH),
            count: notificationIds.length
        });
        return notificationIds.length;
    }

    /**
     * The generations of the category `reminder` that are current, pending and above `low`, held
     * by no gate and not announced yet, however old. A `low` card never alerts.
     */
    private findUnannounced(nowMs: number) {
        return resolveView(store.getStoredNotifications(), store.getViewContext(nowMs))
            .filter(({ row, state }) => row.category === "reminder"
                && row.attentionLevel !== "low" && state === "pending"
                && !this.announced.has(row.notificationId)
                && !this.deps.notifications.isHeld(row))
            .map(({ row }) => row.notificationId);
    }

}
