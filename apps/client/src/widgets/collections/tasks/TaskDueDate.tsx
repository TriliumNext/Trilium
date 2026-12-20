import "./TaskDueDate.css";

import { dayjs } from "@triliumnext/commons/src/lib/dayjs.js";
import { clsx } from "clsx";
import { useRef, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import { t } from "../../../services/i18n";
import { isMobile, NARROW_LAYOUT } from "../../../services/utils";
import { formatDayName, formatShortDate, formatTimeText, formatWeekdayName } from "../../../utils/formatters";
import { BadgeWithDropdown } from "../../react/Badge";
import DatePicker from "../../react/DatePicker";
import type { DropdownHandle } from "../../react/Dropdown";
import { useMediaQuery } from "../../react/hooks/dom";
import { useNoteLabel } from "../../react/hooks/note";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;

/** The due date of `task` as a chip that opens a date picker, or nothing while it has none. */
export default function TaskDueDate({ task, isDone, isReadOnly }: { task: FNote; isDone: boolean; isReadOnly: boolean }) {
    const [ dueDate ] = useNoteLabel(task, "dueDate");
    const [ dueTime ] = useNoteLabel(task, "dueTime");
    const dropdownRef = useRef<DropdownHandle>(null);

    if (!dueDate) return null;

    const time = dueTime && TIME_PATTERN.test(dueTime) ? dueTime : undefined;
    const now = dayjs();
    const isValid = DATE_PATTERN.test(dueDate);
    const isLate = !isDone && isValid && isOverdue(dueDate, time, now.format("YYYY-MM-DDTHH:mm"));

    return (
        <span className={clsx("task-due-date", { overdue: isLate, done: isDone })}>
            <BadgeWithDropdown
                panel
                outline
                className="task-due-date-badge"
                icon="bx bx-calendar"
                text={isValid ? formatDueDate(dueDate, time, now.format("YYYY-MM-DD")) : dueDate}
                tooltip={isValid ? t("tasks_view.due-tooltip", { date: formatDayName(dueDate) }) : undefined}
                dropdownProps={{ dropdownRef, disabled: isReadOnly }}
            >
                <DueDatePicker
                    task={task}
                    date={isValid ? dueDate : undefined}
                    time={time}
                    onClose={() => dropdownRef.current?.hide()}
                />
            </BadgeWithDropdown>
        </span>
    );
}

/** A {@link DatePicker} with an optional time, whose picks are written once _Done_ is pressed. */
function DueDatePicker({ task, date, time, onClose }: {
    task: FNote; date: string | undefined; time: string | undefined; onClose(): void;
}) {
    const [ draft, setDraft ] = useState({ date, time });
    const isNarrow = useMediaQuery(NARROW_LAYOUT);

    return (
        <DatePicker
            value={draft.date}
            onChange={(picked) => setDraft((current) => ({ ...current, date: picked }))}
            hasTime
            isTimeRequired={false}
            time={draft.time}
            onTimeChange={(picked) => setDraft((current) => ({ ...current, time: picked }))}
            isTimeSeparate={isMobile() && isNarrow}
            onDone={() => {
                if (draft.date) void setTaskDueDate(task, draft.date, draft.time);
                onClose();
            }}
            onClear={() => {
                void setTaskDueDate(task, undefined, undefined);
                onClose();
            }}
            onCancel={onClose}
            enableScrollWheel
        />
    );
}

/** Writes `#dueDate` and `#dueTime` on `task`, removing each that is not given. */
export async function setTaskDueDate(task: FNote, date: string | undefined, time: string | undefined) {
    if (date) {
        await attributes.setLabel(task.noteId, "dueDate", date);
    } else {
        await attributes.removeOwnedLabelByName(task, "dueDate");
    }

    if (date && time) {
        await attributes.setLabel(task.noteId, "dueTime", time);
    } else {
        await attributes.removeOwnedLabelByName(task, "dueTime");
    }
}

/**
 * The due date as a task row shows it: Today, Tomorrow or Yesterday, the weekday for the rest of
 * the coming week, and otherwise the month and day, with the year outside the current one. A time
 * follows the day.
 *
 * @param dueDate the due date, `YYYY-MM-DD`.
 * @param dueTime the due time, `HH:mm`.
 * @param today the current day on the user's clock, `YYYY-MM-DD`.
 */
export function formatDueDate(dueDate: string, dueTime: string | undefined, today: string) {
    const days = dayjs(dueDate).diff(dayjs(today), "day");
    let day: string;
    if (days === 0) {
        day = t("tasks_view.due-today");
    } else if (days === 1) {
        day = t("tasks_view.due-tomorrow");
    } else if (days === -1) {
        day = t("tasks_view.due-yesterday");
    } else if (days > 1 && days < 7) {
        day = formatWeekdayName(dueDate);
    } else {
        day = formatShortDate(dueDate, dueDate.slice(0, 4) !== today.slice(0, 4));
    }

    return dueTime ? t("tasks_view.due-with-time", { date: day, time: formatTimeText(dueTime) }) : day;
}

/**
 * Whether a task due at `dueDate` (and `dueTime`) is past due at `now`. A task without a time is
 * due until the end of its day.
 *
 * @param now the current time on the user's clock, `YYYY-MM-DDTHH:mm`.
 */
export function isOverdue(dueDate: string, dueTime: string | undefined, now: string) {
    return dueTime ? `${dueDate}T${dueTime}` < now : dueDate < now.slice(0, 10);
}
