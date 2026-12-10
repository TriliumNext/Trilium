import { beforeEach, describe, expect, it } from "vitest";

import becca from "../../../becca/becca.js";
import BNotificationChannelRecord from "../../../becca/entities/bnotification_channel_record.js";
import { buildNote } from "../../../test/becca_easy_mocking.js";
import { formatUtcDateTime } from "../model.js";
import {
    getBuiltInRevision,
    getChannel,
    getChannelState,
    getCurrentRevision
} from "./catalog.js";
import { clearChannelTypes, createUnavailableType, registerChannelType } from "./registry.js";

const BACKEND = "application/javascript;env=backend";
const AT = formatUtcDateTime(Date.UTC(2026, 10, 27, 12, 0, 0, 0));

beforeEach(() => {
    becca.reset();
    clearChannelTypes();
});

describe("the channels of the database", () => {
    it("gives a built-in channel the icon of its type, or a default where the type is lacking",
        () => {
            registerChannelType(createUnavailableType("specpager", "Pager", "bx bx-pager"));
            define("specKnown", "specpager");
            define("specGone", "specgone");
            expect(getChannel("specKnown")).toMatchObject({ icon: "bx bx-pager" });
            expect(getChannel("specGone")).toMatchObject({
                kind: "built-in", runsOn: "backend", title: "Pager", icon: "bx bx-broadcast",
                type: null
            });
        });

    it("has no revision for a script whose bundle reads a protected note, or no definition",
        () => {
            buildNote({
                id: "channel", title: "Pager", type: "code", mime: BACKEND, content: "return 1;",
                "#notificationChannel": "",
                children: [ { id: "helper", title: "helper", type: "code", mime: BACKEND,
                    content: "module.exports = 1;" } ]
            });
            const channel = getChannel("channel");
            if (!channel) {
                throw new Error("No channel.");
            }
            const { revision } = getCurrentRevision(channel);
            expect(revision).toEqual(expect.any(String));

            becca.getNoteOrThrow("helper").isProtected = true;
            const current = getCurrentRevision(channel);
            expect(current).toEqual({ revision: null, collected: undefined });
            expect(getChannelState({
                v: 1, activationId: "a1", sequence: 1, revision,
                settings: { graceTime: 60, protectedNotes: "none" }
            }, current)).toBe("changed");

            define("specKnown", "specpager");
            const builtIn = getChannel("specKnown");
            if (!builtIn?.definition) {
                throw new Error("No channel.");
            }
            expect(getCurrentRevision(builtIn))
                .toEqual({ revision: getBuiltInRevision(builtIn.definition) });
            expect(getCurrentRevision({ ...builtIn, definition: undefined }))
                .toEqual({ revision: null });
        });
});

/** Puts a `channel` record into Becca, as the loader does. */
function define(channelId: string, type: string) {
    new BNotificationChannelRecord({
        recordId: channelId, channelId, kind: "channel",
        content: JSON.stringify({ v: 1, type, title: "Pager", config: {} }),
        utcDateCreated: AT, utcDateModified: AT
    });
}
