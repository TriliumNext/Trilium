import "./TaskPriority.css";

import { clsx } from "clsx";

import type { CommandNames } from "../../../components/app_context";
import FNote from "../../../entities/fnote";
import type { MenuItem } from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import cssClassManager from "../../../services/css_class_manager";
import { t } from "../../../services/i18n";
import { getComposerToggleProps } from "../../react/Composer";
import type { DropdownProps } from "../../react/Dropdown";
import FormDropdownList from "../../react/FormDropdownList";
import { useNoteLabel } from "../../react/hooks/note";
import Icon from "../../react/Icon";
import { EventRow } from "../calendar/EventField";
import { clearTaskLabel } from "./task_labels";

/** The priorities a task can take in `#taskPriority`, lowest first. A task without one has none. */
export const TASK_PRIORITIES = [ "low", "medium", "high" ] as const;
export type TaskPriority = typeof TASK_PRIORITIES[number];

/** The key of "no priority" in the lists of priorities. */
const NO_PRIORITY = "none";

/** The red of the high priority and of an overdue task. */
const URGENT_COLOR = "#e64d4d";

/**
 * The icon and the color of each priority. The shape tells the priorities apart on its own, so that
 * they read without color, as on an E-ink screen. The colors are those of the default task states.
 */
const PRIORITY_LOOKS: Record<TaskPriority, { icon: string; color: string }> = {
    low: { icon: "bx bxs-down-arrow", color: "#4d7ee6" },
    // Boxicons has no solid bar as heavy as its triangles, so `TaskPriority.css` draws one.
    medium: { icon: "bx task-priority-bar", color: "#e6a23c" },
    high: { icon: "bx bxs-up-arrow", color: URGENT_COLOR }
};

/** The icon of a task's priority in its row, in the color of the priority. Shown for an open task only. */
export function TaskPriorityIcon({ task, isDone }: { task: FNote; isDone: boolean }) {
    const [ value ] = useNoteLabel(task, "taskPriority");
    const priority = parseTaskPriority(value);
    if (isDone || !priority) return null;

    return (
        <Icon
            className={getPriorityIconClass(priority)}
            icon={PRIORITY_LOOKS[priority].icon}
            title={t(`tasks_view.priority-tooltip-${priority}`)}
        />
    );
}

/**
 * The priority of a task that is yet to be created, as a chip that opens the list of the priorities
 * and shows the picked one, if any, with its icon and color.
 */
export function PriorityButton({ value, onChange }: {
    value: TaskPriority | undefined;
    onChange(value: TaskPriority | undefined): void;
}) {
    return (
        <PriorityList
            className="task-priority-button"
            {...getComposerToggleProps(value
                ? {
                    icon: PRIORITY_LOOKS[value].icon,
                    iconClassName: getPriorityIconClass(value),
                    label: t(`tasks_view.priority-${value}`),
                    title: t(`tasks_view.priority-tooltip-${value}`)
                }
                : { icon: "bx bx-sort", title: t("tasks_view.set-priority") })}
            mobileBottomSheet
            value={value}
            onPick={onChange}
        />
    );
}

/** The priority of `task` as a list of the priorities with their icons, for the task pane. */
export function TaskPriorityField({ task, isReadOnly }: { task: FNote; isReadOnly: boolean }) {
    const [ value ] = useNoteLabel(task, "taskPriority");

    return (
        <EventRow icon="bx-sort" title={t("tasks_view.priority")} className="task-priority-row">
            <PriorityList
                value={parseTaskPriority(value)}
                onPick={(picked) => void setTaskPriority(task, picked)}
                disabled={isReadOnly}
                buttonProps={{ "aria-label": t("tasks_view.priority") }}
            />
        </EventRow>
    );
}

/** The list of the priorities with their icons, `value` highlighted, in a dropdown. */
function PriorityList({ value, onPick, ...dropdownProps }: Omit<DropdownProps, "children"> & {
    value: TaskPriority | undefined;
    onPick(value: TaskPriority | undefined): void;
}) {
    return (
        <FormDropdownList
            values={getPriorityOptions()}
            keyProperty="value"
            titleProperty="title"
            iconProperty="icon"
            iconClassNameProperty="iconClass"
            dividerBeforeProperty="dividerBefore"
            currentValue={value ?? NO_PRIORITY}
            onChange={(picked) => onPick(parseTaskPriority(picked))}
            {...dropdownProps}
        />
    );
}

/** The item of the task menu whose submenu picks the priority of `task`, with the current one checked. */
export function buildPriorityMenuItem(task: FNote): MenuItem<CommandNames> {
    const current = parseTaskPriority(task.getLabelValue("taskPriority")) ?? NO_PRIORITY;
    return {
        title: t("tasks_view.priority"),
        uiIcon: "bx bx-sort",
        items: getPriorityOptions().flatMap((option): MenuItem<CommandNames>[] => [
            ...(option.dividerBefore ? [ { kind: "separator" as const } ] : []),
            {
                title: option.title,
                uiIcon: option.icon,
                iconColorClass: option.iconClass,
                checked: option.value === current,
                handler: () => void setTaskPriority(task, parseTaskPriority(option.value))
            }
        ])
    };
}

/**
 * Writes `#taskPriority` on `task`, or clears it for no priority (`clearTaskLabel()`), which leaves an
 * empty value where the task inherits one.
 */
export async function setTaskPriority(task: FNote, priority: TaskPriority | undefined) {
    if (priority) {
        await attributes.setLabel(task.noteId, "taskPriority", priority);
    } else {
        await clearTaskLabel(task, "taskPriority");
    }
}

/** The `#taskPriority` label that a new task with the priority `value` gets. */
export function priorityAttributes(value: TaskPriority | undefined) {
    return value ? [ { type: "label" as const, name: "taskPriority", value } ] : [];
}

/** `value` as a priority, or `undefined` for an empty value or one that is no priority, such as `5`. */
export function parseTaskPriority(value: string | null | undefined): TaskPriority | undefined {
    return TASK_PRIORITIES.find((priority) => priority === value);
}

/**
 * The priorities, highest first, so that each triangle points toward its end of the list, and then
 * no priority, as a gray circle after a separator, as the field and the menu list them. The order is
 * the one in which the task list sorts. A task row shows no icon for no priority (`TaskPriorityIcon`).
 */
function getPriorityOptions() {
    return [
        ...TASK_PRIORITIES.toReversed().map((priority) => ({
            value: priority,
            title: t(`tasks_view.priority-${priority}`),
            icon: PRIORITY_LOOKS[priority].icon,
            iconClass: getPriorityIconClass(priority),
            dividerBefore: false
        })),
        {
            value: NO_PRIORITY,
            title: t("tasks_view.priority-none"),
            icon: "bx bx-circle",
            iconClass: "task-priority-icon task-priority-none",
            dividerBefore: true
        }
    ];
}

/** The classes that give an overdue task its red as `--custom-color`, adjusted to the theme. */
export function getOverdueColorClass() {
    return cssClassManager.createClassForColor(URGENT_COLOR);
}

/**
 * The classes that tint the icon of `priority`: `createClassForColor()` gives its color, adjusted to
 * the light or dark theme, and `use-note-color`, which menus and dropdown lists apply to an icon.
 */
function getPriorityIconClass(priority: TaskPriority) {
    return clsx("task-priority-icon", cssClassManager.createClassForColor(PRIORITY_LOOKS[priority].color));
}
