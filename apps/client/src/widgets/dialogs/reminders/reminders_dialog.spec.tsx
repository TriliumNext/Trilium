import type { ReminderNoteAnswer } from "@triliumnext/commons/src/lib/reminders/api.js";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import options from "../../../services/options";
import server from "../../../services/server";
import { handleSystemBack } from "../../../services/system_back";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import ReminderForm from "./reminder_form";
import { createNewDraft } from "./reminder_items";
import ReminderList from "./reminder_list";
import RemindersDialog from "./reminders_dialog";

vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key
}));

const mocks = vi.hoisted(() => ({
    /** What `useMediaQuery()` answers, which is whether the viewport is a phone's. */
    isPhone: false
}));

vi.mock("../../react/hooks/dom", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/dom")>()),
    useMediaQuery: () => mocks.isPhone
}));

const initialDevice = window.glob.device;
let puts: [ string, unknown ][];
let removes: string[];
let answers: ReminderNoteAnswer[];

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
        // The start and the end have a section each, with a field for the date and the time.
        const start = dateField(container, "reminder_dialog.start");
        const end = dateField(container, "reminder_dialog.end");
        expect(textOf(start)).toBe("03/16/2027, 9:00 AM");
        expect(textOf(end)).toBe("");
        expect(hasTime(end)).toBe(true);
        // A card for the start, its rule and its notification, a card for the end and its
        // notification, then the description, in no card, and More options last.
        expect(formParts(container)).toEqual([
            [ "reminder_dialog.start", "calendar.recurrence.repeats", "reminder_dialog.notify" ],
            [ "reminder_dialog.end", "reminder_dialog.notify" ],
            "reminder-form-description",
            [ "reminder_dialog.more_options" ]
        ]);
        // Both rows are labeled Notify, so each list is named for its edge.
        expect(noticeSelect(container, "start")?.getAttribute("aria-label"))
            .toBe("reminders.start_lead_time");
        const endNotice = noticeSelect(container, "end");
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

    it("keeps the priority, the tracking and the reschedule under More options, collapsed at first",
        async () => {
            const container = await open(buildNote({ title: "Plain" }));
            const [ start, end, more ] =
                [ ...container.querySelectorAll(".reminder-form > .tn-card") ];
            const row = more?.querySelector<HTMLElement>(".tn-card-expandable");
            expect(row?.textContent).toBe("reminder_dialog.more_options");
            expect(row?.getAttribute("aria-expanded")).toBe("false");
            expect(container.textContent).not.toContain("reminders.track_progress");

            await click(row);
            const nested = more?.querySelectorAll(".tn-card-section-nested .tn-card-option-title");
            expect([ ...(nested ?? []) ].map((title) => title.textContent)).toEqual([
                "reminders.priority", "reminders.track_progress", "reminders.request_reschedule"
            ]);
            for (const card of [ start, end ]) {
                expect(card?.textContent).not.toContain("reminders.priority");
            }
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
            const start = dateField(container, "reminder_dialog.start");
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

            const start = noticeSelect(container, "start");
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
            const reopened = noticeSelect(container, "start");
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

        const end = dateField(container, "reminder_dialog.end");
        expect(textOf(end)).toBe("03/20/2027, 12:00 PM");
        await commit(end, "3/20/2027 10:20 AM");
        for (const edge of [ "start", "end" ] as const) {
            // The number and the unit of a custom time are a row nested under Notify, beside
            // their label on a narrow card too.
            const row = customRow(container, edge);
            expect(row?.querySelector(".tn-card-option-title")?.textContent, edge)
                .toBe("reminders.remind_before");
            expect(row?.classList.contains("tn-card-option-wide"), edge).toBe(false);
            // Both rows tell why the time can't change.
            const notify = noticeSelect(container, edge)?.closest(".tn-card-option");
            expect([ notify?.getAttribute("title"), row?.getAttribute("title") ], edge).toEqual([
                "calendar.reminders.inherited_hint", "calendar.reminders.inherited_hint"
            ]);
            const amount = row?.querySelector<HTMLInputElement>(".reminder-duration-amount");
            expect(amount?.value, edge).toBe("45");
            expect(amount?.disabled, edge).toBe(true);
            expect(row?.querySelector("select")?.disabled, edge).toBe(true);
        }
    });

    it("sets each notification to a preset or to a custom time", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2099-01-01 09:00 -> 12:00 | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        const start = noticeSelect(container, "start");
        const end = noticeSelect(container, "end");
        if (!start || !end) throw new Error("No list of a notification's time.");

        await choose(start, "custom");
        expect(customRow(container, "start")).not.toBeNull();
        await choose(start, "15m");
        expect(customRow(container, "start")).toBeNull();
        // Custom switches on the end notification, which was off.
        await choose(end, "custom");
        const amount = customRow(container, "end")
            ?.querySelector<HTMLInputElement>(".reminder-duration-amount");
        if (!amount) throw new Error("No number of the custom time.");
        await choose(amount, "45");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2099-01-01 09:00 -> 12:00 notifyBeforeStart=15m notifyBeforeEnd=45m | Talk" }
        ]);
    });

    it("cuts the time of the end notification to an event that a new end shortens", async () => {
        const note = buildNote({
            title: "Errands", "#reminder": "2099-01-01 10:00 -> 12:00 notifyBeforeEnd=1h | Talk"
        });
        const container = await open(note);
        await click(editButton(container));
        await commit(dateField(container, "reminder_dialog.end"), "1/1/2099 10:20 AM");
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
            const start = dateField(container, "reminder_dialog.start");
            const end = dateField(container, "reminder_dialog.end");
            // An end time before the start is on the next day.
            expect(textOf(end)).toBe("01/02/2099, 1:00 AM");

            await commit(start, "1/3/2099 9:00 PM");
            expect(textOf(end)).toBe("01/04/2099, 12:00 AM");
            await commit(end, "1/3/2099 8:00 PM");
            expect(messageOf(end)).toBe("date_input.before_min");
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
        await commit(dateField(container, "reminder_dialog.end"), "");
        await click(buttonWithText(container, "reminder_dialog.save"));
        expect(puts.map(([ , body ]) => body)).toMatchObject([
            { value: "2099-01-01 09:00 | Talk" }
        ]);
    });

    it("keeps Save disabled while a date field refuses its text", async () => {
        const note = buildNote({ title: "Errands", "#reminder": "2099-01-01 09:00 | Talk" });
        const container = await open(note);
        await click(editButton(container));
        const start = dateField(container, "reminder_dialog.start");
        const end = dateField(container, "reminder_dialog.end");
        const save = buttonWithText(container, "reminder_dialog.save");

        await commit(start, "soon");
        expect(save?.disabled).toBe(true);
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

    it("marks the days from the start to the end in the calendars of both fields", async () => {
        const draft = {
            ...createNewDraft(0), startDate: "2099-01-03", startTime: "21:00",
            endDate: "2099-01-04", endTime: "00:00"
        };
        const container = renderInto(
            <ReminderForm
                item={null} draft={draft} fault={null} onChange={() => {}} onFieldCheck={() => {}}
            />
        );
        for (const label of [ "reminder_dialog.start", "reminder_dialog.end" ]) {
            const field = dateField(container, label);
            expect(await openCalendar(field), label)
                .toEqual({ start: [ "2099-01-03" ], end: [ "2099-01-04" ] });
            await press(field, "F4");
        }
    });

    it("tells under Repeats that reminders can't follow the rule", () => {
        const container = renderInto(
            <ReminderForm
                item={null} draft={createNewDraft(0)} fault="unsupported-rule"
                onChange={() => {}} onFieldCheck={() => {}}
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

/** The text field of the date section titled `label`, found through the label's `for`. */
function dateField(container: HTMLElement, label: string) {
    const title = [ ...container.querySelectorAll(".tn-card-option-title") ]
        .find((element) => element.textContent === label);
    const id = title?.closest("label")?.htmlFor;
    const field = id ? container.querySelector<HTMLInputElement>(`input[id="${id}"]`) : null;
    if (!field) throw new Error(`No field is labeled ${label}.`);
    return field;
}

/** The text of a date field, with the narrow no-break space of US English as a space. */
function textOf(field: HTMLInputElement) {
    return field.value.replace(/\s/g, " ");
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
    await press(field, "Enter");
}

async function press(field: HTMLInputElement, key: string) {
    await act(async () => {
        field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
}

/** Opens the calendar of a date field with F4, and returns the days that end its range. */
async function openCalendar(field: HTMLInputElement) {
    await act(async () => field.focus());
    await press(field, "F4");
    const dialog = () => document.querySelector(".picker-input-dialog[id]");
    // The first open imports the picker, which takes longer than a second under load.
    await vi.waitFor(() => expect(dialog()?.querySelector("[data-calendar-date]")).toBeTruthy(),
        { timeout: 4000 });
    const days = (className: string) => [ ...dialog()?.querySelectorAll(`.${className}`) ?? [] ]
        .filter((day) => !day.closest("[inert]"))
        .map((day) => day.getAttribute("data-calendar-date"));
    return { start: days("calendar-date-range-start"), end: days("calendar-date-range-end") };
}

/** The parts of the form in their order: a card as the titles of its rows, else its class. */
function formParts(container: HTMLElement) {
    const parts = container.querySelector(".reminder-form")?.children ?? [];
    return [ ...parts ].map((part) => part.matches(".tn-card")
        ? [ ...part.querySelectorAll(".tn-card-option-title, .tn-card-expandable-label") ]
            .map((title) => title.textContent)
        : part.className);
}

/** The card of the start or of the end. */
function edgeCard(container: HTMLElement, edge: "start" | "end") {
    return container.querySelectorAll(".reminder-form > .tn-card")[edge === "start" ? 0 : 1];
}

/** The list of the time of the notification in the card of the start or of the end. */
function noticeSelect(container: HTMLElement, edge: "start" | "end") {
    return edgeCard(container, edge)?.querySelector<HTMLSelectElement>(".tn-card-option > select");
}

/** The row of the number and the unit of a custom time in the card of the start or the end. */
function customRow(container: HTMLElement, edge: "start" | "end") {
    return edgeCard(container, edge)?.querySelector(".tn-card-section-nested.tn-card-option");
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
