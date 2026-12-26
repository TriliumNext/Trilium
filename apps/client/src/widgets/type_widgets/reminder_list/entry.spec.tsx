import {
    formatLocalDateTime, getWallClockNow
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ lastEndReads: 0 }));

vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: Record<string, unknown>) => {
        if (options?.date !== undefined) return `${key}:${String(options.date)}`;
        if (options?.start !== undefined) return `${String(options.start)} → ${String(options.end)}`;
        return key;
    }
}));

vi.mock("../../dialogs/reminders/reminder_items", async (importOriginal) => {
    const original = await importOriginal<
        typeof import("../../dialogs/reminders/reminder_items")>();
    return {
        ...original,
        readLastOccurrenceEnd: (...args: Parameters<typeof original.readLastOccurrenceEnd>) => {
            mocks.lastEndReads++;
            return original.readLastOccurrenceEnd(...args);
        }
    };
});

import froca from "../../../services/froca";
import { pickItemForAction } from "../../../services/notification_presses";
import options from "../../../services/options";
import type { ReminderListItem } from "../../../services/reminder_list";
import { buildNote } from "../../../test/easy-froca";
import { listItem } from "../../../test/reminder_list_fixtures";
import { renderInto } from "../../../test/render";
import { useTimeZone } from "../../../test/time_zone";
import ReminderEntry, {
    LastOccurrenceEnds, ReminderListContext, type ReminderListContextValue
} from "./entry";

const ZONE = "Europe/Bucharest";
const NOW = "2027-03-16T07:00";

beforeEach(() => {
    options.set("formattingLocale", "en-US");
    buildNote({ id: "note1", title: "Dentist" });
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("ReminderEntry", () => {
    it("draws the path, the title in quick edit, and the crossed bell only when off", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "projects1", title: "Projects", children: [ { id: "dentist1", title: "Dentist" } ] }
        ] });
        const noteId = "dentist1";
        const row = await draw(listItem("a", "2027-03-16T09:00", { noteId }));
        await vi.waitFor(() => expect(row.querySelector(".note-path")?.textContent ?? "")
            .toContain("Projects"));
        const link = row.querySelector<HTMLAnchorElement>(".reminder-list-entry-title > a");
        await vi.waitFor(() => expect(link?.textContent).toBe("Dentist"));
        expect(link?.getAttribute("href")).toBe("#root/projects1/dentist1?popup");
        expect(link?.hasAttribute("data-no-context-menu")).toBe(true);
        expect(row.querySelector(".note-icon")).not.toBeNull();
        expect(row.querySelector(".bx-bell-off")).toBeNull();

        const off = await draw(listItem("b", "2027-03-16T09:00", { noteId, status: "off" }));
        const bell = off.querySelector(".reminder-list-entry-title .bx-bell-off");
        expect(bell?.getAttribute("title")).toBe("reminder_dialog.notifications_off");
    });

    it("names the edge of an entry whose reminder notifies about both ends", async () => {
        const edge = async (overrides: Partial<ReminderListItem>) => {
            const row = await draw(listItem("a", "2027-03-16T09:00", overrides));
            const badge = row.querySelector(".reminder-list-entry-edge");
            const title = row.querySelector(".reminder-list-entry-title > a");
            return badge && [ badge.textContent,
                [ "bx-play", "bxs-flag-checkered" ].filter((icon) =>
                    badge.querySelector(`.${icon}`)),
                !!title && badge.previousElementSibling === title ];
        };
        const end = { notifyBefore: "end" as const, noteId: "note1", definition: "reminder:note1",
            startDate: "2027-03-16" };
        expect(await edge({})).toBeNull();
        expect(await edge({ hasBothNotifications: true }))
            .toEqual([ "reminder_list.start", [ "bx-play" ], true ]);
        expect(await edge({ hasBothNotifications: true, reminder: end }))
            .toEqual([ "reminder_list.end", [ "bxs-flag-checkered" ], true ]);
    });

    it("names a due date after the title and before its edge, a reminder not at all", async () => {
        const reminder = { noteId: "note1", notifyBefore: "start" as const,
            definition: "due:note1", startDate: "2027-03-16" };
        const badgesOf = async (overrides: Partial<ReminderListItem>) => {
            const row = await draw(listItem("a", "2027-03-16T09:00", overrides));
            return [ ...row.querySelectorAll(".reminder-list-entry-title > .ext-badge") ]
                .map((badge) => badge.textContent?.trim());
        };
        expect(await badgesOf({})).toEqual([]);
        expect(await badgesOf({ reminder: { ...reminder, class: "due" } }))
            .toEqual([ "reminder_classes.due.name" ]);
        expect(await badgesOf({
            reminder: { ...reminder, class: "due" }, hasBothNotifications: true
        })).toEqual([ "reminder_classes.due.name", "reminder_list.start" ]);

        const off = await draw(listItem("b", "2027-03-16T09:00",
            { reminder: { ...reminder, class: "due" }, status: "off" }));
        expect(off.querySelector(".bx-bell-off")?.getAttribute("title"))
            .toBe("reminder_classes.due.notifications_off");
    });

    describe("in a browser in Bucharest", () => {
        useTimeZone(ZONE);

        it("writes the dates of the entry's occurrence, also at a time that the browser skips",
            async () => {
                const reminder = { noteId: "note1", notifyBefore: "start" as const,
                    definition: "reminder:note1@x", startDate: "2027-03-01", startTime: "09:00",
                    endTime: "10:00", recurrence: "RRULE:FREQ=DAILY" };
                const when = async (occurrence: string, overrides = {}) => {
                    const row = await draw(listItem("a", "2027-03-16T07:00",
                        { occurrence, reminder: { ...reminder, ...overrides } }));
                    return row.querySelector(".reminder-list-entry-when > span")?.textContent
                        ?.replace(/\s/g, " ");
                };
                expect(await when("2027-03-16T09:00")).toBe("Mar 16, 2027, 9:00 AM → 10:00 AM");
                expect(await when("2027-03-28T03:30", { startTime: "03:30", endTime: "04:00" }))
                    .toBe("Mar 28, 2027, 3:30 AM → 4:00 AM");
                // Dates that cannot be read are shown as they were written.
                expect(await when("2027-03-16T09:00", { startDate: "soon" })).toBe("soon 09:00");
            });
    });

    it("links to the other end in the tense of its time, and jumps there", async () => {
        const jump = vi.fn();
        const otherEdge = { id: "trilium:reminders:b", timeMs: at("2027-03-16T09:30"),
            status: "upcoming" as const };
        const entry = listItem("a", "2027-03-16T08:00", { hasBothNotifications: true, otherEdge });
        // The date is written in the reminder zone.
        const link = async (nowMs: number) => (await draw(entry,
            { jump, nowMs, zone: "Asia/Tokyo" }))
            .querySelector<HTMLElement>(".reminder-list-entry-other-edge");
        const ahead = await link(at(NOW));
        expect(ahead?.textContent?.replace(/\s/g, " "))
            .toBe("reminder_list.notifies_end:Mar 16, 2027, 6:30 PM");
        await act(async () => ahead?.click());
        expect(jump).toHaveBeenCalledExactlyOnceWith(entry);
        expect((await link(at("2027-03-16T09:30")))?.textContent)
            .toContain("reminder_list.notified_end");
        entry.reminder = { ...entry.reminder, notifyBefore: "end" };
        expect((await link(at(NOW)))?.textContent).toContain("reminder_list.notifies_start");
        expect((await link(at("2027-03-16T09:30")))?.textContent)
            .toContain("reminder_list.notified_start");
        expect((await draw(listItem("c", "2027-03-16T08:00")))
            .querySelector(".reminder-list-entry-other-edge")).toBeNull();
    });

    it("ends the dates with the description of the reminder, when it has one", async () => {
        const describedAs = async (description?: string) => (await draw(listItem("a",
            "2027-03-16T09:00", { reminder: {
                noteId: "note1", notifyBefore: "start", definition: "reminder:note1",
                startDate: "2027-03-16", ...(description === undefined ? {} : { description })
            } }))).querySelector(".reminder-list-entry-when");
        const row = await describedAs(" Bring the papers ");
        expect(row?.lastElementChild?.className).toBe("reminder-list-entry-description");
        expect(row?.lastElementChild?.textContent).toBe("Bring the papers");
        expect((await describedAs(" "))?.children).toHaveLength(1);
        expect((await describedAs())?.children).toHaveLength(1);
    });

    it("shows the badges of the state and of the reminder", async () => {
        const badges = async (overrides: Partial<ReminderListItem>, nowMs = at(NOW)) =>
            [ ...(await draw(listItem("a", "2027-03-16T09:00", overrides), { nowMs }))
                .querySelectorAll(".reminder-list-entry-badges .ext-badge") ]
                .map((badge) => badge.textContent);
        expect(await badges({})).toEqual([]);
        const reminder = { noteId: "note1", notifyBefore: "start" as const,
            definition: "reminder:note1@x", startDate: "2027-03-16", startTime: "09:00",
            recurrence: "RRULE:FREQ=WEEKLY", priority: "high" as const,
            trackOngoingProgress: true, askForReschedule: true };
        expect(await badges({ reminder, snoozedUntilMs: at("2027-03-16T09:30") })).toEqual([
            "reminder_dialog.snoozed", "calendar.recurrence.weekly", "reminder_list.priority_high",
            "reminders.track_progress", "reminders.request_reschedule"
        ]);
        // Expired at the tick of the end, 09:00 on the wall clock of the zone.
        const once = { ...reminder, recurrence: undefined, priority: undefined,
            trackOngoingProgress: undefined, askForReschedule: undefined };
        expect(await badges({ status: "dismissed", reminder: once }, at("2027-03-16T06:59")))
            .toEqual([ "reminder_dialog.dismissed" ]);
        expect(await badges({ status: "dismissed", reminder: once }, at("2027-03-16T07:00")))
            .toEqual([ "reminder_dialog.expired", "reminder_dialog.dismissed" ]);
        expect(await badges({ reminder: { ...once, priority: "low" } }, at("2027-03-16T06:00")))
            .toEqual([ "reminder_list.priority_low" ]);
    });

    it("opens the menu of the entry from the button with its action name", async () => {
        const openMenu = vi.fn();
        const entry = listItem("a", "2027-03-16T09:00");
        const row = await draw(entry, { openMenu });
        const button = row.querySelector<HTMLButtonElement>(".reminder-list-entry-menu");
        expect(button?.getAttribute("data-timeline-action")).toBe("menu");
        expect(button?.classList.contains("bx-dots-vertical-rounded")).toBe(true);
        await act(async () => button?.click());
        expect(openMenu).toHaveBeenCalledExactlyOnceWith(entry,
            expect.objectContaining({ target: button }), button);

        // The button closes the picker of an answer first.
        const answer = pickItemForAction(button ?? undefined, { items: [] });
        await act(async () => {});
        expect(button?.getAttribute("aria-expanded")).toBe("true");
        await act(async () => button?.click());
        expect(await answer).toBeNull();
        expect(document.querySelector(".item-picker-popup")).toBeNull();
        expect(openMenu).toHaveBeenCalledOnce();
    });
});

describe("LastOccurrenceEnds", () => {
    it("reads the end of a source once, again for a new exception, and forgets unloaded sources",
        () => {
            const event = buildNote({ title: "Stand-up", "#startDate": "2027-03-01" });
            const reminder = { noteId: event.noteId, notifyBefore: "start" as const,
                definition: `reminder:${event.noteId}`, startDate: "2027-03-01",
                recurrence: "RRULE:FREQ=DAILY;COUNT=3" };
            const entry = listItem("a", "2027-03-01T07:00", { noteId: event.noteId, reminder });
            const ends = new LastOccurrenceEnds();
            mocks.lastEndReads = 0;
            const note = froca.getNoteFromCache(event.noteId);
            const end = ends.get(entry, note);
            expect(ends.get(entry, note)).toBe(end);
            expect(mocks.lastEndReads).toBe(1);

            buildNote({ id: event.noteId, title: "Stand-up", "#startDate": "2027-03-01",
                "#recurrenceException": "2027-03-03" });
            const changed = ends.get(entry, froca.getNoteFromCache(event.noteId));
            expect(changed).toBeLessThan(end ?? 0);
            expect(mocks.lastEndReads).toBe(2);

            ends.retain([]);
            ends.get(entry, note);
            expect(mocks.lastEndReads).toBe(3);
        });

    it("counts the start of a due date, which skips no date, apart from that of an event", () => {
        // 17 March 2027 is a Wednesday, which the rule leaves out.
        const recurrence = "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2";
        const { noteId } = buildNote({
            title: "Task", "#startDate": "2027-03-17", "#recurrenceException": "2027-03-22"
        });
        const reminder = { noteId, notifyBefore: "start" as const,
            definition: `reminder:${noteId}`, startDate: "2027-03-17", recurrence };
        const event = listItem("a", "2027-03-17T07:00", { noteId, reminder });
        const due = listItem("b", "2027-03-17T07:00", { noteId,
            reminder: { ...reminder, definition: `due:${noteId}`, class: "due" } });
        const ends = new LastOccurrenceEnds();
        const note = froca.getNoteFromCache(noteId);
        const dayOf = (end: number | null) => formatLocalDateTime(end ?? 0, false);
        expect(dayOf(ends.get(event, note))).toBe("2027-03-30");
        expect(dayOf(ends.get(due, note))).toBe("2027-03-23");

        // Each keeps its own end, as long as its entry is loaded.
        ends.retain([ due ]);
        mocks.lastEndReads = 0;
        ends.get(due, note);
        expect(mocks.lastEndReads).toBe(0);
        ends.get(event, note);
        expect(mocks.lastEndReads).toBe(1);
    });
});

/** Draws an entry in a context at `nowMs`, the clock of the page. */
async function draw(
    entry: ReminderListItem, context: Partial<ReminderListContextValue> = {}
) {
    const nowMs = context.nowMs ?? at(NOW);
    const value: ReminderListContextValue = {
        nowMs, wallNow: getWallClockNow(ZONE, nowMs), zone: ZONE,
        lastEnds: new LastOccurrenceEnds(), jump: vi.fn(), openMenu: vi.fn(), ...context
    };
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <ReminderListContext.Provider value={value}>
                <ReminderEntry entry={entry} />
            </ReminderListContext.Provider>
        );
    });
    if (!container) {
        throw new Error("The entry did not render.");
    }
    return container;
}

function at(time: string) {
    return Date.parse(`${time}Z`);
}
