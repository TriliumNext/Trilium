import type { NotificationRow } from "@triliumnext/commons";
import { t } from "i18next";
import { describe, expect, it } from "vitest";

import BNotification from "../../../becca/entities/bnotification.js";
import { buildNote } from "../../../test/becca_easy_mocking.js";
import { formatUtcDateTime, getNotificationId, type ViewContext } from "../model.js";
import { getViewContext } from "../store.js";
import { buildPayload } from "./payload.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const AT = formatUtcDateTime(NOW);

describe("the payload of an attempt", () => {
    it("takes the title of the plain note of a notification without one, never a sensitive one",
        () => {
            buildNote({ id: "specPlain", title: "Groceries" });
            buildNote({ id: "specSecret", title: "Diary" }).isProtected = true;
            const context = getViewContext(NOW);
            // No note is sensitive in this context, so only `getNoteTitle()` checks the note.
            const lenient: ViewContext = { ...context, isNoteSensitive: () => false };
            const fallback = t("notifications.payload-title-general");

            expect(buildPayload(makeNotification({ noteId: "specPlain" }), "k", context, false))
                .toEqual({
                    payload: {
                        key: "k", title: "Groceries", category: "general",
                        attentionLevel: "high", raisedAt: AT, noteId: "specPlain"
                    },
                    isSensitive: false
                });
            expect([
                buildPayload(makeNotification({ noteId: "specPlain" }), "k", context, true),
                buildPayload(makeNotification({ isSensitive: true }), "k", context, false),
                buildPayload(makeNotification({ noteId: "specMissing" }), "k", lenient, false),
                buildPayload(makeNotification({ noteId: "specSecret" }), "k", lenient, false)
            ].map(({ payload }) => payload.title))
                .toEqual([ fallback, fallback, fallback, fallback ]);
        });
});

/** A notification row without a title; `fields` replace the defaults. */
function makeNotification(fields: Partial<NotificationRow>) {
    return new BNotification({
        notificationId: getNotificationId("spec", NOW), id: "spec", raisedAt: AT, tag: null,
        noteId: null, category: "general", type: "standard", attentionLevel: "high",
        isSensitive: false, producer: "trilium:spec", content: JSON.stringify({ v: 1 }),
        userId: null, utcDateCreated: AT, utcDateModified: AT, ...fields
    });
}
