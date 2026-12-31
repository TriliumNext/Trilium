import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../services/i18n.js", async () => {
    const catalogue = (await import("../../../translations/en/translation.json")).default;
    const lookUp = (key: string) => key.split(".").reduce<unknown>((node, part) =>
        (node as Record<string, unknown> | undefined)?.[part], catalogue);
    return {
        t: (key: string, options: Record<string, unknown> = {}) => {
            const plural = typeof options.count === "number"
                ? lookUp(`${key}_${options.count === 1 ? "one" : "other"}`)
                : undefined;
            const template = plural ?? lookUp(key);
            if (typeof template !== "string") {
                throw new Error(`The catalogue has no string ${key}.`);
            }
            return template.replace(/\{\{-?\s*(\w+)\s*\}\}/gu, (_, name: string) =>
                String(options[name]));
        }
    };
});
vi.mock("../../react/NoteLink.js", () => ({
    NewNoteLink: ({ notePath }: { notePath: string }) => <a className="note-link-stub">{notePath}</a>
}));

import type { ToolCall } from "./llm_chat_types.js";
import { getReminderToolView, isReminderViewTool } from "./ReminderToolViews.js";
import { getToolCallView, type ToolCallView } from "./ToolCallViews.js";

const DAY = { days: 1, minutes: 0 };
const HOURS_24 = { days: 0, minutes: 1440 };

let host: HTMLElement | undefined;

afterEach(unmount);

describe("the views of the reminder tools", () => {
    it("fall back to the bare line for a result or input that they cannot read", () => {
        const unreadable = [
            call("search_reminders", undefined),
            call("search_reminders", "not json"),
            call("search_reminders", "{}"),
            call("search_reminders", JSON.stringify({ results: [ { noteId: "n" } ] })),
            call("get_note_reminders", JSON.stringify({ reminders: [ { noteId: 1 } ] })),
            call("get_note_reminders", JSON.stringify({ reminders: [ null ] })),
            call("get_pending_reminders", JSON.stringify({ waiting: [], snoozed: [ { noteId: "n",
                date: "2026-12-14" } ] })),
            call("get_pending_reminders", JSON.stringify({ waiting: "none", snoozed: [] })),
            call("get_pending_reminders", JSON.stringify({ waiting: [ null ], snoozed: [] })),
            call("get_pending_reminders", JSON.stringify({ waiting: [], snoozed: [ null ] })),
            call("create_reminder", "[]", { noteId: "n" }),
            call("create_reminder", undefined, { noteId: "n" }),
            call("dismiss_reminder", undefined, { id: "x", raisedAt: "y" })
        ];
        expect(unreadable.map((toolCall) => getReminderToolView(toolCall)))
            .toEqual(unreadable.map(() => null));
        for (const name of [ "get_reminder_settings", "delete_reminder", "snooze_reminder" ]) {
            expect(isReminderViewTool(name)).toBe(false);
            expect(getToolCallView(call(name, JSON.stringify({ success: true })))).toBeNull();
        }
    });

    it("list what a search found, with the calculated time of each notification", () => {
        const view = getReminderToolView(call("search_reminders", JSON.stringify({
            timeZone: "Europe/Bucharest",
            totalCount: 5,
            results: [
                found("report", "2026-12-15", "09:00", DAY, "Send the report", "2026-12-14 09:00"),
                found("library", "2026-12-20", undefined, HOURS_24, undefined, "2026-12-19 09:00"),
                found("dentist", "2026-12-15", "15:00", undefined, "Call the dentist"),
                { ...found("meeting", "2026-12-15", "10:00", undefined, "Stand-up",
                    "2026-12-15 11:30"), notifyBefore: "end" }
            ]
        })));
        expect(view?.summary).toBe("(5 reminders)");
        const rows = rowsOf(view);
        expect(rows.map(({ facts }) => facts)).toEqual([ "2026-12-15 09:00 · 1 day before the start",
            "2026-12-20 · 24 hours before the start", "2026-12-15 15:00",
            "2026-12-15 10:00 · At the end" ]);
        expect(rows.map(({ notifies }) => notifies))
            .toEqual([ "Notifies 2026-12-14 09:00", "Notifies 2026-12-19 09:00", undefined,
                "Notifies 2026-12-15 11:30" ]);
        expect(rows.map(({ preview }) => preview))
            .toEqual([ "Send the report", undefined, "Call the dentist", "Stand-up" ]);
        expect(rows.map(({ note }) => note)).toEqual([ "report", "library", "dentist", "meeting" ]);
        expect(host?.querySelector(".llm-chat-reminder-notifies .tn-icon")).not.toBeNull();

        expect(getToolCallView(call("search_reminders", JSON.stringify({ totalCount: 0,
            results: [] })))).toEqual({ summary: "(0 reminders)", body: undefined });
    });

    it("list the reminders of a note, marking those that move with the event", () => {
        const view = getReminderToolView(call("get_note_reminders", JSON.stringify({
            noteId: "offsite",
            reminders: [
                { noteId: "offsite", startDate: "2027-03-16", startTime: "10:00",
                    followsEvent: true, notifyBefore: "start",
                    leadTime: { days: 1, minutes: 120 }, priority: "high" },
                { noteId: "offsite", startDate: "2027-03-16", startTime: "10:00",
                    followsEvent: true, notifyBefore: "end", leadTime: { days: 0, minutes: 90 },
                    priority: "high" },
                { noteId: "offsite", startDate: "2027-03-16", startTime: "10:00",
                    followsEvent: true, notifyBefore: "end", priority: "high" },
                { noteId: "offsite", startDate: "2027-03-10", followsEvent: false,
                    notifyBefore: "start", priority: "low", description: "Pack" },
                { noteId: "offsite", startDate: "2027-03-11", followsEvent: false,
                    notifyBefore: "start", priority: "medium" }
            ]
        })));
        expect(view?.summary).toBe("(5 reminders)");
        expect(rowsOf(view).map(({ facts }) => facts)).toEqual([
            "2027-03-16 10:00 · 1 day and 2 hours before the start · Moves with the event · "
                + "High priority",
            "2027-03-16 10:00 · 90 minutes before the end · Moves with the event · High priority",
            "2027-03-16 10:00 · At the end · Moves with the event · High priority",
            "2027-03-10 · Low priority",
            "2027-03-11" ]);
    });

    it("list the cards that wait and the snoozes, with the end of each snooze", () => {
        const view = getReminderToolView(call("get_pending_reminders", JSON.stringify({
            timeZone: "Europe/Bucharest",
            areRemindersOn: true,
            waiting: [ { id: "trilium:reminders:a", raisedAt: "x", noteId: "dentist",
                date: "2026-12-14", time: "09:00", description: "Call the dentist" } ],
            snoozed: [ { noteId: "bill", date: "2026-12-14", description: "Pay the bill",
                until: "2026-12-14 10:20" } ]
        })));
        expect(view?.summary).toBe("(2 reminders)");
        expect(rowsOf(view).map(({ note, facts }) => [ note, facts ])).toEqual([
            [ "dentist", "2026-12-14 09:00" ],
            [ "bill", "2026-12-14 · Snoozed until 2026-12-14 10:20" ] ]);
    });

    it("show the reminder that a creating call writes, while it waits and after it", () => {
        const input = { noteId: "offsite", startDate: "2026-12-07", startTime: "09:00",
            notifyBeforeStartMinutes: 1440, priority: "high", recurrence: "RRULE:FREQ=WEEKLY",
            description: "Team offsite on Friday 11 December, 10:00" };
        expect(cardOf(getReminderToolView(call("create_reminder", undefined, input)))).toEqual([
            "2026-12-07 09:00 · 1 day before the start · High priority", "RRULE:FREQ=WEEKLY",
            "Team offsite on Friday 11 December, 10:00" ]);

        // After the call, from the result, with the reason of each outlook but scheduled.
        const result = { success: true, noteId: "offsite", startDate: "2026-12-07",
            notifyBefore: "start", leadTime: HOURS_24, notifyBeforeStartMinutes: 1440 };
        expect(cardOf(getReminderToolView(call("create_reminder",
            JSON.stringify({ ...result, outlook: "scheduled" }), input))))
            .toEqual([ "2026-12-07 · 24 hours before the start" ]);
        const reasons = [ "waiting", "dismissed", "past", "suppressed", "reminders-off",
            "no-time-zone" ]
            .map((outlook) => cardOf(getReminderToolView(call("create_reminder",
                JSON.stringify({ ...result, outlook }), input))).at(-1));
        expect(reasons).toEqual([ "Its notification is already waiting.",
            "It won't show: you dismissed this date already.",
            "It won't show: its time has passed.",
            "It won't show while the task is done or canceled.",
            "It won't show while reminder notifications are turned off.",
            "It won't show until a time zone is set for reminders." ]);
    });

    it("show each notification of a reminder that notifies twice, after it the reason of its outlook",
        () => {
            const input = { noteId: "meeting", startDate: "2026-12-14", startTime: "10:00",
                endTime: "11:00", notifyBeforeStartMinutes: false, notifyBeforeEndMinutes: 10 };
            expect(cardOf(getReminderToolView(call("create_reminder", undefined, input))))
                .toEqual([ "2026-12-14 10:00 · 10 minutes before the end" ]);

            const both = { success: true, noteId: "meeting", startDate: "2026-12-14",
                startTime: "10:00", endTime: "11:00", notifyBefore: "start",
                notifyBeforeEndMinutes: 0, priority: "low" };
            expect(cardOf(getReminderToolView(call("create_reminder", JSON.stringify({ ...both,
                outlook: "dismissed", endOutlook: "scheduled" }), input)))).toEqual([
                "2026-12-14 10:00 · Low priority", "At the start",
                "It won't show: you dismissed this date already.", "At the end" ]);
            expect(cardOf(getReminderToolView(call("create_reminder", JSON.stringify({ ...both,
                notifyBeforeStartMinutes: 30, leadTime: { days: 0, minutes: 30 },
                outlook: "scheduled", endOutlook: "past" }), input)))).toEqual([
                "2026-12-14 10:00 · Low priority", "30 minutes before the start", "At the end",
                "It won't show: its time has passed." ]);
        });

    it("show the notification of an event's reminder, and the reminders that it turns on", () => {
        const input = { noteId: "ion", minutes: 60,
            alsoTurnOn: [ { notifyBefore: "start", ...DAY }, { notifyBefore: "end", ...HOURS_24 },
                DAY, { notifyBefore: "start", days: "one" } ] };
        expect(cardOf(getReminderToolView(call("create_event_reminder", undefined, input))))
            .toEqual([ "1 hour before the start",
                "Also turns on: 1 day before the start, 24 hours before the end" ]);
        expect(cardOf(getReminderToolView(call("create_event_reminder", undefined,
            { noteId: "ion", notifyBefore: "end",
                alsoTurnOn: [ { notifyBefore: "start", days: 0, minutes: 0 } ] }))))
            .toEqual([ "At the end", "Also turns on: At the start" ]);
        expect(cardOf(getReminderToolView(call("create_event_reminder",
            JSON.stringify({ success: true, noteId: "ion", outlook: "scheduled" }),
            { noteId: "ion" })))).toEqual([ "At the start" ]);
        expect(cardOf(getReminderToolView(call("create_event_reminder", undefined,
            { noteId: "ion", minutes: null })))).toEqual([ "At the start" ]);
        expect(cardOf(getReminderToolView(call("create_event_reminder",
            JSON.stringify({ success: true, noteId: "ion", notifyBefore: "end",
                leadTime: HOURS_24, outlook: "waiting" }), { noteId: "ion" }))))
            .toEqual([ "24 hours before the end", "Its notification is already waiting." ]);
    });

    it("name a due date with a badge, in its own words, and tell that its task is closed", () => {
        const due = { noteId: "invoice", class: "due", startDate: "2026-12-25",
            notifyBefore: "start" };
        const badgeOf = (element: Element | null | undefined) =>
            element?.querySelector(".reminder-badge-class")?.textContent;
        const list = getReminderToolView(call("get_note_reminders", JSON.stringify({
            noteId: "invoice", reminders: [
                { ...due, followsEvent: true, isSuppressed: true, leadTime: DAY },
                { ...due, followsEvent: false },
                { ...due, class: undefined, followsEvent: false },
                { ...due, class: "deadline", followsEvent: false }
            ]
        })));
        expect(rowsOf(list).map(({ facts }) => facts)).toEqual([
            "2026-12-25 · 1 day before the due date · Moves with the due date of the task · "
                + "Task closed",
            "2026-12-25", "2026-12-25", "2026-12-25" ]);
        expect([ ...host?.querySelectorAll(".llm-chat-note-result") ?? [] ].map(badgeOf))
            .toEqual([ "Due date", "Due date", undefined, undefined ]);

        // A waiting card can have lost its class with its reminder.
        const pending = getReminderToolView(call("get_pending_reminders", JSON.stringify({
            waiting: [ { noteId: "invoice", date: "2026-12-25", class: null },
                { noteId: "invoice", date: "2026-12-25", class: "due" } ], snoozed: []
        })));
        expect([ ...renderView(pending).querySelectorAll(".llm-chat-note-result") ].map(badgeOf))
            .toEqual([ undefined, "Due date" ]);

        const input = { noteId: "invoice", class: "due", startDate: "2026-12-25",
            notifyBeforeStartMinutes: 1440 };
        expect(cardOf(getReminderToolView(call("create_reminder", undefined, input))))
            .toEqual([ "2026-12-25 · 1 day before the due dateDue date" ]);
        const task = { noteId: "invoice", class: "due", alsoTurnOn: [ { notifyBefore: "start",
            ...DAY } ] };
        expect(cardOf(getReminderToolView(call("create_event_reminder", undefined, task))))
            .toEqual([ "When dueDue date", "Also turns on: 1 day before the due date" ]);
        // The class of a result counts, which leaves out that of a reminder.
        expect(cardOf(getReminderToolView(call("create_event_reminder",
            JSON.stringify({ success: true, noteId: "invoice", outlook: "suppressed" }), task)))[0])
            .toBe("At the start");
    });

    it("show the new date of a Dismiss, with its time when it has one", () => {
        expect(cardOf(getReminderToolView(call("dismiss_reminder", undefined,
            { id: "x", raisedAt: "y", newStartDate: "2036-11-30", newStartTime: "08:00" }))))
            .toEqual([ "New date: 2036-11-30 08:00" ]);
        expect(cardOf(getReminderToolView(call("dismiss_reminder",
            JSON.stringify({ success: true, newStart: "2036-11-30" }),
            { id: "x", raisedAt: "y", newStartDate: "2036-11-30" }))))
            .toEqual([ "New date: 2036-11-30" ]);
    });
});

function call(toolName: string, result: string | undefined,
    input: Record<string, unknown> = {}): ToolCall {
    return { id: "1", toolName, input, result };
}

/** A result of a search, found at its occurrence with the calculated time of its notification. */
function found(noteId: string, date: string, time: string | undefined,
    leadTime: object | undefined, description: string | undefined, notifies?: string) {
    const [ notifyDate, notifyTime ] = (notifies ?? `${date} ${time}`).split(" ");
    return { noteId, startDate: date, notifyBefore: "start", leadTime, description,
        occurrence: { date, time, notifyDate, notifyTime, isDismissed: false } };
}

function renderView(view: ToolCallView | null) {
    unmount();
    host = document.body.appendChild(document.createElement("div"));
    const target = host;
    act(() => render(<>{view?.body}</>, target));
    return target;
}

function unmount() {
    const target = host;
    if (target) {
        act(() => render(null, target));
        target.remove();
        host = undefined;
    }
}

/** The rows of a list: the note, the facts beside it, and the lines below it. */
function rowsOf(view: ToolCallView | null) {
    return [ ...renderView(view).querySelectorAll(".llm-chat-note-result") ].map((row) => ({
        note: row.querySelector(".note-link-stub")?.textContent,
        facts: row.querySelector(".llm-chat-note-result-detail")?.textContent,
        notifies: row.querySelector(".llm-chat-reminder-notifies")?.textContent ?? undefined,
        preview: row.querySelector(".llm-chat-note-result-preview")?.textContent ?? undefined
    }));
}

/** The lines of the card of a written reminder. */
function cardOf(view: ToolCallView | null) {
    return [ ...renderView(view).querySelectorAll(".llm-chat-reminder-card > *") ]
        .map((line) => line.textContent?.trim());
}
