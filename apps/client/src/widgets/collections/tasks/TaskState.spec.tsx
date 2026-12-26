import type { TaskStateDef } from "@triliumnext/commons";
import {
    TASK_STATE_LABELS, type TaskPlanLabel, type TaskPlanLabelName
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    TASK_LABEL_FIXTURES, TASK_MOVE_FIXTURES
} from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import { DEFAULT_TASK_STATES } from "@triliumnext/commons/src/lib/task_states.js";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key.
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

const mocks = vi.hoisted(() => ({
    getTaskStateDefinitions: vi.fn(),
    openCustomTaskStateConfig: vi.fn()
}));
vi.mock("../../../services/task_states", () => mocks);

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import contextMenu, { type MenuCommandItem } from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import { menuName } from "../../../services/utils";
import { buildEventTree, buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { useTimeZone } from "../../../test/time_zone";
import { ParentComponent } from "../../react/react_utils";
import type { AnsweredRound } from "./TaskRecurrence";
import {
    planTaskState, readTaskLabels, setTaskState, TaskStateCheckbox, TaskStateField, useTaskStates
} from "./TaskState";

/** The default states, with a hidden one and one more that counts as completed. */
const STATES: TaskStateDef[] = [
    ...DEFAULT_TASK_STATES,
    { name: "later", title: "Later", markdownSymbol: ">", isCompleted: false, icon: "bx bx-time", isHidden: true },
    { name: "shipped", title: "Shipped", markdownSymbol: "!", isCompleted: true, icon: "bx bx-rocket", color: "#4d7ee6" }
];

describe("TaskState", () => {
    useTimeZone("Europe/Bucharest");

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it("writes the state, dates the entry into a completed state and clears the date on reopening", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const setAttributes = spyOnAttributes();
        const open = buildNote({ id: "stateOpen", title: "Open" });
        const doing = buildNote({ id: "stateDoing", title: "Doing", "#taskState": "doing" });
        const done = buildNote({ id: "stateDone", title: "Done", "#taskState": "done", "#taskCompletedDate": "2026-12-20T18:00" });

        await setTaskState(open, "doing", STATES);
        expect(setAttributes.mock.calls).toEqual([ [ "stateOpen", [
            { type: "label", name: "taskCompletedDate", value: null },
            { type: "label", name: "taskState", value: "doing" }
        ] ] ]);

        setAttributes.mockClear();
        await setTaskState(doing, "shipped", STATES);
        expect(setAttributes.mock.calls).toEqual([ [ "stateDoing", [
            { type: "label", name: "taskCompletedDate", value: "2026-12-21T09:30:00+02:00" },
            { type: "label", name: "taskState", value: "shipped" }
        ] ] ]);

        // From one completed state to another, the task keeps the time it was completed.
        setAttributes.mockClear();
        await setTaskState(done, "shipped", STATES);
        expect(setAttributes.mock.calls).toEqual([ [ "stateDone", [ { type: "label", name: "taskState", value: "shipped" } ] ] ]);

        setAttributes.mockClear();
        await setTaskState(done, "none", STATES);
        expect(setAttributes.mock.calls).toEqual([ [ "stateDone", CLEARED ] ]);
    });

    it("reopens a task that inherits a completed state by overriding the inherited labels", async () => {
        const setAttributes = spyOnAttributes();
        buildNote({
            title: "Finished",
            "#taskState(inheritable)": "done",
            "#taskCompletedDate(inheritable)": "2026-12-20T18:00",
            children: [ { id: "inheritsDone", title: "Inherits done" } ]
        });
        const task = froca.getNoteFromCache("inheritsDone");
        if (!task) throw new Error("expected the child task");

        await setTaskState(task, "none", STATES);

        expect(setAttributes.mock.calls).toEqual([ [ "inheritsDone", [
            { type: "label", name: "taskCompletedDate", value: "" },
            { type: "label", name: "taskState", value: "none" }
        ] ] ]);
    });

    it("draws the checkbox in the task's state, checked for a completed one", () => {
        const doing = renderCheckbox(buildNote({ title: "Doing", "#taskState": "doing" }));
        expect(doing?.classList.contains("tn-task-checkbox")).toBe(true);
        expect(doing?.dataset.triliumTaskState).toBe("doing");
        expect(doing?.checked).toBe(false);
        expect(doing?.title).toBe("Doing");
        expect(doing?.getAttribute("aria-label")).toBe("Doing");

        const shipped = renderCheckbox(buildNote({ title: "Shipped", "#taskState": "shipped" }));
        expect(shipped?.checked).toBe(true);
        const open = renderCheckbox(buildNote({ title: "Open" }));
        expect(open?.dataset.triliumTaskState).toBe("none");
        expect(renderCheckbox(buildNote({ title: "Locked" }), true)?.disabled).toBe(true);
    });

    it("checks a task off with a click, steps to the next state with a middle click, and reopens it", async () => {
        const setAttributes = spyOnAttributes();
        const task = buildNote({ id: "cycleTask", title: "Cycle", "#taskState": "doing" });
        const box = renderCheckbox(task);

        await act(async () => box?.click());
        expect(setAttributes).toHaveBeenCalledExactlyOnceWith("cycleTask", expect.arrayContaining([
            { type: "label", name: "taskState", value: "done" }
        ]));

        setAttributes.mockClear();
        const maybe = renderCheckbox(buildNote({ id: "cycleMaybe", title: "Maybe", "#taskState": "maybe" }));
        const middle = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
        await act(async () => { maybe?.dispatchEvent(middle); });
        expect(middle.defaultPrevented).toBe(true);
        expect(setAttributes).toHaveBeenCalledExactlyOnceWith("cycleMaybe", expect.arrayContaining([
            { type: "label", name: "taskState", value: "cancelled" }
        ]));

        // A right button's auxclick is left to the context menu.
        setAttributes.mockClear();
        await act(async () => { maybe?.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 2 })); });
        expect(setAttributes).not.toHaveBeenCalled();

        const done = buildNote({ id: "cycleDone", title: "Done", "#taskState": "done" });
        await act(async () => renderCheckbox(done)?.click());
        expect(setAttributes.mock.calls).toEqual([ [ "cycleDone", CLEARED ] ]);
    });

    it("puts the checkbox back when the change is not saved, leaving the error to be logged", async () => {
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);
        onTestFinished(() => { process.off("unhandledRejection", unhandled); });
        const setAttributes = spyOnAttributes().mockRejectedValue(new Error("offline"));
        const boxes = [
            { box: renderCheckbox(buildNote({ title: "Open" })), isChecked: false },
            { box: renderCheckbox(buildNote({ title: "Done", "#taskState": "done" })), isChecked: true }
        ];
        const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
        // A render left over from the mount would reset the checkbox by itself.
        await settle();

        for (const { box, isChecked } of boxes) {
            setAttributes.mockClear();
            await act(async () => box?.click());
            await settle();
            expect(setAttributes).toHaveBeenCalledOnce();
            expect(box?.checked).toBe(isChecked);
        }
        expect(unhandled.mock.calls.map(([ error ]) => (error as Error).message)).toEqual([ "offline", "offline" ]);
    });

    it("steps a repeating task past the states that would move it to its next date", async () => {
        const setAttributes = spyOnAttributes();
        const stepFrom = async (labels: Record<`#${string}`, string>, states = STATES) => {
            setAttributes.mockClear();
            const box = renderCheckbox(buildNote({ title: "Repeats", "#dueDate": "2026-12-21", ...labels }), false, states);
            await act(async () => { box?.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 })); });
            return setAttributes.mock.lastCall?.[1].at(-1)?.value;
        };
        const daily = { "#taskRecurrence": "RRULE:FREQ=DAILY" };

        expect(await stepFrom({ ...daily, "#taskState": "doing" })).toBe("maybe");
        // _Cancelled_ would skip the date.
        expect(await stepFrom({ ...daily, "#taskState": "maybe" })).toBeNull();
        // The last repetition is completed, but _Cancelled_ still skips it.
        const last = { "#taskRecurrence": "RRULE:FREQ=DAILY;COUNT=1" };
        expect(await stepFrom({ ...last, "#taskState": "doing" })).toBe("done");
        expect(await stepFrom({ ...last, "#taskState": "maybe" })).toBe("shipped");
        // A completed task does not move, and one that does not repeat steps through every state.
        expect(await stepFrom({ ...daily, "#taskState": "done" })).toBe("maybe");
        expect(await stepFrom({ "#taskState": "maybe" })).toBe("cancelled");

        // With no other state to step to, the task moves to its next date.
        const anchors = STATES.filter(({ name }) => name === "none" || name === "done");
        expect(anchors).toHaveLength(2);
        await stepFrom(daily, anchors);
        expect(setAttributes.mock.lastCall?.[1].find(({ name }) => name === "dueDate")?.value).toBeTruthy();
    });

    it("opens a menu of the offered states on a right-click, with the current one checked", async () => {
        const setAttributes = spyOnAttributes();
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const task = buildNote({ id: "menuState", title: "Menu", "#taskState": "doing" });
        const box = renderCheckbox(task);
        const rowMenu = vi.fn();
        box?.parentElement?.addEventListener("contextmenu", rowMenu);

        const rightClick = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        box?.dispatchEvent(rightClick);

        expect(rightClick.defaultPrevented).toBe(true);
        expect(rowMenu).not.toHaveBeenCalled();
        const items = show.mock.calls[0]?.[0].items ?? [];
        const commands = items.filter((item): item is MenuCommandItem<unknown> => "handler" in item);
        // The last command edits the states.
        const states = commands.slice(0, -1);
        expect(states.map((item) => [ item.title, item.uiIcon, item.checked ])).toEqual([
            [ menuName("None"), "bx bx-checkbox", false ],
            [ menuName("Doing"), "bx bx-loader", true ],
            [ menuName("Done"), "bx bx-check", false ],
            [ menuName("Maybe"), "bx bx-question-mark", false ],
            [ menuName("Cancelled"), "bx bx-block", false ],
            [ menuName("Shipped"), "bx bx-rocket", false ]
        ]);
        expect(states[5]?.iconColorClass).toContain("use-note-color");

        await act(async () => states[3]?.handler?.(states[3], rightClick));
        expect(setAttributes).toHaveBeenCalledExactlyOnceWith("menuState", expect.arrayContaining([
            { type: "label", name: "taskState", value: "maybe" }
        ]));

        const edit = items.at(-1);
        if (!edit || !("handler" in edit)) throw new Error("expected the item that edits the states");
        expect(edit.title).toBe("tasks_view.edit-task-states");
        edit.handler?.(edit, rightClick);
        expect(mocks.openCustomTaskStateConfig).toHaveBeenCalledOnce();

        // The menu reads titles as markup, and a state's title is the title of its note.
        show.mockClear();
        const unsafe = { name: "unsafe", title: `<img src=x onerror="alert(1)">`, markdownSymbol: "u", isCompleted: false, icon: "bx bx-bug" };
        renderCheckbox(task, false, [ ...STATES, unsafe ])
            ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        const titles = (show.mock.calls[0]?.[0].items ?? []).map((item) => "title" in item ? item.title : undefined);
        expect(titles).toContain(`<span class="tn-menu-name">&lt;img src&#x3D;x onerror&#x3D;&quot;alert(1)&quot;&gt;</span>`);
    });

    it("shows the state in the pane as a list of the states with their icons, a hidden one included", async () => {
        const setAttributes = spyOnAttributes();
        const task = buildNote({ id: "fieldState", title: "Field", "#taskState": "later" });
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TaskStateField task={task} states={STATES} isReadOnly={false} />
            </ParentComponent.Provider>
        );
        const button = container.querySelector<HTMLButtonElement>(".task-state-row button");
        expect(button?.textContent).toContain("Later");
        expect(button?.querySelector(".bx-time")).not.toBeNull();
        expect(button?.getAttribute("aria-label")).toBe("tasks_view.status");
        expect(button?.querySelector(".bx-time")?.classList.contains("use-note-color")).toBe(false);

        button?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        button?.click();
        const items = await vi.waitFor(() => {
            const found = [ ...document.querySelectorAll<HTMLElement>(".dropdown-item") ];
            expect(found.length).toBeGreaterThan(0);
            return found;
        });
        expect(items.map((item) => item.textContent?.trim()))
            .toEqual([ "None", "Doing", "Done", "Maybe", "Cancelled", "Shipped", "Later" ]);
        // A state with a color tints its icon, as the right-click menu does.
        expect(items.map((item) => !!item.querySelector(".tn-icon.use-note-color")))
            .toEqual([ false, true, true, false, true, true, false ]);

        await act(async () => items[1]?.click());
        expect(setAttributes).toHaveBeenCalledExactlyOnceWith("fieldState", expect.arrayContaining([
            { type: "label", name: "taskState", value: "doing" }
        ]));

        const unknown = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TaskStateField task={buildNote({ title: "Unknown", "#taskState": "gone" })} states={STATES} isReadOnly />
            </ParentComponent.Provider>
        );
        const locked = unknown.querySelector<HTMLButtonElement>(".task-state-row button");
        expect(locked?.textContent).toContain("gone");
        expect(locked?.disabled).toBe(true);
    });

    it("reads the states again once a note under _taskStates changes", async () => {
        mocks.getTaskStateDefinitions.mockResolvedValueOnce(DEFAULT_TASK_STATES).mockResolvedValueOnce(STATES);
        buildNote({ id: "_taskStates", title: "Task states", children: [ { id: "stateNote", title: "Shipped" } ] });
        const parent = new Component();
        let latest: TaskStateDef[] = [];
        function Probe() {
            latest = useTaskStates();
            return null;
        }
        renderInto(<ParentComponent.Provider value={parent}><Probe /></ParentComponent.Provider>);
        await vi.waitFor(() => expect(mocks.getTaskStateDefinitions).toHaveBeenCalledOnce());

        const stateNote = froca.getNoteFromCache("stateNote");
        const loadResults = new LoadResults([]);
        loadResults.addNote(stateNote?.noteId ?? "", "other");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });

        await vi.waitFor(() => expect(latest).toBe(STATES));
        expect(mocks.getTaskStateDefinitions).toHaveBeenCalledTimes(2);
    });
});

describe("readTaskLabels", () => {
    it("reads the labels of a plan in the order of the walk, whatever the order of arrival", () => {
        for (const [ index, { name, notes, labels } ] of TASK_LABEL_FIXTURES.entries()) {
            for (const isReversed of [ false, true ]) {
                const prefix = `plan${index}${isReversed ? "r" : ""}`;
                buildEventTree({ name, notes, startDates: {} }, prefix, isReversed);
                expect(readTaskLabels(froca.notes[`${prefix}task`]), `${name} ${isReversed}`)
                    .toEqual(labels.map((label) =>
                        ({ ...label, attributeId: `${prefix}${label.attributeId}` })));
            }
        }
    });
});

describe("planTaskState", () => {
    const NONE = { name: "none", isCompleted: false };
    const DOING = { name: "doing", isCompleted: false };
    const DONE = { name: "done", isCompleted: true };
    const SHIPPED = { name: "shipped", isCompleted: true };
    const CANCELLED = { name: "cancelled", isCompleted: false };
    /** _Cancelled_ as a user can define it. */
    const COMPLETED_CANCELLED = { name: "cancelled", isCompleted: true };
    const NOW = "2026-12-21T09:30:00+02:00";
    const DAILY = "RRULE:FREQ=DAILY";
    /** Monday. */
    const TODAY = "2026-12-21";

    useTimeZone("Europe/Bucharest");
    beforeEach(() => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
    });
    afterEach(() => vi.useRealTimers());

    it("sets a state, with the time at which the task was completed, or clears both", () => {
        const changes = (from: typeof NONE, to: typeof NONE, round?: AnsweredRound) =>
            changesOf(planTaskState(labelsOf({ taskState: from.name }), from, to, round));
        // An answer to a notification does what the list does, but where nothing changes.
        for (const round of [ undefined, { occurrence: TODAY, day: TODAY } ]) {
            expect(changes(NONE, DOING, round))
                .toEqual({ taskCompletedDate: null, taskState: "doing" });
            expect(changes(DOING, DONE, round))
                .toEqual({ taskCompletedDate: NOW, taskState: "done" });
            expect(changes(CANCELLED, DONE, round))
                .toEqual({ taskCompletedDate: NOW, taskState: "done" });
            expect(changes(DONE, SHIPPED, round)).toEqual({ taskState: "shipped" });
            expect(changes(DONE, CANCELLED, round))
                .toEqual({ taskCompletedDate: null, taskState: "cancelled" });
            expect(changes(NONE, COMPLETED_CANCELLED, round))
                .toEqual({ taskCompletedDate: NOW, taskState: "cancelled" });
            expect(changes(DONE, NONE, round))
                .toEqual({ taskCompletedDate: null, taskState: null });
        }
        expect(changes(DOING, DOING)).toEqual({ taskCompletedDate: null, taskState: "doing" });
        for (const state of [ NONE, DOING, DONE, CANCELLED ]) {
            const round = { occurrence: TODAY, day: TODAY };
            expect(changes(state, state, round), state.name).toEqual({});
        }
    });

    it("masks a state that the task inherits, and removes one of its own", () => {
        const plan = (own: PlanValues, inherited: PlanValues) =>
            planTaskState(labelsOf(own, inherited), DONE, NONE).changes;
        const done = { taskState: "done", taskCompletedDate: "2026-12-20T18:00:00+02:00" };
        const removed = [
            { name: "taskCompletedDate", value: null }, { name: "taskState", value: null }
        ];
        const masked = [
            { name: "taskCompletedDate", value: "" }, { name: "taskState", value: "none" }
        ];
        expect(plan(done, {})).toEqual(removed);
        expect(plan({}, done)).toEqual(masked);
        expect(plan(done, done)).toEqual(masked);
        // A move clears the state by the same rule.
        const move = planTaskState(labelsOf({ dueDate: TODAY, taskRecurrence: DAILY },
            { taskState: "doing" }), DOING, DONE).changes;
        expect(move.slice(1)).toEqual([
            { name: "taskCompletedDate", value: null }, { name: "taskState", value: "none" }
        ]);
    });

    it("moves a repeating task in the order of the writes, the state last", () => {
        const labels = labelsOf({
            taskState: "doing", dueDate: TODAY, dueTime: "14:00", due: "",
            taskRecurrence: "RRULE:FREQ=WEEKLY;COUNT=3", reminder: "2026-12-20 09:00 | Call"
        });
        const plan = planTaskState(labels, DOING, DONE);
        expect(namesOf(plan.changes)).toEqual(TASK_STATE_LABELS);
        expect(plan).toEqual({
            changes: [
                { name: "dueDate", value: "2026-12-28" },
                { name: "taskRecurrence", value: "RRULE:FREQ=WEEKLY;COUNT=2" },
                { name: "taskSeries", value: "2026-12-21T14:00 RRULE:FREQ=WEEKLY;COUNT=3 "
                    + "2026-12-28T14:00 RRULE:FREQ=WEEKLY;COUNT=2" },
                { name: "reminder", value: "2026-12-27 09:00 | Call",
                    attributeId: "own-reminder-0" },
                { name: "taskCompletedDate", value: null },
                { name: "taskState", value: null }
            ],
            next: { date: "2026-12-28", time: "14:00" },
            endsSeries: false
        });
        for (const { name, today, labels: values, written } of TASK_MOVE_FIXTURES) {
            vi.setSystemTime(new Date(`${today}T09:30`));
            const { changes } = planTaskState(labelsOf({ due: "", ...values }), NONE, DONE);
            expect(changesOf({ changes }), name)
                .toEqual({ ...written, taskCompletedDate: null, taskState: null });
        }
    });

    it("moves an open task that is cancelled, and leaves its repetitions", () => {
        const plan = (taskRecurrence: string, from: typeof NONE, to = CANCELLED) =>
            planTaskState(labelsOf({ dueDate: TODAY, taskRecurrence }), from, to);
        for (const rule of [ DAILY, `${DAILY};COUNT=3`, `${DAILY};COUNT=1` ]) {
            for (const to of [ CANCELLED, COMPLETED_CANCELLED ]) {
                expect(plan(rule, DOING, to), rule).toEqual({
                    changes: [
                        { name: "dueDate", value: "2026-12-22" },
                        { name: "taskCompletedDate", value: null },
                        { name: "taskState", value: null }
                    ],
                    next: { date: "2026-12-22", time: undefined }, endsSeries: false
                });
            }
        }
        // A task that is closed already takes the state, and so does one without a next date.
        for (const from of [ DONE, CANCELLED, COMPLETED_CANCELLED ]) {
            const { changes, next } = plan(DAILY, from);
            expect([ changes.at(-1)?.value, next ], from.name).toEqual([ "cancelled", undefined ]);
        }
        for (const to of [ CANCELLED, COMPLETED_CANCELLED ]) {
            const ended = plan(`${DAILY};UNTIL=20261221`, NONE, to);
            expect(changesOf(ended)).toEqual({
                taskCompletedDate: to.isCompleted ? NOW : null, taskState: "cancelled"
            });
            expect([ ended.next, ended.endsSeries ]).toEqual([ undefined, true ]);
        }
    });

    it("says that a closing state ends a series only for a rule that a task can follow", () => {
        const round = { occurrence: TODAY, day: TODAY };
        const ends = (taskRecurrence: string, from: typeof NONE, to: typeof NONE) =>
            planTaskState(labelsOf({ dueDate: TODAY, taskRecurrence }), from, to, round).endsSeries;
        expect(ends(`${DAILY};COUNT=1`, NONE, DONE)).toBe(true);
        expect(ends(`${DAILY};UNTIL=20261221`, NONE, CANCELLED)).toBe(true);
        expect(ends(`${DAILY};COUNT=1`, NONE, DOING)).toBe(false);
        // Nothing is written for the state that the task has.
        expect(ends(`${DAILY};COUNT=1`, DONE, DONE)).toBe(false);
        expect(ends("RRULE:FREQ=MONTHLY;BYDAY=2TU", NONE, DONE)).toBe(false);
        expect(ends("", NONE, DONE)).toBe(false);
    });

    it("moves only a reminder of its own, by its ID, and keeps only its own series", () => {
        const base = { due: "", dueDate: TODAY, taskRecurrence: DAILY };
        const series = "2026-12-01 RRULE:FREQ=DAILY 2026-12-21 RRULE:FREQ=DAILY";
        const plan = (own: PlanValues, inherited: PlanValues) =>
            planTaskState(labelsOf({ ...base, ...own }, inherited), NONE, DONE).changes;
        const call = "2026-12-20 09:00 | Call";

        expect(plan({ reminder: [ "off", call ] }, { reminder: "2026-12-10 09:00" }))
            .toContainEqual({ name: "reminder", value: "2026-12-21 09:00 | Call",
                attributeId: "own-reminder-1" });
        expect(namesOf(plan({}, { reminder: call }))).not.toContain("reminder");
        expect(namesOf(plan({ reminder: `2026-12-20 09:00 ${DAILY}` }, {})))
            .not.toContain("reminder");

        expect(plan({ taskSeries: series }, {})).toContainEqual({ name: "taskSeries",
            value: "2026-12-01 RRULE:FREQ=DAILY 2026-12-22 RRULE:FREQ=DAILY" });
        expect(plan({}, { taskSeries: series })).toContainEqual({ name: "taskSeries",
            value: "2026-12-21 RRULE:FREQ=DAILY 2026-12-22 RRULE:FREQ=DAILY" });
        // A due date that does not notify has no series to keep.
        expect(namesOf(plan({ due: [ "", "off" ] }, {}))).not.toContain("taskSeries");
        expect(namesOf(plan({ due: "2026-12-24 | Pay" }, {}))).not.toContain("taskSeries");
        expect(namesOf(plan({ due: "2026-12-24 | Pay" }, { due: "" }))).toContain("taskSeries");
    });

    it("moves past the date that a notification names, counted from the stored date", () => {
        // The card of 3 December came a day early, on a task whose list still has 1 December.
        const round = { occurrence: "2026-12-03T09:00", day: "2026-12-02" };
        const plan = (values: PlanValues, to = DONE, answered = round) => planTaskState(
            labelsOf({ dueDate: "2026-12-01", dueTime: "09:00", ...values }), NONE, to, answered);

        const reminder = "2026-11-30 08:00";
        expect(changesOf(plan({ taskRecurrence: `${DAILY};COUNT=5`, reminder }))).toEqual({
            dueDate: "2026-12-04", taskRecurrence: `${DAILY};COUNT=4`,
            reminder: "2026-12-03 08:00", taskCompletedDate: null, taskState: null
        });
        expect(changesOf(plan({ taskRecurrence: `${DAILY};COUNT=1` }, CANCELLED)))
            .toEqual({ dueDate: "2026-12-04", taskCompletedDate: null, taskState: null });
        // A reminder reads a time that the list leaves out.
        expect(plan({ taskRecurrence: DAILY, dueTime: "9:00" }).next)
            .toEqual({ date: "2026-12-04", time: "09:00" });

        for (const to of [ DONE, CANCELLED ]) {
            const until = (end: string) => plan({ taskRecurrence: `${DAILY};UNTIL=${end}` }, to);
            expect(until("20261204T090000").next, to.name)
                .toEqual({ date: "2026-12-04", time: "09:00" });
            expect(until("20261204T085900"), to.name).toMatchObject({ endsSeries: true });
        }
        expect(plan({ dueDate: "2026-10-31", taskRecurrence: "RRULE:FREQ=MONTHLY" }, DONE,
            { occurrence: "2026-12-31T09:00", day: "2026-12-30" }).next?.date).toBe("2027-01-31");

        // An overdue round goes past the day of the answer, and one of a date ahead past itself.
        const daily = { taskRecurrence: DAILY };
        expect(plan(daily, DONE, { occurrence: "2026-12-03T09:00", day: "2026-12-04" }).next?.date)
            .toBe("2026-12-05");
        expect(plan({ ...daily, dueDate: "2026-12-10" }).next?.date).toBe("2026-12-11");
    });

    it("closes a task at the last date of its rule for a notification, and not before it", () => {
        const rule = `${DAILY};UNTIL=20261203T090000`;
        const values = { due: "", dueDate: "2026-12-01", dueTime: "09:00", taskRecurrence: rule,
            reminder: "2026-11-30 08:00" };
        const round = { occurrence: "2026-12-03T09:00", day: "2026-12-02" };
        const plan = (from: typeof NONE, to: typeof NONE, answered = round) =>
            planTaskState(labelsOf(values), from, to, answered);
        const lastDate = {
            dueDate: "2026-12-03", reminder: "2026-12-02 08:00",
            taskSeries: `2026-12-01T09:00 ${rule} 2026-12-03T09:00 ${rule}`
        };
        const done = plan(NONE, DONE);
        expect(namesOf(done.changes)).toEqual([ "dueDate", "taskSeries", "reminder",
            "taskCompletedDate", "taskState" ]);
        expect(changesOf(done))
            .toEqual({ ...lastDate, taskCompletedDate: NOW, taskState: "done" });
        expect([ done.next, done.endsSeries ]).toEqual([ undefined, true ]);
        expect(changesOf(plan(DOING, CANCELLED)))
            .toEqual({ ...lastDate, taskCompletedDate: null, taskState: "cancelled" });
        // The state that the task has is not written again.
        expect(changesOf(plan(DONE, DONE))).toEqual(lastDate);
        expect(plan(DONE, DONE).endsSeries).toBe(true);
        // On the last day, the answer about the day before closes the task there too.
        const missed = { occurrence: "2026-12-02T09:00", day: "2026-12-03" };
        expect(changesOf(plan(DONE, DONE, missed))).toEqual(lastDate);
        // An end before the time of the day leaves out that day.
        const early = labelsOf({ ...values, taskRecurrence: `${DAILY};UNTIL=20261203T085900` });
        expect(changesOf(planTaskState(early, DONE, DONE, missed)).dueDate).toBe("2026-12-02");

        expect(changesOf(plan(NONE, DOING)))
            .toEqual({ taskCompletedDate: null, taskState: "doing" });
        // The date stays in the list, at the last date itself, and without a rule.
        for (const [ labels, answered ] of [
            [ values, undefined ], [ { ...values, dueDate: "2026-12-03" }, round ],
            [ { ...values, taskRecurrence: "" }, round ]
        ] as const) {
            expect(changesOf(planTaskState(labelsOf(labels), NONE, DONE, answered)))
                .toEqual({ taskCompletedDate: NOW, taskState: "done" });
        }
    });

    it("moves a task that is closed already when a notification asks, but not one without a date",
        () => {
            const round = { occurrence: TODAY, day: TODAY };
            const labels = labelsOf({ dueDate: TODAY, taskRecurrence: DAILY, taskState: "done" });
            for (const from of [ DONE, CANCELLED, COMPLETED_CANCELLED ]) {
                for (const to of [ DONE, SHIPPED, CANCELLED ]) {
                    expect(planTaskState(labels, from, to, round).next?.date,
                        `${from.name} to ${to.name}`).toBe("2026-12-22");
                }
            }
            expect(planTaskState(labels, DONE, DONE).next).toBeUndefined();
            // The list repeats a task without a due date from today.
            const undated = labelsOf({ taskRecurrence: DAILY });
            expect(planTaskState(undated, NONE, DONE).next?.date).toBe("2026-12-22");
            const answered = planTaskState(undated, NONE, DONE, round);
            expect(answered.next).toBeUndefined();
            expect(changesOf(answered)).toEqual({ taskCompletedDate: NOW, taskState: "done" });
        });
});

type PlanValues = Partial<Record<TaskPlanLabelName, string | string[]>>;

/** The labels of a plan: those of the task, then those that it takes from another note. */
function labelsOf(own: PlanValues, inherited: PlanValues = {}): TaskPlanLabel[] {
    const read = (values: PlanValues, isOwned: boolean) => Object.entries(values)
        .flatMap(([ name, given ]) => [ given ].flat().map((value, index): TaskPlanLabel => ({
            attributeId: `${isOwned ? "own" : "parent"}-${name}-${index}`,
            name: name as TaskPlanLabelName, value, position: index * 10, isInheritable: !isOwned,
            isOwned
        })));
    return [ ...read(own, true), ...read(inherited, false) ];
}

/** The changes of a plan by the names of the labels. */
function changesOf({ changes }: Pick<ReturnType<typeof planTaskState>, "changes">) {
    return Object.fromEntries(changes.map(({ name, value }) => [ name, value ]));
}

function namesOf(changes: { name: string }[]) {
    return changes.map(({ name }) => name);
}

function renderCheckbox(task: FNote, disabled = false, states = STATES) {
    return renderInto(
        <ParentComponent.Provider value={new Component()}>
            <div>
                <TaskStateCheckbox task={task} states={states} disabled={disabled} />
            </div>
        </ParentComponent.Provider>
    ).querySelector<HTMLInputElement>("input.task-state-checkbox");
}

/** The changes that reopen a task which inherits neither label. */
const CLEARED = [
    { type: "label", name: "taskCompletedDate", value: null },
    { type: "label", name: "taskState", value: null }
];

function spyOnAttributes() {
    return vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
}
