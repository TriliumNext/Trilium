/**
 * @module
 *
 * The menu of an entry of the list of reminders: the ways to open its note, _Dismiss_ and
 * _Snooze..._ for a card that waits, _Mark as..._ too for the one of a task's own due date, and
 * _Edit reminder..._ and _Delete reminder..._ while froca still holds the source that the entry was
 * read from.
 */

import { parseReminderDefinition } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    getReminderClass, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";

import appContext, { type CommandNames } from "../../../components/app_context";
import type FNote from "../../../entities/fnote";
import contextMenu, { type MenuItem } from "../../../menus/context_menu";
import link_context_menu, { type LinkMenuOrigin } from "../../../menus/link_context_menu";
import dialog from "../../../services/dialog";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import { answerReminderCard, markReminderCard } from "../../../services/reminder_actions";
import type { ReminderListItem } from "../../../services/reminder_list";
import toast from "../../../services/toast";
import { readReminderLabels, type ReminderLabel } from "../../collections/reminder_model";
import {
    getLonghandId, isSameDraft, readReminderItems, type ReminderItem, removeDefinedReminder
} from "../../dialogs/reminders/reminder_items";
import { describeEntryDates, getEntryClass } from "./entry";

/** A longhand of a note as froca held it when the page of its entries arrived. */
export interface LonghandSnapshot {
    item: ReminderItem | undefined;
    labels: ReminderLabel[];
}

export interface EntryMenuOptions {
    entry: ReminderListItem;
    origin: LinkMenuOrigin;
    /** The button that the menu opens below; a right click and the menu key have none. */
    menuButton?: HTMLElement;
    /** The longhand of an entry when its page arrived; `undefined` for a shorthand. */
    snapshot: LonghandSnapshot | undefined;
    /** Reads the list again, after an answer or a deletion. */
    reload(): void;
}

/** Shows the menu of an entry, below `menuButton` or at the origin. */
export async function openEntryMenu(options: EntryMenuOptions) {
    const { entry, origin, menuButton } = options;
    const note = froca.getNoteFromCache(entry.noteId);
    const notePath = note?.getBestNotePathString() ?? entry.noteId;
    const position = menuButton ? { anchor: menuButton } : { x: origin.pageX, y: origin.pageY };
    await contextMenu.show<CommandNames>({
        ...position,
        items: [
            ...link_context_menu.getItems(origin),
            ...getAnswerItems(options),
            { kind: "separator" },
            ...getSourceItems(options, note)
        ],
        selectMenuItemHandler: ({ command }) =>
            link_context_menu.handleLinkContextMenuItem(command, origin, notePath)
    });
}

/**
 * The longhand of a class on a note as froca holds it: its item in the reminders dialog and the
 * reminder labels of the class, each whole.
 */
export function takeLonghandSnapshot(
    note: FNote, reminderClass: ReminderClassName
): LonghandSnapshot {
    const longhandId = getLonghandId(reminderClass);
    return {
        item: readReminderItems(note).find(({ id }) => id === longhandId),
        labels: readReminderLabels(note, getReminderClass(reminderClass))
    };
}

/**
 * The item of the reminders dialog that an entry was read from, while froca still holds it: the
 * label of a shorthand with the value of the definition, or the longhand as it was when the page
 * arrived. `undefined` after a change that the list has not read yet.
 */
export function findEntryItem(
    entry: ReminderListItem, note: FNote | null | undefined, snapshot: LonghandSnapshot | undefined
): ReminderItem | undefined {
    if (!note) {
        return undefined;
    }
    if (entry.attributeId !== undefined) {
        const source = parseReminderDefinition(entry.reminder.definition);
        return readReminderItems(note).find(({ id, value, reminderClass }) =>
            id === entry.attributeId && value === source?.value
                && reminderClass === source.reminderClass);
    }
    const current = takeLonghandSnapshot(note, getEntryClass(entry));
    return snapshot && isSameLonghand(current, snapshot) ? current.item : undefined;
}

/** _Dismiss_, _Snooze..._ and _Mark as..._, for an entry whose card waits. */
function getAnswerItems({ entry, menuButton, reload }: EntryMenuOptions): MenuItem<CommandNames>[] {
    const { card, reminder } = entry;
    if (!card) {
        return [];
    }
    const asksForDate = !!reminder.askForReschedule && !reminder.recurrence;
    const items: MenuItem<CommandNames>[] = [
        { kind: "separator" },
        {
            title: asksForDate ? t("reminder_list.dismiss_with_date") : t("reminder_list.dismiss"),
            uiIcon: "bx bx-check",
            handler: () => void answerReminderCard(card, "dismiss").then(reload)
        },
        {
            title: t("reminder_list.snooze"),
            uiIcon: "bx bx-alarm-snooze",
            handler: () => void answerReminderCard(card, "snooze", menuButton).then(reload)
        }
    ];
    // The state of a task is about its own due date, and not about a date in a label.
    if (getEntryClass(entry) === "due" && entry.attributeId === undefined) {
        const { noteId, occurrence } = entry;
        items.push({
            title: t("reminder_list.mark_as"),
            uiIcon: "bx bx-checkbox-checked",
            handler: () => void markReminderCard({ ...card, noteId, occurrence },
                { anchor: menuButton, onUndone: reload }).then(reload)
        });
    }
    return items;
}

/** _Edit reminder..._ and _Delete reminder..._, while froca holds the entry's source. */
function getSourceItems(
    { entry, snapshot, reload }: EntryMenuOptions, note: FNote | undefined
): MenuItem<CommandNames>[] {
    const isMatched = !!findEntryItem(entry, note, snapshot);
    return [
        {
            title: t("reminder_list.edit"),
            uiIcon: "bx bx-edit",
            enabled: isMatched,
            handler: () => appContext.triggerCommand("showReminderDialog", {
                noteId: entry.noteId, reminderId: getItemId(entry)
            })
        },
        {
            title: t("reminder_list.delete"),
            uiIcon: "bx bx-trash destructive-action-icon",
            enabled: isMatched,
            handler: () => void confirmAndDelete(entry, snapshot)
                .then((isConfirmed) => isConfirmed && reload())
        }
    ];
}

/**
 * Asks before deleting the reminder of an entry, then deletes it alone: a shorthand by its
 * definition, the longhand while it is the same as when its page arrived, which the server checks
 * again by its reminder labels. Returns whether the user confirmed.
 */
async function confirmAndDelete(entry: ReminderListItem, snapshot: LonghandSnapshot | undefined) {
    const note = froca.getNoteFromCache(entry.noteId);
    if (!note || !await dialog.confirm(buildDeleteQuestion(entry, note))) {
        return false;
    }
    if (entry.attributeId !== undefined) {
        await removeDefinedReminder(entry.reminder.definition);
        return true;
    }
    // The longhand can change while the question is open.
    if (snapshot && findEntryItem(entry, froca.getNoteFromCache(entry.noteId), snapshot)) {
        const expectedLabels = snapshot.labels.map(({ attributeId, name, value, isInheritable }) =>
            ({ attributeId, name, value, isInheritable }));
        await removeDefinedReminder(entry.reminder.definition, true, expectedLabels);
    } else {
        toast.showError(t("reminders.delete_changed"));
    }
    return true;
}

/**
 * The question before a deletion: the note's title, then the dates and the description of the
 * reminder, with its place among the reminders of the note when it has several.
 */
function buildDeleteQuestion(entry: ReminderListItem, note: FNote) {
    const { title } = note;
    const question = entry.reminder.recurrence
        ? t("reminder_list.delete_repeating_confirm", { title })
        : t("reminder_list.delete_confirm", { title });
    const items = readReminderItems(note);
    const index = items.findIndex(({ id }) => id === getItemId(entry));
    const parts = [ describeEntryDates(entry), entry.reminder.description?.trim() ];
    if (items.length > 1 && index >= 0) {
        parts.push(t("reminder_list.delete_position",
            { position: index + 1, count: items.length }));
    }
    return (
        <div className="reminder-list-delete-question">
            <p>{question}</p>
            <p>{parts.filter((part) => part).join(" • ")}</p>
        </div>
    );
}

/** The ID that the reminders dialog gives the reminder of an entry. */
function getItemId(entry: ReminderListItem) {
    return entry.attributeId ?? getLonghandId(getEntryClass(entry));
}

/**
 * Whether the longhand of a note is the same as in a snapshot: the same draft and exceptions,
 * and the same reminder labels, each whole, as the draft keeps the first lead time of an edge only.
 */
function isSameLonghand(current: LonghandSnapshot, snapshot: LonghandSnapshot) {
    const draft = current.item?.draft;
    const knownDraft = snapshot.item?.draft;
    return !!draft && !!knownDraft && isSameDraft(draft, knownDraft)
        && JSON.stringify(current.item?.exceptions) === JSON.stringify(snapshot.item?.exceptions)
        && isSameLabels(current.labels, snapshot.labels);
}

function isSameLabels(a: ReminderLabel[], b: ReminderLabel[]) {
    const write = (labels: ReminderLabel[]) => JSON.stringify(labels.map(
        ({ attributeId, name, value, isInheritable, isOwned }) =>
            [ attributeId, name, value, isInheritable, isOwned ]));
    return write(a) === write(b);
}
