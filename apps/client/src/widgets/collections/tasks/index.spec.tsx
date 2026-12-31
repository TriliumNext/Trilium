import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("../../note_bars/CollectionProperties", () => ({ default: () => null }));
// The states come from notes under `_taskStates`, which the fixtures lack: the defaults stand in.
vi.mock("../../../services/task_states", async () => {
    const { DEFAULT_TASK_STATES } = await import("@triliumnext/commons/src/lib/task_states.js");
    return { getTaskStateDefinitions: async () => DEFAULT_TASK_STATES, openCustomTaskStateConfig: vi.fn() };
});
vi.mock("../../../services/bulk_action", () => ({ executeBulkActions: vi.fn() }));
// The creation dates come from the server; a spec fills `creationDates` and settles the load itself.
const noteDates = vi.hoisted(() => ({
    creationDates: new Map<string, number>(),
    settle: undefined as (() => void) | undefined
}));
vi.mock("../../../services/note_dates", () => ({
    loadCreationDates: () => new Promise<boolean>((resolve) => { noteDates.settle = () => resolve(true); }),
    getCreationDate: (noteId: string) => noteDates.creationDates.get(noteId)
}));
// i18next is not initialised here, so t() echoes the key.
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// The pane has a spec of its own; the stand-in shows which task it holds and can close itself.
vi.mock("./TaskDetailPane", () => ({
    default: ({ task, onSelect }: { task?: FNote; onSelect(noteId: string | undefined): void }) => task
        ? <button type="button" className="task-pane-stub task-detail-pane" onClick={() => onSelect(undefined)}>{task.noteId}</button>
        : null
}));

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import FBranch from "../../../entities/fbranch";
import type FNote from "../../../entities/fnote";
import type { MenuCommandItem, MenuItem } from "../../../menus/context_menu";
import link_context_menu from "../../../menus/link_context_menu";
import attributes from "../../../services/attributes";
import branches from "../../../services/branches";
import { executeBulkActions } from "../../../services/bulk_action";
import froca from "../../../services/froca";
import link from "../../../services/link";
import LoadResults from "../../../services/load_results";
import options from "../../../services/options";
import server from "../../../services/server";
import { collectShortcutHints } from "../../../services/shortcut_hints";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { formatWeekdayName } from "../../../utils/formatters";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { ParentComponent } from "../../react/react_utils";
import type { ViewModeProps } from "../interface";
import TasksView, { type TasksViewConfig } from "./index";
import { findRowToFocus } from "./keyboard";

beforeAll(() => preloadDropdownPopups());

describe("TasksView", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it("shows each direct child as a task, with its title, menu and only a non-default icon", async () => {
        const collection = buildNote({
            id: "tasksRoot",
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "taskOne", title: "Buy milk", "#iconClass": "bx bx-cart" },
                { id: "taskTwo", title: "Call the plumber", children: [ { id: "subTask", title: "Find the number" } ] }
            ]
        });
        const container = renderView(collection);

        const readItems = () => [ ...container.querySelectorAll<HTMLElement>(".task-item") ].map((item) => ({
            title: item.querySelector(".note-book-title")?.textContent,
            hasIcon: !!item.querySelector(".note-icon"),
            hasMenu: !!item.querySelector(".note-book-item-menu")
        }));
        // The titles of the links load after the rows are drawn.
        await vi.waitFor(() => expect(readItems()).toEqual([
            { title: "Buy milk", hasIcon: true, hasMenu: true },
            { title: "Call the plumber", hasIcon: false, hasMenu: true }
        ]));
        expect(container.querySelector(".note-book-title")?.classList).toContain("no-tooltip-preview");
        expect(container.querySelector(".task-item .bx-cart")).not.toBeNull();
        expect(container.querySelector(".no-items")).toBeNull();
        expect(container.querySelector(".task-input-bar")).not.toBeNull();
        expect(container.querySelector(".tn-card-heading")).toBeNull();
    });

    it("heads each group of tasks once they fall into several", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "headUndated", title: "Undated" },
                { id: "headToday", title: "Due today", "#dueDate": "2026-12-21" },
                { id: "headDone", title: "Done", "#taskState": "done" }
            ]
        });
        const container = renderView(collection);

        const readGroups = () => [ ...container.querySelectorAll(".task-group") ].map((group) => [
            group.querySelector(".tn-card-heading")?.textContent,
            [ ...group.querySelectorAll(".task-item .note-book-title") ].map((title) => title.textContent)
        ]);
        // The titles of the links load after the groups are drawn.
        await vi.waitFor(() => expect(readGroups()).toEqual([
            [ "tasks_view.group-today", [ "Due today" ] ],
            [ "tasks_view.group-undated", [ "Undated" ] ],
            [ "tasks_view.group-completed1", [ "Done" ] ]
        ]));
    });

    it("sorts the open tasks by the collection's #tasks:sortBy, re-sorting on a rename", async () => {
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            "#tasks:sortBy": "title",
            children: [
                { id: "titleBravo", title: "Bravo" },
                { id: "titleAlpha", title: "alpha" },
                { id: "titleDone", title: "Aardvark", "#taskState": "done" }
            ]
        });
        const parent = new Component();
        const container = renderView(collection, parent);
        await vi.waitFor(() => expect(taskOrder(container, "undated")).toEqual([ "titleAlpha", "titleBravo" ]));

        const renamed = froca.getNoteFromCache("titleBravo");
        if (!renamed) throw new Error("titleBravo fixture missing");
        renamed.title = "Aardvark";
        const loadResults = new LoadResults([]);
        loadResults.addNote("titleBravo", "other");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });
        expect(taskOrder(container, "undated")).toEqual([ "titleBravo", "titleAlpha" ]);
    });

    it("groups the open tasks by the collection's #tasks:groupBy, with no heading over an ungrouped list", async () => {
        const byPriority = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            "#tasks:groupBy": "priority",
            children: [
                { id: "groupedNone", title: "Plain" },
                { id: "groupedHigh", title: "Urgent", "#taskPriority": "high" }
            ]
        });
        const headings = (container: HTMLElement) => [ ...container.querySelectorAll(".task-group") ]
            .map((group) => [ group.className.replace(/.* task-group-/, ""), group.querySelector(".tn-card-heading")?.textContent ]);

        const prioritized = renderView(byPriority);
        await vi.waitFor(() => expect(headings(prioritized)).toEqual([
            [ "high", "tasks_view.group-high" ],
            [ "no-priority", "tasks_view.group-no-priority" ]
        ]));

        const ungrouped = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            "#tasks:groupBy": "none",
            children: [
                { id: "flatOpen", title: "Open", "#dueDate": "2026-12-01" },
                { id: "flatDone", title: "Done", "#taskState": "done" }
            ]
        });
        const flat = renderView(ungrouped);
        await vi.waitFor(() => expect(headings(flat)).toEqual([
            [ "open", undefined ],
            [ "completed", "tasks_view.group-completed1" ]
        ]));
    });

    it("waits for the creation dates before sorting by them, newest first", async () => {
        noteDates.creationDates = new Map([ [ "createdOld", 1000 ], [ "createdNew", 2000 ] ]);
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            "#tasks:sortBy": "dateCreated",
            children: [ { id: "createdOld", title: "Old" }, { id: "createdNew", title: "New" } ]
        });
        const container = renderView(collection);

        await vi.waitFor(() => expect(noteDates.settle).toBeDefined());
        expect(container.querySelector(".task-item")).toBeNull();
        await act(async () => { noteDates.settle?.(); });
        await vi.waitFor(() => expect(taskOrder(container, "undated")).toEqual([ "createdNew", "createdOld" ]));
    });

    it("moves a task to its new group once its due date changes", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "moveStays", title: "Stays", "#dueDate": "2026-12-21" },
                { id: "moveMoves", title: "Moves", "#dueDate": "2026-12-21" }
            ]
        });
        const parent = new Component();
        const container = renderView(collection, parent);
        const groupIds = () => [ ...container.querySelectorAll(".task-group") ].map((group) => group.className);
        await vi.waitFor(() => expect(container.querySelectorAll(".task-item")).toHaveLength(2));
        expect(groupIds()).toEqual([ "tn-card nested-note-list task-group task-group-today" ]);

        const dueDate = froca.getNoteFromCache("moveMoves")?.getOwnedAttribute("label", "dueDate");
        if (!dueDate) throw new Error("dueDate fixture missing");
        dueDate.value = "2026-12-22";
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: dueDate.attributeId,
            entity: { attributeId: dueDate.attributeId, noteId: "moveMoves", type: "label", name: "dueDate" }
        } as never ]);
        loadResults.addAttribute(dueDate.attributeId, "other");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });

        expect(groupIds()).toEqual([
            "tn-card nested-note-list task-group task-group-today",
            "tn-card nested-note-list task-group task-group-tomorrow"
        ]);
    });

    it("paints a task in its color, without a badge for it, and repaints it once the color changes", async () => {
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [ { id: "colorTask", title: "Colored", "#color": "red" } ]
        });
        const parent = new Component();
        const container = renderView(collection, parent);
        const row = () => container.querySelector(".task-item");
        await vi.waitFor(() => expect(row()?.classList.contains("use-note-color")).toBe(true));
        const redClass = row()?.className;
        expect(container.querySelector(".task-item .attribute-badge")).toBeNull();

        const color = froca.getNoteFromCache("colorTask")?.getOwnedAttribute("label", "color");
        if (!color) throw new Error("color fixture missing");
        color.value = "blue";
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: color.attributeId,
            entity: { attributeId: color.attributeId, noteId: "colorTask", type: "label", name: "color" }
        } as never ]);
        loadResults.addAttribute(color.attributeId, "other");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });

        expect(row()?.classList.contains("use-note-color")).toBe(true);
        expect(row()?.className).not.toBe(redClass);
    });

    it("marks a task by its priority instead of a badge, keeps the badge of another value, and reorders on a change", async () => {
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "rankOther", title: "Other", "#taskPriority": "5" },
                { id: "rankHigh", title: "High", "#taskPriority": "high" }
            ]
        });
        const parent = new Component();
        const container = renderView(collection, parent);
        const order = () => [ ...container.querySelectorAll(".task-item .note-book-title") ].map((title) => title.textContent);
        await vi.waitFor(() => expect(container.querySelectorAll(".task-item .attribute-badge")).toHaveLength(1));
        await vi.waitFor(() => expect(order()).toEqual([ "High", "Other" ]));
        const [ high, other ] = container.querySelectorAll(".task-item");
        expect(high?.querySelector(".task-priority-icon.bxs-up-arrow")).not.toBeNull();
        expect(high?.querySelector(".attribute-badge")).toBeNull();
        expect(other?.querySelector(".task-priority-icon")).toBeNull();
        expect(other?.querySelector(".attribute-badge")).not.toBeNull();

        const priority = froca.getNoteFromCache("rankHigh")?.getOwnedAttribute("label", "taskPriority");
        if (!priority) throw new Error("priority fixture missing");
        priority.value = "";
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: priority.attributeId,
            entity: { attributeId: priority.attributeId, noteId: "rankHigh", type: "label", name: "taskPriority" }
        } as never ]);
        loadResults.addAttribute(priority.attributeId, "other");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });

        expect(order()).toEqual([ "Other", "High" ]);
    });

    it("marks a repeating task by an icon instead of a badge, and keeps the badge of a rule it cannot follow", async () => {
        const container = renderView(buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "repeatsWeekly", title: "Weekly", "#taskRecurrence": "RRULE:FREQ=WEEKLY" },
                { id: "repeatsOddly", title: "Oddly", "#taskRecurrence": "second Tuesday" }
            ]
        }));
        await vi.waitFor(() => expect(container.querySelectorAll(".task-item .attribute-badge")).toHaveLength(1));
        const [ weekly, oddly ] = container.querySelectorAll(".task-item");
        expect(weekly?.querySelector(".task-recurrence-icon")).not.toBeNull();
        expect(weekly?.querySelector(".attribute-badge")).toBeNull();
        expect(oddly?.querySelector(".task-recurrence-icon")).toBeNull();
        expect(oddly?.querySelector(".attribute-badge-name")?.textContent).toBe("taskRecurrence");
    });

    it("reads the clock of the reminder time zone for reminders, not for due dates", async () => {
        // 09:01 on December 26 in Tokyo, and 19:01 on December 25 in New York.
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date("2026-12-26T00:01:00Z"));
        const deviceZone = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
        process.env.TZ = "America/New_York";
        options.set("reminderAllDayTime", "09:00");
        options.set("reminderTimeZone", "Asia/Tokyo");
        onTestFinished(() => {
            process.env.TZ = deviceZone;
            options.set("reminderTimeZone", "");
        });

        const container = renderView(buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                {
                    id: "zoneRepeats", title: "Every second day",
                    "#reminder": "2026-12-24 RRULE:FREQ=DAILY;INTERVAL=2"
                },
                { id: "zoneOnce", title: "Once", "#reminder": "2026-12-26" },
                { id: "zoneDue", title: "Due", "#dueDate": "2026-12-25" }
            ]
        }));
        const chip = (noteId: string, name: string) => {
            const found = container.querySelector(`.task-item:has([href$="/${noteId}"]) .${name}`);
            return found && [ found.textContent, found.classList.contains("past") ];
        };
        await vi.waitFor(() =>
            expect(container.querySelectorAll(".task-item [href]")).toHaveLength(3));

        expect(chip("zoneRepeats", "task-reminder"))
            .toEqual([ formatWeekdayName("2026-12-28"), false ]);
        expect(chip("zoneOnce", "task-reminder")).toEqual([ "tasks_view.due-today", true ]);
        expect(chip("zoneDue", "task-due-date")).toEqual([ "tasks_view.due-today", false ]);
    });

    it("regroups the tasks and marks them overdue as the clock passes their time, and on waking", async () => {
        vi.useFakeTimers({ toFake: [ "Date", "setTimeout", "clearTimeout" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 23, 59));
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "clockTonight", title: "Tonight", "#dueDate": "2026-12-21", "#dueTime": "23:59" },
                { id: "clockTomorrow", title: "Tomorrow", "#dueDate": "2026-12-22" }
            ]
        });
        const container = renderView(collection);
        const state = () => [ ...container.querySelectorAll(".task-group") ].map((group) => [
            group.className.replace(/.* task-group-/, ""),
            [ ...group.querySelectorAll(".task-item") ].map((item) => [
                item.querySelector(".note-book-title")?.textContent,
                !!item.querySelector(".task-due-date.overdue")
            ])
        ]);
        await vi.waitFor(() => expect(state()).toEqual([
            [ "today", [ [ "Tonight", false ] ] ],
            [ "tomorrow", [ [ "Tomorrow", false ] ] ]
        ]));

        // A row that moves to another group mounts again and loads its title anew.
        await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
        await vi.waitFor(() => expect(state()).toEqual([
            [ "overdue", [ [ "Tonight", true ] ] ],
            [ "today", [ [ "Tomorrow", false ] ] ]
        ]));

        // A sleeping computer runs no timers: the page reads the clock again once it shows.
        vi.setSystemTime(new Date(2026, 11, 23, 8, 0, 30));
        await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
        await vi.waitFor(() => expect(state()).toEqual([
            [ "overdue", [ [ "Tonight", true ], [ "Tomorrow", true ] ] ]
        ]));
    });

    it("regroups the tasks once a due date they inherit changes", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const collection = buildNote({
            id: "inheritRoot",
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            "#dueDate(inheritable)": "2026-12-21",
            children: [ { id: "inheritTask", title: "Inherits" } ]
        });
        const parent = new Component();
        const container = renderView(collection, parent);
        const groupIds = () => [ ...container.querySelectorAll(".task-group") ].map((group) => group.className);
        await vi.waitFor(() => expect(container.querySelectorAll(".task-item")).toHaveLength(1));
        expect(groupIds()).toEqual([ "tn-card nested-note-list task-group task-group-today" ]);

        const dueDate = collection.getOwnedAttribute("label", "dueDate");
        if (!dueDate) throw new Error("dueDate fixture missing");
        dueDate.value = "2026-12-22";
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: dueDate.attributeId,
            entity: {
                attributeId: dueDate.attributeId, noteId: "inheritRoot", type: "label", name: "dueDate", isInheritable: true
            }
        } as never ]);
        loadResults.addAttribute(dueDate.attributeId, "other");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });

        expect(froca.getNoteFromCache("inheritTask")?.getLabelValue("dueDate")).toBe("2026-12-22");
        expect(groupIds()).toEqual([ "tn-card nested-note-list task-group task-group-tomorrow" ]);
    });

    it("lists the results of a saved search without offering to add a task to it", async () => {
        const search = buildNote({
            title: "Open errands",
            type: "search",
            "#viewType": "tasks",
            children: [ { title: "Found task" } ]
        });
        const container = renderView(search);

        await vi.waitFor(() => expect(container.querySelector(".task-item")).not.toBeNull());
        expect(container.querySelector(".task-input-bar")).toBeNull();
    });

    it("selects a task with a plain click on its row, and leaves its controls and modified clicks alone", async () => {
        vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [ { id: "selectOne", title: "One" }, { id: "selectTwo", title: "Two" } ]
        });
        const container = renderView(collection);
        await vi.waitFor(() => expect(container.querySelectorAll(".task-item .note-book-title")).toHaveLength(2));
        const rows = () => [ ...container.querySelectorAll<HTMLElement>(".task-item") ];
        const selected = () => rows().map((row) => row.classList.contains("selected"));
        const pane = () => container.querySelector(".task-pane-stub")?.textContent;
        // Stands in for the app's link handler: records whether a click reached it untaken, and
        // keeps happy-dom from navigating to the link's hash.
        let reachedApp = false;
        const appHandler = (e: Event) => {
            reachedApp = !e.defaultPrevented;
            e.preventDefault();
        };
        document.addEventListener("click", appHandler);
        onTestFinished(() => document.removeEventListener("click", appHandler));
        const click = (target: Element | null | undefined, init: MouseEventInit = {}) => {
            reachedApp = false;
            target?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
            return !reachedApp;
        };
        expect(pane()).toBeUndefined();

        let prevented = false;
        await act(async () => { prevented = click(rows()[1].querySelector(".note-book-title")); });
        expect(prevented).toBe(true);
        expect(selected()).toEqual([ false, true ]);
        expect(pane()).toBe("selectTwo");

        await act(async () => { prevented = click(rows()[0].querySelector(".note-book-title"), { ctrlKey: true }); });
        expect(prevented).toBe(false);
        await act(async () => { rows()[0].querySelector<HTMLInputElement>("input[type=checkbox]")?.click(); });
        expect(selected()).toEqual([ false, true ]);

        await act(async () => { click(rows()[0]); });
        expect(pane()).toBe("selectOne");

        await act(async () => { container.querySelector<HTMLElement>(".task-pane-stub")?.click(); });
        expect(pane()).toBeUndefined();
        expect(selected()).toEqual([ false, false ]);
    });

    it("keeps the app from opening a task whose title is clicked, but not its split from the click", async () => {
        const setNote = vi.fn(async () => undefined);
        const openTab = vi.fn();
        vi.spyOn(appContext, "tabManager", "get").mockReturnValue({
            getActiveContext: () => ({ ntxId: "main", setNote }),
            activateNoteContext: vi.fn(),
            openTabWithNoteWithHoisting: openTab
        } as unknown as typeof appContext.tabManager);
        $(document).on("click", "a", link.goToLink as never);
        onTestFinished(() => { $(document).off("click", "a", link.goToLink as never); });

        const container = renderView(buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [ { id: "titleClicked", title: "Clicked" } ]
        }));
        await vi.waitFor(() => expect(container.querySelector(".task-item a")).not.toBeNull());
        const onSplitClick = vi.fn();
        container.addEventListener("click", onSplitClick);
        const click = (init: MouseEventInit = {}) => act(async () => {
            const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
            // happy-dom leaves out `which`, which the link handler reads.
            Object.defineProperty(event, "which", { value: 1 });
            container.querySelector(".task-item a")?.dispatchEvent(event);
        });

        await click();
        expect(container.querySelector(".task-pane-stub")?.textContent).toBe("titleClicked");
        expect(onSplitClick).toHaveBeenCalledOnce();
        expect(setNote).not.toHaveBeenCalled();

        await click({ ctrlKey: true });
        expect(openTab).toHaveBeenCalledOnce();
    });

    it("closes the pane once its task leaves the collection", async () => {
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [ { id: "leaveStays", title: "Stays" }, { id: "leaveGoes", title: "Goes" } ]
        });
        const parent = new Component();
        const container = renderView(collection, parent);
        await vi.waitFor(() => expect(container.querySelectorAll(".task-item")).toHaveLength(2));
        await act(async () => { container.querySelectorAll(".task-item")[1].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        expect(container.querySelector(".task-pane-stub")?.textContent).toBe("leaveGoes");

        await act(async () => render(
            <ParentComponent.Provider value={parent}>
                <TasksView {...viewProps(collection)} noteIds={[ "leaveStays" ]} />
            </ParentComponent.Provider>,
            container
        ));

        await vi.waitFor(() => expect(container.querySelectorAll(".task-item")).toHaveLength(1));
        expect(container.querySelector(".task-pane-stub")).toBeNull();
    });

    it("shows a placeholder when the collection has no tasks", async () => {
        const collection = buildNote({ title: "Empty", type: "book", "#viewType": "tasks" });
        const container = renderView(collection);

        await vi.waitFor(() => expect(container.querySelector(".no-items")).not.toBeNull());
        expect(container.querySelector(".task-item")).toBeNull();
    });

    it("checks a task with its state and completion date, and unchecks it by removing both", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date(2026, 11, 21, 9, 30));
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "taskOpen", title: "Open task" },
                { id: "taskDone", title: "Done task", "#taskState": "done", "#taskCompletedDate": "2026-12-20T18:00", "#dueDate": "2026-12-19", "#context": "home",
                    "#reminder": "2026-12-19 09:00", "#reminder:notifyBeforeStart": "2d", "#reminder:priority": "high", "#reminder:state": "x", "#notificationGroup": "Work",
                    "#due": "", "#due:notifyBeforeStart": "1d", "#due:priority": "low", "#taskSeries": "x" }
            ]
        });
        const container = renderView(collection);

        await vi.waitFor(() => expect(container.querySelectorAll(".task-item .attribute-badge")).toHaveLength(1));
        const rows = [ ...container.querySelectorAll<HTMLElement>(".task-item") ];
        const boxes = rows.map((row) => row.querySelector<HTMLInputElement>("input[type=checkbox]"));
        expect(rows.map((row) => row.classList.contains("done"))).toEqual([ false, true ]);
        expect(boxes.map((box) => box?.checked)).toEqual([ false, true ]);
        expect(boxes.map((box) => box?.disabled)).toEqual([ false, false ]);
        expect(rows[1].querySelector(".attribute-badge-name")?.textContent).toBe("context");

        await act(async () => boxes[0]?.click());
        expect(setAttributes.mock.calls).toEqual([ [ "taskOpen", [
            { type: "label", name: "taskCompletedDate", value: expect.stringMatching(/^2026-12-21T09:30:00[+-]\d{2}:\d{2}$/) },
            { type: "label", name: "taskState", value: "done" }
        ] ] ]);

        setAttributes.mockClear();
        await act(async () => boxes[1]?.click());
        expect(setAttributes.mock.calls).toEqual([ [ "taskDone", [
            { type: "label", name: "taskCompletedDate", value: null },
            { type: "label", name: "taskState", value: null }
        ] ] ]);
    });

    it("strikes a cancelled task through, with no overdue date, and marks it as done with a click", async () => {
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [ { id: "rowCancelled", title: "Cancelled task", "#taskState": "cancelled", "#dueDate": "2020-01-01" } ]
        });
        const container = renderView(collection);

        await vi.waitFor(() => expect(container.querySelector(".task-group-completed .task-item.done")).not.toBeNull());
        expect(container.querySelector(".task-item .task-due-date")).not.toBeNull();
        expect(container.querySelector(".task-item .overdue")).toBeNull();

        await act(async () => container.querySelector<HTMLInputElement>(".task-item input[type=checkbox]")?.click());
        expect(setAttributes.mock.lastCall?.[1].at(-1)).toEqual({ type: "label", name: "taskState", value: "done" });
    });

    it("folds the completed tasks under their heading, stored in the view's config", async () => {
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "foldOpen", title: "Open task" },
                { id: "foldDone", title: "Done task", "#taskState": "done" }
            ]
        });
        const saveConfig = vi.fn();
        const container = renderView(collection, undefined, { viewConfig: { completedCollapsed: true }, saveConfig });

        await vi.waitFor(() => expect(container.querySelectorAll(".task-group")).toHaveLength(2));
        const completed = container.querySelector(".task-group-completed");
        const toggle = completed?.querySelector<HTMLButtonElement>(".tn-card-heading-toggle");
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");
        expect(toggle?.querySelector(".tn-card-heading-count")?.textContent).toBe("1");
        expect(completed?.querySelector(".task-item")).toBeNull();
        expect(container.querySelector(".task-group-undated .tn-card-heading-toggle")).toBeNull();
        expect(container.querySelector(".task-group-undated .tn-card-heading-count")).toBeNull();

        act(() => toggle?.click());
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith({ completedCollapsed: false });
    });

    it("deletes the completed tasks from the menu of their heading, through the delete dialog", async () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "purgeOpen", title: "Open task" },
                { id: "purgeDone", title: "Done task", "#taskState": "done" },
                { id: "purgeDoneToo", title: "Another done task", "#taskState": "done" },
                { id: "purgeCancelled", title: "Cancelled task", "#taskState": "cancelled" }
            ]
        });
        const container = renderView(collection);

        await vi.waitFor(() => expect(container.querySelectorAll(".task-group")).toHaveLength(2));
        expect(container.querySelector(".task-group-undated .task-group-menu")).toBeNull();
        const rows = openCompletedMenu(container);
        expect(rows.map((row) => row.textContent)).toEqual([ "tasks_view.archive-completed", "tasks_view.delete-completed" ]);

        act(() => rows[1]?.click());
        const branchIdOf = (noteId: string) => froca.getNoteFromCache(noteId)?.getParentBranches()
            .find((branch) => branch.parentNoteId === collection.noteId)?.branchId;
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith(
            [ branchIdOf("purgeDone"), branchIdOf("purgeDoneToo"), branchIdOf("purgeCancelled") ], false, false);
        expect(deleteNotes.mock.calls[0]?.[0]).not.toContain(undefined);
    });

    it("archives the completed tasks not archived yet in one bulk action, and offers it only while one is left", async () => {
        vi.mocked(executeBulkActions).mockClear();
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            "#includeArchived": "",
            children: [
                { id: "shelveOpen", title: "Open task" },
                { id: "shelveDone", title: "Done task", "#taskState": "done" },
                { id: "shelveDoneToo", title: "Another done task", "#taskState": "done" },
                { id: "shelveArchived", title: "Archived task", "#taskState": "done", "#archived": "" }
            ]
        });
        const container = renderView(collection);
        await vi.waitFor(() => expect(container.querySelectorAll(".task-group")).toHaveLength(2));
        const [ archive ] = openCompletedMenu(container);
        expect(archive?.classList.contains("disabled")).toBe(false);
        act(() => archive?.click());
        await vi.waitFor(() => expect(executeBulkActions).toHaveBeenCalled());
        expect(executeBulkActions).toHaveBeenCalledExactlyOnceWith(
            [ "shelveDone", "shelveDoneToo" ], [ { name: "addLabel", labelName: "archived" } ], { silent: true });

        const shelved = buildNote({
            title: "Shelved",
            type: "book",
            "#viewType": "tasks",
            "#includeArchived": "",
            children: [ { id: "shelvedDone", title: "Done task", "#taskState": "done", "#archived": "" } ]
        });
        const shelvedView = renderView(shelved);
        await vi.waitFor(() => expect(shelvedView.querySelector(".task-group-menu")).not.toBeNull());
        expect(openCompletedMenu(shelvedView)[0]?.classList.contains("disabled")).toBe(true);
    });

    it("offers no deleting of the completed tasks in a read-only collection or a saved search", async () => {
        const locked = buildNote({
            title: "Locked",
            type: "book",
            "#viewType": "tasks",
            "#readOnly": "",
            children: [ { title: "Done task", "#taskState": "done" } ]
        });
        const lockedView = renderView(locked);
        await vi.waitFor(() => expect(lockedView.querySelector(".task-group-completed .tn-card-heading")).not.toBeNull());
        expect(lockedView.querySelector(".task-group-menu")).toBeNull();

        const found = buildNote({ title: "Done task", "#taskState": "done" });
        const search = buildNote({ title: "Search", type: "search", "#viewType": "tasks" });
        const searchView = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TasksView {...viewProps(search)} noteIds={[ found.noteId ]} />
            </ParentComponent.Provider>
        );
        await vi.waitFor(() => expect(searchView.querySelector(".task-group-completed .tn-card-heading")).not.toBeNull());
        expect(searchView.querySelector(".task-group-menu")).toBeNull();
    });

    it("folds the completed tasks of a read-only collection without storing it, and keeps the heading of a lone group", async () => {
        const collection = buildNote({
            title: "Locked",
            type: "book",
            "#viewType": "tasks",
            "#readOnly": "",
            children: [
                { id: "lockedOpen", title: "Open task" },
                { id: "lockedDone", title: "Done task", "#taskState": "done" }
            ]
        });
        const saveConfig = vi.fn();
        const container = renderView(collection, undefined, { saveConfig });

        await vi.waitFor(() => expect(container.querySelectorAll(".task-group")).toHaveLength(2));
        const toggle = container.querySelector<HTMLButtonElement>(".task-group-completed .tn-card-heading-toggle");
        expect(container.querySelector(".task-group-completed .task-item")).not.toBeNull();
        act(() => toggle?.click());
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");
        expect(container.querySelector(".task-group-completed .task-item")).toBeNull();
        expect(saveConfig).not.toHaveBeenCalled();

        const onlyDone = buildNote({
            title: "Finished",
            type: "book",
            "#viewType": "tasks",
            children: [ { id: "loneDone", title: "Done task", "#taskState": "done" } ]
        });
        const lone = renderView(onlyDone, undefined, { viewConfig: { completedCollapsed: true } });
        await vi.waitFor(() => expect(lone.querySelector(".tn-card-heading-toggle")).not.toBeNull());
        expect(lone.querySelector(".tn-card-heading-toggle")?.getAttribute("aria-expanded")).toBe("false");
        expect(lone.querySelector(".tn-card-heading-count")?.textContent).toBe("1");

        const onlyOpen = buildNote({
            title: "Fresh",
            type: "book",
            "#viewType": "tasks",
            children: [ { id: "loneOpen", title: "Open task" } ]
        });
        const fresh = renderView(onlyOpen);
        await vi.waitFor(() => expect(fresh.querySelector(".task-item")).not.toBeNull());
        expect(fresh.querySelector(".tn-card-heading")).toBeNull();
    });

    it("offers no input bar and no checking in a read-only collection", async () => {
        const collection = buildNote({
            title: "Locked",
            type: "book",
            "#viewType": "tasks",
            "#readOnly": "",
            children: [ { title: "Frozen task" } ]
        });
        const container = renderView(collection);

        await vi.waitFor(() => expect(container.querySelector(".task-item")).not.toBeNull());
        expect(container.querySelector(".task-input-bar")).toBeNull();
        expect(container.querySelector<HTMLInputElement>(".task-item input[type=checkbox]")?.disabled).toBe(true);
    });

    it("is read-only where its host shows it so, though the collection can be edited", async () => {
        const collection = buildNote({
            title: "Boxed",
            type: "book",
            "#viewType": "tasks",
            children: [ { title: "Boxed task" } ]
        });
        const container = renderView(collection, undefined, { isReadOnly: true });

        await vi.waitFor(() => expect(container.querySelector(".task-item")).not.toBeNull());
        expect(container.querySelector(".task-input-bar")).toBeNull();
        expect(container.querySelector<HTMLInputElement>(".task-item input[type=checkbox]")?.disabled).toBe(true);
    });

    it("adds the due date and the color to a task's menu, from ⋮ or a right-click, except when read-only", async () => {
        const openMenu = vi.spyOn(link_context_menu, "openContextMenu").mockResolvedValue(undefined);
        const editable = renderView(buildNote({
            id: "menuTasks", title: "Tasks", type: "book", "#viewType": "tasks", children: [ { id: "menuTask", title: "Task" } ]
        }));
        const locked = renderView(buildNote({
            title: "Locked", type: "book", "#viewType": "tasks", "#readOnly": "", children: [ { title: "Frozen" } ]
        }));
        await vi.waitFor(() => expect(editable.querySelector(".note-book-item-menu")).not.toBeNull());
        await vi.waitFor(() => expect(locked.querySelector(".note-book-item-menu")).not.toBeNull());
        await vi.waitFor(() => expect(editable.querySelector(".task-item-title a")).not.toBeNull());

        editable.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();
        locked.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();

        expect(openMenu).toHaveBeenCalledTimes(2);
        const [ editableCall, lockedCall ] = openMenu.mock.calls;
        expect(editableCall[0]).toBe("menuTasks/menuTask");
        const taskItems = [
            { kind: "separator" },
            expect.objectContaining({ title: "tasks_view.rename", shortcut: "F2", enabled: true }),
            expect.objectContaining({ title: "tasks_view.status" }),
            expect.objectContaining({ uiIcon: "bx bx-calendar", submenuClassName: "tn-picker-submenu" }),
            expect.objectContaining({ uiIcon: "bx bx-sort", title: "tasks_view.priority" }),
            { kind: "separator" },
            expect.objectContaining({ title: "tasks_view.duplicate" }),
            expect.objectContaining({ title: "board_view.archive-note" }),
            expect.objectContaining({ title: "tasks_view.delete" }),
            { kind: "separator" },
            expect.objectContaining({ kind: "custom" })
        ];
        expect(editableCall[4]).toEqual(taskItems);
        expect(lockedCall[4]).toEqual([]);

        // A right-click on the title link opens the task's menu, not the plain menu of the link.
        openMenu.mockClear();
        const linkMenu = vi.fn();
        document.addEventListener("contextmenu", linkMenu);
        onTestFinished(() => document.removeEventListener("contextmenu", linkMenu));
        const rightClick = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
        editable.querySelector(".task-item-title a")?.dispatchEvent(rightClick);
        expect(rightClick.defaultPrevented).toBe(true);
        expect(linkMenu).not.toHaveBeenCalled();
        expect(openMenu).toHaveBeenCalledExactlyOnceWith("menuTasks/menuTask", rightClick, {}, null, taskItems);
    });

    it("moves an open task within its group from its menu, only in a list sorted by hand", async () => {
        const openMenu = vi.spyOn(link_context_menu, "openContextMenu").mockResolvedValue(undefined);
        const moveBefore = vi.spyOn(branches, "moveBeforeBranch").mockResolvedValue(true);
        const moveAfter = vi.spyOn(branches, "moveAfterBranch").mockResolvedValue(true);
        const manual = renderView(buildNote({
            id: "manualTasks", title: "Tasks", type: "book", "#viewType": "tasks", "#tasks:sortBy": "manual",
            children: [
                { id: "manualFirst", title: "First" },
                { id: "manualDated", title: "Dated", "#dueDate": "2030-01-01" },
                { id: "manualMiddle", title: "Middle" },
                { id: "manualLast", title: "Last" },
                { id: "manualDone", title: "Done", "#taskState": "done" }
            ]
        }));
        const treeSorted = renderView(buildNote({
            title: "Sorted", type: "book", "#viewType": "tasks", "#tasks:sortBy": "manual", "#sorted": "title",
            children: [ { id: "sortedA", title: "A" }, { id: "sortedB", title: "B" } ]
        }));
        await vi.waitFor(() => expect(manual.querySelectorAll(".task-item")).toHaveLength(5));
        await vi.waitFor(() => expect(treeSorted.querySelectorAll(".task-item")).toHaveLength(2));
        const branchOf = (noteId: string) => froca.getNoteFromCache(noteId)?.getParentBranches()[0]?.branchId;
        const moveItems = (container: HTMLElement, noteId: string) => {
            openMenu.mockClear();
            container.querySelector<HTMLAnchorElement>(`.task-item a[href$="/${noteId}"]`)
                ?.closest(".task-item")?.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();
            const items = (openMenu.mock.calls[0]?.[4] ?? []) as MenuCommandItem<never>[];
            return items.filter((item) => "title" in item && item.title?.startsWith("tasks_view.move-"));
        };

        const [ up, down ] = moveItems(manual, "manualMiddle");
        expect([ up?.title, up?.uiIcon, up?.enabled, down?.title, down?.uiIcon, down?.enabled ]).toEqual([
            "tasks_view.move-up", "bx bx-up-arrow-alt", true, "tasks_view.move-down", "bx bx-down-arrow-alt", true
        ]);
        up?.handler?.(up, new MouseEvent("click") as never);
        down?.handler?.(down, new MouseEvent("click") as never);
        // The neighbours are those of the group, so the dated task between them in the tree is skipped.
        expect(moveBefore).toHaveBeenCalledExactlyOnceWith([ branchOf("manualMiddle") ], branchOf("manualFirst"));
        expect(moveAfter).toHaveBeenCalledExactlyOnceWith([ branchOf("manualMiddle") ], branchOf("manualLast"));

        expect(moveItems(manual, "manualFirst").map((item) => item.enabled)).toEqual([ false, true ]);
        expect(moveItems(manual, "manualLast").map((item) => item.enabled)).toEqual([ true, false ]);
        expect(moveItems(manual, "manualDone")).toEqual([]);
        expect(moveItems(treeSorted, "sortedA")).toEqual([]);
    });

    it("sets the state, duplicates, archives and deletes a task from its menu", async () => {
        const openMenu = vi.spyOn(link_context_menu, "openContextMenu").mockResolvedValue(undefined);
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const addLabel = vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined);
        const post = vi.spyOn(server, "post").mockResolvedValue({ note: { noteId: "actCopy" }, branch: { branchId: "actCopyBranch" } });
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const moveAfter = vi.spyOn(branches, "moveAfterBranch").mockResolvedValue(true);
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(false);
        const container = renderView(buildNote({
            id: "actTasks", title: "Tasks", type: "book", "#viewType": "tasks",
            children: [ { id: "actTask", title: "Task", "#taskState": "doing" } ]
        }));
        await vi.waitFor(() => expect(container.querySelector(".note-book-item-menu")).not.toBeNull());
        container.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();
        const items = (openMenu.mock.calls[0]?.[4] ?? []) as MenuItem<string>[];
        const item = (title: string): MenuCommandItem<string> => {
            const found = items.find((candidate) => "title" in candidate && candidate.title === title);
            if (!found || !("title" in found) || ("kind" in found && found.kind === "header")) {
                throw new Error(`no item ${title}`);
            }
            return found;
        };
        const branchId = froca.getNoteFromCache("actTask")?.getParentBranches()
            .find((branch) => branch.parentNoteId === "actTasks")?.branchId;
        expect(branchId).toBeTruthy();

        // The states of the task, the current one checked, then the item that edits them.
        const states = item("tasks_view.status").items ?? [];
        const checked = states.filter((state) => "checked" in state && state.checked);
        expect(checked).toEqual([ expect.objectContaining({ title: expect.stringContaining(">Doing<") }) ]);
        expect(states.at(-1)).toMatchObject({ title: "tasks_view.edit-task-states" });
        const done = states.find((state) => "title" in state && state.title?.includes(">Done<"));
        await act(async () => { if (done && "handler" in done) done.handler?.(done, new MouseEvent("click") as never); });
        expect(setAttributes).toHaveBeenCalledExactlyOnceWith("actTask", expect.arrayContaining([
            { type: "label", name: "taskState", value: "done" }
        ]));

        // The copy stays in the collection, beside the task, without opening it.
        await act(async () => { item("tasks_view.duplicate").handler?.(item("tasks_view.duplicate"), new MouseEvent("click") as never); });
        expect(post).toHaveBeenCalledWith("notes/actTask/duplicate/actTasks");
        expect(moveAfter).toHaveBeenCalledWith([ "actCopyBranch" ], branchId);

        await act(async () => { item("board_view.archive-note").handler?.(item("board_view.archive-note"), new MouseEvent("click") as never); });
        expect(addLabel).toHaveBeenCalledWith("actTask", "archived");

        await act(async () => { item("tasks_view.delete").handler?.(item("tasks_view.delete"), new MouseEvent("click") as never); });
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ branchId ], false, false);
    });

    it("walks the tasks of every group with the arrows, Home and End, and on to the input bar", async () => {
        const container = await renderKeyboardTasks("walk");
        const rows = container.querySelectorAll<HTMLElement>(".task-item");
        const input = container.querySelector<HTMLInputElement>(".task-input");
        expect([ ...rows ].every((row) => row.tabIndex === 0)).toBe(true);

        rows[0].focus();
        const visited = [ "ArrowUp", "ArrowDown", "End", "ArrowDown" ].map((key) => {
            press(key);
            return document.activeElement === input ? "input" : focusedTask();
        });
        expect(visited).toEqual([ "walkA", "walkB", "walkDone", "input" ]);
        press("ArrowUp");
        expect(focusedTask()).toBe("walkDone");
        press("Home");
        expect(focusedTask()).toBe("walkA");

        // The keys of a control stay its own, except those that walk the list.
        const checkbox = rows[0].querySelector<HTMLInputElement>("input[type=checkbox]");
        checkbox?.focus();
        expect(press("Enter").defaultPrevented).toBe(false);
        expect(press(" ").defaultPrevented).toBe(false);
        press("ArrowDown");
        expect(focusedTask()).toBe("walkB");
        expect(press("ArrowDown", { altKey: true }).defaultPrevented).toBe(false);
        expect(focusedTask()).toBe("walkB");
    });

    it("opens, checks off and moves the focused task by its keys", async () => {
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const moveBefore = vi.spyOn(branches, "moveBeforeBranch").mockResolvedValue(true);
        const moveAfter = vi.spyOn(branches, "moveAfterBranch").mockResolvedValue(true);
        const container = await renderKeyboardTasks("act");
        const rows = container.querySelectorAll<HTMLElement>(".task-item");
        const branchOf = (noteId: string) => froca.getNoteFromCache(noteId)?.getParentBranches()[0]?.branchId;

        rows[1].focus();
        await act(async () => { press("Enter"); });
        expect(container.querySelector(".task-pane-stub")?.textContent).toBe("actB");

        await act(async () => { press(" "); });
        await act(async () => { press(" ", { repeat: true }); });
        expect(setAttributes).toHaveBeenCalledExactlyOnceWith("actB", expect.arrayContaining([
            { type: "label", name: "taskState", value: "done" }
        ]));

        press("ArrowUp", { ctrlKey: true });
        expect(moveBefore).toHaveBeenCalledExactlyOnceWith([ branchOf("actB") ], branchOf("actA"));
        press("ArrowDown", { ctrlKey: true });
        expect(moveAfter).toHaveBeenCalledExactlyOnceWith([ branchOf("actB") ], branchOf("actC"));

        // The ends of a group and the completed tasks have nowhere to go.
        rows[0].focus();
        press("ArrowUp", { ctrlKey: true });
        rows[3].focus();
        press("ArrowUp", { ctrlKey: true });
        expect(moveBefore).toHaveBeenCalledOnce();
    });

    it("renames a task in its row by F2 or its menu, saving on Enter or blur and canceling on Escape", async () => {
        const openMenu = vi.spyOn(link_context_menu, "openContextMenu").mockResolvedValue(undefined);
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const container = await renderKeyboardTasks("ren");
        const row = container.querySelectorAll<HTMLElement>(".task-item")[1];
        const editor = () => {
            const input = row.querySelector<HTMLInputElement>(".task-title-editor");
            if (!input) throw new Error("the title is not being edited");
            return input;
        };
        const type = (value: string) => act(async () => {
            editor().value = value;
            editor().dispatchEvent(new Event("input", { bubbles: true }));
        });
        const startByKey = async () => {
            row.focus();
            await act(async () => { press("F2"); });
        };

        await startByKey();
        expect(document.activeElement).toBe(editor());
        expect(editor().value).toBe("B");
        // The keys of the list and a click in the field stay with the field.
        await act(async () => {
            for (const key of [ "ArrowDown", "Home", " ", "Delete" ]) {
                expect(press(key).defaultPrevented).toBe(false);
            }
            editor().click();
        });
        expect(document.activeElement).toBe(editor());
        expect(container.querySelector(".task-pane-stub")).toBeNull();

        await type("  Renamed ");
        await act(async () => { press("Enter"); });
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/renB/title", { title: "Renamed" });
        await vi.waitFor(() => expect(row.querySelector(".task-title-editor")).toBeNull());
        expect(focusedTask()).toBe("renB");

        put.mockClear();
        await startByKey();
        await type("Dropped");
        await act(async () => { expect(press("Escape").defaultPrevented).toBe(true); });
        expect(focusedTask()).toBe("renB");
        await startByKey();
        await type("   ");
        await act(async () => { press("Enter"); });
        expect(put).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(row.querySelector(".task-title-editor")).toBeNull());

        row.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();
        const items = (openMenu.mock.calls[0]?.[4] ?? []) as MenuCommandItem<string>[];
        const rename = items.find((item) => "title" in item && item.title === "tasks_view.rename");
        await act(async () => { rename?.handler?.(rename, new MouseEvent("click") as never); });
        await type("From the menu");
        await act(async () => { editor().blur(); });
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/renB/title", { title: "From the menu" });
        await vi.waitFor(() => expect(row.querySelector(".task-title-editor")).toBeNull());
    });

    it("deletes the focused task by Delete, moving the focus on only if it was deleted", async () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(false);
        const container = await renderKeyboardTasks("del");
        container.querySelectorAll<HTMLElement>(".task-item")[1].focus();

        await act(async () => { press("Delete"); });
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith(
            [ froca.getNoteFromCache("delB")?.getParentBranches()[0]?.branchId ], false, false);
        expect(focusedTask()).toBe("delB");

        deleteNotes.mockResolvedValue(true);
        await act(async () => { press("Delete"); });
        expect(focusedTask()).toBe("delC");
    });

    it("focuses the next task once the focused one is completed, and the task again once its pane closes", async () => {
        const parent = new Component();
        const container = await renderKeyboardTasks("keep", {}, parent);
        container.querySelectorAll<HTMLElement>(".task-item")[1].focus();

        const task = froca.getNoteFromCache("keepB");
        const state = task?.getOwnedAttribute("label", "taskState");
        if (!state) throw new Error("taskState fixture missing");
        state.value = "done";
        const loadResults = new LoadResults([ {
            entityName: "attributes",
            entityId: state.attributeId,
            entity: { attributeId: state.attributeId, noteId: "keepB", type: "label", name: "taskState" }
        } as never ]);
        loadResults.addAttribute(state.attributeId, "other");
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });
        await vi.waitFor(() => expect(taskOrder(container, "completed")).toContain("keepB"));
        expect(focusedTask()).toBe("keepC");

        await act(async () => { press("Enter"); });
        const pane = container.querySelector<HTMLElement>(".task-pane-stub");
        pane?.focus();
        expect(document.activeElement).toBe(pane);
        await act(async () => { pane?.click(); });
        expect(container.querySelector(".task-pane-stub")).toBeNull();
        expect(focusedTask()).toBe("keepC");
    });

    it("leaves a read-only collection unchanged by its keys", async () => {
        const setAttributes = vi.spyOn(attributes, "setAttributes").mockResolvedValue(undefined);
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(false);
        const moveAfter = vi.spyOn(branches, "moveAfterBranch").mockResolvedValue(true);
        const host = new Component();
        const container = await renderKeyboardTasks("ro", { "#readOnly": "" }, host);
        container.querySelector<HTMLElement>(".task-item")?.focus();

        await act(async () => {
            press(" ");
            press("F2");
            press("Delete");
            press("ArrowDown", { ctrlKey: true });
        });
        expect(setAttributes).not.toHaveBeenCalled();
        expect(deleteNotes).not.toHaveBeenCalled();
        expect(moveAfter).not.toHaveBeenCalled();
        expect(container.querySelector(".task-title-editor")).toBeNull();
        press("ArrowDown");
        expect(focusedTask()).toBe("roB");
        await act(async () => { press("Enter"); });
        expect(container.querySelector(".task-pane-stub")?.textContent).toBe("roB");

        const hintKeys = (component: Component) => collectShortcutHints(component)
            .flatMap((section) => section.hints).flatMap((hint) => "keys" in hint ? hint.keys : []);
        expect(hintKeys(host)).toEqual([ "Up", "Down", "Home", "End", "Enter" ]);
        const editableHost = new Component();
        await renderKeyboardTasks("rw", {}, editableHost);
        expect(hintKeys(editableHost)).toEqual(
            [ "Up", "Down", "Home", "End", "Enter", "Space", "F2", "Ctrl+Up", "Ctrl+Down", "Delete" ]);
    });

    it("duplicates and deletes a saved search's task in its real parent, not in the search", async () => {
        const openMenu = vi.spyOn(link_context_menu, "openContextMenu").mockResolvedValue(undefined);
        const post = vi.spyOn(server, "post").mockResolvedValue({ note: { noteId: "srchCopy" }, branch: { branchId: "srchCopyBranch" } });
        vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
        const moveAfter = vi.spyOn(branches, "moveAfterBranch").mockResolvedValue(true);
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(false);
        buildNote({ id: "srchFolder", title: "Folder", children: [ { id: "srchTask", title: "Found" } ] });
        const search = buildNote({ id: "srchSearch", title: "Search", type: "search", "#viewType": "tasks" });
        const task = froca.getNoteFromCache("srchTask");
        expect(task).toBeTruthy();
        // A search result hangs under the search by a virtual branch, as `froca` builds it.
        const virtualBranchId = "virt-srchSearch-srchTask";
        froca.branches[virtualBranchId] = new FBranch(froca, {
            branchId: virtualBranchId, noteId: "srchTask", parentNoteId: "srchSearch", notePosition: 0, fromSearchNote: true
        });
        search.addChild("srchTask", virtualBranchId, false);
        task?.addParent("srchSearch", virtualBranchId, false);

        const container = renderView(search, undefined, { noteIds: [ "srchTask" ] });
        await vi.waitFor(() => expect(container.querySelector(".note-book-item-menu")).not.toBeNull());
        container.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();
        const items = (openMenu.mock.calls[0]?.[4] ?? []) as MenuCommandItem<string>[];
        const duplicate = items.find((item) => "title" in item && item.title === "tasks_view.duplicate");
        const remove = items.find((item) => "title" in item && item.title === "tasks_view.delete");
        expect(duplicate).toBeTruthy();
        expect(remove).toBeTruthy();

        await act(async () => { duplicate?.handler?.(duplicate, new MouseEvent("click") as never); });
        expect(post).toHaveBeenCalledExactlyOnceWith("notes/srchTask/duplicate/srchFolder");
        expect(moveAfter).toHaveBeenCalledWith([ "srchCopyBranch" ], "srchFolder_srchTask");

        await act(async () => { remove?.handler?.(remove, new MouseEvent("click") as never); });
        expect(deleteNotes).toHaveBeenCalledExactlyOnceWith([ "srchFolder_srchTask" ], false, false);
    });
});

/** Shows three open tasks (A, B, C) sorted by hand and a completed one (Done), their IDs starting with `prefix`. */
async function renderKeyboardTasks(prefix: string, labels: Record<`#${string}`, string> = {}, parent?: Component) {
    const container = renderView(buildNote({
        id: `${prefix}Tasks`, title: "Tasks", type: "book", "#viewType": "tasks", "#tasks:sortBy": "manual", ...labels,
        children: [
            { id: `${prefix}A`, title: "A" },
            { id: `${prefix}B`, title: "B", "#taskState": "doing" },
            { id: `${prefix}C`, title: "C" },
            { id: `${prefix}Done`, title: "Done", "#taskState": "done" }
        ]
    }), parent);
    await vi.waitFor(() => expect(container.querySelectorAll(".task-item .note-book-title")).toHaveLength(4));
    return container;
}

/** Presses `key` on the focused element, and gives the event. */
function press(key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    document.activeElement?.dispatchEvent(event);
    return event;
}

/** The ID of the task whose row has the focus. */
function focusedTask() {
    const row = document.activeElement?.matches(".task-item") ? document.activeElement : null;
    return row?.querySelector(".note-book-title")?.getAttribute("href")?.split("/").pop();
}

describe("findRowToFocus", () => {
    const rows = (groups: Record<string, string[]>) => Object.entries(groups)
        .flatMap(([ groupId, noteIds ]) => noteIds.map((noteId) => ({ task: { noteId } as FNote, groupId })));

    it("follows a task within its group, and otherwise goes to the next task left, or the previous one", () => {
        const before = rows({ today: [ "a", "b" ], undated: [ "c" ] });
        expect(findRowToFocus("a", before, rows({ today: [ "b", "a" ], undated: [ "c" ] }))).toBe(1);
        expect(findRowToFocus("a", before, rows({ today: [ "b" ], undated: [ "c", "a" ] }))).toBe(0);
        expect(findRowToFocus("b", before, rows({ today: [ "a" ], undated: [ "c" ] }))).toBe(1);
        expect(findRowToFocus("c", before, rows({ today: [ "a", "b" ] }))).toBe(1);
        expect(findRowToFocus("a", rows({ today: [ "a" ] }), rows({ undated: [ "a" ] }))).toBe(0);
        expect(findRowToFocus("a", rows({ today: [ "a" ] }), [])).toBe(-1);
    });
});

/** The IDs of the tasks in the group `groupId` of `container`, in the order they are shown. */
function taskOrder(container: HTMLElement, groupId: string) {
    return [ ...container.querySelectorAll(`.task-group-${groupId} .task-item .note-book-title`) ]
        .map((link) => link.getAttribute("href")?.split("/").pop());
}

function renderView(note: FNote, parent = new Component(), overrides: Partial<ViewModeProps<TasksViewConfig>> = {}) {
    return renderInto(
        <ParentComponent.Provider value={parent}>
            <TasksView {...viewProps(note)} {...overrides} />
        </ParentComponent.Provider>
    );
}

/** Opens the ⋮ menu of the _Completed_ heading in `container` and gives its rows. */
function openCompletedMenu(container: HTMLElement) {
    const toggle = container.querySelector<HTMLButtonElement>(".task-group-completed .tn-card-heading-actions .task-group-menu > button");
    if (!toggle) throw new Error("expected the menu of the Completed heading");
    act(() => toggle.click());
    const portal = [ ...document.querySelectorAll<HTMLElement>(".tn-dropdown-portal.task-group-menu") ].at(-1);
    return [ ...(portal?.querySelectorAll<HTMLElement>("li.dropdown-item") ?? []) ];
}

function viewProps(note: FNote) {
    return {
        note,
        notePath: note.noteId,
        noteIds: note.getChildNoteIds(),
        highlightedTokens: null,
        viewConfig: undefined,
        saveConfig: () => {},
        media: "screen",
        onReady: () => {}
    } as ViewModeProps<TasksViewConfig>;
}
