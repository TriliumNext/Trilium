import "./reminder_list.css";

import type { ReminderNoteAnswer } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    checkEventDates,
    type EventTimes
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    getDateParts,
    MINUTES_PER_DAY,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import clsx from "clsx";

import { t } from "../../../services/i18n";
import options from "../../../services/options";
import { formatDateTime } from "../../../utils/formatters";
import { describeRecurrence } from "../../collections/calendar/RecurrenceFields";
import ActionButton from "../../react/ActionButton";
import AlarmClockIcon from "../../react/AlarmClockIcon";
import { Badge } from "../../react/Badge";
import { Card, CardSection, ItemCreationRow } from "../../react/Card";
import Icon from "../../react/Icon";
import {
    findItemAnswer,
    isDraftOff,
    type ItemAnswer,
    readOccurrenceFacts,
    type ReminderFormDraft,
    type ReminderItem,
    toEventDates
} from "./reminder_items";

interface ReminderListProps {
    items: ReminderItem[];
    answers: ReminderNoteAnswer[];
    /** The wall clock of the reminder zone, as a local time in minutes. */
    now: number;
    isBusy: boolean;
    onAdd(): void;
    onEdit(item: ReminderItem): void;
    onDelete(item: ReminderItem): void;
}

/** The reminders of a note, one card section each, then the item creation row. */
export default function ReminderList({
    items, answers, now, isBusy, onAdd, onEdit, onDelete
}: ReminderListProps) {
    return (
        <Card className="reminder-list">
            {items.map((item) => (
                <ReminderRow
                    key={item.id}
                    item={item}
                    answer={findItemAnswer(item, answers)}
                    now={now}
                    isBusy={isBusy}
                    onEdit={() => onEdit(item)}
                    onDelete={() => onDelete(item)}
                />
            ))}
            <ItemCreationRow buttons={[ {
                name: "add-reminder",
                label: items.length > 0
                    ? t("reminder_dialog.add_another")
                    : t("reminder_dialog.add"),
                icon: "bx bx-plus",
                disabled: isBusy,
                onClick: onAdd
            } ]} />
        </Card>
    );
}

interface ReminderRowProps {
    item: ReminderItem;
    answer: ItemAnswer | null;
    now: number;
    isBusy: boolean;
    onEdit(): void;
    onDelete(): void;
}

/**
 * A reminder: its icon, then its dates, its repetition, its description and the badges of its
 * state, each on a line, and its Edit and Delete buttons. The icon stands in the grid of the lines,
 * so that it is centered on the first. A label that does not read shows its value in place of the
 * dates.
 */
function ReminderRow({ item, answer, now, isBusy, onEdit, onDelete }: ReminderRowProps) {
    const { draft } = item;
    const isOff = !!draft && isDraftOff(draft);
    const facts = draft ? readOccurrenceFacts(draft, item.exceptions, now) : null;
    const { dates, repetition } = describeWhen(item, facts?.next ?? null);
    const description = draft?.description.trim();
    const isExpired = !!facts?.isExpired;
    const hasBadges = !draft || isExpired || !!answer;

    return (
        <CardSection className={clsx("reminder-list-item", isOff && "is-off")}>
            <div className="reminder-list-text">
                {draft && !isOff && !item.isLonghand ? (
                    <AlarmClockIcon className="reminder-list-icon" time={getClockTime(draft)} />
                ) : (
                    <Icon
                        className="reminder-list-icon"
                        icon={getItemIcon(item, isOff)}
                        title={isOff ? t("reminder_dialog.notifications_off") : undefined}
                    />
                )}
                <div className="reminder-list-dates">{dates}</div>
                {repetition && <div className="reminder-list-repeats">{repetition}</div>}
                {description && <div className="reminder-list-description">{description}</div>}
                {hasBadges && (
                    <div className="reminder-list-badges">
                        {!draft && (
                            <Badge
                                outline
                                className="reminder-badge-invalid"
                                text={t("reminder_dialog.invalid")}
                                tooltip={t("reminder_dialog.invalid_hint")}
                            />
                        )}
                        {isExpired && (
                            <Badge
                                outline
                                className="reminder-badge-expired"
                                text={t("reminder_dialog.expired")}
                            />
                        )}
                        {answer && <AnswerBadge answer={answer} />}
                    </div>
                )}
            </div>
            <div className="reminder-list-actions">
                <ActionButton
                    icon="bx bx-edit"
                    text={t("reminder_dialog.edit")}
                    disabled={!draft || isBusy}
                    onClick={onEdit}
                />
                <ActionButton
                    className="destructive-action-icon"
                    icon="bx bx-trash"
                    text={t("reminder_dialog.delete")}
                    disabled={isBusy}
                    onClick={onDelete}
                />
            </div>
        </CardSection>
    );
}

/** The badge of a dismissed or a snoozed notification. */
function AnswerBadge({ answer }: { answer: ItemAnswer }) {
    if (answer.kind === "dismissed") {
        return (
            <Badge
                outline
                className="reminder-badge-dismissed"
                text={t("reminder_dialog.dismissed")}
            />
        );
    }
    return (
        <Badge
            outline
            className="reminder-badge-snoozed"
            text={t("reminder_dialog.snoozed")}
            tooltip={t("reminder_dialog.snoozed_until", {
                time: formatDateTime(new Date(answer.untilMs), "medium", "short")
            })}
        />
    );
}

/** The start time of a reminder, or the time of the reminders of a whole day. */
function getClockTime(draft: ReminderFormDraft) {
    return parseLocalTime(draft.startTime || options.get("reminderAllDayTime")) ?? 0;
}

/**
 * The icon of a reminder that shows no clock: an error for a label that does not read, a struck
 * alarm while it notifies nothing, a calendar for a longhand.
 */
function getItemIcon(item: ReminderItem, isOff: boolean) {
    if (!item.draft) {
        return "bx bx-error-circle";
    }
    return isOff ? "bx bx-alarm-off" : "bx bx-calendar-event";
}

/**
 * The dates of a reminder, and its rule and its next occurrence, apart by a dot. A label that does
 * not read gives its value as the dates, and dates that do not read give the start as written.
 */
function describeWhen(item: ReminderItem, next: number | null) {
    if (!item.draft) {
        return { dates: item.value, repetition: "" };
    }
    const checked = checkEventDates(toEventDates(item.draft));
    if ("fault" in checked) {
        const { startDate, startTime } = item.draft;
        return { dates: startTime ? `${startDate} ${startTime}` : startDate, repetition: "" };
    }
    const { isAllDay } = checked.times;
    const parts = [ describeRecurrence(item.draft.recurrence) ];
    if (next !== null) {
        parts.push(t("reminder_dialog.next", { time: formatLocalTime(next, !isAllDay) }));
    }
    return {
        dates: describeDates(checked.times),
        repetition: parts.filter((part) => part).join(" • ")
    };
}

/** The start of a reminder, and its end where it has one. */
function describeDates({ start, end, isAllDay }: EventTimes) {
    const startText = formatLocalTime(start, !isAllDay);
    if (end === null) {
        return startText;
    }
    if (isAllDay) {
        // A whole day ends at the start of the day after it.
        const lastDay = end - MINUTES_PER_DAY;
        if (lastDay <= start) {
            return startText;
        }
        return t("reminder_dialog.date_range", {
            start: startText, end: formatLocalTime(lastDay, false)
        });
    }
    const isSameDay = Math.floor(end / MINUTES_PER_DAY) === Math.floor(start / MINUTES_PER_DAY);
    const endText = isSameDay
        ? formatDateTime(toDate(end), "none", "short")
        : formatLocalTime(end, true);
    return t("reminder_dialog.date_range", { start: startText, end: endText });
}

/** A local time in minutes, written in the formatting locale as the wall clock shows it. */
function formatLocalTime(localTime: number, hasTime: boolean) {
    return formatDateTime(toDate(localTime), "medium", hasTime ? "short" : "none");
}

/** A local time in minutes as a `Date` of the browser with the same wall clock. */
function toDate(localTime: number) {
    const day = Math.floor(localTime / MINUTES_PER_DAY);
    const { year, month, day: dayOfMonth } = getDateParts(day);
    const minutes = localTime - day * MINUTES_PER_DAY;
    return new Date(year, month - 1, dayOfMonth, Math.floor(minutes / 60), minutes % 60);
}
