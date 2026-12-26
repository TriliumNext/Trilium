import type { AttributeChange } from "@triliumnext/commons";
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
import noteAttributeCache from "../../../services/note_attribute_cache";
import server from "../../../services/server";
import { toasts } from "../../../services/toast";
import { buildEventTree, buildNote } from "../../../test/easy-froca";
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
        const attributeId = task.getOwnedLabels("reminder")[0]?.attributeId;
        expect(attributeId).toBeTruthy();

        expect(await setTaskState(task, "done", STATES)).toBe(true);
        expect(setAttributes.mock.calls).toEqual([ [ "repeats", [
            { type: "label", name: "dueDate", value: "2026-12-28" },
            { type: "label", name: "taskRecurrence", value: "RRULE:FREQ=WEEKLY;COUNT=2" },
            { type: "label", name: "reminder", attributeId, value: "2026-12-27 09:00 | Call" },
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
            { type: "label", name: "reminder", attributeId, value: "2026-12-20 09:00 | Call" },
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
            // The reminders read them by position, whatever the order of arrival.
            for (const label of twice.getOwnedLabels("taskSeries")) {
                label.position = -label.position;
            }
            expect(await seriesOf(twice))
                .toBe("2026-12-15 RRULE:FREQ=DAILY 2026-12-22 RRULE:FREQ=DAILY");
        });

    it("names the dates of the reminders in the series, whatever the row shows", async () => {
        const setAttributes = spyOnAttributes();
        const label = (attributeId: string, name: string, value: string, position: number) =>
            ({ attributeId, type: "label" as const, name, value, position, isInheritable: true });
        const task = { dueDate: "2026-12-21", taskRecurrence: "RRULE:FREQ=DAILY" };
        const own = Object.entries(task).map(([ name, value ]) => label(name, name, value, 0));
        const late = label("late", "dueTime", "10:00", 20);
        const early = label("early", "dueTime", "09:00", 10);
        const due = label("due", "due", "", 0);
        // Two times of the task, and one of each of its two lists.
        const trees = {
            own: [ { noteId: "task", parents: [], attributes: [ ...own, due, late, early ] } ],
            inherited: [
                { noteId: "zList", parents: [], attributes: [ due, late ] },
                { noteId: "aList", parents: [], attributes: [ early ] },
                { noteId: "task", attributes: own, parents: [
                    { noteId: "zList", branchId: "z" }, { noteId: "aList", branchId: "a" }
                ] }
            ]
        };
        for (const [ name, notes ] of Object.entries(trees)) {
            const shown = [ false, true ].map((isReversed) => {
                const prefix = `series${name}${isReversed ? "R" : ""}`;
                buildEventTree({ name, notes, startDates: {} }, prefix, isReversed);
                return getNote(`${prefix}task`);
            });
            expect(shown.map((note) => note.getLabelValue("dueTime")), name)
                .toEqual([ "10:00", "09:00" ]);
            for (const note of shown) {
                await setTaskState(note, "done", STATES);
                expect(setAttributes.mock.lastCall?.[1], name).toContainEqual({ type: "label",
                    name: "taskSeries", value: "2026-12-21T09:00 RRULE:FREQ=DAILY "
                        + "2026-12-22T09:00 RRULE:FREQ=DAILY" });
            }
        }
    });

    it("completes the last occurrence, and cancels a task after the last date of its rule",
        async () => {
            const setAttributes = spyOnAttributes();
            const build = (id: string, taskRecurrence: string) => buildNote({
                id, title: id, "#dueDate": "2026-12-21", "#taskRecurrence": taskRecurrence
            });
            const last = build("last", "RRULE:FREQ=DAILY;COUNT=1");
            const ended = build("ended", "RRULE:FREQ=DAILY;UNTIL=20261221");

            expect(await setTaskState(last, "done", STATES)).toBe(false);
            expect(await setTaskState(ended, "cancelled", STATES)).toBe(false);

            expect(setAttributes.mock.calls.map(([ noteId, changes ]) =>
                [ noteId, changes.map(({ name }) => name), changes.at(-1)?.value ])).toEqual([
                [ "last", [ "taskCompletedDate", "taskState" ], "done" ],
                [ "ended", [ "taskCompletedDate", "taskState" ], "cancelled" ]
            ]);
            expect(toasts.value).toEqual([]);
        });

    it("skips a date for a cancelled task, which keeps its repetitions, and undoes that",
        async () => {
            const setAttributes = spyOnAttributes();
            const task = buildNote({ id: "skipped", title: "Skipped", "#dueDate": "2026-12-21",
                "#taskRecurrence": "RRULE:FREQ=DAILY;COUNT=1" });
            const writeOf = (dueDate: string) => [ "skipped", [
                { type: "label", name: "dueDate", value: dueDate },
                { type: "label", name: "taskCompletedDate", value: null },
                { type: "label", name: "taskState", value: null }
            ] ];
            expect(await setTaskState(task, "cancelled", STATES)).toBe(true);
            expect(setAttributes.mock.calls).toEqual([ writeOf("2026-12-22") ]);
            const [ toast ] = toasts.value;
            expect(toast?.message).toBe("tasks_view.next-occurrence|tasks_view.due-tomorrow");
            const dismissToast = vi.fn();
            toast?.buttons?.[0]?.onClick({ dismissToast });
            expect(dismissToast).toHaveBeenCalledOnce();
            expect(setAttributes.mock.lastCall).toEqual(writeOf("2026-12-21"));
        });

    it("shows a task that moved as open, with the labels of its parent as they were", async () => {
        const list = buildNote({
            title: "List", "#taskState(inheritable)": "doing",
            "#reminder(inheritable)": "2026-12-20 08:00",
            children: [ { id: "movedChild", title: "Child", "#dueDate": "2026-12-21",
                "#taskRecurrence": "RRULE:FREQ=DAILY" } ]
        });
        const task = getNote("movedChild");
        vi.spyOn(attributes, "setAttributes").mockImplementation(async (noteId, changes) =>
            writeToFroca(getNote(noteId), changes));
        const readList = () => list.getOwnedAttributes().map(({ name, value }) => [ name, value ]);
        const before = readList();

        expect(await setTaskState(task, "done", STATES)).toBe(true);
        expect(task.getLabelValue("taskState")).toBe("none");
        expect(task.getLabelValue("dueDate")).toBe("2026-12-22");
        expect(readList()).toEqual(before);
    });

    it("counts from the reminder, or else from today, for a task without a due date", async () => {
        const setAttributes = spyOnAttributes();
        const rule = "RRULE:FREQ=DAILY;INTERVAL=2";
        await setTaskState(buildNote({ id: "undated", title: "Undated", "#taskRecurrence": rule }), "done", STATES);
        await setTaskState(buildNote({ id: "reminded", title: "Reminded", "#taskRecurrence": rule, "#reminder": "2026-12-20 08:00" }), "done", STATES);

        expect(setAttributes.mock.calls[0]?.[1]).toContainEqual({ type: "label", name: "dueDate", value: "2026-12-23" });
        expect(setAttributes.mock.calls[1]?.[1]).toEqual(expect.arrayContaining([
            { type: "label", name: "dueDate", value: "2026-12-22" },
            expect.objectContaining({ name: "reminder", value: "2026-12-22 08:00" })
        ]));
    });

    it("moves only the task's reminder among several, in the same request, and none that repeats by itself", async () => {
        const setAttributes = spyOnAttributes();
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const several = buildNote({
            id: "several", title: "Several", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY",
            "#reminder": [ "off", "2026-12-21 08:00" ]
        });
        const attributeId = several.getOwnedLabels("reminder")[1]?.attributeId;
        expect(attributeId).toBeTruthy();
        const own = buildNote({
            id: "ownRule", title: "Own rule", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY",
            "#reminder": "2026-12-21 08:00 RRULE:FREQ=DAILY"
        });
        const remindersOf = (call: number) => setAttributes.mock.calls[call]?.[1].filter(({ name }) => name === "reminder");

        await setTaskState(several, "done", STATES);
        await act(async () => toasts.value[0]?.buttons?.[0]?.onClick({ dismissToast: () => {} }));
        await setTaskState(own, "done", STATES);

        expect(remindersOf(0)).toEqual([ { type: "label", name: "reminder", attributeId, value: "2026-12-22 08:00" } ]);
        expect(remindersOf(1)).toEqual([ { type: "label", name: "reminder", attributeId, value: "2026-12-21 08:00" } ]);
        expect(remindersOf(2)).toEqual([]);
        expect(put).not.toHaveBeenCalled();
    });

    it("undoes a move without the reminder once the reminder is gone", async () => {
        const setAttributes = spyOnAttributes();
        const task = buildNote({
            id: "goneReminder", title: "Gone", "#dueDate": "2026-12-21", "#taskRecurrence": "RRULE:FREQ=DAILY",
            "#reminder": "2026-12-21 08:00"
        });
        const attributeId = task.getOwnedLabels("reminder")[0]?.attributeId ?? "";
        await setTaskState(task, "done", STATES);
        expect(setAttributes.mock.lastCall?.[1].some((change) => change.attributeId === attributeId)).toBe(true);

        task.attributes = task.attributes.filter((id) => id !== attributeId);
        expect(task.getOwnedLabels("reminder")).toEqual([]);
        toasts.value[0]?.buttons?.[0]?.onClick({ dismissToast: () => {} });

        expect(setAttributes).toHaveBeenCalledTimes(2);
        expect(setAttributes.mock.lastCall?.[1].map(({ name, value }) => [ name, value ])).toEqual([
            [ "dueDate", "2026-12-21" ], [ "taskCompletedDate", null ], [ "taskState", null ]
        ]);
    });

    it("reads and writes the labels that the row shows, whatever their positions", async () => {
        const setAttributes = spyOnAttributes();
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const task = buildNote({
            id: "twice", title: "Twice", "#taskRecurrence": "RRULE:FREQ=WEEKLY",
            "#dueDate": [ "2026-12-28", "2026-12-21" ], "#taskState": [ "doing", "done" ],
            "#reminder": [ "2026-12-27 08:00", "2026-12-20 08:00" ]
        });
        for (const name of [ "dueDate", "taskState", "reminder" ]) {
            task.getOwnedLabels(name)[1].position = -1;
        }
        const { attributeId } = task.getOwnedLabels("reminder")[1];
        const reminderOf = () =>
            setAttributes.mock.lastCall?.[1].find(({ name }) => name === "reminder");

        expect(await setTaskState(task, "done", STATES)).toBe(true);
        expect(setAttributes.mock.lastCall?.[1][0].value).toBe("2027-01-04");
        expect(reminderOf()?.attributeId).toBe(attributeId);

        await act(async () => toasts.value[0]?.buttons?.[0]?.onClick({ dismissToast: () => {} }));
        expect(setAttributes.mock.lastCall?.[1].map(({ value }) => value))
            .toEqual([ "2026-12-28", "2026-12-20 08:00", null, "doing" ]);
        expect(reminderOf()?.attributeId).toBe(attributeId);
        expect(put).not.toHaveBeenCalled();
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

/** Writes changes to the labels of a note in Froca, as a request to the backend does. */
function writeToFroca(note: FNote, changes: AttributeChange[]) {
    for (const { name, value } of changes) {
        const [ label ] = note.getOwnedLabels(name);
        if (label && value !== null) {
            label.value = value;
        } else if (value !== null) {
            const source = buildNote({ title: "Source", [`#${name}` as const]: value });
            const [ copy ] = source.getOwnedLabels(name);
            copy.noteId = note.noteId;
            note.attributes.push(copy.attributeId);
            noteAttributeCache.attributes[note.noteId].unshift(copy);
        }
    }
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
