import { beforeEach, describe, expect, it } from "vitest";

import * as cls from "../../context.js";
import { getSql } from "../../sql/index.js";
import { getNotificationId } from "../model.js";
import {
    addProfile,
    finishDelivery,
    getDelivery,
    insertDelivery,
    markAnnounced,
    purgeFinished,
    setNextAnnouncement
} from "./ledger.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

beforeEach(() => {
    cls.init(() => getSql().execute("DELETE FROM notification_deliveries"));
});

describe("the ledger of deliveries", () => {
    it("announces a delivery again at the time given, or never", () => {
        cls.init(() => {
            insert("k1");
            markAnnounced("k1", NOW + MINUTE);
            expect(getDelivery("k1"))
                .toMatchObject({ status: "announced", attempts: 1, nextAttemptAtMs: NOW + MINUTE });

            setNextAnnouncement("k1", null);
            expect(getDelivery("k1")?.nextAttemptAtMs).toBeNull();
            setNextAnnouncement("k1", NOW + 2 * MINUTE);
            expect(getDelivery("k1")?.nextAttemptAtMs).toBe(NOW + 2 * MINUTE);

            markAnnounced("k1", null);
            expect(getDelivery("k1")).toMatchObject({ attempts: 2, nextAttemptAtMs: null });
        });
    });

    it("adds a profile to a delivery once, and none to a missing delivery", () => {
        cls.init(() => {
            insert("k1");
            addProfile("k1", "p1");
            addProfile("k1", "p1");
            addProfile("k1", "p2");
            addProfile("missing", "p1");
            expect(getDelivery("k1")?.profiles).toEqual([ "p1", "p2" ]);
            expect(getDelivery("missing")).toBeNull();
        });
    });

    it("reads profiles that fail their check as none, and a due time that fails as 0", () => {
        cls.init(() => {
            insert("k1");
            const cases: [ string, string[] ][] = [
                [ "[", [] ], [ "{\"p1\":true}", [] ], [ "[\"p1\",2,null]", [ "p1" ] ]
            ];
            for (const [ profiles, expected ] of cases) {
                getSql().execute("UPDATE notification_deliveries SET profiles = ?, dueAt = ?",
                    [ profiles, "soon" ]);
                expect(getDelivery("k1"), profiles)
                    .toMatchObject({ profiles: expected, dueAtMs: 0 });
            }
        });
    });

    it("purges the ended deliveries whose generation is 48 hours old", () => {
        cls.init(() => {
            const old = getNotificationId("old", NOW - 48 * HOUR);
            insert("oldSent", old);
            insert("oldWaiting", old);
            insert("recentFailed", getNotificationId("recent", NOW - 47 * HOUR));
            finishDelivery("oldSent", "sent", null, NOW);
            finishDelivery("recentFailed", "failed", "network", NOW);

            purgeFinished(NOW);
            expect(getSql().getColumn(
                "SELECT deliveryKey FROM notification_deliveries ORDER BY deliveryKey"))
                .toEqual([ "oldWaiting", "recentFailed" ]);
        });
    });
});

function insert(deliveryKey: string, notificationId = getNotificationId("spec", NOW)) {
    insertDelivery({
        deliveryKey, notificationId, channelId: "specChannel", activationId: "a1",
        revision: "r1", configurationId: null, graceTime: 60, dueAtMs: NOW
    }, NOW);
}
