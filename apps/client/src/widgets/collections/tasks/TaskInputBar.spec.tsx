import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    createNote: vi.fn(async () => ({}))
}));

vi.mock("../../../services/note_create", () => ({
    default: { createNote: mocks.createNote }
}));

// Stands in for the date picker: a click picks a due date.
vi.mock("./TaskDueDate", () => ({
    DueDateButton: ({ value, onChange }: { value: { date?: string }; onChange(value: object): void }) => (
        <button type="button" className="stub-due-date" onClick={() => onChange({ date: "2026-12-28", time: "14:00" })}>
            {value.date ?? "none"}
        </button>
    )
}));

// Stands in for the reminder picker: a click picks a reminder.
vi.mock("./TaskReminder", async (importOriginal) => ({
    ...await importOriginal<typeof import("./TaskReminder")>(),
    ReminderButton: ({ value, onChange }: { value: { date?: string }; onChange(value: object): void }) => (
        <button type="button" className="stub-reminder" onClick={() => onChange({ date: "2026-12-27", time: "09:15" })}>
            {value.date ?? "none"}
        </button>
    )
}));

// Stands in for the list of priorities: a click picks the high one.
vi.mock("./TaskPriority", async (importOriginal) => ({
    ...await importOriginal<typeof import("./TaskPriority")>(),
    PriorityButton: ({ value, onChange }: { value?: string; onChange(value: string): void }) => (
        <button type="button" className="stub-priority" onClick={() => onChange("high")}>{value ?? "none"}</button>
    )
}));

import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { useFocusedKeyboardBar } from "../../mobile_widgets/virtual_keyboard";
import TaskInputBar from "./TaskInputBar";

describe("TaskInputBar", () => {
    it("tells the button that hides the keyboard to stay above it while it holds the focus", () => {
        let focusedBar: HTMLElement | null = null;
        function Probe() {
            focusedBar = useFocusedKeyboardBar();
            return null;
        }
        const parent = buildNote({ title: "Tasks", type: "book" });
        let container: HTMLElement | undefined;
        act(() => { container = renderInto(<><TaskInputBar parentNote={parent} /><Probe /></>); });
        expect(focusedBar).toBeNull();

        const input = container?.querySelector<HTMLInputElement>("input.task-input");
        expect(input).toBeTruthy();
        act(() => input?.focus());
        expect(focusedBar).toBe(container?.querySelector(".task-input-bar"));
        act(() => input?.blur());
        expect(focusedBar).toBeNull();
    });

    it("adds a task titled by the trimmed text, without opening it, and clears the box", async () => {
        const parent = buildNote({ id: "taskParent", title: "Tasks", type: "book" });
        const container = renderInto(<TaskInputBar parentNote={parent} />);
        const input = container.querySelector<HTMLInputElement>("input.task-input");
        const submit = container.querySelector<HTMLButtonElement>(".composer-submit");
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
            isProtected: false,
            attributes: []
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

    it("gives the new task the picked due date, priority and reminder, then forgets them", async () => {
        mocks.createNote.mockClear();
        const parent = buildNote({ id: "dueParent", title: "Tasks", type: "book" });
        const container = renderInto(<TaskInputBar parentNote={parent} />);
        const input = container.querySelector<HTMLInputElement>("input.task-input");
        const dueDate = container.querySelector<HTMLButtonElement>(".stub-due-date");
        const priority = container.querySelector<HTMLButtonElement>(".stub-priority");
        const reminder = container.querySelector<HTMLButtonElement>(".stub-reminder");

        await act(async () => {
            dueDate?.click();
            priority?.click();
            reminder?.click();
            if (!input) return;
            input.value = "Dentist";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(dueDate?.textContent).toBe("2026-12-28");
        expect(priority?.textContent).toBe("high");
        expect(reminder?.textContent).toBe("2026-12-27");

        await act(async () => {
            container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });

        expect(mocks.createNote).toHaveBeenCalledExactlyOnceWith("dueParent", expect.objectContaining({
            title: "Dentist",
            attributes: [
                { type: "label", name: "dueDate", value: "2026-12-28" },
                { type: "label", name: "dueTime", value: "14:00" },
                { type: "label", name: "taskPriority", value: "high" },
                { type: "label", name: "reminder", value: "2026-12-27 09:15" }
            ]
        }));
        expect(dueDate?.textContent).toBe("none");
        expect(priority?.textContent).toBe("none");
        expect(reminder?.textContent).toBe("none");
    });

    it("keeps what is typed while the previous task saves, and gives a failed draft back", async () => {
        const parent = buildNote({ title: "Tasks", type: "book" });
        const container = renderInto(<TaskInputBar parentNote={parent} />);
        const input = container.querySelector<HTMLInputElement>("input.task-input");
        const dueDate = container.querySelector<HTMLButtonElement>(".stub-due-date");
        const type = (text: string) => act(async () => {
            if (!input) return;
            input.value = text;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const submit = () => act(async () => {
            container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        expect(input).not.toBeNull();
        expect(dueDate).not.toBeNull();

        let finishSave = () => {};
        mocks.createNote.mockImplementationOnce(() => new Promise((resolve) => {
            finishSave = () => resolve({});
        }));
        await type("First");
        await submit();
        expect(input?.value).toBe("");
        await type("Second");
        await act(async () => dueDate?.click());
        await act(async () => finishSave());
        expect(input?.value).toBe("Second");
        expect(dueDate?.textContent).toBe("2026-12-28");

        const priority = container.querySelector<HTMLButtonElement>(".stub-priority");
        await type("");
        await act(async () => dueDate?.click());
        await act(async () => priority?.click());
        mocks.createNote.mockRejectedValueOnce(new Error("offline"));
        await type("Lost");
        await submit();
        expect(input?.value).toBe("Lost");
        expect(priority?.textContent).toBe("high");
        expect(dueDate?.textContent).toBe("2026-12-28");
    });
});
