import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key and the values it interpolates.
vi.mock("../../../services/i18n", () => ({
    t: (key: string, opts?: Record<string, string>) =>
        [ key, ...Object.values(opts ?? {}) ].join("|")
}));

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import TaskDueDate, {
    buildDueDateMenuItem, DueDateButton, formatDueDate, isOverdue, readNow, setTaskDueDate, TaskDueDateField
} from "./TaskDueDate";

describe("TaskDueDate", () => {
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
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(false);
        const task = buildNote({ id: "dueTask", title: "Task" });

        await setTaskDueDate(task, { date: "2026-12-28", time: "14:00" });
        await setTaskDueDate(task, { date: "2026-12-29" });
        await setTaskDueDate(task, { time: "14:00" });

        expect(setLabel.mock.calls).toEqual([
            [ "dueTask", "dueDate", "2026-12-28" ],
            [ "dueTask", "dueTime", "14:00" ],
            [ "dueTask", "dueDate", "2026-12-29" ]
        ]);
        expect(removeLabel.mock.calls).toEqual([
            [ task, "dueTime" ],
            [ task, "dueDate" ],
            [ task, "dueTime" ]
        ]);

        // An inherited due date or time is overridden by an empty label instead.
        setLabel.mockClear();
        removeLabel.mockClear();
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

        expect(setLabel.mock.calls).toEqual([
            [ "inheritsDue", "dueDate", "2026-12-29" ],
            [ "inheritsDue", "dueTime", "" ],
            [ "inheritsDue", "dueDate", "" ],
            [ "inheritsDue", "dueTime", "" ]
        ]);
        expect(removeLabel).not.toHaveBeenCalled();
    });

    it("marks a past due date as overdue only while the task is open, and shows nothing without one", () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const late = buildNote({ title: "Late", "#dueDate": "2026-12-20" });
        const upcoming = buildNote({ title: "Upcoming", "#dueDate": "2026-12-21", "#dueTime": "10:00" });
        const undated = buildNote({ title: "Undated" });

        expect(renderChip(late, false).querySelector(".task-due-date")?.classList.contains("overdue")).toBe(true);
        expect(renderChip(late, true).querySelector(".task-due-date")?.className).toBe("task-due-date done");
        const chip = renderChip(upcoming, false).querySelector(".task-due-date");
        expect(chip?.classList.contains("overdue")).toBe(false);
        expect(chip?.textContent).toContain("tasks_view.due-with-time|tasks_view.due-today");
        expect(renderChip(undated, false).querySelector(".task-due-date")).toBeNull();
    });

    it("offers a calendar button until a new task has a due date, then its chip", () => {
        const empty = renderInto(<DueDateButton value={{}} onChange={() => {}} />);
        const button = empty.querySelector(".task-due-date-button button.icon-action.bx.bx-calendar");
        expect(button?.getAttribute("aria-label")).toBe("tasks_view.set-due-date");
        expect(button?.querySelector(".bx")).toBeNull();
        expect(empty.querySelector(".task-due-date")).toBeNull();

        const dated = renderInto(<DueDateButton value={{ date: "2026-12-28" }} onChange={() => {}} />);
        expect(dated.querySelector(".task-due-date-button")).toBeNull();
        expect(dated.querySelector(".task-due-date")).not.toBeNull();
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

    it("edits the due date in a field that takes an optional time, and empties it to remove both", async () => {
        options.set("formattingLocale", "en");
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(false);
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
        expect(setLabel.mock.calls).toEqual([ [ "fieldTask", "dueDate", "2026-12-29" ] ]);
        expect(removeLabel.mock.calls).toEqual([ [ task, "dueTime" ] ]);

        setLabel.mockClear();
        removeLabel.mockClear();
        await commit("");
        expect(setLabel).not.toHaveBeenCalled();
        expect(removeLabel.mock.calls).toEqual([ [ task, "dueDate" ], [ task, "dueTime" ] ]);

        const locked = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TaskDueDateField task={task} isReadOnly />
            </ParentComponent.Provider>
        );
        expect(locked.querySelector<HTMLInputElement>(".task-due-date-row input")?.disabled).toBe(true);
    });

    it("sets the due date from a menu item whose submenu holds the picker", () => {
        const item = buildDueDateMenuItem(buildNote({ title: "Task" }));

        expect(item).toMatchObject({ title: "tasks_view.due-date", submenuClassName: "tn-picker-submenu" });
        expect("items" in item && item.items?.map((sub) => sub.kind)).toEqual([ "custom" ]);
    });
});

function renderChip(task: FNote, isDone: boolean) {
    return renderInto(
        <ParentComponent.Provider value={new Component()}>
            <TaskDueDate task={task} isDone={isDone} isReadOnly={false} now={readNow()} />
        </ParentComponent.Provider>
    );
}
