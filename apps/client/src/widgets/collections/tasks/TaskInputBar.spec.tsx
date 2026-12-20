import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    createNote: vi.fn(async () => ({}))
}));

vi.mock("../../../services/note_create", () => ({
    default: { createNote: mocks.createNote }
}));

import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import TaskInputBar from "./TaskInputBar";

describe("TaskInputBar", () => {
    it("adds a task titled by the trimmed text, without opening it, and clears the box", async () => {
        const parent = buildNote({ id: "taskParent", title: "Tasks", type: "book" });
        const container = renderInto(<TaskInputBar parentNote={parent} />);
        const input = container.querySelector<HTMLInputElement>("input.task-input");
        const submit = container.querySelector<HTMLButtonElement>(".task-input-submit");
        expect(input).not.toBeNull();
        expect(submit?.disabled).toBe(true);

        await act(async () => {
            if (!input) return;
            input.value = "  Buy milk  ";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(submit?.disabled).toBe(false);

        await act(async () => {
            container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });

        expect(mocks.createNote).toHaveBeenCalledExactlyOnceWith("taskParent", {
            title: "Buy milk",
            activate: false,
            isProtected: false
        });
        expect(input?.value).toBe("");
        expect(submit?.disabled).toBe(true);
    });

    it("adds nothing for blank text", async () => {
        mocks.createNote.mockClear();
        const parent = buildNote({ title: "Tasks", type: "book" });
        const container = renderInto(<TaskInputBar parentNote={parent} />);
        const input = container.querySelector<HTMLInputElement>("input.task-input");

        await act(async () => {
            if (!input) return;
            input.value = "   ";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
            container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });

        expect(mocks.createNote).not.toHaveBeenCalled();
    });
});
