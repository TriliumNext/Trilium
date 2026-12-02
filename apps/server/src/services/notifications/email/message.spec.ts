import type { NotificationChannelPayload } from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import {
    buildMail,
    formatMailDate,
    getMessageIdLocalPart,
    type MailSettings,
    toHeaderText
} from "./message.js";

const KEY_A = Buffer.alloc(32, 1).toString("base64");
const KEY_B = Buffer.alloc(32, 2).toString("base64");
const SETTINGS: MailSettings = {
    fromAddress: "trilium@example.com",
    fromName: "Trilium",
    to: "me@example.org",
    subjectLine: "Trilium Notes",
    messageIdDomain: "example.com",
    messageIdKey: KEY_A
};
const BODIES = {
    withDescription: "New:\n\nTitle: {{title}}\nDescription: {{description}}\nDate: {{date}}",
    withoutDescription: "New:\n\nTitle: {{title}}\nDate: {{date}}"
};
const DATE = new Date(Date.UTC(2026, 10, 28, 14, 6));
const CONTEXT = { bodies: BODIES, date: DATE, offsetMinutes: 60 };

describe("the mail of a notification", () => {
    it("fills the body with the description, and leaves its line out without one", () => {
        const withDescription = buildMail(SETTINGS, payload({ description: "First\nSecond" }),
            CONTEXT);
        expect(withDescription).toEqual({
            fromAddress: "trilium@example.com",
            fromName: "Trilium",
            to: "me@example.org",
            subject: "Trilium Notes - Disk almost full",
            text: "New:\n\nTitle: Disk almost full\nDescription: First\nSecond\n"
                + "Date: 2026-11-28 15:05 (UTC+01:00)",
            messageId: `<${getMessageIdLocalPart("delivery-key", KEY_A)}@example.com>`,
            date: DATE
        });

        expect(buildMail({ ...SETTINGS, fromName: undefined }, payload(), CONTEXT)).toMatchObject({
            fromName: "",
            text: "New:\n\nTitle: Disk almost full\nDate: 2026-11-28 15:05 (UTC+01:00)"
        });
    });

    it("fills the body in one pass, so a title is never searched for placeholders", () => {
        const mail = buildMail(SETTINGS, payload({
            title: "{{date}} and $t(notifications.channel-type-email)",
            description: "{{title}}"
        }), CONTEXT);
        expect(mail.text).toBe("New:\n\nTitle: {{date}} and $t(notifications.channel-type-email)"
            + "\nDescription: {{title}}\nDate: 2026-11-28 15:05 (UTC+01:00)");
    });

    it("cuts a title after 200 characters in the subject, and keeps it whole in the body", () => {
        const title = `${"x".repeat(299)}\u{1F600}`;
        const mail = buildMail(SETTINGS, payload({ title }), CONTEXT);
        expect(mail.subject).toBe(`Trilium Notes - ${"x".repeat(200)}`);
        expect(mail.text).toContain(`Title: ${title}\n`);
        // A cut never splits a character outside the basic plane.
        const astral = buildMail(SETTINGS, payload({ title: "\u{1F600}".repeat(201) }), CONTEXT);
        expect([ ...astral.subject.slice("Trilium Notes - ".length) ]).toHaveLength(200);
    });

    it("keeps the text of other scripts as it is", () => {
        const mail = buildMail(SETTINGS, payload({
            title: "Новая заметка 日本語 ملاحظة", description: "Ελληνικά"
        }), CONTEXT);
        expect(mail.subject).toBe("Trilium Notes - Новая заметка 日本語 ملاحظة");
        expect(mail.text).toContain("Description: Ελληνικά\n");
    });

    it("turns control characters into spaces and drops what reorders a header line", () => {
        expect(toHeaderText("a\tb\r\nc\x00d\x7fe\x85f")).toBe("a b  c d e f");
        expect(toHeaderText("pay\u{202E}lpd.exe\u{202A}\u{202B}\u{202C}\u{202D}x"))
            .toBe("paylpd.exex");
        expect(toHeaderText("a\u{2066}b\u{2067}c\u{2068}d\u{2069}e\u{2028}f\u{2029}g"))
            .toBe("abcdefg");

        const mail = buildMail({ ...SETTINGS, fromName: "Bad\u{202E}Name\r\nBcc: x@y" },
            payload({ title: "Line\u{2028}break\u{2066}" }), CONTEXT);
        expect(mail.fromName).toBe("BadName  Bcc: x@y");
        expect(mail.subject).toBe("Trilium Notes - Linebreak");
    });

    it("dates the notification in the local time of the instance, with its offset", () => {
        const raisedAt = "2026-11-28 14:05:30.000Z";
        expect(formatMailDate(raisedAt, 0)).toBe("2026-11-28 14:05 (UTC+00:00)");
        expect(formatMailDate(raisedAt, 60)).toBe("2026-11-28 15:05 (UTC+01:00)");
        expect(formatMailDate(raisedAt, 345)).toBe("2026-11-28 19:50 (UTC+05:45)");
        expect(formatMailDate(raisedAt, -300)).toBe("2026-11-28 09:05 (UTC-05:00)");
        expect(formatMailDate("2026-11-28 23:30:00.000Z", 120)).toBe(
            "2026-11-29 01:30 (UTC+02:00)");
    });

    it("gives every attempt of a delivery the same Message-ID, and another key another", () => {
        const first = buildMail(SETTINGS, payload(), CONTEXT).messageId;
        const retry = buildMail({ ...SETTINGS, fromAddress: "new@other.example" }, payload(),
            CONTEXT).messageId;
        const otherKey = buildMail({ ...SETTINGS, messageIdKey: KEY_B }, payload(), CONTEXT)
            .messageId;
        const test = buildMail(SETTINGS, payload({ key: "test-abcdefghijklmnop" }), CONTEXT)
            .messageId;

        expect(retry).toBe(first);
        expect(otherKey).not.toBe(first);
        expect(test).not.toBe(first);
        expect(first).toMatch(/^<[A-Za-z0-9_-]{43}@example\.com>$/);
    });
});

function payload(fields: Partial<NotificationChannelPayload> = {}): NotificationChannelPayload {
    return {
        key: "delivery-key",
        title: "Disk almost full",
        category: "general",
        attentionLevel: "high",
        raisedAt: "2026-11-28 14:05:00.000Z",
        ...fields
    };
}
