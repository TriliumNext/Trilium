import { describe, expect, it, vi } from "vitest";

vi.mock("../../note_bars/CollectionProperties", () => ({ default: () => null }));

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import type { ViewModeProps } from "../interface";
import TasksView from "./index";

describe("TasksView", () => {
    it("shows each direct child as a task, with its icon, title and menu", async () => {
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
            { title: "Call the plumber", hasIcon: true, hasMenu: true }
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

    it("offers no input bar in a read-only collection", async () => {
        const collection = buildNote({ title: "Locked", type: "book", "#viewType": "tasks", "#readOnly": "" });
        const container = renderView(collection);

        await vi.waitFor(() => expect(container.querySelector(".no-items")).not.toBeNull());
        expect(container.querySelector(".task-input-bar")).toBeNull();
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
