import { type ComponentProps, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import FAttribute from "../../../entities/fattribute";
import type FNote from "../../../entities/fnote";
import type { EntityChange } from "../../../server_types";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import noteAttributeCache from "../../../services/note_attribute_cache";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { ParentComponent } from "../../react/react_utils";
import type { EventDateValues, ReminderDraft } from "../reminder_model";
import ReminderEditor, { NewEventReminderEditor } from "./ReminderEditor";

vi.mock("../../../services/i18n", () => ({
    // The name of a help icon is its message.
    t: (key: string, values?: { message?: string }) => values?.message ?? key
}));

beforeAll(() => preloadDropdownPopups());

describe("ReminderEditor", () => {
    let container: HTMLElement;
    let parent: Component;
    const put = vi.spyOn(server, "put");
    const remove = vi.spyOn(server, "remove");

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        put.mockReset().mockResolvedValue(undefined);
        remove.mockReset().mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        act(() => render(null, container));
        container.remove();
    });

    function open(note: FNote, props: Omit<ComponentProps<typeof ReminderEditor>, "note"> = {}) {
        parent = new Component();
        act(() => render(
            <ParentComponent.Provider value={parent}>
                <ReminderEditor note={note} {...props} />
            </ParentComponent.Provider>,
            container));
    }

    /** Tells the row that `changed` came from elsewhere, as a sync does. */
    async function reload(changed: FAttribute[]) {
        const loadResults = new LoadResults(changed.map(({ attributeId, dto }) => ({
            entityName: "attributes", entityId: attributeId, entity: dto
        }) as unknown as EntityChange));
        for (const { attributeId } of changed) {
            loadResults.addAttribute(attributeId, "other");
        }
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults });
        });
    }

    /** The rows of the notifications: the start, and the end of an event. */
    function groups(count = 2) {
        const found = [ ...container.querySelectorAll<HTMLElement>(".calendar-event-reminder") ];
        expect(found).toHaveLength(count);
        return found;
    }

    function menuToggle() {
        const toggle = container.querySelector<HTMLButtonElement>(
            ".calendar-event-reminder-menu > button");
        if (!toggle) throw new Error("expected the toggle of the menu");
        return toggle;
    }

    /**
     * Opens the menu of the row and gives its rows: the reschedule request, then the priorities.
     */
    function openMenu() {
        const toggle = menuToggle();
        act(() => toggle.click());
        const rows = [ ...document.querySelectorAll<HTMLElement>(
            ".tn-dropdown-portal.calendar-event-reminder-menu li.dropdown-item") ];
        expect(rows).toHaveLength(4);
        return rows;
    }

    /** The labels that the row wrote, as the name and the value, or the ID of a removed one. */
    function writes() {
        return [
            ...put.mock.calls.map(([ , body ]) => {
                const { name, value } = body as { name: string; value: string };
                return [ name, value ];
            }),
            ...remove.mock.calls.map(([ url ]) => [ "removed", url.split("/").pop() ])
        ];
    }

    it("enables each time with its switch, and the end's presets up to the event's length", () => {
        open(buildNote({
            title: "Meeting", "#startDate": "2027-03-16", "#startTime": "09:00", "#endTime": "10:00"
        }));
        const [ start, end ] = groups();

        expect(toggleOf(start).checked).toBe(false);
        expect(selectOf(start).disabled).toBe(true);
        expect(selectOf(start).getAttribute("aria-label"))
            .toBe("reminders.start_lead_time");
        // The menu ends the row of the start, and is disabled while both notifications are off.
        expect(start.nextElementSibling?.classList.contains("calendar-event-reminder-menu"))
            .toBe(true);
        expect(end.nextElementSibling).toBeNull();
        expect(menuToggle().disabled).toBe(true);

        expect(options(selectOf(start)).every(([ , isDisabled ]) => !isDisabled)).toBe(true);
        expect(options(selectOf(end))).toEqual([
            [ "0m", false ], [ "5m", false ], [ "15m", false ], [ "30m", false ], [ "60m", false ],
            [ "1d", true ], [ "2d", true ], [ "7d", true ], [ "14d", true ], [ "custom", false ]
        ]);
    });

    it("writes the flag when Remind is switched on, and a preset time once it is on", async () => {
        const note = buildNote({
            title: "Dentist", "#startDate": "2027-03-16", "#startTime": "14:30"
        });
        open(note);
        await flip(toggleOf(groups()[0]));
        expect(put).toHaveBeenCalledWith(`notes/${note.noteId}/attribute`, {
            attributeId: undefined, type: "label", name: "reminder", value: "", isInheritable: false
        });
        // Once the writes end, the row shows the labels, which the mocked server left as they were.
        expect(toggleOf(groups()[0]).checked).toBe(false);

        act(() => render(null, container));
        put.mockClear();
        open(buildNote({
            title: "Dentist", "#startDate": "2027-03-16", "#startTime": "14:30", "#reminder": ""
        }));
        const [ start ] = groups();
        expect(toggleOf(start).checked).toBe(true);
        await pick(selectOf(start), "15m");
        expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "15m" ] ]);
    });

    it("shows a custom time in its unit, and writes an edit once it rests", async () => {
        open(buildNote({
            title: "Train", "#startDate": "2027-03-16", "#startTime": "08:00",
            "#reminder": "", "#reminder:notifyBeforeStart": "45m"
        }));
        // happy-dom does not follow which option Preact marks as selected, so the custom mode
        // shows by its row.
        const custom = customOf(groups()[0]);
        const amount = custom?.querySelector<HTMLInputElement>("input[type='number']");
        if (!amount) throw new Error("expected the number of the custom time");
        expect(amount.value).toBe("45");
        // The menu comes first, as it ends the row of the start.
        expect(custom?.previousElementSibling?.classList.contains("calendar-event-reminder-menu"))
            .toBe(true);
        // The label leads the row and names the number.
        const label = custom?.firstElementChild;
        expect(label instanceof HTMLLabelElement
            ? [ label.textContent, label.htmlFor ]
            : null).toEqual([ "reminders.remind_before", amount.id ]);
        expect(amount.id).not.toBe("");

        expect(amount.getAttribute("aria-label")).toBe("reminders.remind_before");
        const unit = selectOf(custom);
        // A label of a lead time can't name a month.
        expect(options(unit).map(([ value ]) => value)).toEqual([ "minutes", "hours", "days" ]);

        vi.useFakeTimers();
        type(amount, "9");
        await rest(200);
        type(amount, "90");
        await rest(400);
        expect(writes()).toEqual([]);
        expect(amount.value).toBe("90");
        await rest(200);
        expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "1h30m" ] ]);

        // The labels still give 45 minutes. A popup that closes writes the edit at once.
        put.mockClear();
        act(() => {
            unit.value = "days";
            unit.dispatchEvent(new Event("change", { bubbles: true }));
        });
        act(() => render(null, container));
        await rest(0);
        const written = [ [ "reminder:notifyBeforeStart", "45d" ] ];
        expect(writes()).toEqual(written);
        await rest(5000);
        expect(writes()).toEqual(written);
    });

    it("writes only the time of an edit, and keeps what changes elsewhere before it rests",
        async () => {
            const note = buildNote({
                title: "Train", "#startDate": "2027-03-16", "#startTime": "08:00",
                "#reminder": "", "#reminder:notifyBeforeStart": "45m", "#reminder:priority": "low"
            });
            open(note);
            vi.useFakeTimers();
            type(amountOf(groups()[0]), "50");

            const priority = note.getOwnedLabel("reminder:priority");
            if (!priority) throw new Error("expected the priority of the note");
            priority.value = "high";
            await reload([ priority ]);
            expect(amountOf(groups()[0]).value).toBe("50");

            await rest(5000);
            expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "50m" ] ]);
        });

    it("writes an edit once with a change made before it rests, and keeps it while others end",
        async () => {
            open(buildNote({
                title: "Train", "#startDate": "2027-03-16", "#startTime": "08:00",
                "#endTime": "10:00", "#reminder": "", "#reminder:notifyBeforeStart": "45m"
            }));
            vi.useFakeTimers();
            const start = groups()[0];
            type(amountOf(start), "50");
            flipNow(toggleOf(groups()[1]));
            await rest(0);
            const both = [
                [ "reminder:notifyBeforeStart", "50m" ], [ "reminder:notifyBeforeEnd", "on" ]
            ];
            expect(writes()).toEqual(expect.arrayContaining(both));
            await rest(5000);
            expect(put).toHaveBeenCalledTimes(both.length);

            let release = () => {};
            put.mockImplementationOnce(() => new Promise((resolve) => {
                release = () => resolve(undefined);
            }));
            flipNow(toggleOf(groups()[1]));
            await rest(0);
            type(amountOf(start), "55");
            release();
            await rest(100);
            expect(amountOf(start).value).toBe("55");
        });

    it("lowers a custom time of the end to the length of the event", async () => {
        open(buildNote({
            title: "Meeting", "#startDate": "2027-03-16", "#startTime": "09:00",
            "#endTime": "09:40", "#reminder": "", "#reminder:notifyBeforeEnd": "25m"
        }));
        vi.useFakeTimers();
        type(amountOf(groups()[1]), "200");
        await rest(1000);
        expect(writes()).toEqual([ [ "reminder:notifyBeforeEnd", "40m" ] ]);
        expect(options(selectOf(customOf(groups()[1])))).toEqual([
            [ "minutes", false ], [ "hours", true ], [ "days", true ]
        ]);
    });

    it("follows the labels when they change elsewhere", async () => {
        const note = buildNote({
            title: "Dentist", "#startDate": "2027-03-16", "#startTime": "14:30",
            "#reminder:notifyBeforeStart": "15m"
        });
        open(note);
        expect(toggleOf(groups()[0]).checked).toBe(false);
        expect(customOf(groups()[0])).toBeNull();

        const notice = note.getOwnedLabel("reminder:notifyBeforeStart");
        if (!notice) throw new Error("expected the lead time of the note");
        notice.value = "45m";
        const flag = new FAttribute(froca, {
            noteId: note.noteId, attributeId: `${note.noteId}flag`, type: "label", name: "reminder",
            value: "", position: 10, isInheritable: false
        });
        froca.attributes[flag.attributeId] = flag;
        note.attributes.push(flag.attributeId);
        delete noteAttributeCache.attributes[note.noteId];
        await reload([ flag, notice ]);

        expect(toggleOf(groups()[0]).checked).toBe(true);
        // A time that no preset gives shows as a custom one.
        expect(customOf(groups()[0])?.querySelector<HTMLInputElement>("input[type='number']")
            ?.value).toBe("45");
    });

    it("offers a custom time for a preset one, and takes it away for a preset", async () => {
        open(buildNote({
            title: "Train", "#startDate": "2027-03-16", "#startTime": "08:00",
            "#reminder": "", "#reminder:notifyBeforeStart": "15m"
        }));
        const [ start ] = groups();
        expect(customOf(start)).toBeNull();

        await pick(selectOf(start), "custom");
        expect(customOf(start)?.querySelector<HTMLInputElement>("input[type='number']")?.value)
            .toBe("15");
        expect(writes()).toEqual([]);

        await pick(selectOf(start), "30m");
        expect(customOf(start)).toBeNull();
        expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "30m" ] ]);

        // The field can't pick the time of the event itself.
        act(() => render(null, container));
        put.mockClear();
        open(buildNote({
            title: "Train", "#startDate": "2027-03-16", "#startTime": "08:00", "#reminder": ""
        }));
        await pick(selectOf(groups()[0]), "custom");
        expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "1m" ] ]);
    });

    it("locks the time that a calendar sets, and keeps the end off without an end", () => {
        const calendar = buildNote({
            title: "Birthdays",
            "#reminder(inheritable)": "",
            "#reminder:notifyBeforeStart(inheritable)": "3d",
            children: [ { title: "John Smith", "#startDate": "1990-03-14" } ]
        });
        const event = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
        if (!event) throw new Error("expected the event to be built");
        open(event);
        const [ start, end ] = groups();

        expect(toggleOf(start).checked).toBe(true);
        expect(selectOf(start).disabled).toBe(true);
        expect(start.title).toBe("calendar.reminders.inherited_hint");
        const custom = customOf(start);
        const amount = custom?.querySelector<HTMLInputElement>("input[type='number']");
        expect([ custom?.title, amount?.value, amount?.disabled ])
            .toEqual([ "calendar.reminders.inherited_hint", "3", true ]);
        expect(toggleOf(end).disabled).toBe(true);
        expect(end.title).toBe("calendar.reminders.no_end_hint");

        act(() => render(null, container));
        open(buildNote({
            title: "Exam", "#startDate": "2027-06-01", "#reminder": "",
            "#reminder:notifyBeforeStart": [ "45m", "1d" ]
        }));
        const [ several ] = groups();
        expect(selectOf(several).disabled).toBe(true);
        expect(options(selectOf(several)).at(-1)).toEqual([ "several", false ]);
        expect(customOf(several)).toBeNull();
        expect(several.title).toBe("calendar.reminders.several_hint");
        expect(several.classList.contains("is-disabled")).toBe(false);

        act(() => render(null, container));
        const holidays = buildNote({
            title: "Holidays",
            "#reminder(inheritable)": "off",
            children: [ {
                title: "Trip", "#startDate": "2027-07-01", "#reminder:notifyBeforeStart": "45m"
            } ]
        });
        const trip = froca.notes[holidays.getChildNoteIds()[0] ?? ""];
        if (!trip) throw new Error("expected the trip to be built");
        open(trip);
        // An off from the calendar dims the row of the start and the row of its custom time.
        const [ blocked ] = groups();
        expect([ blocked.classList.contains("is-disabled"), toggleOf(blocked).disabled ])
            .toEqual([ true, true ]);
        expect(customOf(blocked)?.classList.contains("is-disabled")).toBe(true);
    });

    it("writes the priority and the reschedule, and removes the reminder with its last switch",
        async () => {
            const note = buildNote({
                title: "Report", "#startDate": "2027-03-16",
                "#reminder": "", "#reminder:notifyBeforeStart": "1d",
                "#reminder:askForReschedule": ""
            });
            open(note);
            const [ reschedule, ...priorities ] = openMenu();
            // A switch with its icon, then the priorities.
            expect(reschedule.classList.contains("tn-menu-toggle")).toBe(true);
            expect(reschedule.querySelector<HTMLInputElement>("input.switch-toggle")?.checked)
                .toBe(true);
            expect(reschedule.querySelector(".bx-calendar")).not.toBeNull();
            // Its help icon explains it, and a press on the icon doesn't flip the switch.
            const help = reschedule.querySelector<HTMLElement>(".contextual-help-icon");
            expect(help?.getAttribute("aria-label")).toBe("reminders.request_reschedule_help");
            await click(help ?? undefined);
            expect(writes()).toEqual([]);
            // Each priority says what its notifications do.
            expect(priorities.map((row) => [
                row.querySelector(".description")?.textContent, row.getAttribute("aria-checked")
            ])).toEqual([
                [ "reminders.priority_high_description", "false" ],
                [ "reminders.priority_medium_description", "true" ],
                [ "reminders.priority_low_description", "false" ]
            ]);
            expect(priorities[0].textContent)
                .toBe("reminders.priority_highreminders.priority_high_description");

            // The switch keeps the menu open.
            await click(reschedule);
            await click(priorities[0]);
            const rescheduleId = note.getOwnedLabel("reminder:askForReschedule")?.attributeId;
            expect(writes()).toEqual([
                [ "reminder:priority", "high" ],
                [ "removed", rescheduleId ]
            ]);

            put.mockClear();
            remove.mockClear();
            await flip(toggleOf(groups()[0]));
            // The flag goes before its parameters.
            expect(writes()).toEqual([
                [ "removed", note.getOwnedLabel("reminder")?.attributeId ],
                [ "removed", note.getOwnedLabel("reminder:notifyBeforeStart")?.attributeId ],
                [ "removed", rescheduleId ]
            ]);
        });

    it("has one notification in the words of a due date, and writes the labels of its class",
        async () => {
            // The reminder of the event and its end say nothing about the due date.
            const task = buildNote({
                title: "Collect the parcel", "#dueDate": "2027-03-17", "#reminder": "",
                "#startDate": "2027-03-16", "#endDate": "2027-03-18", "#reminder:priority": "low"
            });
            open(task, { reminderClass: "due" });
            const [ due ] = groups(1);
            // The icon of the row names its only switch, so nothing repeats the name beside it.
            const iconTitle = () =>
                container.querySelector(".calendar-event-row-icon")?.getAttribute("title");
            const hasOneSwitch = () =>
                container.querySelector(".calendar-event-reminders.has-one-switch") !== null;
            expect([ iconTitle(), hasOneSwitch() ]).toEqual([ "reminder_classes.due.remind", true ]);
            expect(due.querySelector(":scope > label")).toBeNull();
            expect(toggleOf(due).getAttribute("aria-label")).toBe("reminder_classes.due.remind");
            expect(selectOf(due).options[0].textContent).toBe("reminder_classes.due.at_start");
            expect(toggleOf(due).checked).toBe(false);
            await flip(toggleOf(due));
            expect(writes()).toEqual([ [ "due", "" ] ]);

            const notifying = buildNote({
                title: "Pay the invoice", "#dueDate": "2027-03-17", "#due": ""
            });
            put.mockClear();
            open(notifying, { reminderClass: "due" });
            await pick(selectOf(groups(1)[0]), "1d");
            const [ reschedule, high ] = openMenu();
            expect(reschedule.querySelector(".bx-calendar")).not.toBeNull();
            expect(reschedule.querySelector(".contextual-help-icon")).not.toBeNull();
            await click(reschedule);
            await click(high);
            expect(writes()).toEqual([ [ "due:notifyBeforeStart", "1d" ],
                [ "due:askForReschedule", "" ], [ "due:priority", "high" ] ]);

            // The two switches of an event have their names beside them.
            open(task);
            expect([ iconTitle(), hasOneSwitch() ]).toEqual([ "calendar.reminders.title", false ]);
            expect(groups().map((group) => [ group.querySelector(":scope > label")?.textContent,
                toggleOf(group).getAttribute("aria-label") ])).toEqual([
                [ "calendar.reminders.remind", null ], [ "calendar.reminders.remind_at_end", null ]
            ]);
        });

    it("takes no change while it is disabled, with a custom time as well", () => {
        const task = buildNote({
            title: "Pay the invoice", "#dueDate": "2027-03-17", "#due": "",
            "#due:notifyBeforeStart": "90m"
        });
        open(task, { reminderClass: "due", isDisabled: true });
        const [ due ] = groups(1);
        expect([ toggleOf(due).checked, toggleOf(due).disabled ]).toEqual([ true, true ]);
        expect(selectOf(due).disabled).toBe(true);
        expect(amountOf(due).disabled).toBe(true);
        expect(menuToggle().disabled).toBe(true);

        open(task, { reminderClass: "due" });
        expect([ toggleOf(groups(1)[0]).disabled, amountOf(groups(1)[0]).disabled,
            menuToggle().disabled ]).toEqual([ false, false, false ]);
    });

    it("shows what the calendar and the template give a new event, and passes a change on",
        async () => {
            const birthdays = buildNote({
                title: "Birthdays",
                "#reminder(inheritable)": "",
                "#reminder:notifyBeforeStart(inheritable)": "1d"
            });
            const onChange = openNew(birthdays, { startDate: "2027-03-16" });
            const [ start, end ] = groups();
            expect([ toggleOf(start).checked, selectOf(start).disabled, start.title ])
                .toEqual([ true, true, "calendar.reminders.inherited_hint" ]);
            expect([ toggleOf(end).disabled, end.title ])
                .toEqual([ true, "calendar.reminders.no_end_hint" ]);

            await flip(toggleOf(start));
            expect(onChange).toHaveBeenCalledWith({
                start: { isOn: false, leadTime: { days: 1, minutes: 0 } },
                end: { isOn: false, leadTime: { days: 0, minutes: 0 } },
                priority: "medium",
                tracksOngoingProgress: false,
                asksForReschedule: false
            });
            expect(writes()).toEqual([]);

            act(() => render(null, container));
            const exam = buildNote({ title: "Exam", "#template": "", "#reminder": "" });
            const school = buildNote({ title: "School" });
            openNew(school, { startDate: "2027-06-01" }, null, exam.noteId);
            expect(toggleOf(groups()[0]).checked).toBe(true);
        });

    it("shows the draft of a new event, with the end off while the event has no end", () => {
        const draft: ReminderDraft = {
            start: { isOn: true, leadTime: { days: 0, minutes: 15 } },
            end: { isOn: true, leadTime: { days: 0, minutes: 30 } },
            priority: "high",
            tracksOngoingProgress: false,
            asksForReschedule: false
        };
        const calendar = buildNote({ title: "Calendar" });
        const meeting = { startDate: "2027-03-16", startTime: "09:00", endTime: "10:00" };
        const custom = { ...draft, start: { isOn: true, leadTime: { days: 0, minutes: 25 } } };
        const onChange = openNew(calendar, meeting, custom);
        expect(groups().map((group) => toggleOf(group).checked)).toEqual([ true, true ]);
        expect(menuToggle().disabled).toBe(false);
        // Each step goes to the form at once, as the event can be created at any time.
        type(amountOf(groups()[0]), "50");
        expect(onChange).toHaveBeenCalledExactlyOnceWith({
            ...draft, start: { isOn: true, leadTime: { days: 0, minutes: 50 } }
        });

        act(() => render(null, container));
        openNew(calendar, { startDate: "2027-03-16" }, draft);
        const [ start, end ] = groups();
        expect(toggleOf(start).checked).toBe(true);
        expect([ toggleOf(end).checked, toggleOf(end).disabled ]).toEqual([ false, true ]);
    });

    /** Opens the row of the form of a new event in `parentNote`, and gives its `onChange`. */
    function openNew(
        parentNote: FNote, dates: EventDateValues, draft: ReminderDraft | null = null,
        templateNoteId?: string
    ) {
        const onChange = vi.fn();
        act(() => render(
            <NewEventReminderEditor
                parentNote={parentNote}
                templateNoteId={templateNoteId}
                dates={dates}
                draft={draft}
                onChange={onChange}
            />,
            container));
        return onChange;
    }
});

function toggleOf(group: HTMLElement | undefined) {
    const toggle = group?.querySelector<HTMLInputElement>("input.switch-toggle");
    if (!toggle) throw new Error("expected the switch of the group");
    return toggle;
}

function selectOf(group: HTMLElement | null | undefined) {
    const select = group?.querySelector<HTMLSelectElement>("select");
    if (!select) throw new Error("expected the select of the group");
    return select;
}

/** The row of the custom time of an edge, which follows the row of the edge. */
function customOf(group: HTMLElement | undefined) {
    let next = group?.nextElementSibling;
    while (next instanceof HTMLElement && !next.classList.contains("calendar-event-reminder")) {
        if (next.classList.contains("calendar-event-reminder-custom")) {
            return next;
        }
        next = next.nextElementSibling;
    }
    return null;
}

/** The number of the custom time of an edge. */
function amountOf(group: HTMLElement | undefined) {
    const amount = customOf(group)?.querySelector<HTMLInputElement>(".duration-input input");
    if (!amount) throw new Error("expected the number of the custom time");
    return amount;
}

/** The options of a select, as the value and whether it is disabled. */
function options(select: HTMLSelectElement) {
    return [ ...select.options ].map(({ value, disabled }) => [ value, disabled ]);
}

/** Lets the writes that a change started finish. */
function settle() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

async function click(element: HTMLElement | undefined) {
    await act(async () => {
        element?.click();
        await settle();
    });
}

/** Operates a switch the way a click on it does. */
async function flip(toggle: HTMLInputElement) {
    await act(async () => {
        toggle.dispatchEvent(new Event("input", { bubbles: true }));
        await settle();
    });
}

/** Operates a switch without waiting for the writes. */
function flipNow(toggle: HTMLInputElement) {
    act(() => {
        toggle.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

/** Types a number into a box, which keeps the focus. */
function type(input: HTMLInputElement, value: string) {
    act(() => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

/** Lets `ms` milliseconds of the fake clock pass, with the writes that they start. */
async function rest(ms: number) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
}

async function pick(select: HTMLSelectElement, value: string) {
    await act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await settle();
    });
}
