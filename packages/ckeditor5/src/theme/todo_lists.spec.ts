import "ckeditor5/ckeditor5.css";
import "./todo_lists.css";

import { Essentials, List, Paragraph, TodoList } from "ckeditor5";
import { describe, expect, it, onTestFinished } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";

const TODO_LIST = `<ul class="todo-list">
    <li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled"><span class="todo-list__label__description">done</span></label>
        <ul class="todo-list">
            <li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">nested</span></label></li>
        </ul>
    </li>
    <li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">open</span></label></li>
</ul>`;

describe("todo_lists.css", () => {
    it("strikes through checked items in saved content shown outside the editor", () => {
        const container = document.body.appendChild(document.createElement("div"));
        onTestFinished(() => container.remove());
        container.className = "ck-content";
        container.innerHTML = TODO_LIST;

        expectStruckThrough(container, [ true, false, false ]);
    });

    it("strikes through checked items in the editor", async () => {
        const editor = await createTestEditor([ Essentials, Paragraph, List, TodoList ]);
        editor.setData(TODO_LIST);
        const root = editor.editing.view.getDomRoot();
        if (!root) {
            throw new Error("The editor has no editing root.");
        }

        expectStruckThrough(root, [ true, false, false ]);
    });
});

/** Whether each description, in document order, is struck through and dimmed. */
function expectStruckThrough(root: HTMLElement, expected: boolean[]) {
    const descriptions = [ ...root.querySelectorAll(".todo-list__label__description") ];
    expect(descriptions).toHaveLength(expected.length);
    const actual = descriptions.map((description) => getComputedStyle(description));
    expect(actual.map((style) => style.textDecorationLine === "line-through")).toEqual(expected);
    expect(actual.map((style) => style.opacity === "0.6")).toEqual(expected);
}
