import { describe, expect, it } from "vitest";

import { formatReminderTag, parseReminderTag, type ReminderTag } from "./tags.js";

const CARD = { key: "k3Jd82LmQp0x", occurrence: "2026-12-14T09:00" };
const AT = Date.UTC(2026, 11, 13, 7, 20, 4, 512);
const UNTIL = Date.UTC(2026, 11, 13, 9, 20);
const LINE = Date.UTC(2026, 11, 13, 7);

describe("the tags of reminders", () => {
    it("writes each form and reads it back", () => {
        const tags: ReminderTag[] = [
            { form: "due", ...CARD },
            { form: "due", key: CARD.key, occurrence: "2026-12-14" },
            { form: "return", ...CARD, atMs: AT },
            { form: "back", ...CARD, atMs: null, lineMs: LINE },
            { form: "back", ...CARD, atMs: AT, lineMs: LINE },
            { form: "dismissed", ...CARD, atMs: AT },
            { form: "snoozed", ...CARD, untilMs: UNTIL, atMs: AT },
            { form: "withdrawn", ...CARD, atMs: null, lineMs: LINE, mark: null },
            { form: "withdrawn", ...CARD, atMs: null, lineMs: LINE, mark: "seen" },
            { form: "withdrawn", ...CARD, atMs: AT, lineMs: LINE, mark: null },
            { form: "withdrawn", ...CARD, atMs: AT, lineMs: LINE, mark: "read" }
        ];
        for (const tag of tags) {
            expect(parseReminderTag(formatReminderTag(tag)), formatReminderTag(tag)).toEqual(tag);
        }
    });

    it("writes the forms of the design, the longest in 79 characters", () => {
        const card = "trilium:reminders:k3Jd82LmQp0x:20261214T0900";
        const [ at, until, line ] = [ AT, UNTIL, LINE ]
            .map((time) => time.toString(36).padStart(9, "0"));
        expect(formatReminderTag({ form: "due", ...CARD })).toBe(card);
        expect(formatReminderTag({ form: "back", ...CARD, atMs: null, lineMs: LINE }))
            .toBe(`${card}:back:${line}`);
        expect(formatReminderTag({ form: "snoozed", ...CARD, untilMs: UNTIL, atMs: AT }))
            .toBe(`${card}:snoozed:${until}:${at}`);

        const longest = formatReminderTag(
            { form: "withdrawn", ...CARD, atMs: AT, lineMs: LINE, mark: "read" });
        expect(longest).toBe(`${card}:${at}:withdrawn:${line}:read`);
        expect(longest).toHaveLength(79);
    });

    it("reads a text of another form as no tag", () => {
        const card = "trilium:reminders:k3Jd82LmQp0x:20261214T0900";
        for (const text of [
            "trilium:notifications:k3Jd82LmQp0x:20261214T0900",
            "trilium:reminders:k3Jd82LmQp0x",
            "trilium:reminders:short:20261214T0900",
            "trilium:reminders:k3Jd82LmQp0x:20260230",
            "trilium:reminders:k3Jd82LmQp0x:20261214T2500",
            "trilium:reminders:k3Jd82LmQp0x:2026-12-14",
            `${card}:dismiss`,
            `${card}:dismissed:TOOSHORT`,
            `${card}:withdrawn:0mxlhun40:gone`,
            `${card}:snoozed:0mxlhun40`,
            `${card}:unknown:0mxlhun40`,
            `${card}:0mxlhun40:0mxlhun40:back:0mxlhun40`
        ]) {
            expect(parseReminderTag(text), text).toBeNull();
        }
    });
});
