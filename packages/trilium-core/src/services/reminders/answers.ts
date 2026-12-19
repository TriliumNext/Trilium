/**
 * @module
 *
 * The answers to a card (design 6.4): Snooze and Dismiss, which write the state and demote the card
 * in one transaction, a new start of the reminder with a Dismiss or after it, and the view of a
 * card for an answer. The internal routes, ETAPI and the AI tools call these functions with
 * values, and every check comes before the first write. An answer needs no definition: the tag of
 * the card names the key and the occurrence.
 */

import {
    compareText,
    isReminderGrantLabel,
    isReminderServiceLabel,
    NOTIFICATION_LIVE_LIMIT,
    REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import type {
    ReminderAnswerResult,
    ReminderCardInfo,
    ReminderDismissResponse,
    ReminderErrorCode,
    ReminderNoteAnswer,
    ReminderStatus
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatReminderDuration,
    parseReminderDuration,
    type ReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import {
    checkEventDates,
    type EventDates,
    type EventLabelWrite,
    type EventTimes,
    listEventDateWriteNames,
    moveEventDates,
    planEventDateWrites,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    byPositionAndId,
    createLabelReader
} from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    formatLocalDateTime,
    MINUTES_PER_DAY,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    formatReminderEnd,
    parseReminderDates,
    parseReminderShorthand,
    parseReminderStart,
    replaceShorthandDates
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import type {
    BackendActionHandler, BackendActionRequest
} from "../notifications/actions.js";
import { getNotificationService } from "../notifications/index.js";
import {
    formatUtcDateTime,
    getTimeOfNotificationId,
    isShownRow,
    parseUtcDateTime
} from "../notifications/model.js";
import type NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import { getSql } from "../sql/index.js";
import {
    getAnswer,
    readCardNote,
    readScheduleFacts,
    type ScheduleFacts,
    toDemotedTag,
    writeEntry
} from "./commit.js";
import {
    isTakenAsTemplate,
    type NoteReminders,
    readAllDayTime,
    readDefinitionSettings,
    readNoteReminders,
    readRemindersFrom,
    readStoredOption,
    type ReminderDefinition,
    type ReminderRow,
    walkReminderNote
} from "./definitions.js";
import { isCardHeld, isReminderCategoryOff } from "./index.js";
import { createLabelWalkPass } from "./label_walk.js";
import { AnswerBudget } from "./limits.js";
import { removeStateAndMarks } from "./marks.js";
import { buildLiveCard, describeAnswer, REMINDER_PRODUCER, toLiveCard } from "./payload.js";
import { getAnchorOffset, getDueTime, getReminderSchedule } from "./schedule.js";
import {
    formatReminderState,
    isCardCovered,
    parseReminderState,
    readState,
    type ReminderAnswer,
    type ReminderState,
    STATE_LABEL,
    writeState
} from "./state.js";
import { parseReminderTag, type ReminderTag } from "./tags.js";
import { getReminderZone, ReminderZone } from "./zone.js";

/** A refusal of an answer that the caller can correct, which an adapter maps by its `code`. */
export class ReminderAnswerError extends Error {
    constructor(readonly code: ReminderErrorCode) {
        super(code);
        this.name = "ReminderAnswerError";
    }
}

/** The generation that an answer names. */
export interface CardRef {
    id: string;
    raisedAtMs: number;
}

/** When an answer is given, by whom, and the notification service that writes its entry. */
export interface AnswerContext {
    /** The moment of the request, read once by the caller. Default: now. */
    nowMs?: number;
    /** A person in a window, or a program: an ETAPI client or an AI tool. */
    source: "user" | "program";
    /** The service of the app, unless a spec gives the one of an instance. */
    notifications?: NotificationService;
}

/** What an answer did. A refusal that the caller can correct throws `ReminderAnswerError`. */
export type AnswerOutcome =
    | { outcome: "answered"; result: ReminderAnswerResult }
    | { outcome: "not-found" }
    | { outcome: "not-waiting" };

/** What a Dismiss did, with the new date that it offers the reschedule dialog of the client. */
export type DismissOutcome = AnswerOutcome & {
    reschedule?: ReminderDismissResponse["reschedule"];
};

/** What a reschedule continues: a dismissed generation, the note of its reminder, its revision. */
export type RescheduleReference = CardRef & { noteId: string; revision: string };

/** The label writes of a new start: the dates of a calendar entry, or a shorthand's own label. */
export interface StartWrites {
    writes: EventLabelWrite[];
    shorthand: { attributeId: string; value: string } | null;
}

/**
 * Whether the service shows a reminder: it raises it now or later (`scheduled`), its card waits
 * already (`waiting`), only the user's answer stops it (`dismissed`), no occurrence of it applies
 * now or ahead (`past`), the category Reminders is off (`reminders-off`), or no reminder zone is
 * set (`no-time-zone`).
 */
export type RaiseOutlook =
    "scheduled" | "waiting" | "dismissed" | "past" | "reminders-off" | "no-time-zone";

/** A snooze that has not ended: the card of its occurrence comes back at `untilMs`. */
export interface PendingSnooze {
    /** The notification ID of the reminder. */
    id: string;
    noteId: string;
    /** The snoozed occurrence, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    occurrence: string;
    untilMs: number;
    /** The public description of the card that comes back. */
    description: string;
}

/** The status of a note's reminders that the reminder icon of the tree shows. */
export interface NoteReminderStatus {
    status: ReminderStatus;
    /** When the notification of the status is due: the next one, or the one that came. */
    timeMs: number;
    /** When its snooze ends; `null` for every status but `snoozed`. */
    untilMs: number | null;
}

/** A generation of a reminder's notification: the one that the view shows for its ID. */
interface ShownCard {
    row: BNotification;
    noteId: string;
    tag: ReminderTag;
    raisedAtMs: number;
}

/** The reminder of a card on this instance, with every reminder of its note. */
interface FoundReminder {
    definition: ReminderDefinition;
    note: NoteReminders;
    /** The attributes that reach the note, in the order of the walk. */
    list: ReminderRow[];
}

/** A new start in the form of the start of a shorthand. */
interface NewStart {
    startDate: string;
    startTime: string | null;
    /** The new end that the request names; without one, the end moves as far as the start. */
    end?: Pick<EventDates, "endDate" | "endTime">;
}

/** A new start that passed every check, ready to be written. */
interface PlannedStart extends StartWrites {
    noteId: string;
    /** The start in the form of an answer: `YYYY-MM-DD [HH:mm]`. */
    start: string;
    /** The keys of the note's reminders that the move replaces. */
    replacedKeys: string[];
}

type NoAnswer = Exclude<AnswerOutcome, { outcome: "answered" }>;

const ID = new RegExp(`^${REMINDER_PRODUCER_NAME}:[A-Za-z0-9]{20}$`, "u");
const LIVE_FORMS = new Set<ReminderTag["form"]>([ "due", "return", "back" ]);
const TEN_MINUTES: ReminderDuration = { days: 0, minutes: 10 };
/** The statuses of a note's reminders, from the one that the icon shows first. */
const STATUS_ORDER: ReminderStatus[] = [ "due", "snoozed", "scheduled", "dismissed" ];
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;

/** The answers that the programs of this instance gave in the last minute. */
const programAnswers = new AnswerBudget();

/** Whether an ID has the form of the ID of a reminder's card. */
export function isReminderCardId(id: string) {
    return ID.test(id);
}

/** The generation of `raisedAt`; `invalid-input` for a value that is no UTC time. */
export function toCardRef(id: string, raisedAt: string): CardRef {
    const raisedAtMs = parseUtcDateTime(raisedAt);
    if (raisedAtMs === null) {
        throw new ReminderAnswerError("invalid-input");
    }
    return { id, raisedAtMs };
}

/**
 * The reminder of the generation of an ID that the view shows at `nowMs`, the one that an answer
 * at that moment acts on. `null` when the view shows no generation of a reminder under the ID.
 */
export function readCard(
    id: string, { nowMs = Date.now() }: { nowMs?: number } = {}
): ReminderCardInfo | null {
    const card = findShownCard(id, nowMs);
    if (!card) {
        return null;
    }
    const state = readState(card.noteId, card.tag.key);
    const isWaiting = LIVE_FORMS.has(card.tag.form) && !(state && isCardCovered(state, card));
    const found = findReminder(card.noteId, id);
    return {
        id,
        raisedAt: formatUtcDateTime(card.raisedAtMs),
        noteId: card.noteId,
        occurrence: card.tag.occurrence,
        isWaiting,
        ...(isWaiting ? {} : describeAnswerOf(state, card)),
        isHeld: isCardHeld(card.row),
        snooze: formatReminderDuration(readSnooze(found)),
        asksForReschedule: !!found && asksForReschedule(found),
        isEntryDate: found?.definition.shorthandAttributeId === null,
        ...(found ? {
            start: toAnswerStart(found.definition.start), notifyBefore: found.definition.edge
        } : {}),
        zone: readStoredOption("reminderTimeZone")
    };
}

/** The duration of a Snooze without one where this instance lacks the reminder. */
export function getDefaultSnooze() {
    return formatReminderDuration(readSnooze(null));
}

/**
 * Snoozes a card: the state `snoozed`, until now plus the duration or, without one, plus the
 * reminder's own snooze, and the entry in the card's place.
 */
export function snoozeCard(
    ref: CardRef, { duration }: { duration?: string }, context: AnswerContext
): AnswerOutcome {
    const nowMs = context.nowMs ?? Date.now();
    const given = duration === undefined ? null : parseReminderDuration(duration, "snooze");
    if (duration !== undefined && !given) {
        throw new ReminderAnswerError("invalid-input");
    }
    const card = findCard(ref, context.source, nowMs);
    if ("outcome" in card) {
        return card;
    }
    const length = given ?? readSnooze(findReminder(card.noteId, ref.id));
    checkProgram(context, nowMs);

    const untilMs = getSnoozeEnd(length, card.raisedAtMs, nowMs, readZone());
    const state: ReminderState = {
        key: card.tag.key,
        occurrence: card.tag.occurrence,
        kind: "snoozed",
        answeredMs: card.raisedAtMs,
        untilMs,
        atMs: nowMs
    };
    // A value that would not read back is a fault of the code.
    if (!parseReminderState(formatReminderState(state))) {
        throw new ReminderAnswerError("invalid-input");
    }
    if (!writeAnswer(card, state, null, { ...context, nowMs })) {
        return { outcome: "not-waiting" };
    }
    countProgram(context, nowMs);
    return {
        outcome: "answered",
        result: {
            answer: "snoozed", occurrence: state.occurrence, until: formatUtcDateTime(untilMs)
        }
    };
}

/**
 * Dismisses a card: the state `dismissed` and the entry in the card's place. With `start`, also
 * moves the reminder to that start in the same transaction. Without it, the outcome offers a new
 * date for a reminder that takes one, which `rescheduleReminder()` continues.
 */
export function dismissCard(
    ref: CardRef, { start }: { start?: string }, context: AnswerContext
): DismissOutcome {
    const nowMs = context.nowMs ?? Date.now();
    const newStart = start === undefined ? null : readNewStart(start);
    const card = findCard(ref, context.source, nowMs);
    if ("outcome" in card) {
        return card;
    }
    const found = findReminder(card.noteId, ref.id);
    if (newStart && (!found || !asksForReschedule(found))) {
        throw new ReminderAnswerError("no-reschedule");
    }
    const planned = found && newStart ? planStart(found, newStart, nowMs) : null;
    checkProgram(context, nowMs);

    const state: ReminderState = {
        key: card.tag.key,
        occurrence: card.tag.occurrence,
        kind: "dismissed",
        answeredMs: card.raisedAtMs,
        untilMs: null,
        atMs: nowMs
    };
    if (!writeAnswer(card, state, planned, { ...context, nowMs })) {
        return { outcome: "not-waiting" };
    }
    countProgram(context, nowMs);

    const result: ReminderAnswerResult = { answer: "dismissed", occurrence: state.occurrence };
    if (planned) {
        result.start = planned.start;
    }
    if (newStart || !found || !asksForReschedule(found)) {
        return { outcome: "answered", result };
    }
    const { definition } = found;
    const end = formatReminderEnd(definition.dates);
    return {
        outcome: "answered",
        result,
        reschedule: {
            reference: {
                id: ref.id,
                raisedAt: formatUtcDateTime(card.raisedAtMs),
                noteId: card.noteId,
                revision: definition.revision
            },
            start: toAnswerStart(definition.start),
            ...(end ? { end } : {}),
            isEntryDate: definition.shorthandAttributeId === null
        }
    };
}

/**
 * The backend handler of `trilium:reminders`: answers a card for a press of its button through a
 * backend port, `snooze` with `input.duration` and `dismiss` with `input.start`, as the actor of
 * the press. A press and the routes share this command path, so they never disagree on a card.
 *
 * @throws ReminderAnswerError `invalid-input` for another action, or an input that is no text.
 */
export function answerPress(request: BackendActionRequest): ReturnType<BackendActionHandler> {
    const { notification, action, input, actor, nowMs } = request;
    const ref = toCardRef(notification.id, notification.raisedAt);
    const context: AnswerContext = { nowMs, source: actor };
    let outcome: AnswerOutcome;
    if (action.id === "snooze") {
        outcome = snoozeCard(ref, { duration: readTextInput(input.duration) }, context);
    } else if (action.id === "dismiss") {
        outcome = dismissCard(ref, { start: readTextInput(input.start) }, context);
    } else {
        throw new ReminderAnswerError("invalid-input");
    }

    if (outcome.outcome === "answered") {
        return { outcome: "handled", result: outcome.result };
    }
    return outcome.outcome === "not-waiting" ? { outcome: "stale" } : { outcome: "not-found" };
}

/**
 * Moves the reminder that a Dismiss offered to move (design 6.4), as `dismissCard()` with `start`
 * does, to `end` too where it is given. Refused as `stale` once the stored state is no longer that
 * dismissal, or the reminder changed or no longer takes a new date. The reminder's own dates leave
 * it dismissed and write nothing.
 */
export function rescheduleReminder(
    reference: RescheduleReference, { start, end }: { start: string; end?: string },
    context: AnswerContext
) {
    const nowMs = context.nowMs ?? Date.now();
    const newStart = readNewStart(start, end);
    const found = findReminder(reference.noteId, reference.id);
    const state = found ? readState(reference.noteId, found.definition.key) : null;
    if (!found || found.definition.revision !== reference.revision || !asksForReschedule(found)
        || state?.kind !== "dismissed" || state.answeredMs !== reference.raisedAtMs) {
        throw new ReminderAnswerError("stale");
    }

    const planned = planStart(found, newStart, nowMs);
    if (planned) {
        getSql().transactional(() => writeNewStart(planned));
    }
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
 * The walked attributes of a note as `writeNewStart()` leaves them. A date goes on the first label
 * of its name that the note owns, or on a new label after the note's own ones; `null` removes the
 * note's labels of the name, so that an inherited one shows through. A shorthand gets its new
 * value.
 */
export function applyPlannedWrites(
    noteId: string, list: ReminderRow[], { writes, shorthand }: StartWrites
): ReminderRow[] {
    let planned = list.map((row) => row.attribute.attributeId === shorthand?.attributeId
        ? { ...row, attribute: { ...row.attribute, value: shorthand.value } }
        : row);

    for (const { name, value } of writes) {
        const isOwned = ({ attribute }: ReminderRow) => attribute.noteId === noteId
            && attribute.type === "label" && attribute.name === name;
        const index = planned.findIndex(isOwned);
        if (value === null) {
            planned = planned.filter((row) => !isOwned(row));
        } else if (index >= 0) {
            planned = planned.map((row, rowIndex) => rowIndex === index
                ? { ...row, attribute: { ...row.attribute, value } }
                : row);
        } else {
            let end = 0;
            for (const [ rowIndex, { attribute } ] of planned.entries()) {
                if (attribute.noteId === noteId) {
                    end = rowIndex + 1;
                }
            }
            const label = {
                attributeId: "", noteId, type: "label" as const, name, value,
                position: Infinity, isInheritable: false, utcDateModified: undefined
            };
            planned = [ ...planned.slice(0, end), { attribute: label, sinceMs: Infinity },
                ...planned.slice(end) ];
        }
    }
    return planned;
}

/** Forgets the answers that programs gave, for a spec that counts them from zero. */
export function clearProgramAnswers() {
    programAnswers.clear();
}

/** Whether the service shows a reminder, read at `nowMs` as the commit reads it. */
export function readRaiseOutlook(
    definition: ReminderDefinition, { nowMs = Date.now() }: { nowMs?: number } = {}
): RaiseOutlook {
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const { newest, answer, schedule } = readScheduleFacts(toTarget(definition),
        { zone, allDayTime, nowMs });
    if (!zone || !schedule) {
        return "no-time-zone";
    }

    const card = newest?.card;
    const isCardWaiting = !!card && LIVE_FORMS.has(card.tag.form)
        && !(answer && isCardCovered(answer, card));
    const current = schedule.current
        ? formatLocalDateTime(schedule.current.occurrence, !definition.schedule.isAllDay)
        : null;
    if (isCardWaiting && (current === null || current === card.tag.occurrence)) {
        return "waiting";
    }
    if (!schedule.isFinished) {
        return isReminderCategoryOff() ? "reminders-off" : "scheduled";
    }
    const unanswered = getReminderSchedule(definition.schedule, {
        zone, allDayTime, answer: null, effectiveSinceMs: definition.effectiveSinceMs, nowMs
    });
    return unanswered.isFinished ? "past" : "dismissed";
}

/**
 * The snoozes that the service counts as pending at `nowMs`: the answer that counts is a snooze
 * that has not ended, and no later date of its reminder has come. Read from the state labels and
 * the stored entries, since an answer can leave no entry. Empty without a reminder zone.
 */
export function listPendingSnoozes(
    { nowMs = Date.now() }: { nowMs?: number } = {}
): PendingSnooze[] {
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    if (!zone) {
        return [];
    }
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const snoozes: PendingSnooze[] = [];
    for (const noteId of findSnoozedNotes(nowMs)) {
        const list = walkReminderNote(noteId);
        if (typeof list === "string") {
            continue;
        }
        const { reminders } = readRemindersFrom(noteId, list, readDefinitionSettings());
        for (const definition of reminders) {
            const { answer, schedule } = readScheduleFacts(toTarget(definition),
                { zone, allDayTime, nowMs });
            const untilMs = answer?.untilMs ?? null;
            // A snooze that has ended is current, as is a later date that has come.
            if (!answer || untilMs === null || schedule?.current) {
                continue;
            }
            snoozes.push({
                id: definition.notificationId,
                noteId,
                occurrence: answer.occurrence,
                untilMs,
                description: describeReturn(definition, { ...answer, untilMs })
            });
        }
    }
    return snoozes.sort((a, b) => a.untilMs - b.untilMs || a.id.localeCompare(b.id));
}

/**
 * The status of each note's reminders at `nowMs`, read as the commit reads it. A note is left out
 * when none of its reminders notified or ever notifies, or without a zone.
 */
export function readReminderStatuses(
    noteIds: Iterable<string>, { nowMs = Date.now() }: { nowMs?: number } = {}
): Map<string, NoteReminderStatus> {
    const statuses = new Map<string, NoteReminderStatus>();
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    if (!zone) {
        return statuses;
    }
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const settings = readDefinitionSettings();
    const pass = createLabelWalkPass();
    for (const noteId of noteIds) {
        let shown: NoteReminderStatus | null = null;
        for (const definition of readNoteReminders(noteId, settings, pass).reminders) {
            const facts = readScheduleFacts(toTarget(definition), { zone, allDayTime, nowMs });
            const status = readStatus(definition, facts, { zone, allDayTime });
            if (status && (!shown || isShownBefore(status, shown, nowMs))) {
                shown = status;
            }
        }
        if (shown) {
            statuses.set(noteId, shown);
        }
    }
    return statuses;
}

/**
 * The answers that count at `nowMs` for the notifications of a note's reminders: a dismissal until
 * a later occurrence comes, and a snooze until it ends. Empty without a reminder zone.
 */
export function readNoteAnswers(
    noteId: string, { nowMs = Date.now() }: { nowMs?: number } = {}
): ReminderNoteAnswer[] {
    const zone = getReminderZone(readStoredOption("reminderTimeZone"));
    if (!zone) {
        return [];
    }
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const answers: ReminderNoteAnswer[] = [];
    for (const definition of readNoteReminders(noteId, readDefinitionSettings()).reminders) {
        const { answer, schedule } = readScheduleFacts(toTarget(definition),
            { zone, allDayTime, nowMs });
        // A later occurrence, or the card back from an ended snooze, replaces the answer.
        if (!answer || schedule?.current) {
            continue;
        }
        answers.push({
            attributeId: definition.shorthandAttributeId,
            notifyBefore: definition.edge,
            answer: answer.kind,
            occurrence: answer.occurrence,
            ...(answer.untilMs === null ? {} : { until: formatUtcDateTime(answer.untilMs) })
        });
    }
    return answers;
}

/** The generation of an ID that the view shows, as `getCurrent()` takes it, when a reminder's. */
function findShownCard(id: string, nowMs: number): ShownCard | null {
    if (!ID.test(id)) {
        return null;
    }
    const context = store.getViewContext(nowMs);
    let shown: BNotification | null = null;
    for (const row of store.getGenerations(id)) {
        if (isShownRow(row, context) && (!shown || row.notificationId > shown.notificationId)) {
            shown = row;
        }
    }
    const tag = parseReminderTag(shown?.tag ?? "");
    if (!shown?.noteId || !tag || shown.producer !== REMINDER_PRODUCER_NAME) {
        return null;
    }
    return {
        row: shown,
        noteId: shown.noteId,
        tag,
        raisedAtMs: getTimeOfNotificationId(shown.notificationId)
    };
}

/**
 * The card that an answer names: the generation that the view shows, when it is the named one and a
 * card. For a program, a card that the stored state covers is answered already.
 */
function findCard(
    ref: CardRef, source: AnswerContext["source"], nowMs: number
): ShownCard | NoAnswer {
    const card = findShownCard(ref.id, nowMs);
    if (!card) {
        return { outcome: "not-found" };
    }
    if (card.raisedAtMs !== ref.raisedAtMs || !LIVE_FORMS.has(card.tag.form)) {
        return { outcome: "not-waiting" };
    }
    const state = source === "program" ? readState(card.noteId, card.tag.key) : null;
    return state && isCardCovered(state, card) ? { outcome: "not-waiting" } : card;
}

/** How a card's occurrence was answered, as the commit counts it (`getAnswer()`). */
function describeAnswerOf(state: ReminderState | null, card: ShownCard) {
    const answer = getAnswer(state, card);
    if (answer?.occurrence !== card.tag.occurrence) {
        return {};
    }
    return answer.untilMs === null
        ? { answer: "dismissed" as const }
        : { answer: "snoozed" as const, until: formatUtcDateTime(answer.untilMs) };
}

/** The two checks of a program's answer: the cap of programs, and the budget of the producer. */
function checkProgram(
    { source, notifications = getNotificationService() }: AnswerContext, nowMs: number
) {
    if (source === "program" && (!programAnswers.hasRoom(nowMs)
        || notifications.checkBudget(REMINDER_PRODUCER, { nowMs }) !== null)) {
        throw new ReminderAnswerError("budget");
    }
}

function countProgram({ source }: AnswerContext, nowMs: number) {
    if (source === "program") {
        programAnswers.draw(nowMs);
    }
}

/**
 * Writes the state, the entry in the card's place and a planned start in one transaction, when the
 * state wins over the stored one. At the store's limit, with the category off or the budget used
 * up, the card is erased instead of demoted (design 6.5).
 */
function writeAnswer(
    card: ShownCard, state: ReminderState, planned: PlannedStart | null,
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
        if (planned) {
            writeNewStart(planned);
        }
        return true;
    });
}

/**
 * The checks of a new start before anything is written. `null` for the reminder's own dates, which
 * move nothing; `date-passed` when the anchor of the edge that moves, the start or else the end,
 * is not after now.
 */
function planStart(found: FoundReminder, newStart: NewStart, nowMs: number) {
    const { definition } = found;
    const dates = toNewDates(newStart);
    const isStartMoved = toDefinitionStart(newStart) !== definition.start;
    if (!isStartMoved && (!newStart.end || isSameTimes(dates, definition.dates))) {
        return null;
    }
    const checked = checkEventDates(dates);
    /* v8 ignore next 3 -- `readNewStart()` read the dates */
    if ("fault" in checked) {
        throw new ReminderAnswerError("invalid-input");
    }
    const { times } = checked;
    const allDayTime = readAllDayTime(readStoredOption("reminderAllDayTime"));
    const edge = isStartMoved ? "start" : "end";
    const anchor = times.start + getAnchorOffset({ ...times, edge }, allDayTime);
    if (readZone().toInstant(anchor) <= nowMs) {
        throw new ReminderAnswerError("date-passed");
    }
    return planNewStart(found, newStart);
}

/**
 * Plans a new start whole: no date of a calendar entry goes into a label of reminders, the planned
 * labels give the start and the end asked for, and the note's reminders, read again over them,
 * keep their faults, their counts and the answered reminder at the new start. `date-unwritable`
 * otherwise.
 */
function planNewStart(found: FoundReminder, newStart: NewStart): PlannedStart {
    const { definition, note, list } = found;
    const writes = definition.shorthandAttributeId === null
        ? planEntryWrites(found, newStart)
        : planShorthandWrite(definition.shorthandAttributeId, newStart);
    const after = writes
        ? readRemindersFrom(definition.noteId, applyPlannedWrites(definition.noteId, list, writes),
            readDefinitionSettings())
        : null;
    if (!writes || !after || !keepsReminders(found, after, toDefinitionStart(newStart))) {
        throw new ReminderAnswerError("date-unwritable");
    }

    const keys = new Set(after.reminders.map(({ key }) => key));
    return {
        ...writes,
        noteId: definition.noteId,
        start: toAnswerStart(toDefinitionStart(newStart)),
        replacedKeys: note.reminders.map(({ key }) => key).filter((key) => !keys.has(key))
    };
}

/**
 * The writes of a calendar entry's dates under the names that `#calendar:` gives them, at the new
 * start and end. `null` for a write into a label of reminders, or for labels that do not give back
 * the moved dates.
 */
function planEntryWrites(
    { definition, list }: FoundReminder, newStart: NewStart
): StartWrites | null {
    const attributes = list.map(({ attribute }) => attribute);
    const read = createLabelReader(attributes);
    const { startDate, startTime, endDate, endTime } = readEventLabels(read);
    /* v8 ignore next 3 -- a longhand definition has a start date */
    if (startDate === null) {
        return null;
    }
    const moved = moveDates({ startDate, startTime, endDate, endTime }, newStart);
    /* v8 ignore next 3 -- the dates of a definition read, and so does a checked start */
    if (!moved) {
        return null;
    }
    const readInherited = createLabelReader(attributes.filter(({ noteId }) =>
        noteId !== definition.noteId));
    const writes = planEventDateWrites({ read, readInherited }, moved, { skipsUnchanged: true });
    if (writes.some(({ name }) => isReminderGrantLabel(name) || isReminderServiceLabel(name))) {
        return null;
    }

    const planned = { writes, shorthand: null };
    const after = readEventLabels(createLabelReader(
        applyPlannedWrites(definition.noteId, list, planned).map(({ attribute }) => attribute)));
    const isMoved = after.startDate !== null && isSameTimes({
        startDate: after.startDate, startTime: after.startTime, endDate: after.endDate,
        endTime: after.endTime
    }, moved);
    return isMoved ? planned : null;
}

/** The new value of a shorthand's own label; `null` for one that does not give the moved dates. */
function planShorthandWrite(attributeId: string, newStart: NewStart): StartWrites | null {
    const label = becca.getAttributeOrThrow(attributeId);
    const parsed = parseReminderShorthand(label.value);
    /* v8 ignore next 3 -- the definition was read from this label just now */
    if ("fault" in parsed) {
        return null;
    }
    const moved = moveDates(parsed.reminder.dates, newStart);
    /* v8 ignore next 3 -- the dates of a shorthand read, and so does a checked start */
    if (!moved) {
        return null;
    }
    const value = replaceShorthandDates(label.value, parsed.reminder, moved);
    const reread = parseReminderShorthand(value);
    if ("fault" in reread || !isSameTimes(reread.reminder.dates, moved)) {
        return null;
    }
    return { writes: [], shorthand: { attributeId, value } };
}

/** Whether two sets of dates give the same start and end, as a reminder reads them. */
function isSameTimes(actual: EventDates, expected: EventDates) {
    const read = (dates: EventDates): EventTimes | null => {
        const checked = checkEventDates(dates);
        return "fault" in checked ? null : checked.times;
    };
    const a = read(actual);
    const b = read(expected);
    return !!a && !!b && a.start === b.start && a.end === b.end && a.isAllDay === b.isAllDay;
}

/**
 * Whether the reminders read over the planned labels keep what the note has: no fault that it does
 * not have now, as many longhand and shorthand reminders, each reminder of the moved source with
 * its edge and its lead time at the new start, and each key of another source with its owner.
 */
function keepsReminders({ definition, note }: FoundReminder, after: NoteReminders, start: string) {
    const source = definition.shorthandAttributeId;
    const isLonghand = ({ shorthandAttributeId }: ReminderDefinition) =>
        shorthandAttributeId === null;
    const countLonghand = (reminders: ReminderDefinition[]) => reminders.filter(isLonghand).length;
    const countFaults = (read: NoteReminders, code: string) =>
        read.faults.filter((fault) => fault.code === code).length;
    const describe = ({ edge, schedule }: ReminderDefinition) =>
        `${edge} ${formatReminderDuration(schedule.leadTime)}`;

    const isMovedWhole = note.reminders
        .filter(({ shorthandAttributeId }) => shorthandAttributeId === source)
        .every((reminder) => after.reminders.some((moved) =>
            moved.shorthandAttributeId === source && describe(moved) === describe(reminder)
            && moved.start === start));
    const owners = new Map(after.reminders.map(({ key, shorthandAttributeId }) =>
        [ key, shorthandAttributeId ]));
    const keepsOwners = note.reminders
        .filter(({ shorthandAttributeId }) => shorthandAttributeId !== source)
        .every(({ key, shorthandAttributeId }) => owners.get(key) === shorthandAttributeId);
    return [ "unreadable", "unsupported" ].every((code) =>
        countFaults(after, code) <= countFaults(note, code))
        && after.reminders.length === note.reminders.length
        && countLonghand(after.reminders) === countLonghand(note.reminders)
        && isMovedWhole && keepsOwners;
}

/**
 * Writes a planned start: the shorthand's own label or the dates of a calendar entry, one write
 * after the other, then removes the states and marks of the keys that the move replaces.
 */
function writeNewStart(planned: PlannedStart) {
    if (planned.shorthand) {
        const label = becca.getAttributeOrThrow(planned.shorthand.attributeId);
        label.value = planned.shorthand.value;
        label.save();
    }
    const note = becca.getNoteOrThrow(planned.noteId);
    for (const { name, value } of planned.writes) {
        const owned = note.getOwnedLabels(name).sort(byPositionAndId);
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
    for (const key of planned.replacedKeys) {
        removeStateAndMarks(planned.noteId, key);
    }
}

/** The reminder of a note whose notification ID is `id` now, with every reminder of the note. */
function findReminder(noteId: string, id: string): FoundReminder | null {
    const list = walkReminderNote(noteId);
    if (typeof list === "string") {
        return null;
    }
    const note = readRemindersFrom(noteId, list, readDefinitionSettings());
    const definition = note.reminders.find(({ notificationId }) => notificationId === id);
    return definition ? { definition, note, list } : null;
}

/** The notification ID of a reminder, as `readScheduleFacts()` takes it. */
function toTarget(definition: ReminderDefinition) {
    return {
        noteId: definition.noteId, id: definition.notificationId, key: definition.key, definition
    };
}

/** The status of a reminder from the facts of its schedule; `null` when it has none. */
function readStatus(
    definition: ReminderDefinition,
    { answer, schedule }: ScheduleFacts,
    context: { zone: ReminderZone; allDayTime: number }
): NoteReminderStatus | null {
    /* v8 ignore next 3 -- the schedule is null only without a zone, which the caller checks */
    if (!schedule) {
        return null;
    }
    const dueOf = (occurrence: number) => getDueTime(definition.schedule, occurrence, context);
    if (schedule.current) {
        return { status: "due", timeMs: dueOf(schedule.current.occurrence), untilMs: null };
    }
    // Without a current occurrence, the snooze of the answer has not ended.
    const answered = answer ? parseLocalDateTime(answer.occurrence) : null;
    if (answer && answered !== null && answer.untilMs !== null) {
        return { status: "snoozed", timeMs: dueOf(answered), untilMs: answer.untilMs };
    }
    if (schedule.nextWakeMs !== null) {
        return { status: "scheduled", timeMs: schedule.nextWakeMs, untilMs: null };
    }
    if (answer && answered !== null) {
        return { status: "dismissed", timeMs: dueOf(answered), untilMs: null };
    }
    return null;
}

/**
 * Whether the icon shows reminder `a` before `b`: by `STATUS_ORDER`, then the one nearest to now.
 * Of one status, that is the latest one that came, the earliest one ahead, or the snooze that
 * ends first.
 */
function isShownBefore(a: NoteReminderStatus, b: NoteReminderStatus, nowMs: number) {
    if (a.status !== b.status) {
        return STATUS_ORDER.indexOf(a.status) < STATUS_ORDER.indexOf(b.status);
    }
    const distance = ({ timeMs, untilMs }: NoteReminderStatus) =>
        Math.abs((untilMs ?? timeMs) - nowMs);
    return distance(a) < distance(b);
}

/** The notes with a state, or a stored entry, of a snooze that has not ended at `nowMs`. */
function findSnoozedNotes(nowMs: number) {
    const noteIds = new Set<string>();
    for (const label of becca.findAttributes("label", STATE_LABEL)) {
        if ((parseReminderState(label.value)?.untilMs ?? 0) > nowMs) {
            noteIds.add(label.noteId);
        }
    }
    for (const row of store.getStoredNotifications()) {
        const tag = row.producer === REMINDER_PRODUCER_NAME ? parseReminderTag(row.tag ?? "") : null;
        if (row.noteId && tag?.form === "snoozed" && tag.untilMs > nowMs) {
            noteIds.add(row.noteId);
        }
    }
    return noteIds;
}

/** The public description of the card that a snooze brings back, as a waiting card shows it. */
function describeReturn(
    definition: ReminderDefinition, answer: ReminderAnswer & { untilMs: number }
) {
    const occurrence = parseLocalDateTime(answer.occurrence);
    /* v8 ignore next 3 -- a state and a tag hold an occurrence that reads */
    if (occurrence === null) {
        return "";
    }
    return buildLiveCard(toLiveCard(definition, {
        id: definition.notificationId,
        raisedAtMs: answer.untilMs,
        tag: { form: "return", key: answer.key, occurrence: answer.occurrence, atMs: answer.atMs },
        note: readCardNote(definition.noteId),
        occurrence
    }), readTextSettings()).description;
}

/**
 * Whether a Dismiss takes a new date (design 6.4): the reminder has `askForReschedule` and does not
 * repeat, the dates of a calendar entry are its own, and it is scheduled last in its source.
 */
function asksForReschedule(found: FoundReminder) {
    const { definition, list } = found;
    return definition.asksForReschedule && definition.recurrence === null
        && (definition.shorthandAttributeId !== null || !hasSharedDates(definition.noteId, list))
        && isScheduledLast(found);
}

/**
 * Whether a reminder is the one that its source schedules last, where the source notifies about
 * the start and about the end: by the due time, then the end after the start, then the key. In a
 * source of one edge, every reminder is.
 */
function isScheduledLast({ definition, note }: FoundReminder) {
    const source = note.reminders.filter(({ shorthandAttributeId }) =>
        shorthandAttributeId === definition.shorthandAttributeId);
    if (source.every(({ edge }) => edge === definition.edge)) {
        return true;
    }
    const context = {
        zone: readZone(), allDayTime: readAllDayTime(readStoredOption("reminderAllDayTime"))
    };
    const dueOf = (reminder: ReminderDefinition) =>
        getDueTime(reminder.schedule, reminder.schedule.start, context);
    const isEnd = (reminder: ReminderDefinition) => Number(reminder.edge === "end");
    const ordered = [ ...source ].sort((a, b) => dueOf(a) - dueOf(b) || isEnd(a) - isEnd(b)
        || compareText(a.key, b.key));
    return ordered[ordered.length - 1].key === definition.key;
}

/**
 * Whether another note can read the dates of a calendar entry: a `template` or `inherit` relation
 * names its note, or the note has a child and owns, as inheritable, a label under a name that a new
 * date can write. Reads no note but this one and the relations that name it.
 */
function hasSharedDates(noteId: string, list: ReminderRow[]) {
    if (isTakenAsTemplate(noteId)) {
        return true;
    }
    const note = becca.getNoteOrThrow(noteId);
    if (!note.hasChildren()) {
        return false;
    }
    const read = createLabelReader(list.map(({ attribute }) => attribute));
    const names = listEventDateWriteNames(read);
    return names.some((name) =>
        note.getOwnedLabels(name).some(({ isInheritable }) => isInheritable));
}

/**
 * A new start in the form of the start of a shorthand, with a new end as a shorthand writes it;
 * `invalid-input` for other text, and for an end before the start.
 */
function readNewStart(text: string, endText?: string): NewStart {
    const start = parseReminderStart(text);
    if (!start) {
        throw new ReminderAnswerError("invalid-input");
    }
    if (endText === undefined) {
        return start;
    }
    const dates = parseReminderDates(text, endText);
    if (!dates) {
        throw new ReminderAnswerError("invalid-input");
    }
    return { ...start, end: { endDate: dates.endDate, endTime: dates.endTime } };
}

/** The dates of a new start, with the end that it names, else none. */
function toNewDates({ startDate, startTime, end }: NewStart): EventDates {
    return { startDate, startTime, endDate: end?.endDate ?? null, endTime: end?.endTime ?? null };
}

/** `dates` at a new start, with the end that it names, else with the end moved as far. */
function moveDates(dates: EventDates, newStart: NewStart) {
    const { startDate, startTime } = newStart;
    return newStart.end ? toNewDates(newStart) : moveEventDates(dates, { startDate, startTime });
}

/** A start in the form of a definition: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
function toDefinitionStart({ startDate, startTime }: Pick<EventDates, "startDate" | "startTime">) {
    return startTime ? `${startDate}T${startTime}` : startDate;
}

/** A start of a definition in the form of an answer and an offer: `YYYY-MM-DD [HH:mm]`. */
function toAnswerStart(start: string) {
    return start.replace("T", " ");
}

/** The duration of a Snooze without one: the reminder's own, else the option's, else 10 minutes. */
function readSnooze(found: FoundReminder | null): ReminderDuration {
    return found?.definition.snooze
        ?? parseReminderDuration(readStoredOption("reminderDefaultSnooze"), "snooze")
        ?? TEN_MINUTES;
}

/** The reminder zone; UTC while it is empty or not known, in which nothing is raised. */
function readZone() {
    return getReminderZone(readStoredOption("reminderTimeZone")) ?? new ReminderZone("UTC");
}

/** The synced options that the text of a demoted card reads (design 6.3). */
function readTextSettings() {
    return {
        locale: readStoredOption("formattingLocale") || readStoredOption("locale"),
        zone: readStoredOption("reminderTimeZone")
    };
}

/** An input of a press as text. @throws ReminderAnswerError `invalid-input` for another type. */
function readTextInput(value: unknown): string | undefined {
    if (value === undefined || typeof value === "string") {
        return value;
    }
    throw new ReminderAnswerError("invalid-input");
}
