import { TASK_MOVE_FIXTURES } from "@triliumnext/commons/src/lib/reminders/event_date_fixtures.js";
import { DEFAULT_TASK_STATES } from "@triliumnext/commons/src/lib/task_states.js";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key and the values it interpolates.
vi.mock("../../../services/i18n", () => ({
    t: (key: string, opts?: Record<string, string>) =>
        [ key, ...Object.values(opts ?? {}) ].join("|")
}));

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import server from "../../../services/server";
import { toasts } from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import { TaskRecurrenceField, TaskRecurrenceIcon } from "./TaskRecurrence";
import { setTaskState, TaskStateCheckbox } from "./TaskState";

/** The default states, with _Cancelled_ counting as completed. */
const STATES = DEFAULT_TASK_STATES.map((state) =>
    state.name === "cancelled" ? { ...state, isCompleted: true } : state);

describe("TaskRecurrence", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        // Monday.
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        toasts.value = [];
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it("moves a repeating task to its next date instead of completing it, and undoes that", async () => {
        const setAttributes = spyOnAttributes();
        const task = buildNote({
            id: "repeats", title: "Repeats", "#taskState": "doing", "#dueDate": "2026-12-21", "#dueTime": "14:00",
            "#taskRecurrence": "RRULE:FREQ=WEEKLY;COUNT=3", "#reminder": "2026-12-20 09:00 | Call"
        });

        expect(await setTaskState(task, "done", STATES)).toBe(true);
        expect(setAttributes.mock.calls).toEqual([ [ "repeats", [
            { type: "label", name: "dueDate", value: "2026-12-28" },
            { type: "label", name: "taskRecurrence", value: "RRULE:FREQ=WEEKLY;COUNT=2" },
            { type: "label", name: "reminder", value: "2026-12-27 09:00 | Call" },
            { type: "label", name: "taskCompletedDate", value: null },
            { type: "label", name: "taskState", value: null }
        ] ] ]);

        const [ toast ] = toasts.value;
        expect(toast?.title).toBe("Repeats");
        expect(toast?.message).toContain("tasks_view.next-occurrence|");
        setAttributes.mockClear();
        toast?.buttons?.[0]?.onClick({ dismissToast: () => {} });
        expect(setAttributes.mock.calls).toEqual([ [ "repeats", [
            { type: "label", name: "dueDate", value: "2026-12-21" },
            { type: "label", name: "taskRecurrence", value: "RRULE:FREQ=WEEKLY;COUNT=3" },
            { type: "label", name: "reminder", value: "2026-12-20 09:00 | Call" },
            { type: "label", name: "taskCompletedDate", value: null },
            { type: "label", name: "taskState", value: "doing" }
        ] ] ]);
    });

    it("keeps the series of a task that notifies when it is due, and undoes that too", async () => {
        const setAttributes = spyOnAttributes();
        const lastWrite = () => Object.fromEntries((setAttributes.mock.lastCall?.[1] ?? [])
            .filter(({ name }) => name !== "taskState" && name !== "taskCompletedDate")
            .map(({ name, value }) => [ name, value ]));
        for (const { name, today, labels, written } of TASK_MOVE_FIXTURES) {
            vi.setSystemTime(new Date(`${today}T09:30`));
            const task = buildNote({ title: name, "#due": "", ...withPrefix(labels) });
            toasts.value = [];
            expect(await setTaskState(task, "done", STATES), name).toBe(true);
            expect(lastWrite(), name).toEqual(written);

            toasts.value[0]?.buttons?.[0]?.onClick({ dismissToast: () => {} });
            expect(lastWrite(), name).toEqual(Object.fromEntries(Object.keys(written)
                .map((label) => [ label, labels[label] ?? null ])));
        }
    });

    it("writes the series only while the due date notifies, from the label that names its dates",
        async () => {
            const setAttributes = spyOnAttributes();
            const task = { "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY" };
            const seriesOf = async (note: FNote) => {
                await setTaskState(note, "done", STATES);
                return setAttributes.mock.lastCall?.[1].find(({ name }) => name === "taskSeries")
                    ?.value;
            };
            // A reminder of the event, a due date that is off, and one in a value of its own.
            const others: Record<`#${string}`, string>[] = [ {}, { "#reminder": "" },
                { "#due": "off" }, { "#due": "2026-12-24 | Pay" } ];
            for (const labels of others) {
                expect(await seriesOf(buildNote({ title: "Task", ...task, ...labels })),
                    JSON.stringify(labels)).toBeUndefined();
            }
            const list = buildNote({ title: "List", "#due(inheritable)": "", children: [
                { id: "inherits", title: "Task", ...task }
            ] });
            expect(list.getChildNoteIds()).toEqual([ "inherits" ]);
            const moved = "2026-12-21 RRULE:FREQ=DAILY 2026-12-22 RRULE:FREQ=DAILY";
            expect(await seriesOf(getNote("inherits"))).toBe(moved);

            // Two completions before a sync leave two labels, one of them about other dates.
            const twice = buildNote({ title: "Task", "#due": "", ...task, "#taskSeries": [
                "2026-12-01 RRULE:FREQ=DAILY 2026-12-20 RRULE:FREQ=DAILY",
                "2026-12-10 RRULE:FREQ=DAILY 2026-12-21 RRULE:FREQ=DAILY",
                "2026-12-15 RRULE:FREQ=DAILY 2026-12-21 RRULE:FREQ=DAILY"
            ] });
            expect(await seriesOf(twice))
                .toBe("2026-12-10 RRULE:FREQ=DAILY 2026-12-22 RRULE:FREQ=DAILY");
        });

    it("completes the last occurrence, and leaves a cancelled task where it is", async () => {
        const setAttributes = spyOnAttributes();
        const last = buildNote({ id: "last", title: "Last", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY;COUNT=1" });
        const cancelled = buildNote({ id: "cancelled", title: "Cancelled", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY" });

        expect(await setTaskState(last, "done", STATES)).toBe(false);
        expect(await setTaskState(cancelled, "cancelled", STATES)).toBe(false);

        expect(setAttributes.mock.calls.map(([ noteId, changes ]) => [ noteId, changes.map(({ name }) => name), changes.at(-1)?.value ])).toEqual([
            [ "last", [ "taskCompletedDate", "taskState" ], "done" ],
            [ "cancelled", [ "taskCompletedDate", "taskState" ], "cancelled" ]
        ]);
        expect(toasts.value).toEqual([]);
    });

    it("counts from the reminder, or else from today, for a task without a due date", async () => {
        const setAttributes = spyOnAttributes();
        const rule = "RRULE:FREQ=DAILY;INTERVAL=2";
        await setTaskState(buildNote({ id: "undated", title: "Undated", "#taskRecurrence": rule }), "done", STATES);
        await setTaskState(buildNote({ id: "reminded", title: "Reminded", "#taskRecurrence": rule, "#reminder": "2026-12-20 08:00" }), "done", STATES);

        expect(setAttributes.mock.calls[0]?.[1]).toContainEqual({ type: "label", name: "dueDate", value: "2026-12-23" });
        expect(setAttributes.mock.calls[1]?.[1]).toEqual(expect.arrayContaining([
            { type: "label", name: "dueDate", value: "2026-12-22" },
            { type: "label", name: "reminder", value: "2026-12-22 08:00" }
        ]));
    });

    it("moves only the task's reminder among several, and none that repeats by itself", async () => {
        const setAttributes = spyOnAttributes();
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const several = buildNote({
            id: "several", title: "Several", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY", "#reminder": "off"
        });
        const extra = buildNote({ title: "Extra", "#reminder": "2026-12-21 08:00" }).getOwnedLabels("reminder")[0];
        if (!extra) throw new Error("expected the second reminder");
        vi.spyOn(several, "getOwnedLabels").mockImplementation((name) =>
            name === "reminder" ? [ ...several.getOwnedAttributes("label", "reminder"), extra ] : several.getOwnedAttributes("label", name));
        const own = buildNote({
            id: "ownRule", title: "Own rule", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY",
            "#reminder": "2026-12-21 08:00 RRULE:FREQ=DAILY"
        });

        await setTaskState(several, "done", STATES);
        await setTaskState(own, "done", STATES);

        for (const [ , changes ] of setAttributes.mock.calls) {
            expect(changes.map(({ name }) => name)).toEqual([ "dueDate", "taskCompletedDate", "taskState" ]);
        }
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/several/attribute", expect.objectContaining({
            attributeId: extra.attributeId, value: "2026-12-22 08:00"
        }));

        put.mockClear();
        await act(async () => toasts.value[0]?.buttons?.[0]?.onClick({ dismissToast: () => {} }));
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/several/attribute", expect.objectContaining({
            attributeId: extra.attributeId, value: "2026-12-21 08:00"
        }));
    });

    it("unchecks the checkbox of a task that moved to its next date", async () => {
        spyOnAttributes();
        const task = buildNote({ id: "boxed", title: "Boxed", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY" });
        const box = render(<TaskStateCheckbox task={task} states={STATES} disabled={false} />)
            .querySelector<HTMLInputElement>("input");

        // A render left over from the mount would reset the checkbox by itself.
        await settle();
        await act(async () => box?.click());
        await settle();

        expect(toasts.value).toHaveLength(1);
        expect(box?.checked).toBe(false);
    });

    it("marks an open task that repeats by a rule it can follow", () => {
        const icon = (rule: string, isDone = false) =>
            render(<TaskRecurrenceIcon task={taskWithRule(rule)} isDone={isDone} />).querySelector(".task-recurrence-icon.bx-repeat");

        expect(icon("RRULE:FREQ=WEEKLY")?.getAttribute("title")).toBe("calendar.recurrence.weekly");
        expect(icon("RRULE:FREQ=WEEKLY;INTERVAL=2")?.getAttribute("aria-label")).toBe("calendar.recurrence.every_weeks|2");
        expect(icon("RRULE:FREQ=WEEKLY", true)).toBeNull();
        expect(icon("RRULE:FREQ=MONTHLY;BYDAY=2TU")).toBeNull();
        expect(icon("")).toBeNull();
    });

    it("picks and clears the rule in the pane, and explains one that tasks cannot follow", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const remove = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const task = buildNote({ id: "fieldRule", title: "Field" });
        const button = openField(task);
        expect(button?.textContent).toContain("calendar.recurrence.does_not_repeat");

        const choose = async (label: string) => {
            const choice = await vi.waitFor(() => {
                const found = [ ...document.querySelectorAll<HTMLElement>(".calendar-recurrence-dropdown .tn-segmented-choice button") ]
                    .find((item) => item.textContent?.includes(label));
                if (!found) throw new Error(`expected the choice ${label}`);
                return found;
            });
            await act(async () => choice.click());
        };
        await choose("calendar.recurrence.weekly");
        expect(setLabel).toHaveBeenCalledExactlyOnceWith("fieldRule", "taskRecurrence", "RRULE:FREQ=WEEKLY");
        await choose("calendar.recurrence.none");
        expect(remove).toHaveBeenCalledExactlyOnceWith(task, "taskRecurrence");

        openField(taskWithRule("RRULE:FREQ=MONTHLY;BYDAY=2TU"));
        await vi.waitFor(() => expect([ ...document.querySelectorAll(".calendar-recurrence-hint") ].map((hint) => hint.textContent))
            .toEqual([ "tasks_view.recurrence-custom-hint" ]));

        const locked = render(<TaskRecurrenceField task={task} isReadOnly />).querySelector<HTMLButtonElement>(".task-recurrence-row button");
        expect(locked?.disabled).toBe(true);
    });
});

/** The labels of a fixture as `buildNote()` takes them. */
function withPrefix(labels: Record<string, string>): Record<`#${string}`, string> {
    return Object.fromEntries(Object.entries(labels)
        .map(([ name, value ]) => [ `#${name}`, value ]));
}

function getNote(noteId: string) {
    const note = froca.getNoteFromCache(noteId);
    if (!note) throw new Error(`The note ${noteId} was not built.`);
    return note;
}

function taskWithRule(rule: string) {
    return buildNote({ title: "Task", "#taskRecurrence": rule });
}

function openField(task: FNote) {
    const button = render(<TaskRecurrenceField task={task} isReadOnly={false} />)
        .querySelector<HTMLButtonElement>(".task-recurrence-row button");
    button?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    button?.click();
    return button;
}

function render(children: preact.ComponentChildren) {
    return renderInto(<ParentComponent.Provider value={new Component()}>{children}</ParentComponent.Provider>);
}

/** Waits for the renders and the promises that are under way. */
async function settle() {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
}

function spyOnAttributes() {
    return vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
}
