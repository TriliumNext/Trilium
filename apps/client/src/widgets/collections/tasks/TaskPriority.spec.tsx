import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key.
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

import type { CommandNames } from "../../../components/app_context";
import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import type { MenuCommandItem } from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import { buildPriorityMenuItem, PriorityButton, setTaskPriority, TaskPriorityField, TaskPriorityIcon } from "./TaskPriority";

describe("TaskPriority", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("writes the priority, removes it for none, and overrides an inherited one", async () => {
        const { setLabel, removeLabel } = spyOnLabels();
        const task = buildNote({ id: "writePriority", title: "Write", "#taskPriority": "low" });

        await setTaskPriority(task, "high");
        await setTaskPriority(task, undefined);
        expect(setLabel.mock.calls).toEqual([ [ "writePriority", "taskPriority", "high" ] ]);
        expect(removeLabel.mock.calls).toEqual([ [ task, "taskPriority" ] ]);

        setLabel.mockClear();
        removeLabel.mockClear();
        buildNote({
            title: "Urgent things",
            "#taskPriority(inheritable)": "high",
            children: [ { id: "inheritsPriority", title: "Inherits" } ]
        });
        const child = froca.getNoteFromCache("inheritsPriority");
        if (!child) throw new Error("expected the child task");
        await setTaskPriority(child, undefined);
        expect(setLabel.mock.calls).toEqual([ [ "inheritsPriority", "taskPriority", "" ] ]);
        expect(removeLabel).not.toHaveBeenCalled();
    });

    it("marks every priority of an open task with its own shape in its own color", () => {
        const mark = (priority: string | undefined, isDone = false) => {
            const task = buildNote({ title: "Mark", ...(priority !== undefined && { "#taskPriority": priority }) });
            return renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <div><TaskPriorityIcon task={task} isDone={isDone} /></div>
                </ParentComponent.Provider>
            ).querySelector<HTMLElement>(".task-priority-icon");
        };

        const marks = [ mark("low"), mark("medium"), mark("high") ];
        expect(marks.map((icon) => [
            [ "bxs-down-arrow", "task-priority-bar", "bxs-up-arrow" ].find((name) => icon?.classList.contains(name)),
            icon?.classList.contains("use-note-color"),
            icon?.getAttribute("title")
        ])).toEqual([
            [ "bxs-down-arrow", true, "tasks_view.priority-tooltip-low" ],
            [ "task-priority-bar", true, "tasks_view.priority-tooltip-medium" ],
            [ "bxs-up-arrow", true, "tasks_view.priority-tooltip-high" ]
        ]);
        expect(new Set(marks.map((icon) => colorClassOf(icon))).size).toBe(3);
        expect([ mark(undefined), mark("5"), mark("high", true) ]).toEqual([ null, null, null ]);
    });

    it("shows the priority in the pane as a list of the levels, highest first and none apart, and writes the one picked", async () => {
        const { setLabel, removeLabel } = spyOnLabels();
        const task = buildNote({ id: "fieldPriority", title: "Field", "#taskPriority": "medium" });
        const button = renderField(task, false);
        expect(button?.textContent).toContain("tasks_view.priority-medium");
        expect(button?.getAttribute("aria-label")).toBe("tasks_view.priority");
        expect(button?.querySelector(".tn-icon.task-priority-bar.use-note-color")).not.toBeNull();

        button?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        button?.click();
        const items = await vi.waitFor(() => {
            const found = [ ...document.querySelectorAll<HTMLElement>(".dropdown-item") ];
            expect(found.length).toBeGreaterThan(0);
            return found;
        });
        expect(items.map((item) => item.textContent?.trim())).toEqual([
            "tasks_view.priority-high", "tasks_view.priority-medium", "tasks_view.priority-low", "tasks_view.priority-none"
        ]);
        const rows = [ ...document.querySelectorAll(".dropdown-item, .dropdown-divider") ];
        expect(rows.map((row) => row.classList.contains("dropdown-divider"))).toEqual([ false, false, false, true, false ]);
        expect(items[3]?.querySelector(".tn-icon.bx-circle.task-priority-none")).not.toBeNull();
        const colors = items.map((item) => colorClassOf(item.querySelector(".tn-icon.use-note-color")));
        expect(colors[3]).toBeUndefined();
        expect(new Set(colors.slice(0, 3)).size).toBe(3);
        expect(colors.slice(0, 3)).not.toContain(undefined);

        await act(async () => items[0]?.click());
        expect(setLabel.mock.calls).toEqual([ [ "fieldPriority", "taskPriority", "high" ] ]);
        await act(async () => items[3]?.click());
        expect(removeLabel.mock.calls).toEqual([ [ task, "taskPriority" ] ]);

        const unknown = renderField(buildNote({ title: "Unknown", "#taskPriority": "5" }), true);
        expect(unknown?.textContent).toContain("tasks_view.priority-none");
        expect(unknown?.querySelector(".tn-icon.bx-circle.task-priority-none")).not.toBeNull();
        expect(unknown?.disabled).toBe(true);
    });

    it("picks the priority of a new task from a chip with an arrow, which shows the picked one in its color", async () => {
        const onChange = vi.fn();
        const render = (value?: "high") =>
            renderInto(<PriorityButton value={value} onChange={onChange} />).querySelector<HTMLButtonElement>("button");

        const empty = render();
        expect(empty?.classList.contains("dropdown-toggle")).toBe(true);
        expect(empty?.querySelector(".tn-icon.bx-sort")).not.toBeNull();
        expect(empty?.getAttribute("aria-label")).toBe("tasks_view.set-priority");
        expect(empty?.textContent).toBe("");
        const pick = async (button: HTMLButtonElement | null, title: string) => {
            button?.click();
            const item = await vi.waitFor(() => {
                const found = [ ...document.querySelectorAll<HTMLElement>(".task-priority-button .dropdown-item") ]
                    .find((row) => row.textContent?.trim() === title);
                if (!found) throw new Error(`no item ${title}`);
                return found;
            });
            await act(async () => item.click());
        };
        await pick(empty, "tasks_view.priority-high");
        expect(onChange.mock.calls).toEqual([ [ "high" ] ]);

        const high = render("high");
        expect(colorClassOf(high?.querySelector(".tn-icon.bxs-up-arrow"))).toBeDefined();
        expect(high?.textContent).toBe("tasks_view.priority-high");
        expect(high?.hasAttribute("aria-label")).toBe(false);
        await vi.waitFor(() => expect(document.querySelector(".task-priority-button .dropdown-item")).toBeNull());
        await pick(high, "tasks_view.priority-none");
        expect(onChange.mock.lastCall).toEqual([ undefined ]);
    });

    it("offers the levels in a submenu of the task menu, highest first and none apart, with the current one checked", async () => {
        const { setLabel, removeLabel } = spyOnLabels();
        const task = buildNote({ id: "menuPriority", title: "Menu", "#taskPriority": "low" });

        const item = buildPriorityMenuItem(task);
        expect(item).toMatchObject({ title: "tasks_view.priority", uiIcon: "bx bx-sort" });
        const entries = "items" in item ? item.items ?? [] : [];
        expect(entries.map((entry) => "kind" in entry ? entry.kind : "level"))
            .toEqual([ "level", "level", "level", "separator", "level" ]);
        const levels = entries
            .filter((level): level is MenuCommandItem<CommandNames> => "handler" in level);
        // Every level has an icon, so the check of a checked one goes at the trailing edge.
        expect(levels.map((level) => [ level.title, level.uiIcon, level.checked ])).toEqual([
            [ "tasks_view.priority-high", "bx bxs-up-arrow", false ],
            [ "tasks_view.priority-medium", "bx task-priority-bar", false ],
            [ "tasks_view.priority-low", "bx bxs-down-arrow", true ],
            [ "tasks_view.priority-none", "bx bx-circle", false ]
        ]);
        const unprioritized = buildPriorityMenuItem(buildNote({ title: "No priority" }));
        expect("items" in unprioritized && unprioritized.items?.at(-1)).toMatchObject({ title: "tasks_view.priority-none", checked: true });
        expect(levels[3]?.iconColorClass).toBe("task-priority-icon task-priority-none");
        expect(levels.slice(0, 3).map((level) => level.iconColorClass?.includes("use-note-color"))).toEqual([ true, true, true ]);
        expect(new Set(levels.slice(0, 3).map((level) => level.iconColorClass)).size).toBe(3);

        const click = new MouseEvent("click");
        await act(async () => levels[1]?.handler?.(levels[1], click));
        await act(async () => levels[3]?.handler?.(levels[3], click));
        expect(setLabel.mock.calls).toEqual([ [ "menuPriority", "taskPriority", "medium" ] ]);
        expect(removeLabel.mock.calls).toEqual([ [ task, "taskPriority" ] ]);
    });
});

function renderField(task: FNote, isReadOnly: boolean) {
    return renderInto(
        <ParentComponent.Provider value={new Component()}>
            <TaskPriorityField task={task} isReadOnly={isReadOnly} />
        </ParentComponent.Provider>
    ).querySelector<HTMLButtonElement>(".task-priority-row button");
}

function spyOnLabels() {
    return {
        setLabel: vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined),
        removeLabel: vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(false)
    };
}

/** The `color-*` class that `createClassForColor()` gives an icon, or `undefined` without one. */
function colorClassOf(icon: Element | null | undefined) {
    return [ ...icon?.classList ?? [] ].find((name) => name.startsWith("color-"));
}
