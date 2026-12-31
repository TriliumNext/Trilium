import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key and the values it interpolates.
vi.mock("../../../services/i18n", () => ({
    t: (key: string, opts?: Record<string, string>) =>
        [ key, ...Object.values(opts ?? {}) ].join("|")
}));

import { DEFAULT_TASK_STATES } from "@triliumnext/commons/src/lib/task_states.js";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import options from "../../../services/options";
import server from "../../../services/server";
import { NARROW_LAYOUT } from "../../../services/utils";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { useTimeZone } from "../../../test/time_zone";
import { preloadDropdownPopups } from "../../react/Dropdown";
import Menu from "../../react/Menu";
import { ParentComponent } from "../../react/react_utils";
import TaskDueDate, {
    buildDueDateMenuItem, DueDateButton, formatDueDate, getCompletedTooltip, isOverdue, readCompletedDate, readNow,
    setTaskDueDate, TaskCompletedDateField, TaskDueDateField, TaskDueNotificationField
} from "./TaskDueDate";
import TaskReminder, { ReminderButton } from "./TaskReminder";

beforeAll(() => preloadDropdownPopups());

describe("TaskDueDate", () => {
    useTimeZone("Europe/Bucharest");

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it("names the due day relative to today, then by weekday, then by date", () => {
        options.set("formattingLocale", "en");
        const today = "2026-12-21";

        expect(formatDueDate("2026-12-21", undefined, today)).toBe("tasks_view.due-today");
        expect(formatDueDate("2026-12-22", undefined, today)).toBe("tasks_view.due-tomorrow");
        expect(formatDueDate("2026-12-20", undefined, today)).toBe("tasks_view.due-yesterday");
        expect(formatDueDate("2026-12-23", undefined, today)).toBe("Wed");
        expect(formatDueDate("2026-12-27", undefined, today)).toBe("Sun");
        expect(formatDueDate("2026-12-28", undefined, today)).toBe("Dec 28");
        expect(formatDueDate("2026-12-14", undefined, today)).toBe("Dec 14");
        expect(formatDueDate("2027-01-04", undefined, today)).toBe("Jan 4, 2027");
        expect(formatDueDate("2026-12-21", "14:00", today))
            .toBe("tasks_view.due-with-time|tasks_view.due-today|2:00 PM");
    });

    it("counts a task as overdue once its time passes, or its whole day without a time", () => {
        expect(isOverdue("2026-12-20", undefined, "2026-12-21T00:01")).toBe(true);
        expect(isOverdue("2026-12-21", undefined, "2026-12-21T23:59")).toBe(false);
        expect(isOverdue("2026-12-21", "09:00", "2026-12-21T09:01")).toBe(true);
        expect(isOverdue("2026-12-21", "09:00", "2026-12-21T08:59")).toBe(false);
    });

    it("writes the due date and time, and removes what is not given", async () => {
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const task = buildNote({ id: "dueTask", title: "Task" });

        await setTaskDueDate(task, { date: "2026-12-28", time: "14:00" });
        await setTaskDueDate(task, { date: "2026-12-29" });
        await setTaskDueDate(task, { time: "14:00" });

        expect(setAttributes.mock.calls).toEqual([
            [ "dueTask", dueChanges("2026-12-28", "14:00") ],
            [ "dueTask", dueChanges("2026-12-29", null) ],
            [ "dueTask", dueChanges(null, null) ]
        ]);

        // An inherited due date or time is overridden by an empty label instead.
        setAttributes.mockClear();
        buildNote({
            title: "Dated",
            "#dueDate(inheritable)": "2026-12-01",
            "#dueTime(inheritable)": "09:00",
            children: [ { id: "inheritsDue", title: "Inherits due" } ]
        });
        const inheriting = froca.getNoteFromCache("inheritsDue");
        if (!inheriting) throw new Error("expected the child task");
        await setTaskDueDate(inheriting, { date: "2026-12-29" });
        await setTaskDueDate(inheriting, {});

        expect(setAttributes.mock.calls).toEqual([
            [ "inheritsDue", dueChanges("2026-12-29", "") ],
            [ "inheritsDue", dueChanges("", "") ]
        ]);
    });

    it("marks a past due date as overdue only while the task is open, and shows nothing without one", () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const late = buildNote({ title: "Late", "#dueDate": "2026-12-20" });
        const upcoming = buildNote({ title: "Upcoming", "#dueDate": "2026-12-21", "#dueTime": "10:00" });
        const undated = buildNote({ title: "Undated" });

        expect(renderChip(late, false).querySelector(".task-due-date")?.classList.contains("overdue")).toBe(true);
        expect(renderChip(late, false).querySelector(".task-due-date")?.classList.contains("use-note-color")).toBe(true);
        expect(renderChip(late, true).querySelector(".task-due-date")?.className).toBe("task-due-date done");
        const chip = renderChip(upcoming, false).querySelector(".task-due-date");
        expect(chip?.classList.contains("overdue")).toBe(false);
        expect(chip?.textContent).toContain("tasks_view.due-with-time|tasks_view.due-today");
        expect(renderChip(undated, false).querySelector(".task-due-date")).toBeNull();
    });

    it("shows when a completed task was completed in place of its due date, as a chip that opens nothing", () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        options.set("formattingLocale", "en");
        const done = buildNote({
            title: "Done", "#dueDate": "2026-12-28", "#taskState": "done",
            "#taskCompletedDate": "2026-12-20T11:05:30-05:00"
        });

        const chip = renderChip(done, true).querySelector(".task-due-date");
        expect(chip?.className).toBe("task-due-date task-completed-date done");
        expect(chip?.textContent).toBe("tasks_view.due-with-time|tasks_view.due-yesterday|6:05 PM");
        expect(chip?.querySelector(".bx-check")).not.toBeNull();
        expect(chip?.querySelector("button, .dropdown")).toBeNull();
        // Reopened, a stale date no longer stands in for the due date.
        expect(renderChip(done, false).querySelector(".task-due-date")?.className).toBe("task-due-date");

        expect(getCompletedTooltip("2026-12-20T18:05", "2026-12-28"))
            .toBe("tasks_view.completed-tooltip|tasks_view.due-with-time|Sunday, December 20, 2026|6:05 PM\n"
                + "tasks_view.due-tooltip|Monday, December 28, 2026");
        expect(getCompletedTooltip("2026-12-20", undefined))
            .toBe("tasks_view.completed-tooltip|Sunday, December 20, 2026");
        expect(readCompletedDate("2026-12-20 18:05:33")).toMatchObject({ date: "2026-12-20", time: "18:05" });
        expect(readCompletedDate("lately")).toBeUndefined();
    });

    it("edits when a completed task was completed in a field shown only while it is completed", async () => {
        options.set("formattingLocale", "en");
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(false);
        const task = buildNote({
            id: "completedField", title: "Task", "#taskState": "done", "#taskCompletedDate": "2026-12-20T18:05"
        });
        const renderField = (note: FNote, isReadOnly: boolean) => renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TaskCompletedDateField task={note} states={DEFAULT_TASK_STATES} isReadOnly={isReadOnly} />
            </ParentComponent.Provider>
        );
        const container = renderField(task, false);
        const input = container.querySelector<HTMLInputElement>(".task-completed-date-row input");
        expect(input?.value).toBe("12/20/2026, 6:05 PM");
        expect(input?.getAttribute("aria-label")).toBe("tasks_view.completed-date");
        const commit = (text: string) => act(async () => {
            if (!input) return;
            input.value = text;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });

        await commit("12/19/2026, 9:00 AM");
        expect(setLabel.mock.calls).toEqual([ [ "completedField", "taskCompletedDate", "2026-12-19T09:00:00+02:00" ] ]);
        await commit("");
        expect(removeLabel.mock.calls).toEqual([ [ task, "taskCompletedDate" ] ]);

        expect(renderField(task, true).querySelector<HTMLInputElement>(".task-completed-date-row input")?.disabled)
            .toBe(true);
        const open = buildNote({ title: "Open", "#taskCompletedDate": "2026-12-20T18:05" });
        expect(renderField(open, false).querySelector(".task-completed-date-row")).toBeNull();
    });

    it("offers the due date of a new task as a chip with an arrow, which shows the picked date", () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const chip = (date?: string) => {
            const button = renderInto(<DueDateButton value={{ date }} onChange={() => {}} />)
                .querySelector(".task-due-date-button button.composer-toggle.dropdown-toggle");
            expect(button?.querySelector(".tn-icon.bx-calendar")).not.toBeNull();
            return {
                label: button?.querySelector(".composer-toggle-label")?.textContent,
                name: button?.getAttribute("aria-label"),
                isOverdue: button?.classList.contains("overdue"),
                isTinted: button?.classList.contains("use-note-color")
            };
        };
        expect(chip()).toEqual({ label: undefined, name: "tasks_view.set-due-date", isOverdue: false, isTinted: false });
        // A picked date names the chip by its own text.
        expect(chip("2026-12-22")).toEqual({ label: "tasks_view.due-tomorrow", name: null, isOverdue: false, isTinted: false });
        expect(chip("2026-12-20")).toEqual({ label: "tasks_view.due-yesterday", name: null, isOverdue: true, isTinted: true });
    });

    it("keeps the picked day when a click outside closes the picker, and drops it on Escape", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        options.load({ firstDayOfWeek: 1 } as Parameters<typeof options.load>[0]);
        const onChange = vi.fn();
        const container = renderInto(<DueDateButton value={{}} onChange={onChange} />);
        const toggle = container.querySelector<HTMLElement>(".task-due-date-button button");
        expect(toggle).not.toBeNull();
        const pickDay = async () => {
            toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle?.click();
            const day = await vi.waitFor(() => {
                const found = document.querySelector<HTMLElement>("[data-calendar-date='2026-12-28']");
                expect(found).not.toBeNull();
                return found;
            });
            await act(async () => day?.click());
        };
        const isOpen = () => !!document.querySelector(".tn-popup");

        await pickDay();
        document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        await vi.waitFor(() => expect(isOpen()).toBe(false));
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ date: "2026-12-28" });

        onChange.mockClear();
        await pickDay();
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await vi.waitFor(() => expect(isOpen()).toBe(false));
        expect(onChange).not.toHaveBeenCalled();
    });

    it("removes the due date at No date, once Done or a click outside confirms it", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        options.load({ firstDayOfWeek: 1 } as Parameters<typeof options.load>[0]);
        const onChange = vi.fn();
        const container = renderInto(
            <DueDateButton value={{ date: "2026-12-28", time: "14:00" }} onChange={onChange} />);
        const toggle = container.querySelector<HTMLElement>(".task-due-date-button button");
        const pickNoDate = async () => {
            toggle?.click();
            await vi.waitFor(() => expect(isPressed("clear")).toBe("false"));
            await act(async () => pickerButton("clear")?.click());
            expect(isPressed("clear")).toBe("true");
            expect(document.querySelector(".calendar-date-active")).toBeNull();
            expect(onChange).not.toHaveBeenCalled();
        };
        const isClosed = () => vi.waitFor(() => expect(pickerButton("clear")).toBeNull());

        const endings: [ string, () => void, boolean ][] = [
            [ "done", () => pickerButton("done")?.click(), true ],
            [ "outside", () => pressOutside(), true ],
            [ "cancel", () => pickerButton("cancel")?.click(), false ],
            [ "escape", () => document.body.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), false ]
        ];
        for (const [ name, end, isRemoved ] of endings) {
            await pickNoDate();
            await act(async () => end());
            await isClosed();
            expect(onChange.mock.calls, name).toEqual(isRemoved ? [ [ {} ] ] : []);
            onChange.mockClear();
        }
    });

    it("opens the pickers of a row and of a new task as a sheet on a phone", async () => {
        const { device } = window.glob;
        window.glob.device = "mobile";
        onTestFinished(() => { window.glob.device = device; });
        const matchMedia = window.matchMedia.bind(window);
        vi.spyOn(window, "matchMedia").mockImplementation((media) => media === NARROW_LAYOUT
            ? { matches: true, media, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList
            : matchMedia(media));
        const task = buildNote({ title: "Task", "#dueDate": "2026-12-28", "#reminder": "2026-12-28 10:00" });
        const pickers = {
            dueDate: renderChip(task, false),
            reminder: renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <TaskReminder task={task} isDone={false} isReadOnly={false} now={readNow()} />
                </ParentComponent.Provider>
            ),
            newDueDate: renderInto(<DueDateButton value={{}} onChange={() => {}} />),
            newReminder: renderInto(<ReminderButton value={{}} onChange={() => {}} />)
        };

        for (const [ name, container ] of Object.entries(pickers)) {
            await act(async () => container.querySelector<HTMLElement>("button")?.click());
            const popup = document.querySelector(".tn-popup:not([data-closing])");
            expect(popup?.querySelector(".date-picker"), name).not.toBeNull();
            expect(popup?.classList.contains("mobile-bottom-menu"), name).toBe(true);
            await act(async () => pickerButton("cancel")?.click());
            await vi.waitFor(() => expect(pickerButton("cancel"), name).toBeNull());
        }
    });

    it("gives a time picked without a day today", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const onChange = vi.fn();
        const container = renderInto(<DueDateButton value={{}} onChange={onChange} />);
        container.querySelector<HTMLElement>(".task-due-date-button button")?.click();
        await vi.waitFor(() => expect(isPressed("clear")).toBe("true"));
        const pickValue = (column: string, value: number) => act(async () => document
            .querySelector<HTMLElement>(`.calendar-time-${column} [data-picker-offset='${value}']`)
            ?.click());
        await pickValue("minutes", 30);
        expect(isPressed("clear")).toBe("true");
        await pickValue("hours", 9);
        expect([ isPressed("clear"), isPressed("today") ]).toEqual([ "false", "true" ]);
        await act(async () => pickerButton("done")?.click());
        await vi.waitFor(() => expect(pickerButton("done")).toBeNull());
        expect(onChange.mock.calls).toEqual([ [ { date: "2026-12-21", time: "09:30" } ] ]);
    });

    it("edits the due date in a field that takes an optional time, and empties it to remove both", async () => {
        options.set("formattingLocale", "en");
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const task = buildNote({ id: "fieldTask", title: "Task", "#dueDate": "2026-12-28", "#dueTime": "14:00" });
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TaskDueDateField task={task} isReadOnly={false} />
            </ParentComponent.Provider>
        );
        const input = container.querySelector<HTMLInputElement>(".task-due-date-row input");
        expect(input?.value).toBe("12/28/2026, 2:00 PM");
        expect(input?.getAttribute("aria-label")).toBe("tasks_view.due-date");
        const commit = (text: string) => act(async () => {
            if (!input) return;
            input.value = text;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });

        await commit("12/29/2026");
        expect(setAttributes.mock.calls).toEqual([ [ "fieldTask", dueChanges("2026-12-29", null) ] ]);

        setAttributes.mockClear();
        await commit("");
        expect(setAttributes.mock.calls).toEqual([ [ "fieldTask", dueChanges(null, null) ] ]);

        const locked = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TaskDueDateField task={task} isReadOnly />
            </ParentComponent.Provider>
        );
        expect(locked.querySelector<HTMLInputElement>(".task-due-date-row input")?.disabled).toBe(true);
    });

    it("offers the notification of a task with a due date, and writes an edit into its own task",
        async () => {
            const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
            let container: HTMLElement | undefined;
            const show = (task: FNote, isReadOnly = false) => act(async () => {
                const field = (
                    <ParentComponent.Provider value={new Component()}>
                        <TaskDueNotificationField task={task} isReadOnly={isReadOnly} />
                    </ParentComponent.Provider>
                );
                if (container) {
                    render(field, container);
                } else {
                    container = renderInto(field);
                }
            });
            const toggle = () => container?.querySelector<HTMLInputElement>("input.switch-toggle");
            const undated = buildNote({ title: "Task", "#due": "" });
            for (const task of [ undated, buildNote({ title: "Task", "#dueDate": "soon" }) ]) {
                await show(task);
                expect(toggle()).toBeNull();
            }

            const first = buildNote({
                id: "firstDue", title: "First", "#dueDate": "2026-12-28", "#due": "",
                "#due:notifyBeforeStart": "90m"
            });
            await show(first, true);
            expect([ toggle()?.checked, toggle()?.disabled ]).toEqual([ true, true ]);
            await show(first);
            expect(toggle()?.disabled).toBe(false);

            // The pane shows another task before the edit of a custom time is written.
            const amount = container?.querySelector<HTMLInputElement>(".duration-input input");
            await act(async () => {
                if (!amount) throw new Error("expected the custom time");
                amount.value = "45";
                amount.dispatchEvent(new Event("input", { bubbles: true }));
            });
            expect(put).not.toHaveBeenCalled();
            await show(buildNote({ id: "secondDue", title: "Second", "#dueDate": "2026-12-29" }));
            expect(toggle()?.checked).toBe(false);
            await vi.waitFor(() => expect(put).toHaveBeenCalledOnce());
            expect(put.mock.calls[0]).toMatchObject([ "notes/firstDue/attribute",
                { name: "due:notifyBeforeStart", value: "45m" } ]);
        });

    it("sets the due date from a menu item whose submenu holds the picker", () => {
        const item = buildDueDateMenuItem(buildNote({ title: "Task" }));

        expect(item).toMatchObject({ title: "tasks_view.due-date", submenuClassName: "tn-picker-submenu" });
        expect("items" in item && item.items?.map((sub) => sub.kind)).toEqual([ "custom" ]);
    });

    it("keeps the menu open at No date, and removes the due date at Done", async () => {
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const task = buildNote({ id: "menuTask", title: "Task", "#dueDate": "2026-12-28" });
        const item = buildDueDateMenuItem(task);
        const items = "items" in item ? item.items ?? [] : [];
        const onClose = vi.fn();
        await act(async () => {
            renderInto(<Menu anchor={{ x: 0, y: 0 }} items={items} onClose={onClose} />);
        });

        expect(isPressed("clear")).toBe("false");
        await act(async () => pickerButton("clear")?.click());
        expect(isPressed("clear")).toBe("true");
        expect(onClose).not.toHaveBeenCalled();
        expect(setAttributes).not.toHaveBeenCalled();

        await act(async () => pickerButton("done")?.click());
        expect(onClose).toHaveBeenCalledOnce();
        expect(setAttributes.mock.calls).toEqual([ [ "menuTask", dueChanges(null, null) ] ]);
    });
});

/** A button of the row below the calendar, by its key. */
function pickerButton(key: string) {
    return document.querySelector<HTMLElement>(
        `.tn-popup:not([data-closing]) [data-picker-button="${key}"]`);
}

function isPressed(key: string) {
    return pickerButton(key)?.getAttribute("aria-pressed");
}

function pressOutside() {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
}

/** The changes that write `date` and `time` as a due date, `null` for a label to remove. */
function dueChanges(date: string | null, time: string | null) {
    return [ { type: "label", name: "dueDate", value: date }, { type: "label", name: "dueTime", value: time } ];
}

function renderChip(task: FNote, isDone: boolean) {
    return renderInto(
        <ParentComponent.Provider value={new Component()}>
            <TaskDueDate task={task} isDone={isDone} isReadOnly={false} now={readNow()} />
        </ParentComponent.Provider>
    );
}
