import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import froca from "../../services/froca";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { ParentComponent } from "./react_utils";
import ReminderDefaultOptions from "./ReminderDefaultOptions";

vi.mock("../../services/i18n", () => ({
    t: (key: string) => key
}));

const TITLE_PREFIX = "reminder_default_options.title_prefix";
const AT_START = "reminder_default_options.remind_at_start";
const AT_END = "reminder_default_options.remind_at_end";
const NOTIFY = "reminder_default_options.notify";
const SNOOZE = "reminder_default_options.snooze";

describe("ReminderDefaultOptions", () => {
    let container: HTMLElement;
    const put = vi.spyOn(server, "put");
    const remove = vi.spyOn(server, "remove");

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        put.mockReset().mockResolvedValue(undefined);
        remove.mockReset().mockResolvedValue(undefined);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
    });

    function open(note: FNote | undefined) {
        if (!note) throw new Error("expected the note to be built");
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <ReminderDefaultOptions note={note} />
            </ParentComponent.Provider>,
            container));
    }

    function titles() {
        return [ ...container.querySelectorAll(".tn-card-option-title") ]
            .map((title) => title.textContent);
    }

    /** The first row of the card with the title `title`. */
    function row(title: string) {
        const found = [ ...container.querySelectorAll<HTMLElement>(".tn-card-option") ]
            .find((option) => option.querySelector(".tn-card-option-title")?.textContent === title);
        if (!found) throw new Error(`expected the row ${title}`);
        return found;
    }

    /** The labels that the card wrote, as the name, the value and whether it is inheritable. */
    function writes() {
        return [
            ...put.mock.calls.map(([ , body ]) => {
                const { name, value, isInheritable } = body as {
                    name: string; value: string; isInheritable: boolean
                };
                return [ name, value, isInheritable ];
            }),
            ...remove.mock.calls.map(([ url ]) => [ "removed", url.split("/").pop() ])
        ];
    }

    it("holds the defaults in order, with the time of a notification under its switch", () => {
        open(buildNote({
            title: "Birthdays",
            "#reminder(inheritable)": "",
            "#reminder:notifyBeforeStart(inheritable)": "1d"
        }));
        const card = container.querySelector(".tn-card.reminder-default-options");
        expect(card?.querySelector(".tn-card-heading")?.textContent)
            .toBe("reminder_default_options.title");

        expect(titles()).toEqual([
            TITLE_PREFIX, AT_START, NOTIFY, AT_END, "reminders.priority",
            "reminders.track_progress", "reminders.request_reschedule", SNOOZE
        ]);
        expect(row(NOTIFY).classList.contains("tn-card-section-nested")).toBe(true);
        expect([ toggleOf(row(AT_START)).checked, toggleOf(row(AT_END)).checked ])
            .toEqual([ true, false ]);
    });

    it("writes the switches, the priority and the flags as inheritable labels", async () => {
        open(buildNote({ title: "Calendar" }));
        await flip(toggleOf(row(AT_END)));
        await pick(selectOf(row("reminders.priority")), "high");
        await flip(toggleOf(row("reminders.track_progress")));
        await flip(toggleOf(row("reminders.request_reschedule")));

        expect(writes()).toEqual([
            [ "reminder:notifyBeforeStart", "off", true ],
            [ "reminder:notifyBeforeEnd", "on", true ],
            [ "reminder", "", true ],
            [ "reminder:priority", "high", true ],
            [ "reminder:trackOngoingProgress", "", true ],
            [ "reminder:askForReschedule", "", true ]
        ]);
    });

    it("keeps the start's time while it is off, and the end's only while it is on", async () => {
        open(buildNote({ title: "Calendar" }));
        expect(titles().slice(0, 5))
            .toEqual([ TITLE_PREFIX, AT_START, NOTIFY, AT_END, "reminders.priority" ]);
        expect(selectOf(row(NOTIFY)).disabled).toBe(false);

        await pick(selectOf(row(NOTIFY)), "1d");
        expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "1d", true ] ]);
    });

    it("shows a change while its writes run, and the labels once they end", async () => {
        let release = () => {};
        const held = new Promise((resolve) => {
            release = () => resolve(undefined);
        });
        put.mockImplementation(() => held);
        open(buildNote({ title: "Calendar" }));

        await flip(toggleOf(row(AT_END)));
        try {
            expect(toggleOf(row(AT_END)).checked).toBe(true);
            expect(titles().filter((title) => title === NOTIFY)).toHaveLength(2);
        } finally {
            // Held writes would keep the next test's writes waiting behind them.
            await act(async () => {
                release();
                await settle();
            });
        }
        // The mocked server left the labels as they were.
        expect(toggleOf(row(AT_END)).checked).toBe(false);
        expect(titles().filter((title) => title === NOTIFY)).toHaveLength(1);
    });

    it("writes a preset time, and a custom one with the number and the unit after the list",
        async () => {
            open(buildNote({ title: "Meetings", "#reminder(inheritable)": "" }));
            const notify = row(NOTIFY);
            expect(options(selectOf(notify)).map(([ value ]) => value)).toEqual([
                "0m", "5m", "15m", "30m", "60m", "1d", "2d", "7d", "14d", "custom"
            ]);
            await pick(selectOf(notify), "15m");
            expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "15m", true ] ]);

            put.mockClear();
            await pick(selectOf(notify), "custom");
            const controls = [ ...notify.children ]
                .filter((child) => child.matches("select, input"));
            expect(controls.map((control) => control.tagName))
                .toEqual([ "SELECT", "INPUT", "SELECT" ]);
            await type(notify.querySelector("input"), "90");
            expect(writes()).toEqual([ [ "reminder:notifyBeforeStart", "1h30m", true ] ]);
        });

    it("writes the title prefix once the box is left, and removes it once emptied", async () => {
        const work = buildNote({ title: "Work", "#notificationGroup(inheritable)": "Work" });
        open(work);
        const box = row(TITLE_PREFIX).querySelector("input");
        expect(box?.value).toBe("Work");

        await leave(box, " Office ");
        const groupId = work.getOwnedLabel("notificationGroup")?.attributeId;
        expect(put).toHaveBeenCalledExactlyOnceWith(`notes/${work.noteId}/attribute`, {
            attributeId: groupId, type: "label", name: "notificationGroup", value: "Office",
            isInheritable: true
        });

        put.mockClear();
        await leave(box, "");
        expect(writes()).toEqual([ [ "removed", groupId ] ]);
    });

    it("offers the default snooze, presets and a custom one of a minute at least", async () => {
        const calendar = buildNote({ title: "Calendar", "#reminder:snooze(inheritable)": "30m" });
        open(calendar);
        const snooze = row(SNOOZE);
        expect(options(selectOf(snooze)).map(([ value ]) => value)).toEqual([
            "default", "5m", "10m", "15m", "30m", "60m", "1d", "custom"
        ]);

        await pick(selectOf(snooze), "1d");
        await pick(selectOf(snooze), "default");
        expect(writes()).toEqual([
            [ "reminder:snooze", "1d", true ],
            [ "removed", calendar.getOwnedLabel("reminder:snooze")?.attributeId ]
        ]);

        put.mockClear();
        remove.mockClear();
        await pick(selectOf(snooze), "custom");
        const amount = snooze.querySelector("input");
        expect(amount?.value).toBe("30");
        await type(amount, "0");
        expect(writes()).toEqual([ [ "reminder:snooze", "1m", true ] ]);
    });

    it("blocks a notification that a parent turns off, and locks a time that it sets", () => {
        buildNote({
            title: "Archive", "#reminder(inheritable)": "off",
            children: [ { id: "oldCalendar", title: "2019" } ]
        });
        open(froca.notes.oldCalendar);
        for (const title of [ AT_START, AT_END ]) {
            expect(toggleOf(row(title)).disabled).toBe(true);
            expect(row(title).querySelector(".tn-card-option-description")?.textContent)
                .toBe("reminder_default_options.off_elsewhere");
        }

        act(() => render(null, container));
        buildNote({
            title: "Family",
            "#reminder(inheritable)": "",
            "#reminder:notifyBeforeStart(inheritable)": "1d",
            children: [ { id: "familyCalendar", title: "Birthdays" } ]
        });
        open(froca.notes.familyCalendar);
        expect(selectOf(row(NOTIFY)).disabled).toBe(true);
        expect(row(NOTIFY).querySelector(".tn-card-option-description")?.textContent)
            .toBe("reminder_default_options.inherited_hint");

        act(() => render(null, container));
        open(buildNote({
            title: "Exams",
            "#reminder(inheritable)": "",
            "#reminder:notifyBeforeStart(inheritable)": [ "45m", "1d" ]
        }));
        const several = row(NOTIFY);
        expect(selectOf(several).disabled).toBe(true);
        expect(options(selectOf(several)).at(-1)).toEqual([ "several", false ]);
        expect(several.querySelector("input")).toBeNull();
        expect(several.querySelector(".tn-card-option-description")?.textContent)
            .toBe("reminder_default_options.several_hint");
    });

    it("shows nothing for a saved search, whose results take no labels from it", () => {
        open(buildNote({ title: "Due", type: "search" }));
        expect(container.querySelector(".tn-card")).toBeNull();
    });
});

function toggleOf(option: HTMLElement) {
    const toggle = option.querySelector<HTMLInputElement>("input.switch-toggle");
    if (!toggle) throw new Error("expected the switch of the row");
    return toggle;
}

function selectOf(option: HTMLElement) {
    const select = option.querySelector<HTMLSelectElement>("select");
    if (!select) throw new Error("expected the list of the row");
    return select;
}

/** The options of a select, as the value and whether it is disabled. */
function options(select: HTMLSelectElement) {
    return [ ...select.options ].map(({ value, disabled }) => [ value, disabled ]);
}

/** Lets the writes that a change started finish. */
function settle() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Operates a switch the way a click on it does. */
async function flip(toggle: HTMLInputElement) {
    await act(async () => {
        toggle.dispatchEvent(new Event("input", { bubbles: true }));
        await settle();
    });
}

async function pick(select: HTMLSelectElement, value: string) {
    await act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await settle();
    });
}

/** Types a number and commits it, as leaving the box does. */
async function type(input: HTMLInputElement | null, value: string) {
    if (!input) throw new Error("expected the number of the custom duration");
    await act(async () => {
        input.value = value;
        input.dispatchEvent(new Event("change"));
        await settle();
    });
}

/** Types a text and leaves the box. */
async function leave(input: HTMLInputElement | null, value: string) {
    if (!input) throw new Error("expected the box");
    await act(async () => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await settle();
    });
}
