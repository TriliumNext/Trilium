/**
 * @module
 *
 * The summary alert (design 7.5, plan 3.10). The backend counts the reminders that wait and that
 * this instance announced neither by an alert nor by an earlier summary, since only the backend
 * knows which cards are held. A local record keeps what was announced, so that each generation is
 * announced once on an instance, across restarts. While a core channel of the backend shows an
 * alert or a summary, its generations are reserved in memory, and the record gets them once the
 * channel showed them.
 */

import type { WebSocketMessage } from "@triliumnext/commons";

import type { AlertSettlement } from "../notifications/core_channels.js";
import { resolveView } from "../notifications/model.js";
import { isForPrimaryAdmin, type RecipientId } from "../notifications/recipients.js";
import type NotificationService from "../notifications/service.js";
import { withClaims } from "../notifications/service.js";
import * as store from "../notifications/store.js";
import { randomString } from "../utils/index.js";

const SUMMARY_ID_LENGTH = 16;

export interface SummaryDependencies {
    notifications: Pick<NotificationService, "isHeld" | "offerAlert">;
    /** Whether the recipient turned the category of reminders off. */
    isCategoryOff(recipientId: RecipientId): boolean;
    readAnnounced(): Set<string>;
    writeAnnounced(notificationIds: Iterable<string>): void;
    /** Sends a message to the clients of a recipient. */
    sendToClients(message: WebSocketMessage, recipientId?: RecipientId): void;
    /** The connected clients of a recipient. */
    getClientCount(recipientId?: RecipientId): number;
}

type SummaryMessage = Extract<WebSocketMessage, { type: "reminder-summary" }>;

/** The record of the generations that this instance announced, and the summary that adds to it. */
export default class ReminderAnnouncements {

    private announced = new Set<string>();
    /** The generations whose display a core channel of the backend claimed, until it ends. */
    private readonly reserved = new Set<string>();

    constructor(private readonly deps: SummaryDependencies) {}

    /** Reads the record, as a start does. */
    load() {
        this.announced = this.deps.readAnnounced();
    }

    /** Whether a generation is recorded as announced, or reserved. */
    has(notificationId: string) {
        return this.announced.has(notificationId) || this.reserved.has(notificationId);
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

    /** Counts generations as announced while a core channel of the backend shows them. */
    reserve(notificationIds: string[]) {
        for (const notificationId of notificationIds) {
            this.reserved.add(notificationId);
        }
    }

    /** Records generations as announced. A generation stays reserved while its write fails. */
    commit(notificationIds: string[]) {
        this.add(notificationIds);
        this.free(notificationIds);
    }

    /** Ends the reservation of generations, so that the next summary counts them. */
    free(notificationIds: string[]) {
        for (const notificationId of notificationIds) {
            this.reserved.delete(notificationId);
        }
    }

    /**
     * Announces the generations that wait unannounced, in one summary for each recipient. While
     * the category is off for a recipient, nothing is offered to them, recorded or sent.
     *
     * @returns the number of generations that the summaries announced, 0 when it sent nothing.
     */
    announce(nowMs: number) {
        const byRecipient = new Map<RecipientId, string[]>();
        for (const { notificationId, userId } of this.findUnannounced(nowMs)) {
            byRecipient.set(userId, [ ...byRecipient.get(userId) ?? [], notificationId ]);
        }
        let announced = 0;
        for (const [ recipientId, notificationIds ] of byRecipient) {
            if (this.deps.isCategoryOff(recipientId)) {
                continue;
            }
            announced += this.announceTo(recipientId, notificationIds);
        }
        return announced;
    }

    /**
     * Offers the summary of generations to the core channels of the backend, when they work for
     * the recipient, then sends it to the clients of the recipient. A claim of `isShown` reserves
     * the generations until the claim ends. Without one, the summary is recorded and sent while a
     * client of the recipient is connected.
     */
    private announceTo(recipientId: RecipientId, notificationIds: string[]) {
        const message: SummaryMessage = {
            type: "reminder-summary",
            id: randomString(SUMMARY_ID_LENGTH),
            count: notificationIds.length
        };
        const claimed = isForPrimaryAdmin(recipientId)
            ? this.deps.notifications.offerAlert(message.id,
                () => ({ kind: "summary", category: "reminder", count: message.count }),
                (settlement) => this.onSettled(message, recipientId, notificationIds, settlement))
            : {};
        if (claimed.isShown) {
            this.reserve(notificationIds);
        } else if (this.deps.getClientCount(recipientId) > 0) {
            this.add(notificationIds);
        } else {
            return 0;
        }
        this.deps.sendToClients(withClaims(message, claimed), recipientId);
        return notificationIds.length;
    }

    /** Records the generations of a summary once shown, else sends it again and frees them. */
    private onSettled(
        message: SummaryMessage,
        recipientId: RecipientId,
        notificationIds: string[],
        settlement: AlertSettlement
    ) {
        if (settlement.outcome === "shown") {
            this.commit(notificationIds);
            return;
        }

        this.free(notificationIds);
        this.deps.sendToClients(
            { ...message, claimed: settlement.claimed, isReoffer: true }, recipientId);
    }

    /**
     * The generations of the category `reminder` that are current, pending and above `low`, held
     * by no gate and neither announced nor reserved yet, however old. A `low` card never alerts.
     */
    private findUnannounced(nowMs: number) {
        return resolveView(store.getStoredNotifications(), store.getViewContext(nowMs))
            .filter(({ row, state }) => row.category === "reminder"
                && row.attentionLevel !== "low" && state === "pending"
                && !this.has(row.notificationId)
                && !this.deps.notifications.isHeld(row))
            .map(({ row }) => row);
    }

}
