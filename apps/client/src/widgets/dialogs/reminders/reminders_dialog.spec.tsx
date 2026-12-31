import type { ReminderNoteAnswer } from "@triliumnext/commons/src/lib/reminders/api.js";
import { Modal as BootstrapModal, Tooltip } from "bootstrap";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import options from "../../../services/options";
import server from "../../../services/server";
import { handleSystemBack } from "../../../services/system_back";
import toast from "../../../services/toast";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { useTimeZone } from "../../../test/time_zone";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { registerOpenPopup } from "../../react/open_popups";
import { ParentComponent } from "../../react/react_utils";
import ReminderForm from "./reminder_form";
import {
    createNewDraft, type ReminderFormDraft, type RescheduleDates
} from "./reminder_items";
import ReminderList from "./reminder_list";
import RemindersDialog from "./reminders_dialog";
import RescheduleReminderDialog, { type RescheduleDialogOptions } from "./reschedule_dialog";

vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: { time?: string; label?: string }) =>
        [ key, options?.time, options?.label ].filter((part) => part !== undefined).join("|")
}));

const mocks = vi.hoisted(() => ({
    /** What `useMediaQuery()` answers, which is whether the viewport is a phone's. */
    isPhone: false
}));

vi.mock("../../react/hooks/dom", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/dom")>()),
    useMediaQuery: () => mocks.isPhone
}));

/** The labels of the date fields of the desktop layout. */
const START = "calendar.dates.start_date";
const END = "reminder_dialog.end_date_optional";
const DUE = "reminder_classes.due.start_date";

/** The choice of the class above the fields of a new reminder, as `formParts()` gives it. */
const CLASS_CHOICE = expect.stringContaining("reminder-form-class");

const initialDevice = window.glob.device;
let puts: [ string, unknown ][];
let removes: string[];
let answers: ReminderNoteAnswer[];

beforeAll(() => preloadDropdownPopups());

beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2027, 2, 16, 8, 10), toFake: [ "Date" ] });
    options.set("formattingLocale", "en");
    options.set("locale", "en");
    options.set("firstDayOfWeek", "1");
    puts = [];
    removes = [];
    answers = [];
    vi.spyOn(server, "put").mockImplementation((async (url: string, data?: unknown) => {
        puts.push([ url, data ]);
        return {};
    }) as typeof server.put);
    vi.spyOn(server, "remove").mockImplementation((async (url: string) => {
        removes.push(url);
        return {};
    }) as typeof server.remove);
    vi.spyOn(server, "getWithSilentErrors").mockImplementation((async () => answers) as
        typeof server.getWithSilentErrors);
    vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    mocks.isPhone = false;
    window.glob.device = initialDevice;
});

describe("RemindersDialog", () => {
    it("opens on the form for a note without reminders, and saves a new shorthand", async () => {
        const note = buildNote({ title: "Plain" });
        const container = await open(note);
        expect(titleOf(container)).toBe("reminder_dialog.new_title");
        expect(buttonWithText(container, "reminder_dialog.delete")).toBeUndefined();
        expect(container.querySelector(".reminders-dialog-title .icon-action")).toBeNull();
        // The start and the end have a field each, for the date and the time.
        const start = dateField(container, START);
        const end = dateField(container, END);
        expect(textOf(start)).toBe("03/16/2027, 9:00 AM");
        expect(textOf(end)).toBe("");
        expect(hasTime(end)).toBe(true);
        // The fields above their calendar, the card of the start with its rule and its
        // notification, then the description, in no card, and More options last.
        expect(formParts(container)).toEqual([
            CLASS_CHOICE,
            "reminder-dates",
            [ "calendar.recurrence.repeats", "reminder_dialog.notify" ],
            "reminder-form-description",
            [ "reminder_dialog.more_options" ]
        ]);
        // Each list is named for its edge.
        expect(noticeSelect(container)?.getAttribute("aria-label"))
            .toBe("reminders.start_lead_time");
        // The focused end shows the card of its own notification.
        await activate(end);
        expect(formParts(container)[2]).toEqual([ "reminder_dialog.notify_at_end" ]);
        const endNotice = noticeSelect(container);
        expect(endNotice?.getAttribute("aria-label")).toBe("reminders.end_lead_time");
        // A reminder without an end has nothing to notify at its end, and its row tells why.
        expect(endNotice?.disabled).toBe(true);
        expect(endNotice?.closest(".tn-card-option")?.getAttribute("title"))
            .toBe("reminder_dialog.no_end_hint");
        const description = container.querySelector(".reminder-form-description");
        await type(container.querySelector("textarea"), "x".repeat(1000));
        expect(description?.querySelector(".form-field-error")?.textContent)
            .toBe("reminder_dialog.too_long");

        await type(container.querySelector("textarea"), "Call mom");
        // A start without a time lasts whole days, so the end has no time.
        await commit(start, "3/16/2027");
        expect(hasTime(end)).toBe(false);
        await commit(start, "3/16/2027 6:30 PM");
        expect(hasTime(end)).toBe(true);
        await click(buttonWithText(container, "reminder_dialog.create"));

        expect(puts).toEqual([ [ `notes/${note.noteId}/attribute`, {
            attributeId: undefined, type: "label", name: "reminder",
            value: "2027-03-16 18:30 | Call mom", isInheritable: false
        } ] ]);
        expect(container.querySelector(".reminder-form")).toBeNull();
    });

    it("keeps the cards of the mobile layout, each date field in the card of its notification",
        async () => {
            window.glob.device = "mobile";
            const container = await open(buildNote({ title: "Plain" }));
            expect(formParts(container)).toEqual([
                CLASS_CHOICE,
                [ START, "calendar.recurrence.repeats", "reminder_dialog.notify" ],
                [ END, "reminder_dialog.notify_at_end" ],
                "reminder-form-description",
                [ "reminder_dialog.more_options" ]
            ]);
            expect(container.querySelector(".reminder-form-desktop")).toBeNull();
        });

    it("edits the start and the end with one calendar, which follows the focused field",
        async () => {
            const note = buildNote({
                title: "Errands", "#reminder": "2027-03-20 09:00 -> 12:00 | Talk"
            });
            const container = await open(note);
            await click(editButton(container));
            const start = dateField(container, START);
            const end = dateField(container, END);
            // The calendar edits the start first, and marks the range without limiting it.
            expect([ isActive(start), isActive(end) ]).toEqual([ true, false ]);
            expect(calendarMarks(container)).toEqual(
                { active: [ "2027-03-20" ], start: [ "2027-03-20" ], end: [ "2027-03-20" ] });
            expect(isDisabled(calendarDay(container, "2027-03-21"))).toBe(false);
            // A pick commits at once, and the end moves with the start.
            await click(calendarDay(container, "2027-03-22"));
            expect([ textOf(start), textOf(end) ])
                .toEqual([ "03/22/2027, 9:00 AM", "03/22/2027, 12:00 PM" ]);
            expect(calendarMarks(container).active).toEqual([ "2027-03-22" ]);
            await click(container.querySelector(
                ".reminder-dates .calendar-time-hours [data-picker-offset='10']"));
            expect([ textOf(start), textOf(end) ])
                .toEqual([ "03/22/2027, 10:00 AM", "03/22/2027, 1:00 PM" ]);
            const hours = container.querySelector(".reminder-dates .calendar-time-hours");
            expect(hours?.getAttribute("aria-valuetext")).toBe("10");

            // The calendar edits the focused end, and disables the days before the start. Its
            // hours stay, to slide to the hour of the end.
            await activate(end);
            expect([ isActive(start), isActive(end) ]).toEqual([ false, true ]);
            expect(container.querySelector(".reminder-dates .calendar-time-hours")).toBe(hours);
            expect(hours?.getAttribute("aria-valuetext")).toBe("1");
            expect(container.querySelector(".reminder-dates [role='group']")
                ?.getAttribute("aria-label")).toBe(END);
            expect(isDisabled(calendarDay(container, "2027-03-21"))).toBe(true);
            await click(calendarDay(container, "2027-03-23"));
            expect(textOf(end)).toBe("03/23/2027, 1:00 PM");
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(puts.map(([ , body ]) => body)).toMatchObject([
                { value: "2027-03-22 10:00 -> 2027-03-23 13:00 | Talk" }
            ]);
        });

    it("clears the end from the calendar, which can't clear the start", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2020-01-01 09:00 -> 12:00 | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        expect(clearButton(container)).toBeNull();
        // The calendar of the start leaves out an end whose text does not read.
        const end = dateField(container, END);
        expect(calendarMarks(container).end).toEqual([ "2020-01-01" ]);
        await commit(end, "soon");
        expect(calendarMarks(container).end).toEqual([]);

        await activate(end);
        await click(clearButton(container));
        expect(textOf(end)).toBe("");
        // The calendar of an empty end shows the month of the start.
        expect(calendarDay(container, "2020-01-20")).toBeDefined();
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2020-01-01 09:00 | Talk" }
        ]);
    });

    it("gives a time picked for an empty end the day of the start", async () => {
        const note = buildNote({ title: "Errands", "#reminder": "2027-03-20 09:00 | Talk" });
        const container = await open(note);
        await click(editButton(container));
        const end = dateField(container, END);
        await activate(end);
        await click(container.querySelector(
            ".reminder-dates .calendar-time-hours [data-picker-offset='10']"));
        await click(container.querySelector(
            ".reminder-dates .calendar-time-minutes [data-picker-offset='30']"));
        expect(textOf(end)).toBe("03/20/2027, 10:30 AM");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2027-03-20 09:00 -> 10:30 | Talk" }
        ]);
    });

    it("clears the end from the X after its text, which the start lacks", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2027-03-20 09:00 -> 12:00 | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        const clearButtonOf = (field: HTMLInputElement) => field.closest(".picker-input")
            ?.querySelector<HTMLButtonElement>(".picker-input-clear > button");
        const end = dateField(container, END);
        expect(clearButtonOf(dateField(container, START))).toBeNull();
        await click(clearButtonOf(end));
        expect(textOf(end)).toBe("");
        expect(clearButtonOf(end)).toBeNull();
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2027-03-20 09:00 | Talk" }
        ]);
    });

    it("commits typed text when the other field takes the focus, or anything outside", async () => {
        const container = await renderForm({
            ...createNewDraft(0), startDate: "2099-01-01", startTime: "09:00", endTime: "10:00"
        });
        const start = dateField(container, START);
        const end = dateField(container, END);
        // Typed text commits only when the field is left, and the end then moves with the start.
        await activate(start);
        await type(start, "1/2/2099 9:00 AM");
        expect(textOf(end)).toBe("01/01/2099, 10:00 AM");
        await activate(end);
        expect([ textOf(start), textOf(end) ])
            .toEqual([ "01/02/2099, 9:00 AM", "01/02/2099, 10:00 AM" ]);
        await type(end, "1/2/2099 11:00 AM");
        await act(async () => container.querySelector("textarea")?.focus());
        expect(textOf(end)).toBe("01/02/2099, 11:00 AM");

        await activate(start);
        await type(start, "1/3/2099 9:00 AM");
        // A focus on a day of the calendar, the focus back in the field and a window that loses
        // the focus keep the edit.
        const day = calendarDay(container, "2099-01-10");
        if (!(day instanceof HTMLElement)) throw new Error("No day 2099-01-10.");
        await act(async () => day.focus());
        await activate(start);
        vi.spyOn(document, "hasFocus").mockReturnValue(false);
        await act(async () => {
            start.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
        vi.mocked(document.hasFocus).mockRestore();
        expect(textOf(start)).toBe("1/3/2099 9:00 AM");
        await act(async () => {
            for (const type of [ "pointerdown", "pointerup", "click" ]) {
                document.body.dispatchEvent(new MouseEvent(type, { bubbles: true }));
            }
        });
        expect([ textOf(start), textOf(end) ])
            .toEqual([ "01/03/2099, 9:00 AM", "01/03/2099, 11:00 AM" ]);
    });

    it("keeps the priority and the reschedule under More options, collapsed at first",
        async () => {
            const container = await open(buildNote({ title: "Plain" }));
            const [ edge, more ] = [ ...container.querySelectorAll(".reminder-form > .tn-card") ];
            const row = more?.querySelector<HTMLElement>(".tn-card-expandable");
            expect(row?.textContent).toBe("reminder_dialog.more_options");
            expect(row?.getAttribute("aria-expanded")).toBe("false");
            expect(container.textContent).not.toContain("reminders.request_reschedule");

            await click(row);
            const nested = more?.querySelectorAll(".tn-card-section-nested .tn-card-option-title");
            expect([ ...(nested ?? []) ].map((title) => title.textContent)).toEqual([
                "reminders.priority", "reminders.request_reschedule"
            ]);
            expect([ ...(nested ?? []) ].map((title) =>
                title.querySelector(".contextual-help-icon") !== null)).toEqual([ false, true ]);
            expect(edge?.textContent).not.toContain("reminders.priority");
        });

    it("picks the priority from a list that says what each one does", async () => {
        const container = await open(buildNote({ title: "Plain" }));
        await click(container.querySelector(".tn-card-expandable"));
        const row = rowTitled(container, "reminders.priority");
        const toggle = row.querySelector<HTMLButtonElement>(".dropdown > button");
        expect(toggle?.textContent).toBe("reminders.priority_medium");
        expect(row.querySelector("label")?.htmlFor).toBe(toggle?.id);

        await click(toggle);
        const items = [ ...document.querySelectorAll(".reminder-priority-menu .dropdown-item") ];
        expect(items.map((item) => [
            item.querySelector(".description")?.textContent,
            item.querySelector(".bx-check") !== null
        ])).toEqual([
            [ "reminders.priority_high_description", false ],
            [ "reminders.priority_medium_description", true ],
            [ "reminders.priority_low_description", false ]
        ]);

        await click(items[2]);
        expect(toggle?.textContent).toBe("reminders.priority_low");
        await click(buttonWithText(container, "reminder_dialog.create"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { name: "reminder", value: "2027-03-16 09:00 priority=low" }
        ]);
    });

    it("lists the reminders with the badges of their state, and edits one of them", async () => {
        const note = buildNote({
            title: "Errands",
            "#reminder": [ "2020-01-01 09:00 | Old", "2099-01-01 09:00 | Future",
                "2099-02-01 notifyBeforeStart=off | Muted", "tomorrow", "2020-02-01 08:00",
                "2099-03-01 09:00 -> 10:00 RRULE:FREQ=WEEKLY | Weekly" ]
        });
        const [ old, future ] = note.getOwnedLabels("reminder");
        answers = [
            { attributeId: old.attributeId, notifyBefore: "start", answer: "dismissed",
                occurrence: "2020-01-01T09:00" },
            { attributeId: future.attributeId, notifyBefore: "start", answer: "snoozed",
                occurrence: "2099-01-01T09:00", until: "2099-01-01 09:10:00.000Z" }
        ];
        const container = await open(note);
        expect(titleOf(container)).toBe("reminder_dialog.title");

        const rows = [ ...container.querySelectorAll(".reminder-list-item") ];
        // The dates first, then the repetition, then the description, then the badges.
        expect(rows.map(describeRow)).toEqual([
            "dates description(Old) badges(reminder-badge-expired,reminder-badge-dismissed)",
            "dates description(Future) badges(reminder-badge-snoozed)",
            "dates description(Muted)",
            "dates badges(reminder-badge-invalid)",
            "dates badges(reminder-badge-expired)",
            "dates repeats description(Weekly)"
        ]);
        expect(rows[2].classList.contains("is-off")).toBe(true);
        expect(editButton(rows[3])?.disabled).toBe(true);
        // The icon stands in the grid of the lines, on the row of the dates.
        expect(rows[5].querySelector(".reminder-list-text > .reminder-list-icon:first-child"
            + " + .reminder-list-dates")).toBeInstanceOf(HTMLElement);
        // A label that does not read shows its value in place of the dates.
        expect(rows[3].querySelector(".reminder-list-dates")?.textContent).toBe("tomorrow");
        // A range is written with the range text, and the next date goes with the rule.
        expect(rows[5].querySelector(".reminder-list-dates")?.textContent)
            .toBe("reminder_dialog.date_range");
        expect(rows[5].querySelector(".reminder-list-repeats")?.textContent)
            .toContain("reminder_dialog.next");
        expect(container.querySelector("button[name=add-reminder]")?.textContent?.trim())
            .toBe("reminder_dialog.add_another");

        await click(editButton(rows[1]));
        expect(titleOf(container)).toBe("reminder_dialog.edit_title");
        expect(container.querySelector("textarea")?.value).toBe("Future");
        expect(buttonWithText(container, "reminder_dialog.delete")).toBeDefined();

        await click(container.querySelector(".reminders-dialog-title .icon-action"));
        expect(container.querySelectorAll(".reminder-list-item")).toHaveLength(6);
        expect(puts).toEqual([]);
    });

    describe("in a browser in Bucharest", () => {
        useTimeZone("Europe/Bucharest");

        it("writes a time that the browser's clock skips as it is, a snooze in the reminder zone",
            async () => {
                expect(new Date(2027, 2, 28, 3, 30).getHours()).toBe(4);
                options.set("reminderTimeZone", "Asia/Tokyo");
                const note = buildNote({
                    title: "Errands", "#reminder": "2027-03-28 03:30 | Skipped"
                });
                const [ label ] = note.getOwnedLabels("reminder");
                answers = [ { attributeId: label.attributeId, notifyBefore: "start",
                    answer: "snoozed", occurrence: "2027-03-28T03:30",
                    until: "2027-03-28 03:40:00.000Z" } ];
                const container = await open(note);
                expect(container.querySelector(".reminder-list-dates")?.textContent
                    ?.replace(/\s/g, " ")).toBe("Mar 28, 2027, 3:30 AM");
                expect(await tooltipOf(container.querySelector(".reminder-badge-snoozed")))
                    .toBe("reminder_dialog.snoozed_until|Mar 28, 2027, 12:40 PM");
            });
    });

    it("opens on the form of a given reminder, and closes with the form", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": [ "2099-01-01 09:00 | One", "2099-01-02 09:00 | Two" ]
        });
        const [ , two ] = note.getOwnedLabels("reminder");
        const container = await open(note, two.attributeId);
        expect(titleOf(container)).toBe("reminder_dialog.edit_title");
        expect(container.querySelector("textarea")?.value).toBe("Two");
        expect(container.querySelector(".reminders-dialog-title .icon-action")).toBeNull();

        await type(container.querySelector("textarea"), "Second");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts).toEqual([ [ `notes/${note.noteId}/attribute`, {
            attributeId: two.attributeId, type: "label", name: "reminder",
            value: "2099-01-02 09:00 | Second", isInheritable: false
        } ] ]);
        expect(container.querySelector(".reminder-form")).toBeNull();
        expect(container.querySelector(".reminder-list")).toBeNull();

        const event = buildNote({
            title: "Meeting", "#reminder": "", "#startDate": "2099-01-01", "#startTime": "10:00"
        });
        const longhand = await open(event, "longhand");
        expect(titleOf(longhand)).toBe("reminder_dialog.edit_title");
        expect(longhand.querySelector(".admonition")?.textContent)
            .toBe("reminder_dialog.longhand_notice");
    });

    it("opens on the list for a reminder that it does not find, or that does not read",
        async () => {
            const note = buildNote({
                title: "Errands", "#reminder": [ "2099-01-01 09:00 | One", "tomorrow" ]
            });
            const [ , unreadable ] = note.getOwnedLabels("reminder");
            for (const reminderId of [ "missing", unreadable.attributeId ]) {
                const container = await open(note, reminderId);
                expect(titleOf(container), reminderId).toBe("reminder_dialog.title");
                expect(container.querySelectorAll(".reminder-list-item")).toHaveLength(2);
            }
        });

    it("turns the hands of the alarm clock to the start, or to the time of a whole day",
        async () => {
            options.set("reminderAllDayTime", "07:30");
            const note = buildNote({
                title: "Errands", "#reminder": [ "2099-01-01 15:45 | Tea", "2099-01-02 | Day" ]
            });
            const container = await open(note);
            // The hour hand, then the minute hand.
            const hands = [ ...container.querySelectorAll(".reminder-list-icon") ].map((icon) =>
                [ ...icon.querySelectorAll("rect") ].map((hand) => hand.getAttribute("transform")));
            expect(hands).toEqual([
                [ "rotate(112.5 12 13)", "rotate(270 12 13)" ],
                [ "rotate(225 12 13)", "rotate(180 12 13)" ]
            ]);
        });

    it("offers to add a reminder, not another one, in an empty list", () => {
        const container = renderInto(
            <ReminderList
                items={[]}
                answers={[]}
                now={0}
                zone=""
                isBusy={false}
                onAdd={() => {}}
                onEdit={() => {}}
                onDelete={() => {}}
            />
        );
        expect(container.querySelector("button[name=add-reminder]")?.textContent?.trim())
            .toBe("reminder_dialog.add");
    });

    it("slides from the list to the form and back, the form leaving as it was", async () => {
        const note = buildNote({ title: "Errands", "#reminder": "2099-01-01 09:00 | Walk" });
        const container = await open(note);
        expect(container.querySelector(".slide-current .reminder-list")).not.toBeNull();

        await click(editButton(container));
        expect(container.querySelector(".slide-out-forward .reminder-list")).not.toBeNull();
        expect(container.querySelector(".slide-in-forward .reminder-form")).not.toBeNull();

        await click(container.querySelector(".reminders-dialog-title .icon-action"));
        expect(container.querySelector<HTMLTextAreaElement>(".slide-out-backward textarea")?.value)
            .toBe("Walk");
        expect(container.querySelector(".slide-in-backward .reminder-list")).not.toBeNull();

        // Typing into the form on its way out opens nothing.
        await type(container.querySelector(".slide-out-backward textarea"), "Run");
        expect(titleOf(container)).toBe("reminder_dialog.title");
        expect(container.querySelector(".slide-in-backward .reminder-list")).not.toBeNull();
    });

    it("heads the dialog on a phone, with the buttons of the form and a way back to the list",
        async () => {
            mocks.isPhone = true;
            window.glob.device = "mobile";
            const note = buildNote({ title: "Errands", "#reminder": "2099-01-01 09:00 | Walk" });
            const container = await open(note);
            const header = () => container.querySelector(".modal-mobile-header");
            expect(header()?.querySelector(".reminders-dialog-title")).toBeTruthy();
            expect(header()?.querySelector(".modal-mobile-header-actions")).toBeNull();

            await click(editButton(container));
            const actions = header()?.querySelectorAll(".modal-mobile-header-actions button");
            expect([ ...(actions ?? []) ].map((button) => button.textContent?.trim()))
                .toEqual([ "reminder_dialog.delete", "reminder_dialog.save" ]);
            expect(container.querySelector(".modal-footer")).toBeNull();

            await click(header()?.querySelector(".modal-back-button"));
            expect(titleOf(container)).toBe("reminder_dialog.title");
            await click(editButton(container));
            expect(titleOf(container)).toBe("reminder_dialog.edit_title");
            await act(async () => {
                expect(handleSystemBack()).toBe(true);
            });
            expect(titleOf(container)).toBe("reminder_dialog.title");
        });

    it("deletes a reminder from the list and from its form, which goes back to the list",
        async () => {
            const note = buildNote({
                title: "Errands", "#reminder": [ "2099-01-01 09:00 | One", "2099-01-02 | Two" ]
            });
            const [ one, two ] = note.getOwnedLabels("reminder");
            const container = await open(note);
            const rows = container.querySelectorAll(".reminder-list-item");

            await click(deleteButton(rows[0]));
            await click(editButton(rows[1]));
            await click(buttonWithText(container, "reminder_dialog.delete"));
            expect(removes).toEqual([
                `notes/${note.noteId}/attributes/${one.attributeId}`,
                `notes/${note.noteId}/attributes/${two.attributeId}`
            ]);
            expect(container.querySelector(".reminder-list")).not.toBeNull();
        });

    it("deletes a longhand through the route that removes it, whatever its notices and dates",
        async () => {
            const posts: [ string, unknown ][] = [];
            vi.spyOn(server, "postWithSilentErrors").mockImplementation((async (
                url: string, data?: unknown
            ) => {
                posts.push([ url, data ]);
                return { isRemoved: true };
            }) as typeof server.postWithSilentErrors);
            const cases: Record<string, string>[] = [
                {},
                { "#reminder:notifyBeforeStart": "off" },
                { "#archived": "" },
                { "#recurrence": "RRULE:FREQ=MONTHLY;BYSETPOS=1" },
                { "#startDate": "2099-02-30" }
            ];
            const noteIds: string[] = [];
            for (const labels of cases) {
                const event = buildNote({
                    title: "Meeting", "#reminder": "", "#startDate": "2099-01-01", ...labels
                });
                noteIds.push(event.noteId);
                const container = await open(event);
                const rows = container.querySelectorAll(".reminder-list-item");
                expect(rows, JSON.stringify(labels)).toHaveLength(1);
                await click(deleteButton(rows[0]));
            }
            expect(posts).toEqual(noteIds.map((noteId) => [ "reminders/remove",
                { definition: `reminder:${noteId}`, isUnscheduledIncluded: true } ]));
            expect(puts).toEqual([]);
            expect(removes).toEqual([]);
        });

    it("tells when a longhand was not deleted, and stays on its list", async () => {
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        vi.spyOn(server, "postWithSilentErrors")
            .mockResolvedValueOnce({ isRemoved: false })
            .mockRejectedValueOnce(JSON.stringify({ code: "calendar-labels" }));
        const event = buildNote({
            title: "Meeting", "#reminder": "", "#calendar:startDate": "reminder:description",
            "#reminder:description": "2099-01-01"
        });
        const container = await open(event);
        await click(deleteButton(container));
        expect(showError).toHaveBeenCalledExactlyOnceWith("reminders.delete_changed");
        expect(container.querySelectorAll(".reminder-list-item")).toHaveLength(1);

        showError.mockClear();
        await click(editButton(container));
        await click(buttonWithText(container, "reminder_dialog.delete"));
        expect(showError).toHaveBeenCalledExactlyOnceWith("reminders.delete_failed");
        expect(titleOf(container)).toBe("reminder_dialog.title");
        expect(container.querySelectorAll(".reminder-list-item")).toHaveLength(1);
    });

    it("tells that the longhand's dates are the event's, and refuses dates that do not read",
        async () => {
            const calendar = buildNote({
                title: "Calendar",
                "#reminder(inheritable)": "",
                children: [ {
                    title: "Meeting", "#startDate": "2027-02-30", "#startTime": "10:00"
                } ]
            });
            const event = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
            if (!event) throw new Error("The event was not built.");
            const container = await open(event);
            expect(container.querySelector(".reminder-list-icon.bx-calendar-event")).not.toBeNull();

            await click(editButton(container));
            expect(container.querySelector(".admonition")?.textContent)
                .toBe("reminder_dialog.longhand_notice");
            // A stored start that does not read is shown as it is written, with the message.
            const start = dateField(container, START);
            const save = buttonWithText(container, "reminder_dialog.save");
            expect(textOf(start)).toBe("2027-02-30T10:00");
            expect(messageOf(start)).toBe("date_input.invalid");
            expect(save?.disabled).toBe(true);
            // Typed text that does not read stays, and the draft keeps the stored start.
            await commit(start, "soon");
            expect(messageOf(start)).toBe("date_input.invalid");
            expect(save?.disabled).toBe(true);
            await commit(start, "");
            expect(messageOf(start)).toBe("date_input.date_required");
            await commit(start, "3/20/2027 10:00 AM");
            expect(messageOf(start)).toBeUndefined();
            expect(save?.disabled).toBe(false);
        });

    it("lists the date and the time of an event whose dates do not read, as they are written",
        async () => {
            const event = buildNote({
                title: "Meeting", "#reminder": "",
                "#startDate": "2020-03-20", "#startTime": "10:00", "#endDate": "2020-03-19"
            });
            const container = await open(event);
            expect(container.querySelector(".reminder-list-dates")?.textContent)
                .toBe("2020-03-20 10:00");
        });

    it("offers Off and the calendar's own time for a lead time that the event inherits",
        async () => {
            const calendar = buildNote({
                title: "Calendar",
                "#reminder(inheritable)": "",
                "#reminder:notifyBeforeStart(inheritable)": "15m",
                children: [ {
                    title: "Meeting", "#startDate": "2027-03-20", "#startTime": "10:00"
                } ]
            });
            const event = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
            if (!event) throw new Error("The event was not built.");
            const container = await open(event);
            await click(editButton(container));

            const start = noticeSelect(container);
            if (!start) throw new Error("No list of the start's time.");
            // happy-dom does not follow the option that Preact selects; the locked time is the one
            // enabled beside Off.
            expect([ ...start.options ].filter((option) => !option.disabled)
                .map((option) => option.value)).toEqual([ "off", "15m" ]);

            // The inherited time after Off switches the notification on again, as it was.
            await choose(start, "off");
            await choose(start, "15m");
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(puts).toEqual([]);

            await click(editButton(container));
            const reopened = noticeSelect(container);
            if (!reopened) throw new Error("No list of the start's time.");
            await choose(reopened, "off");
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(puts.map(([ , body ]) => body)).toMatchObject([
                { name: "reminder:notifyBeforeStart", value: "off" }
            ]);
        });

    it("shows an inherited custom time, which a shorter event leaves as it is", async () => {
        const calendar = buildNote({
            title: "Calendar",
            "#reminder(inheritable)": "",
            "#reminder:notifyBeforeStart(inheritable)": "45m",
            "#reminder:notifyBeforeEnd(inheritable)": "45m",
            children: [ {
                title: "Meeting", "#startDate": "2027-03-20", "#startTime": "10:00",
                "#endTime": "12:00"
            } ]
        });
        const event = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
        if (!event) throw new Error("The event was not built.");
        const container = await open(event);
        await click(editButton(container));

        const end = dateField(container, END);
        expect(textOf(end)).toBe("03/20/2027, 12:00 PM");
        await commit(end, "3/20/2027 10:20 AM");
        for (const label of [ START, END ]) {
            await activate(dateField(container, label));
            // The duration field of a custom time is a row nested under Notify, beside its label.
            const row = customRow(container);
            expect(row?.querySelector(".tn-card-option-title")?.textContent, label)
                .toBe("reminders.remind_before");
            expect(row?.classList.contains("tn-card-option-wide"), label).toBe(false);
            // Both rows tell why the time can't change.
            const notify = noticeSelect(container)?.closest(".tn-card-option");
            expect([ notify?.getAttribute("title"), row?.getAttribute("title") ], label).toEqual([
                "calendar.reminders.inherited_hint", "calendar.reminders.inherited_hint"
            ]);
            const amount = amountOf(row);
            expect(amount?.value, label).toBe("45");
            expect(amount?.disabled, label).toBe(true);
            expect(row?.querySelector("select")?.disabled, label).toBe(true);
            expect(row?.querySelector("button")?.disabled, label).toBe(true);
        }
    });

    it("sets each notification to a preset or to a custom time", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2099-01-01 09:00 -> 12:00 | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        const start = noticeSelect(container);
        if (!start) throw new Error("No list of the start's time.");

        await choose(start, "custom");
        // Custom starts from 1 minute, the shortest time of the duration field.
        expect(amountOf(customRow(container))?.value).toBe("1");
        await choose(start, "15m");
        expect(customRow(container)).toBeNull();
        // Custom switches on the end notification, which was off.
        await activate(dateField(container, END));
        const end = noticeSelect(container);
        if (!end) throw new Error("No list of the end's time.");
        await choose(end, "custom");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2099-01-01 09:00 -> 12:00 notifyBeforeStart=15m notifyBeforeEnd=1m | Talk" }
        ]);
    });

    it("edits a custom time in minutes, hours or days, up to the limit of its notification",
        async () => {
            const note = buildNote({
                title: "Errands",
                "#reminder": "2099-01-01 09:00 -> 09:45 notifyBeforeStart=90m notifyBeforeEnd=20m"
            });
            const container = await open(note);
            await click(editButton(container));
            // A lead time has no month.
            expect(unitsOf(customRow(container)))
                .toEqual([ [ "minutes", false ], [ "hours", false ], [ "days", false ] ]);
            expect(amountOf(customRow(container))?.value).toBe("90");
            expect(amountOf(customRow(container))?.getAttribute("aria-label"))
                .toBe("reminders.remind_before");
            // 60 minutes stay in minutes, rather than turning into an hour.
            await type(amountOf(customRow(container)), "60");
            expect(amountOf(customRow(container))?.value).toBe("60");
            const unit = customRow(container)?.querySelector("select");
            if (!unit) throw new Error("No unit of the custom time.");
            await choose(unit, "days");
            expect(amountOf(customRow(container))?.value).toBe("60");

            // The time of the end stays within the 45 minutes of the event.
            await activate(dateField(container, END));
            expect(unitsOf(customRow(container)))
                .toEqual([ [ "minutes", false ], [ "hours", true ], [ "days", true ] ]);
            await type(amountOf(customRow(container)), "50");
            expect(amountOf(customRow(container))?.value).toBe("45");
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(puts.map(([ , body ]) => body)).toMatchObject([
                { value: "2099-01-01 09:00 -> 09:45 notifyBeforeStart=60d notifyBeforeEnd=45m" }
            ]);
        });

    it("shows the time of each notification in the card of its own field", async () => {
        const note = buildNote({
            title: "Errands",
            "#reminder": "2099-01-01 09:00 -> 12:00 notifyBeforeStart=45m notifyBeforeEnd=15m"
        });
        const container = await open(note);
        await click(editButton(container));
        // 45 minutes is a custom time, and 15 minutes a preset.
        expect(customRow(container)).not.toBeNull();
        await activate(dateField(container, END));
        expect(customRow(container)).toBeNull();
    });

    it("cuts the time of the end notification to an event that a new end shortens", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2099-01-01 10:00 -> 12:00 notifyBeforeEnd=1h | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        await commit(dateField(container, END), "1/1/2099 10:20 AM");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2099-01-01 10:00 -> 10:20 notifyBeforeEnd=20m | Talk" }
        ]);
    });

    it("moves the end with the start, and keeps the end from coming before the start",
        async () => {
            const note = buildNote({ title: "Errands", "#reminder": "2099-01-01 22:00 -> 01:00" });
            const container = await open(note);
            await click(editButton(container));
            const start = dateField(container, START);
            const end = dateField(container, END);
            // An end time before the start is on the next day.
            expect(textOf(end)).toBe("01/02/2099, 1:00 AM");

            await commit(start, "1/3/2099 9:00 PM");
            expect(textOf(end)).toBe("01/04/2099, 12:00 AM");
            await commit(end, "1/3/2099 8:00 PM");
            expect(messageOf(end)).toBe("date_input.before_min");
            // The calendar of the start still marks the day of an end whose time fails.
            expect(calendarMarks(container).end).toEqual([ "2099-01-03" ]);
            // An end without a time lasts until the end of its day.
            await commit(end, "1/5/2099");
            expect(messageOf(end)).toBeUndefined();
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(puts.map(([ , body ]) => body)).toMatchObject([
                { value: "2099-01-03 21:00 -> 2099-01-05" }
            ]);
        });

    it("removes the end of a reminder whose end field is emptied", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2099-01-01 09:00 -> 2099-01-02 12:00 | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        await commit(dateField(container, END), "");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2099-01-01 09:00 | Talk" }
        ]);
    });

    it("keeps Save disabled while a date field refuses its text", async () => {
        const note = buildNote({ title: "Errands", "#reminder": "2099-01-01 09:00 | Talk" });
        const container = await open(note);
        await click(editButton(container));
        const start = dateField(container, START);
        const end = dateField(container, END);
        const save = buttonWithText(container, "reminder_dialog.save");

        await commit(start, "soon");
        expect(save?.disabled).toBe(true);
        // The calendar of the end leaves out a start whose text does not read, and keeps the
        // days before the stored start disabled.
        await activate(end);
        expect(calendarMarks(container).start).toEqual([]);
        expect(isDisabled(calendarDay(container, "2098-12-31"))).toBe(true);
        await commit(start, "");
        expect(save?.disabled).toBe(true);
        await commit(start, "1/1/2099 9:00 AM");
        await commit(end, "1/1/2099 8:00 AM");
        expect(messageOf(end)).toBe("date_input.before_min");
        expect(save?.disabled).toBe(true);

        await commit(end, "1/1/2099 10:00 AM");
        expect(save?.disabled).toBe(false);
        await click(save);
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2099-01-01 09:00 -> 10:00 | Talk" }
        ]);
    });

    it("marks the range in the calendar of either field, and moves its month on the wheel",
        async () => {
            const container = await renderForm({
                ...createNewDraft(0), startDate: "2099-01-03", startTime: "21:00",
                endDate: "2099-01-04", endTime: "00:00"
            });
            expect(calendarMarks(container)).toEqual(
                { active: [ "2099-01-03" ], start: [ "2099-01-03" ], end: [ "2099-01-04" ] });
            await activate(dateField(container, END));
            expect(calendarMarks(container)).toEqual(
                { active: [ "2099-01-04" ], start: [ "2099-01-03" ], end: [ "2099-01-04" ] });
            expect(calendarDay(container, "2099-02-20")).toBeUndefined();
            expect(wheel(calendarDay(container, "2099-01-10")).defaultPrevented).toBe(true);
            expect(calendarDay(container, "2099-02-20")).toBeDefined();
        });

    it("nests the fields of the rule under Repeats, and saves the rule in the shorthand",
        async () => {
            const note = buildNote({
                title: "Errands", "#reminder": "2099-01-01 09:00 RRULE:FREQ=DAILY | Walk"
            });
            const container = await open(note);
            await click(editButton(container));
            expect(formParts(container)[1]).toEqual([
                "calendar.recurrence.repeats", "calendar.recurrence.repeat_every",
                "calendar.recurrence.ends", "reminder_dialog.notify"
            ]);
            const repeats = rowTitled(container, "calendar.recurrence.repeats")
                .querySelector("select");
            if (!repeats) throw new Error("No list of the frequencies.");
            await choose(repeats, "WEEKLY");
            const days = rowTitled(container, "calendar.recurrence.on_days");
            expect(days.classList.contains("tn-card-section-nested")).toBe(true);
            await click(days.querySelector("button"));
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(puts.map(([ , body ]) => body)).toMatchObject([
                { name: "reminder", value: "2099-01-01 09:00 RRULE:FREQ=WEEKLY;BYDAY=MO | Walk" }
            ]);
        });

    it("tells under Repeats that reminders can't follow the rule", () => {
        const container = renderInto(
            <ReminderForm
                item={null} reminderClass="reminder" draft={createNewDraft(0)}
                fault="unsupported-rule" onChange={() => {}} onFieldCheck={() => {}}
            />
        );
        expect(container.querySelector(".form-field-error")?.textContent)
            .toBe("reminder_dialog.unsupported_rule");
    });

    it("saves nothing for a form left as it was", async () => {
        const note = buildNote({ title: "Errands", "#reminder": "2099-01-01 09:00 | Same" });
        const container = await open(note);
        await click(editButton(container));
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts).toEqual([]);
        expect(container.querySelector(".reminder-list")).not.toBeNull();
    });
});

describe("RemindersDialog on the due date of a task", () => {
    it("offers the class for a new reminder, and shows the fields that the class has", async () => {
        const note = buildNote({ title: "Plain" });
        const container = await open(note);
        expect(classChoice(container)).toEqual([
            [ "reminder_classes.reminder.name", "true" ], [ "reminder_classes.due.name", "false" ]
        ]);

        await pickClass(container, "due");
        expect(classChoice(container)).toEqual([
            [ "reminder_classes.reminder.name", "false" ], [ "reminder_classes.due.name", "true" ]
        ]);
        expect(titleOf(container)).toBe("reminder_classes.due.new_title");
        expect(formParts(container)).toEqual([
            CLASS_CHOICE,
            "reminder-dates",
            [ "calendar.recurrence.repeats", "reminder_classes.due.notify" ],
            "reminder-form-description",
            [ "reminder_dialog.more_options" ]
        ]);
        // One field, for the whole next day.
        expect([ ...container.querySelectorAll(".reminder-dates label") ]
            .map((label) => label.textContent)).toEqual([ DUE ]);
        expect(container.querySelectorAll(".reminder-dates .picker-input")).toHaveLength(1);
        expect(textOf(dateField(container, DUE))).toBe("03/17/2027");
        expect(noticeSelect(container)?.options[1]?.textContent)
            .toBe("reminder_classes.due.at_start");
        await click(container.querySelector(".tn-card-expandable"));
        expect([ ...container.querySelectorAll(
            ".tn-card:last-child .tn-card-section-nested .tn-card-option-title") ]
            .map((title) => title.textContent))
            .toEqual([ "reminders.priority", "reminders.request_reschedule" ]);

        await commit(dateField(container, DUE), "3/20/2027 5:00 PM");
        await type(container.querySelector("textarea"), "Pay the invoice");
        await click(buttonWithText(container, "reminder_dialog.create"));
        expect(puts).toEqual([ [ `notes/${note.noteId}/attribute`, {
            attributeId: undefined, type: "label", name: "due",
            value: "2027-03-20 17:00 | Pay the invoice", isInheritable: false
        } ] ]);
    });

    for (const device of [ "desktop", "mobile" ] as const) {
        it(`leaves no say to an end that the class hides, on ${device}`, async () => {
            window.glob.device = device;
            const container = await open(buildNote({ title: "Plain" }));
            const save = () => buttonWithText(container, "reminder_dialog.create");
            if (device === "desktop") {
                // An end that was picked marks nothing in the calendar of the due date.
                await activate(dateField(container, END));
                await click(calendarDay(container, "2027-03-23"));
                expect(calendarMarks(container).active).toEqual([ "2027-03-23" ]);
                await pickClass(container, "due");
                expect(calendarMarks(container).end).toEqual([]);
                await pickClass(container, "reminder");
                await commit(dateField(container, END), "soon");
                expect(save()?.disabled).toBe(true);
            }

            await pickClass(container, "due");
            expect(save()?.disabled).toBe(false);
            if (device === "desktop") {
                // The calendar edits the due date, though the end was the active field.
                expect(isActive(dateField(container, DUE))).toBe(true);
                expect(calendarMarks(container))
                    .toEqual({ active: [ "2027-03-17" ], start: [ "2027-03-17" ], end: [] });
                await click(calendarDay(container, "2027-03-22"));
                expect(textOf(dateField(container, DUE))).toBe("03/22/2027");
            }

            // Back, the end is empty and valid, also in the calendar that edits it.
            await pickClass(container, "reminder");
            expect(save()?.disabled).toBe(false);
            if (device === "desktop") {
                const end = dateField(container, END);
                await activate(end);
                expect(textOf(end)).toBe("");
                expect(calendarMarks(container).active).toEqual([]);
            }
            await pickClass(container, "due");
            await click(save());
            expect(puts.map(([ , body ]) => body)).toMatchObject([
                { name: "due", value: device === "desktop" ? "2027-03-22" : "2027-03-17" }
            ]);
        });
    }

    it("opens on the longhand of the due date, whose dates are those of the task", async () => {
        const task = buildNote({
            title: "Collect the parcel", "#dueDate": "2027-03-17", "#due": "",
            "#startDate": "2027-03-16", "#reminder": ""
        });
        const container = await open(task, "longhand:due");
        expect(titleOf(container)).toBe("reminder_classes.due.edit_title");
        expect(container.querySelector(".reminder-form-class")).toBeNull();
        expect(container.querySelector(".admonition")?.textContent)
            .toBe("reminder_classes.due.longhand_notice");
        await commit(dateField(container, DUE), "3/18/2027");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { name: "dueDate", value: "2027-03-18" }
        ]);
        expect(container.querySelector(".reminder-form")).toBeNull();
    });

    it("lists each class with its icon and its badge, and asks again at a change of the status",
        async () => {
            const task = buildNote({
                title: "Collect the parcel", "#dueDate": "2027-03-17", "#startDate": "2027-03-16",
                "#due": [ "", "2027-03-20 | Pay the invoice", "2027-03-21 notifyBeforeStart=off",
                    "tomorrow" ],
                "#reminder": [ "", "2027-03-19 10:00 | Call" ]
            });
            const [ , shorthand ] = task.getOwnedLabels("due");
            answers = [
                { attributeId: null, notifyBefore: "start", answer: "dismissed",
                    occurrence: "2027-03-16" },
                { class: "due", attributeId: null, notifyBefore: "start", answer: "suppressed" },
                { class: "due", attributeId: shorthand.attributeId, notifyBefore: "start",
                    answer: "suppressed" }
            ];
            const { container, host } = await openWithHost(task);
            const rows = () => [ ...container.querySelectorAll(".reminder-list-item") ];
            expect(rows().map(describeRow)).toEqual([
                "dates badges(reminder-badge-dismissed)",
                "dates badges(reminder-badge-class,reminder-badge-suppressed)",
                "dates description(Pay the invoice)"
                    + " badges(reminder-badge-class,reminder-badge-suppressed)",
                "dates badges(reminder-badge-class)",
                "dates badges(reminder-badge-class,reminder-badge-invalid)",
                "dates description(Call)"
            ]);
            const iconOf = (row: Element) =>
                row.querySelector(".reminder-list-icon")?.className.match(/bx-[\w-]+/)?.[0];
            expect(rows().map(iconOf)).toEqual([
                "bx-calendar-event", "bx-calendar-check", "bx-calendar-check", "bx-alarm-off",
                "bx-error-circle", undefined
            ]);
            expect(rows()[3].querySelector(".reminder-list-icon")?.getAttribute("title"))
                .toBe("reminder_classes.due.notifications_off");
            expect(rows()[1].querySelector(".reminder-badge-class")?.textContent?.trim())
                .toBe("reminder_classes.due.name");
            expect(await tooltipOf(rows()[1].querySelector(".reminder-badge-suppressed")))
                .toBe("reminder_classes.due.task_closed_hint");
            expect(await tooltipOf(rows()[4].querySelector(".reminder-badge-invalid")))
                .toBe("reminder_dialog.invalid_hint|#due");

            // A new definition of the task state changes no label of the task.
            const countRequests = () => vi.mocked(server.getWithSilentErrors).mock.calls.length;
            const countSuppressed = () =>
                container.querySelectorAll(".reminder-badge-suppressed").length;
            const report = (noteIds: string[] | null) => act(async () => {
                await host.handleEventInChildren("reminderStatusChanged", { noteIds });
            });
            const requests = countRequests();
            await report([ "anotherNote" ]);
            expect(countRequests()).toBe(requests);
            answers = [];
            await report([ "anotherNote", task.noteId ]);
            await vi.waitFor(() => expect(countSuppressed()).toBe(0));
            answers = [ { class: "due", attributeId: null, notifyBefore: "start",
                answer: "suppressed" } ];
            await report(null);
            await vi.waitFor(() => expect(countSuppressed()).toBe(1));
            expect(countRequests()).toBe(requests + 2);

            // Without an answer, the list claims no state.
            vi.mocked(server.getWithSilentErrors).mockRejectedValueOnce(new Error("offline"));
            await report(null);
            await vi.waitFor(() => expect(countSuppressed()).toBe(0));
            expect(rows()).toHaveLength(6);
        });
});

describe("the next date in the list", () => {
    it("is the start of a due date also where its rule leaves the start out", async () => {
        // 17 March 2027 is a Wednesday.
        const value = "2027-03-17 RRULE:FREQ=WEEKLY;BYDAY=MO";
        const container = await open(
            buildNote({ title: "Bins", "#due": value, "#reminder": value }));
        expect([ ...container.querySelectorAll(".reminder-list-repeats") ]
            .map((line) => line.textContent?.split(" • ")[1])).toEqual([
            "reminder_dialog.next|Mar 17, 2027", "reminder_dialog.next|Mar 22, 2027"
        ]);
    });
});

describe("RescheduleReminderDialog", () => {
    beforeEach(() => {
        // The specs dispatch `hidden.bs.modal` themselves: Bootstrap ends its transitions on timers.
        vi.spyOn(BootstrapModal.prototype, "show").mockImplementation(() => {});
        vi.spyOn(BootstrapModal.prototype, "hide").mockImplementation(() => {});
    });

    it("asks for the dates under a switch that is on, with an empty end that keeps the length, "
        + "and sends the start", async () => {
        const { container, offer } = renderReschedule();
        // An open popup, such as the panel of the bell where Dismiss was pressed.
        const closePopup = vi.fn();
        const unregister = registerOpenPopup(closePopup);
        const options = await offer();
        unregister();
        expect(closePopup).toHaveBeenCalledOnce();
        expect(container.querySelector(".modal-title")?.textContent)
            .toBe("reminders.reschedule_title");
        expect(dialogParts(container)).toEqual([ [ "reminder_dialog.renew_schedule" ],
            "reminder-form reminder-form-desktop" ]);
        expect(renewSwitch(container).checked).toBe(true);
        expect(container.querySelector(".reschedule-dialog .tn-card-option-label")
            ?.getAttribute("for")).toBe(renewSwitch(container).id);
        expect(formParts(container)).toEqual([ "reminder-dates" ]);
        expect(container.querySelector(".admonition")).toBeNull();
        expect([ ...container.querySelectorAll(".modal-footer button") ]
            .map((button) => button.textContent?.trim()))
            .toEqual([ "reminder_dialog.save" ]);
        const start = dateField(container, START);
        const end = dateField(container, END);
        expect([ textOf(start), textOf(end), placeholderOf(end) ])
            .toEqual([ "03/20/2027, 9:00 AM", "", "03/20/2027, 12:00 PM" ]);

        // The placeholder follows the start, and the end stays empty.
        await click(calendarDay(container, "2027-03-22"));
        await click(container.querySelector(
            ".reminder-dates .calendar-time-hours [data-picker-offset='10']"));
        expect([ textOf(start), textOf(end), placeholderOf(end) ])
            .toEqual([ "03/22/2027, 10:00 AM", "", "03/22/2027, 1:00 PM" ]);
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(options.onSave).toHaveBeenCalledExactlyOnceWith({ start: "2027-03-22 10:00" });
        expect(container.querySelector(".reminder-form")).toBeNull();
        expect(options.onClosed).not.toHaveBeenCalled();
        await hide(container);
        expect(options.onClosed).toHaveBeenCalledOnce();
    });

    it("sends an end that is set, and stays open while the dates are refused", async () => {
        const { container, offer } = renderReschedule();
        const onSave = vi.fn(async (_dates: RescheduleDates | null) => false);
        await offer({ onSave });
        await commit(dateField(container, END), "3/20/2027 1:00 PM");
        const save = buttonWithText(container, "reminder_dialog.save");
        await click(save);
        expect(onSave).toHaveBeenLastCalledWith({ start: "2027-03-20 09:00", end: "13:00" });
        expect(container.querySelector(".reminder-form")).not.toBeNull();
        expect(save?.disabled).toBe(false);

        onSave.mockResolvedValueOnce(true);
        await click(save);
        expect(onSave).toHaveBeenCalledTimes(2);
        expect(container.querySelector(".reminder-form")).toBeNull();
    });

    it("tells that a calendar entry moves, and sends no dates for the dates that it offered",
        async () => {
            const { container, offer } = renderReschedule();
            const options = await offer({ isEntryDate: true });
            expect(container.querySelector(".admonition")?.textContent)
                .toBe("reminder_dialog.longhand_notice");
            // A start picked and picked back, and an end set and cleared.
            await click(calendarDay(container, "2027-03-22"));
            await click(calendarDay(container, "2027-03-20"));
            const end = dateField(container, END);
            await activate(end);
            await commit(end, "3/21/2027 1:00 PM");
            await click(clearButton(container));
            expect([ textOf(end), placeholderOf(end) ]).toEqual([ "", "03/20/2027, 12:00 PM" ]);

            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(options.onSave).toHaveBeenCalledExactlyOnceWith(null);
            expect(container.querySelector(".reminder-form")).toBeNull();
            await hide(container);
            expect(options.onClosed).toHaveBeenCalledOnce();
        });

    it("hides the other controls while the switch is off, and sends no dates then", async () => {
        const { container, offer } = renderReschedule();
        const options = await offer({ isEntryDate: true });
        const save = buttonWithText(container, "reminder_dialog.save");
        await click(calendarDay(container, "2027-03-22"));

        await flip(renewSwitch(container));
        expect(renewSwitch(container).checked).toBe(false);
        expect(dialogParts(container)).toEqual([ [ "reminder_dialog.renew_schedule" ] ]);
        expect(container.querySelector(".admonition")).toBeNull();

        // Back on, the fields show the dates of the draft again.
        await flip(renewSwitch(container));
        expect(textOf(dateField(container, START))).toBe("03/22/2027, 9:00 AM");
        expect(container.querySelector(".admonition")).not.toBeNull();

        // A field that refuses its text keeps Save disabled while the switch is on.
        await commit(dateField(container, START), "soon");
        expect(save?.disabled).toBe(true);
        await flip(renewSwitch(container));
        expect(save?.disabled).toBe(false);
        await click(save);
        expect(options.onSave).toHaveBeenCalledExactlyOnceWith(null);
        expect(container.querySelector(".reschedule-dialog")).toBeNull();

        // The next reschedule starts with the switch on.
        await hide(container);
        await offer();
        expect(renewSwitch(container).checked).toBe(true);
    });

    it("keeps a card for each date on mobile, with the placeholder of the end", async () => {
        window.glob.device = "mobile";
        const { container, offer } = renderReschedule();
        await offer();
        expect(dialogParts(container)).toEqual([ [ "reminder_dialog.renew_schedule" ],
            "reminder-form" ]);
        expect(formParts(container)).toEqual([ [ START ], [ END ] ]);
        const [ start, end, ...others ] = container
            .querySelectorAll<HTMLInputElement>(".picker-input input");
        expect(others).toEqual([]);
        expect([ textOf(start), textOf(end), placeholderOf(end) ])
            .toEqual([ "03/20/2027, 9:00 AM", "", "03/20/2027, 12:00 PM" ]);
    });

    it("asks for the start alone for a due date, whose task moves", async () => {
        const { container, offer } = renderReschedule();
        const options = await offer({
            reminderClass: "due", start: "2027-03-20", end: undefined, isEntryDate: true
        });
        expect(container.querySelector(".admonition")?.textContent)
            .toBe("reminder_classes.due.longhand_notice");
        expect(container.querySelectorAll(".reminder-dates .picker-input")).toHaveLength(1);
        expect(textOf(dateField(container, DUE))).toBe("03/20/2027");
        await click(calendarDay(container, "2027-03-22"));
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(options.onSave).toHaveBeenCalledExactlyOnceWith({ start: "2027-03-22" });

        // An end that did not read in the reschedule of an event has no say here.
        await hide(container);
        await offer();
        await commit(dateField(container, END), "soon");
        expect(buttonWithText(container, "reminder_dialog.save")?.disabled).toBe(true);
        await offer({ reminderClass: "due", start: "2027-03-20", end: undefined });
        expect(container.querySelector(".admonition")).toBeNull();
        expect(buttonWithText(container, "reminder_dialog.save")?.disabled).toBe(false);
    });

    it("closes the open reschedule for a new one, and opens nothing for dates that do not read",
        async () => {
            const { container, offer } = renderReschedule();
            const first = await offer();
            // An end typed and not committed is not kept for the next reschedule.
            await type(dateField(container, END), "3/21/2027 1:00 PM");
            const second = await offer({ start: "2027-04-01", end: "2027-04-03" });
            expect(first.onClosed).toHaveBeenCalledOnce();
            expect(textOf(dateField(container, START))).toBe("04/01/2027");
            expect(textOf(dateField(container, END))).toBe("");
            expect(placeholderOf(dateField(container, END))).toBe("04/03/2027");
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(second.onSave).toHaveBeenCalledExactlyOnceWith(null);

            const unreadable = await offer({ start: "soon" });
            expect(second.onClosed).toHaveBeenCalledOnce();
            expect(unreadable.onClosed).toHaveBeenCalledOnce();
            expect(container.querySelector(".reminder-form")).toBeNull();
        });

    it("leaves the next reschedule open and ready when the request of a closed one ends",
        async () => {
            const { container, offer } = renderReschedule();
            let finish: (isDone: boolean) => void = () => {};
            const onSave = vi.fn(() => new Promise<boolean>((resolve) => {
                finish = resolve;
            }));
            await offer({ onSave });
            await click(calendarDay(container, "2027-03-22"));
            await click(buttonWithText(container, "reminder_dialog.save"));
            expect(onSave).toHaveBeenCalledOnce();
            await hide(container);

            await offer({ start: "2027-04-01 09:00" });
            expect(buttonWithText(container, "reminder_dialog.save")?.disabled).toBe(false);
            await click(calendarDay(container, "2027-04-02"));
            await act(async () => {
                finish(true);
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(buttonWithText(container, "reminder_dialog.save")?.disabled).toBe(false);
            expect(textOf(dateField(container, START))).toBe("04/02/2027, 9:00 AM");
        });
});

async function open(note: FNote, reminderId?: string) {
    return (await openWithHost(note, reminderId)).container;
}

/** Opens the reminders dialog as `open()` does, and gives the component that hears its events. */
async function openWithHost(note: FNote, reminderId?: string) {
    const host = new Component();
    const container = renderInto(
        <ParentComponent.Provider value={host}>
            <RemindersDialog />
        </ParentComponent.Provider>
    );
    await act(async () => {
        await host.handleEventInChildren("showReminderDialog", { noteId: note.noteId, reminderId });
    });
    return { container, host };
}

/**
 * Renders the form of a new reminder in a host that keeps the draft, without the dialog, whose
 * focus trap moves the focus once the dialog has opened.
 */
async function renderForm(draft: ReminderFormDraft) {
    function Host() {
        const [ current, setCurrent ] = useState(draft);
        return (
            <ReminderForm
                item={null} reminderClass="reminder" draft={current} fault={null}
                onChange={setCurrent} onFieldCheck={() => {}}
            />
        );
    }
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(<Host />);
    });
    if (!container) throw new Error("The form was not rendered.");
    return container;
}

/** Renders the reschedule dialog, with a function that opens it for an offer. */
function renderReschedule() {
    const host = new Component();
    const container = renderInto(
        <ParentComponent.Provider value={host}>
            <RescheduleReminderDialog />
        </ParentComponent.Provider>
    );
    async function offer(options: Partial<RescheduleDialogOptions> = {}) {
        const opened: RescheduleDialogOptions = {
            reminderClass: "reminder",
            start: "2027-03-20 09:00",
            end: "12:00",
            isEntryDate: false,
            onSave: vi.fn(async () => true),
            onClosed: vi.fn(),
            ...options
        };
        await act(async () => {
            await host.handleEventInChildren("showRescheduleReminderDialog", opened);
        });
        return opened;
    }
    return { container, offer };
}

/** Ends the hiding of the dialog, as Bootstrap does after its transition. */
async function hide(container: HTMLElement) {
    await act(async () => {
        container.querySelector(".modal")?.dispatchEvent(new Event("hidden.bs.modal"));
    });
}

function titleOf(container: HTMLElement) {
    return container.querySelector(".reminders-dialog-title")?.textContent;
}

/** The lines of a row in their order: the dates, the rule, the description, the badges. */
function describeRow(row: Element) {
    const lines = [ ...row.querySelectorAll(".reminder-list-text > :not(.reminder-list-icon)") ];
    return lines.map((line) => {
        if (line.matches(".reminder-list-badges")) {
            const badges = [ ...line.querySelectorAll(".ext-badge") ].map((badge) =>
                [ ...badge.classList ].find((name) => name.startsWith("reminder-badge-")));
            return `badges(${badges.join(",")})`;
        }
        if (line.matches(".reminder-list-description")) {
            return `description(${line.textContent})`;
        }
        if (line.matches(".reminder-list-dates")) {
            return "dates";
        }
        return line.matches(".reminder-list-repeats") ? "repeats" : line.className;
    }).join(" ");
}

/** The text of the tooltip of a badge. */
async function tooltipOf(badge: Element | null) {
    const tooltip = await vi.waitFor(() => {
        const instance = badge && Tooltip.getInstance(badge);
        expect(instance).toBeTruthy();
        return instance;
    });
    act(() => tooltip?.show());
    const text = document.querySelector(".tooltip-inner")?.textContent?.replace(/\s/g, " ");
    act(() => tooltip?.hide());
    return text;
}

/** The text field of the date labeled `label`, found through the label's `for`. */
function dateField(container: HTMLElement, label: string) {
    const element = [ ...container.querySelectorAll("label") ]
        .find((candidate) => candidate.textContent === label);
    const id = element?.htmlFor;
    const field = id ? container.querySelector<HTMLInputElement>(`input[id="${id}"]`) : null;
    if (!field) throw new Error(`No field is labeled ${label}.`);
    return field;
}

/** Focuses a date field, which gives it the calendar of the desktop layout. */
async function activate(field: HTMLInputElement) {
    await act(async () => field.focus());
}

/** Whether the calendar edits the date field. */
function isActive(field: HTMLInputElement) {
    return !!field.closest(".picker-input")?.classList.contains("picker-input-active");
}

/** The text of a date field, with the narrow no-break space of US English as a space. */
function textOf(field: HTMLInputElement) {
    return field.value.replace(/\s/g, " ");
}

/** The placeholder of a date field, as `textOf()` gives its text. */
function placeholderOf(field: HTMLInputElement) {
    return field.placeholder.replace(/\s/g, " ");
}

function messageOf(field: HTMLInputElement) {
    return field.closest(".picker-input")?.querySelector(".picker-input-message")?.textContent;
}

function hasTime(field: HTMLInputElement) {
    return !!field.closest(".date-input")?.classList.contains("has-time");
}

/** Types `text` into a date field and commits it with Enter. */
async function commit(field: HTMLInputElement, text: string) {
    await type(field, text);
    await act(async () => {
        field.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Enter", bubbles: true, cancelable: true
        }));
    });
}

/** The day `date` in the calendar of the form. */
function calendarDay(container: HTMLElement, date: string) {
    return [ ...container.querySelectorAll(`.reminder-dates [data-calendar-date="${date}"]`) ]
        .find((day) => !day.closest("[inert]"));
}

function isDisabled(day: Element | undefined) {
    return !!day?.classList.contains("calendar-date-disabled");
}

/** The day picked and the days that end the range in the calendar of the form. */
function calendarMarks(container: HTMLElement) {
    const days = (className: string) =>
        [ ...container.querySelectorAll(`.reminder-dates .${className}`) ]
            .filter((day) => !day.closest("[inert]"))
            .map((day) => day.getAttribute("data-calendar-date"));
    return {
        active: days("calendar-date-active"),
        start: days("calendar-date-range-start"),
        end: days("calendar-date-range-end")
    };
}

function clearButton(container: HTMLElement) {
    return container.querySelector(".reminder-dates [data-picker-button='clear']");
}

/** Turns the wheel one notch down over `target`, and returns the event. */
function wheel(target: Element | undefined) {
    if (!target) throw new Error("Nothing to turn the wheel over.");
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 });
    Object.defineProperty(event, "timeStamp", { value: 1000 });
    act(() => {
        target.dispatchEvent(event);
    });
    return event;
}

/** The parts of the form in their order: a card as the titles of its rows, else its class. */
function formParts(container: HTMLElement) {
    return partsOf(container.querySelector(".reminder-form"));
}

/** The parts of the reschedule dialog, as `formParts()` gives them. */
function dialogParts(container: HTMLElement) {
    return partsOf(container.querySelector(".reschedule-dialog"));
}

function partsOf(element: Element | null) {
    return [ ...element?.children ?? [] ].map((part) => part.matches(".tn-card")
        ? [ ...part.querySelectorAll(".tn-card-option-title, .tn-card-expandable-label") ]
            .map((title) => title.textContent)
        : part.className);
}

/** The buttons of the choice of the class, each with whether it is pressed. */
function classChoice(container: HTMLElement) {
    return [ ...container.querySelectorAll(".reminder-form-class button") ]
        .map((button) => [ button.textContent?.trim(), button.getAttribute("aria-pressed") ]);
}

async function pickClass(container: HTMLElement, reminderClass: string) {
    await click([ ...container.querySelectorAll(".reminder-form-class button") ].find((button) =>
        button.textContent?.trim() === `reminder_classes.${reminderClass}.name`));
}

/** The switch of the reschedule dialog that renews the schedule. */
function renewSwitch(container: HTMLElement) {
    const toggle = container.querySelector<HTMLInputElement>(
        ".reschedule-dialog input.switch-toggle");
    if (!toggle) throw new Error("No switch renews the schedule.");
    return toggle;
}

/** Flips a switch, as a press on it does. */
async function flip(toggle: HTMLInputElement) {
    await act(async () => {
        toggle.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

/** The card of the start or of the end, whichever field the calendar edits. */
function edgeCard(container: HTMLElement) {
    return container.querySelector(".reminder-form > .tn-card");
}

/** The row of the form titled `title`. */
function rowTitled(container: HTMLElement, title: string) {
    const rows = [ ...container.querySelectorAll(".reminder-form .tn-card-option") ];
    const row = rows.find((candidate) =>
        candidate.querySelector(".tn-card-option-title")?.textContent === title);
    if (!row) throw new Error(`No row is titled ${title}.`);
    return row;
}

/** The titles of the rows of the notifications. */
const NOTICE_TITLES = [
    "reminder_dialog.notify", "reminder_dialog.notify_at_end", "reminder_classes.due.notify"
];

/** The row of the notification in the card of the start or of the end. */
function noticeRow(container: HTMLElement) {
    return [ ...edgeCard(container)?.querySelectorAll(".tn-card-option") ?? [] ]
        .find((row) => NOTICE_TITLES.includes(
            row.querySelector(".tn-card-option-title")?.textContent ?? ""));
}

/** The list of the time of the notification in the card of the start or of the end. */
function noticeSelect(container: HTMLElement) {
    return noticeRow(container)?.querySelector<HTMLSelectElement>("select");
}

/** The row of the duration field of a custom time, nested under the notification's row. */
function customRow(container: HTMLElement) {
    const next = noticeRow(container)?.nextElementSibling;
    return next?.matches(".tn-card-section-nested") ? next : null;
}

/** The number box of the duration field in `row`. */
function amountOf(row: Element | null | undefined) {
    return row?.querySelector<HTMLInputElement>(".duration-input-amount") ?? null;
}

/** The units of the duration field in `row`, each with whether it is disabled. */
function unitsOf(row: Element | null | undefined) {
    return [ ...row?.querySelector("select")?.options ?? [] ]
        .map((option) => [ option.value, option.disabled ]);
}

function buttonWithText(container: HTMLElement, text: string) {
    return [ ...container.querySelectorAll<HTMLButtonElement>("button") ]
        .find((button) => button.textContent?.trim() === text);
}

/** The Edit button of a row: an action button, named by its tooltip and found by its icon. */
function editButton(scope: Element) {
    return scope.querySelector<HTMLButtonElement>("button.bx-edit");
}

function deleteButton(scope: Element) {
    return scope.querySelector<HTMLButtonElement>("button.bx-trash");
}

/** Clicks `element`, and waits for the requests that the click sends. */
async function click(element: Element | null | undefined) {
    if (!element) throw new Error("Nothing to click.");
    await act(async () => {
        element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

/** Sets the value of a list or of a number box, as a pick or a step of its spinner does. */
async function choose(field: HTMLSelectElement | HTMLInputElement, value: string) {
    await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

async function type(field: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
    if (!field) throw new Error("No field to type into.");
    await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}
