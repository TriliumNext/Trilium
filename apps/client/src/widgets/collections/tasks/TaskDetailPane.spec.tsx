import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

// i18next is not initialised here, so t() echoes the key.
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// The states come from notes under `_taskStates`, which the fixtures lack: the defaults stand in.
vi.mock("../../../services/task_states", async () => {
    const { DEFAULT_TASK_STATES } = await import("@triliumnext/commons/src/lib/task_states.js");
    return { getTaskStateDefinitions: async () => DEFAULT_TASK_STATES, openCustomTaskStateConfig: vi.fn() };
});

/** The note's editor, which drags the whole app in: a stand-in that listens as a real one does. */
const editorAskedToSave = vi.fn();
vi.mock("../../NoteDetail", async () => {
    const { useNoteContext } = await import("../../react/hooks/note_context");
    const { useTriliumEvent } = await import("../../react/hooks/events");
    return {
        default: () => {
            const { note, ntxId } = useNoteContext();
            useTriliumEvent("beforeNoteContextRemove", editorAskedToSave);
            return <div className="note-detail-stub" data-ntx-id={ntxId ?? ""}>{note?.title}</div>;
        }
    };
});

import { DEFAULT_TASK_STATES } from "@triliumnext/commons/src/lib/task_states.js";
import { render } from "preact";

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { NoteContextContext, ParentComponent } from "../../react/react_utils";
import TaskDetailPane from "./TaskDetailPane";

describe("TaskDetailPane", () => {
    beforeEach(() => {
        // `tabManager` is only built when the app starts; the pane registers its note context there.
        (appContext as unknown as { tabManager: unknown }).tabManager = {
            getActiveContext: () => undefined,
            registerDetachedContext: () => undefined,
            unregisterDetachedContext: () => undefined
        };
        editorAskedToSave.mockClear();
    });

    it("shows the task's content in a context of its own, and saves it when the close button closes it", async () => {
        const { task } = buildTasks();
        const onSelect = vi.fn();
        const container = renderPane(task, onSelect);

        const editor = await waitForTask(container);
        expect(editor?.getAttribute("data-ntx-id")).toMatch(/^_tasks_/);
        expect(container.querySelector(".tn-embedded-note-actions")).not.toBeNull();
        expect(container.querySelector(".task-detail-pane-body .task-due-date-row input")).not.toBeNull();
        expect(container.querySelector(".tn-embedded-note-actions .tn-embedded-note-color button.bx-palette")
            ?.getAttribute("aria-label")).toBe("tasks_view.task-color");
        const locked = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <TaskDetailPane taskStates={DEFAULT_TASK_STATES} task={task} taskIds={[]} isReadOnly onSelect={() => {}} />
            </ParentComponent.Provider>
        );
        await waitForTask(locked);
        expect(locked.querySelector(".tn-embedded-note-color")).toBeNull();
        expect(container.querySelector(".task-detail-pane")?.classList.contains("tn-embedded-note-panel-docked"))
            .toBe(true);

        await act(async () => container.querySelector<HTMLElement>(".tn-overlay-panel-close")?.click());
        expect(onSelect).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(editorAskedToSave).toHaveBeenCalledWith({ ntxIds: [ expect.stringMatching(/^_tasks_/) ] });
    });

    it("closes on Escape, unless a control inside or an IME composition took it", async () => {
        const { task } = buildTasks();
        const onSelect = vi.fn();
        const container = renderPane(task, onSelect);
        await waitForTask(container);

        const taken = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
        taken.preventDefault();
        await act(async () => { window.dispatchEvent(taken); });
        expect(onSelect).not.toHaveBeenCalled();

        const composing = new KeyboardEvent("keydown", { key: "Escape", isComposing: true });
        expect(composing.isComposing).toBe(true);
        await act(async () => { window.dispatchEvent(composing); });
        expect(onSelect).not.toHaveBeenCalled();

        // Safari ends the composition before the keydown, which then carries only `keyCode` 229.
        const afterComposition = new KeyboardEvent("keydown", { key: "Escape" });
        Object.defineProperty(afterComposition, "keyCode", { value: 229 });
        await act(async () => { window.dispatchEvent(afterComposition); });
        expect(onSelect).not.toHaveBeenCalled();

        await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
        expect(onSelect).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it("closes on an Escape pressed inside it, but not in a dialog or a popup over it", async () => {
        const { task } = buildTasks();
        const onSelect = vi.fn();
        const container = renderPane(task, onSelect);
        const editor = await waitForTask(container);
        if (!editor) throw new Error("expected the pane's editor");

        // One dialog on the body, and one rendered inside the pane by a control of it.
        for (const host of [ document.body, editor ]) {
            const dialog = document.createElement("div");
            dialog.className = "modal";
            const field = dialog.appendChild(document.createElement("input"));
            host.appendChild(dialog);
            await pressEscape(field);
            expect(onSelect).not.toHaveBeenCalled();
            dialog.remove();
        }

        await pressEscape(editor);
        expect(onSelect).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it("answers an Escape only in its own split, or outside the splits while its split is active", async () => {
        const { task } = buildTasks();
        const splits = [ true, false ].map((isActive) => {
            const onSelect = vi.fn();
            const container = renderInto(paneVNode(task, onSelect, isActive));
            container.classList.add("note-split");
            return { container, onSelect };
        });
        const [ active, inactive ] = splits;
        for (const { container } of splits) await waitForTask(container);

        await pressEscape(document.body);
        expect(active.onSelect).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(inactive.onSelect).not.toHaveBeenCalled();

        // The keyboard can move the focus to a split without activating it.
        active.onSelect.mockClear();
        await pressEscape(inactive.container);
        expect(inactive.onSelect).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(active.onSelect).not.toHaveBeenCalled();
    });

    it("selects a task of the list that a link inside points to, and leaves other links alone", async () => {
        const { task } = buildTasks();
        const onSelect = vi.fn();
        const container = renderPane(task, onSelect);
        await waitForTask(container);
        // Stands in for the app's link handler: records whether the click reached it untaken, and
        // keeps happy-dom from navigating to the hash.
        let reachedApp = false;
        const appHandler = (e: Event) => {
            reachedApp = !e.defaultPrevented;
            e.preventDefault();
        };
        document.addEventListener("click", appHandler);
        const clickLink = (noteId: string) => {
            reachedApp = false;
            const anchor = document.createElement("a");
            anchor.setAttribute("href", `#root/paneTasks/${noteId}`);
            container.querySelector(".task-detail-pane-body")?.appendChild(anchor);
            anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            return reachedApp;
        };

        expect(clickLink("paneOther")).toBe(false);
        expect(onSelect).toHaveBeenCalledExactlyOnceWith("paneOther");

        onSelect.mockClear();
        expect(clickLink("paneStray")).toBe(true);
        expect(onSelect).not.toHaveBeenCalled();
        document.removeEventListener("click", appHandler);
    });

    it("grows into a card over the list and back, and opens docked after a close", async () => {
        const { task } = buildTasks();
        const container = renderPane(task, () => {});
        await waitForTask(container);
        const pane = () => container.querySelector(".task-detail-pane");
        const maximize = () => container.querySelector<HTMLElement>(".tn-embedded-note-maximize");

        expect(maximize()?.classList.contains("bx-expand-alt")).toBe(true);
        await act(async () => maximize()?.click());
        expect(pane()?.classList.contains("maximized")).toBe(true);
        expect(maximize()?.classList.contains("bx-collapse-alt")).toBe(true);
        expect(container.querySelector(".task-detail-pane-body")?.classList.contains("tn-embedded-note-pane-wide"))
            .toBe(true);

        expect(document.body.classList.contains("backdrop-open")).toBe(true);
        const backdrop = container.querySelector<HTMLElement>(".task-detail-backdrop");
        expect(backdrop).not.toBeNull();

        await act(async () => backdrop?.click());
        expect(pane()?.classList.contains("maximized")).toBe(false);
        expect(container.querySelector(".task-detail-backdrop")).toBeNull();
        expect(document.body.classList.contains("backdrop-open")).toBe(false);

        await act(async () => maximize()?.click());
        await act(async () => maximize()?.click());
        expect(pane()?.classList.contains("maximized")).toBe(false);

        await act(async () => maximize()?.click());
        act(() => render(paneVNode(undefined, () => {}), container));
        act(() => render(paneVNode(task, () => {}), container));
        await waitForTask(container);
        expect(pane()?.classList.contains("maximized")).toBe(false);
    });

    it("shows when the task was completed under its status, only while it is completed", async () => {
        const { task } = buildTasks();
        const open = renderPane(task, () => {});
        await waitForTask(open);
        expect(open.querySelector(".task-completed-date-row")).toBeNull();

        const done = buildNote({ title: "Done", "#taskState": "done", "#taskCompletedDate": "2026-12-20T18:05" });
        const container = renderPane(done, () => {});
        await vi.waitFor(() => expect(container.querySelector(".task-completed-date-row")).not.toBeNull());
        expect(container.querySelector(".task-state-row + .task-completed-date-row")).not.toBeNull();
    });

    it("shows the notification of a task with a due date under the date, locked with the list",
        async () => {
            const due = buildNote({ title: "Due", "#dueDate": "2026-12-28", "#due": "" });
            const container = renderPane(due, () => {});
            const row = ".task-due-date-row + .calendar-event-reminder-row";
            await vi.waitFor(() => expect(container.querySelector(row)).not.toBeNull());
            expect(container.querySelector(`${row} + .task-recurrence-row`)).not.toBeNull();
            const toggle = container.querySelector<HTMLInputElement>(`${row} input.switch-toggle`);
            expect([ toggle?.checked, toggle?.disabled ]).toEqual([ true, false ]);

            const locked = renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <TaskDetailPane
                        taskStates={DEFAULT_TASK_STATES} task={due} taskIds={[]} isReadOnly
                        onSelect={() => {}}
                    />
                </ParentComponent.Provider>
            );
            await vi.waitFor(() => expect(locked.querySelector<HTMLInputElement>(
                `${row} input.switch-toggle`)?.disabled).toBe(true));
        });

    it("opens on the body on mobile, above the backdrop that Bootstrap puts there", async () => {
        const device = window.glob.device;
        window.glob.device = "mobile";
        try {
            const container = renderPane(buildTasks().task, vi.fn());
            await vi.waitFor(() => expect(document.querySelector(".task-detail-sheet .note-detail-stub"))
                .not.toBeNull());
            expect(document.querySelector(".task-detail-sheet")?.parentElement).toBe(document.body);
            act(() => render(null, container));
        } finally {
            window.glob.device = device;
        }
    });

    it("shows nothing without a task", () => {
        const container = renderPane(undefined, () => {});
        expect(container.querySelector(".task-detail-pane")).toBeNull();
    });
});

function buildTasks() {
    buildNote({
        id: "root",
        title: "root",
        children: [ {
            id: "paneTasks",
            title: "Tasks",
            type: "book",
            children: [
                { id: "paneTask", title: "Buy milk" },
                { id: "paneOther", title: "Call the plumber" },
                { id: "paneStray", title: "Elsewhere" }
            ]
        } ]
    });
    const task = froca.getNoteFromCache("paneTask");
    if (!task) throw new Error("task fixture missing");
    return { task };
}

/** Waits for the pane's editor to show the task, by when the pane's effects have run. */
function waitForTask(container: HTMLElement) {
    return vi.waitFor(() => {
        const editor = container.querySelector(".task-detail-pane .note-detail-stub");
        expect(editor?.textContent).toBe("Buy milk");
        return editor;
    });
}

/** Presses Escape on `target`, from where it bubbles as a real key press does. */
function pressEscape(target: Element) {
    return act(async () => {
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
}

function renderPane(task: FNote | undefined, onSelect: (noteId: string | undefined) => void) {
    return renderInto(paneVNode(task, onSelect));
}

const paneParent = new Component();

function paneVNode(task: FNote | undefined, onSelect: (noteId: string | undefined) => void, isActive = true) {
    const hostContext = { isActive: () => isActive } as NoteContext;
    return (
        <ParentComponent.Provider value={paneParent}>
            <NoteContextContext.Provider value={hostContext}>
                <TaskDetailPane taskStates={DEFAULT_TASK_STATES} task={task} taskIds={[ "paneTask", "paneOther" ]} isReadOnly={false} onSelect={onSelect} />
            </NoteContextContext.Provider>
        </ParentComponent.Provider>
    );
}
