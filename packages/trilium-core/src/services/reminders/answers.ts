/**
 * @module
 *
 * The answers to a card (design 6.4): Snooze and Dismiss, which write the state and demote the card
 * in one transaction, the reschedule that a Dismiss offers, and what the prompts of a card need. An
 * answer needs no definition: the tag of the card names the key and the occurrence. An answer to a
 * generation that is no longer the newest of its ID writes nothing.
 */

import { NOTIFICATION_LIVE_LIMIT, REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import type {
    ReminderDismissResponse,
    ReminderErrorCode,
    ReminderPromptInfo
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatReminderDuration,
    parseReminderDuration,
    type ReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    type EventDates,
    moveEventDates,
    planEventDateWrites,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { createLabelReader } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    parseReminderShorthand,
    parseReminderStart,
    replaceShorthandDates
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import { getNotificationService } from "../notifications/index.js";
import {
    formatUtcDateTime,
    getNotificationId,
    parseUtcDateTime
} from "../notifications/model.js";
import type NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { readCardNote, toDemotedTag, writeEntry } from "./commit.js";
import { readAllDayTime, readNoteReminders, type ReminderDefinition } from "./definitions.js";
import { walkNoteAttributes } from "./label_walk.js";
import { removeStateAndMarks } from "./marks.js";
import { describeAnswer } from "./payload.js";
import {
    formatReminderState,
    parseReminderState,
    readState,
    type ReminderState,
    writeState
} from "./state.js";
import { parseReminderTag, type ReminderTag } from "./tags.js";
import { getReminderZone, ReminderZone } from "./zone.js";

/** A refusal of an answer, which a route answers with its code. */
export class ReminderAnswerError extends Error {
    constructor(readonly code: ReminderErrorCode) {
        super(code);
        this.name = "ReminderAnswerError";
    }
}

/** The delay that a prompt offers when neither the reminder nor the option names a valid one. */
const DEFAULT_SNOOZE = "10m";
const ID = new RegExp(`^${REMINDER_PRODUCER_NAME}:[A-Za-z0-9]{20}$`, "u");
const LIVE_FORMS = new Set<ReminderTag["form"]>([ "due", "return", "back" ]);
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;

/** When an answer is given, and the notification service that writes its card. */
export interface AnswerContext {
    nowMs?: number;
    /** The service of the app, unless a spec gives the one of an instance. */
    notifications?: NotificationService;
}

/** The generation of a card that an answer names, as the route reads it. */
interface CardRef {
    id: string;
    raisedAtMs: number;
}

/** The live card that an answer is about, while it is the newest stored generation of its ID. */
interface AnsweredCard {
    row: BNotification;
    noteId: string;
    tag: ReminderTag;
    raisedAtMs: number;
}

/** What the prompts of a card need, from the reminder when this instance has it. */
export function getPromptInfo(id: unknown): ReminderPromptInfo {
    if (typeof id !== "string" || !ID.test(id)) {
        throw new ReminderAnswerError("invalid-input");
    }
    const noteId = findNewest(id)?.noteId;
    const definition = noteId ? findDefinition(noteId, id) : null;
    const snooze = definition?.snooze;
    return {
        snooze: snooze ? formatReminderDuration(snooze) : readDefaultSnooze(),
        asksForReschedule: !!definition && asksForReschedule(definition),
        isEntryDate: definition?.shorthandAttributeId === null
    };
}

/**
 * Snoozes a card: the state `snoozed`, with an `until` that is now plus the duration, and the
 * demoted card. The route parses the value that it built before it writes it.
 */
export function snoozeCard(
    body: unknown, { nowMs = Date.now(), notifications }: AnswerContext = {}
) {
    const ref = readCardRef(body);
    const durationText = (body as { duration?: unknown }).duration;
    const duration = typeof durationText === "string"
        ? parseReminderDuration(durationText, "snooze")
        : null;
    if (!duration) {
        throw new ReminderAnswerError("invalid-input");
    }
    const card = findAnsweredCard(ref);
    if (!card) {
        return;
    }

    const state: ReminderState = {
        key: card.tag.key,
        occurrence: card.tag.occurrence,
        kind: "snoozed",
        answeredMs: card.raisedAtMs,
        untilMs: getSnoozeEnd(duration, card.raisedAtMs, nowMs, readZone()),
        atMs: nowMs
    };
    if (!parseReminderState(formatReminderState(state))) {
        throw new ReminderAnswerError("invalid-input");
    }
    writeAnswer(card, state, { nowMs, notifications });
}

/**
 * Dismisses a card: the state `dismissed` and the demoted card. For a reminder that asks for a new
 * date and does not repeat, answers the reference that a reschedule continues.
 */
export function dismissCard(
    body: unknown, { nowMs = Date.now(), notifications }: AnswerContext = {}
): ReminderDismissResponse {
    const ref = readCardRef(body);
    const card = findAnsweredCard(ref);
    if (!card) {
        return {};
    }

    const state: ReminderState = {
        key: card.tag.key, occurrence: card.tag.occurrence, kind: "dismissed",
        answeredMs: card.raisedAtMs, untilMs: null, atMs: nowMs
    };
    if (!writeAnswer(card, state, { nowMs, notifications })) {
        return {};
    }
    const definition = findDefinition(card.noteId, ref.id);
    if (!definition || !asksForReschedule(definition)) {
        return {};
    }
    return {
        reschedule: {
            reference: {
                id: ref.id, raisedAt: formatUtcDateTime(card.raisedAtMs),
                revision: definition.revision
            },
            start: definition.start.replace("T", " "),
            isEntryDate: definition.shorthandAttributeId === null
        }
    };
}

/**
 * Writes a new start into the reminder that a Dismiss offered to reschedule (design 6.4): the
 * date tokens of a shorthand, or the dates of a calendar entry under the names that its note gives
 * them, an end moved by the same distance. The state of the old key goes, and for an entry the
 * states of every reminder that uses its dates. Refused as `stale` once the state no longer holds
 * that dismissal or the reminder changed, and as `date-passed` for a start that has passed.
 */
export function rescheduleReminder(body: unknown, { nowMs = Date.now() }: AnswerContext = {}) {
    const { reference, start } = (body ?? {}) as { reference?: unknown; start?: unknown };
    const ref = readCardRef(reference);
    const revision = (reference as { revision?: unknown }).revision;
    const newStart = typeof start === "string" ? parseReminderStart(start) : null;
    const localStart = newStart ? parseLocalDateTime(newStart.startTime
        ? `${newStart.startDate}T${newStart.startTime}`
        : newStart.startDate) : null;
    if (typeof revision !== "string" || !newStart || localStart === null) {
        throw new ReminderAnswerError("invalid-input");
    }

    const noteId = findNewest(ref.id)?.noteId;
    const definition = noteId ? findDefinition(noteId, ref.id) : null;
    const state = definition && noteId ? readState(noteId, definition.key) : null;
    if (!noteId || !definition || definition.revision !== revision
        || state?.kind !== "dismissed" || state.answeredMs !== ref.raisedAtMs) {
        throw new ReminderAnswerError("stale");
    }
    const allDayTime = newStart.startTime ? 0 : readAllDayTime(readOption("reminderAllDayTime"));
    if (readZone().toInstant(localStart + allDayTime) <= nowMs) {
        throw new ReminderAnswerError("date-passed");
    }

    // Every longhand reminder of the note uses the dates of the entry.
    const keys = definition.shorthandAttributeId === null
        ? findDefinitions(noteId).filter(({ shorthandAttributeId }) =>
            shorthandAttributeId === null).map(({ key }) => key)
        : [ definition.key ];
    getSql().transactional(() => {
        if (definition.shorthandAttributeId === null) {
            moveEntry(noteId, newStart);
        } else {
            moveShorthand(definition.shorthandAttributeId, newStart);
        }
        for (const key of keys) {
            removeStateAndMarks(noteId, key);
        }
    });
}

/**
 * When a snooze ends: now plus the duration, its days counted on the clock of the reminder zone and
 * its hours and minutes added to the instant that they give, as a whole second, at least a second
 * after the answered card.
 */
export function getSnoozeEnd(
    { days, minutes }: ReminderDuration, answeredMs: number, nowMs: number, zone: ReminderZone
) {
    let endMs = nowMs;
    if (days > 0) {
        const localMinutes = zone.toLocalMinutes(nowMs) + days * MINUTES_PER_DAY;
        endMs = zone.toInstant(localMinutes) + nowMs % MS_PER_MINUTE;
    }
    endMs = Math.max(endMs + minutes * MS_PER_MINUTE, answeredMs + MS_PER_SECOND);
    return Math.ceil(endMs / MS_PER_SECOND) * MS_PER_SECOND;
}

/**
 * Writes the state, and the demoted card in its place in the same transaction, when the state wins
 * over the stored one. At the store's limit, with the category off or the budget used up, the card
 * is erased instead (design 6.5).
 */
function writeAnswer(
    card: AnsweredCard, state: ReminderState,
    { nowMs, notifications = getNotificationService() }: AnswerContext & { nowMs: number }
) {
    return getSql().transactional(() => {
        if (!writeState(card.noteId, state)) {
            return false;
        }
        writeEntry(notifications, card.row, {
            tag: toDemotedTag(state),
            description: describeAnswer(state, readTextSettings()),
            note: readCardNote(card.noteId)
        }, {
            isStoreFull: store.getStoredNotifications().length >= NOTIFICATION_LIVE_LIMIT,
            nowMs
        });
        return true;
    });
}

/** Writes the new dates of a calendar entry, under the names that its note reads them by. */
function moveEntry(noteId: string, start: Pick<EventDates, "startDate" | "startTime">) {
    const note = becca.getNoteOrThrow(noteId);
    const walked = walkNoteAttributes(noteId);
    /* v8 ignore next 3 -- the walk reads a note that has a definition */
    if (!walked) {
        return;
    }
    const list = walked.map(({ attribute }) => attribute);
    const read = createLabelReader(list);
    const { startDate, startTime, endDate, endTime } = readEventLabels(read);
    /* v8 ignore next 3 -- a longhand definition has a start date */
    if (startDate === null) {
        return;
    }
    const moved = moveEventDates({ startDate, startTime, endDate, endTime }, start);
    /* v8 ignore next 3 -- the dates of a definition read, and so does the start */
    if (!moved) {
        return;
    }

    const readInherited = createLabelReader(list.filter((label) => label.noteId !== noteId));
    for (const { name, value } of planEventDateWrites({ read, readInherited }, moved,
        { skipsUnchanged: true })) {
        const owned = list.filter((label) => label.noteId === noteId && label.type === "label"
            && label.name === name);
        if (value === null) {
            for (const label of owned) {
                label.markAsDeleted();
            }
        } else if (owned.length > 0) {
            owned[0].value = value;
            owned[0].save();
        } else {
            note.addLabel(name, value);
        }
    }
}

/** Writes the new start into a shorthand, with its end moved by the same distance. */
function moveShorthand(attributeId: string, start: Pick<EventDates, "startDate" | "startTime">) {
    const label = becca.attributes[attributeId];
    const parsed = parseReminderShorthand(label.value);
    /* v8 ignore next 3 -- a definition of the revision reads its shorthand */
    if ("fault" in parsed) {
        return;
    }
    const moved = moveEventDates(parsed.reminder.dates, start);
    /* v8 ignore next 3 -- the dates of a shorthand read, and so does the start */
    if (!moved) {
        return;
    }
    label.value = replaceShorthandDates(label.value, parsed.reminder, moved);
    label.save();
}

/** The generation that a body names, or `invalid-input`. */
function readCardRef(body: unknown): CardRef {
    const { id, raisedAt } = (body ?? {}) as { id?: unknown; raisedAt?: unknown };
    const raisedAtMs = typeof raisedAt === "string" ? parseUtcDateTime(raisedAt) : null;
    if (typeof id !== "string" || !ID.test(id) || raisedAtMs === null) {
        throw new ReminderAnswerError("invalid-input");
    }
    return { id, raisedAtMs };
}

/** The live card of a reference, while it is the newest stored generation of its ID. */
function findAnsweredCard({ id, raisedAtMs }: CardRef): AnsweredCard | null {
    const row = findNewest(id);
    const tag = parseReminderTag(row?.tag ?? "");
    if (!row?.noteId || !tag || row.notificationId !== getNotificationId(id, raisedAtMs)
        || row.producer !== REMINDER_PRODUCER_NAME || !LIVE_FORMS.has(tag.form)) {
        return null;
    }
    return { row, noteId: row.noteId, tag, raisedAtMs };
}

/** The newest stored generation of an ID. */
function findNewest(id: string): BNotification | null {
    let newest: BNotification | null = null;
    for (const row of store.getGenerations(id)) {
        if (!newest || row.notificationId > newest.notificationId) {
            newest = row;
        }
    }
    return newest;
}

/** The reminder of a note that gives a notification ID now. */
function findDefinition(noteId: string, id: string) {
    return findDefinitions(noteId).find(({ notificationId }) => notificationId === id) ?? null;
}

function findDefinitions(noteId: string): ReminderDefinition[] {
    return readNoteReminders(noteId, {
        zone: readOption("reminderTimeZone"),
        allDayTime: readOption("reminderAllDayTime")
    }).reminders;
}

/** A reschedule is offered by a reminder that asks for one and does not repeat (design 6.4). */
function asksForReschedule(definition: ReminderDefinition) {
    return definition.asksForReschedule && definition.recurrence === null;
}

/** The reminder zone; UTC while it is empty or not known, in which nothing is raised. */
function readZone() {
    return getReminderZone(readOption("reminderTimeZone")) ?? new ReminderZone("UTC");
}

/** The option of the default snooze, as the prompt offers it. */
function readDefaultSnooze() {
    const duration = parseReminderDuration(readOption("reminderDefaultSnooze"), "snooze");
    return duration ? formatReminderDuration(duration) : DEFAULT_SNOOZE;
}

/** The synced options that the text of a demoted card reads (design 6.3). */
function readTextSettings() {
    return {
        locale: readOption("formattingLocale") || readOption("locale"),
        zone: readOption("reminderTimeZone")
    };
}

/** A synced option as stored, empty where this database has none. */
function readOption(name: "reminderTimeZone" | "reminderAllDayTime" | "reminderDefaultSnooze"
    | "formattingLocale" | "locale") {
    return optionService.getOptionOrNull(name) ?? "";
}
