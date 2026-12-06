import "./ReminderToolViews.css";

import { isPlainObject } from "@triliumnext/commons/src/lib/utils.js";

import { t } from "../../../services/i18n.js";
import Icon, { TooltipIcon } from "../../react/Icon.js";
import { NewNoteLink } from "../../react/NoteLink.js";
import type { ToolCall } from "./llm_chat_types.js";
import type { ToolCallView } from "./ToolCallViews.js";

/** A lead time: days on the calendar and minutes of elapsed time. */
interface LeadTime {
    days: number;
    minutes: number;
}

/** One reminder of a list that a reading tool returned. */
interface ListedReminder {
    noteId: string;
    date: string;
    time?: string;
    description?: string;
    notifyInAdvance?: LeadTime;
    followsEvent?: boolean;
    /** The calculated time of the notification of an occurrence that a search found. */
    notifies?: string;
    /** When the snooze of a pending reminder ends. */
    snoozedUntil?: string;
}

const MINUTES_PER_DAY = 24 * 60;
const VIEW_TOOLS = new Set([ "search_reminders", "get_note_reminders", "get_pending_reminders",
    "create_reminder", "create_event_reminder", "dismiss_reminder" ]);
const OUTLOOK_REASONS: Record<string, string> = {
    waiting: "llm_chat.reminder_outlook_waiting",
    dismissed: "llm_chat.reminder_outlook_dismissed",
    past: "llm_chat.reminder_outlook_past",
    "reminders-off": "llm_chat.reminder_outlook_reminders_off",
    "no-time-zone": "llm_chat.reminder_outlook_no_time_zone"
};

/** Whether a tool of reminders has a view of this module. */
export function isReminderViewTool(toolName: string) {
    return VIEW_TOOLS.has(toolName);
}

/**
 * The view of a call to a tool of reminders: the reminders that a reading tool found, or what a
 * writing call writes, from its input while it waits and from its result after it.
 */
export function getReminderToolView(toolCall: ToolCall): ToolCallView | null {
    switch (toolCall.toolName) {
        case "create_reminder":
        case "create_event_reminder":
            return viewWrittenReminder(toolCall);
        case "dismiss_reminder":
            return viewNewDate(toolCall.input);
        default:
            return viewReminderList(toolCall);
    }
}

/**
 * The reminder that a creating call writes: when it comes, its repetition and its text, with the
 * reminders that the call also turns on, and the reason of a result's `outlook` other than
 * `scheduled`.
 */
function viewWrittenReminder({ toolName, input, result }: ToolCall): ToolCallView | null {
    const written = result ? parseRecord(result) : input;
    if (!written) return null;
    const lead = readLeadTime(written);
    const facts: string[] = [];
    if (toolName === "create_reminder") {
        if (typeof written.startDate !== "string") return null;
        facts.push(joinDateTime(written.startDate, written.startTime));
        if (lead && !isAtStart(lead)) facts.push(describeLeadTime(lead));
    } else {
        facts.push(describeLeadTime(lead ?? { days: 0, minutes: 0 }));
    }
    const turnedOn = Array.isArray(input.alsoTurnOn)
        ? input.alsoTurnOn.flatMap((value) => readPair(value) ?? [])
        : [];
    const reason = typeof written.outlook === "string" ? OUTLOOK_REASONS[written.outlook] : undefined;

    return { body: (
        <div className="llm-chat-note-card llm-chat-reminder-card">
            <div className="llm-chat-note-card-facts">{facts.join(" · ")}</div>
            {typeof written.recurrence === "string" && (
                <div className="llm-chat-note-card-facts">
                    <Icon icon="bx bx-repeat" /> {written.recurrence}
                </div>
            )}
            {turnedOn.length > 0 && (
                <div className="llm-chat-note-card-facts">
                    {t("llm_chat.reminder_also_turns_on",
                        { reminders: turnedOn.map(describeLeadTime).join(", ") })}
                </div>
            )}
            {typeof written.description === "string" && (
                <div className="llm-chat-note-result-preview">{written.description}</div>
            )}
            {reason && (
                <div className="llm-chat-reminder-outlook">
                    <Icon icon="bx bx-info-circle" /> {t(reason)}
                </div>
            )}
        </div>
    ) };
}

/** The new date that a Dismiss gives its reminder. */
function viewNewDate({ newStartDate, newStartTime }: Record<string, unknown>): ToolCallView | null {
    if (typeof newStartDate !== "string") return null;
    return { body: (
        <div className="llm-chat-note-card llm-chat-reminder-card">
            <div className="llm-chat-note-card-facts">
                {t("llm_chat.reminder_new_date", { date: joinDateTime(newStartDate, newStartTime) })}
            </div>
        </div>
    ) };
}

/** The reminders that a reading call found, counted on its line. */
function viewReminderList({ toolName, result }: ToolCall): ToolCallView | null {
    const record = result ? parseRecord(result) : null;
    const reminders = record ? readList(toolName, record) : null;
    if (!record || !reminders) return null;
    const count = typeof record.totalCount === "number" ? record.totalCount : reminders.length;
    return {
        summary: t("llm_chat.reminder_count", { count }),
        body: reminders.length > 0 ? <ReminderList reminders={reminders} /> : undefined
    };
}

function ReminderList({ reminders }: { reminders: ListedReminder[] }) {
    return (
        <div className="llm-chat-note-results">
            <ul>
                {reminders.map((reminder, index) => <ReminderRow key={index} {...reminder} />)}
            </ul>
        </div>
    );
}

/** One reminder: its note, when it comes, and its text below. */
function ReminderRow({
    noteId, date, time, description, notifyInAdvance, followsEvent, notifies, snoozedUntil
}: ListedReminder) {
    const facts = [
        joinDateTime(date, time),
        notifyInAdvance && describeLeadTime(notifyInAdvance),
        followsEvent && t("llm_chat.reminder_follows_event"),
        snoozedUntil && t("llm_chat.reminder_snoozed_until", { time: snoozedUntil })
    ].filter(Boolean).join(" · ");
    return (
        <li className="llm-chat-note-result">
            <div className="llm-chat-note-result-header">
                <NewNoteLink notePath={noteId} showNoteIcon />
                <span className="llm-chat-note-result-detail">{facts}</span>
            </div>
            {notifies && (
                <div className="llm-chat-reminder-notifies">
                    {t("llm_chat.reminder_notifies", { time: notifies })}
                    <TooltipIcon icon="bx bx-info-circle"
                        tooltip={t("llm_chat.reminder_notifies_calculated")} />
                </div>
            )}
            {description && <div className="llm-chat-note-result-preview">{description}</div>}
        </li>
    );
}

/** The reminders of a reading tool's result, `null` for a result of another shape. */
function readList(toolName: string, record: Record<string, unknown>) {
    switch (toolName) {
        case "search_reminders":
            return readEach(record.results, (value) => {
                const occurrence: Record<string, unknown> =
                    isPlainObject(value) && isPlainObject(value.occurrence) ? value.occurrence : {};
                const listed = readListed(value, occurrence.date, occurrence.time);
                return listed && listed.notifyInAdvance
                    ? { ...listed, notifies: joinDateTime(occurrence.notifyDate,
                        occurrence.notifyTime) }
                    : listed;
            });
        case "get_note_reminders":
            return readEach(record.reminders, (value) =>
                isPlainObject(value) ? readListed(value, value.startDate, value.startTime) : null);
        default: {
            const waiting = readEach(record.waiting, (value) =>
                isPlainObject(value) ? readListed(value, value.date, value.time) : null);
            const snoozed = readEach(record.snoozed, (value) => {
                const listed = isPlainObject(value)
                    ? readListed(value, value.date, value.time)
                    : null;
                return listed && isPlainObject(value) && typeof value.until === "string"
                    ? { ...listed, snoozedUntil: value.until }
                    : null;
            });
            return waiting && snoozed ? [ ...waiting, ...snoozed ] : null;
        }
    }
}

/** Every item read, or `null` when the value is no list or an item does not read. */
function readEach(value: unknown, read: (item: unknown) => ListedReminder | null) {
    if (!Array.isArray(value)) return null;
    const items = value.map(read);
    return items.every((item) => item !== null) ? items as ListedReminder[] : null;
}

function readListed(value: unknown, date: unknown, time: unknown): ListedReminder | null {
    if (!isPlainObject(value) || typeof value.noteId !== "string" || typeof date !== "string") {
        return null;
    }
    return {
        noteId: value.noteId,
        date,
        time: typeof time === "string" ? time : undefined,
        description: typeof value.description === "string" ? value.description : undefined,
        notifyInAdvance: readPair(value.notifyInAdvance) ?? undefined,
        followsEvent: value.followsEvent === true
    };
}

/** The lead time of a written reminder: a pair in a result, minutes in an input. */
function readLeadTime(record: Record<string, unknown>): LeadTime | null {
    const pair = readPair(record.notifyInAdvance);
    if (pair) return pair;
    const total = record.notifyInAdvanceMinutes;
    // As the tools take minutes: each 1,440 are a calendar day.
    return typeof total === "number"
        ? { days: Math.floor(total / MINUTES_PER_DAY), minutes: total % MINUTES_PER_DAY }
        : null;
}

function readPair(value: unknown): LeadTime | null {
    return isPlainObject(value) && typeof value.days === "number"
        && typeof value.minutes === "number"
        ? { days: value.days, minutes: value.minutes }
        : null;
}

/** A lead time in words: "At the start", "1 day before", "24 hours before". */
function describeLeadTime(lead: LeadTime) {
    if (isAtStart(lead)) return t("llm_chat.reminder_at_start");
    const parts: string[] = [];
    if (lead.days > 0) parts.push(t("llm_chat.reminder_days", { count: lead.days }));
    if (lead.minutes % 60 === 0 && lead.minutes > 0) {
        parts.push(t("llm_chat.reminder_hours", { count: lead.minutes / 60 }));
    } else if (lead.minutes > 0) {
        parts.push(t("llm_chat.reminder_minutes", { count: lead.minutes }));
    }
    const duration = parts.length === 2
        ? t("llm_chat.reminder_two_parts", { first: parts[0], second: parts[1] })
        : parts[0];
    return t("llm_chat.reminder_before", { duration });
}

function isAtStart({ days, minutes }: LeadTime) {
    return days === 0 && minutes === 0;
}

/** A date with its time, as the tools write them: `YYYY-MM-DD HH:mm`. */
function joinDateTime(date: unknown, time: unknown) {
    return typeof time === "string" ? `${date} ${time}` : String(date);
}

function parseRecord(text: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(text);
        return isPlainObject(value) ? value : null;
    } catch {
        return null;
    }
}
