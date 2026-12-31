import "./ReminderToolViews.css";

import {
    DEFAULT_REMINDER_CLASS, findReminderClass, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import { isPlainObject } from "@triliumnext/commons/src/lib/utils.js";

import { t } from "../../../services/i18n.js";
import { REMINDER_CLASS_CAPTIONS } from "../../../services/reminder_classes.js";
import { ReminderClassBadge } from "../../dialogs/reminders/reminder_badges.js";
import Icon, { TooltipIcon } from "../../react/Icon.js";
import { NewNoteLink } from "../../react/NoteLink.js";
import type { ToolCall } from "./llm_chat_types.js";
import type { ToolCallView } from "./ToolCallViews.js";

/** A lead time: days on the calendar and minutes of elapsed time. */
interface LeadTime {
    days: number;
    minutes: number;
}

/** A notification: what it is about, and its lead time before the start or the end. */
interface Notice extends LeadTime {
    notifyBefore: "start" | "end";
    reminderClass: ReminderClassName;
}

/** One reminder of a list that a reading tool returned. */
interface ListedReminder {
    noteId: string;
    date: string;
    time?: string;
    description?: string;
    notice: Notice;
    priority?: string;
    followsEvent?: boolean;
    /** Whether the closed task of the reminder keeps it back. */
    isSuppressed?: boolean;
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
    suppressed: "llm_chat.reminder_outlook_suppressed",
    "reminders-off": "llm_chat.reminder_outlook_reminders_off",
    "no-time-zone": "llm_chat.reminder_outlook_no_time_zone"
};
const PRIORITIES: Record<string, string> = {
    low: "llm_chat.reminder_priority_low",
    high: "llm_chat.reminder_priority_high"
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
 * reminders that the call also turns on, and the reason of each outlook other than `scheduled`.
 * A reminder of two notifications shows each of them on a line, with the reason of its outlook.
 */
function viewWrittenReminder({ toolName, input, result }: ToolCall): ToolCallView | null {
    const written = result ? parseRecord(result) : input;
    if (!written) return null;
    const facts: string[] = [];
    const reminderClass = readClass(written.class);
    let notices: Notice[];
    if (toolName === "create_reminder") {
        if (typeof written.startDate !== "string") return null;
        facts.push(joinDateTime(written.startDate, written.startTime));
        notices = readFieldNotices(written);
    } else {
        notices = [ readEventNotice(written) ];
    }
    const [ first ] = notices;
    if (notices.length === 1 && (toolName !== "create_reminder" || !isAtStart(first))) {
        facts.push(describeNotice(first));
    }
    const priority = typeof written.priority === "string" ? PRIORITIES[written.priority] : undefined;
    if (priority) facts.push(t(priority));
    const turnedOn = Array.isArray(input.alsoTurnOn)
        ? input.alsoTurnOn.flatMap((value) => readNotice(value, reminderClass) ?? [])
        : [];
    // `outlook` is about the notification that the result describes, `endOutlook` about the end.
    const reasonOf = (notice: Notice) => {
        const outlook = notice.notifyBefore === "end" && notices.length === 2
            ? written.endOutlook
            : written.outlook;
        return typeof outlook === "string" ? OUTLOOK_REASONS[outlook] : undefined;
    };

    return { body: (
        <div className="llm-chat-note-card llm-chat-reminder-card">
            <div className="llm-chat-note-card-facts">
                {facts.join(" · ")}
                <ReminderClassBadge reminderClass={reminderClass} />
            </div>
            {notices.length === 2 && notices.map((notice) => (
                <NoticeLine key={notice.notifyBefore} notice={notice} reason={reasonOf(notice)} />
            ))}
            {typeof written.recurrence === "string" && (
                <div className="llm-chat-note-card-facts">
                    <Icon icon="bx bx-repeat" /> {written.recurrence}
                </div>
            )}
            {turnedOn.length > 0 && (
                <div className="llm-chat-note-card-facts">
                    {t("llm_chat.reminder_also_turns_on",
                        { reminders: turnedOn.map(describeNotice).join(", ") })}
                </div>
            )}
            {typeof written.description === "string" && (
                <div className="llm-chat-note-result-preview">{written.description}</div>
            )}
            {notices.length === 1 && <OutlookReason reason={reasonOf(first)} />}
        </div>
    ) };
}

/** One notification of a reminder of two, with the reason of its outlook below it. */
function NoticeLine({ notice, reason }: { notice: Notice; reason: string | undefined }) {
    return (
        <>
            <div className="llm-chat-note-card-facts">{describeNotice(notice)}</div>
            <OutlookReason reason={reason} />
        </>
    );
}

function OutlookReason({ reason }: { reason: string | undefined }) {
    return reason ? (
        <div className="llm-chat-reminder-outlook">
            <Icon icon="bx bx-info-circle" /> {t(reason)}
        </div>
    ) : null;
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
    noteId, date, time, description, notice, priority, followsEvent, isSuppressed, notifies,
    snoozedUntil
}: ListedReminder) {
    const { reminderClass } = notice;
    const facts = [
        joinDateTime(date, time),
        !isAtStart(notice) && describeNotice(notice),
        followsEvent && REMINDER_CLASS_CAPTIONS[reminderClass].chatFollows(),
        isSuppressed && t("reminder_classes.task_closed"),
        priority && PRIORITIES[priority] && t(PRIORITIES[priority]),
        snoozedUntil && t("llm_chat.reminder_snoozed_until", { time: snoozedUntil })
    ].filter(Boolean).join(" · ");
    return (
        <li className="llm-chat-note-result">
            <div className="llm-chat-note-result-header">
                <NewNoteLink notePath={noteId} showNoteIcon />
                <ReminderClassBadge reminderClass={reminderClass} />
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
                return listed && !isAtStart(listed.notice)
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
        notice: {
            notifyBefore: value.notifyBefore === "end" ? "end" : "start",
            reminderClass: readClass(value.class),
            ...readPair(value.leadTime) ?? { days: 0, minutes: 0 }
        },
        priority: typeof value.priority === "string" ? value.priority : undefined,
        followsEvent: value.followsEvent === true,
        isSuppressed: value.isSuppressed === true
    };
}

/** The class that a call or a result names: the default one when it names none that is known. */
function readClass(value: unknown): ReminderClassName {
    return (typeof value === "string" && findReminderClass(value)?.name)
        || DEFAULT_REMINDER_CLASS.name;
}

/**
 * The notifications of a reminder of `create_reminder`, from its minutes: each field absent at
 * its default and `false` for none. A result also gives the lead time of the notification that it
 * describes as days and minutes, which tells `1d` from `24h`.
 */
function readFieldNotices(written: Record<string, unknown>): Notice[] {
    const start = readMinutes(written.notifyBeforeStartMinutes, 0);
    const end = readMinutes(written.notifyBeforeEndMinutes, null);
    const reminderClass = readClass(written.class);
    const notices: Notice[] = [
        ...start ? [ { notifyBefore: "start" as const, reminderClass, ...start } ] : [],
        ...end ? [ { notifyBefore: "end" as const, reminderClass, ...end } ] : []
    ];
    const lead = readPair(written.leadTime);
    return notices.map((notice) =>
        lead && notice.notifyBefore === written.notifyBefore ? { ...notice, ...lead } : notice);
}

/** The notification of `create_event_reminder`: a pair in a result, minutes in an input. */
function readEventNotice(written: Record<string, unknown>): Notice {
    const notifyBefore = written.notifyBefore === "end" ? "end" : "start";
    const lead = readPair(written.leadTime) ?? readMinutes(written.minutes, 0);
    return {
        notifyBefore, reminderClass: readClass(written.class),
        ...lead ?? { days: 0, minutes: 0 }
    };
}

/**
 * A number of minutes as the tools take it, each 1,440 a calendar day: `fallback` without it, and
 * `null` for `false` or another value.
 */
function readMinutes(value: unknown, fallback: number | null): LeadTime | null {
    const total = value === undefined ? fallback : value;
    return typeof total === "number"
        ? { days: Math.floor(total / MINUTES_PER_DAY), minutes: total % MINUTES_PER_DAY }
        : null;
}

/** An item of `alsoTurnOn`: its edge and its lead time, `null` for an item of another shape. */
function readNotice(value: unknown, reminderClass: ReminderClassName): Notice | null {
    const pair = readPair(value);
    if (!pair || !isPlainObject(value)) return null;
    const { notifyBefore } = value;
    return notifyBefore === "start" || notifyBefore === "end"
        ? { notifyBefore, reminderClass, ...pair }
        : null;
}

function readPair(value: unknown): LeadTime | null {
    return isPlainObject(value) && typeof value.days === "number"
        && typeof value.minutes === "number"
        ? { days: value.days, minutes: value.minutes }
        : null;
}

/**
 * A notification in words: "At the start", "At the end", "1 day before the start", "24 hours
 * before the end", and for a due date "When due" or "1 day before the due date".
 */
function describeNotice(notice: Notice) {
    const isEnd = notice.notifyBefore === "end";
    const { chatAtStart, chatBefore } = REMINDER_CLASS_CAPTIONS[notice.reminderClass];
    if (notice.days === 0 && notice.minutes === 0) {
        return isEnd ? t("llm_chat.reminder_at_end") : chatAtStart();
    }
    const parts: string[] = [];
    if (notice.days > 0) parts.push(t("llm_chat.reminder_days", { count: notice.days }));
    if (notice.minutes % 60 === 0 && notice.minutes > 0) {
        parts.push(t("llm_chat.reminder_hours", { count: notice.minutes / 60 }));
    } else if (notice.minutes > 0) {
        parts.push(t("llm_chat.reminder_minutes", { count: notice.minutes }));
    }
    const duration = parts.length === 2
        ? t("llm_chat.reminder_two_parts", { first: parts[0], second: parts[1] })
        : parts[0];
    return isEnd ? t("llm_chat.reminder_before_end", { duration }) : chatBefore({ duration });
}

/** Whether a notification is about the start and comes at the start itself. */
function isAtStart({ notifyBefore, days, minutes }: Notice) {
    return notifyBefore === "start" && days === 0 && minutes === 0;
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
