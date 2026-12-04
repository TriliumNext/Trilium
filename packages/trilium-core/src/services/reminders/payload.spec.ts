import { REMINDER_HANDLER } from "@triliumnext/commons";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { describe, expect, it } from "vitest";

import { formatUtcDateTime } from "../notifications/model.js";
import {
    buildCapNotice,
    buildEntry,
    buildFaultNotice,
    buildLiveCard,
    CAP_NOTICE_ID,
    cleanLine,
    cleanText,
    describeAnswer,
    describeWithdrawal,
    getFaultNoticeId,
    type LiveCard
} from "./payload.js";
import { parseReminderTag } from "./tags.js";

const KEY = "k3Jd82LmQp0x";
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const START = parseLocalDateTime("2026-12-16T09:00") ?? 0;
const DAY = parseLocalDateTime("2026-12-16") ?? 0;
const SETTINGS = { locale: "en-GB", zone: "Europe/Bucharest" };
const CARD: LiveCard = {
    id: "trilium:reminders:abcdefghij0123456789",
    raisedAtMs: DUE,
    tag: { form: "due", key: KEY, occurrence: "2026-12-16T09:00" },
    noteId: "note1",
    noteTitle: "John Smith",
    description: null,
    group: null,
    occurrence: START,
    durationMinutes: null,
    isAllDay: false
};

describe("the live card", () => {
    it("is persistent and high, with both buttons, and no title without a group", () => {
        const input = buildLiveCard(CARD, SETTINGS);
        expect(input).toMatchObject({
            id: CARD.id,
            raisedAt: formatUtcDateTime(DUE),
            noteId: "note1",
            category: "reminder",
            type: "persistent",
            attentionLevel: "high",
            handler: REMINDER_HANDLER
        });
        expect(parseReminderTag(input.tag ?? "")).toEqual(CARD.tag);
        expect(input.actions?.map(({ id }) => id)).toEqual([ "snooze", "dismiss" ]);
        expect(input.title).toBeUndefined();
        expect(input.description).toContain(format("en-GB", START, true));
    });

    it("writes the group and the title on one line, and the description cleaned and cut", () => {
        const input = buildLiveCard({
            ...CARD,
            group: "  Birth\tday\n ",
            noteTitle: "John\r\nSmith",
            description: ` Line one\r\nLine\u{7}two\rthree ${"x".repeat(600)}`
        }, SETTINGS);

        expect(input.title).toContain("Birth day");
        expect(input.title).toContain("John  Smith");
        expect(input.description).toMatch(/^Line one\nLine two\nthree x+$/u);
        expect(input.description).toHaveLength(500);
    });

    it("says when the occurrence is, with its end, in the locale of the options", () => {
        const withEnd = buildLiveCard({ ...CARD, durationMinutes: 90 }, SETTINGS);
        expect(withEnd.description).toContain(format("en-GB", START + 90, true));

        const day = { ...CARD, occurrence: DAY, isAllDay: true, durationMinutes: 24 * 60 };
        const oneDay = buildLiveCard(day, { ...SETTINGS, locale: "not a locale" });
        expect(oneDay.description).toContain(format("en", DAY, false));
        expect(oneDay.description).not.toContain(format("en", DAY + 24 * 60, false));
        const threeDays = buildLiveCard({ ...day, durationMinutes: 3 * 24 * 60 }, SETTINGS);
        expect(threeDays.description).toContain(format("en-GB", DAY + 2 * 24 * 60, false));
    });
});

describe("the entries and the notices", () => {
    it("put a demoted or withdrawn entry in a card's place, standard, low and without buttons",
        () => {
        const stored = { id: CARD.id, noteId: "note1",
            content: JSON.stringify({ v: 1, title: "Birthday: John Smith" }) };
        const tag = { form: "withdrawn" as const, key: KEY, occurrence: "2026-12-16T09:00",
            atMs: null, lineMs: DUE, mark: "seen" as const };
        const entry = buildEntry(stored, { raisedAtMs: DUE + 1, tag,
            description: describeWithdrawal() });
        expect(entry).toEqual({
            id: CARD.id,
            raisedAt: formatUtcDateTime(DUE + 1),
            tag: expect.any(String),
            noteId: "note1",
            title: "Birthday: John Smith",
            description: describeWithdrawal(),
            category: "reminder",
            type: "standard",
            attentionLevel: "low"
        });
        expect(parseReminderTag(entry.tag ?? "")).toEqual(tag);
        const bare = buildEntry({ id: CARD.id, noteId: null, content: "{}" },
            { raisedAtMs: DUE + 1, tag, description: "x" });
        expect(bare.noteId).toBeUndefined();
        expect(bare.title).toBeUndefined();
    });

    it("say until when a snooze lasts, in the zone, and that a dismissal is done", () => {
        const until = DUE + 2 * 60 * 60 * 1000;
        const snooze = { key: KEY, occurrence: "2026-12-16T09:00", kind: "snoozed" as const,
            answeredMs: DUE, untilMs: until, atMs: DUE + 1000 };
        expect(describeAnswer(snooze, SETTINGS)).toContain(new Intl.DateTimeFormat("en-GB", {
            timeZone: "Europe/Bucharest", day: "numeric", month: "short", year: "numeric",
            hour: "2-digit", minute: "2-digit" }).format(until));
        expect(describeAnswer(snooze, { ...SETTINGS, zone: "Not/AZone" })).toContain(
            new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short",
                year: "numeric", hour: "2-digit", minute: "2-digit" }).format(until));
        expect(describeAnswer({ ...snooze, kind: "dismissed", untilMs: null }, SETTINGS))
            .not.toBe(describeAnswer(snooze, SETTINGS));
    });

    it("raise the notice of a label at its date, and the notice of the cap", () => {
        const unreadable = buildFaultNotice("note1", "unreadable", DUE);
        expect(unreadable).toMatchObject({ id: getFaultNoticeId("note1"), noteId: "note1",
            raisedAt: formatUtcDateTime(DUE), category: "reminder", type: "standard",
            attentionLevel: "low" });
        expect(getFaultNoticeId("note1")).toMatch(/^trilium:reminders:fault:[A-Za-z0-9]{20}$/u);
        expect(buildFaultNotice("note1", "unsupported", DUE).description)
            .not.toBe(unreadable.description);
        expect(buildCapNotice(DUE)).toMatchObject({ id: CAP_NOTICE_ID, type: "standard",
            attentionLevel: "low", raisedAt: formatUtcDateTime(DUE) });
        expect(buildCapNotice(DUE).title).toBeTruthy();
    });
});

describe("the cleaning of text", () => {
    it("keeps a pair of surrogates whole where it cuts", () => {
        expect(cleanLine("ab😀", 3)).toBe("ab");
        expect(cleanLine("abc😀", 3)).toBe("abc");
        expect(cleanText("a\u{0}\u{9}b", 10)).toBe("a  b");
    });
});

function format(locale: string, minutes: number, hasTime: boolean) {
    return new Intl.DateTimeFormat(locale, {
        timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
        ...hasTime ? { hour: "2-digit", minute: "2-digit" } : {}
    }).format(minutes * 60_000);
}
