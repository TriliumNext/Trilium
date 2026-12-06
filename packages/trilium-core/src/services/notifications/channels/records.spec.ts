import { beforeEach, describe, expect, it } from "vitest";

import becca from "../../../becca/becca.js";
import BNotificationChannelRecord from "../../../becca/entities/bnotification_channel_record.js";
import * as cls from "../../context.js";
import { getSql } from "../../sql/index.js";
import {
    type ActivationRecord,
    formatUtcDateTime,
    getActivationRecordId,
    getRevocationRecordId,
    NotificationError
} from "../model.js";
import {
    getActivatedChannelIds,
    getRecords,
    isRevoked,
    writeActivation,
    writeDefinition,
    writeRevocation
} from "./records.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const AT = formatUtcDateTime(NOW);

beforeEach(() => {
    cls.init(() => getSql().transactional(() => {
        getSql().execute("DELETE FROM notification_channel_records");
        getSql().execute("DELETE FROM entity_changes WHERE entityName = ?",
            [ "notification_channel_records" ]);
    }));
    becca.notificationChannelRecords = {};
});

describe("the records of channels", () => {
    it("lists the channels with an activation record whose content passes its check", () => {
        cls.init(() => {
            writeActivation("specEnabled", activation("a1"), NOW);
            writeActivation("specDisabled", activation(null), NOW);
            writeDefinition("specDefined", {
                v: 1, type: "spechook", title: "Pager", config: {}
            }, NOW);
        });
        // The loader puts every row into Becca, also one whose content fails its check.
        new BNotificationChannelRecord({
            recordId: getActivationRecordId("specNewer"), channelId: "specNewer",
            kind: "activation", content: "{\"v\":2}", utcDateCreated: AT, utcDateModified: AT
        });

        expect(getActivatedChannelIds().sort()).toEqual([ "specDisabled", "specEnabled" ]);
        expect(getRecords("activation", "specNewer")).toEqual([]);
    });

    it("writes the revocation of an activation once", () => {
        cls.init(() => {
            writeRevocation("specEnabled", "a1", NOW);
            writeRevocation("specEnabled", "a1", NOW + 60 * 1000);
        });
        expect(isRevoked("a1")).toBe(true);
        expect(getRecords("revocation")).toEqual([ {
            recordId: getRevocationRecordId("a1"),
            channelId: "specEnabled",
            content: { v: 1, activationId: "a1", revokedAt: AT },
            utcDateModified: AT
        } ]);
    });

    it("refuses a record that fails its checks, and stores nothing", () => {
        const codes = cls.init(() => [
            codeOf(() => writeDefinition("specDefined", {
                v: 1, type: "spec hook", title: "Pager", config: {}
            })),
            codeOf(() => writeDefinition("spec defined", {
                v: 1, type: "spechook", title: "Pager", config: {}
            }))
        ]);
        expect(codes).toEqual([ "invalid-content", "invalid-row" ]);
        expect(getRecords("channel")).toEqual([]);
        expect(getSql().getValue("SELECT COUNT(*) FROM notification_channel_records")).toBe(0);
    });
});

function activation(activationId: string | null): ActivationRecord {
    return {
        v: 1, activationId, sequence: 1, revision: null,
        settings: { graceTime: 60, protectedNotes: "none" }
    };
}

function codeOf(run: () => unknown) {
    try {
        run();
        return null;
    } catch (e) {
        return e instanceof NotificationError ? e.code : `thrown: ${e}`;
    }
}
