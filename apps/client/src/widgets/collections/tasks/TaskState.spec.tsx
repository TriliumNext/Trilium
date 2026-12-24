import type { TaskStateDef } from "@triliumnext/commons";
import { DEFAULT_TASK_STATES } from "@triliumnext/commons/src/lib/task_states.js";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key.
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

const mocks = vi.hoisted(() => ({
    canEditTaskStates: vi.fn(() => true),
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
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { useTimeZone } from "../../../test/time_zone";
import { ParentComponent } from "../../react/react_utils";
import { setTaskState, TaskStateCheckbox, TaskStateField, useTaskStates } from "./TaskState";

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

        // A user who cannot edit the states gets only the states.
        show.mockClear();
        mocks.canEditTaskStates.mockReturnValueOnce(false);
        renderCheckbox(task)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        expect(show.mock.calls[0]?.[0].items.map((item) => "title" in item ? item.title : item.kind))
            .toEqual(states.map((item) => item.title));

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
