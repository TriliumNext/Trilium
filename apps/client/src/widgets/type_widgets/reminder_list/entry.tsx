import "./entry.css";

import type { ReminderInfo } from "@triliumnext/commons/src/lib/reminders/api.js";
import { checkEventDates } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import clsx from "clsx";
import { createContext } from "preact";
import { useContext, useRef } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import link_context_menu, { type LinkMenuOrigin } from "../../../menus/link_context_menu";
import { t } from "../../../services/i18n";
import type { ReminderListItem } from "../../../services/reminder_list";
import { formatDateTime } from "../../../utils/formatters";
import { describeRecurrence } from "../../collections/calendar/RecurrenceFields";
import { readRecurrenceExceptions } from "../../collections/calendar/utils";
import { useItemPickerHost } from "../../dialogs/item_picker";
import ReminderStateBadges from "../../dialogs/reminders/reminder_badges";
import { describeDates } from "../../dialogs/reminders/reminder_format";
import {
    type DraftDates, readLastOccurrenceEnd, toEventDates
} from "../../dialogs/reminders/reminder_items";
import ActionButton from "../../react/ActionButton";
import { Badge } from "../../react/Badge";
import { useNote, useNoteColorClass, useNoteIcon } from "../../react/hooks/note";
import Icon from "../../react/Icon";
import LinkButton from "../../react/LinkButton";
import { NewNoteLink } from "../../react/NoteLink";
import NotePath, { useNoteAncestorsTitle } from "../../react/NotePath";

/** What the rows of the list share with the page. */
export interface ReminderListContextValue {
    /** The page's clock, the backend's, which the tense of the link reads. */
    nowMs: number;
    /** The wall clock of the reminder zone at `nowMs`, in local minutes, which _Expired_ reads. */
    wallNow: number;
    zone: string;
    lastEnds: LastOccurrenceEnds;
    /** Goes to the entry about the other end of the entry's reminder. */
    jump(entry: ReminderListItem): void;
    /** Opens the menu of an entry, below `menuButton` when given. */
    openMenu(entry: ReminderListItem, origin: LinkMenuOrigin, menuButton?: HTMLElement): void;
}

export const ReminderListContext = createContext<ReminderListContextValue | null>(null);

/**
 * An entry of the list: the note's icon, then the path of the note, its title followed by the edge
 * of the entry, and the dates of the occurrence with the link to the other end and the description, each
 * on a line, then the badges and the button of the menu.
 */
export default function ReminderEntry({ entry }: { entry: ReminderListItem }) {
    const context = useContext(ReminderListContext);
    const note = useNote(entry.noteId, true);
    const icon = useNoteIcon(note);
    const colorClass = useNoteColorClass(note);
    const ancestors = useNoteAncestorsTitle(note);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const picker = useItemPickerHost(menuButtonRef);
    if (!context) {
        return null;
    }

    const { reminder } = entry;
    const notePath = note?.getBestNotePathString() ?? entry.noteId;
    const description = reminder.description?.trim();
    const lastEnd = context.lastEnds.get(entry, note);
    return (
        <div className={clsx("reminder-list-entry", colorClass)}>
            <Icon className="note-icon" icon={icon} />
            <div className="reminder-list-entry-path">
                {ancestors && <NotePath path={ancestors} />}
            </div>
            <div className="reminder-list-entry-title">
                <NewNoteLink notePath={notePath} openInPopup noContextMenu />
                {entry.hasBothNotifications && <EdgeBadge reminder={reminder} />}
                {entry.status === "off" && (
                    <Icon
                        className="reminder-list-entry-off"
                        icon="bx bx-bell-off"
                        title={t("reminder_dialog.notifications_off")}
                    />
                )}
            </div>
            <div className="reminder-list-entry-when">
                <span>{describeEntryDates(entry)}</span>
                {entry.otherEdge && <>
                    <span className="reminder-list-entry-separator"> • </span>
                    <LinkButton
                        className="reminder-list-entry-other-edge"
                        text={describeOtherEdge(entry, context)}
                        onClick={() => context.jump(entry)}
                    />
                </>}
                {description && <>
                    <span className="reminder-list-entry-separator"> • </span>
                    <span className="reminder-list-entry-description">{description}</span>
                </>}
            </div>
            <div className="reminder-list-entry-badges">
                <ReminderStateBadges
                    isExpired={lastEnd !== null && lastEnd <= context.wallNow}
                    snoozedUntilMs={entry.snoozedUntilMs}
                    isDismissed={entry.status === "dismissed"}
                    zone={context.zone}
                />
                <ReminderInfoBadges reminder={reminder} />
            </div>
            <ActionButton
                key="menu"
                data-timeline-action="menu"
                className="reminder-list-entry-menu"
                icon="bx bx-dots-vertical-rounded"
                text={t("common.more_actions")}
                buttonRef={menuButtonRef}
                aria-expanded={picker.isOpen || undefined}
                onClick={(e) => context.openMenu(entry,
                    link_context_menu.getOriginBelow(e.currentTarget), e.currentTarget)}
            />
            {picker.popup}
        </div>
    );
}

/**
 * The dates of an entry's occurrence, as the reminders dialog writes a reminder: the start of the
 * occurrence, and its end at the length of the reminder. The dates as written for dates that do
 * not read.
 */
export function describeEntryDates({ reminder, occurrence }: ReminderListItem) {
    const dates = toDraftDates(reminder);
    const checked = checkEventDates(toEventDates(dates));
    if ("fault" in checked) {
        return [ dates.startDate, dates.startTime ].filter((part) => part).join(" ");
    }
    const { start, end, isAllDay } = checked.times;
    const occurrenceStart = parseLocalDateTime(occurrence) ?? start;
    return describeDates({
        start: occurrenceStart,
        end: end === null ? null : occurrenceStart + end - start,
        isAllDay
    });
}

/**
 * The end of the last occurrence of each source of the loaded entries, in local minutes, kept by
 * the dates, the rule and the exceptions, as `readLastOccurrenceEnd()` steps through a `COUNT`.
 */
export class LastOccurrenceEnds {

    private readonly ends = new Map<string, number | null>();

    /** The end for an entry; the exceptions of a longhand come from its note. */
    get(entry: ReminderListItem, note: FNote | null | undefined) {
        const dates = toDraftDates(entry.reminder);
        const exceptions = entry.attributeId === undefined && note
            ? readRecurrenceExceptions(note)
            : [];
        const key = JSON.stringify([ dates, exceptions ]);
        let end = this.ends.get(key);
        if (end === undefined) {
            end = readLastOccurrenceEnd(dates, exceptions);
            this.ends.set(key, end);
        }
        return end;
    }

    /** Forgets the sources of no loaded entry. */
    retain(entries: readonly ReminderListItem[]) {
        const kept = new Set(entries.map(({ reminder }) => JSON.stringify(toDraftDates(reminder))));
        for (const key of this.ends.keys()) {
            const [ dates ] = JSON.parse(key) as [ DraftDates ];
            if (!kept.has(JSON.stringify(dates))) {
                this.ends.delete(key);
            }
        }
    }

}

/** _Start_ or _End_: the edge of an entry whose reminder notifies about both. */
function EdgeBadge({ reminder }: { reminder: ReminderInfo }) {
    const isStart = reminder.notifyBefore === "start";
    return (
        <Badge
            outline
            className="reminder-list-entry-edge"
            icon={isStart ? "bx bx-play" : "bx bxs-flag-checkered"}
            text={isStart ? t("reminder_list.start") : t("reminder_list.end")}
        />
    );
}

/** The repetition, the priority, the tracking and the reschedule of a reminder. */
function ReminderInfoBadges({ reminder }: { reminder: ReminderInfo }) {
    const repetition = describeRecurrence(reminder.recurrence ?? null);
    const badge = (key: string, text: string, icon?: string) => (
        <Badge key={key} outline className="reminder-badge-muted" icon={icon} text={text} />
    );
    return <>
        {repetition && badge("repeat", repetition, "bx bx-repeat")}
        {reminder.priority === "low" && badge("priority", t("reminder_list.priority_low"))}
        {reminder.priority === "high" && badge("priority", t("reminder_list.priority_high"))}
        {reminder.trackOngoingProgress
            && badge("progress", t("reminders.track_progress"), "bx bx-timer")}
        {reminder.askForReschedule
            && badge("reschedule", t("reminders.request_reschedule"), "bx bx-calendar")}
    </>;
}

/** The link to the other end: _Notifies the end on…_, or _Notified…_ once its time came. */
function describeOtherEdge(
    { reminder, otherEdge }: ReminderListItem, { nowMs, zone }: ReminderListContextValue
) {
    if (!otherEdge) {
        return "";
    }
    const date = formatDateTime(otherEdge.timeMs, "medium", "short", { timeZone: zone });
    const isPast = otherEdge.timeMs <= nowMs;
    if (reminder.notifyBefore === "start") {
        return isPast
            ? t("reminder_list.notified_end", { date })
            : t("reminder_list.notifies_end", { date });
    }
    return isPast
        ? t("reminder_list.notified_start", { date })
        : t("reminder_list.notifies_start", { date });
}

/** The dates of a reminder as a draft holds them: an empty text for a part it leaves out. */
function toDraftDates(reminder: ReminderInfo): DraftDates {
    return {
        startDate: reminder.startDate,
        startTime: reminder.startTime ?? "",
        endDate: reminder.endDate ?? "",
        endTime: reminder.endTime ?? "",
        recurrence: reminder.recurrence ?? null
    };
}
