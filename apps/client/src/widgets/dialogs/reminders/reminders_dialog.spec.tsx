import type { ReminderNoteAnswer } from "@triliumnext/commons/src/lib/reminders/api.js";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import options from "../../../services/options";
import server from "../../../services/server";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import ReminderList from "./reminder_list";
import RemindersDialog from "./reminders_dialog";

vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key
}));

let puts: [ string, unknown ][];
let removes: string[];
let answers: ReminderNoteAnswer[];

beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2027, 2, 16, 8, 10), toFake: [ "Date" ] });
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
});

describe("RemindersDialog", () => {
    it("opens on the form for a note without reminders, and saves a new shorthand", async () => {
        const note = buildNote({ title: "Plain" });
        const container = await open(note);
        expect(titleOf(container)).toBe("reminder_dialog.new_title");
        expect(buttonWithText(container, "reminder_dialog.delete")).toBeUndefined();
        expect(container.querySelector(".reminders-dialog-title .icon-action")).toBeNull();
        // A reminder without an end has no end time to set and nothing to notify at its end.
        expect(endSelect(container)?.disabled).toBe(true);
        expect(input(container, "calendar.dates.end_time")?.disabled).toBe(false);
        // The caption above the time of the end names its list.
        const caption = container.querySelector<HTMLLabelElement>("label.tn-field-caption");
        expect(caption?.textContent).toBe("reminder_dialog.notify_at_end");
        expect(endSelect(container)?.id).toBeTruthy();
        expect(caption?.htmlFor).toBe(endSelect(container)?.id);
        expect(endSelect(container)?.hasAttribute("aria-label")).toBe(false);
        // The description stands alone, in no card, after the card of More options.
        const description = container.querySelector(".reminder-form > .reminder-form-description");
        expect(description?.matches(".tn-card-section")).toBe(false);
        expect(description?.previousElementSibling?.querySelector(".tn-card-expandable"))
            .toBeInstanceOf(HTMLElement);
        expect(description?.nextElementSibling).toBeNull();
        await type(container.querySelector("textarea"), "x".repeat(1000));
        expect(description?.querySelector(".form-field-error")?.textContent)
            .toBe("reminder_dialog.too_long");

        await type(container.querySelector("textarea"), "Call mom");
        await type(input(container, "calendar.dates.start_time"), "");
        expect(input(container, "calendar.dates.end_time")?.disabled).toBe(true);
        await type(input(container, "calendar.dates.start_time"), "18:30");
        await click(buttonWithText(container, "reminder_dialog.ok"));

        expect(puts).toEqual([ [ `notes/${note.noteId}/attribute`, {
            attributeId: undefined, type: "label", name: "reminder",
            value: "2027-03-16 18:30 | Call mom", isInheritable: false
        } ] ]);
        expect(container.querySelector(".reminder-form")).toBeNull();
    });

    it("keeps the priority, the tracking and the reschedule under More options, collapsed at first",
        async () => {
            const container = await open(buildNote({ title: "Plain" }));
            const [ main, more ] = [ ...container.querySelectorAll(".reminder-form .tn-card") ];
            const row = more?.querySelector<HTMLElement>(".tn-card-expandable");
            expect(row?.textContent).toBe("reminder_dialog.more_options");
            expect(row?.getAttribute("aria-expanded")).toBe("false");
            expect(container.textContent).not.toContain("reminders.track_progress");

            await click(row);
            const nested = more?.querySelectorAll(".tn-card-section-nested .tn-card-option-title");
            expect([ ...(nested ?? []) ].map((title) => title.textContent)).toEqual([
                "reminders.priority", "reminders.track_progress", "reminders.request_reschedule"
            ]);
            expect(main?.textContent).not.toContain("reminders.priority");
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
        // The dates with the badges first, then the repetition, then the description.
        expect(rows.map(describeRow)).toEqual([
            "when(reminder-badge-expired,reminder-badge-dismissed) description(Old)",
            "when(reminder-badge-snoozed) description(Future)",
            "when() description(Muted)",
            "when(reminder-badge-invalid)",
            "when(reminder-badge-expired)",
            "when() repeats description(Weekly)"
        ]);
        expect(rows[2].classList.contains("is-off")).toBe(true);
        expect(editButton(rows[3])?.disabled).toBe(true);
        // The icon stands in the grid of the lines, on the row of the dates.
        expect(rows[5].querySelector(".reminder-list-text > .reminder-list-icon:first-child"
            + " + .reminder-list-when")).toBeInstanceOf(HTMLElement);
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

    it("tells that the longhand's dates are the event's, and refuses dates that do not read",
        async () => {
            const calendar = buildNote({
                title: "Calendar",
                "#reminder(inheritable)": "",
                children: [ {
                    title: "Meeting", "#startDate": "2027-03-20", "#startTime": "10:00"
                } ]
            });
            const event = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
            if (!event) throw new Error("The event was not built.");
            const container = await open(event);
            expect(container.querySelector(".reminder-list-icon.bx-calendar-event")).not.toBeNull();

            await click(editButton(container));
            expect(container.querySelector(".admonition")?.textContent)
                .toBe("reminder_dialog.longhand_notice");
            await type(input(container, "calendar.dates.start_date"), "");
            expect(container.querySelector(".form-field-error")?.textContent)
                .toBe("reminder_dialog.invalid_date");
            expect(buttonWithText(container, "reminder_dialog.ok")?.disabled).toBe(true);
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

            const start = container.querySelector<HTMLSelectElement>(
                ".reminder-form-notice.is-start select");
            if (!start) throw new Error("No list of the start's time.");
            // happy-dom does not follow the option that Preact selects; the locked time is the one
            // enabled beside Off.
            expect([ ...start.options ].filter((option) => !option.disabled)
                .map((option) => option.value)).toEqual([ "off", "15m" ]);

            await choose(start, "off");
            await click(buttonWithText(container, "reminder_dialog.ok"));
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

        await type(input(container, "calendar.dates.end_time"), "10:20");
        for (const edge of [ "start", "end" ]) {
            const custom = container.querySelector(`.reminder-form-custom.is-${edge}`);
            const amount = custom?.querySelector<HTMLInputElement>(".reminder-duration-amount");
            expect(amount?.value, edge).toBe("45");
            expect(amount?.disabled, edge).toBe(true);
            expect(custom?.querySelector("select")?.disabled, edge).toBe(true);
        }
    });

    it("cuts the time of the end notification to an event that a new end shortens", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2099-01-01 10:00 -> 12:00 notifyBeforeEnd=1h | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        await type(input(container, "calendar.dates.end_time"), "10:20");
        await click(buttonWithText(container, "reminder_dialog.ok"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2099-01-01 10:00 -> 10:20 notifyBeforeEnd=20m | Talk" }
        ]);
    });

    it("saves nothing for a form left as it was", async () => {
        const note = buildNote({ title: "Errands", "#reminder": "2099-01-01 09:00 | Same" });
        const container = await open(note);
        await click(editButton(container));
        await click(buttonWithText(container, "reminder_dialog.ok"));
        expect(puts).toEqual([]);
        expect(container.querySelector(".reminder-list")).not.toBeNull();
    });
});

async function open(note: FNote) {
    const host = new Component();
    const container = renderInto(
        <ParentComponent.Provider value={host}>
            <RemindersDialog />
        </ParentComponent.Provider>
    );
    await act(async () => {
        await host.handleEventInChildren("showReminderDialog", { noteId: note.noteId });
    });
    return container;
}

function titleOf(container: HTMLElement) {
    return container.querySelector(".reminders-dialog-title")?.textContent;
}

/** The lines of a row in their order: the dates with their badges, the rule, the description. */
function describeRow(row: Element) {
    const lines = [ ...row.querySelectorAll(".reminder-list-text > :not(.reminder-list-icon)") ];
    return lines.map((line) => {
        if (line.matches(".reminder-list-when")) {
            const badges = [ ...line.querySelectorAll(".ext-badge") ].map((badge) =>
                [ ...badge.classList ].find((name) => name.startsWith("reminder-badge-")));
            return `when(${badges.join(",")})`;
        }
        if (line.matches(".reminder-list-description")) {
            return `description(${line.textContent})`;
        }
        return line.matches(".reminder-list-repeats") ? "repeats" : line.className;
    }).join(" ");
}

function input(container: HTMLElement, label: string) {
    return container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
}

/** The list of the time of the notification about the end. */
function endSelect(container: HTMLElement) {
    return container.querySelector<HTMLSelectElement>(".reminder-form-notice.is-end select");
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

async function choose(select: HTMLSelectElement, value: string) {
    await act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

async function type(field: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
    if (!field) throw new Error("No field to type into.");
    await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}
