import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key and the values it interpolates.
vi.mock("../../../services/i18n", () => ({
    t: (key: string, opts?: Record<string, string>) =>
        [ key, ...Object.values(opts ?? {}) ].join("|")
}));

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import options from "../../../services/options";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { ParentComponent } from "../../react/react_utils";
import { readNow } from "./TaskDueDate";
import TaskReminder, {
    readTaskReminder, ReminderButton, reminderAttributes, setTaskReminder, TaskReminderField
} from "./TaskReminder";

beforeAll(() => preloadDropdownPopups());

describe("TaskReminder", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it("reads the first shorthand that the task owns, apart from its due date", () => {
        buildNote({
            title: "Tasks",
            "#reminder(inheritable)": "2026-12-01 08:00",
            children: [
                { id: "inherits", title: "Inherits", "#dueDate": "2026-12-28" },
                { id: "longhand", title: "Longhand", "#dueDate": "2026-12-28", "#reminder": "" },
                { id: "off", title: "Off", "#reminder": "off" },
                { id: "own", title: "Own", "#reminder": "2026-12-27 09:15 | Call" }
            ]
        });
        const child = (noteId: string) => childOrThrow(froca.getNoteFromCache(noteId) ?? undefined);

        expect(readTaskReminder(child("inherits"))).toBeUndefined();
        expect(readTaskReminder(child("longhand"))).toBeUndefined();
        expect(readTaskReminder(child("off"))).toBeUndefined();
        expect(readTaskReminder(child("own"))).toEqual({ date: "2026-12-27", time: "09:15" });
        expect(reminderAttributes({ date: "2026-12-27", time: "09:15" }))
            .toEqual([ { type: "label", name: "reminder", value: "2026-12-27 09:15" } ]);
        expect(reminderAttributes({ date: "2026-12-27" })).toEqual([]);
    });

    it("writes a new shorthand, moves an existing one keeping its text, and removes it without a time", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const fresh = buildNote({ id: "freshTask", title: "Fresh" });
        const kept = buildNote({ id: "keptTask", title: "Kept", "#reminder": "2026-12-27 09:15 priority=high | Call" });
        const attributeId = kept.getOwnedLabels("reminder")[0]?.attributeId;
        const ranged = buildNote({ id: "rangedTask", title: "Ranged", "#reminder": "2026-12-27 09:00 -> 10:00 | Meeting" });
        const rangedId = ranged.getOwnedLabels("reminder")[0]?.attributeId;

        await setTaskReminder(fresh, { date: "2026-12-28", time: "14:00" });
        await setTaskReminder(kept, { date: "2026-12-30", time: "08:00" });
        await setTaskReminder(ranged, { date: "2026-12-30", time: "23:30" });
        await setTaskReminder(fresh, { date: "2026-12-28" });
        await setTaskReminder(kept, {});

        expect(put.mock.calls).toEqual([
            [ "notes/freshTask/attribute", {
                attributeId: undefined, type: "label", name: "reminder", value: "2026-12-28 14:00", isInheritable: false
            } ],
            [ "notes/keptTask/attribute", {
                attributeId, type: "label", name: "reminder", value: "2026-12-30 08:00 priority=high | Call", isInheritable: false
            } ],
            // The end moves as far as the start, onto the next day here.
            [ "notes/rangedTask/attribute", {
                attributeId: rangedId, type: "label", name: "reminder", value: "2026-12-30 23:30 -> 2026-12-31 00:30 | Meeting", isInheritable: false
            } ]
        ]);
        expect(remove.mock.calls).toEqual([ [ `notes/keptTask/attributes/${attributeId}` ] ]);
    });

    it("takes the first of several by its position, as every device does", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const task = buildNote({
            id: "several", title: "Several", "#reminder": [ "2026-12-27 08:00", "2026-12-20 08:00" ]
        });
        const [ , first ] = task.getOwnedLabels("reminder");
        first.position = -10;

        expect(readTaskReminder(task)).toEqual({ date: "2026-12-20", time: "08:00" });
        await setTaskReminder(task, { date: "2026-12-21", time: "08:00" });
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/several/attribute",
            expect.objectContaining({ attributeId: first.attributeId, value: "2026-12-21 08:00" }));
    });

    it("shows a bell chip for a reminder, faded once it is past or the task is done", () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const upcoming = buildNote({ title: "Upcoming", "#reminder": "2026-12-21 10:00" });
        const past = buildNote({ title: "Past", "#reminder": "2026-12-21 09:00" });
        const dueOnly = buildNote({ title: "Due only", "#dueDate": "2026-12-21" });

        const chip = renderChip(upcoming, false).querySelector(".task-reminder");
        expect(chip?.className).toBe("task-reminder");
        expect(chip?.querySelector(".bx-bell")).not.toBeNull();
        expect(chip?.textContent).toContain("tasks_view.due-with-time|tasks_view.due-today");
        expect(renderChip(upcoming, true).querySelector(".task-reminder")?.classList.contains("past")).toBe(true);
        expect(renderChip(past, false).querySelector(".task-reminder")?.classList.contains("past")).toBe(true);
        expect(renderChip(dueOnly, false).querySelector(".task-reminder")).toBeNull();
    });

    it("fades a reminder without a time only after the time of whole-day reminders", () => {
        options.load({ reminderAllDayTime: "09:00" } as Parameters<typeof options.load>[0]);
        expect(readChip("2026-12-21", "2026-12-21T08:59")?.isPast).toBe(false);
        expect(readChip("2026-12-21", "2026-12-21T09:01")?.isPast).toBe(true);
    });

    it("shows the next date of a repeating reminder, and the last one once it is over", () => {
        const weekly = "2026-12-07 09:00 RRULE:FREQ=WEEKLY";
        const chip = (day: string, isPast: boolean) =>
            ({ text: expect.stringContaining(`tasks_view.due-${day}`), isPast });

        expect(readChip(weekly, "2026-12-21T09:00")).toEqual(chip("today", false));
        expect(readChip(weekly, "2026-12-27T10:00")).toEqual(chip("tomorrow", false));
        expect(readChip(`${weekly};COUNT=3`, "2026-12-22T10:00")).toEqual(chip("yesterday", true));
        expect(readChip(`${weekly};UNTIL=20261221T235959`, "2026-12-22T10:00")).toEqual(chip("yesterday", true));
    });

    it("offers the reminder of a new task as a chip with an arrow, which shows the picked time", () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const chip = (value: { date?: string; time?: string }) => {
            const button = renderInto(<ReminderButton value={value} onChange={() => {}} />)
                .querySelector(".task-reminder-button button.composer-toggle.dropdown-toggle");
            expect(button?.querySelector(".tn-icon.bx-bell")).not.toBeNull();
            return {
                hasLabel: !!button?.querySelector(".composer-toggle-label")?.textContent,
                name: button?.getAttribute("aria-label"),
                isPast: button?.classList.contains("past")
            };
        };
        expect(chip({})).toEqual({ hasLabel: false, name: "tasks_view.set-reminder", isPast: false });
        expect(chip({ date: "2026-12-21", time: "14:00" })).toEqual({ hasLabel: true, name: null, isPast: false });
        expect(chip({ date: "2026-12-21", time: "09:00" })).toEqual({ hasLabel: true, name: null, isPast: true });

        // The time passes on the clock of the reminder time zone.
        vi.setSystemTime(new Date("2026-12-26T00:01:00Z"));
        options.set("reminderTimeZone", "Asia/Tokyo");
        onTestFinished(() => options.set("reminderTimeZone", ""));
        expect(chip({ date: "2026-12-26", time: "09:00" }).isPast).toBe(true);
        expect(chip({ date: "2026-12-26", time: "09:02" }).isPast).toBe(false);
    });

    it("keeps a day picked without a time out of the reminder when a click outside closes the picker", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        options.load({ firstDayOfWeek: 1 } as Parameters<typeof options.load>[0]);
        const onChange = vi.fn();
        const container = renderInto(<ReminderButton value={{}} onChange={onChange} />);
        const toggle = container.querySelector<HTMLElement>(".task-reminder-button button");
        expect(toggle).not.toBeNull();

        toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        toggle?.click();
        const day = await vi.waitFor(() => {
            const found = document.querySelector<HTMLElement>("[data-calendar-date='2026-12-28']");
            expect(found).not.toBeNull();
            return found;
        });
        await act(async () => day?.click());
        document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        await vi.waitFor(() => expect(document.querySelector(".tn-popup")).toBeNull());

        expect(onChange).not.toHaveBeenCalled();
    });

    it("removes a picked reminder at No date and Done, though its time is required", async () => {
        const onChange = vi.fn();
        const container = renderInto(
            <ReminderButton value={{ date: "2026-12-28", time: "14:00" }} onChange={onChange} />);
        container.querySelector<HTMLElement>(".task-reminder-button button")?.click();
        const button = (key: string) =>
            document.querySelector<HTMLElement>(`.tn-popup [data-picker-button="${key}"]`);
        await vi.waitFor(() => expect(button("clear")).not.toBeNull());

        await act(async () => button("clear")?.click());
        expect(onChange).not.toHaveBeenCalled();
        await act(async () => button("done")?.click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith({});
    });

    it("edits the reminder in the pane's field, and empties it to remove the reminder", async () => {
        options.set("formattingLocale", "en");
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const task = buildNote({ id: "paneTask", title: "Task", "#reminder": "2026-12-28 14:00" });
        const attributeId = task.getOwnedLabels("reminder")[0]?.attributeId;
        const container = renderField(task, false);
        const input = container.querySelector<HTMLInputElement>(".task-reminder-row input");
        expect(input?.value).toBe("12/28/2026, 2:00 PM");
        expect(input?.getAttribute("aria-label")).toBe("tasks_view.reminder");
        const commit = (text: string) => act(async () => {
            if (!input) return;
            input.value = text;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });

        await commit("12/29/2026, 8:30 AM");
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/paneTask/attribute", expect.objectContaining({
            attributeId, value: "2026-12-29 08:30"
        }));

        await commit("");
        expect(remove).toHaveBeenCalledExactlyOnceWith(`notes/paneTask/attributes/${attributeId}`);

        const empty = renderField(buildNote({ title: "No reminder" }), false);
        expect(empty.querySelector<HTMLInputElement>(".task-reminder-row input")?.value).toBe("");
        expect(renderField(task, true).querySelector<HTMLInputElement>(".task-reminder-row input")?.disabled).toBe(true);
    });
});

function childOrThrow(note: FNote | undefined) {
    if (!note) throw new Error("fixture missing");
    return note;
}

/** The text of the chip of an open task with the reminder `value` at `now`, and whether it is faded. */
function readChip(value: string, now: string) {
    const chip = renderChip(buildNote({ title: "Task", "#reminder": value }), false, now)
        .querySelector(".task-reminder");
    return chip && { text: chip.textContent, isPast: chip.classList.contains("past") };
}

function renderChip(task: FNote, isDone: boolean, now = readNow()) {
    return renderInto(
        <ParentComponent.Provider value={new Component()}>
            <TaskReminder task={task} isDone={isDone} isReadOnly={false} now={now} />
        </ParentComponent.Provider>
    );
}

function renderField(task: FNote, isReadOnly: boolean) {
    return renderInto(
        <ParentComponent.Provider value={new Component()}>
            <TaskReminderField task={task} isReadOnly={isReadOnly} />
        </ParentComponent.Provider>
    );
}
