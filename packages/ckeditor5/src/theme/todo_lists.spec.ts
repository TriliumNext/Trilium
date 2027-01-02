import "ckeditor5/ckeditor5.css";
import "./todo_lists.css";

import { Essentials, List, Paragraph, TodoList } from "ckeditor5";
import { describe, expect, it, onTestFinished } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";

const TODO_LIST = `<ul class="todo-list">
    <li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled"><span class="todo-list__label__description">done<br>soft break</span></label>
        <p>done continuation</p>
        <ul class="todo-list">
            <li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">nested</span></label><p>nested continuation</p></li>
            <li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled"></label><p>nested checked paragraph</p></li>
        </ul>
        <ol><li><p>ordinary nested paragraph</p><p>ordinary continuation</p></li></ol>
    </li>
    <li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">open</span></label><p>open continuation</p></li>
</ul>`;

const UNCHECKED_TASK = `<ul class="todo-list">
    <li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">open</span></label>
        <p>open continuation</p>
    </li>
</ul>`;

describe("todo_lists.css", () => {
    it("restores existing paragraph styles when a saved task becomes unchecked", async () => {
        const container = document.body.appendChild(document.createElement("div"));
        onTestFinished(() => container.remove());
        container.className = "ck-content";
        container.innerHTML = UNCHECKED_TASK;
        addParagraphStyles();
        const checkbox = queryRequired<HTMLInputElement>(container, "input");

        await expectParagraphStyles(container, "underline", "0.85");
        checkbox.checked = true;
        await expectParagraphStyles(container, "line-through", "0.6");
        checkbox.checked = false;
        await expectParagraphStyles(container, "underline", "0.85");
    });

    it("restores existing paragraph styles when an editor task becomes unchecked", async () => {
        addParagraphStyles();
        const editor = await createTestEditor([ Essentials, Paragraph, List, TodoList ]);
        editor.setData(UNCHECKED_TASK);
        const root = editor.editing.view.getDomRoot();
        if (!root) {
            throw new Error("The editor has no editing root.");
        }

        await expectParagraphStyles(root, "underline", "0.85");
        editor.execute("checkTodoList");
        await expectParagraphStyles(root, "line-through", "0.6");
        editor.execute("checkTodoList");
        await expectParagraphStyles(root, "underline", "0.85");
    });

    it("leaves ordinary nested list paragraph styles untouched", () => {
        const container = document.body.appendChild(document.createElement("div"));
        const style = document.head.appendChild(document.createElement("style"));
        onTestFinished(() => {
            style.remove();
            container.remove();
        });
        container.className = "ck-content";
        container.innerHTML = TODO_LIST;
        style.textContent = ".ck-content ol p { text-decoration: underline; opacity: 0.8; }";

        const paragraph = queryRequired(container, "ol p");
        const actual = getComputedStyle(paragraph);
        expect(actual.textDecorationLine).toBe("underline");
        expect(actual.opacity).toBe("0.8");
    });

    it("strikes through checked items in saved content shown outside the editor", () => {
        const container = document.body.appendChild(document.createElement("div"));
        onTestFinished(() => container.remove());
        container.className = "ck-content";
        container.innerHTML = TODO_LIST;

        expectStruckThrough(container, [ true, true, false, false, true, false, false, false, false ]);
    });

    it("strikes through checked items in the editor", async () => {
        const editor = await createTestEditor([ Essentials, Paragraph, List, TodoList ]);
        editor.setData(TODO_LIST);
        const root = editor.editing.view.getDomRoot();
        if (!root) {
            throw new Error("The editor has no editing root.");
        }

        expectStruckThrough(root, [ true, true, false, false, true, false, false, false, false ]);
    });
});

/** Whether each description and paragraph, in document order, is struck through and dimmed. */
function expectStruckThrough(root: HTMLElement, expected: boolean[]) {
    const descriptions = [ ...root.querySelectorAll(".todo-list__label__description, li > p") ];
    expect(descriptions).toHaveLength(expected.length);
    const actual = descriptions.map((description) => getComputedStyle(description));
    expect(actual.map((style) => style.textDecorationLine === "line-through")).toEqual(expected);
    expect(actual.map((style) => style.opacity === "0.6")).toEqual(expected);
}

/** Stand in for paragraph styling supplied by a user theme. */
function addParagraphStyles() {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = ".ck-content p { text-decoration: underline; opacity: 0.85; }";
    onTestFinished(() => style.remove());
}

/** Query again while the checkbox is reconverted and the opacity transition finishes. */
async function expectParagraphStyles(root: HTMLElement, line: string, opacity: string) {
    await expect.poll(() => {
        const paragraph = queryRequired(root, "li > p");
        const style = getComputedStyle(paragraph);
        return [ style.textDecorationLine, style.opacity ];
    }).toEqual([ line, opacity ]);
}

/** Query an element that the fixture must contain. */
function queryRequired<T extends Element>(root: ParentNode, selector: string): T {
    const element = root.querySelector<T>(selector);
    if (!element) {
        throw new Error(`Expected an element matching "${selector}".`);
    }
    return element;
}
