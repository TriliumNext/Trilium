/**
 * @module
 *
 * How the client shows the reminders of each class, one row per class. The names of the labels of
 * a class are in `classes.ts` of commons.
 */

import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";

import { t } from "./i18n.js";

export interface ReminderClassCaptions {
    /** The name of the class, in the choice of a new reminder and on a badge. */
    name(): string;
    icon: string;
    /** Whether a new one is about the whole next day, rather than the next hour. */
    isNewAllDay: boolean;
    /** The titles of the form in the reminders dialog. */
    newTitle(): string;
    editTitle(): string;
    /** The field of the start. */
    startDate(): string;
    /** The field of the notification about the start, and its choice of the start itself. */
    notify(): string;
    atStart(): string;
    /** What a new date changes, for dates that are those of the note. */
    longhandNotice(): string;
    /** The tooltip of a reminder that is kept without notifying. */
    notificationsOff(): string;
    /** The icon of the row of an item, whose tooltip it is, and the switch about the start. */
    rowTitle(): string;
    remind(): string;
    /** Why a notification can't be switched on, or why its time can't change. */
    offElsewhereHint(): string;
    inheritedHint(): string;
    severalHint(): string;
    /** Why a collection can't switch the notifications of its items on. */
    defaultsOffElsewhereHint(): string;
    /** The tooltip of the badge _Task closed_. */
    taskClosedHint(): string;
    /** The tooltip of the icon in the note tree, by the status of the reminder. */
    treeTooltip(times: { time: string }): string;
    treeTooltipSnoozed(times: { time: string; until: string }): string;
    treeTooltipDismissed(times: { time: string }): string;
    /** The words of the AI chat: a notification at the start, one before it, and the longhand. */
    chatAtStart(): string;
    chatBefore(times: { duration: string }): string;
    chatFollows(): string;
}

export const REMINDER_CLASS_CAPTIONS: Record<ReminderClassName, ReminderClassCaptions> = {
    reminder: {
        name: () => t("reminder_classes.reminder.name"),
        icon: "bx bx-alarm",
        isNewAllDay: false,
        newTitle: () => t("reminder_dialog.new_title"),
        editTitle: () => t("reminder_dialog.edit_title"),
        startDate: () => t("calendar.dates.start_date"),
        notify: () => t("reminder_dialog.notify"),
        atStart: () => t("reminders.at_start"),
        longhandNotice: () => t("reminder_dialog.longhand_notice"),
        notificationsOff: () => t("reminder_dialog.notifications_off"),
        rowTitle: () => t("calendar.reminders.title"),
        remind: () => t("calendar.reminders.remind"),
        offElsewhereHint: () => t("calendar.reminders.off_elsewhere_hint"),
        inheritedHint: () => t("calendar.reminders.inherited_hint"),
        severalHint: () => t("calendar.reminders.several_hint"),
        defaultsOffElsewhereHint: () => t("book_properties_config.remind-for-off-elsewhere"),
        taskClosedHint: () => t("reminder_classes.reminder.task_closed_hint"),
        treeTooltip: (times) => t("note_tree.reminder-indicator-tooltip", times),
        treeTooltipSnoozed: (times) => t("note_tree.reminder-indicator-tooltip-snoozed", times),
        treeTooltipDismissed: (times) =>
            t("note_tree.reminder-indicator-tooltip-dismissed", times),
        chatAtStart: () => t("llm_chat.reminder_at_start"),
        chatBefore: (times) => t("llm_chat.reminder_before", times),
        chatFollows: () => t("llm_chat.reminder_follows_event")
    },
    due: {
        name: () => t("reminder_classes.due.name"),
        icon: "bx bx-calendar-check",
        isNewAllDay: true,
        newTitle: () => t("reminder_classes.due.new_title"),
        editTitle: () => t("reminder_classes.due.edit_title"),
        startDate: () => t("reminder_classes.due.start_date"),
        notify: () => t("reminder_classes.due.notify"),
        atStart: () => t("reminder_classes.due.at_start"),
        longhandNotice: () => t("reminder_classes.due.longhand_notice"),
        notificationsOff: () => t("reminder_classes.due.notifications_off"),
        // The row has one switch, so the icon names it.
        rowTitle: () => t("reminder_classes.due.remind"),
        remind: () => t("reminder_classes.due.remind"),
        offElsewhereHint: () => t("reminder_classes.due.off_elsewhere_hint"),
        inheritedHint: () => t("reminder_classes.due.inherited_hint"),
        severalHint: () => t("reminder_classes.due.several_hint"),
        defaultsOffElsewhereHint: () => t("reminder_classes.due.defaults_off_elsewhere_hint"),
        taskClosedHint: () => t("reminder_classes.due.task_closed_hint"),
        treeTooltip: (times) => t("reminder_classes.due.tree_tooltip", times),
        treeTooltipSnoozed: (times) => t("reminder_classes.due.tree_tooltip_snoozed", times),
        treeTooltipDismissed: (times) => t("reminder_classes.due.tree_tooltip_dismissed", times),
        chatAtStart: () => t("reminder_classes.due.at_start"),
        chatBefore: (times) => t("reminder_classes.due.chat_before", times),
        chatFollows: () => t("reminder_classes.due.chat_follows")
    }
};
