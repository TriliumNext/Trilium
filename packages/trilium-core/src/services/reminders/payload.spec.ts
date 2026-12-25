import { DUE_REMINDER_HANDLER, REMINDER_HANDLER } from "@triliumnext/commons";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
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
    reminderClass: "reminder",
    isLonghand: true,
    note: { isProtected: false, title: "John Smith" },
    description: null,
    group: null,
    occurrence: START,
    durationMinutes: null,
    isAllDay: false,
    edge: "start",
    hasEndNotification: false,
    priority: "medium"
};

describe("the live card", () => {
    it("is persistent at the level of its priority, with both buttons, and no title without a group",
        () => {
            const input = buildLiveCard(CARD, SETTINGS);
            expect(input).toMatchObject({
                id: CARD.id,
                raisedAt: formatUtcDateTime(DUE),
                noteId: "note1",
                category: "reminder",
                type: "persistent",
                attentionLevel: "medium",
                handler: REMINDER_HANDLER
            });
            expect(parseReminderTag(input.tag ?? "")).toEqual(CARD.tag);
            expect(input.actions?.map(({ id }) => id)).toEqual([ "snooze", "dismiss" ]);
            expect(input.title).toBeUndefined();
            expect(input.description).toBe(`Scheduled for ${format("en-GB", START, true)}.`);
            for (const priority of [ "low", "high" ] as const) {
                expect(buildLiveCard({ ...CARD, priority }, SETTINGS).attentionLevel).toBe(priority);
            }
        });

    it("writes the group and the title on one line, and the description cleaned and cut", () => {
        const input = buildLiveCard({
            ...CARD,
            group: "  Birth\tday\n ",
            note: { isProtected: false, title: "John\r\nSmith" },
            description: ` Line one\r\nLine\u{7}two\rthree ${"x".repeat(600)}`
        }, SETTINGS);

        expect(input.title).toContain("Birth day");
        expect(input.title).toContain("John  Smith");
        expect(input.description).toMatch(/^Line one\nLine two\nthree x+$/u);
        expect(input.description).toHaveLength(500);
    });

    it("of a protected note keeps its title and description private, its captions public", () => {
        const protectedCard = { ...CARD, note: { isProtected: true, title: null },
            group: "Birthday", description: "Bring the cake" };
        const closed = buildLiveCard(protectedCard, SETTINGS);
        expect(closed.title).toBe("Birthday");
        expect(closed.description).toContain(format("en-GB", START, true));
        expect(closed.description).not.toContain("cake");
        expect(closed.protectedTitle).toBeUndefined();
        expect(closed.protectedDescription).toBe("Bring the cake");
        expect(closed.actions?.map(({ caption }) => caption))
            .toEqual(buildLiveCard(CARD, SETTINGS).actions?.map(({ caption }) => caption));

        const opened = buildLiveCard({ ...protectedCard,
            note: { isProtected: true, title: "John Smith" } }, SETTINGS);
        expect(opened.title).toBe("Birthday");
        expect(opened.protectedTitle).toBe("Birthday: John Smith");

        const plain = buildLiveCard({ ...protectedCard, group: null, description: null },
            SETTINGS);
        expect(plain.title).toBeUndefined();
        expect(plain.protectedTitle).toBeUndefined();
        expect(plain.protectedDescription).toBe(plain.description);

        const both = buildLiveCard({ ...protectedCard, hasEndNotification: true }, SETTINGS);
        expect(both.description).toBe(`Starts at ${format("en-GB", START, true)}.`);
        expect(both.protectedDescription).toBe(`${both.description}\nBring the cake`);
    });

    it("says what it is about, the start or the end, in the locale of the options", () => {
        const meeting = { ...CARD, durationMinutes: 90 };
        const text = (card: LiveCard, locale = "en-GB") =>
            buildLiveCard(card, { ...SETTINGS, locale }).description;
        expect(text(meeting)).toBe(`Scheduled for ${format("en-GB", START, true)}.`);
        expect(text({ ...meeting, hasEndNotification: true }))
            .toBe(`Starts at ${format("en-GB", START, true)}.`);
        expect(text({ ...meeting, edge: "end", hasEndNotification: true }))
            .toBe(`Ends at ${format("en-GB", START + 90, true)}.`);

        const day = { ...CARD, occurrence: DAY, isAllDay: true, durationMinutes: 3 * 24 * 60 };
        expect(text(day, "not a locale")).toBe(`Scheduled for ${format("en", DAY, false)}.`);
        expect(text({ ...day, hasEndNotification: true }))
            .toBe(`Starts on ${format("en-GB", DAY, false)}.`);
        expect(text({ ...day, edge: "end", hasEndNotification: true }))
            .toBe(`Ends on ${format("en-GB", DAY + 2 * 24 * 60, false)}.`);
    });

    it("puts the text of the date above the description where the reminder notifies twice", () => {
        const described = { ...CARD, durationMinutes: 90, description: "Stand-up" };
        expect(buildLiveCard(described, SETTINGS).description).toBe("Stand-up");
        expect(buildLiveCard({ ...described, hasEndNotification: true }, SETTINGS).description)
            .toBe(`Starts at ${format("en-GB", START, true)}.\nStand-up`);
        expect(buildLiveCard({ ...described, edge: "end", hasEndNotification: true }, SETTINGS)
            .description).toBe(`Ends at ${format("en-GB", START + 90, true)}.\nStand-up`);
    });
});

describe("the live card of a due date", () => {
    const due: LiveCard = { ...CARD, reminderClass: "due", occurrence: DAY, isAllDay: true,
        durationMinutes: 24 * 60, priority: "high" };

    it("leads with the date, above the description of the reminder", () => {
        const text = `Due on ${format("en-GB", DAY, false)}.`;
        expect(buildLiveCard(due, SETTINGS)).toMatchObject({ description: text,
            attentionLevel: "high", category: "reminder", type: "persistent",
            handler: DUE_REMINDER_HANDLER });
        expect(buildLiveCard({ ...due, description: " Second stage\n" }, SETTINGS).description)
            .toBe(`${text}\nSecond stage`);
        expect(buildLiveCard({ ...due, occurrence: START, isAllDay: false,
            durationMinutes: null }, SETTINGS).description)
            .toBe(`Due on ${format("en-GB", START, true)}.`);
        const group = buildLiveCard({ ...due, group: "Bills" }, SETTINGS);
        expect(group.title).toContain("Bills");
        expect(group.description).toBe(text);
    });

    it("has a third button for the state of its task, unless it is about a date in a label", () => {
        const { actions } = buildLiveCard(due, SETTINGS);
        expect(actions).toEqual([
            ...buildLiveCard(CARD, SETTINGS).actions ?? [],
            { id: "mark", caption: "Mark as...", icon: "bx bx-checkbox-checked" }
        ]);
        expect(buildLiveCard({ ...due, isLonghand: false }, SETTINGS).actions)
            .toEqual(actions?.slice(0, 2));
    });

    it("of a protected note shows the date in public, and its description in a session", () => {
        const input = buildLiveCard({ ...due, note: { isProtected: true, title: null },
            description: "Second stage" }, SETTINGS);
        const text = `Due on ${format("en-GB", DAY, false)}.`;
        expect(input.description).toBe(text);
        expect(input.protectedDescription).toBe(`${text}\nSecond stage`);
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
            description: describeWithdrawal() }, CARD.note);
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
            { raisedAtMs: DUE + 1, tag, description: "x" }, CARD.note);
        expect(bare.noteId).toBeUndefined();
        expect(bare.title).toBeUndefined();
    });

    it("keep the text of a protected note's entry private, with the group public", () => {
        const stored = { id: CARD.id, noteId: "note1",
            content: JSON.stringify({ v: 1, title: "Birthday" }) };
        const tag = { form: "dismissed" as const, key: KEY, occurrence: "2026-12-16T09:00",
            atMs: DUE + 5 };
        const entry = { raisedAtMs: DUE + 1, tag, description: "Dismissed" };
        expect(buildEntry(stored, entry, { isProtected: true, title: null })).toMatchObject({
            title: "Birthday", description: "Dismissed", protectedDescription: "Dismissed"
        });
        expect(buildEntry(stored, entry, { isProtected: true, title: null }).protectedTitle)
            .toBeUndefined();
        expect(buildEntry(stored, entry, { isProtected: true, title: "John" }).protectedTitle)
            .toBe("Birthday: John");
        const untitled = buildEntry({ ...stored, content: "{}" }, entry,
            { isProtected: true, title: "John" });
        expect(untitled.title).toBeUndefined();
        expect(untitled.protectedTitle).toBeUndefined();
        expect(untitled.protectedDescription).toBe("Dismissed");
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
