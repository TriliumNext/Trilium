/**
 * @module
 *
 * The inputs of the raises of the reminder service: the live card of an occurrence (design 6.2,
 * 6.3), the demoted and the withdrawn entry of a card (6.5, 6.6), and the two notices (5.4,
 * 7.6). Every field comes from synced data: labels, synced options and the note. Text taken from
 * labels is cleaned to what a notification takes.
 */

import {
    type NotificationInput, REMINDER_PRODUCER_NAME, type ReminderActionId
} from "@triliumnext/commons";
import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { MINUTES_PER_DAY } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import type { ReminderPriority } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import {
    formatReminderTag,
    type ReminderTag
} from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { t } from "i18next";

import type BNotification from "../../becca/entities/bnotification.js";
import { formatUtcDateTime, parseContent } from "../notifications/model.js";
import type { NotificationProducer } from "../notifications/service.js";
import { hashedBlobId } from "../utils/index.js";
import { type ClassTexts, REMINDER_CLASS_BEHAVIOR } from "./class_behavior.js";
import type { DefinitionFaultCode, ReminderDefinition } from "./definitions.js";
import type { ReminderAnswer } from "./state.js";

export const REMINDER_PRODUCER: NotificationProducer = {
    kind: "built-in", name: REMINDER_PRODUCER_NAME
};
/** The notice that more reminders are due than the cap admits (design 7.6). */
export const CAP_NOTICE_ID = `${REMINDER_PRODUCER_NAME}:more`;

/** The captions of the buttons of a card, as keys of `server.json`, and their icons. */
const ACTIONS: Record<ReminderActionId, { caption: string; icon: string }> = {
    snooze: { caption: "reminders.snooze", icon: "bx bx-alarm-snooze" },
    dismiss: { caption: "reminders.dismiss", icon: "bx bx-check" },
    mark: { caption: "reminders.mark-as", icon: "bx bx-checkbox-checked" }
};
const DESCRIPTION_MAX_LENGTH = 500;
const GROUP_MAX_LENGTH = 100;
const TITLE_MAX_LENGTH = 200;
const MS_PER_MINUTE = 60_000;
/** Line breaks as Windows and old Macs write them. */
const LINE_BREAKS = /\r\n?/gu;
/** Control characters but the line feed, which a description keeps. */
const CONTROL = /[\u{0}-\u{9}\u{B}-\u{1F}\u{7F}-\u{9F}]/gu;
/** Every control character, for text that is one line. */
const LINE_CONTROL = /[\u{0}-\u{1F}\u{7F}-\u{9F}]/gu;

/** The synced options that the text of a card reads. */
export interface TextSettings {
    /** `formattingLocale`, or `locale` when that one is empty. */
    locale: string;
    /** The reminder zone, in which the time of a snooze is written. */
    zone: string;
}

/** The note of a card, as its text reads it. */
export interface CardNote {
    /** Whether the note is protected: its title and description go to the private text (6.7). */
    isProtected: boolean;
    /** The title of the note, `null` for a protected note while no protected session is open. */
    title: string | null;
}

/** What the live card of an occurrence shows. */
export interface LiveCard {
    reminderClass: ReminderClassName;
    /** Whether the reminder is the longhand of its class, and not one that a label defines. */
    isLonghand: boolean;
    id: string;
    raisedAtMs: number;
    tag: ReminderTag;
    noteId: string;
    note: CardNote;
    description: string | null;
    group: string | null;
    /** The occurrence on the local clock, in minutes, midnight for a whole day. */
    occurrence: number;
    /** How long the occurrence lasts, in minutes, `null` without an end. */
    durationMinutes: number | null;
    isAllDay: boolean;
    /** Whether the card is about the start or the end of the event. */
    edge: ReminderEdge;
    /** Whether the reminder of the card also notifies about the end. */
    hasEndNotification: boolean;
    /** The attention level of the card. */
    priority: ReminderPriority;
}

/** The fields of a live card that do not come from its definition. */
export type LiveCardOccurrence =
    Pick<LiveCard, "id" | "raisedAtMs" | "tag" | "note" | "occurrence">;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** A live card of a definition: the fields that the definition gives, and those of `occurrence`. */
export function toLiveCard(
    definition: ReminderDefinition, occurrence: LiveCardOccurrence
): LiveCard {
    const { start, end, isAllDay } = definition.schedule;
    return {
        ...occurrence,
        reminderClass: definition.reminderClass,
        isLonghand: definition.shorthandAttributeId === null,
        noteId: definition.noteId,
        description: definition.description,
        group: definition.group,
        durationMinutes: end === null ? null : end - start,
        isAllDay,
        edge: definition.edge,
        hasEndNotification: definition.hasEndNotification,
        priority: definition.priority
    };
}

/**
 * The input of a live card: persistent, at the level of the reminder's priority, with Snooze,
 * Dismiss and, for a task's own due date, _Mark as..._. Its text is the description, with the
 * default text above it for a reminder that also notifies about the end and for a class whose card
 * leads with the date. For a protected note the public title is the group alone and the public
 * description the default text, which holds the date and nothing else; the description and the
 * title with the group are private (design 6.7).
 */
export function buildLiveCard(
    card: LiveCard, settings: TextSettings
): NotificationInput & { description: string } {
    const group = card.group === null ? "" : cleanLine(card.group, GROUP_MAX_LENGTH);
    const description = card.description === null
        ? ""
        : cleanText(card.description.trim(), DESCRIPTION_MAX_LENGTH);
    const { handler, hasMarkAction, texts } = REMINDER_CLASS_BEHAVIOR[card.reminderClass];
    const actionIds: ReminderActionId[] = [ "snooze", "dismiss" ];
    if (hasMarkAction && card.isLonghand) {
        actionIds.push("mark");
    }
    const defaultText = getDefaultText(card, texts, settings.locale);
    let text = description || defaultText;
    if (description && (card.hasEndNotification || texts.leadsWithDate)) {
        text = `${defaultText}\n${description}`;
    }
    const groupTitle = group ? getGroupTitle(group, card.note.title) : null;
    const isProtected = card.note.isProtected;
    return {
        id: card.id,
        raisedAt: formatUtcDateTime(card.raisedAtMs),
        tag: formatReminderTag(card.tag),
        noteId: card.noteId,
        ...withText(isProtected ? group : groupTitle, "title"),
        description: isProtected ? defaultText : text,
        ...isProtected ? {
            ...withText(groupTitle, "protectedTitle"),
            protectedDescription: text
        } : {},
        category: "reminder",
        type: "persistent",
        attentionLevel: card.priority,
        handler,
        actions: actionIds.map((id) => {
            const { caption, icon } = ACTIONS[id];
            return { id, caption: t(caption), icon };
        })
    };
}

/**
 * The input of an entry that takes a card's place in the list: a demoted or a withdrawn card.
 * Standard, `low` and without buttons, with the card's note and title. For a protected note the
 * description is private too, and the title with the group while it can be read.
 */
export function buildEntry(
    card: Pick<BNotification, "id" | "noteId" | "content">,
    entry: { raisedAtMs: number; tag: ReminderTag; description: string },
    note: CardNote
): NotificationInput {
    const title = parseContent(card.content)?.title;
    return {
        id: card.id,
        raisedAt: formatUtcDateTime(entry.raisedAtMs),
        tag: formatReminderTag(entry.tag),
        ...card.noteId ? { noteId: card.noteId } : {},
        ...withText(title, "title"),
        description: entry.description,
        // The public title of a protected note's card is its group alone.
        ...note.isProtected ? {
            ...withText(title ? getGroupTitle(title, note.title) : null, "protectedTitle"),
            protectedDescription: entry.description
        } : {},
        category: "reminder",
        type: "standard",
        attentionLevel: "low"
    };
}

/** The text of a demoted card: "Dismissed", or "Snoozed until" the time of the snooze. */
export function describeAnswer(answer: ReminderAnswer, settings: TextSettings) {
    // Only a snooze has a time to come back.
    if (answer.untilMs === null) {
        return t("reminders.dismissed");
    }
    const zone = getReminderZone(settings.zone) ? settings.zone : "UTC";
    return t("reminders.snoozed-until", {
        until: getFormatter(settings.locale, true, zone).format(answer.untilMs)
    });
}

/** The text of a withdrawn card. */
export function describeWithdrawal() {
    return t("reminders.withdrawn");
}

/** The start of the IDs of the notices of labels that define no reminder. */
export const FAULT_NOTICE_PREFIX = `${REMINDER_PRODUCER_NAME}:fault:`;

/** The ID of the notice of a note whose label defines no reminder (design 5.4). */
export function getFaultNoticeId(noteId: string) {
    return `${FAULT_NOTICE_PREFIX}${hashedBlobId(noteId)}`;
}

/** The notice of a label that defines no reminder, raised at the date of the label. */
export function buildFaultNotice(
    noteId: string, code: DefinitionFaultCode, writtenAtMs: number
): NotificationInput {
    return {
        id: getFaultNoticeId(noteId),
        raisedAt: formatUtcDateTime(writtenAtMs),
        noteId,
        description: t(code === "unsupported"
            ? "reminders.fault-unsupported"
            : "reminders.fault-unreadable"),
        category: "reminder",
        type: "standard",
        attentionLevel: "low"
    };
}

/** The notice that reminders are parked at the cap. */
export function buildCapNotice(raisedAtMs: number): NotificationInput {
    return {
        id: CAP_NOTICE_ID,
        raisedAt: formatUtcDateTime(raisedAtMs),
        title: t("reminders.more-due"),
        category: "reminder",
        type: "standard",
        attentionLevel: "low"
    };
}

/** Text that keeps its line feeds, without other control characters, cut to a length. */
export function cleanText(text: string, maxLength: number) {
    return cut(text.replace(LINE_BREAKS, "\n").replace(CONTROL, " "), maxLength);
}

/** Text on one line, trimmed and cut to a length. */
export function cleanLine(text: string, maxLength: number) {
    return cut(text.replace(LINE_CONTROL, " ").trim(), maxLength);
}

/** The group and the note's title through one pattern, `null` while the title cannot be read. */
function getGroupTitle(group: string, noteTitle: string | null) {
    return noteTitle === null
        ? null
        : t("reminders.group-title", { group, title: cleanLine(noteTitle, TITLE_MAX_LENGTH) });
}

/** A field of text, left out when it is empty. */
function withText(
    text: string | null | undefined, field: "title" | "protectedTitle"
): Partial<Pick<NotificationInput, "title" | "protectedTitle">> {
    return text ? { [field]: text } : {};
}

/**
 * The text of the class with the start of the occurrence, such as "Scheduled for" it. For a
 * reminder that also notifies about the end, "Starts at" the start or "Ends at" the end, and
 * "Starts on" or "Ends on" without a time. A whole day ends at the next midnight, so its end shows
 * as its last day.
 */
function getDefaultText(card: LiveCard, { atStart, withEnd }: ClassTexts, locale: string) {
    const hasTime = !card.isAllDay;
    const endMinutes = card.durationMinutes === null
        ? card.occurrence
        : card.occurrence + card.durationMinutes - (hasTime ? 0 : MINUTES_PER_DAY);
    if (withEnd && card.edge === "end") {
        const end = formatLocal(endMinutes, hasTime, locale);
        return t(hasTime ? withEnd.endsAt : withEnd.endsOn, { end });
    }
    const start = formatLocal(card.occurrence, hasTime, locale);
    if (!withEnd || !card.hasEndNotification) {
        return t(atStart, { start });
    }
    return t(hasTime ? withEnd.startsAt : withEnd.startsOn, { start });
}

/** A local time as written on the wall clock, which is its time in UTC. */
function formatLocal(minutes: number, hasTime: boolean, locale: string) {
    return getFormatter(locale, hasTime, "UTC").format(minutes * MS_PER_MINUTE);
}

/** A kept formatter; a locale that the runtime refuses falls back to English. */
function getFormatter(locale: string, hasTime: boolean, timeZone: string) {
    const key = `${locale}|${hasTime}|${timeZone}`;
    let formatter = formatters.get(key);
    if (!formatter) {
        const options: Intl.DateTimeFormatOptions = {
            timeZone, day: "numeric", month: "short", year: "numeric",
            ...hasTime ? { hour: "2-digit", minute: "2-digit" } : {}
        };
        try {
            formatter = new Intl.DateTimeFormat(locale, options);
        } catch {
            formatter = new Intl.DateTimeFormat("en", options);
        }
        formatters.set(key, formatter);
    }
    return formatter;
}

/** Cuts text to a length without splitting a pair of surrogates. */
function cut(text: string, maxLength: number) {
    if (text.length <= maxLength) {
        return text;
    }
    const last = text.charCodeAt(maxLength - 1);
    const isHighSurrogate = last >= 0xD800 && last <= 0xDBFF;
    return text.substring(0, isHighSurrogate ? maxLength - 1 : maxLength);
}
