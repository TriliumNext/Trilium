import "./TaskTitleEditor.css";

import { useLayoutEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import server from "../../../services/server";
import { isIMEComposing } from "../../../services/shortcuts";
import ws from "../../../services/ws";
import FormTextBox from "../../react/FormTextBox";
import { TASK_ROW } from "./keyboard";

/**
 * The field that replaces the title of `task` in its row while the task is renamed. Enter or leaving
 * the field saves the title, Escape or an empty title keeps the old one.
 */
export default function TaskTitleEditor({ task, onClose }: { task: FNote; onClose(): void }) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [ title, setTitle ] = useState(task.title);
    // Moving the focus to the row blurs the field, which must not save a second time.
    const isFinished = useRef(false);

    useLayoutEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
    }, []);

    const finish = async (newTitle: string) => {
        if (isFinished.current) return;
        isFinished.current = true;
        try {
            await renameTask(task, newTitle);
        } finally {
            onClose();
        }
    };

    return (
        <FormTextBox
            inputRef={inputRef}
            className="task-title-editor"
            aria-label={t("tasks_view.rename")}
            currentValue={title}
            onChange={setTitle}
            onBlur={(newTitle) => void finish(newTitle)}
            onContextMenu={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
                if (isIMEComposing(e) || (e.key !== "Enter" && e.key !== "Escape")) return;
                e.preventDefault();
                e.stopPropagation();
                void finish(e.key === "Enter" ? e.currentTarget.value : task.title);
                e.currentTarget.closest<HTMLElement>(TASK_ROW)?.focus();
            }}
        />
    );
}

/** Saves `newTitle`, unless it is empty or unchanged, and waits until `froca` has it. */
async function renameTask(task: FNote, newTitle: string) {
    const title = newTitle.trim();
    if (!title || title === task.title) return;
    await server.put(`notes/${task.noteId}/title`, { title });
    await ws.waitForMaxKnownEntityChangeId();
}
