import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../note_bars/CollectionProperties", () => ({ default: () => null }));

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import link_context_menu from "../../../menus/link_context_menu";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import type { ViewModeProps } from "../interface";
import TasksView from "./index";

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

        await vi.waitFor(() => expect(container.querySelectorAll(".task-item")).toHaveLength(2));
        const items = [ ...container.querySelectorAll<HTMLElement>(".task-item") ].map((item) => ({
            title: item.querySelector(".note-book-title")?.textContent,
            hasIcon: !!item.querySelector(".note-icon"),
            hasMenu: !!item.querySelector(".note-book-item-menu")
        }));
        expect(items).toEqual([
            { title: "Buy milk", hasIcon: true, hasMenu: true },
            { title: "Call the plumber", hasIcon: false, hasMenu: true }
        ]);
        expect(container.querySelector(".task-item .bx-cart")).not.toBeNull();
        expect(container.querySelector(".no-items")).toBeNull();
        expect(container.querySelector(".task-input-bar")).not.toBeNull();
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
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(false);
        const collection = buildNote({
            title: "Tasks",
            type: "book",
            "#viewType": "tasks",
            children: [
                { id: "taskOpen", title: "Open task" },
                { id: "taskDone", title: "Done task", "#taskState": "done", "#taskCompletedDate": "2026-12-20T18:00", "#dueDate": "2026-12-19", "#priority": "high" }
            ]
        });
        const container = renderView(collection);

        await vi.waitFor(() => expect(container.querySelectorAll(".task-item .attribute-badge")).toHaveLength(1));
        const rows = [ ...container.querySelectorAll<HTMLElement>(".task-item") ];
        const boxes = rows.map((row) => row.querySelector<HTMLInputElement>("input[type=checkbox]"));
        expect(rows.map((row) => row.classList.contains("done"))).toEqual([ false, true ]);
        expect(boxes.map((box) => box?.checked)).toEqual([ false, true ]);
        expect(boxes.map((box) => box?.disabled)).toEqual([ false, false ]);
        expect(rows[1].querySelector(".attribute-badge-name")?.textContent).toBe("priority");

        await act(async () => boxes[0]?.click());
        expect(setLabel.mock.calls).toEqual([
            [ "taskOpen", "taskState", "done" ],
            [ "taskOpen", "taskCompletedDate", "2026-12-21T09:30" ]
        ]);

        await act(async () => boxes[1]?.click());
        const doneTask = froca.getNoteFromCache("taskDone");
        expect(removeLabel.mock.calls).toEqual([
            [ doneTask, "taskState" ],
            [ doneTask, "taskCompletedDate" ]
        ]);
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

    it("adds the due date to a task's menu, except in a read-only collection", async () => {
        const openMenu = vi.spyOn(link_context_menu, "openContextMenu").mockResolvedValue(undefined);
        const editable = renderView(buildNote({
            id: "menuTasks", title: "Tasks", type: "book", "#viewType": "tasks", children: [ { id: "menuTask", title: "Task" } ]
        }));
        const locked = renderView(buildNote({
            title: "Locked", type: "book", "#viewType": "tasks", "#readOnly": "", children: [ { title: "Frozen" } ]
        }));
        await vi.waitFor(() => expect(editable.querySelector(".note-book-item-menu")).not.toBeNull());
        await vi.waitFor(() => expect(locked.querySelector(".note-book-item-menu")).not.toBeNull());

        editable.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();
        locked.querySelector<HTMLButtonElement>(".note-book-item-menu")?.click();

        expect(openMenu).toHaveBeenCalledTimes(2);
        const [ editableCall, lockedCall ] = openMenu.mock.calls;
        expect(editableCall[0]).toBe("menuTasks/menuTask");
        expect(editableCall[4]).toEqual([
            { kind: "separator" },
            expect.objectContaining({ uiIcon: "bx bx-calendar", submenuClassName: "tn-picker-submenu" })
        ]);
        expect(lockedCall[4]).toEqual([]);
    });
});

function renderView(note: FNote) {
    return renderInto(
        <ParentComponent.Provider value={new Component()}>
            <TasksView {...viewProps(note)} />
        </ParentComponent.Provider>
    );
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
    } as ViewModeProps<object>;
}
