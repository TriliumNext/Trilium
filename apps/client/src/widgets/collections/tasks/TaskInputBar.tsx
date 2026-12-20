import "./TaskInputBar.css";

import type { TargetedSubmitEvent } from "preact";
import { useRef, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import note_create from "../../../services/note_create";
import ActionButton from "../../react/ActionButton";
import FormTextBox from "../../react/FormTextBox";

/** A floating composer under the task list that adds a task, titled by the typed text, to `parentNote`. */
export default function TaskInputBar({ parentNote }: { parentNote: FNote }) {
    const [ title, setTitle ] = useState("");
    const [ isSaving, setSaving ] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const trimmedTitle = title.trim();

    async function addTask(event?: TargetedSubmitEvent<HTMLFormElement>) {
        event?.preventDefault();
        if (!trimmedTitle || isSaving) return;

        setSaving(true);
        try {
            await note_create.createNote(parentNote.noteId, {
                title: trimmedTitle,
                activate: false,
                isProtected: parentNote.isProtected
            });
            setTitle("");
        } finally {
            setSaving(false);
            inputRef.current?.focus();
        }
    }

    return (
        <form className="task-input-bar" onSubmit={addTask}>
            <FormTextBox
                className="task-input"
                inputRef={inputRef}
                currentValue={title}
                onChange={setTitle}
                placeholder={t("tasks_view.new-task-placeholder")}
                aria-label={t("tasks_view.new-task-placeholder")}
            />
            <ActionButton
                className="task-input-submit"
                icon="bx bx-up-arrow-alt"
                text={t("tasks_view.add-task")}
                onClick={() => addTask()}
                disabled={!trimmedTitle || isSaving}
            />
        </form>
    );
}
