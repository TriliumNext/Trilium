import "./TaskInputBar.css";

import type { TargetedSubmitEvent } from "preact";
import { useRef, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import note_create from "../../../services/note_create";
import { keyboardBarRef } from "../../mobile_widgets/virtual_keyboard";
import { ComposerSubmitButton } from "../../react/Composer";
import FormTextBox from "../../react/FormTextBox";
import { type DueDate, DueDateButton } from "./TaskDueDate";
import { PriorityButton, priorityAttributes, type TaskPriority } from "./TaskPriority";
import { ReminderButton, reminderAttributes } from "./TaskReminder";

/** A floating composer under the task list that adds a task, titled by the typed text, to `parentNote`. */
export default function TaskInputBar({ parentNote }: { parentNote: FNote }) {
    const [ title, setTitleState ] = useState("");
    // Mirrors `title` at once, so a failed save sees typing that has not rendered yet.
    const titleRef = useRef("");
    const [ dueDate, setDueDate ] = useState<DueDate>({});
    const [ priority, setPriority ] = useState<TaskPriority>();
    const [ reminder, setReminder ] = useState<DueDate>({});
    const [ isSaving, setSaving ] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const trimmedTitle = title.trim();

    function setTitle(value: string) {
        titleRef.current = value;
        setTitleState(value);
    }

    async function addTask(event?: TargetedSubmitEvent<HTMLFormElement>) {
        event?.preventDefault();
        if (!trimmedTitle || isSaving) return;

        // The draft clears before the save so that typing the next task meanwhile is kept.
        const submittedTitle = title;
        const submittedDueDate = dueDate;
        const submittedPriority = priority;
        const submittedReminder = reminder;
        setTitle("");
        setDueDate({});
        setPriority(undefined);
        setReminder({});
        setSaving(true);
        try {
            await note_create.createNote(parentNote.noteId, {
                title: trimmedTitle,
                activate: false,
                isProtected: parentNote.isProtected,
                attributes: [
                    ...dueDateAttributes(submittedDueDate),
                    ...priorityAttributes(submittedPriority),
                    ...reminderAttributes(submittedReminder)
                ]
            });
        } catch {
            // `server.post()` has already shown the error; the draft comes back unless replaced.
            if (!titleRef.current) {
                setTitle(submittedTitle);
                setDueDate(submittedDueDate);
                setPriority(submittedPriority);
                setReminder(submittedReminder);
            }
        } finally {
            setSaving(false);
            inputRef.current?.focus();
        }
    }

    return (
        <form ref={keyboardBarRef} className="task-input-bar composer-card" onSubmit={addTask}>
            <FormTextBox
                className="task-input"
                inputRef={inputRef}
                currentValue={title}
                onChange={setTitle}
                placeholder={t("tasks_view.new-task-placeholder")}
                aria-label={t("tasks_view.new-task-placeholder")}
            />
            <DueDateButton value={dueDate} onChange={setDueDate} />
            <PriorityButton value={priority} onChange={setPriority} />
            <ReminderButton value={reminder} onChange={setReminder} />
            <ComposerSubmitButton
                text={t("tasks_view.add-task")}
                onClick={() => addTask()}
                disabled={!trimmedTitle || isSaving}
            />
        </form>
    );
}

/** The labels that give a new task `dueDate`. */
function dueDateAttributes({ date, time }: DueDate) {
    if (!date) return [];
    return [
        { type: "label" as const, name: "dueDate", value: date },
        ...(time ? [ { type: "label" as const, name: "dueTime", value: time } ] : [])
    ];
}
